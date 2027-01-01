import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { paths } from "./config.js";

mkdirSync(paths.data, { recursive: true });

export const db = new DatabaseSync(paths.database);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  -- Every Repull API call, so the app stays inside the monthly plan.
  CREATE TABLE IF NOT EXISTS repull_api_calls (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    called_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    method      TEXT    NOT NULL,
    path        TEXT    NOT NULL,
    status      INTEGER,
    duration_ms INTEGER,
    purpose     TEXT
  );

  -- Raw Repull webhook deliveries; event_id makes retries harmless.
  CREATE TABLE IF NOT EXISTS repull_webhook_events (
    event_id    TEXT PRIMARY KEY,
    event_type  TEXT NOT NULL,
    received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    payload     TEXT NOT NULL,
    processed   INTEGER NOT NULL DEFAULT 0,
    error       TEXT
  );

  -- Every Repull event and WhatsApp delivery update, refused requests too, and what the app did with it.
  CREATE TABLE IF NOT EXISTS webhook_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    event_id    TEXT,           -- joins repull_webhook_events for the payload; empty when refused
    event_type  TEXT,
    result      TEXT NOT NULL,  -- working | done | failed | duplicate | refused
    steps       TEXT NOT NULL DEFAULT '[]'  -- JSON: [{ at, text, ok }]
  );

  CREATE TABLE IF NOT EXISTS listings (
    id                   TEXT PRIMARY KEY,
    name                 TEXT NOT NULL,
    short_name           TEXT,
    color                TEXT,
    address              TEXT,
    city                 TEXT,
    currency             TEXT,
    status               TEXT,
    checkin_instructions TEXT,
    review_url           TEXT,
    raw                  TEXT,
    updated_at           TEXT
  );

  CREATE TABLE IF NOT EXISTS reservations (
    id                TEXT PRIMARY KEY,
    listing_id        TEXT NOT NULL,
    guest_id          TEXT,
    confirmation_code TEXT,
    platform          TEXT,
    status            TEXT NOT NULL,
    check_in          TEXT NOT NULL,
    check_out         TEXT NOT NULL,
    check_in_time     TEXT,
    check_out_time    TEXT,
    nights            INTEGER NOT NULL DEFAULT 0,
    guests            INTEGER,
    guest_first_name  TEXT,
    guest_last_name   TEXT,
    guest_name        TEXT,
    guest_language    TEXT,
    guest_phone       TEXT,     -- from Repull
    phone_override    TEXT,     -- typed in by the host; wins over guest_phone
    currency          TEXT,
    gross_total       REAL,     -- what the guest paid (incl. GST)
    accommodation     REAL,
    discounts         REAL,
    cleaning_fee      REAL,
    airbnb_fee        REAL,     -- host service fee (commission)
    gst               REAL,
    net_revenue       REAL,     -- what Airbnb pays the host: repull_revenue, or gross_total - airbnb_fee - gst when that is missing
    repull_revenue    REAL,     -- financials.host.revenue as Repull reports it
    booked_at         TEXT,
    cancelled_at      TEXT,
    conversation_id   TEXT,
    phone_lookup_done INTEGER NOT NULL DEFAULT 0,
    raw               TEXT,
    updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS reservations_dates ON reservations (check_in, check_out);

  -- Nights a listing is closed without a booking (from the weekly availability check).
  CREATE TABLE IF NOT EXISTS blocked_nights (
    listing_id TEXT NOT NULL,
    date       TEXT NOT NULL,
    PRIMARY KEY (listing_id, date)
  );

  -- Airbnb calendar as Repull last reported it (or as we last changed it).
  CREATE TABLE IF NOT EXISTS calendar_days (
    listing_id TEXT NOT NULL,
    date       TEXT NOT NULL,
    available  INTEGER NOT NULL,
    price      REAL,
    min_nights INTEGER,
    PRIMARY KEY (listing_id, date)
  );

  -- Nights this app closed because another listing was booked; reopened if that booking is cancelled.
  CREATE TABLE IF NOT EXISTS auto_blocks (
    listing_id TEXT NOT NULL,
    date       TEXT NOT NULL,
    PRIMARY KEY (listing_id, date)
  );

  -- Every price, calendar or discount change made from this app.
  CREATE TABLE IF NOT EXISTS airbnb_changes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    made_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    listing_ids TEXT NOT NULL,  -- JSON array
    dates       TEXT NOT NULL,  -- JSON array; empty for discounts
    change      TEXT NOT NULL,  -- JSON
    status      TEXT NOT NULL,  -- dry_run | sent | partial | failed
    error       TEXT
  );

  -- WhatsApp messages: one row per booking and kind.
  CREATE TABLE IF NOT EXISTS messages (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    kind           TEXT NOT NULL CHECK (kind IN ('confirmation', 'checkin', 'wifi', 'checkout', 'review')),
    status         TEXT NOT NULL,  -- scheduled | sending | sent | delivered | read | failed | cancelled
    due_at         TEXT,
    to_phone       TEXT,
    passcode       TEXT,
    body           TEXT,
    wa_message_id  TEXT,
    error          TEXT,
    attempts       INTEGER NOT NULL DEFAULT 0,
    sent_at        TEXT,
    delivered_at   TEXT,
    read_at        TEXT,
    with_video     INTEGER NOT NULL DEFAULT 0,
    gate_code      TEXT,  -- main gate passcode; passcode is the property door
    -- Check-in only: the door codes go out as a reply, once the guest taps the button.
    tap_id         TEXT,  -- WhatsApp id of the last tap handled, so a repeat does nothing
    tapped_at      TEXT,
    reply_status   TEXT,  -- sending | sent | delivered | read | failed
    reply_wa_id    TEXT,
    reply_at       TEXT,
    reply_error    TEXT,
    created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (reservation_id, kind)
  );

  -- "New booking" alerts to the hosts' own phones: one row per booking and phone.
  CREATE TABLE IF NOT EXISTS host_alerts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    phone          TEXT NOT NULL,
    status         TEXT NOT NULL,  -- scheduled | sending | sent | delivered | read | failed | cancelled
    due_at         TEXT,
    body           TEXT,
    wa_message_id  TEXT,
    error          TEXT,
    attempts       INTEGER NOT NULL DEFAULT 0,
    sent_at        TEXT,
    UNIQUE (reservation_id, phone)
  );

  -- Devices that are logged in. They stay logged in until they log out or the password changes.
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    device     TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_seen  TEXT
  );

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

