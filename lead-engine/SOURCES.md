# Lead Engine: Tools, Sources and Commercial Use

Every tool and data source the lead engine uses or could use, with a link to check it, what it costs, and whether you can use it commercially.

> This is a plain-English summary, not legal advice. Licences and terms change, so open each link and check before relying on it.

## How to read the commercial-use column
| Label | Meaning |
|---|---|
| **Yes** | Free to use in a paid business, including internally for selling services |
| **Yes, with conditions** | Allowed, but you must do something, such as credit the source or keep code open if you change and distribute it |
| **Internal only** | Fine to use inside your own business. Don't resell the tool itself as a service. |
| **No** | Don't use for this |

---

## 1. What the engine uses now

| Step | Tool / source | What it does | Link | Cost | Licence | Commercial use |
|---|---|---|---|---|---|---|
| Collect | **OpenStreetMap data** | Free map of businesses: names, addresses, phones, websites | https://www.openstreetmap.org/copyright | Free | ODbL 1.0 | **Yes, with conditions.** Credit "© OpenStreetMap contributors". If you publish a database built from it, share it under ODbL. Internal lead lists are fine. |
| Collect | **Overpass API** (main + public mirrors) | Lets us query OpenStreetMap by business type and area | https://wiki.openstreetmap.org/wiki/Overpass_API | Free | Usage policy | **Yes**, within fair use. Don't hammer the servers. Mirrors: https://overpass.kumi.systems, https://overpass.private.coffee |
| Collect | **Overture Maps Places** (via the `overturemaps` CLI) | Open business data from Meta, Microsoft, Amazon, Foursquare: names, websites, phones, addresses, categories | https://docs.overturemaps.org/guides/places/ and https://github.com/OvertureMaps/overturemaps-py | Free | CDLA-Permissive-2.0 (data), MIT (CLI) | **Yes, with conditions.** Credit "© Overture Maps Foundation" and the listed sources. |
| Addresses | **Nominatim** (OpenStreetMap) | Turns map coordinates into suburb and postcode | https://operations.osmfoundation.org/policies/nominatim/ | Free | ODbL data, usage policy | **Yes, with conditions.** Max 1 request a second, credit OSM, no heavy bulk use. |
| Live check | **httpx** (ProjectDiscovery) | Checks websites are live, status codes, page titles, https, response time | https://github.com/projectdiscovery/httpx | Free | MIT | **Yes** |
| Tech detection | **wappalyzergo** (inside httpx `-td`) | Names the tech a site uses: Wix, WordPress, Shopify, chat widgets, analytics | https://github.com/projectdiscovery/wappalyzergo | Free | MIT (code). Fingerprint data comes from community sources, so check the repo. | **Yes** |
| Email / address / tools | **check.js** (ours) | Reads homepage, contact and about pages for public emails, shop address and booking/chat tools | This repo | Free | Ours | **Yes** |
| Email check | **Google Public DNS (DNS-over-HTTPS)** | Checks an email's domain can receive mail (MX records) | https://developers.google.com/speed/public-dns/docs/doh | Free | Google terms | **Yes** |
| Score, tracker, drafts | **score.js, drafts.js** (ours) | Scores leads, builds the tracker, writes draft emails | This repo | Free | Ours | **Yes** |
| Runtime | **Node.js** | Runs the scripts | https://nodejs.org | Free | MIT | **Yes** |
| Runtime | **Go** | Used to install httpx | https://go.dev | Free | BSD-3 | **Yes** |

---

## 2. Open-source tools to add next

