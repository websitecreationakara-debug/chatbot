import { loadBusinesses } from "./businesses.js";

// Best-effort, same contract as lib/trace.js — never throws, never blocks
// message handling. This one does carry a real customer name, so it's only
// ever read by auth-gated routes (see lib/auth.js).

async function redis(command) {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(command),
    });
    const data = await res.json();
    return data.result ?? null;
  } catch {
    return null;
  }
}

export async function recordChatActivity({ business, platform, customerId, customerName, stage }) {
  const key = `chats:${business}`;
  const field = `${platform}:${customerId}`;
  const value = JSON.stringify({ customerName: customerName || null, platform, lastStage: stage, at: Date.now() });
  await redis(["HSET", key, field, value]);
}

export async function getRecentChats(limit = 30) {
  const businesses = loadBusinesses();
  const all = [];

  for (const slug of Object.keys(businesses)) {
    const flat = await redis(["HGETALL", `chats:${slug}`]);
    if (!Array.isArray(flat)) continue;
    for (let i = 0; i < flat.length; i += 2) {
      try {
        const parsed = JSON.parse(flat[i + 1]);
        all.push({ business: slug, ...parsed });
      } catch {
        // skip malformed entry
      }
    }
  }

  all.sort((a, b) => b.at - a.at);
  return all.slice(0, limit);
}
