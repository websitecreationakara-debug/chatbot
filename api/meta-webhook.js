import { resolveMetaBusiness } from "../lib/businesses.js";
import {
  verifyMetaSignature,
  verifyMetaChallenge,
  sendGraphMessage,
  sendGraphPhoto,
  sendWhatsAppMessage,
  sendWhatsAppImage,
  downloadWhatsAppMedia,
  downloadMetaAttachment,
  getGraphProfileName,
} from "../lib/meta.js";
import { claimEvent } from "../lib/store.js";
import { handleIncomingMessage } from "../lib/pipeline.js";
import { alertOwner } from "../lib/alerts.js";

export const config = {
  api: { bodyParser: false },
};

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

async function handleWhatsAppChange(value) {
  const business = resolveMetaBusiness("whatsapp", value.metadata.phone_number_id);
  if (!business) return;

  for (const msg of value.messages ?? []) {
    const isNew = await claimEvent(`meta:whatsapp:${msg.id}`);
    if (!isNew) continue;

    const accessToken = process.env[business.channels.whatsapp.accessTokenEnv];
    const send = ({ text, imageUrl }) =>
      imageUrl
        ? sendWhatsAppImage(accessToken, value.metadata.phone_number_id, msg.from, imageUrl, text)
        : sendWhatsAppMessage(accessToken, value.metadata.phone_number_id, msg.from, text);

    let message;
    if (msg.type === "text") {
      message = { type: "text", text: msg.text.body };
    } else if (msg.type === "audio") {
      const { buffer } = await downloadWhatsAppMedia(accessToken, msg.audio.id);
      message = { type: "voice", mediaBuffer: buffer, filename: "voice.ogg" };
    } else if (msg.type === "image") {
      const { buffer, mimeType } = await downloadWhatsAppMedia(accessToken, msg.image.id);
      message = { type: "photo", mediaBuffer: buffer, mimeType };
    } else {
      continue;
    }

    const contact = (value.contacts ?? []).find((c) => c.wa_id === msg.from);
    const customerName = contact?.profile?.name ?? null;

    try {
      await handleIncomingMessage({ business, platform: "whatsapp", customerId: msg.from, customerName, message, send });
    } catch (err) {
      // One bad message shouldn't sink the rest of this batch -- log, page
      // the owner, and move on to the next message.
      console.error(`[meta-webhook:whatsapp:${business.slug}] pipeline error`, err);
      await alertOwner(business, `[${business.label}] Bot error (whatsapp): ${err.message}`);
    }
  }
}

async function handleGraphMessaging(platform, pageId, events) {
  const business = resolveMetaBusiness(platform, pageId);
  if (!business) return;

  for (const event of events) {
    if (!event.message || event.message.is_echo) continue;
    const isNew = await claimEvent(`meta:${platform}:${event.message.mid}`);
    if (!isNew) continue;

    const pageAccessToken = process.env[business.channels[platform].pageAccessTokenEnv];
    // Graph attachments carry no caption field, so a photo reply is sent as
    // the image followed by a second message with the reply text.
    const send = async ({ text, imageUrl }) => {
      if (imageUrl) {
        await sendGraphPhoto(pageAccessToken, event.sender.id, imageUrl);
      }
      return sendGraphMessage(pageAccessToken, event.sender.id, text);
    };

    let message;
    const attachment = event.message.attachments?.[0];
    if (attachment?.type === "image") {
      const buffer = await downloadMetaAttachment(attachment.payload.url);
      message = { type: "photo", mediaBuffer: buffer, mimeType: "image/jpeg" };
    } else if (attachment?.type === "audio") {
      const buffer = await downloadMetaAttachment(attachment.payload.url);
      message = { type: "voice", mediaBuffer: buffer, filename: "voice.aac" };
    } else if (event.message.text) {
      message = { type: "text", text: event.message.text };
    } else {
      continue;
    }

    const customerName = await getGraphProfileName(pageAccessToken, event.sender.id);

    try {
      await handleIncomingMessage({ business, platform, customerId: event.sender.id, customerName, message, send });
    } catch (err) {
      // One bad message shouldn't sink the rest of this batch -- log, page
      // the owner, and move on to the next message.
      console.error(`[meta-webhook:${platform}:${business.slug}] pipeline error`, err);
      await alertOwner(business, `[${business.label}] Bot error (${platform}): ${err.message}`);
    }
  }
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    const challenge = verifyMetaChallenge(req.query);
    if (challenge) {
      res.status(200).send(challenge);
    } else {
      res.status(403).end();
    }
    return;
  }

  if (req.method !== "POST") {
    res.status(405).end();
    return;
  }

  try {
    const rawBody = await readRawBody(req);
    if (!verifyMetaSignature(rawBody, req.headers["x-hub-signature-256"])) {
      res.status(401).end();
      return;
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      res.status(400).json({ error: "invalid JSON" });
      return;
    }

    try {
      for (const entry of body.entry ?? []) {
        if (body.object === "whatsapp_business_account") {
          for (const change of entry.changes ?? []) {
            await handleWhatsAppChange(change.value);
          }
        } else if (body.object === "page") {
          await handleGraphMessaging("messenger", entry.id, entry.messaging ?? []);
        } else if (body.object === "instagram") {
          await handleGraphMessaging("instagram", entry.id, entry.messaging ?? []);
        }
      }
    } catch (err) {
      // A pipeline failure (bad LLM response, catalog API down, etc.) shouldn't
      // make Meta retry the same event forever — ack it and move on.
      console.error("[meta-webhook] pipeline error", err);
    }

    res.status(200).json({ ok: true });
  } catch (err) {
    // Infra-level failure (e.g. Redis unreachable) — a non-2xx response makes
    // Meta retry this delivery later, which is what we want here.
    console.error("[meta-webhook] webhook error", err);
    res.status(500).json({ error: "internal error" });
  }
}
