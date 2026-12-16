/**
 * Sends signed webhooks to the real receiver and checks the log, against a fake Repull server
 * and a throwaway database. Never talks to the real Repull or Airbnb.
 *   npm run test:webhooks
 */
import "./test-env.js";
import { createHmac } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

const writes: Array<{ method: string; url: string; body: any }> = [];
let down = false;
const fake = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    if (req.method !== "GET") writes.push({ method: req.method!, url: req.url!, body: JSON.parse(raw) });
    const id = req.url!.split("/").pop()!;
    const body = down ? { error: { message: "Repull is down" } } : req.method === "GET" ? { id: decodeURIComponent(id) } : { synced: { succeeded: 1, failed: 0, channels: [{ listingId: id, status: "accepted" }] } };
    res.writeHead(down ? 500 : 200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  });
});
await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
process.env.REPULL_BASE_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
process.env.REPULL_WEBHOOK_SECRET = "whsec_test";
process.env.WHATSAPP_APP_SECRET = "meta_test";
process.env.REPULL_WRITES_DRY_RUN = "false";

const { addTestListings } = await import("./test-env.js");
await addTestListings();
const { config } = await import("../src/config.js");
const { db } = await import("../src/db.js");
const { api } = await import("../src/api.js");
const { receiveRepullWebhook } = await import("../src/repull/receive.js");
const { receiveWhatsAppWebhook } = await import("../src/whatsapp/receive.js");
const { closeInterrupted, logRefused, startEntry, webhookLog } = await import("../src/webhook-log.js");
const { addDays, localDate } = await import("../src/time.js");
if (!config.repull.baseUrl.startsWith("http://127.0.0.1")) throw new Error("not pointing at the fake server");

