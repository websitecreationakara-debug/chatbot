const KV_URL = process.env.KV_REST_API_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN;

const HISTORY_TTL_SECONDS = 60 * 60 * 24 * 7; // conversation context expires after a week of inactivity
const HISTORY_MAX_ENTRIES = 20;
const IDEMPOTENCY_TTL_SECONDS = 60 * 60 * 24; // webhook ids only need to be deduped for a day
const PENDING_TTL_SECONDS = 60 * 60 * 24 * 3; // escalations older than this aren't worth auto-expiring the reply for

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

export async function appendHistory(conversationKey, entry) {
  const history = await getHistory(conversationKey);
  history.push(entry);
  const trimmed = history.slice(-HISTORY_MAX_ENTRIES);
  await redis(["SET", `history:${conversationKey}`, JSON.stringify(trimmed), "EX", HISTORY_TTL_SECONDS]);
  return trimmed;
}

export async function setPendingOwner(conversationKey, data) {
  await redis(["SET", `pending:${conversationKey}`, JSON.stringify(data), "EX", PENDING_TTL_SECONDS]);
}

export async function getPendingOwner(conversationKey) {
  const value = await redis(["GET", `pending:${conversationKey}`]);
  return value ? JSON.parse(value) : null;
}

export async function clearPendingOwner(conversationKey) {
  await redis(["DEL", `pending:${conversationKey}`]);
}
