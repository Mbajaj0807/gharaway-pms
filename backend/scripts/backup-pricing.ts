/** Read-only: fresh bookings and calendar, then save prices and raw pricing settings to data/backups. Usage: tsx scripts/backup-pricing.ts <id> [id...] */
import fs from "node:fs";
import path from "node:path";
import { paths } from "../src/config.js";
import { db } from "../src/db.js";
import { repullGet } from "../src/repull/client.js";
import { dailyCheck, syncAvailability } from "../src/repull/sync.js";
import { localDate } from "../src/time.js";

const ids = process.argv.slice(2);
if (!ids.length) throw new Error("Pass listing ids");
await dailyCheck();
await syncAvailability();
const out: Record<string, unknown> = { savedAt: new Date().toISOString() };
for (const id of ids) {
  const p = await repullGet<any>(`/v1/channels/airbnb/listings/${id}/pricing`, "backup:pricing");
  if (!p.ok) throw new Error(`pricing ${id}: HTTP ${p.status}`);
  out[id] = { pricing: p.body, calendar: db.prepare(`SELECT date, available, price, min_nights FROM calendar_days WHERE listing_id = ? AND date >= ? ORDER BY date`).all(id, localDate()) };
}
const file = path.join(paths.data, "backups", `pricing-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log(file);
for (const id of ids) {
  const o = out[id] as any;
  console.log(id, JSON.stringify(o.pricing.data.pricing));
  console.log(o.calendar.filter((c: any) => c.date <= `${localDate().slice(0, 7)}-31`).map((c: any) => `${c.date.slice(8)}:${c.price}${c.available ? "" : "x"}/${c.min_nights}`).join(" "));
}
console.log("stays", db.prepare(`SELECT id, listing_id, check_in, check_out, status FROM reservations WHERE check_out > ? AND status != 'cancelled'`).all(localDate()));
