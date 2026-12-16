import { randomUUID } from "node:crypto";
import { config } from "../config.js";

export interface SendResult {
  ok: boolean;
  messageId?: string;
  error?: string;
  dryRun?: boolean;
  /** Meta answered and said no, so nothing went out and trying another way is safe. */
  refused?: boolean;
}

/** Digits only, with country code. A bare 10-digit Indian mobile gets 91 in front. */
export function normalisePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 10 && /^[6-9]/.test(digits)) digits = `91${digits}`;
  return digits.length >= 8 ? digits : null;
}

export function whatsappMode(): "live" | "dry-run" | "not-configured" {
  if (config.whatsapp.dryRun) return "dry-run";
  if (config.whatsapp.accessToken && config.whatsapp.phoneNumberId) return "live";
  return "not-configured";
}

/** Send an approved template message through the WhatsApp Cloud API. `videoUrl` fills a video header. */
export async function sendTemplate(to: string, template: string, language: string, params: string[], videoUrl?: string | null): Promise<SendResult> {
  const mode = whatsappMode();
  if (mode === "dry-run") {
    console.log(`[whatsapp dry-run] to ${to} template ${template} params ${JSON.stringify(params)}${videoUrl ? " + video" : ""}`);
    return { ok: true, messageId: `dryrun.${randomUUID()}`, dryRun: true };
  }
  if (mode === "not-configured") {
    return { ok: false, error: "WhatsApp is not configured (set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID)" };
  }

  const url = `${config.whatsapp.baseUrl}/${config.whatsapp.graphVersion}/${config.whatsapp.phoneNumberId}/messages`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.whatsapp.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: template,
          language: { code: language },
          components: [
            ...(videoUrl ? [{ type: "header", parameters: [{ type: "video", video: { link: videoUrl } }] }] : []),
            ...(params.length ? [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] : []),
          ],
        },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id: string }>;
      error?: { message?: string; code?: number; error_data?: { details?: string } };
    };
    if (res.ok && body.messages?.[0]?.id) return { ok: true, messageId: body.messages[0].id };
    const e = body.error;
    return { ok: false, refused: res.status >= 400 && res.status < 500, error: e ? `${e.code ?? res.status}: ${e.error_data?.details ?? e.message}` : `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
