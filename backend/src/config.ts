import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** backend/ folder, whatever the current working directory is. */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const envPath = path.join(root, ".env");
if (existsSync(envPath)) process.loadEnvFile(envPath);

function env(name: string, fallback = ""): string {
  return (process.env[name] ?? fallback).trim();
}

function envInt(name: string, fallback: number): number {
  const raw = env(name);
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export const paths = {
  root,
  data: path.join(root, "data"),
  /** PMS_DATABASE points tests at a throwaway database. */
  database: env("PMS_DATABASE") || path.join(root, "data", "pms.sqlite"),
  samples: path.join(root, "repull-samples"),
};

export const config = {
  port: envInt("PORT", 4000),
  timezone: env("PROPERTY_TIMEZONE", "Asia/Kolkata"),
  /** How many bookings the place can take on one night. All listings share one place, so 1. */
  propertyUnits: Math.max(1, envInt("PROPERTY_UNITS", 1)),
  repull: {
    apiKey: env("REPULL_API_KEY"),
    baseUrl: env("REPULL_BASE_URL", "https://api.repull.dev").replace(/\/+$/, ""),
    webhookSecret: env("REPULL_WEBHOOK_SECRET"),
    monthlyCallLimit: envInt("REPULL_MONTHLY_CALL_LIMIT", 1000),
    /** Price, calendar and discount changes are only logged unless this is explicitly false. */
    writesDryRun: !["0", "false", "no"].includes(env("REPULL_WRITES_DRY_RUN", "true").toLowerCase()),
  },
  /** Private bucket for the check-in video. */
  s3: {
    bucket: env("S3_BUCKET"),
    region: env("AWS_REGION", "ap-south-1"),
    /** Only for tests or S3-compatible storage. */
    endpoint: env("S3_ENDPOINT"),
  },
  whatsapp: {
    /** Only tests change this. */
    baseUrl: env("WHATSAPP_BASE_URL", "https://graph.facebook.com").replace(/\/+$/, ""),
    accessToken: env("WHATSAPP_ACCESS_TOKEN"),
    phoneNumberId: env("WHATSAPP_PHONE_NUMBER_ID"),
    businessAccountId: env("WHATSAPP_BUSINESS_ACCOUNT_ID"),
    webhookVerifyToken: env("WHATSAPP_WEBHOOK_VERIFY_TOKEN"),
    /** App secret from Meta app settings; verifies X-Hub-Signature-256 on status webhooks. */
    appSecret: env("WHATSAPP_APP_SECRET"),
    graphVersion: env("WHATSAPP_GRAPH_VERSION", "v26.0"),
    /** true: log messages instead of sending them (safe for testing). */
    dryRun: ["1", "true", "yes"].includes(env("WHATSAPP_DRY_RUN", "true").toLowerCase()),
  },
};

export function requireRepullKey(): string {
  const key = config.repull.apiKey;
  if (!key) {
    throw new Error(
      `REPULL_API_KEY is empty. Paste your key (starts with sk_live_) into ${envPath}`,
    );
  }
  return key;
}
