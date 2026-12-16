import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { config } from "../config.js";
import { applyWhatsAppStatus, handleTap } from "../messages/send.js";
import { logRefused, startEntry } from "../webhook-log.js";

const WORDS: Record<string, string> = { sent: "sent", delivered: "delivered", read: "read", failed: "not delivered" };

/** Delivery statuses, and taps on the check-in button. Guests' own messages are ignored: they're in the WhatsApp Business app. */
export function receiveWhatsAppWebhook(req: Request, res: Response): void {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const refuse = (status: number, reason: string) => {
    console.warn(`[whatsapp webhook] refused: ${reason}`);
    logRefused(`WhatsApp: ${reason}`);
    res.sendStatus(status);
  };
  if (!config.whatsapp.appSecret) return refuse(503, "WHATSAPP_APP_SECRET is not set");
  const given = Buffer.from(String(req.header("x-hub-signature-256") ?? "").replace(/^sha256=/, ""), "hex");
  const expected = createHmac("sha256", config.whatsapp.appSecret).update(raw).digest();
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return refuse(401, given.length ? "signature mismatch" : "missing signature header");
  res.sendStatus(200);

  try {
    const body = JSON.parse(raw.toString("utf8"));
    for (const entry of body.entry ?? [])
      for (const change of entry.changes ?? []) {
        for (const g of change.value?.messages ?? []) if (g.type === "button" && g.button?.payload) void tapped(g);
        for (const s of change.value?.statuses ?? []) {
          const e = s.errors?.[0];
          const error = e ? `${e.code}: ${e.title ?? e.message}` : undefined;
          const log = startEntry("working", { id: null, type: `whatsapp.${s.status}` });
          const ok = s.status !== "failed";
          // Only the end of the number: enough to recognise it.
          log.note(`Message to number ending ${String(s.recipient_id ?? "").slice(-4) || "unknown"}: ${WORDS[s.status] ?? s.status}${error ? ` - ${error}` : ""}`, ok);
          applyWhatsAppStatus(s.id, s.status, s.timestamp, error);
          log.finish(ok ? "done" : "failed");
        }
      }
  } catch (err) {
    console.error(`[whatsapp webhook] ${(err as Error).message}`);
  }
}

async function tapped(g: { id: string; from?: string; button: { payload: string } }): Promise<void> {
  const log = startEntry("working", { id: null, type: "whatsapp.tap" });
  let ok = true;
  const note = (text: string, good = true) => {
    ok &&= good;
    log.note(text, good);
  };
  note(`Guest with number ending ${String(g.from ?? "").slice(-4) || "unknown"} tapped the check-in button`);
  await handleTap(g.button.payload, g.id, note).catch((err) => note((err as Error).message, false));
  log.finish(ok ? "done" : "failed");
}