| Purpose | Tool | Link | Licence | Commercial use | Rating | Why |
|---|---|---|---|---|---|---|
| Better tech fingerprints | **webappanalyzer** | https://github.com/enthec/webappanalyzer | GPL-3.0 | **Yes, with conditions** (use as data internally, fine) | 4/5 | Community-maintained Wappalyzer fingerprints |
| Deeper crawling | **Crawlee** | https://github.com/apify/crawlee | Apache-2.0 | **Yes** | 4/5 | Retries, queues, browser rendering for JavaScript-only sites |
| Deeper crawling (Python) | **Scrapy** | https://github.com/scrapy/scrapy | BSD-3 | **Yes** | 4/5 | Mature, fast |
| JavaScript-heavy sites | **Playwright** | https://github.com/microsoft/playwright | Apache-2.0 | **Yes** | 4/5 | Renders Wix/Squarespace sites so hidden emails show up |
| Email deliverability | **check-if-email-exists (Reacher)** | https://github.com/reacherhq/check-if-email-exists | AGPL-3.0 (commercial licence available) | **Internal only** unless you buy their licence | 3/5 | Checks a mailbox exists without sending. Needs outbound port 25, which many clouds block. |
| Email outreach | **Mautic** | https://github.com/mautic/mautic | GPL-3.0 | **Yes** (self-hosted for your own marketing) | 4/5 | Sequences, tracking, unsubscribes |
| Email outreach (simple) | **listmonk** | https://github.com/knadh/listmonk | AGPL-3.0 | **Yes**, self-hosted for your own use | 3/5 | Simple and fast |
| CRM / tracker | **Twenty** | https://github.com/twentyhq/twenty | AGPL-3.0 | **Yes**, self-hosted for your own use | 4/5 | Modern open-source CRM with pipeline stages |
| CRM / tracker | **EspoCRM** | https://github.com/espocrm/espocrm | AGPL-3.0 | **Yes**, self-hosted for your own use | 3/5 | Lighter alternative |
| Automation glue | **n8n** | https://github.com/n8n-io/n8n | Sustainable Use License | **Internal only.** Don't sell n8n itself as a hosted product. | 4/5 | Connects tracker, email and replies |
| OSM in Python | **OSMnx** | https://github.com/gboeing/osmnx | MIT | **Yes** | 3/5 | Alternative to Overpass queries |
| Email finding | **theHarvester** | https://github.com/laramies/theHarvester | GPL-2.0 | **Yes**, but use carefully | 2/5 | Finds emails from public sources. Website emails are cleaner and safer under the Spam Act. |

**AGPL in plain English:** you can use it in your business for free. If you **change the code and let other people use it over the internet**, you must share your changed code. Using it for your own outreach is fine.

---

## 3. More data sources to improve the engine

| Source | What it adds | Link | Cost | Commercial use | Rating |
|---|---|---|---|---|---|
| **Google Places API (New)** | The most complete business list: website, phone, rating, review count, hours | https://developers.google.com/maps/documentation/places/web-service | Free monthly allowance, then paid | **Yes**, under Google's terms. Rules apply to storing data, so check them. | 5/5 |
| **ABN Lookup web services** | Confirms the business is active, legal name, entity type | https://abr.business.gov.au/Tools/WebServices | Free (register for a GUID) | **Yes** | 4/5 |
| **Foursquare Open Source Places** | Large open places dataset | https://opensource.foursquare.com/os-places/ | Free | **Yes**, Apache-2.0 | 4/5 |
| **Overture Maps (Places)** | Open places data from Meta, Microsoft, Amazon and others | https://overturemaps.org | Free | **Yes** (CDLA-Permissive-2.0 / ODbL by layer) | 4/5 |
| **Healthdirect Service Finder** | Health practitioners and clinics | https://www.healthdirect.gov.au/australian-health-services | Free to view | Check the terms. Manual or light use only. | 3/5 |
| **AHPRA register** | Confirms registered practitioners | https://www.ahpra.gov.au/Registration/Registers-of-Practitioners.aspx | Free to view | Lookups only. No bulk scraping. | 2/5 |
| **Booking platform directories** (Fresha, HotDoc, OpenTable, NowBookIt) | Businesses already using online booking | https://www.fresha.com, https://www.hotdoc.com.au, https://www.opentable.com.au | Free to view | Check each site's terms. Manual research only. | 3/5 |
| **Facebook / Instagram business pages** | Contact details, how active they are | https://www.facebook.com | Free | Manual only (their terms ban scraping) | 3/5 |
| **Local council business directories** | Local businesses | https://newcastle.nsw.gov.au | Free | Check terms | 2/5 |
| **Google Maps scraping tools** | — | — | — | **No.** Breaks Google's terms. Use the Places API instead. | 1/5 |
| **Bought email lists** | — | — | — | **No.** Breaks the Spam Act 2003. | 1/5 |

---

## 4. Outreach rules (Australia)
| Rule | Link |
|---|---|
| Spam Act 2003: consent, identify yourself, unsubscribe within 5 working days | https://www.acma.gov.au/avoid-sending-spam |
| Inferred consent: published business email + relevant message | https://www.acma.gov.au/consent-and-spam |
| Privacy Act basics for small business | https://www.oaic.gov.au/privacy/privacy-guidance-for-organisations-and-government-agencies |
| Do Not Call Register (before cold calling) | https://www.donotcall.gov.au |

**Summary:** everything the engine uses now is free and allowed for commercial use. Credit OpenStreetMap wherever its data is published. The tools to watch are n8n (internal only) and Reacher (AGPL, or buy a licence). Never scrape Google Maps, Facebook or Instagram, and never buy email lists.
