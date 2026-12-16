/**
 * First import from Repull into the local database: listings, every reservation,
 * and blocked nights for the next 180 days. About 5 API calls for ~100 bookings.
 *   npm run import
 * No WhatsApp messages go out for bookings made before the app was first started.
 */
import { config } from "../src/config.js";
import { db, getSetting, repullCallsThisMonth } from "../src/db.js";
import { backfill } from "../src/repull/sync.js";

const before = repullCallsThisMonth();
const result = await backfill();
const after = repullCallsThisMonth();

const msgs = db.prepare(`SELECT kind, status, COUNT(*) AS n FROM messages GROUP BY kind, status`).all();
console.log(`Listings: ${result.listings}  Reservations: ${result.reservations}  Blocked nights: ${result.blocked}`);
console.log(`Messages planned:`, msgs);
console.log(`Automatic confirmations only for bookings after ${getSetting("automation_since", "?")}`);
console.log(`Repull calls used: ${after - before}. This month: ${after}/${config.repull.monthlyCallLimit}.`);
