import { getBusiness } from "../../lib/businesses.js";
import { downloadTelegramFile, sendTelegramMessage, sendTelegramPhoto } from "../../lib/telegram.js";
import { claimEvent } from "../../lib/store.js";
import { handleIncomingMessage } from "../../lib/pipeline.js";
import { alertOwner } from "../../lib/alerts.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).end();
    return;
  }

  const { business: slug } = req.query;

  try {
    let business;
    try {
      business = getBusiness(slug);
    } catch {
      res.status(404).json({ error: "Unknown business" });
      return;
    }

    const expectedSecret = process.env[business.channels.telegram.webhookSecretEnv];
    const receivedSecret = req.headers["x-telegram-bot-api-secret-token"];
    if (expectedSecret && receivedSecret !== expectedSecret) {
      res.status(401).end();
      return;
    }

    const update = req.body;
    const isNew = await claimEvent(`tg:${slug}:${update.update_id}`);
    if (!isNew) {
      res.status(200).json({ ok: true });
      return;
    }

    const message = update.message;
    if (!message) {
      res.status(200).json({ ok: true });
      return;
    }

    const botToken = process.env[business.channels.telegram.botTokenEnv];
    const send = ({ text, imageUrl }) =>
      imageUrl
        ? sendTelegramPhoto(botToken, message.chat.id, imageUrl, text)
        : sendTelegramMessage(botToken, message.chat.id, text);
    const customerId = String(message.chat.id);
    const customerName = message.from?.first_name || message.from?.username || null;

    try {
      if (message.voice) {
        const buffer = await downloadTelegramFile(botToken, message.voice.file_id);
        await handleIncomingMessage({
          business,
          platform: "telegram",
          customerId,
          customerName,
          message: { type: "voice", mediaBuffer: buffer, filename: "voice.ogg" },
          send,
        });
      } else if (message.photo) {
        const largest = message.photo[message.photo.length - 1];
        const buffer = await downloadTelegramFile(botToken, largest.file_id);
        await handleIncomingMessage({
          business,
          platform: "telegram",
          customerId,
          customerName,
          message: { type: "photo", mediaBuffer: buffer, mimeType: "image/jpeg" },
          send,
        });
      } else if (message.text) {
        await handleIncomingMessage({
          business,
          platform: "telegram",
          customerId,
          customerName,
          message: { type: "text", text: message.text },
          send,
        });
      }
    } catch (err) {
      // A pipeline failure (bad LLM response, catalog API down, etc.) shouldn't
      // make Telegram retry the same update forever — ack it and move on.
      console.error(`[telegram:${slug}] pipeline error`, err);
      await alertOwner(business, `[${business.label}] Bot error (telegram): ${err.message}`);
    }

    res.status(200).json({ ok: true });
  } catch (err) {
    // Infra-level failure (e.g. Redis unreachable) — a non-2xx response makes
    // Telegram retry this update later, which is what we want here.
    console.error(`[telegram:${slug}] webhook error`, err);
    res.status(500).json({ error: "internal error" });
  }
}
