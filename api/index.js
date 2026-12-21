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
    --glow: #f5c84c;
  }
  @media (prefers-color-scheme: light) {
    :root {
      --bg: #f6f7f9;
      --fg: #1a1d21;
      --muted: #5b636d;
      --card: #ffffff;
      --border: #e2e5e9;
      --accent: #3a5ed8;
      --glow: #c7922b;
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
  .trace { display: flex; flex-direction: column; align-items: stretch; gap: 6px; margin: 12px 0 8px; }
  .trace-row { display: flex; gap: 6px; }
  .trace-row .trace-node { flex: 1; }
  .trace-node {
    text-align: center;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px 10px;
    font-size: 0.82rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: var(--muted);
    transition: color 0.15s ease, background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
  }
  .trace-node.active {
    color: #1a1406;
    background: var(--glow);
    border-color: var(--glow);
    box-shadow: 0 0 18px var(--glow);
  }
  #trace-log { color: var(--muted); font-size: 0.8rem; min-height: 1.2em; }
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

  <h2>Live trace</h2>
  <p class="lede">Pulses as real messages move through the pipeline. Nothing happening? No webhook traffic has hit since this page loaded.</p>
  <div class="trace">
    <div class="trace-node" data-stage="message.in">message.in</div>
    <div class="trace-row">
      <div class="trace-node" data-stage="text.read">text.read</div>
      <div class="trace-node" data-stage="voice.decode">voice.decode</div>
      <div class="trace-node" data-stage="photo.scan">photo.scan</div>
    </div>
    <div class="trace-node" data-stage="chat.context">chat.context</div>
    <div class="trace-node" data-stage="shop.match">shop.match</div>
    <div class="trace-node" data-stage="check.sure">check.sure</div>
    <div class="trace-row">
      <div class="trace-node" data-stage="reply.write">reply.write</div>
      <div class="trace-node" data-stage="ask.owner">ask.owner</div>
    </div>
    <div class="trace-node" data-stage="send">send</div>
  </div>
  <div id="trace-log"></div>

  <script>
    // On first load this replays whatever's still in the trace's 1-hour
    // window (up to 50 events) as a quick catch-up animation, then settles
    // into live polling.
    let lastAt = 0;
    const logEl = document.getElementById('trace-log');

    function pulse(stage, business, platform) {
      const el = document.querySelector('[data-stage="' + CSS.escape(stage) + '"]');
      if (!el) return;
      el.classList.add('active');
      setTimeout(function () { el.classList.remove('active'); }, 900);
      logEl.textContent = business + ' · ' + platform + ' · ' + stage;
    }

    async function poll() {
      try {
        const res = await fetch('/api/trace-events');
        const { events } = await res.json();
        const fresh = events.filter(function (e) { return e.at > lastAt; });
        fresh.forEach(function (e, i) {
          setTimeout(function () { pulse(e.stage, e.business, e.platform); }, i * 200);
        });
        if (events.length) {
          lastAt = Math.max.apply(null, events.map(function (e) { return e.at; }).concat(lastAt));
        }
      } catch {}
    }

    poll();
    setInterval(poll, 1500);
  </script>
</body>
</html>`);
}
