import { db, getSetting } from "../db.js";
import { addDays, localDate, zonedToUtc } from "../time.js";
import { planHostAlerts } from "./hosts.js";
import { messageSettings, type MessageSettings } from "./templates.js";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const AFTER_STAY = ["checkout", "review"] as const;

const dueAt = (kind: (typeof AFTER_STAY)[number], checkOut: string, s: MessageSettings) =>
  kind === "checkout" ? zonedToUtc(checkOut, s.checkoutSendTime) : zonedToUtc(addDays(checkOut, 1), s.reviewSendTime);

/**
 * Keep a booking's automatic messages in step with the booking:
 * - confirmation: sent right away for bookings made after the app was set up
 * - checkout reminder: on check-out day at the configured time
 * - review request: the day after check-out at the configured time
 * - check-in: never automatic; the host sends it with the door code
 * With guest messages off, none of these are planned. The hosts' own alert is planned either way.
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

  planHostAlerts(r);
  const settings = messageSettings();
  if (!settings.guestMessages) return;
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

  for (const kind of AFTER_STAY) {
    const due = dueAt(kind, r.check_out, settings);
    if (existing.get(kind) === "scheduled") {
      db.prepare(`UPDATE messages SET due_at = ? WHERE reservation_id = ? AND kind = ? AND status = 'scheduled'`).run(due, r.id, kind);
    } else if (settings.templates[kind].enabled && !existing.has(kind) && due > now) {
      db.prepare(`INSERT OR IGNORE INTO messages (reservation_id, kind, status, due_at) VALUES (?, ?, 'scheduled', ?)`).run(r.id, kind, due);
    }
  }
}

/** After a send time setting changes, move every pending checkout reminder and review request. */
export function rescheduleAfterStay(): number {
  const settings = messageSettings();
  const rows = db
    .prepare(
      `SELECT m.id, m.kind, r.check_out FROM messages m JOIN reservations r ON r.id = m.reservation_id
       WHERE m.kind IN ('checkout', 'review') AND m.status = 'scheduled'`,
    )
    .all() as Array<{ id: number; kind: (typeof AFTER_STAY)[number]; check_out: string }>;
  const upd = db.prepare(`UPDATE messages SET due_at = ? WHERE id = ?`);
  for (const row of rows) upd.run(dueAt(row.kind, row.check_out, settings), row.id);
  return rows.length;
}
