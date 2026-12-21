const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";

// Haiku 4.5 is the cheapest current Claude model and is reliable enough for
// short product-photo descriptions and templated support replies. Bump to
// claude-sonnet-5 here if replies need to handle trickier questions.
const MODEL = "claude-haiku-4-5";

function headers() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error("ANTHROPIC_API_KEY not set");
  }
  return {
    "x-api-key": apiKey,
    "anthropic-version": ANTHROPIC_VERSION,
    "content-type": "application/json",
  };
}

export async function describeImage(buffer, mimeType) {
  const res = await fetch(ANTHROPIC_API_URL, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 256,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mimeType, data: buffer.toString("base64") } },
            {
              type: "text",
              text: 'Describe the product in this photo in a short search phrase (e.g. "blue desk lamp", "canned mackerel"). Reply with only the phrase, nothing else.',
            },
          ],
        },
      ],
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Claude vision request failed: ${JSON.stringify(data)}`);
  }
  const textBlock = data.content.find((b) => b.type === "text");
  return textBlock?.text?.trim() ?? "";
}

const REPLY_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string", description: "The message to send back to the customer" },
    confidence: {
      type: "number",
      description: "0-1 confidence that this reply is correct and fully answered using only the given product data",
    },
  },
  required: ["reply", "confidence"],
  additionalProperties: false,
};

export async function draftReply({ history, candidates, tone }) {
  const system = `${tone}

You are a customer-support assistant for an online shop. Use the product data below to answer the customer. If the products don't answer the question, or you're unsure, give a low confidence score instead of guessing.

Matching products:
${JSON.stringify(candidates, null, 2)}`;

  const messages = history.map((entry) => ({
    role: entry.role === "bot" ? "assistant" : "user",
    content: entry.text,
  }));

  const res = await fetch(ANTHROPIC_API_URL, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1024,
      system,
      messages,
      output_config: { format: { type: "json_schema", schema: REPLY_SCHEMA } },
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Claude reply request failed: ${JSON.stringify(data)}`);
  }
  const textBlock = data.content.find((b) => b.type === "text");
  return JSON.parse(textBlock.text);
}
