import { loadBusinesses } from "../lib/businesses.js";
import { requireStatusAuth } from "../lib/auth.js";

const CHANNEL_ENV_KEYS = {
  telegram: (c) => c.telegram?.botTokenEnv,
  messenger: (c) => c.messenger?.pageAccessTokenEnv,
  instagram: (c) => c.instagram?.pageAccessTokenEnv,
  whatsapp: (c) => c.whatsapp?.accessTokenEnv,
};

function channelStatus(channels = {}) {
  return Object.entries(CHANNEL_ENV_KEYS).map(([platform, getEnvKey]) => {
    const envKey = getEnvKey(channels);
    return { platform, connected: Boolean(envKey && process.env[envKey]) };
  });
}

export default async function handler(req, res) {
  if (!requireStatusAuth(req, res)) return;

  let businesses = [];
  try {
    businesses = Object.entries(loadBusinesses()).map(([slug, b]) => ({
      slug,
      label: b.label,
      channels: channelStatus(b.channels),
    }));
  } catch (err) {
    res.status(500).send(`MetaTelegramBot is deployed, but config/businesses.json failed to load: ${err.message}`);
    return;
  }

  const businessCards = businesses
    .map(
      (b) => `<div class="card">
        <strong>${b.label}</strong> <span class="slug">(${b.slug})</span>
        <div class="badges">
          ${b.channels
            .map((c) => `<span class="badge ${c.connected ? "on" : "off"}">${c.platform}</span>`)
            .join("")}
        </div>
      </div>`
    )
    .join("\n");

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
    --on: #5fd080;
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
      --on: #1f8a4c;
    }
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    max-width: 1100px;
    margin: 40px auto;
    padding: 0 20px;
    line-height: 1.6;
    background: var(--bg);
    color: var(--fg);
  }
  h1 { margin-bottom: 4px; }
  h2 { color: var(--accent); font-size: 1rem; margin: 0 0 10px; }
  p.lede { color: var(--muted); }
  .layout { display: grid; grid-template-columns: 1fr 1.3fr 1fr; gap: 20px; align-items: start; margin-top: 24px; }
  @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
  .col { display: flex; flex-direction: column; gap: 16px; }
  .card, li {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 14px;
    list-style: none;
  }
  ul { padding: 0; margin: 0; }
  li { margin-bottom: 8px; }
  .slug, code { color: var(--muted); font-size: 0.85em; }
  code {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 1px 6px;
  }
  .badges { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
  .badge {
    font-size: 0.72rem;
    border-radius: 999px;
    padding: 2px 9px;
    border: 1px solid var(--border);
    color: var(--muted);
  }
  .badge.on { color: var(--on); border-color: var(--on); }
  .chat-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .chat-row + .chat-row { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border); }
  .chat-name { font-weight: 600; }
  .chat-meta { color: var(--muted); font-size: 0.75rem; white-space: nowrap; }
  .chat-stage { color: var(--muted); font-size: 0.78rem; margin-top: 2px; }
  #chats-empty { color: var(--muted); font-size: 0.85rem; font-style: italic; }
  .trace { display: flex; flex-direction: column; align-items: stretch; gap: 6px; }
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
    cursor: pointer;
    transition: color 0.15s ease, background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
  }
  .trace-node:hover { border-color: var(--accent); }
  .trace-node.active {
    color: #1a1406;
    background: var(--glow);
    border-color: var(--glow);
    box-shadow: 0 0 18px var(--glow);
  }
  .trace-node.selected { border-color: var(--accent); }
  #trace-log { color: var(--muted); font-size: 0.8rem; min-height: 1.2em; margin-top: 8px; }
  .inspector { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.85rem; }
  .inspector dt { color: var(--muted); font-size: 0.72rem; margin-top: 10px; }
  .inspector dt:first-child { margin-top: 0; }
  .inspector dd { margin: 2px 0 0; }
  .inspector .desc { color: var(--fg); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; line-height: 1.5; }
  .inspector .waiting { color: var(--muted); font-style: italic; }
