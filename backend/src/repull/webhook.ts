import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifies Repull's X-Repull-Signature header. Accepts:
 *   t=<unix>,v1=<hex>      v1 = HMAC-SHA256(secret, `${t}.${rawBody}`)
 *   sha256=<hex> or <hex>  with X-Repull-Timestamp: HMAC of `${t}.${rawBody}`, or of the raw body if no timestamp
 * and rejects timestamps older than the tolerance (5 minutes).
 */
export function verifyRepullSignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
  timestampHeader?: string,
  toleranceSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000),
): { ok: true } | { ok: false; reason: string } {
  if (!header) return { ok: false, reason: "missing signature header" };

  const parts = new Map<string, string[]>();
  for (const piece of header.split(",")) {
    const [k, v] = piece.split("=", 2).map((s) => s.trim());
    if (!k || !v) continue;
    parts.set(k, [...(parts.get(k) ?? []), v]);
  }

  let t = parts.get("t")?.[0] ?? timestampHeader;
  let signatures = parts.get("v1") ?? [];
  if (!signatures.length) {
    const bare = header.replace(/^sha256=/, "").trim();
    if (/^[0-9a-f]+$/i.test(bare)) signatures = [bare];
  }
  if (!signatures.length) return { ok: false, reason: "malformed signature header" };

  if (t !== undefined) {
    const timestamp = Number(t);
    if (!Number.isFinite(timestamp)) return { ok: false, reason: "bad timestamp" };
    const seconds = timestamp > 1e12 ? Math.floor(timestamp / 1000) : timestamp;
    if (Math.abs(nowSeconds - seconds) > toleranceSeconds) return { ok: false, reason: "timestamp outside tolerance" };
  }

  const candidates = [
    ...(t !== undefined ? [createHmac("sha256", secret).update(`${t}.`).update(rawBody).digest()] : []),
    createHmac("sha256", secret).update(rawBody).digest(),
  ];

  const match = signatures.some((sig) => {
    const given = Buffer.from(sig, "hex");
    return candidates.some((exp) => given.length === exp.length && timingSafeEqual(given, exp));
  });

  return match ? { ok: true } : { ok: false, reason: "signature mismatch" };
}
