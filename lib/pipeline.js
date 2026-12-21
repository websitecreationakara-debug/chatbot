import { transcribeVoiceNote } from "./transcribe.js";
import { describeImage, draftReply } from "./llm.js";
import { searchProducts } from "./catalogs.js";
import { appendHistory, setPendingOwner } from "./store.js";
import { sendTelegramMessage } from "./telegram.js";

// Below this, don't guess — hold the reply and page the owner instead.
const CONFIDENCE_THRESHOLD = 0.6;

const HOLDING_REPLY = "Thanks for reaching out! Let me check with the team and get back to you shortly.";

async function resolveQueryText(message) {
  if (message.type === "text") return message.text;
  if (message.type === "voice") {
    const { text } = await transcribeVoiceNote(message.mediaBuffer, message.filename);
    return text;
  }
  if (message.type === "photo") {
    return describeImage(message.mediaBuffer, message.mimeType);
  }
  throw new Error(`Unsupported message type: ${message.type}`);
}

export async function handleIncomingMessage({ business, platform, customerId, message, send }) {
  const conversationKey = `${business.slug}:${platform}:${customerId}`;

  const queryText = await resolveQueryText(message);
  const history = await appendHistory(conversationKey, { role: "customer", text: queryText, at: Date.now() });

  const candidates = await searchProducts(business, queryText);
  const draft = await draftReply({ history, candidates, tone: business.tone });

  if (draft.confidence < CONFIDENCE_THRESHOLD) {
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

  await send(draft.text);
  await appendHistory(conversationKey, { role: "bot", text: draft.text, at: Date.now() });
}
