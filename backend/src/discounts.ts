import { InputError, apiError, logChange } from "./calendar.js";
import { config } from "./config.js";
import { db, getSetting, setSetting } from "./db.js";
import { repullGet, repullSend } from "./repull/client.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Tier { minNights: number; percent: number }
interface Promotion { type: string; label: string; description: string; on: boolean; id: string | null; status: string | null; percent: number | null; canAdd: boolean; canRemove: boolean; reason: string | null }
interface Discounts {
  fetchedAt: string;
  currency: string | null;
  basePrice: number | null;
  weekendPrice: number | null;
  lengthOfStay: Tier[];
  /** Booked at most `days` before arrival. */
  lastMinute: Array<{ days: number; percent: number }>;
  /** Any other Airbnb rule, shown as it is. View only. */
  otherRules: Array<{ type: string; threshold: number | null; change: number; unit: string }>;
  promotions: Promotion[];
  promotionsError: string | null;
}

const key = (id: string) => `discounts:${id}`;
const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const listings = () => db.prepare(`SELECT id, name, short_name, color FROM listings ORDER BY name`).all() as Array<{ id: string; name: string; short_name: string | null; color: string }>;

function requireListing(id: string): void {
  if (!listings().some((l) => String(l.id) === id)) throw new InputError(`Unknown listing ${id}`);
}

export function parsePricing(body: any): Omit<Discounts, "fetchedAt" | "promotions" | "promotionsError"> {
  const p = body?.data?.pricing ?? {};
  const out = {
    currency: p.listingCurrency ?? null,
    basePrice: num(p.defaultDailyPrice),
    weekendPrice: num(p.weekendPrice),
    lengthOfStay: [] as Tier[],
    lastMinute: [] as Discounts["lastMinute"],
    otherRules: [] as Discounts["otherRules"],
  };
  for (const r of Array.isArray(p.defaultPricingRules) ? p.defaultPricingRules : []) {
    const change = Number(r.priceChange);
    const days = Number(r.thresholdOne);
    const off = r.priceChangeType === "PERCENT" && change < 0;
    if (off && r.ruleType === "STAYED_AT_LEAST_X_DAYS") out.lengthOfStay.push({ minNights: days, percent: -change });
    else if (off && r.ruleType === "BOOKED_WITHIN_AT_MOST_X_DAYS") out.lastMinute.push({ days, percent: -change });
    else out.otherRules.push({ type: String(r.ruleType), threshold: num(r.thresholdOne), change, unit: String(r.priceChangeType) });
  }
  out.lengthOfStay.sort((a, b) => a.minNights - b.minNights);
  out.lastMinute.sort((a, b) => a.days - b.days);
  return out;
}

export function parsePromotions(catalog: any, list: any): Promotion[] {
  const entries: any[] = (catalog?.data?.channels ?? []).find((c: any) => c.channel === "airbnb")?.entries ?? [];
  const mine: any[] = (list?.data ?? []).filter((p: any) => p.channel === "airbnb");
  return entries.map((e) => {
    const p = mine.find((x) => x.type === e.type && ["active", "scheduled"].includes(x.status));
    return {
      type: e.type,
      label: e.label ?? e.type,
      description: e.description ?? "",
      on: Boolean(p),
      id: p?.id ? String(p.id) : null,
      status: p?.status ?? null,
      percent: num(p?.discount?.percent),
      canAdd: !p && e.available !== false,
      canRemove: Boolean(p && p.removable !== false),
      reason: e.unavailableReason ?? null,
    };
  });
}

export function discountsView() {
  return {
    dryRun: config.repull.writesDryRun,
    listings: listings().map((l) => ({ id: String(l.id), name: l.short_name || l.name, color: l.color, discounts: getSetting<Discounts | null>(key(String(l.id)), null) })),
  };
}

/** 4 read calls: pricing settings, stay discounts, promotions, promotion catalog. */
export async function refreshDiscounts(id: string): Promise<Discounts> {
  requireListing(id);
  const e = encodeURIComponent(id);
  const pricing = await repullGet<any>(`/v1/channels/airbnb/listings/${e}/pricing`, "read:discounts");
  if (!pricing.ok) throw new Error(apiError(pricing.body, pricing.status));
  // The pricing copy can still list old stay discounts after a change; this endpoint has the current ones.
  const stay = await repullGet<any>(`/v1/listings/${e}/pricing/length-of-stay`, "read:discounts");
  if (!stay.ok || !Array.isArray(stay.body?.data?.discounts)) throw new Error(apiError(stay.body, stay.status));
  const list = await repullGet<any>(`/v1/listings/${e}/promotions?refresh=true`, "read:discounts");
  const catalog = await repullGet<any>(`/v1/listings/${e}/promotions/catalog`, "read:discounts");
  const ok = list.ok && catalog.ok;
  const next: Discounts = {
    fetchedAt: new Date().toISOString(),
    ...parsePricing(pricing.body),
    lengthOfStay: stay.body.data.discounts.map((t: any) => ({ minNights: Number(t.minNights), percent: Number(t.percent) })),
    promotions: ok ? parsePromotions(catalog.body, list.body) : [],
    promotionsError: ok ? null : apiError(list.ok ? catalog.body : list.body, list.ok ? catalog.status : list.status),
  };
  setSetting(key(id), next);
  return next;
}

