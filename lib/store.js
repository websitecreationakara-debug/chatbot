const KV_URL = process.env.KV_REST_API_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN;

const HISTORY_TTL_SECONDS = 60 * 60 * 24 * 7; // conversation context expires after a week of inactivity
const HISTORY_MAX_ENTRIES = 20;
const IDEMPOTENCY_TTL_SECONDS = 60 * 60 * 24; // webhook ids only need to be deduped for a day

async function redis(command) {
  if (!KV_URL || !KV_TOKEN) {
    throw new Error("KV_REST_API_URL or KV_REST_API_TOKEN not set");
  }
  const res = await fetch(KV_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${KV_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
  });
  const data = await res.json();
  if (data.error) {
    throw new Error(`Redis error: ${data.error}`);
  }
  return data.result;
}

// SET ... NX only succeeds once per webhook event id, so retried/duplicate
// deliveries (every platform here retries on anything but a fast 200) no-op
// instead of re-running the whole pipeline and double-replying.
export async function claimEvent(eventKey) {
  const result = await redis(["SET", `event:${eventKey}`, "1", "NX", "EX", IDEMPOTENCY_TTL_SECONDS]);
  return result === "OK";
}

export async function getHistory(conversationKey) {
  const value = await redis(["GET", `history:${conversationKey}`]);
  return value ? JSON.parse(value) : [];
}

// Entries pushed off the end of the raw window aren't gone from the
// customer's perspective -- the caller folds `dropped` into a running
// summary (lib/llm.js summarizeHistory) so facts from turn 1 aren't lost
// just because the conversation moved on. Same TTL as history: no point
// outliving the conversation it summarizes.
export async function appendHistory(conversationKey, entry) {
  const history = await getHistory(conversationKey);
  history.push(entry);
  const overflow = history.length - HISTORY_MAX_ENTRIES;
  const dropped = overflow > 0 ? history.slice(0, overflow) : [];
  const trimmed = history.slice(-HISTORY_MAX_ENTRIES);
  await redis(["SET", `history:${conversationKey}`, JSON.stringify(trimmed), "EX", HISTORY_TTL_SECONDS]);
  return { history: trimmed, dropped };
}

export async function getSummary(conversationKey) {
  const value = await redis(["GET", `summary:${conversationKey}`]);
  return value ?? "";
}

export async function setSummary(conversationKey, summary) {
  await redis(["SET", `summary:${conversationKey}`, summary, "EX", HISTORY_TTL_SECONDS]);
}
