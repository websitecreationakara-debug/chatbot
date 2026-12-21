// Best-effort live-trace feed for the status page's animated pipeline view.
// Must never throw or add real latency risk to message handling — a failed
// trace write is silently dropped, never surfaced to the caller.

const MAX_EVENTS = 50;
const TRACE_TTL_SECONDS = 60 * 60;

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

// `detail` must never contain customer message content or identity — only
// non-sensitive facts (message type, counts, scores) safe for the public,
// unauthenticated status page.
export async function recordTraceEvent(stage, { business, platform }, detail) {
  const event = { stage, business, platform, detail: detail ?? null, at: Date.now() };
  await redis(["LPUSH", "trace:events", JSON.stringify(event)]);
  await redis(["LTRIM", "trace:events", "0", String(MAX_EVENTS - 1)]);
  await redis(["EXPIRE", "trace:events", String(TRACE_TTL_SECONDS)]);
}

export async function getRecentTraceEvents() {
  const items = await redis(["LRANGE", "trace:events", "0", String(MAX_EVENTS - 1)]);
  if (!items) return [];
  return items
    .map((raw) => {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .reverse();
}
