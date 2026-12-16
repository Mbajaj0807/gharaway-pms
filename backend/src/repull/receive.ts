import type { Request, Response } from "express";
import { syncBlocks } from "../automation.js";
import { config } from "../config.js";
import { storeWebhookEvent } from "../db.js";
import { logRefused, startEntry } from "../webhook-log.js";
import { processRepullEvent } from "./sync.js";
import { verifyRepullSignature } from "./webhook.js";

/**
 * Repull webhook receiver. Needs the raw body for the signature check,
 * answers 2xx at once (Repull waits 10 s), ignores repeated eventIds,
 * then processes the event in the background. Everything ends up in the webhook log.
 */
export function receiveRepullWebhook(req: Request, res: Response): void {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const refuse = (status: number, reason: string) => {
    console.warn(`[repull webhook] refused: ${reason}`);
    logRefused(reason);
    res.status(status).json({ error: reason });
  };

  // An unsigned event could close real nights on Airbnb, so nothing is accepted without a secret.
  if (!config.repull.webhookSecret) return refuse(503, "webhook secret is not set");
  const check = verifyRepullSignature(raw, req.header("x-repull-signature"), config.repull.webhookSecret, req.header("x-repull-timestamp"));
  if (!check.ok) return refuse(400, check.reason);

  let event: { event?: string; eventId?: string } | null;
  try {
    event = JSON.parse(raw.toString("utf8"));
  } catch {
    return refuse(400, "body is not JSON");
  }
  if (!event?.eventId || !event.event) return refuse(400, "missing event or eventId");

  const isNew = storeWebhookEvent(event.eventId, event.event, raw.toString("utf8"));
  console.log(`[repull webhook] ${event.event} ${event.eventId}${isNew ? "" : " (duplicate)"}`);
  const entry = startEntry(isNew ? "working" : "duplicate", { id: event.eventId, type: event.event });
  res.status(200).json({ received: true });

  if (!isNew) return entry.note("Already handled: Repull sent this event again");
  void handle(event as { event: string; eventId: string }, entry);
}

async function handle(event: { event: string; eventId: string }, entry: ReturnType<typeof startEntry>): Promise<void> {
  let ok = true;
  const failed = (err: unknown) => {
    ok = false;
    console.error(`[repull webhook] ${event.eventId}: ${(err as Error).message}`);
    entry.note((err as Error).message, false);
  };
  if (event.event.startsWith("reservation.")) {
    await processRepullEvent(event, entry.note).catch(failed);
    // Even if part of that failed: the booking may be saved, and its nights must still be closed.
    try {
      const notes = await syncBlocks(true);
      for (const n of notes) entry.note(n.text, n.ok);
      if (!notes.length) entry.note("Auto-block: nothing to change, the other listings already match");
      ok &&= notes.every((n) => n.ok);
    } catch (err) {
      failed(err);
    }
  } else entry.note(event.event === "repull.ping" ? "Test from Repull. The connection works" : "Nothing to do for this kind of event");
  entry.finish(ok ? "done" : "failed");
}
