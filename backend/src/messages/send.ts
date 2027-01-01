import { db } from "../db.js";
import { addDays, localDate } from "../time.js";
import { checkinVideoLink } from "../video.js";
import { normalisePhone, sendTemplate, sendText } from "../whatsapp/client.js";
import { buildParams, messageSettings, renderBody, templateParams, type MessageKind } from "./templates.js";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const MAX_ATTEMPTS = 3;
const RETRY_MINUTES = 5;
/** Airbnb takes reviews for 14 days after check-out. */
const REVIEW_DAYS = 14;
/** Start of the check-in button's payload; the message id follows. */
const TAP = "checkin:";

export const GUEST_MESSAGES_OFF = "Guest messages are switched off in Settings";
export const WAITING_FOR_PHONE = "Waiting for the guest's phone number";

/** Send one message row now. Returns the updated row. */
export async function sendMessage(id: number): Promise<Row> {
  const m = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as Row | undefined;
  if (!m) throw new Error(`message ${id} not found`);
  const r = db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(m.reservation_id) as Row;
  const settings = messageSettings();
  const kind = m.kind as MessageKind;
  const template = settings.templates[kind];

  const skip =
    r.status !== "confirmed"
      ? "Booking is not confirmed"
      : !settings.guestMessages
        ? GUEST_MESSAGES_OFF
      : (kind === "checkout" || kind === "review") && !template.enabled
        ? "Switched off in Settings"
        : kind === "review" && localDate() > addDays(r.check_out, REVIEW_DAYS)
          ? "Too late to review on Airbnb"
          : null;
  if (skip) {
    db.prepare(`UPDATE messages SET status = 'cancelled', error = ? WHERE id = ?`).run(skip, id);
    return db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as Row;
  }

  const to = normalisePhone(r.phone_override || r.guest_phone);
  if (!to) {
    // Stay scheduled: it goes out as soon as a number arrives (webhook or typed in).
    db.prepare(`UPDATE messages SET status = 'scheduled', error = ? WHERE id = ?`).run(WAITING_FOR_PHONE, id);
    return db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as Row;
  }

  const params = templateParams(kind, r, template.body);
  const body = renderBody(template.body, params);
  db.prepare(`UPDATE messages SET status = 'sending', to_phone = ?, body = ?, attempts = attempts + 1 WHERE id = ?`).run(to, body, id);

  // The Wi-Fi message only ever follows a tap on the check-in button, so it can be plain text.
  const result = kind === "wifi" ? await sendText(to, body) : await sendTemplate(to, template.name, settings.language, params, kind === "checkin" ? `${TAP}${id}` : undefined);
  if (result.ok) {
    db.prepare(`UPDATE messages SET status = 'sent', wa_message_id = ?, error = ?, sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(
      result.messageId ?? null,
      result.dryRun ? "Dry run: not really sent" : null,
      id,
    );
  } else {
    const attempts = (m.attempts ?? 0) + 1;
    if (attempts < MAX_ATTEMPTS && kind !== "checkin") {
      const retryAt = new Date(Date.now() + RETRY_MINUTES * 60_000).toISOString();
      db.prepare(`UPDATE messages SET status = 'scheduled', due_at = ?, error = ? WHERE id = ?`).run(retryAt, result.error ?? "send failed", id);
    } else {
      db.prepare(`UPDATE messages SET status = 'failed', error = ? WHERE id = ?`).run(result.error ?? "send failed", id);
    }
  }
  return db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as Row;
}

let running = false;

/** Send every scheduled message that is due. Called by the scheduler each minute. */
export async function sendDueMessages(): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    const due = db
      .prepare(`SELECT id FROM messages WHERE status = 'scheduled' AND due_at <= ? ORDER BY due_at LIMIT 50`)
      .all(new Date().toISOString()) as Array<{ id: number }>;
    let sent = 0;
    for (const { id } of due) {
      const m = await sendMessage(id);
      if (m.status === "sent") sent++;
    }
    return sent;
  } finally {
    running = false;
  }
}

/** The Wi-Fi details follow the door codes, once per booking (not again when a passcode is re-sent). */
async function sendWifi(reservationId: string): Promise<Row | null> {
  const s = messageSettings();
  if (!s.templates.wifi.enabled || !s.wifi.name || !s.wifi.password) return null;
  const old = db.prepare(`SELECT id, status FROM messages WHERE reservation_id = ? AND kind = 'wifi'`).get(reservationId) as Row | undefined;
  if (old && !["failed", "cancelled"].includes(old.status)) return null;
  if (old) db.prepare(`DELETE FROM messages WHERE id = ?`).run(old.id);
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO messages (reservation_id, kind, status, due_at) VALUES (?, 'wifi', 'scheduled', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`)
    .run(reservationId);
  return sendMessage(Number(lastInsertRowid));
}

/** The message text already ends each passcode with #, so a typed # is dropped. */
function cleanCode(raw: string, which: string): string {
  const code = raw.replace(/\s/g, "").replace(/#+$/, "");
  if (!/^[A-Za-z0-9*-]{3,12}$/.test(code)) throw new Error(`The ${which} code must be 3–12 digits or letters`);
  return code;
}

/** Host typed the door codes: send the guest the button. The codes wait here until it's tapped. */
export async function sendCheckin(reservationId: string, gateCode: string, passcode: string): Promise<Row> {
  if (!messageSettings().guestMessages) throw new Error(GUEST_MESSAGES_OFF);
  const gate = cleanCode(gateCode, "main gate");
  const code = cleanCode(passcode, "property door");
  const r = db.prepare(`SELECT status FROM reservations WHERE id = ?`).get(reservationId) as Row | undefined;
  if (!r) throw new Error("Booking not found");
  if (r.status !== "confirmed") throw new Error("Booking is not confirmed");

  db.prepare(
    `INSERT INTO messages (reservation_id, kind, status, due_at, gate_code, passcode, attempts)
     VALUES (?, 'checkin', 'scheduled', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?, ?, 0)
     ON CONFLICT(reservation_id, kind) DO UPDATE SET
       status = 'scheduled', due_at = excluded.due_at, gate_code = excluded.gate_code, passcode = excluded.passcode, attempts = 0,
       error = NULL, wa_message_id = NULL, sent_at = NULL, delivered_at = NULL, read_at = NULL, with_video = 0,
       tapped_at = NULL, reply_status = NULL, reply_wa_id = NULL, reply_at = NULL, reply_error = NULL`,
  ).run(reservationId, gate, code);
  const { id } = db.prepare(`SELECT id FROM messages WHERE reservation_id = ? AND kind = 'checkin'`).get(reservationId) as { id: number };
  return sendMessage(id);
}

/**
 * The guest tapped "Get instructions": send the door codes, then the Wi-Fi. The payload names the message,
 * so an older copy of the button still gives the newest codes. Codes only ever go to the number we wrote to,
 * whoever the tap came from. `note` gets each step in words, for the webhook log.
 */
export async function handleTap(payload: string, tapId: string, note: (text: string, ok?: boolean) => void = () => {}): Promise<void> {
  const id = payload.startsWith(TAP) ? Number(payload.slice(TAP.length)) : NaN;
  const m = db.prepare(`SELECT m.kind, m.gate_code, m.passcode, m.to_phone, r.status, r.check_out FROM messages m JOIN reservations r ON r.id = m.reservation_id WHERE m.id = ?`).get(id) as Row | undefined;
  if (!m || m.kind !== "checkin" || !m.gate_code || !m.passcode || !m.to_phone) return note("Not a check-in button this app knows. Nothing sent", false);
  if (m.status !== "confirmed") return note("The booking is cancelled, so no door codes were sent", false);
  if (m.check_out < localDate()) return note("The stay is over, so no door codes were sent", false);
  if (!messageSettings().guestMessages) return note(`${GUEST_MESSAGES_OFF}, so no door codes were sent`, false);
  const first = db.prepare(`UPDATE messages SET tap_id = ?, tapped_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND tap_id IS NOT ?`).run(tapId, id, tapId);
  if (!first.changes) return note("Already answered: WhatsApp sent this tap again");
  await sendInstructions(id, true, note);
}

/** The door codes with the video. The codes matter more than the video, so they go as text if the video can't. */
export async function sendInstructions(id: number, useVideo = true, note: (text: string, ok?: boolean) => void = () => {}): Promise<Row> {
  const row = () => db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as Row;
  const m = row();
  const r = db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(m.reservation_id) as Row;
  const text = renderBody(messageSettings().templates.checkin.reply ?? "", buildParams("checkin", r, { gate: m.gate_code, door: m.passcode }));
  db.prepare(`UPDATE messages SET reply_status = 'sending', reply_error = NULL, reply_wa_id = NULL, with_video = 0 WHERE id = ?`).run(id);

  let video: string | null = null;
  let videoError: string | null = null;
  if (useVideo) {
    try {
      video = await checkinVideoLink();
    } catch (err) {
      videoError = (err as Error).message;
    }
  }
  let result = video ? await sendText(m.to_phone, text, video) : null;
  if (result && !result.ok) {
    videoError = result.error ?? "refused";
    video = null;
  }
  // Getting the codes twice does no harm; not getting them leaves a guest at the door. So try again at once.
  for (let i = 0; i < 2 && !result?.ok; i++) result = await sendText(m.to_phone, text);

  if (result!.ok) {
    db.prepare(`UPDATE messages SET reply_status = 'sent', reply_wa_id = ?, reply_error = ?, with_video = ?, reply_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(
      result!.messageId ?? null,
      videoError || !useVideo ? "Sent without the video" : null,
      video ? 1 : 0,
      id,
    );
    note(`Sent the door codes${video ? " with the video" : ""}`);
    if (videoError) note(`The video couldn't be sent: ${videoError}`, false);
    const wifi = await sendWifi(r.id);
    if (wifi) note(wifi.status === "sent" ? "Sent the Wi-Fi details" : `Wi-Fi details not sent: ${wifi.error}`, wifi.status === "sent");
  } else {
    const error = result!.error ?? "send failed";
    console.error(`[whatsapp] door codes for message ${id} not sent: ${error}`);
    db.prepare(`UPDATE messages SET reply_status = 'failed', reply_error = ? WHERE id = ?`).run(error, id);
    note(`DOOR CODES NOT SENT: ${error}. Send them to the guest yourself`, false);
  }
  return row();
}

/** At startup: a reply cut off by a restart may not have gone out, so the host should check. */
export function closeInterruptedReplies(): void {
  db.prepare(`UPDATE messages SET reply_status = 'failed', reply_error = 'The app restarted while sending' WHERE reply_status = 'sending'`).run();
}

/** Apply a WhatsApp status webhook (sent/delivered/read/failed). */
export function applyWhatsAppStatus(waId: string, status: string, timestamp: string | number, error?: string): void {
  const at = new Date(Number(timestamp) * 1000 || Date.now()).toISOString();
  const order = ["sending", "sent", "delivered", "read"];

  const reply = db.prepare(`SELECT id, reply_status, with_video FROM messages WHERE reply_wa_id = ?`).get(waId) as Row | undefined;
  if (reply) {
    if (status !== "failed") {
      if (order.indexOf(status) > order.indexOf(reply.reply_status)) db.prepare(`UPDATE messages SET reply_status = ? WHERE id = ?`).run(status, reply.id);
    } else if (reply.with_video) {
      // Meta accepts the message first and fetches the video later. Send the codes again as text, once.
      console.error(`[whatsapp] door codes for message ${reply.id} failed with the video (${error ?? "no reason given"}); sending them as text`);
      void sendInstructions(reply.id, false).catch((err) => console.error(`[whatsapp] ${(err as Error).message}`));
    } else db.prepare(`UPDATE messages SET reply_status = 'failed', reply_error = ? WHERE id = ?`).run(error ?? "WhatsApp reported failure", reply.id);
    return;
  }

  const alert = db.prepare(`SELECT id, status FROM host_alerts WHERE wa_message_id = ?`).get(waId) as Row | undefined;
  if (alert) {
    if (status === "failed" || order.indexOf(status) > order.indexOf(alert.status))
      db.prepare(`UPDATE host_alerts SET status = ?, error = ? WHERE id = ?`).run(status, status === "failed" ? (error ?? "WhatsApp reported failure") : null, alert.id);
    return;
  }

  const m = db.prepare(`SELECT id, status FROM messages WHERE wa_message_id = ?`).get(waId) as Row | undefined;
  if (!m) return;
  if (status === "failed") {
    db.prepare(`UPDATE messages SET status = 'failed', error = ? WHERE id = ?`).run(error ?? "WhatsApp reported failure", m.id);
    return;
  }
  if (order.indexOf(status) <= order.indexOf(m.status)) return; // statuses can arrive out of order
  const col = status === "delivered" ? "delivered_at" : status === "read" ? "read_at" : "sent_at";
  db.prepare(`UPDATE messages SET status = ?, ${col} = COALESCE(${col}, ?) WHERE id = ?`).run(status, at, m.id);
}
