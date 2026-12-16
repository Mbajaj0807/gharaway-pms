import { db } from "../db.js";
import { checkinVideoLink } from "../video.js";
import { normalisePhone, sendTemplate } from "../whatsapp/client.js";
import { buildParams, messageSettings, renderBody, type MessageKind } from "./templates.js";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const MAX_ATTEMPTS = 3;
const RETRY_MINUTES = 5;

export const WAITING_FOR_PHONE = "Waiting for the guest's phone number";

/**
 * Send one message row now. Returns the updated row.
 * The door code goes with the check-in video when there is one. The code matters more than the
 * video, so if the video can't be sent the code still goes out as text.
 */
export async function sendMessage(id: number, useVideo = true): Promise<Row> {
  const m = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as Row | undefined;
  if (!m) throw new Error(`message ${id} not found`);
  const r = db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(m.reservation_id) as Row;
  const settings = messageSettings();
  const kind = m.kind as MessageKind;
  const template = settings.templates[kind];

  if (r.status !== "confirmed") {
    db.prepare(`UPDATE messages SET status = 'cancelled', error = 'Booking is not confirmed' WHERE id = ?`).run(id);
    return db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as Row;
  }

  const to = normalisePhone(r.phone_override || r.guest_phone);
  if (!to) {
    // Stay scheduled: it goes out as soon as a number arrives (webhook or typed in).
    db.prepare(`UPDATE messages SET status = 'scheduled', error = ? WHERE id = ?`).run(WAITING_FOR_PHONE, id);
    return db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as Row;
  }

  const params = buildParams(kind, r, { gate: m.gate_code, door: m.passcode });
  const body = renderBody(template.body, params);
  db.prepare(`UPDATE messages SET status = 'sending', to_phone = ?, body = ?, attempts = attempts + 1, with_video = 0 WHERE id = ?`).run(to, body, id);

  let video: string | null = null;
  let videoError: string | null = null;
  if (kind === "checkin" && useVideo && template.videoName) {
    try {
      video = await checkinVideoLink();
    } catch (err) {
      videoError = (err as Error).message;
    }
  }
  let result = await sendTemplate(to, video ? template.videoName! : template.name, settings.language, params, video);
  if (video && !result.ok && result.refused) {
    videoError = result.error ?? "refused";
    video = null;
    result = await sendTemplate(to, template.name, settings.language, params);
  }
  if (videoError) console.error(`[whatsapp] message ${id} went without the video: ${videoError}`);
  if (result.ok) {
    db.prepare(
      `UPDATE messages SET status = 'sent', wa_message_id = ?, error = ?, with_video = ?, sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    ).run(result.messageId ?? null, result.dryRun ? "Dry run: not really sent" : videoError || !useVideo ? "Sent without the video" : null, video ? 1 : 0, id);
    if (kind === "checkin") await sendWifi(r.id);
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
async function sendWifi(reservationId: string): Promise<void> {
  const s = messageSettings();
  if (!s.templates.wifi.enabled || !s.wifi.name || !s.wifi.password) return;
  const old = db.prepare(`SELECT id, status FROM messages WHERE reservation_id = ? AND kind = 'wifi'`).get(reservationId) as Row | undefined;
  if (old && !["failed", "cancelled"].includes(old.status)) return;
  if (old) db.prepare(`DELETE FROM messages WHERE id = ?`).run(old.id);
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO messages (reservation_id, kind, status, due_at) VALUES (?, 'wifi', 'scheduled', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`)
    .run(reservationId);
  await sendMessage(Number(lastInsertRowid));
}

/** The message text already ends each passcode with #, so a typed # is dropped. */
function cleanCode(raw: string, which: string): string {
  const code = raw.replace(/\s/g, "").replace(/#+$/, "");
  if (!/^[A-Za-z0-9*-]{3,12}$/.test(code)) throw new Error(`The ${which} code must be 3–12 digits or letters`);
  return code;
}

/** Host typed the door codes: create (or replace) the check-in message and send it now. */
export async function sendCheckin(reservationId: string, gateCode: string, passcode: string): Promise<Row> {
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
       error = NULL, wa_message_id = NULL, sent_at = NULL, delivered_at = NULL, read_at = NULL`,
  ).run(reservationId, gate, code);
  const { id } = db.prepare(`SELECT id FROM messages WHERE reservation_id = ? AND kind = 'checkin'`).get(reservationId) as { id: number };
  return sendMessage(id);
}

/** Apply a WhatsApp status webhook (sent/delivered/read/failed). */
export function applyWhatsAppStatus(waId: string, status: string, timestamp: string | number, error?: string): void {
  const at = new Date(Number(timestamp) * 1000 || Date.now()).toISOString();
  const order = ["sending", "sent", "delivered", "read"];
  const m = db.prepare(`SELECT id, status, with_video FROM messages WHERE wa_message_id = ?`).get(waId) as Row | undefined;
  if (!m) return;
  if (status === "failed") {
    if (m.with_video) {
      // Meta accepts the message first and fetches the video later. Send the code again as text, once.
      db.prepare(`UPDATE messages SET with_video = 0, wa_message_id = NULL WHERE id = ?`).run(m.id);
      console.error(`[whatsapp] message ${m.id} failed with the video (${error ?? "no reason given"}); sending the code as text`);
      void sendMessage(m.id, false).catch((err) => console.error(`[whatsapp] ${(err as Error).message}`));
      return;
    }
    db.prepare(`UPDATE messages SET status = 'failed', error = ? WHERE id = ?`).run(error ?? "WhatsApp reported failure", m.id);
    return;
  }
  if (order.indexOf(status) <= order.indexOf(m.status)) return; // statuses can arrive out of order
  const col = status === "delivered" ? "delivered_at" : status === "read" ? "read_at" : "sent_at";
  db.prepare(`UPDATE messages SET status = ?, ${col} = COALESCE(${col}, ?) WHERE id = ?`).run(status, at, m.id);
}
