import { Router, json, raw, type Request, type Response, type NextFunction } from "express";
import { analytics, metrics, monthToDate, samePeriodBefore } from "./analytics.js";
import { automationSettings, automationView, saveAutomation, syncBlocks } from "./automation.js";
import { InputError, applyChange, calendarView, closeBookedNights, openWhileBooked, planChange } from "./calendar.js";
import { config } from "./config.js";
import { db, getSetting, repullCallsThisMonth } from "./db.js";
import { discountsView, refreshDiscounts, setLengthOfStay, setPricing, setPromotion } from "./discounts.js";
import { retryHostAlert } from "./messages/hosts.js";
import { planMessages, rescheduleAfterStay } from "./messages/plan.js";
import { GUEST_MESSAGES_OFF, WAITING_FOR_PHONE, sendCheckin, sendDueMessages, sendInstructions, sendMessage } from "./messages/send.js";
import { KINDS, TEMPLATE_VARIABLES, buildParams, messageSettings, renderBody, saveMessageSettings } from "./messages/templates.js";
import { backfill, dailyCheck, getReservation, syncAvailability } from "./repull/sync.js";
import { addDays, localDate } from "./time.js";
import { MAX_VIDEO_BYTES, VideoError, checkinVideo, checkinVideoView, removeCheckinVideo, saveCheckinVideo } from "./video.js";
import { webhookLog, webhookPayload } from "./webhook-log.js";
import { normalisePhone, whatsappMode } from "./whatsapp/client.js";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const api = Router();
api.use(json());

const wrap =
  (fn: (req: Request, res: Response) => unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

const listingsById = () =>
  new Map((db.prepare(`SELECT * FROM listings`).all() as Row[]).map((l) => [String(l.id), l]));

function messagesFor(ids: string[]): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  if (!ids.length) return out;
  const rows = db
    .prepare(`SELECT * FROM messages WHERE reservation_id IN (${ids.map(() => "?").join(",")}) ORDER BY id`)
    .all(...ids) as Row[];
  for (const m of rows) out.set(m.reservation_id, [...(out.get(m.reservation_id) ?? []), m]);
  return out;
}

function shape(r: Row, listing: Row | undefined, messages: Row[] = []) {
  return {
    ...r,
    raw: undefined,
    phone: r.phone_override || r.guest_phone || null,
    phoneSource: r.phone_override ? "host" : r.guest_phone ? "repull" : null,
    listing: listing ? { id: listing.id, name: listing.name, short_name: listing.short_name, color: listing.color } : null,
    messages: Object.fromEntries(messages.map((m) => [m.kind, m])),
  };
}

// ---------------- listings ----------------

api.get("/listings", (_req, res) => {
  res.json(db.prepare(`SELECT id, name, short_name, color, address, city, currency, status, checkin_instructions, review_url FROM listings ORDER BY name`).all());
});

api.patch("/listings/:id", (req, res) => {
  const allowed = ["short_name", "color", "address", "checkin_instructions", "review_url"];
  const fields = Object.keys(req.body ?? {}).filter((k) => allowed.includes(k));
  if (!fields.length) return void res.status(400).json({ error: "nothing to update" });
  db.prepare(`UPDATE listings SET ${fields.map((f) => `${f} = ?`).join(", ")} WHERE id = ?`).run(
    ...fields.map((f) => (req.body[f] === "" ? null : String(req.body[f]))),
    req.params.id,
  );
  res.json(db.prepare(`SELECT * FROM listings WHERE id = ?`).get(req.params.id));
});

// ---------------- reservations ----------------

