import { loadBusinesses } from "../lib/businesses.js";

export default async function handler(req, res) {
  let businesses = [];
  try {
    businesses = Object.entries(loadBusinesses()).map(([slug, b]) => ({ slug, label: b.label }));
  } catch (err) {
    res.status(500).send(`MetaTelegramBot is deployed, but config/businesses.json failed to load: ${err.message}`);
    return;
  }

  const rows = businesses.map((b) => `<li><strong>${b.label}</strong> (${b.slug})</li>`).join("\n");

  res.status(200).send(`<!doctype html>
<html>
<head><title>MetaTelegramBot</title></head>
<body style="font-family: sans-serif; max-width: 640px; margin: 40px auto; line-height: 1.5;">
  <h1>MetaTelegramBot</h1>
  <p>This is a backend webhook service — there's no customer-facing page here. It's running and config/businesses.json loaded correctly.</p>
  <h2>Configured businesses</h2>
  <ul>${rows}</ul>
  <h2>Webhook endpoints</h2>
  <ul>
    <li><code>POST /api/telegram/&lt;business-slug&gt;</code> — Telegram webhook, one per business</li>
    <li><code>GET/POST /api/meta-webhook</code> — WhatsApp/Messenger/Instagram webhook, shared across all businesses</li>
  </ul>
</body>
</html>`);
}