// ---------- small migrations for databases created by earlier versions ----------
function addColumnIfMissing(table: string, column: string, ddl: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}
addColumnIfMissing("repull_webhook_events", "error", "error TEXT");
addColumnIfMissing("messages", "with_video", "with_video INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing("messages", "gate_code", "gate_code TEXT");
for (const c of ["tap_id", "tapped_at", "reply_status", "reply_wa_id", "reply_at", "reply_error"]) addColumnIfMissing("messages", c, `${c} TEXT`);

// Earlier versions worked the payout out themselves and were off for most bookings.
db.exec(`UPDATE reservations SET net_revenue = repull_revenue WHERE repull_revenue IS NOT NULL AND net_revenue IS NOT repull_revenue`);

// SQLite can't change a CHECK, so older databases get the table rebuilt to allow 'wifi' and 'review'.
const messagesSql = (db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'`).get() as { sql: string }).sql;
if (!messagesSql.includes("'review'")) {
  const cols = (db.prepare(`PRAGMA table_info(messages)`).all() as Array<{ name: string }>).map((c) => c.name).join(", ");
  const next = messagesSql.replace(/CREATE TABLE "?messages"?/, "CREATE TABLE messages_new").replace(/CHECK \(kind IN \([^)]*\)\)/, "CHECK (kind IN ('confirmation', 'checkin', 'wifi', 'checkout', 'review'))");
  // Keep counting from the old highest id: a check-in button already sent names its message by id.
  const seq = (db.prepare(`SELECT seq FROM sqlite_sequence WHERE name = 'messages'`).get() as { seq: number } | undefined)?.seq ?? 0;
  tx(() => db.exec(`${next}; INSERT INTO messages_new (${cols}) SELECT ${cols} FROM messages; DROP TABLE messages; ALTER TABLE messages_new RENAME TO messages;
    DELETE FROM sqlite_sequence WHERE name = 'messages'; INSERT INTO sqlite_sequence (name, seq) VALUES ('messages', ${Number(seq)});`));
}
db.exec(`
  CREATE INDEX IF NOT EXISTS messages_due ON messages (status, due_at);
  CREATE INDEX IF NOT EXISTS messages_wa ON messages (wa_message_id);
  CREATE INDEX IF NOT EXISTS messages_reply ON messages (reply_wa_id);
`);

// ---------- settings (JSON values) ----------
export function getSetting<T>(key: string, fallback: T): T {
  const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as { value: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, JSON.stringify(value));
}

/** Bookings made before this moment never get an automatic confirmation (no spamming old guests). */
if (!getSetting<string | null>("automation_since", null)) {
  setSetting("automation_since", new Date().toISOString());
}

// ---------- Repull call log ----------
const insertCall = db.prepare(
  `INSERT INTO repull_api_calls (method, path, status, duration_ms, purpose)
   VALUES (?, ?, ?, ?, ?)`,
);

export function recordRepullCall(
  method: string,
  path: string,
  status: number | null,
  durationMs: number,
  purpose: string | null,
): void {
  insertCall.run(method, path, status, durationMs, purpose);
}

/** Calls made since the start of the current calendar month (UTC). */
export function repullCallsThisMonth(): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM repull_api_calls
       WHERE called_at >= strftime('%Y-%m-01T00:00:00Z', 'now')`,
    )
    .get() as { n: number };
  return row.n;
}

// ---------- webhook log ----------
const insertEvent = db.prepare(
  `INSERT OR IGNORE INTO repull_webhook_events (event_id, event_type, payload)
   VALUES (?, ?, ?)`,
);

/** Returns false when this event was already stored (a Repull retry). */
export function storeWebhookEvent(eventId: string, eventType: string, payload: string): boolean {
  const result = insertEvent.run(eventId, eventType, payload);
  return Number(result.changes) > 0;
}

export function markWebhookEvent(eventId: string, error: string | null): void {
  db.prepare(`UPDATE repull_webhook_events SET processed = ?, error = ? WHERE event_id = ?`).run(
    error ? 0 : 1,
    error,
    eventId,
  );
}

/** Run fn inside a transaction. */
export function tx<T>(fn: () => T): T {
  db.exec("BEGIN");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