api.get("/reservations", (req, res) => {
  const tab = String(req.query.tab ?? "upcoming");
  const listing = req.query.listing ? String(req.query.listing) : null;
  const q = req.query.q ? `%${String(req.query.q).toLowerCase()}%` : null;
  const today = localDate();
  const conds: string[] = [];
  const args: string[] = [];
  let order = "check_in ASC";
  switch (tab) {
    case "upcoming":
      conds.push(`status = 'confirmed' AND check_in > ?`);
      args.push(today);
      break;
    case "staying":
      conds.push(`status = 'confirmed' AND check_in <= ? AND check_out > ?`);
      args.push(today, today);
      break;
    case "past":
      conds.push(`status != 'cancelled' AND check_out <= ?`);
      args.push(today);
      order = "check_in DESC";
      break;
    case "cancelled":
      conds.push(`status = 'cancelled'`);
      order = "check_in DESC";
      break;
    default:
      order = "check_in DESC";
  }
  if (listing) {
    conds.push(`listing_id = ?`);
    args.push(listing);
  }
  if (q) {
    conds.push(`(lower(guest_name) LIKE ? OR lower(confirmation_code) LIKE ?)`);
    args.push(q, q);
  }
  const rows = db
    .prepare(`SELECT * FROM reservations ${conds.length ? "WHERE " + conds.join(" AND ") : ""} ORDER BY ${order} LIMIT 500`)
    .all(...args) as Row[];
  const ls = listingsById();
  const msgs = messagesFor(rows.map((r) => r.id));
  const counts = db
    .prepare(
      `SELECT
         SUM(status = 'confirmed' AND check_in > ?) AS upcoming,
         SUM(status = 'confirmed' AND check_in <= ? AND check_out > ?) AS staying,
         SUM(status != 'cancelled' AND check_out <= ?) AS past,
         SUM(status = 'cancelled') AS cancelled,
         COUNT(*) AS all_
       FROM reservations`,
    )
    .get(today, today, today, today) as Row;
  res.json({
    counts: { upcoming: counts.upcoming ?? 0, staying: counts.staying ?? 0, past: counts.past ?? 0, cancelled: counts.cancelled ?? 0, all: counts.all_ ?? 0 },
    data: rows.map((r) => shape(r, ls.get(String(r.listing_id)), msgs.get(r.id))),
  });
});

api.get("/reservations/:id", (req, res) => {
  const r = getReservation(req.params.id);
  if (!r) return void res.status(404).json({ error: "not found" });
  const listing = db.prepare(`SELECT * FROM listings WHERE id = ?`).get(r.listing_id) as Row | undefined;
  const msgs = messagesFor([r.id]).get(r.id) ?? [];
  const settings = messageSettings();
  // Preview of each message with the booking's real values.
  const checkin = msgs.find((x) => x.kind === "checkin");
  const codes = { gate: checkin?.gate_code ?? "••••", door: checkin?.passcode ?? "••••" };
  const previews = Object.fromEntries(KINDS.map((k) => [k, renderBody(settings.templates[k].body, buildParams(k, r, codes))]));
  const { button, reply } = settings.templates.checkin;
  const checkinReply = { button, body: renderBody(reply ?? "", buildParams("checkin", r, codes)) };
  const lastGate = db.prepare(`SELECT gate_code FROM messages WHERE gate_code IS NOT NULL ORDER BY due_at DESC LIMIT 1`).get() as Row | undefined;
  const hostAlerts = db.prepare(`SELECT id, phone, status, error, sent_at FROM host_alerts WHERE reservation_id = ? ORDER BY id`).all(r.id);
  res.json({ ...shape(r, listing, msgs), guestMessages: settings.guestMessages, hostAlerts, hasCheckinVideo: checkinVideo() !== null, lastGateCode: lastGate?.gate_code ?? null, listing, previews, checkinReply });
});

