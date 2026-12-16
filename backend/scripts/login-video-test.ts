/** Login, check-in video and door-code sending, against a fake S3 and a fake Meta. Throwaway database. */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { addTestListings } from "./test-env.js";

type Seen = { method: string; url: string; body: Buffer };
const seen: Seen[] = [];
let metaAnswer: (b: any) => { status: number; body: unknown } = () => ({ status: 200, body: { messages: [{ id: `wamid.${seen.length}` }] } });
const fake = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    seen.push({ method: req.method!, url: req.url!, body });
    if (req.url!.includes("/messages")) {
      const a = metaAnswer(JSON.parse(body.toString()));
      res.writeHead(a.status, { "Content-Type": "application/json" }).end(JSON.stringify(a.body));
    } else res.writeHead(req.method === "DELETE" ? 204 : 200).end();
  });
});
await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
const fakeUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
Object.assign(process.env, {
  S3_ENDPOINT: fakeUrl, S3_BUCKET: "test-bucket", AWS_REGION: "ap-south-1", AWS_ACCESS_KEY_ID: "fake", AWS_SECRET_ACCESS_KEY: "fake",
  WHATSAPP_DRY_RUN: "false", WHATSAPP_BASE_URL: fakeUrl, WHATSAPP_ACCESS_TOKEN: "fake", WHATSAPP_PHONE_NUMBER_ID: "1",
});

const express = (await import("express")).default;
const { api } = await import("../src/api.js");
const auth = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { addDays, localDate } = await import("../src/time.js");
const { applyWhatsAppStatus, handleTap, sendCheckin } = await import("../src/messages/send.js");

