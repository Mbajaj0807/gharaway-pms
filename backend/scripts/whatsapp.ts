/**
 * WhatsApp setup helper. Uses the WHATSAPP_ values in .env and talks to Meta for real, even in dry run.
 *   npm run whatsapp -- check                 is the token, number and account right? (changes nothing)
 *   npm run whatsapp -- hello 9198xxxxxxxx    send Meta's own test message
 *   npm run whatsapp -- register              switch on a real number (asks for a 6-digit PIN)
 *   npm run whatsapp -- templates             send our text templates to Meta for approval
 */
import { config } from "../src/config.js";
import { HOST_TEMPLATE, hostParams } from "../src/messages/hosts.js";
import { KINDS, messageSettings, templateParams } from "../src/messages/templates.js";
import { normalisePhone } from "../src/whatsapp/client.js";
import { askHidden } from "./prompt.js";

const { accessToken, phoneNumberId, businessAccountId, baseUrl, graphVersion } = config.whatsapp;

async function meta(method: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch(`${baseUrl}/${graphVersion}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    const e = data.error ?? {};
    throw new Error(`Meta said no (${e.code ?? res.status}): ${e.error_user_msg ?? e.error_data?.details ?? e.message ?? "no reason given"}`);
  }
  return data;
}

// Examples for Meta's reviewers: never a real guest.
const SAMPLE = { guest_first_name: "Asha", check_in: "2027-01-15", check_out: "2027-01-17", check_in_time: "12:00", check_out_time: "10:00", guest_name: "Asha Example", nights: 2, guests: 3, net_revenue: 5400, currency: "INR", confirmation_code: "HMEXAMPLE1" };

async function listTemplates(): Promise<Array<{ name: string; language: string; status: string; category: string }>> {
  return (await meta("GET", `${businessAccountId}/message_templates?fields=name,language,status,category&limit=200`)).data ?? [];
}

async function check() {
  const n = await meta("GET", `${phoneNumberId}?fields=display_phone_number,verified_name,code_verification_status,status,platform_type`);
  console.log(`Number:    ${n.display_phone_number} (${n.verified_name ?? "no name yet"}), status ${n.status ?? "unknown"}`);
  const numbers = (await meta("GET", `${businessAccountId}/phone_numbers?fields=id`)).data ?? [];
  if (!numbers.some((x: any) => x.id === phoneNumberId)) throw new Error("WHATSAPP_PHONE_NUMBER_ID doesn't belong to WHATSAPP_BUSINESS_ACCOUNT_ID");
  const there = await listTemplates();
  const s = messageSettings();
  for (const name of [...KINDS.filter((k) => k !== "wifi").map((k) => s.templates[k].name), HOST_TEMPLATE.name]) {
    const t = there.find((x) => x.name === name && x.language === s.language);
    console.log(`Template:  ${name}: ${t ? `${t.status} (${t.category})` : "not created yet"}`);
  }
  console.log("Token and IDs work.");
}

async function hello(phone?: string) {
  const to = normalisePhone(phone);
  if (!to) throw new Error("Add your phone number with country code: npm run whatsapp -- hello 9198xxxxxxxx");
  // Test numbers come with hello_world; a connected WhatsApp Business app number with the other one.
  const there = await listTemplates();
  const t = ["hello_world", "3p_direct_integration_test_template"].map((n) => there.find((x) => x.name === n && x.status === "APPROVED")).find(Boolean);
  if (!t) throw new Error("This account has no approved Meta test template");
  await meta("POST", `${phoneNumberId}/messages`, { messaging_product: "whatsapp", to, type: "template", template: { name: t.name, language: { code: t.language } } });
  console.log("Meta accepted the message. It should arrive in a few seconds.");
}

async function register() {
  // Registering again could disconnect a number that also runs in the WhatsApp Business app.
  if ((await meta("GET", `${phoneNumberId}?fields=status`)).status === "CONNECTED") throw new Error("This number is already connected. Nothing to do.");
  const pin = await askHidden("Choose a 6-digit PIN for this number, and keep it somewhere safe (hidden while you type): ");
  if (!/^\d{6}$/.test(pin)) throw new Error("The PIN must be exactly 6 digits");
  if (pin !== (await askHidden("Type it again: "))) throw new Error("The two PINs don't match");
  await meta("POST", `${phoneNumberId}/register`, { messaging_product: "whatsapp", pin });
  console.log("The number is registered and can send messages.");
}

async function templates() {
  const s = messageSettings();
  const there = await listTemplates();
  let failed = false;
  const all: Array<{ name: string; body: string; button?: string; example: string[] }> = KINDS.filter((k) => k !== "wifi") // sent as a reply, which needs no template
    .map((k) => ({ ...s.templates[k], example: templateParams(k, SAMPLE, s.templates[k].body) }));
  all.push({ ...HOST_TEMPLATE, example: hostParams(SAMPLE, "Test Listing One") });
  for (const t of all) {
    const old = there.find((x) => x.name === t.name && x.language === s.language);
    if (old) {
      console.log(`${t.name}: already there, ${old.status}`);
      continue;
    }
    try {
      const r = await meta("POST", `${businessAccountId}/message_templates`, {
        name: t.name,
        language: s.language,
        category: "UTILITY",
        components: [
          { type: "BODY", text: t.body, example: { body_text: [t.example] } },
          ...(t.button ? [{ type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: t.button }] }] : []),
        ],
      });
      console.log(`${t.name}: sent, ${r.status} (${r.category ?? "UTILITY"})`);
    } catch (err) {
      failed = true;
      console.error(`${t.name}: ${(err as Error).message}`);
    }
  }
  if (failed) process.exitCode = 1;
}

const [command, arg] = process.argv.slice(2);
const commands: Record<string, () => Promise<void>> = { check, hello: () => hello(arg), register, templates };
try {
  if (!commands[command]) throw new Error("Use: check, hello <phone>, register or templates");
  const missing = Object.entries({ WHATSAPP_ACCESS_TOKEN: accessToken, WHATSAPP_PHONE_NUMBER_ID: phoneNumberId, WHATSAPP_BUSINESS_ACCOUNT_ID: businessAccountId }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`Fill these in backend/.env first: ${missing.join(", ")}`);
  await commands[command]();
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
