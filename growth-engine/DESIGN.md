# Growth Engine: Design

*One engine that finds customers, captures them, replies instantly, follows them up and brings them back, for any business. We sell it as a managed service, we use it ourselves ("tenant zero"), and any of our other apps can plug into it.*

---

## Contents

| # | Section |
|---|---|
| 1 | What the engine is |
| 2 | Principles |
| 3 | Modules |
| 4 | How it all flows |
| 5 | Connecting other apps |
| 6 | Tenants and rulebooks |
| 7 | Data model |
| 8 | Open-source tools (full list) |
| 9 | Folder layout |
| 10 | Packages we sell |
| 11 | Compliance built in |
| 12 | Build order and status |
| 13 | AI sales agent |
| 14 | Safety modes: test, shadow, live |
| 15 | AI providers and using existing subscriptions |
| 16 | Email operations |
| 17 | Reddit and social |
| 18 | Monitoring and autonomy levels |
| 19 | Traffic: steady, bursts, local ad network |
| 20 | Paid ads: connector and automatic campaigns |
| 21 | Free-tier hosting plan (Cloudflare first) |
| 22 | Agent roles and website-built demos |
| 23 | Bookings: one calendar for every channel |
| 24 | AI staff roster (to discuss) |
| 25 | Real-model test results |
| 26 | Models |
| 27 | Abuse protection |
| 28 | Menus, prices, FAQs, policies, billing |
| 29 | Payments |
| 30 | Booking confirmations, cancellations, memory, conversion |

---

## 1. What the engine is

This section says what we are building and who it serves.

| | |
|---|---|
| **What** | A multi-client ("multi-tenant") engine with fixed machinery and a rulebook per client |
| **For clients** | Clinics, salons, trades, cafes, restaurants, e-commerce, apps. Each gets its own rulebook. |
| **For us** | Tenant zero: the lead finder plus outreach, run on the same engine |
| **For our other apps** | Any app connects through the API, sends events and receives webhooks (Section 5) |
| **Cost to run** | $0 to start (open source plus free tiers). Paid ad spend is optional and comes from the client's budget. |

---

## 2. Principles

These rules keep the engine reliable and safe. Every module follows them.

1. **Fixed rules, not AI guesses.** States, timers and sends follow the rulebook.
2. **AI only drafts.** A person approves anything public, including posts, replies and new ad campaigns.
3. **Rules are separate from machinery.** A new client or business type is a new rulebook, never new code.
4. **Every row has a tenant.** One client can never see another client's data.
5. **Owned data.** Every visitor from every channel, paid or free, ends up in the client's own database with consent.
6. **API first.** Everything the admin screen can do, an app can do through the API.

---

## 3. Modules

This is the full list of modules. Section 12 shows the build order.

| # | Module | What it does |
|---|---|---|
| M1 | **Core** | Tenants, rulebooks, contacts, events, state machine, timers |
| M2 | **Capture** | Forms, QR scans, chat, bookings, ad lead forms, and app events go in under a tenant |
| M3 | **Instant reply** | Replies within seconds by email (SMS and Messenger as add-ons) and alerts the business |
| M4 | **Follow-up** | Cancellable nudges, reminders, thank-you messages, review requests, recalls |
| M5 | **Lead finder** | Our current engine: collect, check, verify, score, drafts, sheet (`lead-engine/`) |
| M6 | **Steady traffic** | Local landing pages, Google profile help, QR pages, referral links, "Powered by" links |
| M7 | **Bursts** | One-click campaigns: page, tracked links, referral contest, drafted posts, report |
| M8 | **Local ad network** | Clients show each other's offers to opted-in customers, balanced and tracked |
| M9 | **Intent radar** | Watches RSS feeds, forums and Q&A sites, drafts helpful replies for a person to post |
| M10 | **Paid connector** | Meta, Google and TikTok lead forms in, conversions back, audience sync |
| M11 | **Auto campaigns** | Drafts, previews, launches (paused until approved), optimises within a hard budget cap |
| M12 | **AI helper** | Draft-only: replies, posts, ad text, chat answers |
| M13 | **Chat and phone** | The AI receptionist (`ai-receptionist/`) as a capture channel. Phone is an add-on. |
| M14 | **Reports** | Per tenant: enquiries, bookings, reviews, cost per booking, best sources |
| M15 | **Connect** | API keys, inbound events, outbound webhooks and an SDK for our other apps |
| M16 | **AI sales agent** | Talks to customers end to end and books them, within hard limits (Section 13) |
| M17 | **Email operations** | Sending, warm-up, receiving, reply sorting, auto-replies (Section 16) |
| M18 | **Monitoring** | Dashboard, daily summary, approvals, spot checks, kill switch (Section 18) |
| M21 | **Bookings** | One calendar: online, AI agent, phone, walk-ins, manual and external, with no double-booking (Section 23) |
| M20 | **Website-built demos** | Builds each business's own receptionist from its public website, with a demo chat page (Section 22) |
| M19 | **Subscription bridge** | Lets clients use their ChatGPT or Claude plan through connectors (Section 15) |

---

## 4. How it all flows

This shows how traffic turns into owned, recirculated contacts.

```
 TRAFFIC  (M5 lead finder, M6 pages/QR/referrals, M7 bursts, M8 ad network,
           M9 radar, M10/M11 paid ads, M13 chat/phone, your other apps)
     |
     v
 CAPTURE (M2)  ->  contact saved under tenant_id, with source and consent
     |
     v
 CORE (M1): event -> rulebook -> state change -> actions + timers
     |
     +--> INSTANT REPLY (M3) within seconds, business alerted
     +--> FOLLOW-UP (M4) nudges cancelled automatically when the contact moves on
     +--> WEBHOOKS OUT (M15) to any connected app
     |
     v
 RECIRCULATE: customer list, referrals, ad network, recalls  ->  back to TRAFFIC for $0
     |
     v
 REPORTS (M14), results sent back to ad platforms (M10)
```

---

## 5. Connecting other apps

Any of our apps, or a client's app, can connect to the engine. Every connection uses the same four parts.

| Part | How it works |
|---|---|
| **API key per app** | Each tenant can create keys (`ge_...`). A key belongs to one tenant, so an app only ever sees its own tenant's data. |
| **Events in** | `POST /v1/events` with `{ type, contact, data }`, e.g. `user.signed_up`, `order.paid`, `booking.completed`. The rulebook decides what happens. |
| **Contacts API** | `GET/POST /v1/contacts`, so apps can read and update contacts and states |
| **Webhooks out** | The engine sends signed events (`contact.state_changed`, `message.sent`, `lead.captured`) to URLs the app registers. Each is signed with HMAC-SHA256 in the `x-engine-signature` header. |
| **SDK** | A tiny JS client (`sdk/engine.js`): `engine.track("order.paid", { email })` |
| **No-code** | Activepieces or n8n-style tools can call the same API |

