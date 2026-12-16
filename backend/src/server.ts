import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import express from "express";
import { api } from "./api.js";
import { authRoutes, passwordSet, requireLogin } from "./auth.js";
import { config, paths } from "./config.js";
import { applyWhatsAppStatus } from "./messages/send.js";
import { receiveRepullWebhook } from "./repull/receive.js";
import { startScheduler } from "./scheduler.js";
import { closeInterrupted } from "./webhook-log.js";

const app = express();
app.disable("x-powered-by");
// The web server in front (Caddy) runs on this machine; trust it for the visitor's address and https.
app.set("trust proxy", "loopback");
app.use((_req, res, next) => {
  res.set({ "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" });
  next();
});

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/webhooks/repull", express.raw({ type: "*/*", limit: "2mb" }), receiveRepullWebhook);

/** Meta checks the WhatsApp webhook URL with a GET once, when you set it up. */
app.get("/webhooks/whatsapp", (req, res) => {
  const ok =
    req.query["hub.mode"] === "subscribe" &&
    config.whatsapp.webhookVerifyToken &&
    req.query["hub.verify_token"] === config.whatsapp.webhookVerifyToken;
  if (ok) res.status(200).send(String(req.query["hub.challenge"] ?? ""));
  else res.sendStatus(403);
});

/** WhatsApp delivery statuses: sent, delivered, read, failed. */
app.post("/webhooks/whatsapp", express.raw({ type: "*/*", limit: "2mb" }), (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!config.whatsapp.appSecret) {
    console.warn("[whatsapp webhook] refused: WHATSAPP_APP_SECRET is empty");
    res.sendStatus(503);
    return;
  }
  const given = String(req.header("x-hub-signature-256") ?? "").replace(/^sha256=/, "");
  const expected = createHmac("sha256", config.whatsapp.appSecret).update(raw).digest();
  const buf = Buffer.from(given, "hex");
  if (buf.length !== expected.length || !timingSafeEqual(buf, expected)) {
    res.sendStatus(401);
    return;
  }
  res.sendStatus(200);
  try {
    const body = JSON.parse(raw.toString("utf8"));
    for (const entry of body.entry ?? [])
      for (const change of entry.changes ?? [])
        for (const s of change.value?.statuses ?? [])
          applyWhatsAppStatus(s.id, s.status, s.timestamp, s.errors?.[0] ? `${s.errors[0].code}: ${s.errors[0].title ?? s.errors[0].message}` : undefined);
  } catch (err) {
    console.error(`[whatsapp webhook] ${(err as Error).message}`);
  }
});

app.use("/api", authRoutes, requireLogin, api);

// Serve the built frontend (npm run build in ../frontend), if present.
const dist = path.resolve(paths.root, "..", "frontend", "dist");
if (existsSync(dist)) {
  app.use(express.static(dist, { extensions: ["html"] })); // /privacy -> privacy.html
  app.get(/^\/(?!api|webhooks).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: err.message });
});

// Only this machine can connect directly; visitors come through the web server, over https.
app.listen(config.port, "127.0.0.1", () => {
  console.log(`Backend listening on http://localhost:${config.port}`);
  if (!passwordSet()) console.warn("No password yet. Run: npm run set-password");
  closeInterrupted();
  startScheduler();
});