api.patch("/reservations/:id", (req, res) => {
  const r = getReservation(req.params.id);
  if (!r) return void res.status(404).json({ error: "not found" });
  if ("phone" in (req.body ?? {})) {
    const raw = req.body.phone ? String(req.body.phone) : null;
    const phone = raw ? normalisePhone(raw) : null;
    if (raw && !phone) return void res.status(400).json({ error: "That doesn't look like a phone number (include the country code)" });
    db.prepare(`UPDATE reservations SET phone_override = ? WHERE id = ?`).run(phone, r.id);
    // Messages that were waiting for a number go out on the next scheduler tick.
    db.prepare(`UPDATE messages SET error = NULL WHERE reservation_id = ? AND status = 'scheduled' AND error = ?`).run(r.id, WAITING_FOR_PHONE);
  }
  res.json(getReservation(r.id));
});

api.post(
  "/reservations/:id/checkin",
  wrap(async (req, res) => {
    try {
      const m = await sendCheckin(String(req.params.id), String(req.body?.gateCode ?? ""), String(req.body?.passcode ?? ""));
      res.json(m);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  }),
);

api.post(
  "/messages/:id/retry",
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!messageSettings().guestMessages) return void res.status(400).json({ error: GUEST_MESSAGES_OFF });
    const reply = db.prepare(`SELECT m.reply_status, m.reply_error, r.status FROM messages m JOIN reservations r ON r.id = m.reservation_id WHERE m.id = ?`).get(id) as Row | undefined;
    if (reply?.reply_status === "failed") {
      if (reply.status !== "confirmed") return void res.status(400).json({ error: "Booking is not confirmed" });
      const m = await sendInstructions(id);
      return void res.json({ ...m, status: m.reply_status, error: m.reply_error });
    }
    db.prepare(`UPDATE messages SET status = 'scheduled', attempts = 0, due_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status IN ('failed', 'scheduled')`).run(id);
    res.json(await sendMessage(id));
  }),
);

api.post(
  "/host-alerts/:id/retry",
  wrap(async (req, res) => {
    const a = await retryHostAlert(Number(req.params.id));
    if (!a) return void res.status(400).json({ error: "This alert can't be sent again" });
    res.json(a);
  }),
);

// ---------------- dashboard ----------------

