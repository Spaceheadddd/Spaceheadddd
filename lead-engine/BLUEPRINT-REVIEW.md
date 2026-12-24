# Review: "Universal Growth & Conversion Engine" Blueprint

*An honest critique of the blueprint: how it fits the lead engine we built, what's strong, what's risky, and the open-source stack to build it.*

---

## 1. Verdict in short

| Question | Answer |
|---|---|
| Is the core idea sound? | **Yes.** A fixed engine plus a rulebook per client, with AI kept on a short leash and a human approving anything public. That's the right design. |
| Does it align with our lead engine? | **Partly.** Our engine is the **outbound** half (find businesses, check them, contact them). The blueprint is mostly the **inbound and retention** half (capture visitors, reply instantly, nudge, review, rebook). They're two halves of the same machine. |
| Is it different? | Yes, in who it serves. The lead engine finds clients **for us**. The blueprint is a product we run **for clients**. That makes it the "app" in server + app + maintenance. |
| Is it buildable at $0? | **Mostly.** Email, pages, database, queue and AI drafting can be free. **SMS is never free**, and some platforms (Reddit, Google reviews) have rules that limit automation. |
| Biggest risk | **Scope.** Six scenarios at once is six products. Build one (local services and clinics, our niche), prove it, then add the others as rulebooks. |
| Recommendation | Build it as **one engine with our niche's rulebook first**, reusing the lead engine as its "traffic" input. Use open-source parts for each layer (Section 5). |

---

## 2. How it maps to what we already have

| Blueprint part | What we have now | Gap |
|---|---|---|
| Machinery vs rules | `config.json` already holds areas and niches as a rulebook | Needs a rulebook per **tenant** (client), not per run |
| Stage A: traffic, pSEO pages | Not built | Static page generator + Cloudflare Pages |
| Stage A: intent radar | Not built | Feed watcher + human approval |
| Stage A: QR / virality | "Powered by" link planned in MARKETING.md | QR page generator, referral links |
| Our own outbound traffic | **Built**: collect, probe, check, verify, score, drafts, sheet | Sending + reply tracking |
| Stage B: capture + speed-to-lead | Demo booking server (`server.js`) only | Webhook endpoint, contact store, instant reply |
| Stage C: state machine + timers | Lead statuses in the tracker (manual) | Real state machine with cancellable delayed jobs |
| Reviews, recalls, rebooking | Planned as add-ons in the handover | Post-visit jobs |

**Conclusion:** the lead engine becomes **"Tenant zero"**, our own business, running on the same machinery we sell to clients.

---

## 3. What's strong

1. **Deterministic core, AI only as a helper.** This is the most important call and it's right. Timers, states and messages should never depend on an AI guessing.
2. **Human approval for anything public.** It prevents spam bans and bad answers.
3. **Rules separated from machinery.** One codebase, many clients, so you set it up once and earn from it many times.
4. **Speed-to-lead.** Replying within seconds is one of the highest-converting changes a small business can make.
5. **Cancellable nudges.** "Remind them unless they've already done it" is the correct pattern.
6. **Post-experience loop** (reviews, referrals, recalls). This is where retention and free growth come from.

---

## 4. What's weak or risky, and the fix

