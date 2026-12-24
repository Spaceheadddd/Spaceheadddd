// Lead engine, step 6: write a personalised first email for every band-A lead that has a working email.
// It only writes drafts (outreach.csv). It sends nothing.
// Spam Act 2003 basics built in: published business address only, says who we are, includes an unsubscribe line.
// Fill in SENDER below before using. Import outreach.csv into Brevo, Mautic or a Gmail mail-merge.

const fs = require("fs");
const realTool = (s) => (s || "").split("; ").find((x) => x && !/mentioned/.test(x)) || "";
const path = require("path");
const DIR = __dirname;

const SENDER = {
  name: process.env.SENDER_NAME || "[Your name]",
  business: process.env.SENDER_BUSINESS || "[Business name]",
  abn: process.env.SENDER_ABN || "[ABN]",
  site: process.env.SENDER_SITE || "[website]",
  demoBase: process.env.DEMO_BASE || "[demo link]",
};

const leads = JSON.parse(fs.readFileSync(path.join(DIR, "leads.json"), "utf8"));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
const short = (n) => n.replace(/\s+[-|–]\s+.*$/, "").trim();
const first = (l) => (l.category || l.niche).replace(/ \(.*\)/, "");

function opener(l) {
  if (!(l.site_status || "").startsWith("live")) return `I tried to visit your website and it didn't load for me.`;
  if (realTool(l.chat_tool) && !l.ai_tool) return `I noticed you use ${realTool(l.chat_tool)} on your website.`;
  if (realTool(l.booking_tool)) return `I saw you take bookings through ${realTool(l.booking_tool)}.`;
  return `I had a look at your website and noticed there's no way to get a quick answer or book outside business hours.`;
}

function body(l) {
  return [
    `Hi ${short(l.name)} team,`,
    ``,
    `${opener(l)} ${l.niche === "restaurant" ? "A lot of booking and function enquiries come in after hours" : "A lot of people message or call while you're busy with clients"}, and some of them book somewhere else.`,
    ``,
    `I'm a local developer in Newcastle. I set up and look after a 24/7 assistant that answers your customers' questions and books them in, so you don't miss them.`,
    ``,
    `I made a quick demo of what it would look like for ${short(l.name)}: ${SENDER.demoBase}/${slug(short(l.name))}`,
    ``,
    `Happy to show you in 10 minutes, by video or in person${l.suburb ? ` at your ${l.suburb} location` : ""}.`,
    ``,
    `${SENDER.name}`,
    `${SENDER.business} | ABN ${SENDER.abn} | ${SENDER.site}`,
    ``,
    `If you'd rather not hear from me again, just reply "no thanks" and I won't contact you again.`,
  ].join("\n");
}

const rows = leads.filter((l) => (l.band || "").startsWith("A") && l.email_check === "can receive mail");
const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const out = [["to", "business", "niche", "suburb", "score", "subject", "body", "demo_slug"].join(",")];
for (const l of rows)
  out.push([l.email_best, l.name, first(l), l.suburb, l.score, `Quick idea for ${short(l.name)}`, body(l), slug(short(l.name))].map(esc).join(","));
fs.writeFileSync(path.join(DIR, "outreach.csv"), out.join("\n"));
console.log(`Drafted ${rows.length} emails -> outreach.csv (nothing sent).`);
if (rows[0]) console.log("\nExample:\nTo: " + rows[0].email_best + "\nSubject: Quick idea for " + short(rows[0].name) + "\n\n" + body(rows[0]));
