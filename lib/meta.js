import crypto from "node:crypto";

const GRAPH_API = "https://graph.facebook.com/v21.0";

export function verifyMetaSignature(rawBody, signatureHeader) {
  const secret = process.env.META_APP_SECRET;
  if (!secret) return true;
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return signatureHeader === `sha256=${expected}`;
}

// Meta's one-time GET handshake when you register/change the webhook URL.
export function verifyMetaChallenge(query) {
  const verifyToken = process.env.META_VERIFY_TOKEN;
  if (query["hub.mode"] === "subscribe" && query["hub.verify_token"] === verifyToken) {
    return query["hub.challenge"];
  }
  return null;
}

// Messenger and Instagram DMs both send through the Page's /me/messages
// endpoint once the IG account is linked to the Page.
export async function sendGraphMessage(pageAccessToken, recipientId, text) {
  const res = await fetch(`${GRAPH_API}/me/messages?access_token=${pageAccessToken}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipient: { id: recipientId }, message: { text } }),
  });
  const data = await res.json();
  if (data.error) {
    throw new Error(`Meta Graph send failed: ${JSON.stringify(data.error)}`);
  }
  return data;
}

// Unlike WhatsApp's image message, a Messenger/Instagram attachment has no
// caption field -- callers send this then follow up with sendGraphMessage
// for the reply text as a second message.
export async function sendGraphPhoto(pageAccessToken, recipientId, photoUrl) {
  const res = await fetch(`${GRAPH_API}/me/messages?access_token=${pageAccessToken}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      recipient: { id: recipientId },
      message: { attachment: { type: "image", payload: { url: photoUrl, is_reusable: true } } },
    }),
  });
  const data = await res.json();
  if (data.error) {
    throw new Error(`Meta Graph photo send failed: ${JSON.stringify(data.error)}`);
  }
  return data;
}

export async function sendWhatsAppMessage(accessToken, phoneNumberId, to, text) {
  const res = await fetch(`${GRAPH_API}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body: text },
    }),
  });
  const data = await res.json();
  if (data.error) {
    throw new Error(`WhatsApp send failed: ${JSON.stringify(data.error)}`);
  }
  return data;
}

// WhatsApp images carry the reply text as a native caption, unlike
// Messenger/Instagram attachments below -- one message, no follow-up needed.
export async function sendWhatsAppImage(accessToken, phoneNumberId, to, imageUrl, caption) {
  const res = await fetch(`${GRAPH_API}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "image",
      image: { link: imageUrl, caption },
    }),
  });
  const data = await res.json();
  if (data.error) {
    throw new Error(`WhatsApp image send failed: ${JSON.stringify(data.error)}`);
  }
  return data;
}

// WhatsApp attachments only carry a media id; Messenger/Instagram attachments
// already carry a direct, pre-authenticated URL (see downloadMetaAttachment).
export async function downloadWhatsAppMedia(accessToken, mediaId) {
  const metaRes = await fetch(`${GRAPH_API}/${mediaId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const meta = await metaRes.json();
  if (meta.error) {
    throw new Error(`WhatsApp media lookup failed: ${JSON.stringify(meta.error)}`);
  }
  const fileRes = await fetch(meta.url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!fileRes.ok) {
    throw new Error(`WhatsApp media download failed: ${fileRes.status}`);
  }
  return { buffer: Buffer.from(await fileRes.arrayBuffer()), mimeType: meta.mime_type };
}

export async function downloadMetaAttachment(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Attachment download failed: ${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

// Messenger/Instagram events don't carry the sender's name — only a page-
// scoped id — so the status page's chat list needs an extra lookup. Best
// effort only: a missing permission or a since-deleted profile shouldn't
// break message handling, so this swallows errors and returns null.
export async function getGraphProfileName(pageAccessToken, userId) {
  try {
    const res = await fetch(`${GRAPH_API}/${userId}?fields=first_name,last_name&access_token=${pageAccessToken}`);
    const data = await res.json();
    if (data.error) return null;
    return [data.first_name, data.last_name].filter(Boolean).join(" ") || null;
  } catch {
    return null;
  }
}
