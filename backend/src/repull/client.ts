import { config, requireRepullKey } from "../config.js";
import { recordRepullCall, repullCallsThisMonth } from "../db.js";

export interface RepullResponse<T = unknown> {
  status: number;
  ok: boolean;
  url: string;
  durationMs: number;
  /** Rate-limit and request-id headers, when Repull sends them. */
  headers: Record<string, string>;
  body: T;
}

export class RepullBudgetError extends Error {}

const KEPT_HEADERS = [
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "x-ratelimit-policy",
  "retry-after",
  "x-request-id",
  "content-type",
];

/**
 * Read a Repull endpoint. Every call is counted against the monthly plan;
 * a call that would go past the limit is refused before it is sent.
 */
export function repullGet<T = unknown>(pathAndQuery: string, purpose: string): Promise<RepullResponse<T>> {
  return request<T>("GET", pathAndQuery, undefined, purpose);
}

/**
 * Change something on Airbnb through Repull. In dry run (the default) nothing is sent.
 * Never retried automatically: the caller reports the failure.
 */
export async function repullSend<T = unknown>(
  method: "PUT" | "PATCH" | "POST" | "DELETE",
  pathAndQuery: string,
  payload: unknown,
  purpose: string,
): Promise<RepullResponse<T> & { dryRun: boolean }> {
  if (config.repull.writesDryRun) {
    console.log(`[repull dry run] ${method} ${pathAndQuery} ${payload === undefined ? "" : JSON.stringify(payload)}`);
    return { status: 0, ok: true, url: pathAndQuery, durationMs: 0, headers: {}, body: null as T, dryRun: true };
  }
  return { ...(await request<T>(method, pathAndQuery, payload, purpose)), dryRun: false };
}

async function request<T>(method: string, pathAndQuery: string, payload: unknown, purpose: string): Promise<RepullResponse<T>> {
  const apiKey = requireRepullKey();

  const used = repullCallsThisMonth();
  if (used >= config.repull.monthlyCallLimit) {
    throw new RepullBudgetError(
      `Monthly Repull call limit reached (${used}/${config.repull.monthlyCallLimit}).`,
    );
  }

  const url = `${config.repull.baseUrl}${pathAndQuery}`;
  const started = performance.now();
  let status: number | null = null;

  try {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        ...(payload === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(method === "GET" ? 30_000 : 60_000),
    });
    status = res.status;

    const headers: Record<string, string> = {};
    for (const name of KEPT_HEADERS) {
      const value = res.headers.get(name);
      if (value !== null) headers[name] = value;
    }

    const text = await res.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      // Not JSON: keep the raw text.
    }

    return {
      status: res.status,
      ok: res.ok,
      url,
      durationMs: Math.round(performance.now() - started),
      headers,
      body: body as T,
    };
  } finally {
    recordRepullCall(method, pathAndQuery, status, Math.round(performance.now() - started), purpose);
  }
}
