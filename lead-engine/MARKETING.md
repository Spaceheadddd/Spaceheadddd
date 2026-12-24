# $0 Marketing Plan: Growth That Runs Itself

*How to find and convert clients with no ad spend, using loops that keep bringing in new clients, so marketing gradually runs on its own. It builds on the lead engine (README.md) and the business plan (`ai-receptionist/HANDOVER.md`).*

---

## 1. The idea in one picture

Paid ads stop when the money stops. Instead, we build **loops**: every client, every demo and every chat creates the next lead.

```
            +--------------------------------------------------------------+
            |                                                              |
            v                                                              |
   [1] Lead engine finds businesses ---> [2] Free audit + personal demo    |
                                                  |                        |
                                                  v                        |
                                        [3] Client signs up                |
                                                  |                        |
            +--------------------+----------------+-----------------+      |
            v                    v                                  v      |
   [4] "Powered by" link   [5] Referral reward              [6] Case study |
   seen by their customers  (client tells others)           + video content|
            |                    |                                  |      |
            +--------------------+----------------+-----------------+      |
                                                  |                        |
                                                  v                        |
                                    New businesses come to us -------------+
```

**Goal:** in month 1, almost all leads come from outreach we start ourselves. By month 12, **at least half arrive by themselves** through referrals, badges, content and partners.

---

## 2. Channels ranked (all $0)

| Rank | Channel | How it works | Effort | Yield | Automated? | Rating |
|---|---|---|---|---|---|---|
| 1 | **Free audit + personalised demo email** | The engine finds a business, checks its website, and sends a short "here's what I found" audit plus a demo with their name on it | Low (engine does it) | **High** | Mostly | 5/5 |
| 2 | **"Powered by" link in every chat widget** | Small link under each client's chat box: "Get an assistant like this". Every customer of every client sees it. | Build once | Medium, and grows with every client | Fully | 5/5 |
| 3 | **Referral rewards** | Client gets **1 month free** for each business they refer that signs up | Low | **High** (trust) | Mostly | 5/5 |
| 4 | **Partner referrals** | Web designers, bookkeepers, accountants and business coaches get **20% of the monthly fee** for each client they send | Medium (set up) | **High** | Partly | 5/5 |
| 5 | **Free self-serve audit tool** | A public page: enter your website, get a free report (is it live, mobile-friendly, has booking, has chat, missed-enquiry estimate). Built from the lead engine. | Build once | Medium-high | Fully | 5/5 |
| 6 | **Short demo videos** (TikTok, Reels, Shorts, LinkedIn) | "I messaged a Newcastle barber at 10pm and an AI booked me in", filmed on a phone | 1-2 hrs a week | Medium, can go viral | Partly | 4/5 |
| 7 | **Niche landing pages (SEO)** | "AI receptionist for physios in Newcastle" pages, free on Cloudflare Pages | Build once | Slow, then steady | Fully | 4/5 |
| 8 | **Booking platform partner directories** | Get listed as an add-on or partner for tools clients already use (e.g. Cliniko, Fresha, HotDoc integrations) | Medium | Medium-high | Fully once listed | 4/5 |
| 9 | **Your own Google Business Profile** | Free listing for your business, with client reviews | Low | Medium (local trust) | Fully | 4/5 |
| 10 | **Local Facebook / community groups** | Helpful posts and answers in Newcastle small-business groups (follow group rules, no spam) | 1 hr a week | Medium | No | 3/5 |
| 11 | **Free talks / workshops** | "How small businesses can use AI" at a library, council small-business event or co-working space | Medium | Medium (high trust) | No | 3/5 |
| 12 | **Walk-ins with a QR demo** | Visit shops along transport routes and show the demo on your phone | Medium | High per visit | No | 3/5 |

---

## 3. The end-to-end conversion path

Every step is either automated or needs only one action from you.