| Issue | Why it matters | Fix |
|---|---|---|
| **Six scenarios at once** | Each has different data, wording, rules and integrations. Trying all six delays everything. | Build the engine once with **Scenario 3 + 4** (local services and clinics) as the first rulebooks. Add the others later as config. |
| **"$0 ongoing" isn't fully true** | SMS (Twilio etc.) costs money per message. Email free tiers cap daily volume. Free cloud tiers can change. | Email and free channels (Telegram, Messenger) first. SMS as a **paid add-on**, passed on to the client. |
| **pSEO "hundreds of pages"** | Google's spam policies target "scaled content abuse": pages that only swap the suburb name rank poorly and can hurt the whole site. | Fewer, genuinely useful pages: real hours, real prices, real reviews, a working booking tool. Quality over count. |
| **Intent radar on Reddit** | Reddit's API terms limit commercial use and automated posting. Many subreddits ban promotion. | Use the official APIs within their terms, only **draft** replies, and a human posts manually. Prefer RSS, Stack Exchange API, GitHub API, local forums. |
| **Review requests** | Google bans asking only happy customers ("review gating") and incentivised reviews. The ACCC also cracks down on fake or suppressed reviews. | Ask **every** customer the same way, with no rewards for reviews. |
| **Clinics and reviews** | AHPRA advertising rules restrict the use of testimonials for regulated health services. | For clinics: booking confirmations and recalls are fine. Handle review requests carefully, follow AHPRA guidance, and never reuse reviews in ads. |
| **Cafe promos and VIP lists** | The Spam Act needs **express consent** for promotional messages to consumers. | A QR sign-up page with a clear opt-in tick box and unsubscribe in every message. |
| **"Unlock Pro for referrals" / e-commerce discounts for reviews** | Discount-for-review breaks Google and ACCC rules | Reward referrals, never reviews |
| **Multi-tenant security** | One client must never see another's contacts | `tenant_id` on every row, plus database row-level security (Postgres RLS) |
| **No consent or privacy layer mentioned** | Contacts are personal data | Consent field, unsubscribe list and data deletion built into the core |
| **AI cost and hallucination** | Even small helpers can make things up | AI only drafts. Templates send. A human approves anything public. |

---

## 5. Recommended open-source stack ($0 to start)

### 5.1 Core
| Layer | Tool | Link | Licence | Why |
|---|---|---|---|---|
| Language | Node.js + TypeScript | https://nodejs.org | MIT | Same as the lead engine |
| API / webhooks | **Hono** | https://github.com/honojs/hono | MIT | Tiny and fast. Runs on Node **and** Cloudflare Workers. |
| Database | **PostgreSQL** (Supabase free tier or self-hosted) | https://github.com/postgres/postgres / https://github.com/supabase/supabase | PostgreSQL / Apache-2.0 | Row-level security for tenants, JSON for rulebooks |
| Jobs, timers, nudges | **Graphile Worker** | https://github.com/graphile/worker | MIT | Delayed jobs stored in Postgres. Cancelling a nudge is just deleting a row. No extra server. |
| Jobs (alternative) | pg-boss | https://github.com/timgit/pg-boss | MIT | Same idea |
| State machine | **XState** | https://github.com/statelyai/xstate | MIT | Clear, testable contact states |
| Rulebook validation | **Zod** | https://github.com/colinhacks/zod | MIT | Stops a bad config breaking the engine |
| Visual workflows (optional) | **Activepieces** | https://github.com/activepieces/activepieces | MIT (community edition) | Open-source Zapier you **can** use commercially. Safer than n8n for client work. |

### 5.2 Traffic
| Purpose | Tool | Link | Licence |
|---|---|---|---|
| pSEO pages | **Astro** | https://github.com/withastro/astro | MIT |
| Hosting pages | Cloudflare Pages | https://pages.cloudflare.com | Free tier |
| QR codes | **node-qrcode** | https://github.com/soldair/node-qrcode | MIT |
| Feeds for intent radar | **rss-parser** | https://github.com/rbren/rss-parser | MIT |
| Q&A sources | Stack Exchange API, GitHub REST API | https://api.stackexchange.com, https://docs.github.com/rest | Free, terms apply |
| Video formatting | **FFmpeg** | https://github.com/FFmpeg/FFmpeg | LGPL/GPL (fine to run as a tool) |
| Lead finding (ours) | This lead engine: OSM, Overture, httpx | See SOURCES.md | Open |

### 5.3 Capture, messaging, approval
| Purpose | Tool | Link | Licence |
|---|---|---|---|
| Forms | Own Hono endpoint, or **Formbricks** | https://github.com/formbricks/formbricks | AGPL-3.0 |
| Email sending | **Nodemailer** + free SMTP (Brevo / Resend free tiers) | https://github.com/nodemailer/nodemailer | MIT-0 |
| Newsletters / lists | **listmonk** | https://github.com/knadh/listmonk | AGPL-3.0 |
| Email templates | **React Email** or **MJML** | https://github.com/resend/react-email / https://github.com/mjmlio/mjml | MIT |
| Human approval + alerts | **Telegram Bot API** via **grammY** | https://github.com/grammyjs/grammY | MIT. Telegram is free. |
| Booking | **Cal.com** | https://github.com/calcom/cal.com | AGPL-3.0 |
| AI drafting | Cloudflare Workers AI / Gemini free tier / **Ollama** (local) | https://github.com/ollama/ollama | MIT |

