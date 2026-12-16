import { config } from "./config.js";
import { db, getSetting, tx } from "./db.js";
import { repullSend } from "./repull/client.js";
import { addDays, localDate } from "./time.js";

/** Days ahead the calendar shows and can change (Repull caps a read at 366 days). */
export const HORIZON_DAYS = 365;

export class InputError extends Error {}

interface ListingRow { id: string; name: string; short_name: string | null; color: string | null; currency: string | null }
interface DayRow { listing_id: string; date: string; available: number; price: number | null; min_nights: number | null }
export interface Stay { status: string; id: string; listing_id: string; guest_name: string | null; check_in: string; check_out: string }

const allListings = () =>
  db.prepare(`SELECT id, name, short_name, color, currency FROM listings ORDER BY name`).all() as unknown as ListingRow[];

/** Every booked night in [from, to): date -> the stays on it, whichever listing they came through. */
export function bookedNights(from: string, to: string): Map<string, Stay[]> {
  const rows = db
    .prepare(
      `SELECT id, status, listing_id, guest_name, check_in, check_out FROM reservations
       WHERE status != 'cancelled' AND check_out > ? AND check_in < ?`,
    )
    .all(from, to) as unknown as Stay[];
  const out = new Map<string, Stay[]>();
  for (const r of rows)
    for (let d = r.check_in < from ? from : r.check_in; d < r.check_out && d < to; d = addDays(d, 1))
      out.set(d, [...(out.get(d) ?? []), r]);
  return out;
}

/** The place can't take another booking that night (all listings are the same place). */
export const isFull = (stays: Stay[] | undefined) => (stays?.length ?? 0) >= config.propertyUnits;

export const hasBooking = (stays: Stay[] | undefined, listingId: string) => Boolean(stays?.some((s) => String(s.listing_id) === listingId));

function dayRows(from: string, to: string): Map<string, DayRow> {
  const rows = db.prepare(`SELECT * FROM calendar_days WHERE date >= ? AND date < ?`).all(from, to) as unknown as DayRow[];
  return new Map(rows.map((r) => [`${r.listing_id}|${r.date}`, r]));
}

/** Nights booked through one listing that another listing still sells. Requests still waiting for an answer don't count. */
export function openWhileBooked(): Map<string, string[]> {
  const from = localDate();
  const to = addDays(from, HORIZON_DAYS);
  const booked = bookedNights(from, to);
  const out = new Map<string, string[]>();
  for (const row of dayRows(from, to).values()) {
    const stays = booked.get(row.date)?.filter((s) => s.status === "confirmed");
    if (row.available && isFull(stays) && !stays!.some((s) => String(s.listing_id) === row.listing_id))
      out.set(row.listing_id, [...(out.get(row.listing_id) ?? []), row.date].sort());
  }
  return out;
}

export function calendarView(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InputError("month must be YYYY-MM");
  const from = `${month}-01`;
  const to = `${addDays(from, 31).slice(0, 7)}-01`;
  const today = localDate();
  const listings = allListings();
  const booked = bookedNights(from, to);
  const rows = dayRows(from, to);
  const days = [];
  for (let date = from; date < to; date = addDays(date, 1)) {
    const stays = booked.get(date) ?? [];
    days.push({
      date,
      past: date < today,
      full: isFull(stays),
      cells: listings.map((l) => {
        const own = stays.find((s) => String(s.listing_id) === String(l.id));
        const row = rows.get(`${l.id}|${date}`);
        const state = own ? "booked" : !row ? "unknown" : row.available ? "open" : isFull(stays) ? "closed_booked" : "closed";
        return {
          listingId: String(l.id),
          state,
          price: row?.price ?? null,
          minNights: row?.min_nights ?? null,
          booking: own ? { id: own.id, guest: own.guest_name } : null,
          risk: state === "open" && isFull(stays.filter((s) => s.status === "confirmed")),
        };
      }),
    });
  }
  return {
    today,
    month,
    lastDate: addDays(today, HORIZON_DAYS - 1),
    dryRun: config.repull.writesDryRun,
    lastSync: getSetting<string | null>("last_availability_sync", null),
    hasPrices: Boolean(db.prepare(`SELECT 1 FROM calendar_days LIMIT 1`).get()),
    listings: listings.map((l) => ({ ...l, id: String(l.id) })),
    days,
    risks: [...openWhileBooked()].map(([listingId, dates]) => ({ listingId, dates })),
    changes: db.prepare(`SELECT * FROM airbnb_changes ORDER BY id DESC LIMIT 8`).all(),
  };
}

// ---------------- changes ----------------

export interface ChangeInput { listingIds?: unknown; dates?: unknown; price?: unknown; available?: unknown; minNights?: unknown }
interface Values { price?: number; available?: boolean; minNights?: number }

function optionalInt(v: unknown, label: string, min: number, max: number): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new InputError(`${label} must be a whole number from ${min} to ${max}`);
  return n;
}

