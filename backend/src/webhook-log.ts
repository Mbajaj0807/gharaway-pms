import { db } from "./db.js";

/** Refused requests kept: anyone on the internet can send one, so they must not fill the disk. */
const KEEP_REFUSED = 200;

export type WebhookResult = "working" | "done" | "failed" | "duplicate" | "refused";
interface Step { at: string; text: string; ok: boolean }

/** Events stored before this log existed, so the page doesn't start empty. */
db.exec(`
  INSERT INTO webhook_log (received_at, event_id, event_type, result, steps)
  SELECT received_at, event_id, event_type, CASE WHEN error IS NULL THEN 'done' ELSE 'failed' END,
    json_array(json_object('at', received_at, 'text', COALESCE(error, 'Received before this log was added'), 'ok', json(CASE WHEN error IS NULL THEN 'true' ELSE 'false' END)))
  FROM repull_webhook_events WHERE NOT EXISTS (SELECT 1 FROM webhook_log) ORDER BY received_at
`);

/** One entry per request. Each step is saved as it happens, so a crash still leaves a trail. */
export function startEntry(result: WebhookResult, event?: { id: string | null; type: string }) {
  const id = Number(db.prepare(`INSERT INTO webhook_log (event_id, event_type, result) VALUES (?, ?, ?)`).run(event?.id ?? null, event?.type ?? null, result).lastInsertRowid);
  const steps: Step[] = [];
  return {
    note(text: string, ok = true): void {
      steps.push({ at: new Date().toISOString(), text, ok });
      db.prepare(`UPDATE webhook_log SET steps = ? WHERE id = ?`).run(JSON.stringify(steps), id);
    },
    finish(end: WebhookResult): void {
      db.prepare(`UPDATE webhook_log SET result = ? WHERE id = ?`).run(end, id);
    },
  };
}

/** A request the app didn't accept. Its body is unverified, so only the reason is kept. */
export function logRefused(reason: string): void {
  startEntry("refused").note(reason, false);
  db.prepare(`DELETE FROM webhook_log WHERE result = 'refused' AND id NOT IN (SELECT id FROM webhook_log WHERE result = 'refused' ORDER BY id DESC LIMIT ?)`).run(KEEP_REFUSED);
}

/** At startup: anything still "working" was cut off when the app stopped. */
export function closeInterrupted(): void {
  db.prepare(
    `UPDATE webhook_log SET result = 'failed', steps = json_insert(steps, '$[#]', json_object('at', ?, 'text', 'The app restarted before this finished', 'ok', json('false'))) WHERE result = 'working'`,
  ).run(new Date().toISOString());
}

export function webhookLog() {
  // Separate limits, so junk requests and WhatsApp updates can't push bookings off the page.
  const rows = db
    .prepare(
      `SELECT * FROM (SELECT * FROM webhook_log WHERE result != 'refused' AND event_type NOT LIKE 'whatsapp.%' ORDER BY id DESC LIMIT 100)
       UNION ALL SELECT * FROM (SELECT * FROM webhook_log WHERE result != 'refused' AND event_type LIKE 'whatsapp.%' ORDER BY id DESC LIMIT 100)
       UNION ALL SELECT * FROM (SELECT * FROM webhook_log WHERE result = 'refused' ORDER BY id DESC LIMIT 50)
       ORDER BY received_at DESC, id DESC`,
    )
    .all() as Array<{ id: number; received_at: string; event_id: string | null; event_type: string | null; result: WebhookResult; steps: string }>;
  return rows.map((r) => ({ ...r, steps: JSON.parse(r.steps) as Step[] }));
}

export function webhookPayload(id: number): unknown {
  const row = db.prepare(`SELECT e.payload FROM webhook_log l JOIN repull_webhook_events e ON e.event_id = l.event_id WHERE l.id = ?`).get(id) as { payload: string } | undefined;
  return row && JSON.parse(row.payload);
}
