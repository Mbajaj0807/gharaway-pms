/**
 * Fetch the most recently booked/updated reservation and save it.
 *   npx tsx scripts/repull-latest.ts [daysBack=7]
 * Uses 2 API calls: one list (updated_since), one detail.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { paths } from "../src/config.js";
import { repullGet } from "../src/repull/client.js";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const daysBack = Number(process.argv[2] ?? 7);
const since = new Date(Date.now() - daysBack * 86_400_000).toISOString();
const dir = path.join(paths.samples, "responses");
mkdirSync(dir, { recursive: true });
const save = (name: string, data: unknown) =>
  writeFileSync(path.join(dir, name), JSON.stringify(data, null, 2) + "\n");

const list = await repullGet<Json>(
  `/v1/reservations?limit=100&updated_since=${encodeURIComponent(since)}`,
  "discover:latest-list",
);
save("reservations-recent.json", { status: list.status, body: list.body });
const rows: Json[] = list.body?.data ?? [];
console.log(`${list.status} list: ${rows.length} reservations updated since ${since}`);
if (!rows.length) process.exit(0);

const key = (r: Json) => r.bookedAt ?? r.createdAt ?? r.updatedAt ?? "";
rows.sort((a, b) => key(b).localeCompare(key(a)));
for (const r of rows.slice(0, 8)) {
  console.log(`  ${r.id}  listing ${r.listingId}  ${r.status}  ${r.checkIn}→${r.checkOut}  booked ${r.bookedAt}`);
}

const latest = rows[0];
const detail = await repullGet<Json>(`/v1/reservations/${encodeURIComponent(latest.id)}`, "discover:latest-detail");
save("reservation-latest.json", { status: detail.status, body: detail.body });
console.log(`${detail.status} detail ${latest.id}`);