/** Check a change and say exactly what it would do. Sends nothing. */
export function planChange(input: ChangeInput) {
  const listings = allListings();
  const ids = [...new Set((Array.isArray(input.listingIds) ? input.listingIds : []).map(String))];
  if (!ids.length) throw new InputError("Choose at least one listing");
  const chosen = ids.map((id) => {
    const l = listings.find((x) => String(x.id) === id);
    if (!l) throw new InputError(`Unknown listing ${id}`);
    return l;
  });

  const today = localDate();
  const end = addDays(today, HORIZON_DAYS);
  const dates = [...new Set((Array.isArray(input.dates) ? input.dates : []).map(String))].sort();
  if (!dates.length) throw new InputError("Choose at least one date");
  for (const d of dates) {
    const real = /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && addDays(d, 0) === d;
    if (!real) throw new InputError(`Invalid date ${d}`);
    if (d < today) throw new InputError("Past dates can't be changed");
    if (d >= end) throw new InputError(`Dates can be changed up to ${addDays(end, -1)}`);
  }

  const values: Values = {};
  const price = optionalInt(input.price, "Price", 100, 1_000_000);
  const minNights = optionalInt(input.minNights, "Minimum nights", 1, 365);
  if (price !== undefined) values.price = price;
  if (minNights !== undefined) values.minNights = minNights;
  if (input.available !== undefined && input.available !== null) {
    if (typeof input.available !== "boolean") throw new InputError("available must be true or false");
    values.available = input.available;
  }
  if (!Object.keys(values).length) throw new InputError("Nothing to change: set a price, minimum nights, or open/close");

  // Booked nights are left alone on every listing: reopening one would invite a double booking.
  const booked = bookedNights(today, end);
  const touched = dates.filter((d) => !isFull(booked.get(d)) && !booked.get(d)?.some((s) => ids.includes(String(s.listing_id))));
  const skipped = dates.filter((d) => !touched.includes(d));

  const rows = dayRows(today, end);
  const warnings: string[] = [];
  const perListing = chosen.map((l) => {
    const now = touched.map((d) => rows.get(`${l.id}|${d}`));
    const prices = now.map((r) => r?.price).filter((p): p is number => p != null);
    const range = prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null;
    const label = l.short_name || l.name;
    if (price !== undefined && range && price < range.min * 0.5) warnings.push(`${label}: ₹${price} is less than half the current price (from ₹${range.min}).`);
    if (price !== undefined && range && price > range.max * 2) warnings.push(`${label}: ₹${price} is more than double the current price (up to ₹${range.max}).`);
    const promos = getSetting<{ promotions?: Array<{ type: string; on: boolean }> } | null>(`discounts:${l.id}`, null)?.promotions ?? [];
    if (price !== undefined && promos.some((p) => p.type === "custom" && p.on))
      warnings.push(`${label} has a custom promotion running on Airbnb. On promoted nights Airbnb sets the price itself, so this price may not show until the promotion ends.`);
    return {
      listingId: String(l.id),
      name: label,
      color: l.color,
      priceNow: range,
      openNow: now.filter((r) => r?.available === 1).length,
      closedNow: now.filter((r) => r?.available === 0).length,
    };
  });
  return { dryRun: config.repull.writesDryRun, values, dates: touched, skipped, perListing, warnings };
}

interface WriteResult { ok: boolean; dryRun: boolean; calls: number; results: Array<{ listingId: string; name: string; ok: boolean; error: string | null }>; keptClosed: string[] }

/* eslint-disable @typescript-eslint/no-explicit-any */
async function write(listingIds: string[], dates: string[], values: Values): Promise<WriteResult> {
  const names = new Map(allListings().map((l) => [String(l.id), l.short_name || l.name]));
  const body = { ...values, dates };
  const single = listingIds.length === 1;
  const res = single
    ? await repullSend<any>("PUT", `/v1/availability/${encodeURIComponent(listingIds[0])}`, body, "write:calendar")
    : await repullSend<any>("PATCH", `/v1/availability/batch`, { ...body, propertyIds: listingIds }, "write:calendar");

  if (res.dryRun) {
    logChange(listingIds, dates, values, "dry_run", null);
    return { ok: true, dryRun: true, calls: 0, results: listingIds.map((id) => ({ listingId: id, name: names.get(id) ?? id, ok: true, error: null })), keptClosed: [] };
  }

  const httpError = res.ok ? null : apiError(res.body, res.status);
  const synced = res.body?.synced ?? {};
  const channels: any[] = Array.isArray(synced.channels) ? synced.channels : [];
  const results = listingIds.map((id) => {
    let error = httpError;
    if (!error) {
      const mine = channels.filter((c) => String(c.listingId) === id);
      const failed = mine.find((c) => c.status === "failed");
      if (failed) error = failed.authError ? "Airbnb needs reconnecting in Repull" : (failed.error ?? "Airbnb refused the change");
      // No per-channel detail for this listing: only trust the totals.
      else if (!mine.length && (Number(synced.failed) > 0 || !(Number(synced.succeeded) > 0))) error = "Repull didn't confirm that Airbnb took the change";
    }
    return { listingId: id, name: names.get(id) ?? id, ok: !error, error };
  });

  const kept: any[] = Array.isArray(res.body?.keptClosed) ? res.body.keptClosed : [];
  const keptKeys = new Set(kept.map((k) => `${k.listingId}|${k.date}`));
  const okIds = results.filter((r) => r.ok).map((r) => r.listingId);
  if (okIds.length) saveLocally(okIds, dates, values, keptKeys);
  const failedText = results.filter((r) => !r.ok).map((r) => `${r.name}: ${r.error}`).join("; ");
  logChange(listingIds, dates, values, okIds.length === listingIds.length ? "sent" : okIds.length ? "partial" : "failed", failedText || null);
  return { ok: !failedText, dryRun: false, calls: 1, results, keptClosed: [...new Set(kept.map((k) => String(k.date)))] };
}

