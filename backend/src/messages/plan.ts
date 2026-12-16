import { db, getSetting } from "../db.js";
import { localDate, zonedToUtc } from "../time.js";
import { messageSettings } from "./templates.js";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Keep a booking's automatic messages in step with the booking:
 * - confirmation: sent right away for bookings made after the app was set up
 * - checkout + review: on check-out day at the configured time
 * - check-in: never automatic; the host sends it with the door code
 * Cancelled bookings get their pending messages cancelled.
 */
export function planMessages(r: Row | undefined, _ctx: { isNew: boolean; source: "webhook" | "sync" }): void {
  if (!r) return;

  if (r.status === "cancelled") {
    db.prepare(
      `UPDATE messages SET status = 'cancelled', error = NULL
       WHERE reservation_id = ? AND status IN ('scheduled', 'failed')`,
    ).run(r.id);
    return;
  }
  if (r.status !== "confirmed") return;

  const settings = messageSettings();
  const today = localDate();
  const now = new Date().toISOString();
  const existing = new Map(
    (db.prepare(`SELECT kind, status FROM messages WHERE reservation_id = ?`).all(r.id) as Array<{ kind: string; status: string }>).map(
      (m) => [m.kind, m.status],
    ),
  );

  // Re-confirmed after a cancellation: revive what was cancelled.
  db.prepare(`DELETE FROM messages WHERE reservation_id = ? AND status = 'cancelled'`).run(r.id);
  for (const [kind, status] of existing) if (status === "cancelled") existing.delete(kind);

  const automationSince = getSetting<string>("automation_since", now);
  if (
    settings.templates.confirmation.enabled &&
    !existing.has("confirmation") &&
    r.check_out >= today &&
    (r.booked_at ?? "") >= automationSince
  ) {
    db.prepare(`INSERT OR IGNORE INTO messages (reservation_id, kind, status, due_at) VALUES (?, 'confirmation', 'scheduled', ?)`).run(r.id, now);
  }

  const checkoutDue = zonedToUtc(r.check_out, settings.checkoutSendTime);
  if (existing.get("checkout") === "scheduled") {
    db.prepare(`UPDATE messages SET due_at = ? WHERE reservation_id = ? AND kind = 'checkout' AND status = 'scheduled'`).run(checkoutDue, r.id);
  } else if (settings.templates.checkout.enabled && !existing.has("checkout") && checkoutDue > now) {
    db.prepare(`INSERT OR IGNORE INTO messages (reservation_id, kind, status, due_at) VALUES (?, 'checkout', 'scheduled', ?)`).run(r.id, checkoutDue);
  }
}

/** After the send time setting changes, move every pending checkout message. */
export function rescheduleCheckouts(): number {
  const { checkoutSendTime } = messageSettings();
  const rows = db
    .prepare(
      `SELECT m.id, r.check_out FROM messages m JOIN reservations r ON r.id = m.reservation_id
       WHERE m.kind = 'checkout' AND m.status = 'scheduled'`,
    )
    .all() as Array<{ id: number; check_out: string }>;
  const upd = db.prepare(`UPDATE messages SET due_at = ? WHERE id = ?`);
  for (const row of rows) upd.run(zonedToUtc(row.check_out, checkoutSendTime), row.id);
  return rows.length;
}
