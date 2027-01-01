import { getSetting, setSetting } from "../db.js";
import { normalisePhone } from "../whatsapp/client.js";

export const KINDS = ["confirmation", "checkin", "wifi", "checkout", "review"] as const;
export type MessageKind = (typeof KINDS)[number];

export interface TemplateConfig {
  /** Template name exactly as approved in Meta WhatsApp Manager. */
  name: string;
  enabled: boolean;
  /** Preview text with {{1}}..{{n}}; must match the approved template body. */
  body: string;
  /** Check-in only: the button's text, exactly as approved. */
  button?: string;
  /** Check-in only: sent when the guest taps the button, with the video when there is one. Needs no approval. */
  reply?: string;
}

export interface MessageSettings {
  language: string;
  /** Off: guests get nothing from this app, and the WhatsApp number is only for alerts to the hosts. */
  guestMessages: boolean;
  /** Phones that get an alert for each new booking. Empty = no alerts. */
  hosts: { phones: string[] };
  /** Local time on check-out day when the checkout reminder goes out. */
  checkoutSendTime: string;
  /** Local time on the day after check-out when the review request goes out. */
  reviewSendTime: string;
  /** A booking needs attention when check-in is this many days away and no code was sent. */
  checkinReminderDays: number;
  /** Sent in its own message right after the passcodes. Empty = not sent. */
  wifi: { name: string; password: string };
  templates: Record<MessageKind, TemplateConfig>;
}

/** A WhatsApp video caption holds 1,024 characters; this leaves room for the names, dates and codes. */
const MAX_REPLY = 950;

// Meta rejects door codes in a template (INCORRECT_CATEGORY), so the template only has a button. Once the guest
// taps it they have written to us, and for 24 hours we can answer with any text: the codes, then the Wi-Fi.
export const DEFAULT_SETTINGS: MessageSettings = {
  language: "en",
  guestMessages: false,
  hosts: { phones: [] },
  checkoutSendTime: "09:00",
  reviewSendTime: "11:00",
  checkinReminderDays: 2,
  wifi: { name: "", password: "" },
  templates: {
    confirmation: {
      name: "booking_confirmation",
      enabled: true,
      body: `🏡 Welcome to GharAway, {{1}}

We’re excited to host you.

📍 Property: C1402, Cosmos Golden Heights

📍 Location:
https://maps.app.goo.gl/4qEwYX3jaV3ADUsj8?g_st=ic

Your Check-in is on {{2}} after {{3}}

A unique smart lock passcode and check-in instructions will be provided prior to your arrival.

If you need any assistance during check-in or throughout your stay, feel free to call or message us.

Your Hosts:
📞 Sonia: +91 85270 90015
📞 Manan: +91 85271 49006

Have a wonderful stay! 😊`,
    },
    checkin: {
      name: "checkin_ready",
      enabled: true,
      body: `Hi {{1}}! 😊

Your check-in instructions for your stay at GharAway from {{2}} to {{3}} are ready.

Tap “Get instructions” below and we’ll send them to you right here. Please do this before you arrive.

If you need any help, just reply to this message.`,
      button: "Get instructions",
      reply: `Hi {{1}}! 😊 Welcome to GharAway!

Here are the check-in instructions for your stay from {{2}} to {{3}}:

1. White Entrance Door (Main Gate)

At the entrance, you’ll find a white door.

Door code: {{4}}#

Enter the door code and wait for approximately 10 seconds. The lock will say “Unlocked,” and you’re ready to enter.

2. Brown Door (Your Property)

Once you enter through the white door, move to the brown door on your left.

Door code: {{5}}#

You can now enter and settle in comfortably!

If you need any assistance during check-in, please feel free to message us.

We hope you have a comfortable and pleasant stay at GharAway! ✨`,
    },
    wifi: {
      name: "wifi_info",
      enabled: true,
      body: `Hi {{1}}, here is how to connect to the Wi-Fi during your stay at GharAway:

{{2}}
{{3}}

Let us know if you have any issues connecting.`,
    },
    checkout: {
      name: "checkout_reminder",
      enabled: true,
      body: `Hi {{1}}! 😊
We hope you had a wonderful stay with us!
Just a friendly reminder that your checkout is scheduled for {{2}} at {{3}}.
Before leaving, please make sure to:

* Take all your personal belongings.
* Switch off the lights, AC, and other electrical appliances.
* Ensure the doors are properly locked.

Once you've checked out, please drop us a quick message confirming that you've left the property.
Thank you for staying with us! We'd love to host you again. ❤️
Have a safe journey!`,
    },
    review: {
      name: "review_request",
      enabled: true,
      body: `Hi {{1}}! 😊

Thank you for staying at GharAway. Your stay ended on {{2}}, and we hope you got home safely.

Could you take a minute to review your stay on Airbnb? Open the Airbnb app, go to Trips, choose your GharAway stay and tap “Write a review”.

If anything wasn't right during your stay, just reply to this message. We'd like to hear about it.

Your hosts,
Sonia and Manan`,
    },
  },
};

