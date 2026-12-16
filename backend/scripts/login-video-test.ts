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
const { db, setSetting } = await import("../src/db.js");
const { applyWhatsAppStatus, sendCheckin } = await import("../src/messages/send.js");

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

// ---- door code + video ----
const listing = (db.prepare(`SELECT id FROM listings LIMIT 1`).get() as any).id;
db.prepare(`INSERT INTO reservations (id, listing_id, status, check_in, check_out, guest_name, guest_phone) VALUES ('t1', ?, 'confirmed', '2030-01-01', '2030-01-02', 'Test Guest', '15555550142')`).run(listing);
const sends = () => seen.filter((s) => s.url.includes("/messages")).map((s) => JSON.parse(s.body.toString()).template);
const row = () => db.prepare(`SELECT * FROM messages WHERE reservation_id = 't1' AND kind = 'checkin'`).get() as any;
seen.length = 0;
let m = await sendCheckin("t1", "1234567890#", "4821");
let t = sends()[0];
check("door code goes with the video in one message", m.status === "sent" && m.with_video === 1 && sends().length === 1 && t.name === "checkin_door_codes_video" && /X-Amz-Signature/.test(t.components[0].parameters[0].video.link) && t.components[1].parameters.map((x: any) => x.text).join() === "Test,1 Jan 2030,2 Jan 2030,1234567890,4821", t);
seen.length = 0;
applyWhatsAppStatus(m.wa_message_id, "failed", Date.now() / 1000, "131053: Media upload error");
applyWhatsAppStatus(m.wa_message_id, "failed", Date.now() / 1000, "131053: Media upload error");
for (let i = 0; i < 50 && row().status !== "sent"; i++) await new Promise((r) => setTimeout(r, 20));
await new Promise((r) => setTimeout(r, 100));
check("video fails later: code is sent again as text, once", sends().length === 1 && sends()[0].name === "checkin_door_codes" && sends()[0].components.length === 1 && row().error === "Sent without the video", sends());
applyWhatsAppStatus(row().wa_message_id, "failed", Date.now() / 1000, "131026: Undeliverable");
check("and if the text fails too, it shows as failed", row().status === "failed" && sends().length === 1);
const okAnswer = metaAnswer;
metaAnswer = (b) => (b.template.name.endsWith("_video") ? { status: 404, body: { error: { code: 132001, message: "Template does not exist" } } } : okAnswer(b));
seen.length = 0;
m = await sendCheckin("t1", "1234567890#", "4822");
check("video template not approved: code still goes out as text", m.status === "sent" && m.with_video === 0 && sends().map((x) => x.name).join() === "checkin_door_codes_video,checkin_door_codes", m);
metaAnswer = (b) => (b.template.name.endsWith("_video") ? { status: 500, body: {} } : okAnswer(b));
seen.length = 0;
m = await sendCheckin("t1", "1234567890#", "4823");
check("unclear answer from Meta: no second message", m.status === "failed" && sends().length === 1, m);
metaAnswer = okAnswer;
await call("/checkin-video", { method: "DELETE" }, cookie);
seen.length = 0;
m = await sendCheckin("t1", "1234567890#", "4824");
check("no video: plain door-code message, no note", sends()[0].name === "checkin_door_codes" && m.error === null);

// ---- Wi-Fi ----
saveMessageSettings({ wifi: { name: "TestNet", password: "secret-1" } });
seen.length = 0;
await sendCheckin("t1", "1234567890", "4825#");
check("Wi-Fi follows the passcodes", sends().map((x) => x.name).join() === "checkin_door_codes,wifi_info" && sends()[1].components[0].parameters.map((x: any) => x.text).join() === "Test,TestNet,secret-1", sends());
check("a typed # is not doubled", (row().body as string).includes("Door code: 4825#\n") && (row().body as string).includes("Door code: 1234567890#\n"), row().body);
seen.length = 0;
await sendCheckin("t1", "1234567890", "4826");
check("re-sending passcodes doesn't repeat the Wi-Fi", sends().map((x) => x.name).join() === "checkin_door_codes");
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
