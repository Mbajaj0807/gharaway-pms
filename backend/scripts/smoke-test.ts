/**
 * End-to-end smoke test on a throwaway database, with Airbnb and WhatsApp in dry-run.
 * Starts the API on a random port, sends a fake signed Repull webhook for a test booking,
 * checks the confirmation goes out, sends a door code, reads every page's endpoint,
 * then deletes the test booking. Makes no Repull API calls.
 *   npx tsx scripts/smoke-test.ts
 */
import { addTestListings } from "./test-env.js";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import { api } from "../src/api.js";
import { config } from "../src/config.js";
import { db } from "../src/db.js";
import { sendDueMessages } from "../src/messages/send.js";
import { processRepullEvent } from "../src/repull/sync.js";
import { verifyRepullSignature } from "../src/repull/webhook.js";
import { addDays, localDate } from "../src/time.js";

if (!config.whatsapp.dryRun) throw new Error("Set WHATSAPP_DRY_RUN=true before running the smoke test");

await addTestListings();
const app = express();
app.use("/api", api);
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
const get = async (p: string) => {
  const r = await fetch(base + p);
  if (!r.ok) throw new Error(`GET ${p}: ${r.status} ${await r.text()}`);
  return r.json();
};
const post = async (p: string, body?: unknown) => {
  const r = await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  return { status: r.status, body: await r.json() };
};
let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
};

const ID = "smoke-test-1";
const cleanup = () => db.prepare(`DELETE FROM reservations WHERE id = ?`).run(ID);
cleanup();

try {
  const listing = (db.prepare(`SELECT id FROM listings LIMIT 1`).get() as { id: string }).id;
  const today = localDate();
  const event = {
    event: "reservation.created",
    eventId: `evt-${Date.now()}`,
    apiVersion: "2026-04",
    timestamp: new Date().toISOString(),
    data: {
      object: {
        id: ID, listingId: listing, status: "confirmed", confirmationCode: "HMSMOKE", platform: "airbnb",
        checkIn: addDays(today, 1), checkOut: addDays(today, 3), checkInTime: "14:00", checkOutTime: "11:00",
        bookedAt: new Date().toISOString(), guestName: "Test Guest",
        primaryGuest: { id: "g1", firstName: "Test", lastName: "Guest", phone: "15555550142", language: "en-US" },
        occupancy: { total: 2 },
        financials: {
          totalPrice: 6300, currency: "INR",
          host: { accommodation: 6000, discounts: [], hostFees: [{ amount: 930 }], taxes: [{ amount: 150 }, { amount: 150 }], revenue: 5070 },
          guest: { totalPrice: 6300, fees: [{ type: "cleaning", amount: 0 }] },
        },
      },
    },
  };

  // Signature check (same code the webhook route uses)
  const raw = Buffer.from(JSON.stringify(event));
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", "whsec_test").update(`${t}.`).update(raw).digest("hex");
  check("webhook signature verifies", verifyRepullSignature(raw, `t=${t},v1=${sig}`, "whsec_test").ok);
  check("tampered webhook rejected", !verifyRepullSignature(Buffer.from(raw + " "), `t=${t},v1=${sig}`, "whsec_test").ok);

  await processRepullEvent(event);
  const r = db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(ID) as Record<string, any>;
  check("webhook stored the booking", !!r && r.guest_phone === "15555550142", `phone ${r?.guest_phone}`);
  check("net revenue = 6300 - 930 - 300", r.net_revenue === 5070, String(r.net_revenue));

  const planned = db.prepare(`SELECT kind, status FROM messages WHERE reservation_id = ? ORDER BY kind`).all(ID) as any[];
  check("confirmation + checkout scheduled", planned.map((m) => `${m.kind}:${m.status}`).join(",") === "checkout:scheduled,confirmation:scheduled", JSON.stringify(planned));

  await sendDueMessages();
  const conf = db.prepare(`SELECT * FROM messages WHERE reservation_id = ? AND kind = 'confirmation'`).get(ID) as any;
  check("confirmation sent (dry run)", conf.status === "sent" && conf.to_phone === "15555550142", conf.status);
  console.log(`      body: ${conf.body}`);

  const bad = await post(`/reservations/${ID}/checkin`, { gateCode: "123456", passcode: "1" });
  check("too-short door code refused", bad.status === 400, bad.body.error);
  const ok = await post(`/reservations/${ID}/checkin`, { gateCode: "1234567890#", passcode: "4821" });
  check("door code sent (dry run)", ok.status === 200 && ok.body.status === "sent", ok.body.status);
  console.log(`      body: ${ok.body.body}`);

  const dash = await get("/dashboard");
  check("dashboard: arrival tomorrow listed", dash.movements.some((m: any) => m.id === ID && m.kind === "arrival"));
  check("dashboard: week grid has the stay", dash.grid.some((g: any) => g.stays.some((s: any) => s.id === ID)));
  const list = await get("/reservations?tab=upcoming");
  check("reservations: upcoming includes it", list.data.some((x: any) => x.id === ID), `${list.counts.upcoming} upcoming`);
  const detail = await get(`/reservations/${ID}`);
  check("booking detail has 4 previews", Object.keys(detail.previews).length === 4);
  const an = await get(`/analytics?year=${today.slice(0, 4)}`);
  check("analytics: 12 months + listings", an.months.length === 12 && an.byListing.length >= 1, `net ${an.total.netRevenue}`);
  const st = await get("/status");
  check("status: whatsapp dry-run", st.whatsapp.mode === "dry-run", `${st.repull.callsThisMonth} Repull calls this month`);
  const se = await get("/settings");
  check("settings: 4 templates", Object.keys(se.messages.templates).length === 4);

  await processRepullEvent({ event: "reservation.cancelled", eventId: `evt-c-${Date.now()}`, data: { object: { id: ID, status: "cancelled" }, cancelledAt: new Date().toISOString() } });
  const after = db.prepare(`SELECT status FROM messages WHERE reservation_id = ? AND kind = 'checkout'`).get(ID) as any;
  check("cancellation cancels the checkout message", after.status === "cancelled", after.status);
} finally {
  cleanup();
  db.prepare(`DELETE FROM repull_webhook_events WHERE event_id LIKE 'evt-%'`).run();
  server.close();
  console.log(failures ? `\n${failures} failed` : "\nAll passed");
  process.exitCode = failures ? 1 : 0;
}
