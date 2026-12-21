import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, "..", "config", "businesses.json");

let cache = null;

export function loadBusinesses() {
  if (cache) return cache;
  if (!existsSync(CONFIG_PATH)) {
    throw new Error(
      `config/businesses.json not found. Copy config/businesses.example.json to config/businesses.json and fill in real ids/URLs.`
    );
  }
  cache = JSON.parse(readFileSync(CONFIG_PATH, "utf-8"));
  return cache;
}

export function getBusiness(slug) {
  const businesses = loadBusinesses();
  const business = businesses[slug];
  if (!business) {
    throw new Error(`Unknown business "${slug}". Known: ${Object.keys(businesses).join(", ")}`);
  }
  return { slug, ...business };
}

// Meta sends one webhook per Page/WABA/IG account id, not per business, so
// incoming events have to be matched back to a business by that id.
export function resolveMetaBusiness(platform, channelId) {
  const businesses = loadBusinesses();
  for (const [slug, business] of Object.entries(businesses)) {
    const channel = business.channels?.[platform];
    if (!channel) continue;
    const id = platform === "whatsapp" ? channel.phoneNumberId : platform === "instagram" ? channel.igAccountId : channel.pageId;
    if (id === channelId) {
      return { slug, ...business };
    }
  }
  return null;
}
