import { transcribeVoiceNote } from "./transcribe.js";
import { describeImage, draftReply, CLAIMS_PHOTO_RE } from "./llm.js";
import { searchProducts } from "./catalogs.js";
import { appendHistory, setPendingOwner } from "./store.js";
import { sendTelegramMessage } from "./telegram.js";
import { recordTraceEvent } from "./trace.js";
import { recordChatActivity } from "./chats.js";

// Below this, don't guess — hold the reply and page the owner instead. Kept
// low since the prompt now pushes the model to be decisive and only report
// low confidence when the data genuinely can't answer the question — this
// should be a rare last resort, not the default for "somewhat unsure."
const CONFIDENCE_THRESHOLD = 0.3;

const HOLDING_REPLY = "Thanks for reaching out! Let me check with the team and get back to you shortly.";

async function resolveQueryText(message, trace) {
  if (message.type === "text") {
    await recordTraceEvent("text.read", trace, "typed message");
    return message.text;
  }
  if (message.type === "voice") {
    const { text, languageCode } = await transcribeVoiceNote(message.mediaBuffer, message.filename);
    await recordTraceEvent("voice.decode", trace, `voice note, transcribed (${languageCode ?? "unknown language"})`);
    return text;
  }
  if (message.type === "photo") {
    await recordTraceEvent("photo.scan", trace, "product photo");
    return describeImage(message.mediaBuffer, message.mimeType);
  }
  throw new Error(`Unsupported message type: ${message.type}`);
}

export async function handleIncomingMessage({ business, platform, customerId, customerName, message, send }) {
  const conversationKey = `${business.slug}:${platform}:${customerId}`;
  const trace = { business: business.slug, platform };
  const chat = { business: business.slug, platform, customerId, customerName };

  await recordTraceEvent("message.in", trace);
  await recordChatActivity({ ...chat, stage: "message.in" });

  // Transcription/vision and catalog search used to be allowed to throw
  // straight out of this function, skipping the holding reply entirely --
  // the customer got total silence while only the owner was alerted. Now
  // every stage degrades into the same synthetic low-confidence draft that
  // an LLM failure already produced below, so the hold-and-escalate path
  // (holding reply + owner page) is the single place silence is prevented.
  let queryText;
  let inputError = null;
  try {
    queryText = await resolveQueryText(message, trace);
  } catch (err) {
    inputError = err;
    queryText = `(could not process incoming ${message.type}: ${err.message})`;
  }

  const history = await appendHistory(conversationKey, { role: "customer", text: queryText, at: Date.now() });
  await recordTraceEvent(
    "chat.context",
    trace,
    inputError ? `input error: ${inputError.message}` : `turn ${history.length} of this conversation`
  );

  let candidates = [];
  let catalogError = null;
  if (!inputError) {
    try {
      candidates = await searchProducts(business, queryText);
      await recordTraceEvent("shop.match", trace, `${candidates.length} product(s) matched`);
    } catch (err) {
      // No point asking the LLM to answer with zero product data -- skip
      // straight to the same escalation path instead of a doomed LLM call.
      catalogError = err;
      await recordTraceEvent("shop.match", trace, `catalog error: ${err.message}`);
    }
  }

  let draft;
  if (inputError || catalogError) {
    const failure = inputError ?? catalogError;
    draft = { reply: `(pipeline error, no draft) ${failure.message}`, confidence: 0, imageProductId: null };
  } else {
    // A still-failing LLM call (e.g. Gemini's transient 503s, already retried
    // inside draftReply) shouldn't leave the customer with total silence --
    // fall back to the same hold-and-escalate path used for low confidence.
    try {
      draft = await draftReply({ history, candidates, tone: business.tone });
      await recordTraceEvent("check.sure", trace, `confidence ${Math.round(draft.confidence * 100)}%`);
    } catch (err) {
      await recordTraceEvent("check.sure", trace, `LLM error: ${err.message}`);
      draft = { reply: `(LLM error, no draft) ${err.message}`, confidence: 0, imageProductId: null };
    }

    // Same deterministic check the nightly self-test runs, now enforced live:
    // a reply claiming a photo with nothing attached is worse than no photo
    // mentioned at all, so hold it for owner review instead of sending it.
    if (!draft.imageProductId && CLAIMS_PHOTO_RE.test(draft.reply)) {
      await recordTraceEvent("check.sure", trace, "reply claimed a photo with none attached, holding for review");
      draft = { ...draft, confidence: 0 };
    }
  }

  if (draft.confidence < CONFIDENCE_THRESHOLD) {
    await send({ text: HOLDING_REPLY });
    await appendHistory(conversationKey, { role: "bot", text: HOLDING_REPLY, at: Date.now() });
    await setPendingOwner(conversationKey, { queryText, draft, candidates, at: Date.now() });

    const ownerBotToken = process.env[business.channels.telegram.botTokenEnv];
    const ownerChatId = process.env[business.ownerTelegramChatIdEnv];
    let ownerPaged = false;
    if (ownerBotToken && ownerChatId) {
      await sendTelegramMessage(
        ownerBotToken,
        ownerChatId,
        `[${business.label}] Low-confidence reply held for review.\n\nCustomer (${platform}): ${queryText}\n\nDraft reply: ${draft.reply}`
      );
      ownerPaged = true;
    }
    await recordTraceEvent("ask.owner", trace, ownerPaged ? "owner paged" : "owner not configured yet");
    await recordChatActivity({ ...chat, stage: "ask.owner" });
    return;
  }

  const imageUrl = candidates.find((c) => c.id === draft.imageProductId)?.imageUrl ?? null;

  await recordTraceEvent("reply.write", trace);
  await send({ text: draft.reply, imageUrl });
  await recordTraceEvent("send", trace, `delivered over ${platform}${imageUrl ? " (with photo)" : ""}`);
  await recordChatActivity({ ...chat, stage: "send" });
  await appendHistory(conversationKey, { role: "bot", text: draft.reply, at: Date.now() });
}