export function apiError(body: any, status: number): string {
  return body?.error?.message ?? body?.message ?? (typeof body?.error === "string" ? body.error : null) ?? `Repull answered HTTP ${status}`;
}

/** Mirror an accepted write, so the page is right without another API call. */
function saveLocally(ids: string[], dates: string[], v: Values, kept: Set<string>): void {
  const up = db.prepare(
    `INSERT INTO calendar_days (listing_id, date, available, price, min_nights) VALUES (?, ?, COALESCE(?, 0), ?, ?)
     ON CONFLICT(listing_id, date) DO UPDATE SET available = COALESCE(?, available), price = COALESCE(excluded.price, price), min_nights = COALESCE(excluded.min_nights, min_nights)`,
  );
  const block = db.prepare(`INSERT OR IGNORE INTO blocked_nights (listing_id, date) VALUES (?, ?)`);
  const unblock = db.prepare(`DELETE FROM blocked_nights WHERE listing_id = ? AND date = ?`);
  const booked = bookedNights(dates[0], addDays(dates[dates.length - 1], 1));
  tx(() => {
    for (const id of ids)
      for (const d of dates) {
        const available = v.available === undefined || kept.has(`${id}|${d}`) ? null : v.available ? 1 : 0;
        up.run(id, d, available, v.price ?? null, v.minNights ?? null, available);
        if (available === 1) unblock.run(id, d);
        // Same rule as the weekly check: closed because of a booking isn't "blocked".
        if (available === 0 && !booked.has(d)) block.run(id, d);
      }
  });
}

export function logChange(listingIds: string[], dates: string[], values: object, status: string, error: string | null): void {
  db.prepare(`INSERT INTO airbnb_changes (listing_ids, dates, change, status, error) VALUES (?, ?, ?, ?, ?)`).run(
    JSON.stringify(listingIds), JSON.stringify(dates), JSON.stringify(values), status, error,
  );
}

export async function applyChange(input: ChangeInput): Promise<WriteResult> {
  const plan = planChange(input);
  if (!plan.dates.length) throw new InputError("Every chosen night is booked, so there is nothing to change");
  const result = await write(plan.perListing.map((l) => l.listingId), plan.dates, plan.values);
  // Opened or blocked by hand: from now on that's the host's choice, so auto-block won't undo it.
  if (!result.dryRun && plan.values.available !== undefined) {
    const forget = db.prepare(`DELETE FROM auto_blocks WHERE listing_id = ? AND date = ?`);
    for (const r of result.results) if (r.ok) for (const d of plan.dates) forget.run(r.listingId, d);
  }
  return result;
}

export async function closeListingNights(id: string, dates: string[]): Promise<WriteResult> {
  const r = await write([id], dates, { available: false });
  if (r.ok && !r.dryRun) {
    const remember = db.prepare(`INSERT OR IGNORE INTO auto_blocks (listing_id, date) VALUES (?, ?)`);
    for (const d of dates) remember.run(id, d);
  }
  return r;
}

export async function reopenListingNights(id: string, dates: string[]): Promise<WriteResult> {
  const r = await write([id], dates, { available: true });
  if (r.ok && !r.dryRun) {
    const forget = db.prepare(`DELETE FROM auto_blocks WHERE listing_id = ? AND date = ?`);
    // Also the nights Repull kept closed: it knows a booking we don't, so stop asking.
    for (const d of dates) forget.run(id, d);
  }
  return r;
}

/** Close nights that are booked through another listing but still open here. One call per listing. */
export async function closeBookedNights(): Promise<WriteResult> {
  const out: WriteResult = { ok: true, dryRun: config.repull.writesDryRun, calls: 0, results: [], keptClosed: [] };
  for (const [id, dates] of openWhileBooked()) {
    const r = await closeListingNights(id, dates);
    out.ok &&= r.ok;
    out.calls += r.calls;
    out.results.push(...r.results);
  }
  return out;
}
