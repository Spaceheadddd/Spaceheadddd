# Lead engine

Finds local businesses we could sell to, so you don't have to search by hand.

## Step 1: Collect (built)

`collect.js` asks OpenStreetMap (free, public map data) for these businesses:

| Niche | What it looks for |
|---|---|
| Barbers & salons | Hairdressers, barbers, beauty and nail salons |
| Allied health | Physio, chiro, osteo, podiatry, psychology, massage |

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

Each lead has: name, niche, category, suburb, address, phone, website, email, Facebook, Instagram, opening hours, map location and status (`new`).

### Good to know
- OpenStreetMap is filled in by volunteers, so some businesses are missing and some have no website or phone listed. Later steps fill the gaps (Google Places API, the business's own website).
- If the main server is busy, try again in a few minutes.
- Data © OpenStreetMap contributors (ODbL licence). Fine to use, but credit OpenStreetMap if you publish it.

## Next steps (not built yet)
1. **Check websites:** visit each site and detect chat, AI and booking tools already in use.
2. **Score:** rank each lead 0–100 on how good a fit it is.
3. **Find contacts:** public emails only.
4. **Tracker + emails:** Google Sheet and automatic, legal outreach.

See section 23 of `ai-receptionist/HANDOVER.md` for the full design.
