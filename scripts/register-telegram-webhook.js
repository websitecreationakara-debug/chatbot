import { readFileSync } from "node:fs";
import path from "node:path";
import { setTelegramWebhook } from "../lib/telegram.js";

const envPath = path.join(process.cwd(), ".env");
const env = Object.fromEntries(
  readFileSync(envPath, "utf-8")
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const idx = l.indexOf("=");
      return [l.slice(0, idx).trim(), l.slice(idx + 1).trim()];
    })
);

const slug = process.argv[2];
if (!slug) {
  console.error("Usage: node scripts/register-telegram-webhook.js <business-slug>");
  process.exit(1);
}

const businesses = JSON.parse(readFileSync(path.join(process.cwd(), "config", "businesses.json"), "utf-8"));
const business = businesses[slug];
if (!business) {
  console.error(`Unknown business "${slug}". Known: ${Object.keys(businesses).join(", ")}`);
  process.exit(1);
}

const { botTokenEnv, webhookSecretEnv } = business.channels.telegram;
const token = env[botTokenEnv];
const secret = env[webhookSecretEnv];
const baseUrl = env.WEBHOOK_BASE_URL;

if (!token || !secret || !baseUrl) {
  console.error(`Set ${botTokenEnv}, ${webhookSecretEnv}, and WEBHOOK_BASE_URL in .env first`);
  process.exit(1);
}

const url = `${baseUrl}/api/telegram/${slug}`;
const data = await setTelegramWebhook(token, url, secret);
console.log(JSON.stringify(data, null, 2));
