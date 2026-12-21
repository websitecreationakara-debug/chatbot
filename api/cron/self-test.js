import { loadBusinesses } from "../../lib/businesses.js";
import { searchProducts } from "../../lib/catalogs.js";
import { draftReply } from "../../lib/llm.js";
import { alertOwner } from "../../lib/alerts.js";

// A handful of generic questions real customers actually ask -- enough to
// exercise catalog search, LLM drafting, and the image-attachment logic
// without needing business-specific fixtures.
const TEST_QUERIES = [
  "What do you have in stock right now, and how much does it cost?",
  "Can I see a photo of one of your products?",
  "What would you recommend for a beginner?",
];

// The model is told never to promise a photo it isn't attaching (see
// lib/llm.js) -- this is a second, deterministic line of defense that
// catches it in code instead of trusting the prompt every time.
const CLAIMS_PHOTO_RE = /\b(here'?s?|attached|sending you|see the)\b[^.!?]*\b(photo|picture|image)\b/i;

function isConfigured(business) {
  const hasCatalog = Boolean(business.productsApi?.secretEnv && process.env[business.productsApi.secretEnv]);
  const hasTelegram =
    Boolean(business.channels?.telegram?.botTokenEnv && process.env[business.channels.telegram.botTokenEnv]) &&
    Boolean(business.ownerTelegramChatIdEnv && process.env[business.ownerTelegramChatIdEnv]);
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  return hasCatalog && hasTelegram && hasGemini;
}

async function testBusiness(business) {
  const anomalies = [];

  for (const query of TEST_QUERIES) {
    let candidates;
    try {
      candidates = await searchProducts(business, query);
    } catch (err) {
      anomalies.push(`catalog search failed for "${query}": ${err.message}`);
      continue;
    }

    let draft;
    try {
      draft = await draftReply({
        history: [{ role: "customer", text: query, at: Date.now() }],
        candidates,
        tone: business.tone,
      });
    } catch (err) {
      anomalies.push(`LLM reply failed for "${query}": ${err.message}`);
      continue;
    }

    if (!draft.reply || typeof draft.reply !== "string") {
      anomalies.push(`empty/invalid reply for "${query}"`);
    }
    if (typeof draft.confidence !== "number" || draft.confidence < 0 || draft.confidence > 1) {
      anomalies.push(`confidence out of range for "${query}": ${draft.confidence}`);
    }
    if (draft.imageProductId) {
      const picked = candidates.find((c) => c.id === draft.imageProductId);
      if (!picked) {
        anomalies.push(`imageProductId "${draft.imageProductId}" for "${query}" doesn't match any candidate`);
      } else if (!picked.imageUrl) {
        anomalies.push(`imageProductId for "${query}" points at a product with no imageUrl`);
      }
    } else if (draft.reply && CLAIMS_PHOTO_RE.test(draft.reply)) {
      anomalies.push(`reply for "${query}" promises a photo but imageProductId is null: "${draft.reply.slice(0, 120)}"`);
    }
  }

  return anomalies;
}

export default async function handler(req, res) {
  const expectedSecret = process.env.CRON_SECRET;
  if (expectedSecret && req.headers.authorization !== `Bearer ${expectedSecret}`) {
    res.status(401).end();
    return;
  }

  const businesses = loadBusinesses();
  const results = {};

  for (const [slug, raw] of Object.entries(businesses)) {
    const business = { slug, ...raw };
    if (!isConfigured(business)) {
      results[slug] = { skipped: "not fully configured yet" };
      continue;
    }

    const anomalies = await testBusiness(business);
    results[slug] = { anomalies };

    if (anomalies.length > 0) {
      await alertOwner(
        business,
        `[${business.label}] Self-test found ${anomalies.length} issue(s):\n\n${anomalies.map((a) => `- ${a}`).join("\n")}`
      );
    }
  }

  res.status(200).json({ ok: true, results });
}
