# Lead engine

Finds local businesses we could sell to, so you don't have to search by hand.

## Step 1: Collect (built)

`collect.js` asks OpenStreetMap (free, public map data) for these businesses:

| Niche | What it looks for |
|---|---|
| Barbers & salons | Hairdressers, barbers, beauty and nail salons |
| Allied health | Physio, chiro, osteo, podiatry, psychology, massage |
| Restaurants | All restaurants, with a note when the map says they take reservations |
| Other appointments | Dentists, vets, pet groomers, tattoo studios, opticians, driving schools |

Areas covered: City of Newcastle, Lake Macquarie, Maitland, Port Stephens.

### Run it
You need Node.js 18 or newer (nodejs.org). No packages to install.
```
cd lead-engine
node collect.js
```
It takes about 10–60 seconds and creates:

| File | What's in it |
|---|---|
| `leads.csv` | One row per business. Opens in Excel or Google Sheets. |
| `leads.json` | The same data, for the next steps of the engine |
| `summary.txt` | Counts by niche, category and suburb, plus how many have a website, phone or email |

Each lead has: name, niche, category, full shop address (street, suburb, state, postcode), phone, website, email, Facebook, Instagram, opening hours, map location and status (`new`).

### Good to know
- OpenStreetMap is filled in by volunteers, so some businesses are missing and some have no website or phone listed. Later steps fill the gaps (Google Places API, the business's own website).
- If the main server is busy, try again in a few minutes.
- Data © OpenStreetMap contributors (ODbL licence). Fine to use, but credit OpenStreetMap if you publish it.

## Step 2: Check websites (built)

`check.js` reads `leads.json` and, for every business with a website:
- checks the site is **live** (or down, unreachable, or parked / for sale), plus whether it uses https and how fast it responds
- collects **public emails** from the homepage, contact and about pages, and picks the best one
- finds the **shop address** on the site when the map data has none
- detects **chat, AI and booking tools** already in use (Tidio, Intercom, Fresha, HotDoc, Cliniko, OpenTable, NowBookIt and more) and the website platform (Wix, Squarespace, WordPress)

```
node check.js
```
Creates `leads-checked.csv`, `leads-checked.json` and `check-summary.txt`.

## Next steps (not built yet)
1. **Score:** rank each lead 0–100 on how good a fit it is.
2. **Tracker + emails:** Google Sheet and automatic, legal outreach.

See section 23 of `ai-receptionist/HANDOVER.md` for the full design.
