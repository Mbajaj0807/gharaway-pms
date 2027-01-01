import { db, getSetting } from "../db.js";
import { localDate, zonedToUtc } from "../time.js";
import { sendTemplate } from "../whatsapp/client.js";
import { fmtDate, messageSettings, renderBody } from "./templates.js";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const MAX_ATTEMPTS = 3;
const RETRY_MINUTES = 5;
const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

/** Name and text exactly as approved in Meta WhatsApp Manager. No confirmation code: Meta takes it for a login code and refuses. */
export const HOST_TEMPLATE = {
  name: "host_booking_alert",
  body: `A new booking has been received for your property. Here are the details of the reservation:

Listing: {{1}}
Guest: {{2}}
Check-in: {{3}}
Check-out: {{4}}
Nights: {{5}}
Number of guests: {{6}}
Payout: {{7}}
Balance: {{8}}

You are receiving this update because you are a host of this property.`,
};

/** The balance counts bookings made from this day on: the first is the one with check-in on 2 January 2027. */
const BALANCE_FROM = "2026-12-31";

/** Payouts added up, booking by booking, up to and including this one. Cancelled bookings don't count. */
export function balanceAfter(r: Row): number {
  const { total } = db
    .prepare(`SELECT COALESCE(SUM(net_revenue), 0) AS total FROM reservations WHERE status = 'confirmed' AND booked_at >= ? AND booked_at <= ?`)
    .get(zonedToUtc(BALANCE_FROM, "00:00"), r.booked_at) as { total: number };
  return total;
}

/** WhatsApp refuses empty values, line breaks and long gaps. */
const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim() || "not known";

export function hostParams(r: Row, listing: string | null | undefined, balance: number): string[] {
  const money = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: r.currency || "INR", currencyDisplay: "code" }).format(n);
  const payout = r.net_revenue == null ? null : money(r.net_revenue);
  return [listing, r.guest_name, fmtDate(r.check_in), fmtDate(r.check_out), r.nights, r.guests, payout, money(balance)].map(clean);
}

/** Queue one alert per host for a new booking. A booking gets its alerts once, whatever changes later. */
export function planHostAlerts(r: Row): void {
  const { phones } = messageSettings().hosts;
  const since = getSetting<string | null>("host_alerts_since", null);
  if (r.status !== "confirmed" || !phones.length || !since || (r.booked_at ?? "") < since || r.check_out < localDate()) return;
  if (db.prepare(`SELECT 1 FROM host_alerts WHERE reservation_id = ?`).get(r.id)) return;
  const add = db.prepare(`INSERT INTO host_alerts (reservation_id, phone, status, due_at) VALUES (?, ?, 'scheduled', ${NOW})`);
  for (const phone of phones) add.run(r.id, phone);
}

export async function sendHostAlert(id: number): Promise<Row> {
  const row = () => db.prepare(`SELECT * FROM host_alerts WHERE id = ?`).get(id) as Row;
  const a = row();
  const r = db.prepare(`SELECT r.*, COALESCE(l.short_name, l.name) AS listing FROM reservations r LEFT JOIN listings l ON l.id = r.listing_id WHERE r.id = ?`).get(a.reservation_id) as Row;
  const stop = r.status !== "confirmed" ? "Booking is not confirmed" : messageSettings().hosts.phones.includes(a.phone) ? null : "No longer a host number in Settings";
  if (stop) {
    db.prepare(`UPDATE host_alerts SET status = 'cancelled', error = ? WHERE id = ?`).run(stop, id);
    return row();
  }
  const params = hostParams(r, r.listing, balanceAfter(r));
  db.prepare(`UPDATE host_alerts SET status = 'sending', body = ?, attempts = attempts + 1 WHERE id = ?`).run(renderBody(HOST_TEMPLATE.body, params), id);
  const result = await sendTemplate(a.phone, HOST_TEMPLATE.name, messageSettings().language, params);
  if (result.ok) {
    db.prepare(`UPDATE host_alerts SET status = 'sent', wa_message_id = ?, error = ?, sent_at = ${NOW} WHERE id = ?`).run(result.messageId ?? null, result.dryRun ? "Dry run: not really sent" : null, id);
  } else {
    const again = a.attempts + 1 < MAX_ATTEMPTS;
    db.prepare(`UPDATE host_alerts SET status = ?, due_at = ?, error = ? WHERE id = ?`).run(
      again ? "scheduled" : "failed",
      new Date(Date.now() + RETRY_MINUTES * 60_000).toISOString(),
      result.error ?? "send failed",
      id,
    );
  }
  return row();
}

let running = false;

/** Called by the scheduler each minute. */
export async function sendDueHostAlerts(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const due = db.prepare(`SELECT id FROM host_alerts WHERE status = 'scheduled' AND due_at <= ? ORDER BY id LIMIT 20`).all(new Date().toISOString()) as Array<{ id: number }>;
    for (const { id } of due) await sendHostAlert(id);
  } finally {
    running = false;
  }
}

/** The host pressed Retry. Only an alert that didn't go out is sent again. */
export async function retryHostAlert(id: number): Promise<Row | undefined> {
  const { changes } = db.prepare(`UPDATE host_alerts SET status = 'scheduled', attempts = 0 WHERE id = ? AND status = 'failed'`).run(id);
  return changes ? sendHostAlert(id) : undefined;
}
