import { applyChange, bookedNights, closeListingNights, hasBooking, isFull, openWhileBooked, reopenListingNights, InputError } from "./calendar.js";
import { config } from "./config.js";
import { db, getSetting, setSetting } from "./db.js";
import { dailyCheck } from "./repull/sync.js";
import { addDays, localDate, localTime } from "./time.js";

/** Wait before trying again after Airbnb or Repull refuses, so a failure can't burn the API plan. */
const RETRY_MS = 10 * 60_000;
const MAX_TRIES = 3;

export interface AutomationSettings {
  /** A booking on one listing closes the same nights on the others. */
  autoBlock: boolean;
  /** After `time`, if tonight is unbooked, sell tonight at these prices. No price = leave that listing alone. */
  tonight: { enabled: boolean; time: string; prices: Record<string, number> };
}

export function automationSettings(): AutomationSettings {
  const s = getSetting<Partial<AutomationSettings>>("automation", {});
  return { autoBlock: s.autoBlock ?? true, tonight: { enabled: false, time: "21:00", prices: {}, ...s.tonight } };
}

export function saveAutomation(input: any): AutomationSettings {
  if (typeof input?.autoBlock !== "boolean" || typeof input?.tonight?.enabled !== "boolean") throw new InputError("autoBlock and tonight.enabled must be true or false");
  const time = String(input.tonight.time ?? "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new InputError("Choose a time");
  const known = new Set((db.prepare(`SELECT id FROM listings`).all() as Array<{ id: string }>).map((l) => String(l.id)));
  const prices: Record<string, number> = {};
  for (const [id, v] of Object.entries(input.tonight.prices ?? {})) {
    if (v === null || v === "") continue;
    const n = Number(v);
    if (!known.has(id)) throw new InputError(`Unknown listing ${id}`);
    if (!Number.isInteger(n) || n < 100 || n > 1_000_000) throw new InputError("Prices must be whole numbers from 100 to 1000000");
    prices[id] = n;
  }
  if (input.tonight.enabled && !Object.keys(prices).length) throw new InputError("Enter a price for at least one listing");
  const next = { autoBlock: input.autoBlock, tonight: { enabled: input.tonight.enabled, time, prices } };
  setSetting("automation", next);
  return next;
}

export function automationView() {
  return { ...automationSettings(), dryRun: config.repull.writesDryRun, tonightResult: getSetting<TonightRun | null>("tonight_run", null), today: localDate() };
}

// ---------------- auto-block ----------------

/** What a run did, in words, for the webhook log. */
export interface BlockNote { ok: boolean; text: string }

let running: Promise<BlockNote[]> | null = null;
let again = false;
let blockedUntil = 0;

/**
 * Make the other listings match the bookings: close nights that got booked, reopen nights this app
 * closed whose booking is gone. Safe to call any time; does nothing when all is in order.
 * `fresh`: something just changed, so don't sit out an earlier failure's waiting time.
 */
export function syncBlocks(fresh = false): Promise<BlockNote[]> {
  if (fresh) blockedUntil = 0;
  if (running) {
    again ||= fresh;
    return running;
  }
  running = (async () => {
    const notes: BlockNote[] = [];
    do {
      again = false;
      notes.push(...(await syncBlocksOnce()));
    } while (again);
    return notes;
  })().finally(() => (running = null));
  return running;
}

async function syncBlocksOnce(): Promise<BlockNote[]> {
  if (config.repull.writesDryRun) return [{ ok: false, text: "Auto-block skipped: Airbnb changes are in dry run" }];
  if (!automationSettings().autoBlock) return [{ ok: false, text: "Auto-block skipped: it is turned off" }];
  if (Date.now() < blockedUntil) return [{ ok: false, text: "Auto-block is waiting to try again after a failure" }];
  let ok = true;
  const notes: BlockNote[] = [];
  const names = new Map((db.prepare(`SELECT id, COALESCE(short_name, name) AS name FROM listings`).all() as Array<{ id: string; name: string }>).map((l) => [String(l.id), l.name]));
  const note = (id: string, verb: string, dates: string[], r: { ok: boolean; results: Array<{ error: string | null }> }) =>
    notes.push({ ok: r.ok, text: `${names.get(id) ?? id}: ${r.ok ? verb : `could not be ${verb}`} on Airbnb for ${dates.join(", ")}${r.ok ? "" : ` - ${r.results[0]?.error}. Trying again in ${RETRY_MS / 60_000} minutes`}` });
  for (const [listingId, dates] of openWhileBooked()) {
    const r = await closeListingNights(listingId, dates);
    ok &&= r.ok;
    note(listingId, "closed", dates, r);
    console.log(`[auto-block] ${listingId}: closed ${dates.length} night(s)${r.ok ? "" : ` FAILED ${r.results[0]?.error}`}`);
  }

  const today = localDate();
  const booked = bookedNights(today, addDays(today, 366));
  const rows = db.prepare(`SELECT listing_id, date FROM auto_blocks WHERE date >= ? ORDER BY date`).all(today) as Array<{ listing_id: string; date: string }>;
  const free = new Map<string, string[]>();
  for (const r of rows) if (!isFull(booked.get(r.date)) && !hasBooking(booked.get(r.date), r.listing_id)) free.set(r.listing_id, [...(free.get(r.listing_id) ?? []), r.date]);
  for (const [listingId, dates] of free) {
    const r = await reopenListingNights(listingId, dates);
    ok &&= r.ok;
    note(listingId, "reopened", dates, r);
    console.log(`[auto-block] ${listingId}: reopened ${dates.length} night(s)${r.ok ? "" : ` FAILED ${r.results[0]?.error}`}`);
  }
  db.prepare(`DELETE FROM auto_blocks WHERE date < ?`).run(today);
  if (!ok) blockedUntil = Date.now() + RETRY_MS;
  return notes;
}

// ---------------- tonight's price ----------------

interface TonightRun { date: string; status: "changed" | "booked" | "nothing" | "failed"; tries: number; at: string; detail: string | null }

/** Runs every minute; acts once a day after the chosen time. Only tonight's price changes. */
export async function tonightPrice(now = new Date()): Promise<TonightRun | null> {
  const { tonight } = automationSettings();
  if (!tonight.enabled || config.repull.writesDryRun) return null;
  const today = localDate(now);
  if (localTime(now) < tonight.time) return null;
  const last = getSetting<TonightRun | null>("tonight_run", null);
  const tries = last?.date === today ? last.tries : 0;
  if (last?.date === today && (last.status !== "failed" || tries >= MAX_TRIES || now.getTime() - Date.parse(last.at) < RETRY_MS)) return null;

  const finish = (status: TonightRun["status"], detail: string | null = null): TonightRun => {
    const run = { date: today, status, tries: tries + 1, at: now.toISOString(), detail };
    setSetting("tonight_run", run);
    console.log(`[tonight's price] ${today}: ${status}${detail ? ` - ${detail}` : ""}`);
    return run;
  };
  try {
    // Ask Repull for new bookings first (1 call): a missed webhook must not reprice a sold night.
    await dailyCheck();
    if (bookedNights(today, addDays(today, 1)).get(today)?.length) return finish("booked");
    const open = new Map(
      (db.prepare(`SELECT listing_id, price FROM calendar_days WHERE date = ? AND available = 1`).all(today) as Array<{ listing_id: string; price: number | null }>).map((r) => [r.listing_id, r.price]),
    );
    const byPrice = new Map<number, string[]>();
    for (const [id, price] of Object.entries(tonight.prices)) if (open.has(id) && open.get(id) !== price) byPrice.set(price, [...(byPrice.get(price) ?? []), id]);
    if (!byPrice.size) return finish("nothing");
    const errors: string[] = [];
    for (const [price, listingIds] of byPrice) {
      const r = await applyChange({ listingIds, dates: [today], price });
      errors.push(...r.results.filter((x) => !x.ok).map((x) => `${x.name}: ${x.error}`));
    }
    return errors.length ? finish("failed", errors.join("; ")) : finish("changed");
  } catch (err) {
    return finish("failed", (err as Error).message);
  }
}
