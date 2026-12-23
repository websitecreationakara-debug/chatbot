const GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const API_REVISION = "2026-05-20";

// Flash-Lite is Gemini's cheapest current model and free-tier eligible --
// fits a low-volume support bot. Bump to a stronger Gemini model here if
// replies need to get smarter.
const MODEL = "gemini-3.5-flash-lite";

// Without an explicit cap, a "thought" step plus a growing product-catalog
// context (one real case had 21 products) ate the whole output budget before
// the actual JSON reply, producing a silently empty response. thinking_level
// "low" is plenty for a classification-shaped task like this.
const GENERATION_CONFIG = { max_output_tokens: 2048, thinking_level: "low" };

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// "High demand" / 503s from Gemini are transient and clear up within a few
// seconds -- worth a couple of retries before giving up, rather than
// surfacing a hard error for what's usually a momentary blip.
async function isRetryable(res) {
  if (res.status !== 503) return false;
  const data = await res.clone().json().catch(() => null);
  return data?.error?.code === "service_unavailable" || res.status === 503;
}

async function fetchGeminiWithRetry(body) {
  const delays = [1000, 3000];
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(GEMINI_API_URL, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });
    if (res.ok || attempt >= delays.length || !(await isRetryable(res))) {
      return res;
    }
    await sleep(delays[attempt]);
  }
}

function headers() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY not set");
  }
  return {
    "x-goog-api-key": apiKey,
    "Api-Revision": API_REVISION,
    "Content-Type": "application/json",
  };
}

// Confirmed against a real call: there is no output_text field at all (the
// docs implied one). The text lives in steps[].content[] for whichever
// step(s) have type "model_output".
function extractOutputText(data) {
  const text = (data.steps ?? [])
    .filter((s) => s.type === "model_output")
    .flatMap((s) => (s.content ?? []).filter((c) => c.type === "text").map((c) => c.text))
    .join("");
  return text || undefined;
}

export async function describeImage(buffer, mimeType) {
  const res = await fetchGeminiWithRetry({
    model: MODEL,
    store: false,
    generation_config: GENERATION_CONFIG,
    input: [
      {
        type: "text",
        text: 'Describe the product in this photo in a short search phrase (e.g. "blue desk lamp", "canned mackerel"). Reply with only the phrase, nothing else.',
      },
      { type: "image", data: buffer.toString("base64"), mime_type: mimeType },
    ],
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Gemini vision request failed: ${JSON.stringify(data)}`);
  }
  return extractOutputText(data)?.trim() ?? "";
}

// Second, deterministic line of defense against the model claiming a photo
// it didn't attach (the prompt below already tells it not to) -- shared
// between the live pipeline (lib/pipeline.js) and the nightly self-test
// (api/cron/self-test.js) so both apply the exact same check.
export const CLAIMS_PHOTO_RE = /\b(here'?s?|attached|sending you|see the)\b[^.!?]*\b(photo|picture|image)\b/i;

const REPLY_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string", description: "The message to send back to the customer" },
    confidence: {
      type: "number",
      description: "0-1 confidence that this reply is correct and fully answered using only the given product data",
    },
    imageProductId: {
      type: ["string", "null"],
      description:
        "The id of one product from the list below whose photo should be shown to the customer (e.g. they asked to see it, or you're recommending a specific item), or null if no photo should be sent.",
    },
  },
  required: ["reply", "confidence", "imageProductId"],
};

export async function draftReply({ history, candidates, tone, summary }) {
  const summaryBlock = summary
    ? `\n\nSummary of this conversation from before the recent messages below (may mention preferences, budget, or products already discussed — treat as background, the messages below are more current): ${summary}`
    : "";

  const systemInstruction = `${tone}

You are a customer-support assistant for an online shop. Use the product data below to answer the customer — be decisive and do your best to find a real answer in the data provided rather than defaulting to uncertainty. Only give a low confidence score when the question is genuinely outside what this product data can answer (e.g. unrelated to any product here, or asks for information this data simply doesn't contain) — not just because you're being cautious.${summaryBlock}

Prices are reliable — always mention them. Stock numbers are NOT reliably synced for every product: a stock of 0 may just mean it isn't tracked yet, not that the item is actually unavailable. Never tell the customer an item is "out of stock" based on a 0 or missing stock value — only state availability confidently when stock is a positive number. Otherwise, give the price and size options without claiming it's unavailable.

If showing a photo would help (the customer asked to see it, or you're recommending one specific item), set imageProductId to that product's "id" field from the list below — only if that product actually has a non-null imageUrl. Otherwise set imageProductId to null.

Never say things like "here is a photo" or "here's a picture" in your reply text unless you actually set imageProductId to a real product in this turn — no photo is attached when imageProductId is null, and telling the customer to expect one when there isn't one is worse than not mentioning a photo at all. If a product has no photo available, just answer in text and don't bring up images.

Matching products:
${JSON.stringify(candidates, null, 2)}`;

  // We keep conversation history ourselves (lib/store.js), so this always
  // runs stateless (store: false) rather than relying on Gemini's server-side
  // previous_interaction_id chaining.
  const steps = history.map((entry) => ({
    type: entry.role === "bot" ? "model_output" : "user_input",
    content: [{ type: "text", text: entry.text }],
  }));

  const res = await fetchGeminiWithRetry({
    model: MODEL,
    store: false,
    generation_config: GENERATION_CONFIG,
    system_instruction: systemInstruction,
    input: steps,
    response_format: { type: "text", mime_type: "application/json", schema: REPLY_SCHEMA },
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Gemini reply request failed: ${JSON.stringify(data)}`);
  }
  const text = extractOutputText(data);
  if (!text) {
    throw new Error(`Gemini reply had no model_output text (status: ${data.status}): ${JSON.stringify(data).slice(0, 500)}`);
  }
  const parsed = JSON.parse(text);
  if (!parsed.reply) {
    throw new Error(`Gemini reply parsed but "reply" was empty: ${text}`);
  }
  return parsed;
}

// Called when lib/store.js's history window drops entries off the front --
// folds them into the running summary instead of letting that context
// vanish once a conversation runs past HISTORY_MAX_ENTRIES turns.
export async function summarizeHistory({ existingSummary, droppedEntries }) {
  const transcript = droppedEntries
    .map((entry) => `${entry.role === "bot" ? "Assistant" : "Customer"}: ${entry.text}`)
    .join("\n");

  const res = await fetchGeminiWithRetry({
    model: MODEL,
    store: false,
    generation_config: { max_output_tokens: 512, thinking_level: "low" },
    input: [
      {
        type: "text",
        text: `Update the running summary of an ongoing shop customer-support conversation with the new messages below. Keep only durable facts worth remembering later (stated preferences, budget, language used, products already discussed or recommended, anything the customer asked not to repeat) — drop small talk and anything already resolved. Keep it under 80 words, plain text, no preamble.

Existing summary: ${existingSummary || "(none yet)"}

New messages:
${transcript}`,
      },
    ],
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Gemini summarize request failed: ${JSON.stringify(data)}`);
  }
  return extractOutputText(data)?.trim() || existingSummary;
}
