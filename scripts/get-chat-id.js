import { readFileSync } from "node:fs";
import path from "node:path";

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
  console.error("Usage: node scripts/get-chat-id.js <business-slug>");
  process.exit(1);
}

const businesses = JSON.parse(readFileSync(path.join(process.cwd(), "config", "businesses.json"), "utf-8"));
const business = businesses[slug];
if (!business) {
  console.error(`Unknown business "${slug}". Known: ${Object.keys(businesses).join(", ")}`);
  process.exit(1);
}

const token = env[business.channels.telegram.botTokenEnv];
if (!token) {
  console.error(`Set ${business.channels.telegram.botTokenEnv} in .env first`);
  process.exit(1);
}

const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
const data = await res.json();

if (!data.ok) {
  console.error("Telegram API error:", data);
  process.exit(1);
}

if (data.result.length === 0) {
  console.log("No updates yet. Message the bot directly (e.g. as the owner), then re-run this.");
  process.exit(0);
}

for (const update of data.result) {
  const msg = update.message;
  const chat = msg?.chat;
  if (chat) {
    const from = msg.from
      ? ` | from: ${msg.from.first_name || ""} ${msg.from.username ? "@" + msg.from.username : "(no username)"}`
      : "";
    console.log(`Chat: ${chat.title || chat.username || chat.first_name || chat.id} | chat_id: ${chat.id}${from} | text: "${msg.text || ""}"`);
  }
}
