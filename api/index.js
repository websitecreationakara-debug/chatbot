import { loadBusinesses } from "../lib/businesses.js";

export default async function handler(req, res) {
  let businesses = [];
  try {
    businesses = Object.entries(loadBusinesses()).map(([slug, b]) => ({ slug, label: b.label }));
  } catch (err) {
    res.status(500).send(`MetaTelegramBot is deployed, but config/businesses.json failed to load: ${err.message}`);
    return;
  }

  const rows = businesses.map((b) => `<li><strong>${b.label}</strong> <span class="slug">(${b.slug})</span></li>`).join("\n");

  res.status(200).send(`<!doctype html>
<html>
<head>
<title>MetaTelegramBot</title>
<style>
  :root {
    color-scheme: dark light;
    --bg: #0b0d10;
    --fg: #e6e8eb;
    --muted: #9aa3ad;
    --card: #15181c;
    --border: #2a2f36;
    --accent: #7aa2ff;
  }
  @media (prefers-color-scheme: light) {
    :root {
      --bg: #f6f7f9;
      --fg: #1a1d21;
      --muted: #5b636d;
      --card: #ffffff;
      --border: #e2e5e9;
      --accent: #3a5ed8;
    }
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    max-width: 640px;
    margin: 40px auto;
    padding: 0 20px;
    line-height: 1.6;
    background: var(--bg);
    color: var(--fg);
  }
  h1 { margin-bottom: 4px; }
  h2 { color: var(--accent); font-size: 1.05rem; margin-top: 32px; }
  p.lede { color: var(--muted); }
  ul { list-style: none; padding: 0; margin: 0; }
  li {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 14px;
    margin-bottom: 8px;
  }
  .slug, code { color: var(--muted); font-size: 0.9em; }
  code {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 1px 6px;
  }
</style>
</head>
<body>
  <h1>MetaTelegramBot</h1>
  <p class="lede">This is a backend webhook service — there's no customer-facing page here. It's running and config/businesses.json loaded correctly.</p>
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
