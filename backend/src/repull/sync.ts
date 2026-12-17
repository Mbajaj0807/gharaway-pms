import { db, getSetting, markWebhookEvent, setSetting, tx } from "../db.js";
import { planMessages } from "../messages/plan.js";
import { addDays, daysBetween, localDate } from "../time.js";
import { repullGet } from "./client.js";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const PALETTE = ["#FF385C", "#00A699", "#FC642D", "#914669", "#484848"]; // Airbnb: Rausch, Babu, Arches, plum, Hof
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
const sum = (list: Json[] | undefined): number => (list ?? []).reduce((s, x) => s + (Number(x?.amount) || 0), 0);
const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------- listings ----------------

export function upsertListing(p: Json): void {
  const existing = db.prepare(`SELECT id FROM listings WHERE id = ?`).get(String(p.id));
  const count = (db.prepare(`SELECT COUNT(*) AS n FROM listings`).get() as { n: number }).n;
  const name: string = p.name ?? p.publicName ?? `Listing ${p.id}`;
  const addr = p.addressDetails;
  const address = addr
    ? [addr.line1, addr.line2, addr.city, addr.state, addr.postalCode].filter(Boolean).join(", ")
    : (p.address ?? null);
  if (existing) {
    db.prepare(
      `UPDATE listings SET name = ?, city = ?, currency = ?, status = ?, raw = ?, updated_at = ?,
         address = COALESCE(address, ?) WHERE id = ?`,
    ).run(name, p.city ?? null, p.currency ?? null, p.status ?? null, JSON.stringify(p), p.updatedAt ?? null, address, String(p.id));
  } else {
    const short = name.includes("|") ? name.split("|").slice(1).join("|").trim() : name;
    db.prepare(
      `INSERT INTO listings (id, name, short_name, color, address, city, currency, status, raw, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(String(p.id), name, short, PALETTE[count % PALETTE.length], address, p.city ?? null, p.currency ?? null, p.status ?? null, JSON.stringify(p), p.updatedAt ?? null);
  }
}

// ---------------- reservations ----------------

/**
 * Map a Repull reservation (API detail/list item or webhook `data.object`) to columns.
 * Only fields present in the input are returned, so partial webhook objects merge safely.
 */
export function mapReservation(o: Json): Record<string, unknown> {
  const row: Record<string, unknown> = { id: String(o.id) };
  const set = (k: string, v: unknown) => {
    if (v !== undefined) row[k] = v;
  };

  set("listing_id", o.listingId !== undefined ? String(o.listingId) : undefined);
  set("guest_id", o.guestId ?? o.primaryGuest?.id);
  set("confirmation_code", o.confirmationCode ?? o.uid);
  set("platform", o.platform ?? o.channel ?? o.source);
  set("status", o.status);
  set("check_in", o.checkIn ?? o.checkinDate);
  set("check_out", o.checkOut ?? o.checkoutDate);
  set("check_in_time", o.checkInTime);
  set("check_out_time", o.checkOutTime);
  set("booked_at", o.bookedAt ?? o.createdAt);
  set("conversation_id", o.conversationId !== undefined ? (o.conversationId === null ? null : String(o.conversationId)) : undefined);

  const occ = o.occupancy?.total ?? o.guestDetails?.numberOfGuests;
  set("guests", occ);

  const g = o.primaryGuest;
  if (g) {
    set("guest_first_name", g.firstName ?? null);
    set("guest_last_name", g.lastName ?? null);
    set("guest_language", g.language ?? null);
    if (g.phone) set("guest_phone", String(g.phone));
  }
  if (o.guestName) set("guest_name", o.guestName);
  else if (g) set("guest_name", [g.firstName, g.lastName].filter(Boolean).join(" ") || null);

  const f = o.financials;
  if (f) {
    const host = f.host ?? {};
    const gross = num(f.totalPrice ?? f.guest?.totalPrice ?? o.totalPrice) ?? 0;
    const fee = sum(host.hostFees);
    const gst = sum(host.taxes ?? f.guest?.taxes);
    const cleaning = sum((f.guest?.fees ?? []).filter((x: Json) => x.type === "cleaning"));
    set("currency", f.currency ?? o.currency);
    set("gross_total", round2(gross));
    set("accommodation", num(host.accommodation));
    set("discounts", round2(sum(host.discounts)));
    set("cleaning_fee", round2(cleaning));
    set("airbnb_fee", round2(fee));
    set("gst", round2(gst));
    // Airbnb's deductions changed over time (guest service fee, GST), so its own payout for the booking wins over any sum of ours.
    const payout = num(host.revenue);
    set("net_revenue", payout ?? round2(gross - fee - gst));
    set("repull_revenue", payout);
  } else if (o.totalPrice !== undefined) {
    set("currency", o.currency);
    set("gross_total", num(o.totalPrice));
  }

  if (row.check_in && row.check_out) row.nights = Math.max(0, daysBetween(String(row.check_in), String(row.check_out)));
  return row;
}

export function getReservation(id: string): Json | undefined {
  return db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(id);
}

/** Insert or merge a reservation, then (re)plan its WhatsApp messages. */
export function upsertReservation(o: Json, opts: { raw?: boolean; source: "webhook" | "sync" } = { source: "sync" }): Json {
  const row = mapReservation(o);
  if (opts.raw !== false && o.financials) row.raw = JSON.stringify(o);
  const before = getReservation(String(row.id));

  tx(() => {
    if (!before) {
      if (!row.listing_id || !row.check_in || !row.check_out || !row.status) {
        throw new Error(`reservation ${row.id}: not enough data to create it`);
      }
      const cols = Object.keys(row);
      db.prepare(`INSERT INTO reservations (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(
        ...(cols.map((c) => row[c] ?? null) as Array<string | number | null>),
      );
    } else {
      const cols = Object.keys(row).filter((c) => c !== "id");
      if (cols.length) {
        db.prepare(
          `UPDATE reservations SET ${cols.map((c) => `${c} = ?`).join(", ")},
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
        ).run(...(cols.map((c) => row[c] ?? null) as Array<string | number | null>), String(row.id));
      }
    }
  });

  const after = getReservation(String(row.id));
  planMessages(after, { isNew: !before, source: opts.source });
  return after;
}

/** One detail call; used only when the stored copy is missing data we need. */
export async function fetchReservation(id: string, purpose: string): Promise<Json | undefined> {
  const res = await repullGet<Json>(`/v1/reservations/${encodeURIComponent(id)}`, purpose);
  if (!res.ok) throw new Error(`GET reservation ${id}: HTTP ${res.status}`);
  return upsertReservation(res.body, { source: "sync" });
}

// ---------------- webhook processing ----------------

function describe(r: Json): string {
  const l = db.prepare(`SELECT COALESCE(short_name, name) AS name FROM listings WHERE id = ?`).get(r.listing_id) as { name: string } | undefined;
  return `${l?.name ?? `unknown listing ${r.listing_id}`}, ${r.check_in} to ${r.check_out}, ${r.status}`;
}

const MONEY_OR_DATE = ["checkinDate", "checkoutDate", "checkIn", "checkOut", "totalPrice", "listingId"];

/** `note` gets each step in words, for the webhook log. */
export async function processRepullEvent(event: Json, note: (text: string, ok?: boolean) => void = () => {}): Promise<void> {
  const type: string = event.event ?? event.type;
  const data = event.data ?? {};
  const obj = data.object ?? data;
  try {
    if (!obj?.id) throw new Error("event has no object id");
    const id = String(obj.id);

    if (type === "reservation.created") {
      const r = upsertReservation(obj, { source: "webhook" });
      note(`Saved the booking: ${describe(r)}`);
      note(r.guest_phone ? "Guest phone number: included" : "Guest phone number: not included", Boolean(r.guest_phone));
      // Phone should arrive in the webhook; if not, look it up once.
      if (!r.guest_phone && !r.phone_lookup_done && r.status === "confirmed") {
        db.prepare(`UPDATE reservations SET phone_lookup_done = 1 WHERE id = ?`).run(id);
        const full = await fetchReservation(id, "webhook:phone-lookup");
        note(full?.guest_phone ? "Looked the booking up in Repull: phone number found" : "Looked the booking up in Repull: still no phone number", Boolean(full?.guest_phone));
      }
    } else if (type === "reservation.updated") {
      const known = getReservation(id);
      const changed = Object.keys(data.previousAttributes ?? {});
      const r = upsertReservation({ ...obj }, { source: "webhook", raw: false });
      note(`Updated the booking: ${describe(r)}${changed.length ? `. Changed: ${changed.join(", ")}` : ""}`);
      // Partial payload: refresh money/guest details only when dates or price moved, or it's new to us.
      if (!known || !known.raw || changed.some((k) => MONEY_OR_DATE.includes(k))) {
        await fetchReservation(id, "webhook:updated-refresh");
        note("Got the full booking from Repull");
      }
    } else if (type === "reservation.cancelled") {
      const known = getReservation(id);
      if (known) {
        db.prepare(`UPDATE reservations SET status = 'cancelled', cancelled_at = ? WHERE id = ?`).run(
          data.cancelledAt ?? new Date().toISOString(),
          id,
        );
        planMessages(getReservation(id), { isNew: false, source: "webhook" });
      } else {
        upsertReservation({ ...obj, status: "cancelled" }, { source: "webhook", raw: false });
      }
      note(`Marked as cancelled: ${describe(getReservation(id))}`);
    }
    markWebhookEvent(event.eventId, null);
  } catch (err) {
    markWebhookEvent(event.eventId, (err as Error).message);
    throw err;
  }
}

// ---------------- scheduled syncs ----------------

async function pageReservations(query: string, purpose: string): Promise<number> {
  let cursor: string | null = null;
  let n = 0;
  do {
    const q: string = cursor ? `${query}&cursor=${encodeURIComponent(cursor)}` : query;
    const res = await repullGet<Json>(`/v1/reservations?${q}`, purpose);
    if (!res.ok) throw new Error(`GET reservations: HTTP ${res.status}`);
    for (const r of res.body?.data ?? []) {
      upsertReservation(r, { source: "sync" });
      n++;
    }
    cursor = res.body?.pagination?.hasMore ? res.body.pagination.nextCursor : null;
  } while (cursor);
  return n;
}

export async function syncListings(): Promise<number> {
  const res = await repullGet<Json>(`/v1/properties?limit=100`, "sync:listings");
  if (!res.ok) throw new Error(`GET properties: HTTP ${res.status}`);
  const list: Json[] = res.body?.data ?? [];
  list.forEach(upsertListing);
  return list.length;
}

/** First import: listings, every reservation, availability. About 5 calls. */
export async function backfill(): Promise<{ listings: number; reservations: number; blocked: number }> {
  const started = new Date().toISOString();
  const listings = await syncListings();
  const reservations = await pageReservations(`limit=100`, "sync:backfill");
  setSetting("last_reservation_sync", started);
  const blocked = await syncAvailability();
  return { listings, reservations, blocked };
}

/** Daily safety net for missed webhooks: usually 1 call. */
export async function dailyCheck(): Promise<number> {
  const since = getSetting<string | null>("last_reservation_sync", null);
  if (!since) return (await backfill()).reservations;
  const started = new Date().toISOString();
  // Overlap an hour so nothing slips between runs.
  const from = new Date(Date.parse(since) - 3_600_000).toISOString();
  const n = await pageReservations(`limit=100&updated_since=${encodeURIComponent(from)}`, "sync:daily");
  setSetting("last_reservation_sync", started);
  return n;
}

/** Weekly: 1 call per listing. A night is blocked if unavailable and no booking covers it. */
export async function syncAvailability(days = 365): Promise<number> {
  const listings = db.prepare(`SELECT id FROM listings`).all() as Array<{ id: string }>;
  const from = localDate();
  const to = addDays(from, days);
  let total = 0;
  for (const { id } of listings) {
    const res = await repullGet<Json>(`/v1/availability/${encodeURIComponent(id)}?from=${from}&to=${to}`, "sync:availability");
    if (!res.ok) throw new Error(`GET availability ${id}: HTTP ${res.status}`);
    // A booking on any listing closes the others too (same place), so it doesn't count as blocked.
    const booked = new Set<string>();
    const rows = db
      .prepare(`SELECT check_in, check_out FROM reservations WHERE status != 'cancelled' AND check_out > ? AND check_in < ?`)
      .all(from, to) as Array<{ check_in: string; check_out: string }>;
    for (const r of rows) for (let d = r.check_in; d < r.check_out; d = addDays(d, 1)) booked.add(d);

    const blocked = (res.body?.days ?? []).filter((d: Json) => d.available === false && !booked.has(d.date)).map((d: Json) => d.date as string);
    tx(() => {
      db.prepare(`DELETE FROM blocked_nights WHERE listing_id = ? AND date >= ? AND date < ?`).run(id, from, to);
      const ins = db.prepare(`INSERT OR IGNORE INTO blocked_nights (listing_id, date) VALUES (?, ?)`);
      for (const d of blocked) ins.run(id, d);
      // Prices and open/closed for the Calendar page. Dates Repull has no data for stay unknown.
      db.prepare(`DELETE FROM calendar_days WHERE listing_id = ? AND date >= ?`).run(id, from);
      const day = db.prepare(`INSERT OR REPLACE INTO calendar_days (listing_id, date, available, price, min_nights) VALUES (?, ?, ?, ?, ?)`);
      for (const d of res.body?.days ?? []) day.run(id, d.date, d.available ? 1 : 0, d.price ?? null, d.minNights ?? null);
    });
    total += blocked.length;
  }
  setSetting("last_availability_sync", new Date().toISOString());
  return total;
}
