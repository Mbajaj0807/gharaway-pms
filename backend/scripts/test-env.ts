/** Import first in tests: a new database with made-up listings. Never sends anything. */
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

Object.assign(process.env, {
  PMS_DATABASE: path.join(mkdtempSync(path.join(os.tmpdir(), "pms-test-")), "test.sqlite"),
  PROPERTY_TIMEZONE: "Asia/Kolkata",
  PROPERTY_UNITS: "1",
  REPULL_API_KEY: "fake-key",
  REPULL_BASE_URL: "http://127.0.0.1:9",
  REPULL_WRITES_DRY_RUN: "true",
  WHATSAPP_DRY_RUN: "true",
});

/** Call once the test has finished changing process.env: it loads the app's settings. */
export async function addTestListings(): Promise<void> {
  const { db, setSetting } = await import("../src/db.js");
  setSetting("messages", { guestMessages: true });
  const add = db.prepare(`INSERT INTO listings (id, name, short_name, color) VALUES (?, ?, ?, ?)`);
  add.run("1", "Test Listing One", "One", "#FC642D");
  add.run("2", "Test Listing Two", "Two", "#FF385C");
}