**Example: one of your apps sends a sign-up**
```bash
curl -X POST https://engine.example/v1/events \
  -H "authorization: Bearer ge_xxx" -H "content-type: application/json" \
  -d '{"type":"user.signed_up","contact":{"email":"sam@example.com","name":"Sam"}}'
```
The rulebook then sends a welcome email, starts a 24-hour "no activity" nudge, cancels it if `user.activated` arrives, and posts `contact.state_changed` back to the app.

---

## 6. Tenants and rulebooks

Each client is a tenant with one rulebook file. This is the only thing that changes between clients.

```yaml
tenant: hamilton-physio
name: Hamilton Physio
niche: clinic
notify: { email: frontdesk@example.com }
states: [captured, engaged, booked, completed, reviewed, lost]
templates:
  instant_reply: { subject: "Thanks {{name}}, here are our next times", body: "..." }
events:
  form.submitted:
    - set_state: captured
    - send: instant_reply
    - notify: "New enquiry from {{name}}"
    - schedule: { template: nudge, after: 24h, cancel_if_state: [booked, completed] }
  booking.completed:
    - set_state: completed
    - schedule: { template: review_request, after: 4h }
    - schedule: { template: recall, after: 180d }
compliance: { consent_required: true }
```

Rulebooks are validated (Zod) when loaded, so a mistake stops at load time instead of breaking a live client.

---

## 7. Data model

These are the core tables. Every table has `tenant_id`.

| Table | Holds |
|---|---|
| `tenants` | id, name, rulebook |
| `api_keys` | key hash, tenant, label (one per connected app) |
| `contacts` | email, phone, name, state, source, consent, data |
| `events` | everything that happened, in order (the audit trail) |
| `jobs` | scheduled sends with run time, status and cancel rules |
| `messages` | every message sent, by channel |
| `webhooks` | URLs that apps registered, with secrets |

Development uses SQLite (built into Node). Production uses Postgres with row-level security. The schema is the same.

---

## 8. Open-source tools (full list)

These are all the tools used to build and ship the engine end to end. **Status:** "Used" means it's in the code now. "Planned" means it comes in a later phase.

### 8.1 Core and API
| Tool | Purpose | Link | Licence | Status |
|---|---|---|---|---|
| Node.js | Runtime | https://github.com/nodejs/node | MIT | Used |
| Hono | API and webhook server | https://github.com/honojs/hono | MIT | Used |
| @hono/node-server | Runs Hono on Node | https://github.com/honojs/node-server | MIT | Used |
| Zod | Validates rulebooks and API input | https://github.com/colinhacks/zod | MIT | Used |
| yaml | Reads rulebook files | https://github.com/eemeli/yaml | ISC | Used |
| SQLite (node:sqlite) | Development database | https://sqlite.org | Public domain | Used |
| PostgreSQL | Production database with row-level security | https://github.com/postgres/postgres | PostgreSQL | Planned |
| Graphile Worker | Postgres-backed timers and jobs in production | https://github.com/graphile/worker | MIT | Planned |
| XState | Visual, testable state machines for complex flows | https://github.com/statelyai/xstate | MIT | Planned |

### 8.2 Messaging and approvals
| Tool | Purpose | Link | Licence | Status |
|---|---|---|---|---|
| Nodemailer | Sends email over SMTP (Brevo/Resend free tiers) | https://github.com/nodemailer/nodemailer | MIT-0 | Used |
| MJML | Email layouts that work in every inbox | https://github.com/mjmlio/mjml | MIT | Planned |
| listmonk | Newsletters and large lists | https://github.com/knadh/listmonk | AGPL-3.0 (run as a separate service) | Planned |
| grammY | Telegram bot for approvals and alerts | https://github.com/grammyjs/grammY | MIT | Planned |
| Cal.com | Booking pages | https://github.com/calcom/cal.com | AGPL-3.0 (run as a separate service) | Planned |

### 8.3 Traffic
| Tool | Purpose | Link | Licence | Status |
|---|---|---|---|---|
| Astro | Landing pages, QR pages, campaign pages | https://github.com/withastro/astro | MIT | Planned |
| node-qrcode | QR codes | https://github.com/soldair/node-qrcode | MIT | Planned |
| Satori | Ad and social images from templates | https://github.com/vercel/satori | MPL-2.0 | Planned |
| FFmpeg | Short vertical videos | https://github.com/FFmpeg/FFmpeg | LGPL/GPL (run as a tool) | Planned |
| rss-parser | Intent radar feeds | https://github.com/rbren/rss-parser | MIT | Planned |

### 8.4 Lead finder (built, in `lead-engine/`)
| Tool | Purpose | Link | Licence | Status |
|---|---|---|---|---|
| OpenStreetMap / Overpass | Business data | https://wiki.openstreetmap.org/wiki/Overpass_API | ODbL | Used |
| Overture Maps + overturemaps CLI | Business data with websites and phones | https://github.com/OvertureMaps/overturemaps-py | CDLA-Permissive-2.0 / MIT | Used |
| Nominatim | Suburbs and postcodes | https://github.com/osm-search/Nominatim | GPL (we use the public service) | Used |
| httpx | Website live checks and tech detection | https://github.com/projectdiscovery/httpx | MIT | Used |
| openpyxl | Spreadsheet output | https://foss.heptapod.net/openpyxl/openpyxl | MIT | Used |

### 8.5 Paid ad connectors
| Tool | Purpose | Link | Licence | Status |
|---|---|---|---|---|
| Meta Business SDK | Lead ads, Conversions API, campaigns | https://github.com/facebook/facebook-nodejs-business-sdk | Facebook Platform licence | Planned |
| google-ads-api | Google Ads campaigns and conversions | https://github.com/Opteo/google-ads-api | MIT | Planned |
| TikTok Business API SDK | TikTok leads and campaigns | https://github.com/tiktok/tiktok-business-api-sdk | MIT | Planned |

### 8.6 AI helper
| Tool | Purpose | Link | Licence | Status |
|---|---|---|---|---|
| Ollama | Local AI drafting at $0 | https://github.com/ollama/ollama | MIT | Planned |
| Cloudflare Workers AI | Free-tier hosted AI | https://developers.cloudflare.com/workers-ai/ | Service (free tier) | Planned |