api.get("/dashboard", (_req, res) => {
  const today = localDate();
  const settings = messageSettings();
  const ls = listingsById();
  // This month so far vs the same dates last month (1–14 Dec vs 1–14 Nov).
  const { current, previous } = monthToDate(today);
  const thisMonth = metrics(current.from, current.to);
  const lastMonth = metrics(previous.from, previous.to);
  // Sparklines: the same 1st-to-today window in each of the last 6 months.
  const trend = Array.from({ length: 6 }, (_, i) => {
    const p = i === 5 ? current : samePeriodBefore(current, 5 - i);
    return { month: p.from.slice(0, 7), ...metrics(p.from, p.to) };
  });

  // Needs attention
  const soon = addDays(today, settings.checkinReminderDays);
  const needCode = db
    .prepare(
      `SELECT r.* FROM reservations r
       LEFT JOIN messages m ON m.reservation_id = r.id AND m.kind = 'checkin'
       WHERE r.status = 'confirmed' AND r.check_in <= ? AND r.check_out > ?
         AND (m.id IS NULL OR m.status IN ('failed', 'cancelled'))
       ORDER BY r.check_in`,
    )
    .all(soon, today) as Row[];
  const problems = db
    .prepare(
      `SELECT m.*, r.guest_name, r.listing_id, r.check_in, r.check_out FROM messages m JOIN reservations r ON r.id = m.reservation_id
       WHERE r.status = 'confirmed' AND (m.status = 'failed' OR (m.status = 'scheduled' AND m.error IS NOT NULL))
       ORDER BY m.due_at`,
    )
    .all() as Row[];

  // Has the button but not the codes: on the arrival day that guest could be standing at the door.
  const noCodesYet = db
    .prepare(
      `SELECT m.id, m.reservation_id, m.reply_status, m.reply_error, r.guest_name, r.listing_id, r.check_in FROM messages m JOIN reservations r ON r.id = m.reservation_id
       WHERE m.kind = 'checkin' AND r.status = 'confirmed' AND r.check_out > ? AND m.status IN ('sent', 'delivered', 'read')
         AND (m.reply_status = 'failed' OR (m.reply_status IS NULL AND r.check_in <= ? AND COALESCE(m.error, '') NOT LIKE 'Dry run%'))
       ORDER BY r.check_in`,
    )
    .all(today, today) as Row[];

  const lostAlerts = db
    .prepare(
      `SELECT a.*, r.guest_name, r.listing_id FROM host_alerts a JOIN reservations r ON r.id = a.reservation_id
       WHERE a.status = 'failed' AND r.status = 'confirmed' AND r.check_out >= ? ORDER BY a.id`,
    )
    .all(today) as Row[];

  const tonight = automationSettings().tonight.enabled ? getSetting<{ date: string; status: string; detail: string | null } | null>("tonight_run", null) : null;
  const guestAttention = () => [
    ...needCode.map((r) => ({
      type: "door_code",
      reservationId: r.id,
      guest: r.guest_name,
      listing: ls.get(String(r.listing_id))?.short_name,
      text: r.check_in === today ? "Arrives today · door codes not sent" : `Arrives ${r.check_in} · door codes not sent`,
    })),
    ...noCodesYet.map((m) => ({
      type: m.reply_status === "failed" ? "failed" : "not_tapped",
      reservationId: m.reservation_id,
      messageId: m.id,
      guest: m.guest_name,
      listing: ls.get(String(m.listing_id))?.short_name,
      text: m.reply_status === "failed" ? `Door codes not sent · ${m.reply_error ?? "failed"}` : "Hasn't tapped “Get instructions” yet, so has no door codes",
    })),
    ...problems
      .filter((m) => m.kind !== "checkin" || !needCode.some((r) => r.id === m.reservation_id))
      .map((m) => ({
        type: m.error === WAITING_FOR_PHONE ? "no_phone" : "failed",
        reservationId: m.reservation_id,
        messageId: m.id,
        guest: m.guest_name,
        listing: ls.get(String(m.listing_id))?.short_name,
        text: `${m.kind === "confirmation" ? "Booking confirmation" : m.kind === "checkout" ? "Checkout reminder" : m.kind === "review" ? "Review request" : "Check-in"} · ${m.error ?? "failed"}`,
      })),
  ];
  const attention = [
    ...[...openWhileBooked()].map(([id, dates]) => ({
      type: "calendar",
      reservationId: null,
      guest: "Booked nights still open",
      listing: ls.get(id)?.short_name,
      text: `${dates.length} night${dates.length === 1 ? "" : "s"} could be double-booked`,
    })),
    ...(tonight?.date === today && tonight.status === "failed"
      ? [{ type: "calendar", reservationId: null, guest: "Tonight's price didn't change", listing: "all listings", text: tonight.detail ?? "" }]
      : []),
    ...lostAlerts.map((a) => ({
      type: "host_alert",
      reservationId: a.reservation_id,
      messageId: a.id,
      guest: a.guest_name,
      listing: ls.get(String(a.listing_id))?.short_name,
      text: `New booking alert to ${String(a.phone).slice(-4)} · ${a.error ?? "failed"}`,
    })),
    // With guest messages off, the hosts deal with guests themselves: nothing below can be done from here.
    ...(settings.guestMessages ? guestAttention() : []),
  ];

  // Arrivals and departures, today and tomorrow
  const tomorrow = addDays(today, 1);
  const moves = db
    .prepare(
      `SELECT * FROM reservations WHERE status = 'confirmed' AND (check_in IN (?, ?) OR check_out IN (?, ?)) ORDER BY check_in`,
    )
    .all(today, tomorrow, today, tomorrow) as Row[];
  const msgs = messagesFor(moves.map((r) => r.id));
  const movements = moves
    .flatMap((r) => {
      const out: Row[] = [];
      if (r.check_in === today || r.check_in === tomorrow)
        out.push({ kind: "arrival", day: r.check_in === today ? "today" : "tomorrow", time: r.check_in_time, ...shape(r, ls.get(String(r.listing_id)), msgs.get(r.id)) });
      if (r.check_out === today || r.check_out === tomorrow)
        out.push({ kind: "departure", day: r.check_out === today ? "today" : "tomorrow", time: r.check_out_time, ...shape(r, ls.get(String(r.listing_id)), msgs.get(r.id)) });
      return out;
    })
    .sort((a, b) => (a.day === b.day ? String(a.time).localeCompare(String(b.time)) : a.day === "today" ? -1 : 1));

  // Next 7 nights grid
  const end = addDays(today, 7);
  const stays = db
    .prepare(`SELECT * FROM reservations WHERE status = 'confirmed' AND check_in < ? AND check_out > ? ORDER BY check_in`)
    .all(end, today) as Row[];
  const blocked = db.prepare(`SELECT * FROM blocked_nights WHERE date >= ? AND date < ?`).all(today, end) as Row[];
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const grid = [...ls.values()]
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .map((l) => ({
      listing: { id: l.id, short_name: l.short_name, name: l.name, color: l.color },
      stays: stays
        .filter((s) => String(s.listing_id) === String(l.id))
        .map((s) => ({ id: s.id, guest: s.guest_name, from: s.check_in < today ? today : s.check_in, to: s.check_out > end ? end : s.check_out, nights: s.nights, needsCode: needCode.some((n) => n.id === s.id) })),
      blocked: blocked.filter((b) => String(b.listing_id) === String(l.id)).map((b) => b.date),
    }));

  res.json({ today, period: current, previousPeriod: previous, thisMonth, lastMonth, trend, attention, movements, days, grid });
});

