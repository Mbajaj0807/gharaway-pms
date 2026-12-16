/**
 * Fetch one guest from Repull and save the response + inferred schema.
 *   npx tsx scripts/repull-guest.ts <guestId>
 * Uses 1 API call (logged in data/pms.sqlite).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { paths } from "../src/config.js";
import { repullGet } from "../src/repull/client.js";
import { inferSchema } from "../src/schema/infer.js";
import { operationSchemas } from "../src/schema/openapi.js";
import { readFileSync } from "node:fs";

const id = process.argv[2];
if (!id) throw new Error("Usage: npx tsx scripts/repull-guest.ts <guestId>");

const res = await repullGet(`/v1/guests/${encodeURIComponent(id)}`, "discover:guest");
const dirs = ["responses", "schemas", "openapi"].map((d) => path.join(paths.samples, d));
dirs.forEach((d) => mkdirSync(d, { recursive: true }));

writeFileSync(
  path.join(dirs[0], "guest-detail.json"),
  JSON.stringify({ request: { method: "GET", url: res.url }, status: res.status, headers: res.headers, body: res.body }, null, 2) + "\n",
);
if (res.ok) {
  writeFileSync(
    path.join(dirs[1], "guest-detail.schema.json"),
    JSON.stringify({ $schema: "https://json-schema.org/draft/2020-12/schema", title: "guest-detail (inferred from one live response)", ...inferSchema(res.body) }, null, 2) + "\n",
  );
}
try {
  const spec = JSON.parse(readFileSync(path.join(dirs[2], "openapi.json"), "utf8"));
  const op = operationSchemas(spec, "/v1/guests/{id}");
  if (op) writeFileSync(path.join(dirs[2], "guest-detail.json"), JSON.stringify(op, null, 2) + "\n");
} catch {
  // spec not downloaded yet: run npm run discover:dry
}

console.log(`${res.status} GET /v1/guests/${id} (${res.durationMs} ms)`);