| Step | What happens | Tool ($0) | Automated? | Target rate (estimate) |
|---|---|---|---|---|
| 1. Find | Lead engine collects, checks, scores | This repo | Yes | — |
| 2. Hook | Email 1: free audit findings + their personal demo link | drafts.js -> Brevo or Mautic | Yes | 100% sent |
| 3. Interest | They open the demo page (tracked) | Cloudflare Pages + simple tracking | Yes | 20-30% open the demo |
| 4. Reply | "Sounds good" / "how much?" | Reply handler marks the lead hot | Yes | 5-10% reply |
| 5. Book a call | One-click link to a 15-minute slot | Cal.com (free) | Yes | 50% of replies |
| 6. Demo | 10-minute video call or visit, set up live with their real details | You | **You** | — |
| 7. Close | Founder offer, payment link in the same call | Stripe Payment Links | Yes | 30% of demos |
| 8. Onboard | Form collects services, prices, hours, FAQs | Tally or Google Forms (free) | Yes | — |
| 9. Live | Assistant set up from the template | Our platform | Mostly | — |
| 10. Expand | Monthly report + "Powered by" link + referral ask at month 2 | Automated email | Yes | 20-30% refer someone in year 1 |

**From 300 leads:** about 15-30 replies, 8-15 calls, **3-5 clients**, then **1-2 more from referrals** within months.

---

## 4. The hooks that convert best

| Hook | Why it works | Example |
|---|---|---|
| **Free audit with their real data** | It's about *their* business and shows we did homework | "Your website took 6 seconds to load on mobile and there's no way to book after 5pm." |
| **Demo with their name** | They picture it working for them | `demo.yourbrand.com/hamilton-physio` |
| **Missed-income estimate** | Puts a dollar figure on the problem | "If you miss 3 enquiries a week at $60, that's about $9,000 a year." |
| **Risk reversal** | Removes fear | "First month free if it doesn't bring you at least one booking." |
| **Local proof** | Trust | "Already used by [client] on Beaumont St." |

---

## 5. Loops that make it run on its own

| Loop | Trigger | What it creates | Build effort |
|---|---|---|---|
| **Badge loop** | Every chat on every client site | Other business owners see "Powered by" and click | 1 hr (widget footer) |
| **Referral loop** | Month 2 automated email + reward | A new client from a trusted source | 2 hrs (email + tracking) |
| **Content loop** | Each new client = a short case-study video | Views -> inbound enquiries | 1 hr per client |
| **Audit loop** | Free audit tool on our site | Businesses audit themselves -> lead captured automatically | 6-10 hrs (reuses the lead engine) |
| **Partner loop** | Partners earn recurring commission | Steady referrals with no selling effort | 3 hrs (agreement + tracking) |
| **SEO loop** | Each new niche or suburb page | Google sends searchers over time | 1 hr per page |

---

## 6. Weekly routine (fits in 10-15 hours)

| Day | Task | Time |
|---|---|---|
| Mon | Run the engine (new leads), check the report | 30 min |
| Tue-Thu | Engine sends emails in the 8-10am window. You answer replies and book calls. | 1 hr a day |
| Tue-Thu | Demo calls and visits | 2-3 hrs |
| Fri | Post 1-2 short videos, one community post | 1-2 hrs |
| Fri | Check the numbers: replies, calls, wins, referrals | 15 min |

---

## 7. Numbers to watch

| Metric | Healthy | If below |
|---|---|---|
| Demo open rate | 20%+ | Improve the subject line and opener |
| Reply rate | 5%+ | Sharpen the audit hook, try the other niche |
| Call-to-client rate | 25%+ | Practise the demo, add risk reversal |
| Referral rate (per client, per year) | 20%+ | Raise the reward, ask at the right moment |
| Share of leads that arrive by themselves | 50%+ by month 12 | Invest more in the audit tool and videos |

---

## 8. From service to its own product

| Stage | What it looks like | Trigger |
|---|---|---|
| **1. Done for you** (now) | We find, pitch, set up and run everything | — |
| **2. Repeatable** | Templates per niche, setup under 1 hour | 5-10 clients |
| **3. Self-serve audit + signup** | Businesses run the free audit, see their demo and sign up online. We only check the setup. | 15-20 clients |
| **4. Partner / white label** | Agencies resell it under their brand | Stable platform |
| **5. Its own product** | A self-serve SaaS: sign up, connect your booking app, go live in 10 minutes | Proven niche and setup flow |

**What "runs on its own" means:** the audit tool, the "Powered by" links, referrals and partners bring in leads. The engine follows up automatically. Your time goes on short demo calls and improving the product.

---

## 9. Rules
- **No paid ads, no bought lists, no scraping social media.** Every channel above is free and allowed.
- **Spam Act:** published business emails only, say who you are, honour "no thanks" straight away. See SOURCES.md, section 4.
- **Be honest:** demos are labelled as demos. Only use real case-study numbers.
- **Credit OpenStreetMap** in any published audit or report that uses its data.