### 5.4 Tracking and ops
| Purpose | Tool | Link | Licence |
|---|---|---|---|
| Analytics and funnels | **Umami** (simple) or **PostHog** (funnels) | https://github.com/umami-software/umami / https://github.com/PostHog/posthog | MIT |
| CRM view | **Twenty** | https://github.com/twentyhq/twenty | AGPL-3.0 |
| Uptime | **Uptime Kuma** | https://github.com/louislam/uptime-kuma | MIT |
| Deploy | **Docker Compose** on Oracle Cloud Always Free | https://docs.docker.com/compose / https://www.oracle.com/cloud/free/ | Apache-2.0 / free |

---

## 6. Folder architecture

```
growth-engine/
  apps/
    api/              Hono: webhooks, forms, tracking pixels, Telegram callbacks
    worker/           Graphile Worker: timers, nudges, sends, radar, page builds
    admin/            Small dashboard: tenants, contacts, approvals, "Job complete" button
    pages/            Astro site template for pSEO + QR pages (one build per tenant)
  packages/
    core/             State machine, event types, rule runner (no tenant-specific code)
    db/               Schema + migrations (tenant_id everywhere, row-level security)
    channels/         email, telegram, sms (adapters, swappable)
    radar/            Feed + API watchers, keyword matching
    ai/               Draft-only helpers with strict prompts and length limits
    lead-engine/      Our current engine (collect, probe, check, verify, score, sheet)
  tenants/
    _us/              Tenant zero: our own business (uses lead-engine)
      rules.yaml      Events, states, timers, templates, page data
    example-physio/
      rules.yaml
      pages.json      Services x suburbs for pSEO
      templates/      Email/SMS text
  docker-compose.yml  postgres, api, worker, admin
  README.md
```

### Example tenant rulebook (`rules.yaml`)
```yaml
tenant: hamilton-physio
niche: clinic
channels: { email: true, sms: false, telegram_owner: true }
pages:
  services: [sports physio, back pain, dry needling]
  suburbs: [Hamilton, Merewether, Adamstown]
events:
  form.submitted:
    - send: { template: instant_reply, within: 10s }
    - notify_owner: telegram
    - set_state: captured
  booking.completed:
    - wait: 4h
    - send: { template: thank_you }
    - schedule: { template: recall_6_months, after: 180d }
  contact.stalled:
    when: { state: captured, idle_for: 24h }
    do:
      - send: { template: nudge, cancel_if_state: [booked] }
compliance: { consent_required: true, unsubscribe: true, review_requests: all_customers_or_none }
```

---

## 7. Build order

| Phase | Build | Proves |
|---|---|---|
| 1 | Core: DB + tenants + events + state machine + Graphile timers + email + Telegram alerts | The machinery works |
| 2 | Tenant zero (us): lead engine -> outreach -> replies tracked as states | We get clients with it |
| 3 | First client rulebook (clinic or salon): form -> instant reply -> booking -> thank-you -> recall | It works for a paying client |
| 4 | Astro pSEO + QR pages per tenant | Free traffic |
| 5 | Intent radar with Telegram approval | High-intent leads |
| 6 | More scenarios (trades, cafes, e-commerce, SaaS) as new rulebooks only | It's truly universal |

---

## 8. Can we build a better system?

Yes, with four changes:
1. **One product line, not six at launch.** Add scenarios as rulebooks, never as new code.
2. **Compliance built into the core.** Consent, unsubscribe, honest review requests, AHPRA-safe clinic templates. This becomes a selling point.
3. **The lead engine as tenant zero.** We use our own product to win clients, which tests it daily.
4. **Sell it as the managed service** from the handover: we host the engine (server), configure each client's rulebook (app) and run it (maintenance). That's the server + app + maintenance model, now with a real product behind it.