let failures = 0;
const check = (label: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${!ok && detail !== "" ? `  ${JSON.stringify(detail)}` : ""}`);
};

const app = express();
app.post("/webhooks/repull", express.raw({ type: "*/*" }), receiveRepullWebhook);
app.post("/webhooks/whatsapp", express.raw({ type: "*/*" }), receiveWhatsAppWebhook);
app.use("/api", api);
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

async function send(event: object, secret = "whsec_test") {
  const raw = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  const r = await fetch(`${base}/webhooks/repull`, { method: "POST", headers: { "X-Repull-Signature": `t=${t},v1=${sig}` }, body: raw });
  for (let i = 0; i < 100 && webhookLog().some((e) => e.result === "working"); i++) await new Promise((r) => setTimeout(r, 20));
  return { status: r.status, entry: webhookLog()[0] };
}
const said = (e: { steps: Array<{ text: string }> }, text: string) => e.steps.some((s) => s.text.includes(text));

const from = addDays(localDate(), 5), to = addDays(localDate(), 7);
for (const id of ["1", "2"]) for (const d of [from, addDays(from, 1)]) db.prepare(`INSERT INTO calendar_days (listing_id, date, available, price) VALUES (?, ?, 1, 3000)`).run(id, d);
const booking = (id: string, phone?: string) => ({ id, listingId: "1", status: "confirmed", checkIn: from, checkOut: to, primaryGuest: { firstName: "Test", lastName: "Guest", phone } });

try {
  const ping = await send({ event: "repull.ping", eventId: "evt-ping", data: {} });
  check("ping is logged as a working connection", ping.entry.result === "done" && said(ping.entry, "connection works"), ping);

  const created = await send({ event: "reservation.created", eventId: "evt-1", data: { object: booking("b1", "15555550142") } });
  check("new booking is logged as done", created.status === 200 && created.entry.result === "done" && said(created.entry, `One, ${from} to ${to}`), created);
  check("log says the phone number came with it", said(created.entry, "number: included"));
  check("log says the other listing was closed", said(created.entry, `Two: closed on Airbnb for ${from}`), created.entry.steps);
  check("and it really was, on that listing only", writes.length === 1 && writes[0].url === "/v1/availability/2" && writes[0].body.available === false, writes);
  check("the log text has no phone number", !JSON.stringify(created.entry.steps).includes("15555550142"));
  const payload = await (await fetch(`${base}/api/webhook-log/${created.entry.id}/payload`)).json();
  check("what Repull sent can be opened", payload.data.object.id === "b1", payload);

  const again = await send({ event: "reservation.created", eventId: "evt-1", data: { object: booking("b1") } });
  check("a repeat is logged and ignored", again.entry.result === "duplicate" && writes.length === 1, again);

  const forged = await send({ event: "reservation.created", eventId: "evt-2", data: { object: booking("b2") } }, "wrong");
  check("a forged event is refused and logged", forged.status === 400 && forged.entry.result === "refused" && said(forged.entry, "signature mismatch"), forged);
  check("nothing from a forged event is kept", forged.entry.event_id === null && !db.prepare(`SELECT 1 FROM reservations WHERE id = 'b2'`).get());

  const cancelled = await send({ event: "reservation.cancelled", eventId: "evt-3", data: { object: { id: "b1" } } });
  check("cancelling reopens the other listing, and says so", cancelled.entry.result === "done" && said(cancelled.entry, "Two: reopened on Airbnb"), cancelled.entry);

  down = true;
  const trouble = await send({ event: "reservation.created", eventId: "evt-4", data: { object: booking("b4") } });
  check("when Repull is down the entry needs a look", trouble.entry.result === "failed" && said(trouble.entry, "number: not included") && said(trouble.entry, "HTTP 500"), trouble.entry);
  check("a failed phone look-up doesn't stop auto-block from trying", said(trouble.entry, "Two: could not be closed"), trouble.entry.steps);
  down = false;

  startEntry("working", { id: "evt-5", type: "reservation.created" });
  closeInterrupted();
  check("an event cut off by a restart is flagged", webhookLog()[0].result === "failed" && said(webhookLog()[0], "restarted"), webhookLog()[0]);

  // ---- WhatsApp updates ----
  const whatsapp = async (statuses: object[], secret = "meta_test") => {
    const body = JSON.stringify({ entry: [{ changes: [{ field: "messages", value: { statuses } }] }] });
    return (await fetch(`${base}/webhooks/whatsapp`, { method: "POST", headers: { "X-Hub-Signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` }, body })).status;
  };
  db.prepare(`INSERT INTO messages (reservation_id, kind, status, wa_message_id) VALUES ('b4', 'confirmation', 'sent', 'wamid.1') ON CONFLICT(reservation_id, kind) DO UPDATE SET status = 'sent', wa_message_id = 'wamid.1'`).run();
  const status = { id: "wamid.1", status: "delivered", timestamp: "1700000000", recipient_id: "15555550142" };
  check("a delivery update is accepted and logged", (await whatsapp([status])) === 200 && webhookLog()[0].event_type === "whatsapp.delivered" && said(webhookLog()[0], "ending 0142: delivered"), webhookLog()[0]);
  check("only the end of the number is logged", !JSON.stringify(webhookLog()[0]).includes("15555550142"));
  check("and the booking's message is updated", (db.prepare(`SELECT status FROM messages WHERE wa_message_id = 'wamid.1'`).get() as { status: string }).status === "delivered");
  await whatsapp([{ ...status, id: "wamid.2", status: "failed", errors: [{ code: 131026, title: "Message undeliverable" }] }]);
  check("a failed message shows Meta's reason", webhookLog()[0].result === "failed" && said(webhookLog()[0], "131026: Message undeliverable"), webhookLog()[0]);
  check("a forged update is refused and logged", (await whatsapp([{ ...status, status: "read" }], "wrong")) === 401 && webhookLog()[0].result === "refused" && said(webhookLog()[0], "WhatsApp: signature mismatch"));

  // ---- the check-in button, as Meta sends it ----
  db.prepare(`INSERT INTO messages (reservation_id, kind, status, to_phone, gate_code, passcode) VALUES ('b4', 'checkin', 'read', '15555550142', '1111', '2222')`).run();
  const msgId = (db.prepare(`SELECT id FROM messages WHERE reservation_id = 'b4' AND kind = 'checkin'`).get() as { id: number }).id;
  const tapBody = JSON.stringify({ entry: [{ changes: [{ field: "messages", value: { messages: [
    { from: "15555550142", id: "wamid.text", type: "text", text: { body: "hello" } },
    { from: "15555550142", id: "wamid.tap", type: "button", context: { id: "wamid.x" }, button: { payload: `checkin:${msgId}`, text: "Get instructions" } },
  ] } }] }] });
  const before = webhookLog().length;
  await fetch(`${base}/webhooks/whatsapp`, { method: "POST", headers: { "X-Hub-Signature-256": `sha256=${createHmac("sha256", "meta_test").update(tapBody).digest("hex")}` }, body: tapBody });
  for (let i = 0; i < 100 && webhookLog().some((e) => e.result === "working"); i++) await new Promise((r) => setTimeout(r, 20));
  const tapEntry = webhookLog()[0];
  check("a tap is logged with what was sent", tapEntry.event_type === "whatsapp.tap" && tapEntry.result === "done" && said(tapEntry, "Sent the door codes"), tapEntry);
  check("a guest's own message isn't logged", webhookLog().length === before + 1);
  check("no door codes in the log", !/1111|2222/.test(JSON.stringify(tapEntry.steps)));

  for (let i = 0; i < 250; i++) logRefused("junk");
  const n = (db.prepare(`SELECT COUNT(*) AS n FROM webhook_log WHERE result = 'refused'`).get() as { n: number }).n;
  check("junk requests can't fill the disk or hide real events", n === 200 && webhookLog().some((e) => e.event_id === "evt-1"), n);
} finally {
  server.close();
  fake.close();
  console.log(failures ? `\n${failures} failed` : "\nAll passed");
  process.exitCode = failures ? 1 : 0;
}