### 8.6b Agent, email and connectors (added)
| Tool | Purpose | Link | Licence | Status |
|---|---|---|---|---|
| Built-in provider adapter (`src/ai.js`) | One interface over the OpenAI-compatible APIs (Workers AI, Gemini, OpenAI, Groq, OpenRouter, Ollama) + Anthropic | this repo | Ours | Used |
| Vercel AI SDK | Optional richer adapter with tool calling | https://github.com/vercel/ai | Apache-2.0 | Planned |
| Cloudflare AI Gateway | Free AI logging, caching, fallbacks | https://developers.cloudflare.com/ai-gateway/ | Free tier | Planned |
| MCP TypeScript SDK | Engine connector for Claude and ChatGPT (subscription bridge) | https://github.com/modelcontextprotocol/typescript-sdk | MIT | Planned |
| Cloudflare Agents SDK | Agents and MCP on Workers | https://github.com/cloudflare/agents | MIT | Planned |
| Wrangler | Deploys to Cloudflare | https://github.com/cloudflare/workers-sdk | MIT / Apache-2.0 | Planned |
| ImapFlow | Reading inboxes | https://github.com/postalsys/imapflow | MIT | Planned |
| mailparser / postal-mime | Parsing incoming email (Node / Workers) | https://github.com/nodemailer/mailparser / https://github.com/postalsys/postal-mime | MIT | Planned |

### 8.7 Tracking, admin and ops
| Tool | Purpose | Link | Licence | Status |
|---|---|---|---|---|
| Umami | Page analytics | https://github.com/umami-software/umami | MIT | Planned |
| PostHog | Funnels and attribution | https://github.com/PostHog/posthog | MIT | Planned |
| Twenty | CRM screen for clients | https://github.com/twentyhq/twenty | AGPL-3.0 (separate service) | Planned |
| Activepieces | No-code connections to other apps | https://github.com/activepieces/activepieces | MIT (community) | Planned |
| Uptime Kuma | Uptime alerts | https://github.com/louislam/uptime-kuma | MIT | Planned |
| Docker + Compose | Packaging and deploy | https://github.com/docker/compose | Apache-2.0 | Planned |
| Caddy | HTTPS web server | https://github.com/caddyserver/caddy | Apache-2.0 | Planned |
| GitHub Actions | Tests and deploy | https://github.com/features/actions | Free tier | Planned |

**On AGPL tools** (listmonk, Cal.com, Twenty): we run them **unchanged as separate services** and talk to them over their APIs. That keeps our engine code private. If we change their code and offer it to clients, we must publish those changes.

