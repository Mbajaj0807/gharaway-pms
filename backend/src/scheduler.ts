import { syncBlocks, tonightPrice } from "./automation.js";
import { getSetting } from "./db.js";
import { sendDueHostAlerts } from "./messages/hosts.js";
import { sendDueMessages } from "./messages/send.js";
import { dailyCheck, syncAvailability } from "./repull/sync.js";
import { localDate, localTime } from "./time.js";

const DAILY_AT = "03:00";
const WEEK_MS = 7 * 86_400_000;
let busy = false;

/** Runs every minute: due host alerts and WhatsApp messages, tonight's price, closing nights booked on another listing, the 03:00 daily check, the weekly availability check. */
async function tick(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    await sendDueHostAlerts();
    await sendDueMessages();

    const now = new Date();
    await tonightPrice(now);
    if (localTime(now) >= DAILY_AT) {
      const lastSync = getSetting<string | null>("last_reservation_sync", null);
      if (lastSync && localDate(new Date(lastSync)) < localDate(now)) {
        const n = await dailyCheck();
        console.log(`[scheduler] daily check: ${n} reservations updated`);
      }
      const lastAvail = getSetting<string | null>("last_availability_sync", null);
      if (lastAvail && now.getTime() - Date.parse(lastAvail) > WEEK_MS) {
        const n = await syncAvailability();
        console.log(`[scheduler] availability: ${n} blocked nights`);
      }
    }
    await syncBlocks();
  } catch (err) {
    console.error(`[scheduler] ${(err as Error).message}`);
  } finally {
    busy = false;
  }
}

export function startScheduler(): void {
  setTimeout(tick, 5_000);
  setInterval(tick, 60_000);
}
