import { transcribeVoiceNote } from "./transcribe.js";
import { describeImage, draftReply, CLAIMS_PHOTO_RE } from "./llm.js";
import { searchProducts } from "./catalogs.js";
import { appendHistory } from "./store.js";
import { recordTraceEvent } from "./trace.js";
import { recordChatActivity } from "./chats.js";

// No owner-escalation path anymore -- every reply goes straight to the
// customer, so this is the only thing that can ever be sent in place of a
// real draft. Never raw error text, and never a reply that broke the
// no-fake-photo-claim rule below.
const FALLBACK_REPLY = "Sorry, I'm having a little trouble looking that up right now -- please try again in a moment!";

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
  // straight out of this function, leaving the customer with total silence.
  // Every stage now degrades into the FALLBACK_REPLY sent at the bottom
  // instead, so there's a single place a reply always goes out.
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
      // straight to the fallback reply instead of a doomed LLM call.
      catalogError = err;
      await recordTraceEvent("shop.match", trace, `catalog error: ${err.message}`);
    }
  }

  let draft = null;
  if (inputError || catalogError) {
    await recordTraceEvent("check.sure", trace, `pipeline error, sending fallback: ${(inputError ?? catalogError).message}`);
  } else {
    // A still-failing LLM call (e.g. Gemini's transient 503s, already retried
    // inside draftReply) shouldn't leave the customer with total silence --
    // fall back to the same generic reply used for any other pipeline error.
    try {
      draft = await draftReply({ history, candidates, tone: business.tone });
      await recordTraceEvent("check.sure", trace, `confidence ${Math.round(draft.confidence * 100)}%`);
    } catch (err) {
      await recordTraceEvent("check.sure", trace, `LLM error, sending fallback: ${err.message}`);
    }

    // Same deterministic check the nightly self-test runs, now enforced
    // live: a reply claiming a photo with nothing attached is worse than no
    // photo mentioned at all, so it's discarded in favor of the fallback
    // rather than sent to the customer as-is.
    if (draft && !draft.imageProductId && CLAIMS_PHOTO_RE.test(draft.reply)) {
      await recordTraceEvent("check.sure", trace, "reply claimed a photo with none attached, sending fallback instead");
      draft = null;
    }
  }

  const replyText = draft?.reply ?? FALLBACK_REPLY;
  const imageUrl = draft ? (candidates.find((c) => c.id === draft.imageProductId)?.imageUrl ?? null) : null;

  await recordTraceEvent("reply.write", trace);
  await send({ text: replyText, imageUrl });
  await recordTraceEvent("send", trace, `delivered over ${platform}${imageUrl ? " (with photo)" : ""}`);
  await recordChatActivity({ ...chat, stage: "send" });
  await appendHistory(conversationKey, { role: "bot", text: replyText, at: Date.now() });
}
