import { existsSync } from "node:fs";
import path from "node:path";
import express from "express";
import { api } from "./api.js";
import { authRoutes, passwordSet, requireLogin } from "./auth.js";
import { config, paths } from "./config.js";
import { closeInterruptedReplies } from "./messages/send.js";
import { receiveRepullWebhook } from "./repull/receive.js";
import { startScheduler } from "./scheduler.js";
import { closeInterrupted } from "./webhook-log.js";
import { receiveWhatsAppWebhook } from "./whatsapp/receive.js";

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

app.post("/webhooks/whatsapp", express.raw({ type: "*/*", limit: "2mb" }), receiveWhatsAppWebhook);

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
  closeInterruptedReplies();
  startScheduler();
});
