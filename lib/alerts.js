import { sendTelegramMessage } from "./telegram.js";

// Pages the business owner on Telegram -- used both for live pipeline errors
// and self-test anomalies, so the owner finds out the moment something
// breaks instead of only when a customer notices and reports it. Best
// effort: missing owner config or a failed send should never throw back
// into the caller's own error handling.
export async function alertOwner(business, message) {
  try {
    const botToken = process.env[business.channels.telegram.botTokenEnv];
    const ownerChatId = process.env[business.ownerTelegramChatIdEnv];
    if (!botToken || !ownerChatId) return false;
    await sendTelegramMessage(botToken, ownerChatId, message);
    return true;
  } catch (err) {
    console.error(`[alerts] failed to page owner for ${business.slug}`, err);
    return false;
  }
}