</style>
</head>
<body>
  <h1>MetaTelegramBot</h1>
  <p class="lede">This is a backend webhook service — there's no customer-facing page here. It's running and config/businesses.json loaded correctly.</p>

  <div class="layout">
    <div class="col">
      <h2>Recent chats</h2>
      <div class="card" id="chats-card">
        <div id="chats-empty">No conversations yet.</div>
        <div id="chats-list"></div>
      </div>

      <h2 style="margin-top:8px;">Configured businesses</h2>
      ${businessCards}

      <h2 style="margin-top:8px;">Webhook endpoints</h2>
      <ul>
        <li><code>POST /api/telegram/&lt;business-slug&gt;</code> — Telegram webhook, one per business</li>
        <li><code>GET/POST /api/meta-webhook</code> — WhatsApp/Messenger/Instagram webhook, shared across all businesses</li>
      </ul>
    </div>

    <div class="col">
      <h2>Live trace</h2>
      <p class="lede" style="margin-top:-6px;font-size:0.85rem;">Pulses as real messages move through the pipeline.</p>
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
    </div>

    <div class="col">
      <h2>Node inspector</h2>
      <p class="lede" style="margin-top:-6px;font-size:0.85rem;">Click a node, or wait for live traffic.</p>
      <div class="card">
        <dl class="inspector" id="inspector">
          <dd class="waiting">waiting…</dd>
        </dl>
      </div>
    </div>
  </div>

  <script>
    // Grounded in the real pipeline (lib/pipeline.js, lib/catalogs.js,
    // lib/llm.js, lib/transcribe.js, lib/store.js, lib/telegram.js / meta.js)
    // — not decorative, this is what each stage actually does.
    var NODE_INFO = {
      'message.in': { in: 'telegram / messenger / instagram / whatsapp webhook', out: 'text.read, voice.decode, or photo.scan', desc: 'Webhook receives the raw platform update and dedupes it via claimEvent (lib/store.js).' },
      'text.read': { in: 'message.in', out: 'chat.context', desc: 'Customer typed text — passed through as-is.' },
      'voice.decode': { in: 'message.in', out: 'chat.context', desc: 'Voice note downloaded and transcribed via ElevenLabs Scribe (lib/transcribe.js).' },
      'photo.scan': { in: 'message.in', out: 'chat.context', desc: "Product photo described by Claude's vision call (lib/llm.js describeImage)." },
      'chat.context': { in: 'text.read / voice.decode / photo.scan', out: 'shop.match', desc: "Message appended to the customer's Redis-backed conversation history (lib/store.js appendHistory)." },
      'shop.match': { in: 'chat.context', out: 'check.sure', desc: "Query searched against the business's product catalog (lib/catalogs.js searchProducts)." },
      'check.sure': { in: 'shop.match', out: 'reply.write or ask.owner', desc: 'Claude drafts a reply with a 0-1 confidence score; below 0.6 routes to ask.owner instead of guessing.' },
      'reply.write': { in: 'check.sure (confident)', out: 'send', desc: 'Confident draft reply is sent straight to the customer.' },
      'ask.owner': { in: 'check.sure (low confidence)', out: 'send', desc: 'Reply is held; the owner is paged on Telegram instead of guessing.' },
      'send': { in: 'reply.write / ask.owner', out: 'customer', desc: 'Reply delivered back over the originating channel (lib/telegram.js / lib/meta.js).' },
    };

    // Customer names are attacker-controlled (set via their Telegram/Meta
    // profile) — always escape before inserting into the DOM via innerHTML.
    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    const inspectorEl = document.getElementById('inspector');
    const logEl = document.getElementById('trace-log');
    const chatsListEl = document.getElementById('chats-list');
    const chatsEmptyEl = document.getElementById('chats-empty');
    let lastAt = 0;
    let selectedEl = null;

    async function pollChats() {
      try {
        const res = await fetch('/api/chats');
        const { chats } = await res.json();
        chatsEmptyEl.style.display = chats.length ? 'none' : '';
        chatsListEl.innerHTML = chats
          .map(function (c) {
            const name = c.customerName ? escapeHtml(c.customerName) : 'Unknown customer';
            const ago = Math.max(0, Math.round((Date.now() - c.at) / 1000));
            const agoText = ago < 60 ? ago + 's ago' : ago < 3600 ? Math.round(ago / 60) + 'm ago' : Math.round(ago / 3600) + 'h ago';
            return '<div class="chat-row">' +
              '<div><div class="chat-name">' + name + '</div>' +
              '<div class="chat-stage">' + escapeHtml(c.business) + ' · ' + escapeHtml(c.platform) + ' · ' + escapeHtml(c.lastStage) + '</div></div>' +
              '<div class="chat-meta">' + agoText + '</div>' +
              '</div>';
          })
          .join('');
      } catch {}
    }

    function inspect(stage, detail) {
      const info = NODE_INFO[stage];
      if (!info) return;
      if (selectedEl) selectedEl.classList.remove('selected');
      selectedEl = document.querySelector('[data-stage="' + CSS.escape(stage) + '"]');
      if (selectedEl) selectedEl.classList.add('selected');
      inspectorEl.innerHTML =
        '<dt>node</dt><dd>' + stage + '</dd>' +
        '<dt>in</dt><dd>' + info.in + '</dd>' +
        '<dt>out</dt><dd>' + info.out + '</dd>' +
        '<dt>what it does</dt><dd class="desc">' + info.desc + '</dd>' +
        (detail ? '<dt>this message</dt><dd>' + detail + '</dd>' : '');
    }

    document.querySelectorAll('.trace-node').forEach(function (el) {
      el.addEventListener('click', function () { inspect(el.dataset.stage); });
    });

    function pulse(stage, business, platform, detail) {
      const el = document.querySelector('[data-stage="' + CSS.escape(stage) + '"]');
      if (el) {
        el.classList.add('active');
        setTimeout(function () { el.classList.remove('active'); }, 900);
      }
      logEl.textContent = business + ' · ' + platform + ' · ' + stage + (detail ? ' · ' + detail : '');
      inspect(stage, detail);
    }

    async function poll() {
      try {
        const res = await fetch('/api/trace-events');
        const { events } = await res.json();
        const fresh = events.filter(function (e) { return e.at > lastAt; });
        fresh.forEach(function (e, i) {
          setTimeout(function () { pulse(e.stage, e.business, e.platform, e.detail); }, i * 200);
        });
        if (events.length) {
          lastAt = Math.max.apply(null, events.map(function (e) { return e.at; }).concat(lastAt));
        }
      } catch {}
    }

    poll();
    pollChats();
    setInterval(poll, 1500);
    setInterval(pollChats, 3000);
  </script>
</body>
</html>`);
}
