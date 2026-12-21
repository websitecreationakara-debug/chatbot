# MetaTelegramBot

Multi-channel shop assistant for BOSBA Premium Foods, BOSBA Drink Snack, and Sora Sake. Listens on Telegram, WhatsApp, Messenger, and Instagram; transcribes voice notes; reads product photos; matches requests against each business's real product catalog; and escalates to the owner instead of guessing when it isn't confident.

## How it works

1. Each business has its own Telegram bot and its own Meta channels (WhatsApp/Messenger/Instagram), all mapped in `config/businesses.json` — this file is committed to the repo (it only holds labels, URLs, and platform IDs, never a secret value, just the *names* of the env vars that hold secrets), so editing it locally means committing and redeploying for the change to reach Vercel.
2. `api/telegram/[business].js` handles that business's Telegram webhook; `api/meta-webhook.js` handles all Meta events for all three businesses (Meta sends one subscription per App, so the handler looks up the business by the incoming Page/WABA/IG account id).
3. Both handlers hand the message to `lib/pipeline.js`, which: transcribes voice notes (`lib/transcribe.js`, ElevenLabs Scribe) or describes photos (`lib/llm.js`), searches the business's product catalog (`lib/catalogs.js`), drafts a reply (`lib/llm.js`), and either sends it or — if confidence is low — holds the reply and notifies the owner over Telegram instead of guessing.
4. Conversation history, webhook idempotency, and pending-escalation state all live in Upstash Redis (`lib/store.js`), TTL'd so nothing grows unbounded.

## One-time setup

1. `cp .env.example .env`. (`config/businesses.json` is already in the repo with placeholder values — edit it directly.)
2. For each business, create a Telegram bot via @BotFather and put its token in the matching `TELEGRAM_BOT_TOKEN_<BUSINESS>` env var. Pick any secret string for `TELEGRAM_WEBHOOK_SECRET_<BUSINESS>`.
3. Set `KV_REST_API_URL` / `KV_REST_API_TOKEN` (Upstash Redis via Vercel KV) and `ELEVENLABS_API_KEY`.
4. Set `GEMINI_API_KEY` (from [Google AI Studio](https://aistudio.google.com/), free tier). `lib/llm.js` calls Gemini's Interactions API directly (raw `fetch`, no SDK) using `gemini-3.5-flash-lite` — free-tier eligible and Gemini's cheapest current model; bump the `MODEL` constant if replies need to get smarter.
5. In `config/businesses.json`, fill in each business's deployed product-API `baseUrl` and set the matching API secret env var (`BOSBA_PREMIUM_FOODS_STOCK_SYNC_SECRET`, `BOSBA_DRINK_SNACK_PRODUCTS_API_KEY`, `SORA_SAKE_PRODUCTS_API_KEY`) to that site's real secret. Confirm the auth header format matches what each site's API actually expects (`lib/catalogs.js` sends `Bearer <secret>` by default).
6. Deploy to Vercel (`vercel deploy --prod`), set `WEBHOOK_BASE_URL` to the deployed URL, and copy all the above env vars into the Vercel project settings.
7. Per business, run `npm run register-telegram-webhook -- <business-slug>` (e.g. `bosba-premium-foods`, `bosba-drink-snack`, `sora-sake`).
8. For Meta: create one Meta App covering all three businesses, set `META_APP_SECRET` and a `META_VERIFY_TOKEN` of your choosing, point the app's webhook at `<WEBHOOK_BASE_URL>/api/meta-webhook` (Meta will call it with a GET challenge first), and subscribe to `messages` for WhatsApp and Messenger/Instagram. Fill in each business's `pageId` / `igAccountId` / `phoneNumberId` in `config/businesses.json` and the matching access-token env vars.
9. To find an owner's Telegram `chat_id` for escalations: have the owner message that business's bot directly, then run `npm run get-chat-id -- <business-slug>` and put the printed `chat_id` into `OWNER_TELEGRAM_CHAT_ID_<BUSINESS>`.

## Scripts

- `npm run register-telegram-webhook -- <business-slug>` — registers that business's Telegram webhook with `setWebhook`.
- `npm run get-chat-id -- <business-slug>` — lists recent chats that business's bot has seen, to find the owner's `chat_id`.

## Notes / open items

- `lib/llm.js` calls Claude (`claude-haiku-4-5`) directly via `fetch` for both `describeImage()` (vision, for photo matching) and `draftReply()` (uses `output_config.format` with a JSON schema so the response includes a numeric `confidence` alongside the reply text — no tool-use round trip needed).
- `lib/catalogs.js` is one generic adapter driven by `config/businesses.json`'s `productsApi` block, since all three sites share the same product-search contract. Verify the exact response shape and auth header against each site's real deployed endpoint before going live.
- Meta webhook processing currently awaits the whole pipeline inline before returning 200; if replies start feeling slow under load, split receipt (ack immediately) from processing.
