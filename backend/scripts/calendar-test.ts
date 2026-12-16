/**
 * Tests price, calendar and discount writes against a fake Repull server, with a throwaway
 * database and a fake key. Never talks to the real Repull or Airbnb.
 *   npm run test:calendar
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const seen: Array<{ method: string; url: string; body: any; auth: string }> = [];
let answer: (method: string, url: string, body: any) => { status?: number; body: unknown } = () => ({ body: {} });
const fake = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : undefined;
    seen.push({ method: req.method!, url: req.url!, body, auth: String(req.headers.authorization) });
    const a = answer(req.method!, req.url!, body);
    res.writeHead(a.status ?? 200, { "Content-Type": "application/json" }).end(JSON.stringify(a.body));
  });
});
await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pms-test-"));
process.env.PMS_DATABASE = path.join(dir, "test.sqlite");
process.env.REPULL_BASE_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
process.env.REPULL_API_KEY = "fake-key";
process.env.REPULL_WRITES_DRY_RUN = "true";
process.env.PROPERTY_UNITS = "1";

const { config } = await import("../src/config.js");
const { db } = await import("../src/db.js");
const cal = await import("../src/calendar.js");
const dis = await import("../src/discounts.js");
const { syncAvailability } = await import("../src/repull/sync.js");
const { addDays, localDate } = await import("../src/time.js");

let failures = 0;
const check = (label: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${!ok && detail !== "" ? `  ${JSON.stringify(detail)}` : ""}`);
};
const refuses = async (fn: () => unknown) => {
  try { await fn(); return false; } catch { return true; }
};
const day = (id: string, d: string) => db.prepare(`SELECT * FROM calendar_days WHERE listing_id = ? AND date = ?`).get(id, d) as any;

if (!config.repull.baseUrl.startsWith("http://127.0.0.1")) throw new Error("not pointing at the fake server");

const t = localDate();
const d = (n: number) => addDays(t, n);
for (const id of ["1", "2", "3"]) db.prepare(`INSERT INTO listings (id, name, short_name) VALUES (?, ?, ?)`).run(id, `Listing ${id}`, `L${id}`);
db.prepare(`INSERT INTO reservations (id, listing_id, status, check_in, check_out, guest_name) VALUES ('r1', '1', 'confirmed', ?, ?, 'Asha')`).run(d(5), d(7));

// ---- read the calendar ----
answer = () => ({ body: { days: Array.from({ length: 30 }, (_, i) => ({ date: d(i), available: i !== 10, price: 3000, minNights: 1 })) } });
await syncAvailability();
check("calendar sync stores prices", day("2", d(1))?.price === 3000);
check("sync uses 1 call per listing", seen.length === 3, seen.length);
check("missing dates stay unknown", day("2", d(40)) === undefined);

// ---- planning ----
const plan = cal.planChange({ listingIds: ["1", "2", "3"], dates: [d(4), d(5), d(6), d(7)], price: 3500 });
check("booked nights are skipped on every listing", JSON.stringify(plan.skipped) === JSON.stringify([d(5), d(6)]) && plan.dates.length === 2, plan);
check("warns when the price looks like a typo", cal.planChange({ listingIds: ["1"], dates: [d(1)], price: 350 }).warnings.length === 1);
check("refuses past dates", await refuses(() => cal.planChange({ listingIds: ["1"], dates: [d(-1)], price: 3000 })));
check("refuses impossible dates", await refuses(() => cal.planChange({ listingIds: ["1"], dates: ["2027-02-30"], price: 3000 })));
check("refuses bad prices", (await refuses(() => cal.planChange({ listingIds: ["1"], dates: [d(1)], price: -5 }))) && (await refuses(() => cal.planChange({ listingIds: ["1"], dates: [d(1)], price: "abc" }))));
check("refuses an empty change", await refuses(() => cal.planChange({ listingIds: ["1"], dates: [d(1)] })));
check("refuses unknown listings", await refuses(() => cal.planChange({ listingIds: ["9"], dates: [d(1)], price: 3000 })));

// ---- dry run ----
seen.length = 0;
const dry = await cal.applyChange({ listingIds: ["1", "2"], dates: [d(1)], price: 4000 });
check("dry run sends nothing and changes nothing", dry.dryRun && seen.length === 0 && day("1", d(1)).price === 3000);

// ---- live, against the fake ----
config.repull.writesDryRun = false;
const accepted = (ids: string[]) => ({ body: { synced: { succeeded: ids.length, failed: 0, channels: ids.map((id) => ({ listingId: id, channel: "airbnb", status: "accepted" })) } } });

answer = (_m, _u, b) => accepted(b.propertyIds);
const batch = await cal.applyChange({ listingIds: ["1", "2", "3"], dates: [d(1), d(5)], price: 4000, minNights: 2 });
check("same change on 3 listings is one batch call", seen.length === 1 && seen[0].method === "PATCH" && seen[0].url === "/v1/availability/batch", seen);
check("batch body is right", JSON.stringify(seen[0].body) === JSON.stringify({ price: 4000, minNights: 2, dates: [d(1)], propertyIds: ["1", "2", "3"] }), seen[0].body);
check("accepted change is saved, open state kept", batch.ok && day("3", d(1)).price === 4000 && day("3", d(1)).min_nights === 2 && day("3", d(1)).available === 1);

seen.length = 0;
answer = () => ({ body: { synced: { succeeded: 1, failed: 1, channels: [{ listingId: "1", status: "accepted" }, { listingId: "2", status: "failed", error: "Price too low" }] } } });
const partial = await cal.applyChange({ listingIds: ["1", "2"], dates: [d(2)], price: 200 });
check("partial failure: only the accepted listing changes", !partial.ok && day("1", d(2)).price === 200 && day("2", d(2)).price === 3000 && partial.results[1].error === "Price too low", partial);

answer = () => ({ status: 422, body: { error: { message: "Airbnb said no" } } });
const refused = await cal.applyChange({ listingIds: ["1"], dates: [d(3)], price: 9000 });
check("refusal is reported and nothing is saved", !refused.ok && refused.results[0].error === "Airbnb said no" && day("1", d(3)).price === 3000);

answer = () => ({ body: {} });
const unclear = await cal.applyChange({ listingIds: ["1"], dates: [d(3)], price: 9000 });
check("an unconfirmed answer counts as a failure", !unclear.ok && day("1", d(3)).price === 3000);

answer = () => ({ ...accepted(["2"]), body: { ...(accepted(["2"]).body as object), keptClosed: [{ listingId: "2", date: d(10), reason: "reservation_holds_night" }] } });
const kept = await cal.applyChange({ listingIds: ["2"], dates: [d(10)], available: true });
check("a night Repull kept closed stays closed here", kept.keptClosed.length === 1 && day("2", d(10)).available === 0);

// ---- close nights booked through another listing ----
seen.length = 0;
const before = cal.calendarView(d(5).slice(0, 7));
check("open nights booked elsewhere are flagged", before.risks.length === 2 && before.risks.every((r) => r.dates.length === 2), before.risks);
answer = (_m, u) => accepted([u.split("/").pop()!]);
const closed = await cal.closeBookedNights();
check("they are closed on the other two listings", closed.ok && seen.length === 2 && seen.every((s) => s.method === "PUT" && s.body.available === false && s.body.dates.length === 2), seen);
check("no risk left afterwards", cal.calendarView(d(5).slice(0, 7)).risks.length === 0);
check("those nights don't count as blocked", (db.prepare(`SELECT COUNT(*) AS n FROM blocked_nights WHERE date IN (?, ?)`).get(d(5), d(6)) as any).n === 0);

// ---- auto-block: cancel reopens, hand changes are respected ----
const auto = await import("../src/automation.js");
const blocks = () => (db.prepare(`SELECT COUNT(*) AS n FROM auto_blocks`).get() as any).n;
check("closed nights are remembered", blocks() === 4, blocks());
await cal.applyChange({ listingIds: ["3"], dates: [d(8)], available: false });
seen.length = 0;
db.prepare(`UPDATE reservations SET status = 'cancelled' WHERE id = 'r1'`).run();
await auto.syncBlocks(true);
check("cancelling reopens exactly the nights the app closed", seen.length === 2 && seen.every((s) => s.body.available === true && s.body.dates.join() === [d(5), d(6)].join()) && blocks() === 0, seen);
check("a night blocked by hand stays blocked", day("3", d(8)).available === 0);

const addStay = (id: string, listing: string, from: number, to: number, status = "confirmed") => db.prepare(`INSERT INTO reservations (id, listing_id, status, check_in, check_out, guest_name) VALUES (?, ?, ?, ?, ?, 'Ravi')`).run(id, listing, status, d(from), d(to));
seen.length = 0;
addStay("r2", "2", 12, 14, "pending");
await auto.syncBlocks(true);
check("a request waiting for an answer closes nothing", seen.length === 0);
db.prepare(`UPDATE reservations SET status = 'confirmed' WHERE id = 'r2'`).run();
await Promise.all([auto.syncBlocks(true), auto.syncBlocks(true), auto.syncBlocks()]);
check("a new booking closes the other two, once each", seen.length === 2 && seen.map((s) => s.url.split("/").pop()).sort().join() === "1,3" && seen.every((s) => s.body.available === false), seen);

seen.length = 0;
addStay("r3", "1", 16, 17);
const okAnswer = answer;
answer = () => ({ status: 500, body: { error: { message: "down" } } });
await auto.syncBlocks(true);
const firstTry = seen.length;
await auto.syncBlocks();
check("after a failure it waits instead of hammering Repull", firstTry === 2 && seen.length === 2, seen.length);
answer = okAnswer;
await auto.syncBlocks(true);
check("and closes them once Repull works again", cal.openWhileBooked().size === 0);

auto.saveAutomation({ autoBlock: false, tonight: { enabled: false, time: "21:00", prices: {} } });
seen.length = 0;
addStay("r4", "1", 18, 19);
await auto.syncBlocks(true);
check("switched off means off", seen.length === 0);
db.prepare(`DELETE FROM reservations WHERE id = 'r4'`).run();

// ---- tonight's price ----
const { zonedToUtc } = await import("../src/time.js");
const { setSetting: put } = await import("../src/db.js");
const at = (hm: string) => new Date(zonedToUtc(t, hm, config.timezone));
put("last_reservation_sync", new Date().toISOString());
const writes = () => seen.filter((s) => s.method !== "GET");
answer = (m, u, b) => (m === "GET" ? { body: { data: [], pagination: { hasMore: false } } } : accepted(b.propertyIds ?? [u.split("/").pop()!]));
check("needs a price before it can be switched on", await refuses(() => auto.saveAutomation({ autoBlock: true, tonight: { enabled: true, time: "21:00", prices: {} } })));
auto.saveAutomation({ autoBlock: true, tonight: { enabled: true, time: "21:00", prices: { "1": 1800, "2": 1800, "3": "" } } });
seen.length = 0;
check("nothing happens before 9 pm", (await auto.tonightPrice(at("20:59"))) === null && seen.length === 0);
const ran = await auto.tonightPrice(at("21:00"));
check("at 9 pm an unbooked night gets the new price, tonight only", ran?.status === "changed" && writes().length === 1 && writes()[0].body.price === 1800 && writes()[0].body.dates.join() === t && writes()[0].body.propertyIds.join() === "1,2", seen);
check("listing without a price is left alone, tomorrow too", day("3", t).price === 3000 && day("1", d(2)).price !== 1800);
check("it runs once a day", (await auto.tonightPrice(at("21:01"))) === null);
put("tonight_run", null);
addStay("r5", "3", 0, 1);
seen.length = 0;
check("a booked night keeps its price", (await auto.tonightPrice(at("21:05")))?.status === "booked" && writes().length === 0);
db.prepare(`DELETE FROM reservations WHERE id = 'r5'`).run();
put("tonight_run", null);
db.prepare(`UPDATE calendar_days SET price = 3000 WHERE date = ?`).run(t);
answer = () => ({ status: 500, body: {} });
check("if bookings can't be checked, the price is not touched", (await auto.tonightPrice(at("21:10")))?.status === "failed" && writes().length === 0 && (await auto.tonightPrice(at("21:11"))) === null);

// ---- discounts ----
const rule = (ruleType: string, thresholdOne: number, priceChange: number) => ({ ruleType, thresholdOne, priceChange, priceChangeType: "PERCENT" });
answer = (_m, u) =>
  u.includes("/channels/airbnb/")
    ? { body: { data: { pricing: { listingCurrency: "INR", defaultDailyPrice: "3000.00", weekendPrice: "3300.00", defaultPricingRules: [rule("BOOKED_WITHIN_AT_MOST_X_DAYS", 7, -4), rule("STAYED_AT_LEAST_X_DAYS", 28, -20), rule("STAYED_AT_LEAST_X_DAYS", 7, -10)] } } } }
    : u.endsWith("/length-of-stay")
      ? { body: { data: { discounts: [{ minNights: 7, percent: 10 }] } } }
    : u.endsWith("/catalog")
      ? { body: { data: { channels: [{ channel: "airbnb", entries: [{ type: "mobile", label: "Mobile", available: true }, { type: "new_listing", label: "New listing", available: false, unavailableReason: "Not new" }] }] } } }
      : { body: { data: [] } };
const got = await dis.refreshDiscounts("1");
check("pricing settings are read", got.basePrice === 3000 && got.weekendPrice === 3300 && got.lengthOfStay.length === 1 && got.lengthOfStay[0].percent === 10 && got.lastMinute[0].days === 7, got);
check("tier rules are enforced", (await refuses(() => dis.checkTiers([{ minNights: 7, percent: 10 }, { minNights: 28, percent: 5 }]))) && (await refuses(() => dis.checkTiers([{ minNights: 7, percent: 10 }, { minNights: 7, percent: 12 }]))) && (await refuses(() => dis.checkTiers([{ minNights: 1, percent: 10 }]))));

seen.length = 0;
answer = (_m, _u, b) => ({ body: { data: { results: [{ channel: "airbnb", status: "accepted", discounts: b.discounts }] } } });
await dis.setLengthOfStay("1", [{ minNights: 28, percent: 25 }, { minNights: 3, percent: 5 }]);
check("length-of-stay goes to Airbnb only, via the safe endpoint", seen[0].method === "PUT" && seen[0].url === "/v1/listings/1/pricing/length-of-stay" && JSON.stringify(seen[0].body.channels) === '["airbnb"]' && seen[0].body.discounts.length === 2, seen);
const saved = dis.discountsView().listings[0].discounts!;
check("new tiers shown, last-minute untouched", saved.lengthOfStay[0].minNights === 3 && saved.lastMinute.length === 1);

answer = () => ({ body: { data: { results: [{ channel: "airbnb", status: "failed", error: { message: "No" } }] } } });
check("a refused tier change keeps the old tiers", (await refuses(() => dis.setLengthOfStay("1", []))) && dis.discountsView().listings[0].discounts!.lengthOfStay.length === 2);

seen.length = 0;
answer = (m) => (m === "POST" ? { body: { data: { id: "p9", status: "active", removable: true } } } : { body: { data: { removed: true } } });
await dis.setPromotion("1", "mobile", true);
await dis.setPromotion("1", "mobile", false);
check("promotion on, then off", seen[0].method === "POST" && seen[1].method === "DELETE" && seen[1].url.endsWith("/promotions/p9"), seen);
check("unavailable promotion is refused", await refuses(() => dis.setPromotion("1", "new_listing", true)));

// ---- base, weekend and last-minute ----
let held: any = { listingCurrency: "INR", defaultDailyPrice: "3000.00", weekendPrice: "3300.00", guestsIncluded: 2, pricePerExtraPerson: "250.00", standardFees: [{ feeType: "X" }],
  defaultPricingRules: [rule("BOOKED_WITHIN_AT_MOST_X_DAYS", 7, -4), rule("STAYED_AT_LEAST_X_DAYS", 99, -50), { ruleType: "SEASONAL", thresholdOne: 3, priceChange: 5, priceChangeType: "PERCENT" }] };
let ignoreWrites = false;
answer = (m, u, b) => {
  if (u.endsWith("/length-of-stay")) return { body: { data: { discounts: [{ minNights: 7, percent: 10 }] } } };
  if (m === "PUT" && !ignoreWrites) {
    const s = b.settings;
    held = { ...held, defaultDailyPrice: String(s.default_daily_price), weekendPrice: String(s.weekend_price), defaultPricingRules: s.default_pricing_rules.map((r: any) => ({ ruleType: r.rule_type, thresholdOne: r.threshold_one, priceChange: r.price_change, priceChangeType: r.price_change_type })) };
  }
  return { body: m === "PUT" ? {} : { data: { pricing: held } } };
};
seen.length = 0;
await dis.setPricing("1", { basePrice: 2600, weekendPrice: 2900, lastMinute: [{ days: 3, percent: 8 }] });
const sent = seen.find((s) => s.method === "PUT")!.body.settings;
check("pricing write changes only its own parts", sent.default_daily_price === 2600 && sent.weekend_price === 2900 && sent.guests_included === 2 && sent.price_per_extra_person === 250 && !("standard_fees" in sent), sent);
check("current stay discounts and unknown rules are kept, stale ones aren't", sent.default_pricing_rules.length === 3 && sent.default_pricing_rules.some((r: any) => r.rule_type === "SEASONAL" && r.price_change === 5) && sent.default_pricing_rules.some((r: any) => r.rule_type === "STAYED_AT_LEAST_X_DAYS" && r.threshold_one === 7) && !sent.default_pricing_rules.some((r: any) => r.threshold_one === 99), sent);
check("new pricing is shown", dis.discountsView().listings[0].discounts!.basePrice === 2600 && dis.discountsView().listings[0].discounts!.lastMinute[0].percent === 8);
ignoreWrites = true;
check("a write that didn't take effect is reported", await refuses(() => dis.setPricing("1", { basePrice: 9000, weekendPrice: 9000, lastMinute: [] })));
check("bad pricing is refused before any call", await (async () => { seen.length = 0; return (await refuses(() => dis.setPricing("1", { basePrice: "", weekendPrice: 2900, lastMinute: [] }))) && (await refuses(() => dis.setPricing("1", { basePrice: 2600, weekendPrice: 2900, lastMinute: [{ days: 0, percent: 5 }] }))) && seen.length === 0; })());
config.repull.writesDryRun = true;
check("pricing dry run makes no calls", (await dis.setPricing("1", { basePrice: 2600, weekendPrice: 2900, lastMinute: [] })).dryRun && seen.length === 0);
config.repull.writesDryRun = false;

// ---- custom promotion overrides prices ----
const { setSetting } = await import("../src/db.js");
setSetting("discounts:2", { promotions: [{ type: "custom", on: true }] });
check("warns when a custom promotion overrides the price", cal.planChange({ listingIds: ["2"], dates: [d(1)], price: 3500 }).warnings.some((w) => w.includes("custom promotion")) && !cal.planChange({ listingIds: ["2"], dates: [d(1)], available: false }).warnings.length);

// ---- monthly limit ----
config.repull.monthlyCallLimit = 1;
seen.length = 0;
check("writes respect the monthly call limit", (await refuses(() => cal.applyChange({ listingIds: ["1"], dates: [d(1)], price: 3000 }))) && seen.length === 0);

fake.close();
db.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(failures ? `\n${failures} FAILED` : "\nAll passed");
process.exit(failures ? 1 : 0);