// ---------------- analytics ----------------

api.get("/analytics", (req, res) => {
  const year = Number(req.query.year) || Number(localDate().slice(0, 4));
  res.json(analytics(year, req.query.listing ? String(req.query.listing) : undefined));
});

// ---------------- calendar, prices and discounts ----------------

/** 400 for bad input, 502 when Repull or Airbnb refuses. */
const airbnb = (fn: (req: Request) => unknown) =>
  wrap(async (req, res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      res.status(err instanceof InputError ? 400 : 502).json({ error: (err as Error).message });
    }
  });

api.get("/calendar", airbnb((req) => calendarView(String(req.query.month ?? localDate().slice(0, 7)))));
api.post("/calendar/preview", airbnb((req) => planChange(req.body ?? {})));
api.post("/calendar/apply", airbnb((req) => applyChange(req.body ?? {})));
api.post("/calendar/close-booked", airbnb(() => closeBookedNights()));

api.get("/automation", airbnb(() => automationView()));
api.put("/automation", airbnb((req) => {
  saveAutomation(req.body);
  void syncBlocks(true).catch((err) => console.error(`[auto-block] ${(err as Error).message}`));
  return automationView();
}));

api.get("/discounts", airbnb(() => discountsView()));
api.post("/discounts/:id/refresh", airbnb((req) => refreshDiscounts(String(req.params.id))));
api.put("/discounts/:id/length-of-stay", airbnb((req) => setLengthOfStay(String(req.params.id), req.body?.discounts)));
api.put("/discounts/:id/pricing", airbnb((req) => setPricing(String(req.params.id), req.body)));
api.put("/discounts/:id/promotions", airbnb((req) => setPromotion(String(req.params.id), req.body?.type, req.body?.on)));

// ---------------- settings and status ----------------

api.get("/settings", (_req, res) => {
  res.json({ messages: messageSettings(), variables: TEMPLATE_VARIABLES });
});

