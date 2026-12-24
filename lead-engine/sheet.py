"""Lead engine, step 7: build one clean, readable spreadsheet (leads.xlsx) from leads.json + outreach.csv.
Usage: python3 sheet.py   (needs: pip install openpyxl)
"""
import csv, json, re, os
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.table import Table, TableStyleInfo
from openpyxl.formatting.rule import CellIsRule

DIR = os.path.dirname(os.path.abspath(__file__))
leads = json.load(open(os.path.join(DIR, "leads.json")))
drafts = {}
if os.path.exists(os.path.join(DIR, "outreach.csv")):
    for r in csv.DictReader(open(os.path.join(DIR, "outreach.csv"), encoding="utf-8")):
        drafts[r["to"]] = r

NICHE = {"barber-salon": "Barber & Salon", "allied-health": "Allied Health", "restaurant": "Restaurant", "other-appointments": "Other Appointments"}
SITE = [("live (blocks", "Live (blocks bots)"), ("live (almost", "Live (almost empty)"), ("live", "Live"), ("parked", "Parked / For sale"),
        ("down", "Down"), ("unreachable", "Not loading"), ("no website", "No website")]
EMAIL = {"can receive mail": "Verified", "no mail server": "Bad domain", "invalid format": "Invalid", "unknown": "Unchecked"}


