import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { Router, json, type NextFunction, type Request, type Response } from "express";
import { db, getSetting, setSetting, tx } from "./db.js";

const COOKIE = "gharaway_session";
/** The longest browsers allow. It restarts each time the app is opened, so a device in use never logs out. */
const COOKIE_MS = 400 * 86_400_000;
export const MIN_PASSWORD = 10;

const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60_000;
const failures = new Map<string, { n: number; since: number }>();

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))));
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

interface StoredPassword { salt: string; hash: string }
export const passwordSet = () => getSetting<StoredPassword | null>("password", null) !== null;

/** Set or change the password. Logs every device out. */
export async function setPassword(password: string): Promise<void> {
  if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters`);
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  tx(() => {
    setSetting("password", { salt: salt.toString("hex"), hash: hash.toString("hex") });
    db.exec(`DELETE FROM sessions`);
  });
}

async function passwordMatches(password: string): Promise<boolean> {
  const saved = getSetting<StoredPassword | null>("password", null);
  if (!saved) return false;
  return timingSafeEqual(await derive(password, Buffer.from(saved.salt, "hex")), Buffer.from(saved.hash, "hex"));
}

function tokenOf(req: Request): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === COOKIE && value) return value;
  }
  return null;
}

/** Only the hash is stored, so a copy of the database can't be used to log in. */
function loggedIn(req: Request): string | null {
  const token = tokenOf(req);
  return token && db.prepare(`SELECT 1 FROM sessions WHERE token_hash = ?`).get(sha256(token)) ? token : null;
}

const cookieOptions = (req: Request) => ({ httpOnly: true, sameSite: "lax" as const, secure: req.secure, path: "/" });
const setCookie = (req: Request, res: Response, token: string) => res.cookie(COOKIE, token, { ...cookieOptions(req), maxAge: COOKIE_MS });

/** /api/me, /api/login and /api/logout: the only API routes open without a login. */
export const authRoutes = Router();

authRoutes.get("/me", (req, res) => {
  const token = loggedIn(req);
  if (token) {
    setCookie(req, res, token);
    db.prepare(`UPDATE sessions SET last_seen = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE token_hash = ?`).run(sha256(token));
  }
  res.set("Cache-Control", "no-store").json({ loggedIn: Boolean(token), passwordSet: passwordSet() });
});

authRoutes.post("/login", json({ limit: "4kb" }), (req, res, next) => {
  void (async () => {
    const ip = req.ip ?? "?";
    const now = Date.now();
    for (const [k, v] of failures) if (now - v.since > WINDOW_MS) failures.delete(k);
    const f = failures.get(ip) ?? { n: 0, since: now };
    if (f.n >= MAX_FAILURES) return void res.status(429).json({ error: "Too many wrong passwords. Try again in 15 minutes." });
    // Counted before the check, so many guesses at once can't slip past the limit.
    f.n++;
    failures.set(ip, f);
    const password = req.body?.password;
    if (typeof password !== "string" || !(await passwordMatches(password))) return void res.status(401).json({ error: "Wrong password" });
    failures.delete(ip);
    const token = randomBytes(32).toString("base64url");
    db.prepare(`INSERT INTO sessions (token_hash, device) VALUES (?, ?)`).run(sha256(token), String(req.headers["user-agent"] ?? "").slice(0, 200));
    setCookie(req, res, token);
    res.json({ loggedIn: true });
  })().catch(next);
});

authRoutes.post("/logout", (req, res) => {
  const token = tokenOf(req);
  if (token) db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(sha256(token));
  res.clearCookie(COOKIE, cookieOptions(req));
  res.json({ loggedIn: false });
});

export function requireLogin(req: Request, res: Response, next: NextFunction): void {
  if (loggedIn(req)) next();
  else res.status(401).json({ error: "Please log in" });
}