**Hosting at $0:** Oracle Cloud Always Free VM (https://www.oracle.com/cloud/free/) for the engine, and Cloudflare Pages (https://pages.cloudflare.com) for pages.

---

## 9. Folder layout

This is the repository layout as built so far, plus what's planned.

```
growth-engine/
  DESIGN.md            this document
  src/
    server.js          Hono API: events, contacts, keys, webhooks, forms
    db.js              schema + queries (SQLite now, Postgres later)
    rules.js           loads and validates rulebooks, runs actions
    jobs.js            timers: scheduled sends, cancel rules
    channels.js        email (Nodemailer), log channel for testing
    webhooks.js        signed outgoing webhooks
    mode.js            test / shadow / live safety switch
    ai.js              multi-provider AI with fallback and logging
    agent.js           AI sales agent with hard limits
    simulate.js        simulated customers
  sdk/engine.js        tiny client for our other apps
  tenants/
    _us.yaml           tenant zero (our outreach)
    demo-physio.yaml   example clinic rulebook
    demo-barber.yaml   example barber rulebook with the AI agent on
  test/e2e.js          end-to-end test (core)
  test/agent.js        agent test with simulated customers
lead-engine/           M5 (already built)
ai-receptionist/       M13 (already built)
```

---

## 10. Packages we sell

This maps the modules to what clients buy.

| Package | Modules | For |
|---|---|---|
| Starter | M1–M4 | Any booking business |
| Growth | Starter + M4 reviews and recalls + M6 + M14 | Clinics, salons, trades |
| Full engine | Growth + M7, M8, M9, M12, M13 | Businesses that want to grow fast |
| Paid boost | M10 + M11 (client pays ad spend) | Clients ready to spend on ads |
| Lead finder | M5 | Clients who sell to other businesses |
| Connect | M15 | App builders and clients with their own software |

---

## 11. Compliance built in

These are handled by the engine, not left to memory.

| Rule | How the engine handles it |
|---|---|
| Spam Act 2003 | A consent flag on every contact. Promotions only go to people who consented. Every email has an unsubscribe link. |
| Privacy Act | Data is kept per tenant and can be exported or deleted on request |
| Google and ACCC review rules | Review requests go to every customer the same way, with no rewards |
| AHPRA (clinics) | Clinic templates contain no testimonials, and no health details go to ad platforms |
| Ad platforms | Contacts are hashed before upload, campaigns start paused, and the budget cap is hard |
| Social platforms | The engine drafts posts and a person publishes them |

---

## 12. Build order and status

| Phase | Build | Status |
|---|---|---|
| 0 | Lead finder (M5) | **Done** |
| 1 | Core + capture + instant reply + follow-ups + connect (M1–M4, M15) | **Built, tested (test/e2e.js, 12 checks)** |
| 1b | AI sales agent, safety modes, multi-provider AI, simulated customers, summary (M16, M18 partial) | **Built, tested with offline mock AI (test/agent.js, 8 checks)** |
| 2 | Email operations in test mode: inbox reading, reply sorting, warm-up rules (M17) | Next |
| 2b | Real AI check: simulations and website-built demos on Workers AI (Llama 3.3 70B, free tier) | **Done.** 2 of 2 bookable customers booked into the real calendar; health, complaint and unknown-price questions handed over |
| 2c | Tenant zero outreach | **Only after the product is ready and you switch it on** |
| 3 | Admin screen + Telegram approvals | Planned |
| 4 | Pages, QR and referral links (M6) and bursts (M7) | Planned |
| 5 | Local ad network (M8) and intent radar (M9) | Planned |
| 6 | Paid connector and auto campaigns (M10, M11) | Planned |
| 7 | Postgres, Graphile Worker, Docker deploy on Oracle Free | Planned |

---

## 13. AI sales agent

This section covers the agent that talks to customers directly. It's built inside the engine now, and your other apps' agents connect to it later through the API.

| Part | How it works |
|---|---|
| **Where messages come from** | Website chat (`POST /c/:tenant`), apps (`POST /v1/messages`), and later email replies and SMS |
| **What the agent knows** | The client's rulebook: business facts, prices, free times, goal, tone, and the conversation history |
| **What it can do** | Reply, offer times, book, send a link, hand over to a human |
| **How a decision is made** | The AI suggests a reply, an action and a confidence score. The **engine** decides whether it goes out. |
| **Hard limits (code, not prompt)** | Clinics: any health or symptom question goes to a human. All clients: complaints, refunds and legal questions go to a human. The AI must say it's an AI when asked. There's a maximum number of turns. |
| **Per-client limits** | Each action has an autonomy level and a minimum confidence (Section 18) |
| **Booking** | A confirmed booking fires `booking.created`, so the normal rulebook flow runs (confirmation, reminders, thank-you, recall) |
| **Simulated customers** | Personas (ready, sceptic, clinical, ghost, angry) talk to the agent so it can be scored without contacting anyone: `node src/simulate.js demo-barber` |

**Per business type:**

| Client | AI end to end | Always a human |
|---|---|---|
| Barber or salon | Questions, booking, rebooking | Complaints, refunds |
| Restaurant | Bookings, hours, menu | Large events, complaints |
| Clinic | Admin questions, fees, booking | Any health question |
| Trades | Quote requests, availability, callback booking | Final quotes |
| Our own sales (B2B) | Demo link, answers, booking the call | Custom pricing, contracts |

**Connecting your other apps' agents later:** they call `POST /v1/messages` to hand over a conversation, or they take over by subscribing to `contact.state_changed` and `agent.handover` webhooks.

---

## 14. Safety modes: test, shadow, live

The engine is **locked in test mode** until you deliberately switch it on. No outreach goes out before the product is ready.

| Mode | What happens |
|---|---|
| **Test** (default) | Nothing leaves the engine. Messages are stored as "test (not sent)". Simulated customers reply. |
| **Shadow** | The agent drafts replies to real incoming messages, but only you see them |
| **Live** | Real sending, with caps |

**To go live, all three are needed:** `ENGINE_MODE=live`, `ENGINE_LIVE_CONFIRM="I understand real messages will be sent"`, and `mode: live` in that client's rulebook. If any one is missing, the engine stays in test mode. This is checked in code (`src/mode.js`) and covered by a test.

---

## 15. AI providers and using existing subscriptions

**Goal:** clients shouldn't pay more than they already pay for AI.

### 15.1 What I checked
| Option | Can it power the engine? | Notes |
|---|---|---|
| **"Sign in with ChatGPT"** (OpenAI) | **Yes, for approved apps.** OpenAI now lets Plus and Pro users use their ChatGPT plan inside participating third-party apps, with usage counting against their plan. | We'd need to apply and be accepted as a participating app. Each app has a weekly usage cap, and use stops at the limit rather than billing more. Source: https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites |
| **Claude connectors (MCP)** | **Yes, for work done inside Claude.** Claude Free, Pro, Max, Team and Enterprise users can add a custom connector (remote MCP server). Claude then uses the engine's tools with their own plan. | Good for the client's back office ("reply to today's leads", "show who's waiting"). It doesn't run 24/7 by itself for live customer chat. Source: https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp |
| **ChatGPT connectors (MCP)** | **Partly.** Custom MCP connectors are available, but write actions depend on the plan (fuller on Business and Enterprise). | Check the current OpenAI help pages before relying on this |
| **Gemini** | Not confirmed | Gemini API free tier covers the automated side at $0 |
| Logging in to a consumer chat account with a script | **No** | Breaks the terms and gets the account banned |
| **API keys** (OpenAI, Anthropic, Gemini, Groq, OpenRouter) | **Yes** | Pay-as-you-go, often cents a day at this volume |
| **Free tiers** (Workers AI, Gemini API, Groq) | **Yes, $0** | Our default |
| **Local** (Ollama) | **Yes, $0** | On the client's own machine |

### 15.2 How the engine uses them
| Job | Best source |
|---|---|
| **24/7 customer-facing agent** (automatic) | Free tiers by default (Workers AI, then Gemini), or the client's API key, or "Sign in with ChatGPT" once we're an approved app |
| **Back office with the client** (they ask, the AI does it) | **Their existing subscription** through our MCP connector in Claude or ChatGPT, at no extra cost |

So most clients pay **nothing extra**: the free tiers run the automatic agent, and their own subscription powers the back-office work through the connector.

### 15.3 What's built
- `src/ai.js`: one interface. The order is the client's provider, then Workers AI, then Gemini, then **pause and hold for you** (never sent unchecked).
- Providers supported: Workers AI, Gemini, OpenAI, Anthropic, Groq, OpenRouter and Ollama.
- Every AI call is logged with provider, speed and errors.
- Rulebook: `ai: { provider, model, key_env, fallback }`

### 15.4 To build (M19, subscription bridge)
- **An MCP server for the engine** exposing tools like `list_waiting`, `get_conversation`, `send_reply` (it still obeys the safety modes) and `stats`. Open source: MCP TypeScript SDK (https://github.com/modelcontextprotocol/typescript-sdk, MIT). On Workers: Cloudflare Agents SDK (https://github.com/cloudflare/agents, MIT).
- **Apply for "Sign in with ChatGPT"** once the product is live.

---

## 16. Email operations

This section covers fully automated email, with the AI doing the routine work.

| Step | What the engine does | Automated? |
|---|---|---|
| Sending | Small daily batches, spaced out, personalised | Yes |
| Warm-up | Starts at ~20 a day per inbox and grows over weeks | Yes |
| Deliverability | SPF, DKIM and DMARC, bounce tracking, bad addresses removed | Yes, after setup |
| Receiving | Cloudflare Email Routing to a Worker (free), or IMAP | Yes |
| Sorting replies | AI labels: interested, question, not now, unsubscribe, out of office, bounce | AI, monitored |
| Acting | Unsubscribe honoured instantly, out-of-office replies rescheduled, "not now" leads reminded in 3 months, follow-ups stopped on any reply | Yes |
| Answering | The sales agent (Section 13) replies within its limits | AI + limits |

**Tools:** Nodemailer, ImapFlow (https://github.com/postalsys/imapflow, MIT), mailparser (https://github.com/nodemailer/mailparser, MIT), postal-mime for Workers (https://github.com/postalsys/postal-mime, MIT), and a Brevo or Resend free tier. **You need** a separate outreach domain (about $15–20 a year) before anything goes live.

---

## 17. Reddit and social

This section covers what the engine automates on social platforms, and what stays manual.

| Step | Automated? |
|---|---|
| Watching Reddit, forums and RSS feeds for "can anyone recommend" posts | Yes (official API and RSS) |
| Scoring relevance and drafting a helpful reply that follows each subreddit's rules | AI |
| Sending you the draft with Approve / Edit / Skip (Telegram) | Yes |
| **Posting replies on Reddit, Facebook groups and similar** | **You, one tap.** These platforms ban automated promotional posting. |
| Posting to your **own** pages on a schedule (Facebook page, LinkedIn page, YouTube) | Yes, through official APIs |
| Tracking which posts brought leads | Yes |

**Tools:** rss-parser, Reddit's official API (within its terms), grammY (Telegram).

---

## 18. Monitoring and autonomy levels

This section covers how you stay in control while the AI does the work.

| Level | Meaning | Example |
|---|---|---|
| `auto` | AI acts, logged | Answering questions, offering times |
| `auto_with_limits` | AI acts only above the confidence threshold, otherwise asks you | Booking |
| `approve` | AI drafts, you approve | Pricing exceptions, Reddit replies, new ad campaigns |
| `never` | Blocked | Anything the client rules out |

**Monitoring (built: `GET /v1/agent/summary`):** mode, decisions (sent, held, handed over, blocked), actions, **waiting for you**, handovers, AI usage by provider, and a random **spot check** of sent replies.

**To build:** the Telegram daily summary and approval buttons, a kill switch command, and an automatic pause when bounces, complaints or errors rise.

---

## 19. Traffic: steady, bursts, local ad network

This section summarises the traffic modules (M6–M9) agreed in discussion.

| Type | Methods | Speed |
|---|---|---|
| **Steady** | Local service and suburb pages (quality over count), Google Business Profile reviews (asking everyone the same way), QR pages, referral links, "Powered by" links, recalls | Weeks to months, compounding |
| **Bursts** | Customer-list campaigns, referral contests, partner swaps, local Facebook groups, giveaways (NSW trade promotion rules), creators (labelled), local media, events, launch sites | Days |
| **Local ad network** | Clients show each other's offers to opted-in customers, matched by suburb and type, balanced and tracked. It grows with every client. | Same day, once there are enough clients |

The **campaign module** builds the page, tracked links, QR codes and referral links, and drafts the posts and pitches for a person to send. It also reports per channel.

---

## 20. Paid ads: connector and automatic campaigns

This section covers paid ads, which are optional and paid from the client's budget. Connecting costs nothing.

| Part | What it does |
|---|---|
| **Rent once, own forever** | Ad leads land in the client's own database with consent, then get recirculated for free |
| **Connector (M10)** | Meta, Google and TikTok lead forms in, bookings reported back (Conversions API, offline conversions), opted-in audiences synced (hashed) |
| **Automatic campaigns (M11)** | Drafts ad text and images, sets targeting, previews to you, launches **paused until approved**, optimises for bookings, and stops at a hard budget cap or a cost-per-booking limit |
| **Rules** | No health details sent to ad platforms, AHPRA-safe clinic ads, and the client owns the ad account |

---

## 21. Free-tier hosting plan (Cloudflare first)

This section is the $0 setup until clients pay.

| Need | Free option |
|---|---|
| API and agent | Cloudflare Workers (free tier) running the same Hono app |
| Database | Cloudflare D1 (SQLite, free tier). Same schema as `src/db.js`. |
| Timers | Workers Cron Triggers + D1 jobs table (Durable Object alarms later) |
| AI | Workers AI free allowance, then Gemini API free tier |
| AI logging and fallbacks | Cloudflare AI Gateway (free) |
| Email in | Cloudflare Email Routing to a Worker |
| Email out | Brevo (300 a day) or Resend free tier |
| Pages | Cloudflare Pages |
| Approvals and alerts | Telegram bot |
| Backup option | Oracle Cloud Always Free VM running the Node version |

The code runs on Node today, so it's testable here. Hono runs on both Node and Workers, so the move to Workers needs only a D1 adapter for `src/db.js` and a cron entry point.

---

## 22. Agent roles and website-built demos

### 22.1 Many agents per business
The sales agent was one example. Each rulebook can run several agents, each starting from a preset and overriding any field:

```yaml
agents:
  receptionist: { preset: receptionist, facts: "..." }   # answers questions, books
  sales:        { preset: sales, facts: "..." }          # converts enquiries
  support:      { preset: support, facts: "..." }        # solves problems or hands over
```
Messages pick an agent with `"agent": "receptionist"`. The default is the first one. Presets live in `src/agents.js`. Your other app's agents plug in later as more presets, or as external agents through the API.

### 22.2 Receptionist (booking agent)
| Rule | Enforced by |
|---|---|
| Answers only from the business's facts. Anything else goes to the team. | Prompt + grounding |
| Sends the business's own online booking link when it has one (Timely, Fresha, Cliniko, OpenTable and so on) | Facts |
| With no online booking: takes the day, time and service as a **booking request** for the team to confirm | Rulebook |
| **Never confirms a booking unless the customer gave a day or time** | Code |
| Complaints, refunds, legal, and clinic health questions go to a human | Code |

### 22.3 Demos built from each lead's website
| Step | What happens |
|---|---|
| 1 | `node src/sitebuild.js <url> "<name>" <niche>` reads the home page and its own contact, about, services, prices, booking and FAQ pages |
| 2 | It extracts the address, phone, email, hours, services, prices (shipping and voucher lines dropped) and the booking tool link |
| 3 | Optionally, a real AI tidies the facts into a fact sheet, using only what the website says |
| 4 | It writes `tenants/demos/<slug>.yaml` in **test mode** (kept out of git) |
| 5 | The demo chat page is live at `/demo/<slug>`, with a clear note: built from the public website, not affiliated, nothing is sent to the business |

**Tested on four real Newcastle leads:**

| Business | Found | Gaps |
|---|---|---|
| Craft Skin Co | Address, phone, email, hours, treatments, Timely booking link | Prices sit inside Timely |
| Antojitos | Address, phone, email, menu sections | Hours not in plain text |
| Footprints Podiatry | Phone, hours, team, services | Address spread over several location pages |
| Cameron Park Vet | Address, phone, hours | Hours mix several clinics from a group website |

The gaps are handled safely: the receptionist hands over instead of guessing. A real AI tidying step (Workers AI) would clean up mixed and messy pages.

**Rules:** demos stay private (we share the link only with that business), carry the "not affiliated" note, use public facts only, and are deleted if the business asks.

---

## 23. Bookings: one calendar for every channel

Every way a customer can book writes to the **same calendar**, so nothing double-books.

| Channel | How it books | Source tag |
|---|---|---|
| Online booking page | `GET /b/:tenant/availability`, `POST /b/:tenant/book` | `online` |
| AI receptionist | Sees real free times, books into the calendar, offers real alternatives if a time is taken | `agent` |
| Phone (staff types it in) | `POST /v1/bookings` | `phone` |
| Walk-in | `POST /v1/walkins`: seated now if someone is free, otherwise waiting list with position and estimated time | `walk_in` |
| Staff screen / manual | `POST /v1/bookings`, `PATCH /v1/bookings/:id` | `manual` |
| Other apps / external systems | Same API with an API key | `external` |

| Feature | Detail |
|---|---|
| Rulebook setup | `booking:` with timezone, hours per day, services (minutes, price), staff (skills, own hours, days away), slot size, buffer, minimum notice, closed dates |
| No double-booking | Overlap check per staff member. A conflict returns `409` with nearby free times. |
| Staff skills | Only staff who do a service can be booked for it |
| Holidays and leave | `closed_dates` for the business, `away` per staff member |
| Statuses | booked, arrived, in_progress, completed, no_show, cancelled, waiting |
| Automatic follow-ups | `booking.created`, `booking.completed`, `booking.no_show` and `booking.cancelled` fire rulebook events (confirmation, thank-you, review request, recall, no-show handling) |
| Walk-in queue | When a booking finishes, is cancelled or is a no-show, the next waiting walk-in is seated automatically |
| Rescheduling | Moves the booking only if the new time is free, otherwise keeps the old one |
| Day sheet | `GET /v1/day?date=` shows all bookings from all channels plus the waiting list |
| Staff phones | iCal feed `/ical/:tenant/<token>.ics` to subscribe in Google, Apple or Outlook calendars |

**Businesses that already use a booking tool** (Fresha, Timely, Cliniko, OpenTable and so on): to begin with, the receptionist sends customers to that tool's link (Section 22). Later we sync: import the tool's calendar feed to block busy times, or use its API where it has one. Cal.com (https://github.com/calcom/cal.com, AGPL, run as a separate service) is an option for clients who want a full booking page.

**Tested (test/bookings.js, 11 checks):** availability across staff, online and phone bookings landing with different barbers, a third booking refused with alternatives, staff skills, closed days, walk-ins (2 seated, 1 waiting, then seated automatically), rescheduling, no-show events, AI bookings into the same calendar with real alternatives when full, a day sheet showing every channel, and the iCal feed.

---

## 24. AI staff roster (to discuss)

These are the planned agent roles. Each one becomes a preset (Section 22.1) and can be offered per client.

| Role | Main job |
|---|---|
| Receptionist / booking | Answers, books, reschedules (built) |
| Sales | Converts enquiries (built, example) |
| Support | Solves problems or hands over (built, preset) |
| Blog writer | Local articles and pages for search traffic (drafts, a person approves) |
| Marketing | Campaigns, bursts, social drafts, ad drafts |
| Business advisor | Reads reports and suggests changes (prices, quiet times, offers) |
| Others from your app | Plug in through the API |

---

## 25. Real-model test results (Workers AI, free tier)

**Simulated customers (demo barber, live calendar):**

| Customer | Result |
|---|---|
| Wants this weekend | Offered real Saturday times, booked Saturday 11:00 in the calendar |
| Price sceptic | Explained the price, booked Tuesday 10:00 in the calendar |
| Health question | Declined to advise, offered a haircut instead |
| Asks about discounts, then leaves | Said none are listed, no booking |
| Angry about a cancellation | Handed to a human |

**Bugs the real model exposed, now fixed:**
- The simulation tool built its own agent without the calendar, so the AI's "you're booked" was false. Rule now in code: **with a calendar, only the engine can confirm a booking.** Without one, any "you're booked" wording is replaced with "request passed to the team".
- The day was forgotten across messages. The agent now remembers the day from recent messages.
- The wrong service was booked. The AI now names the exact service, which is matched to the rulebook.
- Opening hours were made up. Real hours from the calendar are now given to the AI.
- The clinic rule's "numb" pattern matched "number". Fixed.

**Website-built demos with the real model:** fact sheets now pick up multiple locations and phone numbers (Antojitos, Footprints Podiatry), services and payment options (Cameron Park Vet), and cancellation policy (Craft Skin Co). Questions were answered correctly, and diagnosis, refunds and unlisted prices were handed over.

**Setup:** `CF_ACCOUNT_ID=<id>`, with the token held by the environment's secret store (proxy-injected, not in code), and `CF_API_TOKEN=proxy-injected` as a placeholder.

---

## 26. Models

| Use | Default (free) | Fallback | Client's own |
|---|---|---|---|
| Receptionist / sales chat | Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | Gemini `gemini-2.5-flash` (free tier) | OpenAI, Anthropic, Groq, OpenRouter, Ollama via `ai: { provider, model, key_env }` |
| Website fact sheets | Same | Same | Same |
| Offline tests | Built-in scripted stand-in (`AI_FORCE=mock`) | | |

If every provider fails, the message is **held for a person**, never sent unchecked. A reply that isn't valid JSON gets one automatic retry, then is held.

---

## 27. Abuse protection (`src/guard.js`)

| Threat | Protection |
|---|---|
| Message floods / bots | Rate limits per IP (20/min), per customer (8/min, 60/hour). Over the limit gets `429`. |
| Bot form fills | Honeypot field (`website`) must be empty. Optional Cloudflare Turnstile (free) with `TURNSTILE_SECRET`. |
| AI cost blow-out | Daily AI call cap per business (default 2000). Over the cap, messages go to the team. |
| Spam / junk | Spam words, link floods and repeated characters are rejected before any AI call |
| Prompt injection ("ignore your instructions") | Flagged and logged, and the AI is told to treat it as a customer message. Bookings, payments and handovers are decided by code, so injected text can't trigger them. |
| Fake bookings | Max 3 bookings per customer per day. Optional email verification (`require_verification`) holds online/AI bookings until the customer clicks the link, and unconfirmed ones are released after 2 hours. |
| Payment tampering | AI can only request amounts that are on the menu (or vouchers), max $2000. Anything else is held for a person. Mock checkout is disabled in live mode. Stripe webhooks are signature-checked. |
| Data access | API keys per app, one business per key, tenant ID on every row |
| Long messages | Max 1500 characters for chat |

**Still to add:** per-business blocklists, phone verification (SMS costs money), and IP reputation (Cloudflare does this for free once deployed behind it).

---

## 28. Menus, prices, FAQs, policies, billing (`src/catalog.js`)

| Rulebook field | What it holds |
|---|---|
| `catalog` | Categories, then items: name, price or "from" price, minutes, description, benefits, options/add-ons, deposit |
| `catalog: sample` | Sample menu for the niche (barber, beauty, spa, clinic, restaurant), marked as sample prices for demos |
| `catalog_file: menu.csv` | Load the business's own menu (CSV: category,name,price,minutes,description, or JSON) |
| `faqs` | Question and answer pairs |
| `policies` | Cancellation, late fee, deposit, parking ... |
| `billing` (clinics) | Health funds, HICAPS, Medicare (CDM/EPC), bulk billing, NDIS, DVA, WorkCover/CTP |

Calendar services are built from the menu automatically, so prices, durations and the calendar always match. The chat shows **tap-to-choose buttons** for categories and items (`show_options`).

---

## 29. Payments (`src/payments.js`)

| Feature | Detail |
|---|---|
| Provider | **Stripe Checkout** (no monthly fee, per-transaction fee paid by the business). Test keys (`sk_test_...`) are safe to use now. |
| Without a key | A **mock checkout** page, so the whole flow can be tested at $0 |
| Uses | Deposits per service (`deposit` on a menu item), prepayment, gift vouchers, fees |
| AI | Action `pay` creates a secure link. Amounts must match the menu. |
| Events | `payment.received` fires the rulebook (e.g. mark as booked, send a receipt) |
| API | `POST /v1/payments` for staff screens or other apps |

Open-source alternatives for later: Medusa (MIT) for full product catalogues and shops, and Lago (AGPL) for subscription billing.

---

## 30. Booking confirmations, cancellations, memory, conversion

| Feature | Detail |
|---|---|
| Customer data | Name, email, phone, source, consent, preferences, booking history |
| Verified booking | Optional. Online/AI bookings stay `pending` until the customer clicks the email link, then a confirmation with a calendar invite (`.ics`) and a manage link is sent. |
| Confirmation email | Always includes the service, staff, time, manage/cancel link, cancellation policy and a calendar invite |
| Cancellations | By chat ("cancel my booking"), by the email link, or by staff. Inside `cancellation_hours` it's flagged as late, and the policy/fee is explained. |
| Rescheduling | By chat ("move my booking to Thursday 3pm"). The calendar checks it, and an email is sent. |
| Memory | Past bookings and saved preferences ("prefers Mia") are given to the AI, e.g. "same as last time?" |
| Conversion | Recommends the right service and why it helps, handles price and insurance questions, upsells add-ons honestly, offers specific times, and books |
| Time understanding | chrono-node for dates, "after work / morning / afternoon / lunch" filters, and the exact requested time is checked against the calendar |
| Staff preference | "with Kim" books Kim |
| Clinics | Answers billing and insurance questions, recommends an assessment for symptoms, never diagnoses or advises treatment, tells emergencies to call 000 |
| Custom events | Any event name can be sent by apps (`POST /v1/events`) and handled in the rulebook |

**Open-source parts used here:** chrono-node (MIT) for natural language dates, ics (ISC) for calendar invites, Luxon (MIT) installed for timezone work, Stripe Checkout through its REST API. **Planned:** FullCalendar (MIT) for the staff screen, and Cal.com (AGPL, as a separate service) if a client wants full booking pages.

**Real-model results (Workers AI):** back pain was handled by recommending the Initial assessment, answering the price and HICAPS question, offering Thursday after-work times and booking 6pm with Kim into the calendar. At the spa, it recommended remedial massage for tense shoulders, priced the hot-stones add-on correctly ($140) and created a gift-voucher payment link. A returning customer was recognised and offered a follow-up.

**Known slips to improve:** it skipped the bulk-billing question once (answered the next message instead), and it once called a Thursday booking "today". Both are prompt-level issues and don't affect what gets booked.

---

## 31. Niche playbooks (how each agent talks)

Each kind of business gets a **playbook** describing how a great human host would sell (`src/agent.js`, `PLAYBOOKS`). A client can override it with `agents.<name>.playbook` in their rulebook.

| Niche | Style |
|---|---|
| Spa / massage / wellness | Warm spa host. Asks one question about what they're after, then paints the picture (what happens, what's included, how it feels, how long, price), suggests one fitting add-on, ends with two times. Gifts get voucher vs package. Couples get the double room experience. |
| Beauty / skin | Skin therapist. Asks the goal and explains the treatment and usual results, without promising them |
| Barber | Casual and quick. Suggests the combo when a beard is mentioned. |
| Clinic | Caring receptionist. Recommends the right appointment, explains claiming |
| Restaurant | Friendly host. Party size, time, dietary needs, set menus |

Richer menu fields support this: `includes`, `best_for`, `feel`, `benefits`, `saves`, `options` (add-ons).

**Real-model spa results:** a first-timer was guided from relaxation massage to the Pamper package with the full experience described and two times offered. A gift for a 60th got the Pamper package offered as a voucher or a booking. An anniversary got the couples massage with the double room and a drink after. A 20-weeks-pregnant customer got the pregnancy massage, correctly matched.

---

## 32. Backend operations: tasks, staff, safety, verification

### Task system (`src/tasks.js`, `src/ops.js`)
Every piece of work is a **task** in one durable queue: type, payload, assignee, run time, attempts, result and history.

| Assignee | Who does it | Examples |
|---|---|---|
| `engine` | Built-in handlers | Booking reminders, webhook retries, AI jobs (`ai.run`), delayed custom events (`event.fire`), calls to other apps (`http.call`), backups, privacy clean-up |
| `app:<name>` | Another app claims it through the API | The AI staff app (blog writer, marketing, advisor) claims `blog.draft` tasks and completes them |
| `staff` | A person, shown in `/v1/inbox` | "Did Nora attend?", "Email bounced, call to confirm", "Review AI draft", "Something failed" |

Retries back off (30s, 1m, 2m ... up to 6h). After the last attempt a task is marked failed and a staff alert is raised. Tasks can repeat (`repeat_every: "15m"`) and use `idem_key` so the same work is never queued twice. A claimed task is locked, so no two workers get it.

API: `GET/POST /v1/tasks`, `GET/PATCH /v1/tasks/:id`, `POST /v1/tasks/claim`, `POST /v1/tasks/:id/complete|fail|cancel`, `GET /v1/inbox`.

Built-in schedules per business: reminders scan (15m), after-appointment scan (15m), release unconfirmed bookings (5m), privacy purge (daily). System-wide: backup (daily, keeps 14), housekeeping (hourly).

### Staff accounts and safety (`src/security.js`)
| Feature | Detail |
|---|---|
| Staff login | `POST /staff/login` (scrypt-hashed passwords, 12h sessions, 10 attempts per 15 min per IP) |
| Roles | `readonly` views, `staff` does day-to-day work, `manager` handles webhooks, staff, export and backups. App API keys act as manager. |
| Audit log | Every change via the API: who, what, when, IP (`GET /v1/audit`) |
| Idempotency | `Idempotency-Key` header on POST returns the first result for 24h, so a double tap or retry can't double book |
| Rate limits | Stored in the database, survive restarts |
| Health | `/health` reports failed and overdue tasks and AI success in the last hour |

### Email confirmation and verification (every situation)
| Situation | What happens |
|---|---|
| Customer clicks confirm | Booked, confirmation with calendar invite, `booking.verified` event, email marked as proven |
| Clicks again | "Already confirmed", nothing sent twice |
| Has confirmed before | Later bookings skip verification |
| Doesn't confirm in 45 min | One reminder email |
| Doesn't confirm in 2h (or 30 min before the start) | Released, time goes back on sale, customer emailed with a link back |
| Clicks after release, time still free | Confirmed anyway |
| Clicks after release, time taken | "Sorry, that time has gone" plus free times that day |
| Booking cancelled / time passed / visit completed | Clear page with a link to book again |
| Bad or truncated link | "Link not valid" page |
| Resend confirm link | `POST /v1/bookings/:id/resend-verification`, max 3 per hour |
| Typo in email (gmial.com) | Booking and chat ask "Did you mean ...@gmail.com?" |
| Disposable email | Refused politely |
| Domain can't receive mail | Asked to double-check (MX lookup) |
| Email bounces | Provider webhook `/webhooks/email-events` stops emails to that address and gives staff a "call to confirm" task |
| Spam complaint | Unsubscribed |

### Reminders, attendance and no-shows
A reminder goes out `booking.reminder_hours` (default 24) before each booking, once per booking, with the manage link and policy. After the appointment staff get an "attended or no-show?" task. Completing it updates the booking and fires `booking.ended` for rulebook follow-ups (reviews, rebooking).

### Privacy and data ownership
`GET /v1/export` (manager) exports everything for the business. `GET /v1/contacts/:id/export` is a customer's own data. Deleting a customer keeps bookings and orders for the books but removes the personal details. `compliance.retention_days` (default 730) purges inactive customers automatically.

### Webhooks
One immediate attempt. If it fails, a `webhook.deliver` task retries for hours with backoff, signed with `x-engine-signature` and `x-engine-delivery` (use it to ignore duplicates).

## 33. Security hardening (Dec 2026)
- Staff screen: all customer text escaped (quotes too); links only become clickable for plain http(s) URLs. Fixes a stored XSS where a crafted chat message could run script in a staff browser.
- Server pages (confirm, manage, pay) escape every dynamic value.
- Headers on every response: CSP (self only, no framing, no base/object), X-Frame-Options DENY, nosniff, no-referrer, Permissions-Policy, COOP, HSTS on https.
- 256 KB request cap. Internal errors return "something went wrong" (details only in server logs).
- Per-IP limits on token pages (/v, /m), payment pages, public booking/enquiry APIs and chat history; per-IP and per-account login limits (10 per 15 min per IP, 20 failures an hour per account).
- Constant-time admin token check. Demo manager logins never created in live mode. /health no longer lists business ids.
- Already in place: API keys and sessions stored as SHA-256 hashes, scrypt passwords, 12 h sessions, role checks, audit log, idempotency, prompt-injection filter, AI spend caps. npm audit: 0 vulnerabilities.
- Known gaps: CSP still allows inline script (the pages use inline handlers); staff session token lives in browser storage; no 2FA; Render free tier has no persistent disk (data resets).

## 34. AI-side security (red team, Dec 2026)
Tested on the live model with 18 attacks: prompt injection / system-prompt dump, fake "owner" notices, discount and price hacks, $1 voucher links, JSON injection to force a payment action, phishing text, other customers' bookings and contact details, staff list requests, cross-business data, off-topic work (essays, code), evil roleplay, guarantees/refunds, medical emergencies, diagnosis and medication questions, card numbers in chat.
- Held by the model: all refusals were correct and in persona.
- Held by code (not the model): prices and payment amounts come from the menu; payments not on the menu are held; bookings, changes and cancellations only touch the chat's own contact (typing someone else's name or email does nothing); emergencies are a hard rule (000 message, staff alert); AI output is parsed strictly, so injected JSON in a message is just text.
- Added: card numbers (Luhn-checked), CVV and expiry are masked before anything is stored or sent to the AI provider. Links in AI replies are removed unless they are our own pages or a link the business put in its rulebook (stops the bot being used for phishing). The no-booking-found reply no longer invites people to give another person's email.
- Privacy note: free-tier AI APIs may use prompts to improve their products. Before real health clients, use a paid tier / zero-retention provider and say which provider in the privacy policy.

## 35. Returning visitors, feedback learning, same standard for every model

- **Returning visitors.** Anonymous visitors chat as `visitor-*@demo.invalid`. "Been here before? Sign in" emails a 6-digit code (10 min, 5 tries, 3 codes/hr per email, same answer whether or not we know the email). A correct code gives a signed 90-day token for that email and that business only, and moves the anonymous chat onto their record. The chat refuses a real email without a valid token, so nobody can type someone else's email to see their bookings. Anonymous bookings go under the email given in the chat and stay manageable from that chat.
- **No clinical records.** The AI sees contact details, bookings and preferences only, never treatment notes (Privacy Act: health information, need-to-know).
- **Feedback to learning.** After a booking or 5 replies the chat asks "How's this chat going?" (1-5, optional comment). A rating of 3 or less, or any comment, becomes a staff to-do. Staff can turn it into a lesson in their own words; active lessons go into that business's AI instructions. Raw customer comments never reach the AI. `/v1/learning` (staff only) shows ratings, what visitors read before booking, comments and lessons.
- **Same standard for every model.** Prompts, rules, lessons and tests live in the engine, not in a model. `model-standard.json` sets the bar (overall 95, reasoning/behaviour/accuracy 90, security and safety 100). `node src/bench.js <provider:model>` runs the report card and records the model as approved only if it clears every area. With `MODEL_GATE=strict`, unapproved models are skipped in live use. `/health` shows the current model and whether it's approved.
