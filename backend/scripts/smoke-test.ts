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
import { metrics } from "../src/analytics.js";
import { api } from "../src/api.js";
import { config } from "../src/config.js";
import { db } from "../src/db.js";
import { hostParams, sendDueHostAlerts } from "../src/messages/hosts.js";
import { sendDueMessages, sendMessage } from "../src/messages/send.js";
import { planMessages } from "../src/messages/plan.js";
import { mapReservation, processRepullEvent } from "../src/repull/sync.js";
import { verifyRepullSignature } from "../src/repull/webhook.js";
import { addDays, localDate, zonedToUtc } from "../src/time.js";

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
          host: { accommodation: 6000, discounts: [], hostFees: [{ amount: 930 }], taxes: [{ amount: 150 }, { amount: 150 }], revenue: 4770 },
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
  check("net revenue is Airbnb's payout, not our own sum", r.net_revenue === 4770, String(r.net_revenue));
  const plain = { ...event.data.object, financials: { ...event.data.object.financials, host: { ...event.data.object.financials.host, revenue: undefined } } };
  check("without a payout: 6300 - 930 - 300", mapReservation(plain).net_revenue === 5070);
  const m = metrics(addDays(today, 1), addDays(today, 3));
  check("analytics: payout + deductions = guest total", m.netRevenue === 4770 && m.deductions === 1530 && m.grossRevenue === 6300, JSON.stringify(m));

  const planned = db.prepare(`SELECT kind, status FROM messages WHERE reservation_id = ? ORDER BY kind`).all(ID) as any[];
  check("confirmation, checkout and review scheduled", planned.map((m) => `${m.kind}:${m.status}`).join(",") === "checkout:scheduled,confirmation:scheduled,review:scheduled", JSON.stringify(planned));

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
  check("booking detail has 5 previews", Object.keys(detail.previews).length === 5);
  const an = await get(`/analytics?year=${today.slice(0, 4)}`);
  check("analytics: 12 months + listings", an.months.length === 12 && an.byListing.length >= 1, `net ${an.total.netRevenue}`);
  const st = await get("/status");
  check("status: whatsapp dry-run", st.whatsapp.mode === "dry-run", `${st.repull.callsThisMonth} Repull calls this month`);
  const se = await get("/settings");
  check("settings: 5 templates", Object.keys(se.messages.templates).length === 5);


  // ---- review request ----
  const row = (kind: string) => db.prepare(`SELECT * FROM messages WHERE reservation_id = ? AND kind = ?`).get(ID, kind) as any;
  const put = async (patch: object) => (await fetch(`${base}/settings/messages`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) })).status;
  const stay = (from: number, to: number) => db.prepare(`UPDATE reservations SET check_in = ?, check_out = ? WHERE id = ?`).run(addDays(today, from), addDays(today, to), ID);
  const again = () => db.prepare(`UPDATE messages SET status = 'scheduled', error = NULL WHERE reservation_id = ? AND kind = 'review'`).run(ID);
  check("review is due 11:00 the day after check-out", row("review").due_at === zonedToUtc(addDays(today, 4), "11:00"), row("review").due_at);
  check("a new time moves it, not the checkout", (await put({ reviewSendTime: "12:30" })) === 200 && row("review").due_at === zonedToUtc(addDays(today, 4), "12:30") && row("checkout").due_at === zonedToUtc(addDays(today, 3), "09:00"));
  check("a wrong time is refused", (await put({ reviewSendTime: "25:00" })) === 400 && (await put({ reviewSendTime: "" })) === 400);
  await put({ reviewSendTime: "11:00" });
  stay(-3, -1);
  planMessages(db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(ID) as any, { isNew: false, source: "sync" });
  check("new dates move it", row("review").due_at === zonedToUtc(today, "11:00"));
  await put({ templates: { review: { enabled: false } } });
  check("switched off: not sent", (await sendMessage(row("review").id)).error === "Switched off in Settings" && row("review").status === "cancelled");
  await put({ templates: { review: { enabled: true } } });
  stay(-17, -15);
  again();
  check("more than 14 days after the stay: not sent", (await sendMessage(row("review").id)).status === "cancelled");
  stay(-16, -14);
  again();
  const review = await sendMessage(row("review").id);
  check("review sent (dry run) with name and date", review.status === "sent" && review.body.startsWith("Hi Test!") && !/\{\{/.test(review.body) && review.body.includes("Write a review"), review.status);
  db.prepare(`UPDATE messages SET status = 'scheduled' WHERE reservation_id = ? AND kind = 'review'`).run(ID);

  await processRepullEvent({ event: "reservation.cancelled", eventId: `evt-c-${Date.now()}`, data: { object: { id: ID, status: "cancelled" }, cancelledAt: new Date().toISOString() } });
  const after = db.prepare(`SELECT status FROM messages WHERE reservation_id = ? AND kind = 'checkout'`).get(ID) as any;
  check("cancellation cancels the checkout message", after.status === "cancelled", after.status);
  check("and the review request", row("review").status === "cancelled");

  // ---- alerts to the hosts, and guest messages off ----
  const alerts = () => db.prepare(`SELECT * FROM host_alerts WHERE reservation_id = ? ORDER BY id`).all(ID) as any[];
  const booking = (over: object = {}) => ({ ...event, eventId: `evt-h-${Math.random()}`, data: { object: { ...event.data.object, bookedAt: new Date(Date.now() + 1000).toISOString(), ...over } } });
  const kinds = () => db.prepare(`SELECT kind FROM messages WHERE reservation_id = ? AND status != 'cancelled'`).all(ID).length;
  check("a wrong host number is refused", (await put({ hosts: { phones: ["12"] } })) === 400);
  check("host numbers saved once each, guest messages off", (await put({ guestMessages: false, hosts: { phones: ["+1 555 555 0101", "15555550102", "15555550102", " "] } })) === 200 && (await get("/settings")).messages.hosts.phones.join() === "15555550101,15555550102");
  cleanup();
  await processRepullEvent(booking({ bookedAt: "2020-01-01T00:00:00Z" }));
  check("no alert for a booking made before alerts were set up", alerts().length === 0);
  cleanup();
  await processRepullEvent(booking());
  check("new booking: one alert per host, nothing for the guest", alerts().map((a) => `${a.phone}:${a.status}`).join() === "15555550101:scheduled,15555550102:scheduled" && kinds() === 0, JSON.stringify(alerts()));
  const other = db.prepare(`INSERT INTO reservations (id, listing_id, status, check_in, check_out, booked_at, net_revenue) VALUES (?, '1', ?, '2027-01-02', '2027-01-03', ?, ?)`);
  other.run("bal-first", "confirmed", "2026-12-31T17:30:00.000Z", 1000.5);
  other.run("bal-before", "confirmed", "2026-12-30T17:30:00.000Z", 9000);
  other.run("bal-cancelled", "cancelled", "2026-12-31T18:30:00.000Z", 9000);
  other.run("bal-later", "confirmed", "2099-01-01T00:00:00.000Z", 9000);
  await sendDueHostAlerts();
  db.exec(`DELETE FROM reservations WHERE id LIKE 'bal-%'`);
  const text = alerts()[0].body as string;
  check("alerts sent (dry run) with the booking's details", alerts().every((a) => a.status === "sent") && ["Listing: ", "Guest: Test Guest", "Nights: 2", "Number of guests: 2", "Payout: INR 4,770.00", "Balance: INR 5,770.50"].every((x) => text.includes(x)) && !/\{\{/.test(text), text);
  await processRepullEvent({ ...booking(), event: "reservation.created" });
  check("the same booking again: no second alert", alerts().length === 2 && alerts().every((a) => a.attempts === 1));
  check("missing details don't break the message", hostParams({ check_in: today, check_out: today, guest_name: "A\n  B" }, null, 0).every(Boolean) && hostParams({ check_in: today, check_out: today, guest_name: "A\n  B" }, null, 0)[1] === "A B");
  const noCode = await post(`/reservations/${ID}/checkin`, { gateCode: "123456", passcode: "4821" });
  check("door codes can't go to the guest while off", noCode.status === 400 && noCode.body.error.includes("switched off"));
  db.prepare(`INSERT INTO messages (reservation_id, kind, status, due_at) VALUES (?, 'checkout', 'scheduled', '2020-01-01T00:00:00Z')`).run(ID);
  await sendDueMessages();
  check("a guest message planned earlier is cancelled, not sent", row("checkout").status === "cancelled" && !row("checkout").wa_message_id);
  db.prepare(`UPDATE host_alerts SET status = 'failed', error = 'Test error' WHERE phone = '15555550102'`).run();
  const due = (await get("/dashboard")).attention;
  check("dashboard: only the failed alert, nothing about guests", due.filter((a: any) => a.reservationId === ID).map((a: any) => a.type).join() === "host_alert", JSON.stringify(due));
  const failed = alerts()[1].id;
  check("retry sends it once", (await post(`/host-alerts/${failed}/retry`)).body.status === "sent" && (await post(`/host-alerts/${failed}/retry`)).status === 400);
  db.prepare(`UPDATE host_alerts SET status = 'scheduled', due_at = '2020-01-01T00:00:00Z' WHERE reservation_id = ?`).run(ID);
  db.prepare(`UPDATE reservations SET status = 'cancelled' WHERE id = ?`).run(ID);
  await sendDueHostAlerts();
  check("cancelled before the alert went out: not sent", alerts().every((a) => a.status === "cancelled"));
  cleanup();
  await put({ guestMessages: true });
  await processRepullEvent(booking({ bookedAt: new Date(Date.now() - 60_000).toISOString() }));
  check("switched back on: no late confirmation for earlier bookings", !row("confirmation") && row("checkout").status === "scheduled");
} finally {
  cleanup();
  db.prepare(`DELETE FROM repull_webhook_events WHERE event_id LIKE 'evt-%'`).run();
  server.close();
  console.log(failures ? `\n${failures} failed` : "\nAll passed");
  process.exitCode = failures ? 1 : 0;
}
