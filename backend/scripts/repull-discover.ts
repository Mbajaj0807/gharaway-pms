/**
 * One-time Repull discovery.
 *
 * Calls every Repull endpoint the PMS needs, once, and saves for each:
 *   repull-samples/responses/<name>.json   raw response (git-ignored: has guest data)
 *   repull-samples/schemas/<name>.schema.json   JSON Schema inferred from the response
 *   repull-samples/openapi/<name>.json     the operation's schema from Repull's OpenAPI spec
 * plus repull-samples/openapi/openapi.json (the full spec) and repull-samples/SUMMARY.md.
 *
 * Only GET requests; nothing is created or changed in Repull.
 * Uses about 8 of the plan's monthly calls (each one is logged in data/pms.sqlite).
 *
 *   npm run discover          real calls (needs REPULL_API_KEY in .env)
 *   npm run discover:dry      no API calls: only fetch the OpenAPI spec and extract schemas
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config, paths, requireRepullKey } from "../src/config.js";
import { repullCallsThisMonth } from "../src/db.js";
import { repullGet, type RepullResponse } from "../src/repull/client.js";
import { inferSchema } from "../src/schema/infer.js";
import { operationSchemas } from "../src/schema/openapi.js";

const dryRun = process.argv.includes("--dry-run");

const out = {
  root: paths.samples,
  responses: path.join(paths.samples, "responses"),
  schemas: path.join(paths.samples, "schemas"),
  openapi: path.join(paths.samples, "openapi"),
};
for (const dir of Object.values(out)) mkdirSync(dir, { recursive: true });

const writeJson = (file: string, data: unknown) =>
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n", "utf8");

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Step {
  name: string;
  template: string; // OpenAPI path template
  purpose: string;
}

interface Result {
  name: string;
  template: string;
  url?: string;
  status?: number;
  durationMs?: number;
  rateRemaining?: string;
  specPath?: string;
  note?: string;
}

const results: Result[] = [];

// ---------- 1. OpenAPI spec (public, not an authenticated API call) ----------
async function loadSpec(): Promise<Json | undefined> {
  const url = `${config.repull.baseUrl}/openapi.json`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) {
      console.warn(`OpenAPI spec: HTTP ${res.status} from ${url}`);
      return undefined;
    }
    const spec = await res.json();
    writeJson(path.join(out.openapi, "openapi.json"), spec);
    console.log(`OpenAPI spec saved (${Object.keys(spec.paths ?? {}).length} paths, version ${spec.info?.version}).`);
    return spec;
  } catch (err) {
    console.warn(`OpenAPI spec: could not fetch ${url}: ${(err as Error).message}`);
    return undefined;
  }
}

function saveOperation(spec: Json | undefined, step: Step, result: Result) {
  if (!spec) return;
  const op = operationSchemas(spec, step.template, "get");
  if (op) {
    writeJson(path.join(out.openapi, `${step.name}.json`), op);
    result.specPath = op.specPath;
  } else {
    result.note = [result.note, "not in OpenAPI spec"].filter(Boolean).join("; ");
  }
}

// ---------- 2. Live calls ----------
async function call(spec: Json | undefined, step: Step, pathAndQuery: string): Promise<RepullResponse<Json> | undefined> {
  const result: Result = { name: step.name, template: step.template };
  results.push(result);
  saveOperation(spec, step, result);

  try {
    const res = await repullGet<Json>(pathAndQuery, `discover:${step.name}`);
    Object.assign(result, {
      url: pathAndQuery,
      status: res.status,
      durationMs: res.durationMs,
      rateRemaining: res.headers["x-ratelimit-remaining"],
    });
    writeJson(path.join(out.responses, `${step.name}.json`), {
      request: { method: "GET", url: res.url },
      status: res.status,
      durationMs: res.durationMs,
      headers: res.headers,
      body: res.body,
    });
    if (res.ok) {
      writeJson(path.join(out.schemas, `${step.name}.schema.json`), {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        title: `${step.name} (inferred from one live response)`,
        ...inferSchema(res.body),
      });
    } else {
      result.note = [result.note, `HTTP ${res.status}`].filter(Boolean).join("; ");
    }
    console.log(`${String(res.status).padEnd(4)} GET ${pathAndQuery}  (${res.durationMs} ms)`);
    return res;
  } catch (err) {
    result.note = [result.note, (err as Error).message].filter(Boolean).join("; ");
    console.error(`FAIL GET ${pathAndQuery}: ${(err as Error).message}`);
    return undefined;
  }
}

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

const firstId = (body: Json): string | number | undefined =>
  (Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [])[0]?.id;

const ids = (body: Json): Array<string | number> =>
  (Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [])
    .map((x: Json) => x?.id)
    .filter((x: unknown) => x !== undefined && x !== null);

async function main() {
  if (!dryRun) requireRepullKey(); // fail fast, before anything is fetched
  const spec = await loadSpec();

  const steps: Record<string, Step> = {
    connections: { name: "connections", template: "/v1/connect", purpose: "Airbnb connection status" },
    properties: { name: "properties", template: "/v1/properties", purpose: "Listings" },
    reservationsList: { name: "reservations-list", template: "/v1/reservations", purpose: "Bookings list" },
    reservationDetail: { name: "reservation-detail", template: "/v1/reservations/{id}", purpose: "One booking, with guest phone" },
    availability: { name: "availability", template: "/v1/availability/{propertyId}", purpose: "Blocked nights" },
    webhooks: { name: "webhooks", template: "/v1/webhooks", purpose: "Existing webhook subscriptions" },
    eventTypes: { name: "webhook-event-types", template: "/v1/webhooks/event-types", purpose: "Webhook event catalogue" },
  };

  if (dryRun) {
    for (const step of Object.values(steps)) {
      const result: Result = { name: step.name, template: step.template, note: "dry run: not called" };
      results.push(result);
      saveOperation(spec, step, result);
    }
    writeSummary(spec);
    return;
  }

  const before = repullCallsThisMonth();

  await call(spec, steps.connections, "/v1/connect");

  const props = await call(spec, steps.properties, "/v1/properties?limit=10");

  const list = await call(spec, steps.reservationsList, "/v1/reservations?limit=5");
  const reservationId = list?.ok ? firstId(list.body) : undefined;
  if (reservationId !== undefined) {
    await call(spec, steps.reservationDetail, `/v1/reservations/${encodeURIComponent(String(reservationId))}`);
  } else {
    results.push({ name: steps.reservationDetail.name, template: steps.reservationDetail.template, note: "skipped: no reservation id in the list" });
  }

  const from = new Date();
  const to = new Date(from.getTime() + 30 * 86_400_000);
  const propertyIds = props?.ok ? ids(props.body).slice(0, 3) : [];
  if (propertyIds.length === 0) {
    results.push({ name: steps.availability.name, template: steps.availability.template, note: "skipped: no property ids" });
  }
  for (const pid of propertyIds) {
    await call(
      spec,
      { ...steps.availability, name: `availability-${pid}` },
      `/v1/availability/${encodeURIComponent(String(pid))}?from=${isoDate(from)}&to=${isoDate(to)}`,
    );
  }

  await call(spec, steps.webhooks, "/v1/webhooks");
  await call(spec, steps.eventTypes, "/v1/webhooks/event-types");

  const after = repullCallsThisMonth();
  console.log(`\nRepull calls used by this run: ${after - before}. This month: ${after}/${config.repull.monthlyCallLimit}.`);
  writeSummary(spec);
}

function writeSummary(spec: Json | undefined) {
  const lines = [
    `# Repull discovery`,
    ``,
    `Run: ${new Date().toISOString()}${dryRun ? " (dry run, no API calls)" : ""}`,
    `OpenAPI spec: ${spec ? `version ${spec.info?.version}, saved to openapi/openapi.json` : "not available"}`,
    dryRun ? "" : `Calls this month: ${repullCallsThisMonth()}/${config.repull.monthlyCallLimit}`,
    ``,
    `| Name | Spec path | Status | ms | Rate-limit remaining | Note |`,
    `| --- | --- | --- | --- | --- | --- |`,
    ...results.map(
      (r) =>
        `| ${r.name} | ${r.specPath ?? r.template} | ${r.status ?? ""} | ${r.durationMs ?? ""} | ${r.rateRemaining ?? ""} | ${r.note ?? ""} |`,
    ),
    ``,
    `- responses/: raw responses (git-ignored, contain guest data)`,
    `- schemas/: JSON Schema inferred from each live response`,
    `- openapi/: each operation's parameters and response schemas from the spec`,
    ``,
  ];
  writeFileSync(path.join(out.root, "SUMMARY.md"), lines.filter((l) => l !== undefined).join("\n"), "utf8");
  console.log(`\nSaved to ${out.root}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