await addTestListings();
setSetting("checkin_video", null);
setSetting("password", null);
const { messageSettings, saveMessageSettings } = await import("../src/messages/templates.js");
saveMessageSettings({ wifi: { name: "", password: "" } });
const app = express();
app.set("trust proxy", "loopback");
app.use("/api", auth.authRoutes, auth.requireLogin, api);
const server = http.createServer(app);
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok || detail === undefined ? "" : `  ${JSON.stringify(detail)}`}`);
};
const call = (p: string, init: RequestInit = {}, cookie = "", ip = "10.0.0.1") => fetch(base + p, { ...init, headers: { ...(cookie ? { Cookie: cookie } : {}), "X-Forwarded-For": ip, ...(init.headers as object) } });
const login = (password: unknown, ip?: string, headers = {}) => call("/login", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ password }) }, "", ip);

// ---- login ----
check("no password set: nobody gets in", (await login("")).status === 401 && (await login("anything at all")).status === 401);
const pw = `test-${Math.random().toString(36).slice(2)}-pw`;
check("short password refused", await auth.setPassword("short").then(() => false, () => true));
await auth.setPassword(pw);
const closed = await Promise.all(["/reservations", "/settings", "/status", "/calendar", "/checkin-video", "/nope"].map((p) => call(p)));
check("every page's data is closed without login", closed.every((r) => r.status === 401), closed.map((r) => r.status));
check("changes are closed too", (await call("/calendar/apply", { method: "POST" })).status === 401);
check("wrong password refused", (await login("wrong password", "10.0.0.2")).status === 401);
check("a non-text password is refused, not a crash", (await login({ a: 1 }, "10.0.0.2")).status === 401);
const ok = await login(pw, "10.0.0.3", { "X-Forwarded-Proto": "https" });
const set = ok.headers.get("set-cookie") ?? "";
check("cookie: 400 days, HttpOnly, SameSite, Secure over https", ok.status === 200 && /Max-Age=34560000/.test(set) && /HttpOnly/.test(set) && /SameSite=Lax/i.test(set) && /Secure/.test(set), set);
const cookie = set.split(";")[0];
check("logged in: data opens", (await call("/reservations", {}, cookie)).status === 200);
check("made-up cookie refused", (await call("/reservations", {}, "gharaway_session=abc")).status === 401);
db.prepare(`UPDATE sessions SET created_at = '2020-01-01T00:00:00Z', last_seen = '2020-01-01T00:00:00Z'`).run();
const me = await call("/me", {}, cookie);
check("a years-old session still works and gets a fresh 400 days", ((await me.json()) as any).loggedIn === true && /Max-Age=34560000/.test(me.headers.get("set-cookie") ?? ""));
check("token itself is not in the database", !JSON.stringify(db.prepare(`SELECT * FROM sessions`).all()).includes(cookie.split("=")[1]));
const burst = await Promise.all(Array.from({ length: 15 }, () => login("wrong password", "10.0.0.9")));
check("guessing is stopped after 10 tries, even all at once", burst.filter((r) => r.status === 429).length === 5 && (await login(pw, "10.0.0.9")).status === 429, burst.map((r) => r.status));
check("other people can still log in meanwhile", (await login(pw, "10.0.0.10")).status === 200);

// ---- video ----
const mp4 = (brand: string, codec: string, size = 2000) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(size), Buffer.from(codec)]);
const put = (b: Buffer) => call("/checkin-video?name=door.mp4", { method: "PUT", headers: { "Content-Type": "video/mp4" }, body: new Uint8Array(b) }, cookie);
seen.length = 0;
const bad = await Promise.all([put(Buffer.from("hello, not a video")), put(mp4("qt  ", "avc1")), put(mp4("isom", "hvc1")), put(mp4("isom", "avc1", 17 * 1024 * 1024))]);
check("bad files are refused and never reach S3", bad.map((r) => r.status).join() === "400,400,400,413" && seen.length === 0, bad.map((r) => r.status));
const up = (await (await put(mp4("isom", "avc1"))).json()) as any;
check("upload goes to the private bucket", seen[0]?.method === "PUT" && seen[0].url.startsWith("/test-bucket/checkin/") && up.video.name === "door.mp4", seen.map((s) => [s.method, s.url]));
check("preview link is signed and expires", /X-Amz-Expires=3600/.test(up.video.url) && /X-Amz-Signature=/.test(up.video.url), up.video.url);
seen.length = 0;
await put(mp4("isom", "avc1"));
check("replacing deletes the old file", seen.map((s) => s.method).join() === "PUT,DELETE" && seen[0].url !== seen[1].url, seen.map((s) => [s.method, s.url]));

// ---- door codes: the button, then the codes when it's tapped ----
const listing = (db.prepare(`SELECT id FROM listings LIMIT 1`).get() as any).id;
db.prepare(`INSERT INTO reservations (id, listing_id, status, check_in, check_out, guest_name, guest_phone) VALUES ('t1', ?, 'confirmed', '2030-01-01', '2030-01-02', 'Test Guest', '15555550142')`).run(listing);
const sends = () => seen.filter((s) => s.url.includes("/messages")).map((s) => JSON.parse(s.body.toString()));
const kinds = () => sends().map((x) => x.type).join();
const row = () => db.prepare(`SELECT * FROM messages WHERE reservation_id = 't1' AND kind = 'checkin'`).get() as any;
const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); };
let taps = 0;
const tap = async (id = `tap.${++taps}`) => { seen.length = 0; const notes: string[] = []; await handleTap(`checkin:${row().id}`, id, (t) => notes.push(t)); return notes.join(" | "); };
const okAnswer = metaAnswer;

seen.length = 0;
let m = await sendCheckin("t1", "1234567890#", "4821#");
const invite = sends()[0];
check("the host's click sends only the button", m.status === "sent" && sends().length === 1 && invite.template.name === "checkin_ready" && invite.template.components[0].parameters.map((x: any) => x.text).join() === "Test,1 Jan 2030,2 Jan 2030", invite);
check("the button names this booking's message", invite.template.components[1].sub_type === "quick_reply" && invite.template.components[1].parameters[0].payload === `checkin:${m.id}`, invite.template.components[1]);
check("the button message has no door codes in it", !/1234567890|4821/.test(JSON.stringify(invite)) && !/1234567890|4821/.test(m.body));

let notes = await tap("tap.same");
let s0 = sends()[0];
check("a tap sends the codes as the video's caption", sends().length === 1 && s0.type === "video" && s0.to === "15555550142" && /X-Amz-Signature/.test(s0.video.link) && s0.video.caption.includes("Door code: 1234567890#\n") && s0.video.caption.includes("Door code: 4821#\n") && row().reply_status === "sent" && row().with_video === 1, s0);
check("the log says so, without the codes", notes === "Sent the door codes with the video", notes);
await tap("tap.same");
check("the same tap delivered twice sends nothing more", sends().length === 0);

const sentId = row().reply_wa_id;
applyWhatsAppStatus(sentId, "read", Date.now() / 1000);
applyWhatsAppStatus(sentId, "delivered", Date.now() / 1000);
check("ticks on the codes are tracked apart from the button's", row().reply_status === "read" && row().status === "sent", row());

await tap();
const videoId = row().reply_wa_id;
seen.length = 0;
applyWhatsAppStatus(videoId, "failed", Date.now() / 1000, "131053: Media upload error");
applyWhatsAppStatus(videoId, "failed", Date.now() / 1000, "131053: Media upload error");
await until(() => row().reply_status === "sent");
check("video fails later: the codes are sent again as text, once", kinds() === "text" && sends()[0].text.body.includes("4821#") && row().reply_error === "Sent without the video", sends());
applyWhatsAppStatus(row().reply_wa_id, "failed", Date.now() / 1000, "131026: Undeliverable");
check("and if the text fails too, it shows as failed", row().reply_status === "failed" && kinds() === "text");

metaAnswer = (b) => (b.type === "video" ? { status: 500, body: {} } : okAnswer(b));
notes = await tap();
check("Meta refuses the video: the codes still go out at once", kinds() === "video,text" && row().reply_status === "sent" && notes.includes("Sent the door codes |"), notes);
metaAnswer = () => ({ status: 500, body: {} });
notes = await tap();
check("Meta is down: the host is told loudly", row().reply_status === "failed" && notes.includes("DOOR CODES NOT SENT"), notes);
const attention = async () => ((await (await call("/dashboard", {}, cookie)).json()) as any).attention.filter((a: any) => a.reservationId === "t1");
check("and it's on the dashboard", (await attention())[0]?.type === "failed", await attention());
metaAnswer = okAnswer;
seen.length = 0;
const retried = (await (await call(`/messages/${row().id}/retry`, { method: "POST" }, cookie)).json()) as any;
check("Retry sends the codes, not another button", retried.status === "sent" && kinds() === "video", kinds());

const today = localDate();
db.prepare(`UPDATE reservations SET check_in = ?, check_out = ? WHERE id = 't1'`).run(today, addDays(today, 1));
await call("/checkin-video", { method: "DELETE" }, cookie);
saveMessageSettings({ wifi: { name: "TestNet", password: "secret-1" } });
await sendCheckin("t1", "1234567890", "4825");
check("new codes start over: waiting for a tap again", row().reply_status === null && row().tapped_at === null);
check("arriving today without tapping shows on the dashboard", (await attention())[0]?.type === "not_tapped", await attention());
notes = await tap();
check("no video: codes as text, then the Wi-Fi, without a template", kinds() === "text,text" && sends()[0].text.body.includes("4825#") && sends()[1].text.body.includes("TestNet\nsecret-1") && notes.endsWith("Sent the Wi-Fi details"), sends());
check("nothing left on the dashboard", (await attention()).length === 0, await attention());
await tap();
check("tapping again repeats the codes but not the Wi-Fi", kinds() === "text");

seen.length = 0;
await handleTap("something else", "tap.x");
await handleTap("checkin:99999", "tap.y");
check("an unknown button sends nothing", sends().length === 0);
db.prepare(`UPDATE reservations SET check_in = ?, check_out = ? WHERE id = 't1'`).run(addDays(today, -3), addDays(today, -1));
check("after the stay a tap sends no codes", (await tap()).includes("stay is over") && sends().length === 0);
db.prepare(`UPDATE reservations SET check_out = ?, status = 'cancelled' WHERE id = 't1'`).run(addDays(today, 1));
check("a cancelled booking gets no codes", (await tap()).includes("cancelled") && sends().length === 0);
db.prepare(`UPDATE reservations SET status = 'confirmed' WHERE id = 't1'`).run();

const old = getSetting<any>("messages", {});
setSetting("messages", { ...old, templates: { ...old.templates, checkin: { name: "checkin_door_codes", videoName: "v", enabled: true, body: "My own text {{4}} {{5}} bye" } } });
const moved = messageSettings().templates.checkin;
check("a text saved before the button becomes the reply", moved.reply === "My own text {{4}} {{5}} bye" && moved.name === "checkin_ready" && !/\{\{[45]/.test(moved.body), moved);
setSetting("messages", old);
const badSettings = (checkin: object) => { try { saveMessageSettings({ templates: { checkin } as any }); return false; } catch { return true; } };
check("settings refuse codes next to the button, or a reply without them", badSettings({ body: "Code {{4}} here" }) && badSettings({ reply: "Welcome" }) && badSettings({ reply: `{{4}} {{5}} ${"x".repeat(950)}` }) && badSettings({ button: "" }));
check("a passcode is required for both doors", await sendCheckin("t1", "", "4826").then(() => false, () => true));
for (const [k, t] of Object.entries(messageSettings().templates)) check(`${k}: fits Meta's rules`, t.body.length <= 1024 && !/\n{3,}| {5,}|\t/.test(t.body) && !/^\{\{|\}\}$/.test(t.body.trim()), t.body.length);

// ---- logging out ----
await call("/logout", { method: "POST" }, cookie);
check("after logging out the old cookie is dead", (await call("/reservations", {}, cookie)).status === 401);
const c2 = ((await login(pw, "10.0.0.11")).headers.get("set-cookie") ?? "").split(";")[0];
await auth.setPassword(`${pw}-new`);
check("a new password logs every device out", (await call("/reservations", {}, c2)).status === 401);

server.close();
fake.close();
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
