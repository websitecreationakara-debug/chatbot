const TELEGRAM_API = "https://api.telegram.org";

export async function sendTelegramMessage(botToken, chatId, text) {
  const res = await fetch(`${TELEGRAM_API}/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Telegram send failed: ${JSON.stringify(data)}`);
  }
  return data;
}

export async function sendTelegramPhoto(botToken, chatId, photoUrl, caption) {
  const res = await fetch(`${TELEGRAM_API}/bot${botToken}/sendPhoto`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, photo: photoUrl, caption }),
  });
  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Telegram sendPhoto failed: ${JSON.stringify(data)}`);
  }
  return data;
}

// Telegram only gives you a file_id; this resolves it to a direct download
// and fetches the bytes in one step, since every caller here wants the bytes.
export async function downloadTelegramFile(botToken, fileId) {
  const res = await fetch(`${TELEGRAM_API}/bot${botToken}/getFile?file_id=${fileId}`);
  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Telegram getFile failed: ${JSON.stringify(data)}`);
  }
  const fileRes = await fetch(`${TELEGRAM_API}/file/bot${botToken}/${data.result.file_path}`);
  if (!fileRes.ok) {
    throw new Error(`Telegram file download failed: ${fileRes.status}`);
  }
  return Buffer.from(await fileRes.arrayBuffer());
}

export async function setTelegramWebhook(botToken, url, secretToken) {
  const res = await fetch(`${TELEGRAM_API}/bot${botToken}/setWebhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, secret_token: secretToken }),
  });
  return res.json();
}
