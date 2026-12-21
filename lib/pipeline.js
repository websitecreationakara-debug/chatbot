import { transcribeVoiceNote } from "./transcribe.js";
import { describeImage, draftReply } from "./llm.js";
import { searchProducts } from "./catalogs.js";
import { appendHistory, setPendingOwner } from "./store.js";
import { sendTelegramMessage } from "./telegram.js";
import { recordTraceEvent } from "./trace.js";

// Below this, don't guess — hold the reply and page the owner instead.
const CONFIDENCE_THRESHOLD = 0.6;

const HOLDING_REPLY = "Thanks for reaching out! Let me check with the team and get back to you shortly.";

async function resolveQueryText(message, trace) {
  if (message.type === "text") {
    await recordTraceEvent("text.read", trace);
    return message.text;
  }
  if (message.type === "voice") {
    await recordTraceEvent("voice.decode", trace);
    const { text } = await transcribeVoiceNote(message.mediaBuffer, message.filename);
    return text;
  }
  if (message.type === "photo") {
    await recordTraceEvent("photo.scan", trace);
    return describeImage(message.mediaBuffer, message.mimeType);
  }
  throw new Error(`Unsupported message type: ${message.type}`);
}

export async function handleIncomingMessage({ business, platform, customerId, message, send }) {
  const conversationKey = `${business.slug}:${platform}:${customerId}`;
  const trace = { business: business.slug, platform };

  await recordTraceEvent("message.in", trace);

  const queryText = await resolveQueryText(message, trace);

  await recordTraceEvent("chat.context", trace);
  const history = await appendHistory(conversationKey, { role: "customer", text: queryText, at: Date.now() });

  await recordTraceEvent("shop.match", trace);
  const candidates = await searchProducts(business, queryText);

  const draft = await draftReply({ history, candidates, tone: business.tone });
  await recordTraceEvent("check.sure", trace);

  if (draft.confidence < CONFIDENCE_THRESHOLD) {
    await recordTraceEvent("ask.owner", trace);
    await send(HOLDING_REPLY);
    await appendHistory(conversationKey, { role: "bot", text: HOLDING_REPLY, at: Date.now() });
    await setPendingOwner(conversationKey, { queryText, draft, candidates, at: Date.now() });

    const ownerBotToken = process.env[business.channels.telegram.botTokenEnv];
    const ownerChatId = process.env[business.ownerTelegramChatIdEnv];
    if (ownerBotToken && ownerChatId) {
      await sendTelegramMessage(
        ownerBotToken,
        ownerChatId,
        `[${business.label}] Low-confidence reply held for review.\n\nCustomer (${platform}): ${queryText}\n\nDraft reply: ${draft.text}`
      );
    }
    return;
  }

  await recordTraceEvent("reply.write", trace);
  await send(draft.text);
  await recordTraceEvent("send", trace);
  await appendHistory(conversationKey, { role: "bot", text: draft.text, at: Date.now() });
}