function cached(id: string): Discounts {
  requireListing(id);
  const d = getSetting<Discounts | null>(key(id), null);
  if (!d) throw new InputError("Load this listing's discounts from Airbnb first");
  return d;
}

export function checkTiers(input: unknown): Tier[] {
  if (!Array.isArray(input)) throw new InputError("discounts must be a list");
  if (input.length > 10) throw new InputError("Airbnb takes at most 10 tiers");
  const tiers = input.map((t) => ({ minNights: Number(t?.minNights), percent: Number(t?.percent) })).sort((a, b) => a.minNights - b.minNights);
  tiers.forEach((t, i) => {
    if (!Number.isInteger(t.minNights) || t.minNights < 2 || t.minNights > 90) throw new InputError("Nights must be a whole number from 2 to 90");
    if (!Number.isInteger(t.percent) || t.percent < 1 || t.percent > 99) throw new InputError("Discount must be a whole percent from 1 to 99");
    if (i && t.minNights === tiers[i - 1].minNights) throw new InputError(`${t.minNights} nights is listed twice`);
    if (i && t.percent < tiers[i - 1].percent) throw new InputError("A longer stay can't get a smaller discount");
  });
  return tiers;
}

/** Replaces the length-of-stay tiers; Repull keeps last-minute and early-bird discounts. */
export async function setLengthOfStay(id: string, input: unknown) {
  const current = cached(id);
  const discounts = checkTiers(input);
  const res = await repullSend<any>("PUT", `/v1/listings/${encodeURIComponent(id)}/pricing/length-of-stay`, { discounts, channels: ["airbnb"] }, "write:discounts");
  if (res.dryRun) {
    logChange([id], [], { lengthOfStay: discounts }, "dry_run", null);
    return { dryRun: true };
  }
  const airbnb = (res.body?.data?.results ?? []).find((r: any) => r.channel === "airbnb");
  const error = !res.ok ? apiError(res.body, res.status) : airbnb?.status !== "accepted" ? (airbnb?.error?.message ?? "Repull didn't confirm that Airbnb took the change") : null;
  logChange([id], [], { lengthOfStay: discounts }, error ? "failed" : "sent", error);
  if (error) throw new Error(error);
  setSetting(key(id), { ...current, lengthOfStay: Array.isArray(airbnb.discounts) ? airbnb.discounts : discounts });
  return { dryRun: false };
}

function checkPricing(input: any): { basePrice: number; weekendPrice: number; lastMinute: Discounts["lastMinute"] } {
  const price = (v: unknown, label: string) => {
    const n = Number(v);
    if (v === null || v === "" || !Number.isInteger(n) || n < 100 || n > 1_000_000) throw new InputError(`${label} must be a whole number from 100 to 1000000`);
    return n;
  };
  if (!Array.isArray(input?.lastMinute)) throw new InputError("lastMinute must be a list");
  const lastMinute = input.lastMinute.map((t: any) => ({ days: Number(t?.days), percent: Number(t?.percent) })).sort((a: any, b: any) => a.days - b.days);
  lastMinute.forEach((t: any, i: number) => {
    if (!Number.isInteger(t.days) || t.days < 1 || t.days > 28) throw new InputError("Last-minute days must be a whole number from 1 to 28");
    if (!Number.isInteger(t.percent) || t.percent < 1 || t.percent > 99) throw new InputError("Discount must be a whole percent from 1 to 99");
    if (i && t.days === lastMinute[i - 1].days) throw new InputError(`${t.days} days is listed twice`);
  });
  return { basePrice: price(input.basePrice, "Base price"), weekendPrice: price(input.weekendPrice, "Weekend price"), lastMinute };
}

/**
 * Base price, weekend price and last-minute discounts. Repull only offers "replace the settings" for these,
 * so: read what's there, change only these parts, write, then read back and compare. Fees are left out of
 * the request, which keeps them. 4 calls.
 */