api.put("/settings/messages", (req, res) => {
  try {
    const before = messageSettings();
    const next = saveMessageSettings(req.body ?? {});
    if (next.checkoutSendTime !== before.checkoutSendTime || next.reviewSendTime !== before.reviewSendTime) rescheduleAfterStay();
    res.json(next);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------------- check-in video ----------------

api.get("/checkin-video", wrap(async (_req, res) => void res.json(await checkinVideoView())));

api.put(
  "/checkin-video",
  (req, res, next) =>
    raw({ type: "video/*", limit: MAX_VIDEO_BYTES })(req, res, (err?: unknown) =>
      (err as { type?: string })?.type === "entity.too.large" ? void res.status(413).json({ error: "The video is over 16 MB, WhatsApp's limit" }) : next(err),
    ),
  wrap(async (req, res) => {
    try {
      await saveCheckinVideo(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), String(req.query.name ?? ""));
      res.json(await checkinVideoView());
    } catch (err) {
      if (!(err instanceof VideoError)) console.error(err);
      res.status(err instanceof VideoError ? 400 : 502).json({ error: err instanceof VideoError ? err.message : `S3 refused the upload: ${(err as Error).message}` });
    }
  }),
);

api.delete(
  "/checkin-video",
  wrap(async (_req, res) => {
    await removeCheckinVideo();
    res.json(await checkinVideoView());
  }),
);

api.get("/status", (_req, res) => {
  const lastEvent = db.prepare(`SELECT received_at, event_type FROM repull_webhook_events ORDER BY received_at DESC LIMIT 1`).get() as Row | undefined;
  const byPurpose = db
    .prepare(
      `SELECT purpose, COUNT(*) AS n FROM repull_api_calls
       WHERE called_at >= strftime('%Y-%m-01T00:00:00Z', 'now') GROUP BY purpose ORDER BY n DESC`,
    )
    .all();
  res.json({
    repull: {
      keySet: Boolean(config.repull.apiKey),
      webhookSecretSet: Boolean(config.repull.webhookSecret),
      callsThisMonth: repullCallsThisMonth(),
      monthlyLimit: config.repull.monthlyCallLimit,
      warnAt: Math.round(config.repull.monthlyCallLimit * 0.8),
      byPurpose,
      lastWebhook: lastEvent ?? null,
      lastReservationSync: getSetting("last_reservation_sync", null),
      lastAvailabilitySync: getSetting("last_availability_sync", null),
    },
    whatsapp: {
      mode: whatsappMode(),
      phoneNumberId: config.whatsapp.phoneNumberId || null,
    },
    timezone: config.timezone,
    automationSince: getSetting("automation_since", null),
    counts: db.prepare(`SELECT (SELECT COUNT(*) FROM listings) AS listings, (SELECT COUNT(*) FROM reservations) AS reservations`).get(),
  });
});

// ---------------- webhook log ----------------

api.get("/webhook-log", (_req, res) => {
  res.json({ ready: Boolean(config.repull.webhookSecret), entries: webhookLog() });
});

api.get("/webhook-log/:id/payload", (req, res) => {
  const payload = webhookPayload(Number(req.params.id));
  if (payload === undefined) return void res.status(404).json({ error: "nothing stored for this event" });
  res.json(payload);
});

// ---------------- manual sync ----------------

api.post(
  "/sync/:kind",
  wrap(async (req, res) => {
    try {
      const kind = req.params.kind;
      if (kind === "daily") {
        const reservations = await dailyCheck();
        await syncBlocks(true);
        return void res.json({ reservations });
      }
      if (kind === "availability") return void res.json({ blocked: await syncAvailability() });
      if (kind === "backfill") return void res.json(await backfill());
      if (kind === "messages") return void res.json({ sent: await sendDueMessages() });
      res.status(404).json({ error: "unknown sync" });
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  }),
);

/** Re-plan messages for every booking (after enabling a template, for example). */
api.post("/messages/replan", (_req, res) => {
  const rows = db.prepare(`SELECT * FROM reservations WHERE status IN ('confirmed', 'cancelled') AND check_out >= ?`).all(localDate()) as Row[];
  rows.forEach((r) => planMessages(r, { isNew: false, source: "sync" }));
  res.json({ replanned: rows.length });
});