def tidy(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def title_case(s):
    s = tidy(s).replace("_", " ")
    return s[:1].upper() + s[1:] if s else ""


def category(l):
    c = tidy(l.get("category"))
    m = re.match(r"restaurant \((.*)\)", c)
    if m:
        return "Restaurant – " + ", ".join(x.replace("_", " ").title() for x in m.group(1).split(", "))
    return title_case(c)


def suburb(l):
    s = tidy(l.get("suburb"))
    if s:
        return s
    m = re.search(r",\s*([A-Za-z' ]+?)\s+NSW", l.get("address_best") or "")
    if m:
        return m.group(1).strip()
    m = re.search(r"\s[-|–]\s*([A-Z][A-Za-z' ]+)$", tidy(l.get("name")))
    return m.group(1).strip() if m and m.group(1).strip().lower() != "newcastle" or m else ""


def address(l, sub):
    a = tidy(l.get("address_best") or l.get("full_address"))
    if a.endswith(", NSW") and sub:
        a = a[:-5] + f", {sub} NSW"
    return a


def site_status(l):
    s = (l.get("site_status") or "no website").lower()
    return next(v for k, v in SITE if s.startswith(k))


def real(s):
    return ", ".join(x for x in tidy(s).split("; ") if x and "mentioned" not in x)


def url(u):
    u = tidy(u)
    return ("https://" + u) if u and not u.startswith("http") else u


def platform(l):
    p = real(l.get("site_platform"))
    if p:
        return p
    tech = l.get("tech") or ""
    for name in ["Wix", "Squarespace", "WordPress", "Shopify", "Webflow", "GoDaddy"]:
        if name.lower() in tech.lower():
            return name
    return ""


COLS = [
    ("Priority", 11), ("Score", 7), ("Business", 32), ("Niche", 17), ("Type", 24), ("Suburb", 16), ("Address", 36),
    ("Phone", 15), ("Email", 30), ("Email check", 12), ("Website", 34), ("Website status", 17),
    ("Booking system", 16), ("Chat tool", 12), ("Site built with", 14), ("Takes reservations", 12), ("Why this score", 40), ("What to pitch", 52),
    ("Email subject", 34), ("Draft email", 60), ("Status", 12), ("Last contacted", 13), ("Next action", 20), ("Notes", 30),
]

rows = []
for l in sorted(leads, key=lambda x: (-x.get("score", 0), tidy(x.get("name")).lower())):
    email = tidy(l.get("email_best") or l.get("email"))
    d = drafts.get(email, {})
    band = (l.get("band") or "C")[0]
    rows.append([
        {"A": "A – Contact now", "B": "B – Later / visit", "C": "C – Park"}[band],
        l.get("score", 0),
        tidy(l.get("name")),
        NICHE.get(l.get("niche"), title_case(l.get("niche"))),
        category(l),
        suburb(l),
        address(l, suburb(l)),
        tidy(l.get("phone")),
        email,
        EMAIL.get(l.get("email_check"), "") if email else "",
        url(l.get("final_url") or l.get("website")),
        site_status(l),
        real(l.get("booking_tool")),
        real(l.get("chat_tool")),
        platform(l),
        title_case(l.get("takes_reservations")),
        tidy(l.get("score_reasons")).capitalize(),
        tidy(l.get("pitch_angle")),
        d.get("subject", ""),
        d.get("body", ""),
        "New",
        "", "", "",
    ])

wb = Workbook()
ws = wb.active
ws.title = "Leads"

NAVY, LIGHT, LINE = "1F3A5F", "F4F6F9", "D5DBE3"
thin = Side(style="thin", color=LINE)

# Title block
ws["A1"] = "Newcastle Lead List"
ws["A1"].font = Font(size=16, bold=True, color=NAVY)
total = len(rows)
a = sum(r[0].startswith("A") for r in rows)
ver = sum(r[9] == "Verified" for r in rows)
live = sum(r[11].startswith("Live") for r in rows)
ws["A2"] = (f"{total} businesses  |  {a} priority A  |  {live} live websites  |  {ver} verified emails  |  "
            f"{len(drafts)} draft emails (not sent)  |  Data © OpenStreetMap contributors")
ws["A2"].font = Font(size=10, color="5E6468")

HEADER_ROW = 4
for i, (name, width) in enumerate(COLS, 1):
    c = ws.cell(row=HEADER_ROW, column=i, value=name)
    c.font = Font(bold=True, color="FFFFFF")
    c.fill = PatternFill("solid", fgColor=NAVY)
    c.alignment = Alignment(vertical="center", wrap_text=True)
    ws.column_dimensions[get_column_letter(i)].width = width
ws.row_dimensions[HEADER_ROW].height = 30

idx = {name: i + 1 for i, (name, _) in enumerate(COLS)}
for r_i, row in enumerate(rows, HEADER_ROW + 1):
    for c_i, v in enumerate(row, 1):
        c = ws.cell(row=r_i, column=c_i, value=v)
        c.alignment = Alignment(vertical="top", wrap_text=c_i in (idx["Why this score"], idx["What to pitch"], idx["Draft email"], idx["Address"]))
        c.border = Border(bottom=thin)
        c.font = Font(size=10)
    # links
    w = ws.cell(row=r_i, column=idx["Website"])
    if w.value:
        w.hyperlink = w.value; w.font = Font(size=10, color="1F5F8B", underline="single")
    e = ws.cell(row=r_i, column=idx["Email"])
    if e.value:
        e.hyperlink = "mailto:" + e.value; e.font = Font(size=10, color="1F5F8B", underline="single")
    ws.cell(row=r_i, column=idx["Score"]).alignment = Alignment(horizontal="center", vertical="top")
    ws.row_dimensions[r_i].height = 15 if not row[idx["Draft email"] - 1] else 90

last = HEADER_ROW + len(rows)
ref = f"A{HEADER_ROW}:{get_column_letter(len(COLS))}{last}"
tab = Table(displayName="Leads", ref=ref)
tab.tableStyleInfo = TableStyleInfo(name="TableStyleLight1", showRowStripes=True)
ws.add_table(tab)

def colour(col, text, fill, font):
    L = get_column_letter(idx[col])
    ws.conditional_formatting.add(f"{L}{HEADER_ROW+1}:{L}{last}",
        CellIsRule(operator="equal", formula=[f'"{text}"'], fill=PatternFill("solid", fgColor=fill), font=Font(color=font, bold=True)))

colour("Priority", "A – Contact now", "D7F0DF", "1E6B3A")
colour("Priority", "B – Later / visit", "FFF1CC", "8A6100")
colour("Priority", "C – Park", "EEEEEE", "6B6B6B")
for t, f, fo in [("Live", "D7F0DF", "1E6B3A"), ("Live (blocks bots)", "E6F0F8", "1F5F8B"), ("Live (almost empty)", "FFF1CC", "8A6100"),
                 ("Down", "F9D9D9", "9B1C1C"), ("Not loading", "F9D9D9", "9B1C1C"), ("Parked / For sale", "F9D9D9", "9B1C1C"), ("No website", "EEEEEE", "6B6B6B")]:
    colour("Website status", t, f, fo)
for t, f, fo in [("Verified", "D7F0DF", "1E6B3A"), ("Bad domain", "F9D9D9", "9B1C1C"), ("Invalid", "F9D9D9", "9B1C1C")]:
    colour("Email check", t, f, fo)

ws.freeze_panes = ws.cell(row=HEADER_ROW + 1, column=idx["Business"] + 1)
ws.sheet_view.zoomScale = 90

out = os.path.join(DIR, "leads.xlsx")
wb.save(out)
print(f"Saved {out}: {total} rows, {a} priority A, {len(drafts)} with draft emails")
