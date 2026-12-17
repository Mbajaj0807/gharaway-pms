import { config } from "./config.js";
import { db } from "./db.js";
import { addDays, daysBetween, localDate } from "./time.js";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * All listings are different ways to rent ONE place: only `config.propertyUnits` (1) booking per night.
 * So capacity is nights x units, not nights x listings, and a listing's "occupancy" is its share of those nights.
 */
export interface Metrics {
  netRevenue: number; // what Airbnb pays the host, split across nights
  grossRevenue: number; // what guests paid
  deductions: number; // everything taken off before the payout: Airbnb fees and taxes
  bookedNights: number; // nights sold (for one listing: that listing's nights)
  availableNights: number; // nights the place could be sold: days x units - blocked nights
  blockedNights: number;
  occupancy: number; // bookedNights / availableNights (for one listing: its share of the place)
  avgNightlyPrice: number; // room price after discounts / booked nights
  revpar: number; // net revenue / available nights
  stays: number; // bookings checking in within the period
  avgPayoutPerStay: number; // net revenue of those stays / stays
  avgLengthOfStay: number;
}

export interface Period {
  from: string; // inclusive, local date
  to: string; // exclusive
}

const r0 = (n: number) => Math.round(n);

/** First night we have data for; nights before it aren't counted as available. */
function dataStart(): string | null {
  return (db.prepare(`SELECT MIN(check_in) AS d FROM reservations`).get() as { d: string | null }).d;
}

/** Nights in [from, to) when the whole place is closed: every listing unavailable and nothing booked. */
function propertyBlocked(from: string, to: string, booked: Set<string>): number {
  const listings = (db.prepare(`SELECT COUNT(*) AS n FROM listings`).get() as { n: number }).n;
  if (!listings) return 0;
  const dates = db
    .prepare(
      `SELECT date FROM blocked_nights WHERE date >= ? AND date < ?
       GROUP BY date HAVING COUNT(DISTINCT listing_id) = ?`,
    )
    .all(from, to, listings) as Array<{ date: string }>;
  return dates.filter((d) => !booked.has(d.date)).length;
}

/** Metrics for [from, to) in local dates, for the whole place or one listing. */
export function metrics(from: string, to: string, listingId?: string): Metrics {
  const rows = db
    .prepare(`SELECT * FROM reservations WHERE status != 'cancelled' AND check_in < ? AND check_out > ?`)
    .all(to, from) as Row[];

  const bookedDates = new Set<string>(); // whole place
  let net = 0,
    gross = 0,
    ded = 0,
    listingNights = 0,
    roomPrice = 0,
    stays = 0,
    stayNet = 0,
    stayNights = 0;

  for (const r of rows) {
    const s0 = r.check_in > from ? r.check_in : from;
    const end = r.check_out < to ? r.check_out : to;
    for (let d = s0; d < end; d = addDays(d, 1)) bookedDates.add(d);
    if (listingId && String(r.listing_id) !== listingId) continue;

    const inRange = Math.max(0, daysBetween(s0, end));
    const share = inRange / (r.nights || 1);
    listingNights += inRange;
    net += (r.net_revenue ?? 0) * share;
    gross += (r.gross_total ?? 0) * share;
    ded += ((r.gross_total ?? 0) - (r.net_revenue ?? 0)) * share;
    roomPrice += ((r.accommodation ?? 0) - (r.discounts ?? 0)) * share;
    if (r.check_in >= from && r.check_in < to) {
      stays++;
      stayNet += r.net_revenue ?? 0;
      stayNights += r.nights ?? 0;
    }
  }

  const first = dataStart();
  const start = first && first > from ? first : from;
  const days = first ? Math.max(0, daysBetween(start, to)) : 0;
  const blocked = first && start < to ? propertyBlocked(start, to, bookedDates) : 0;
  const available = Math.max(0, (days - blocked) * config.propertyUnits);
  const sold = listingId ? listingNights : Math.min(bookedDates.size * config.propertyUnits, listingNights);

  return {
    netRevenue: r0(net),
    grossRevenue: r0(gross),
    deductions: r0(ded),
    bookedNights: sold,
    availableNights: available,
    blockedNights: blocked,
    occupancy: available ? Math.min(1, sold / available) : 0,
    avgNightlyPrice: listingNights ? r0(roomPrice / listingNights) : 0,
    revpar: available ? r0(net / available) : 0,
    stays,
    avgPayoutPerStay: stays ? r0(stayNet / stays) : 0,
    avgLengthOfStay: stays ? Math.round((stayNights / stays) * 10) / 10 : 0,
  };
}

export const monthStart = (d: string) => `${d.slice(0, 7)}-01`;

/** Add months to a date, keeping the day but clamping to the month's length (31 Mar - 1 month = 28/29 Feb). */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

/** The same dates one month (or year) earlier: 1–14 Dec -> 1–14 Nov. */
export function samePeriodBefore(p: Period, months: number): Period {
  const from = addMonths(p.from, -months);
  const lastDay = addMonths(addDays(p.to, -1), -months); // last included day, clamped
  const to = addDays(lastDay, 1);
  return { from, to: to > p.from ? p.from : to };
}

/** This month so far (1st to today, inclusive) and the same dates last month. */
export function monthToDate(today = localDate()): { current: Period; previous: Period } {
  const current = { from: monthStart(today), to: addDays(today, 1) };
  return { current, previous: samePeriodBefore(current, 1) };
}

export function analytics(year: number, listingId?: string) {
  const today = localDate();
  const months = Array.from({ length: 12 }, (_, i) => {
    const from = `${year}-${String(i + 1).padStart(2, "0")}-01`;
    return { month: from.slice(0, 7), ...metrics(from, addMonths(from, 1), listingId) };
  });

  // Current year: 1 Jan to today vs the same dates last year. Past years: the full year.
  const yearFrom = `${year}-01-01`;
  const yearTo = `${year + 1}-01-01`;
  const current: Period =
    today >= yearFrom && today < yearTo ? { from: yearFrom, to: addDays(today, 1) } : { from: yearFrom, to: yearTo };
  const previous = samePeriodBefore(current, 12);

  const listings = db.prepare(`SELECT id, name, short_name, color FROM listings ORDER BY name`).all() as Row[];
  return {
    year,
    period: current,
    previousPeriod: previous,
    units: config.propertyUnits,
    months,
    total: metrics(current.from, current.to, listingId),
    previous: metrics(previous.from, previous.to, listingId),
    byListing: listings.map((l) => ({ ...l, ...metrics(current.from, current.to, String(l.id)) })),
    onTheBooks: metrics(today, addDays(today, 30), listingId),
  };
}