export async function setPricing(id: string, input: unknown) {
  const current = cached(id);
  const want = checkPricing(input);
  const change = { basePrice: want.basePrice, weekendPrice: want.weekendPrice, lastMinute: want.lastMinute };
  if (config.repull.writesDryRun) {
    logChange([id], [], change, "dry_run", null);
    return { dryRun: true };
  }
  const e = encodeURIComponent(id);
  const path = `/v1/channels/airbnb/listings/${e}/pricing`;
  const before = await repullGet<any>(path, "write:discounts");
  const stay = await repullGet<any>(`/v1/listings/${e}/pricing/length-of-stay`, "write:discounts");
  const p = before.body?.data?.pricing;
  if (!before.ok || !p?.listingCurrency) throw new Error(apiError(before.body, before.status));
  if (!stay.ok || !Array.isArray(stay.body?.data?.discounts)) throw new Error(apiError(stay.body, stay.status));
  const tiers: Tier[] = stay.body.data.discounts;

  const percentOff = (rule_type: string, threshold_one: number, percent: number) => ({ rule_type, threshold_one, price_change: -percent, price_change_type: "PERCENT" });
  const isOurs = (r: any) => r.priceChangeType === "PERCENT" && Number(r.priceChange) < 0 && ["STAYED_AT_LEAST_X_DAYS", "BOOKED_WITHIN_AT_MOST_X_DAYS"].includes(r.ruleType);
  const others = (Array.isArray(p.defaultPricingRules) ? p.defaultPricingRules : []).filter((r: any) => !isOurs(r));
  const settings: Record<string, unknown> = {
    listing_currency: p.listingCurrency,
    default_daily_price: want.basePrice,
    weekend_price: want.weekendPrice,
    guests_included: p.guestsIncluded ?? 1,
    default_pricing_rules: [
      ...want.lastMinute.map((t) => percentOff("BOOKED_WITHIN_AT_MOST_X_DAYS", t.days, t.percent)),
      ...tiers.map((t) => percentOff("STAYED_AT_LEAST_X_DAYS", t.minNights, t.percent)),
      // camelCase as read -> snake_case as written
      ...others.map((r: any) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), v]))),
    ],
  };
  if (num(p.pricePerExtraPerson) !== null) settings.price_per_extra_person = num(p.pricePerExtraPerson);

  const res = await repullSend<any>("PUT", path, { type: "standard", settings }, "write:discounts");
  let error = res.ok ? null : apiError(res.body, res.status);
  if (!error) {
    const after = await repullGet<any>(path, "write:discounts");
    const got = parsePricing(after.body);
    const same =
      after.ok && got.basePrice === want.basePrice && got.weekendPrice === want.weekendPrice &&
      JSON.stringify(got.lastMinute) === JSON.stringify(want.lastMinute) &&
      JSON.stringify(got.lengthOfStay) === JSON.stringify(tiers.map((t) => ({ minNights: t.minNights, percent: t.percent })).sort((a, b) => a.minNights - b.minNights)) &&
      got.otherRules.length === others.length;
    if (after.ok) setSetting(key(id), { ...current, ...got, fetchedAt: new Date().toISOString() });
    if (!same) error = "Airbnb's settings don't match what was sent. Read them again and check before retrying";
  }
  logChange([id], [], change, error ? "failed" : "sent", error);
  if (error) throw new Error(error);
  return { dryRun: false };
}

export async function setPromotion(id: string, type: unknown, on: unknown) {
  const current = cached(id);
  const promo = current.promotions.find((p) => p.type === type);
  if (!promo || typeof on !== "boolean") throw new InputError("Unknown promotion");
  if (on === promo.on) return { dryRun: config.repull.writesDryRun };
  if (on ? !promo.canAdd : !promo.canRemove) throw new InputError(promo.reason ?? "Airbnb doesn't allow this change here");
  const base = `/v1/listings/${encodeURIComponent(id)}/promotions`;
  const res = on
    ? await repullSend<any>("POST", base, { channel: "airbnb", type: promo.type }, "write:discounts")
    : await repullSend<any>("DELETE", `${base}/${encodeURIComponent(promo.id!)}`, undefined, "write:discounts");
  const change = { promotion: promo.label, on };
  if (res.dryRun) {
    logChange([id], [], change, "dry_run", null);
    return { dryRun: true };
  }
  const error = res.ok ? null : apiError(res.body, res.status);
  logChange([id], [], change, error ? "failed" : "sent", error);
  if (error) throw new Error(error);
  const p = res.body?.data ?? {};
  const next: Promotion = on
    ? { ...promo, on: true, id: p.id ? String(p.id) : null, status: p.status ?? "active", percent: num(p.discount?.percent), canAdd: false, canRemove: Boolean(p.id) && p.removable !== false }
    : { ...promo, on: false, id: null, status: null, percent: null, canAdd: true, canRemove: false };
  setSetting(key(id), { ...current, promotions: current.promotions.map((x) => (x.type === type ? next : x)) });
  return { dryRun: false };
}