/** What each {{n}} means, shown in Settings. */
export const TEMPLATE_VARIABLES: Record<MessageKind, string[]> = {
  confirmation: ["Guest first name", "Check-in date", "Check-in time"],
  checkin: ["Guest first name", "Check-in date", "Check-out date", "Main gate door code", "Property door code"],
  wifi: ["Guest first name", "Wi-Fi name", "Wi-Fi password"],
  checkout: ["Guest first name", "Check-out date", "Check-out time"],
  review: ["Guest first name", "Check-out date"],
};

const mergeTemplates = (base: MessageSettings["templates"], over?: Partial<MessageSettings["templates"]>) =>
  Object.fromEntries(KINDS.map((k) => [k, { ...base[k], ...over?.[k] }])) as MessageSettings["templates"];

export function messageSettings(): MessageSettings {
  const saved = getSetting<Partial<MessageSettings>>("messages", {});
  // Saved before the button existed: the old message text is now the reply.
  const old = saved.templates?.checkin as (TemplateConfig & { videoName?: string }) | undefined;
  if (old && !old.reply) saved.templates!.checkin = { ...DEFAULT_SETTINGS.templates.checkin, enabled: old.enabled, reply: old.body };
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    templates: mergeTemplates(DEFAULT_SETTINGS.templates, saved.templates),
  };
}

export function saveMessageSettings(patch: Partial<MessageSettings>): MessageSettings {
  const current = messageSettings();
  const next: MessageSettings = {
    ...current,
    ...patch,
    wifi: { name: String(patch.wifi?.name ?? current.wifi.name).trim(), password: String(patch.wifi?.password ?? current.wifi.password).trim() },
    templates: mergeTemplates(current.templates, patch.templates),
  };
  next.guestMessages = next.guestMessages === true;
  next.hosts = {
    phones: [...new Set((patch.hosts?.phones ?? current.hosts.phones).map((p) => String(p).trim()).filter(Boolean).map((p) => {
      const phone = normalisePhone(p);
      if (!phone) throw new Error(`${p} doesn't look like a phone number (include the country code)`);
      return phone;
    }))],
  };
  for (const k of ["checkoutSendTime", "reviewSendTime"] as const)
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(next[k])) throw new Error(`${k} must be HH:MM`);
  for (const t of Object.values(next.templates))
    if (/^\s*\{\{\d+\}\}|\{\{\d+\}\}\s*$/.test(t.body)) throw new Error(`${t.name}: WhatsApp doesn't allow a message to start or end with a {{number}}`);
  const { button = "", reply = "" } = next.templates.checkin;
  if (!button.trim() || button.length > 25) throw new Error("The button needs 1 to 25 characters");
  if (/\{\{[45]\}\}/.test(next.templates.checkin.body)) throw new Error("Door codes belong in the reply, not in the message with the button");
  if (!reply.includes("{{4}}") || !reply.includes("{{5}}")) throw new Error("The check-in reply must include both door codes, {{4}} and {{5}}");
  if (reply.length > MAX_REPLY) throw new Error(`The check-in reply can have up to ${MAX_REPLY} characters, so it fits with the video`);
  setSetting("messages", next);
  // Switching something on is for bookings from now on, not for everything that came in while it was off.
  const now = new Date().toISOString();
  if (next.guestMessages && !current.guestMessages) setSetting("automation_since", now);
  if (next.hosts.phones.length && !current.hosts.phones.length) setSetting("host_alerts_since", now);
  return next;
}

export function renderBody(body: string, params: string[]): string {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? `{{${n}}}`);
}

export const fmtDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const fmtTime = (t: string | null | undefined, fallback: string) => {
  if (!t) return fallback;
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Only the values the approved text uses: Meta refuses a template message with more. Never the door codes. */
export function templateParams(kind: MessageKind, r: Row, body: string): string[] {
  const used = Math.max(0, ...[...body.matchAll(/\{\{(\d+)\}\}/g)].map((x) => Number(x[1])));
  return buildParams(kind, r).slice(0, used);
}

/** `#` is part of the approved text, so passcodes are stored without it. */
export function buildParams(kind: MessageKind, r: Row, codes: { gate?: string | null; door?: string | null } = {}, wifi = messageSettings().wifi): string[] {
  const first = r.guest_first_name || (r.guest_name ?? "").split(" ")[0] || "Guest";
  switch (kind) {
    case "confirmation":
      return [first, fmtDate(r.check_in), fmtTime(r.check_in_time, "2:00 PM")];
    case "checkin":
      return [first, fmtDate(r.check_in), fmtDate(r.check_out), codes.gate ?? "", codes.door ?? ""];
    case "wifi":
      return [first, wifi.name, wifi.password];
    case "checkout":
      return [first, fmtDate(r.check_out), fmtTime(r.check_out_time, "10:00 AM")];
    case "review":
      return [first, fmtDate(r.check_out)];
  }
}
