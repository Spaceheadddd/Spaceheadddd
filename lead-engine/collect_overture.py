"""Lead engine, step 1b: collect businesses from Overture Maps Places (open data from Meta, Microsoft,
Amazon, Foursquare and others) and merge them into leads.json with the OpenStreetMap results.
Overture usually has far more websites and phones than OpenStreetMap.

Source:  https://docs.overturemaps.org/guides/places/
Licence: places data is CDLA-Permissive-2.0 (some sources Apache-2.0) - commercial use allowed with attribution.
Tool:    overturemaps CLI (MIT) - pip install overturemaps

Usage:   python3 collect_overture.py
"""
import json, os, re, subprocess, sys

DIR = os.path.dirname(os.path.abspath(__file__))
CFG = json.load(open(os.path.join(DIR, "config.json")))
LEADS = os.path.join(DIR, "leads.json")


def bbox_union(areas):
    b = [a["bbox"] for a in areas.values()]
    return [min(x[0] for x in b), min(x[1] for x in b), max(x[2] for x in b), max(x[3] for x in b)]


def area_of(lon, lat):
    for name, a in CFG["areas"].items():
        w, s, e, n = a["bbox"]
        if w <= lon <= e and s <= lat <= n:
            return name
    return ""


def niche_of(cat):
    for niche, rule in CFG["niches"].items():
        if cat in rule.get("overture_exclude", []):
            return None
        if cat in rule.get("overture", []) or (rule.get("overture_suffix") and cat.endswith(rule["overture_suffix"])):
            return niche
    return None


def pretty(cat):
    if cat.endswith("_restaurant"):
        return "restaurant (" + cat[: -len("_restaurant")].replace("_", " ") + ")"
    return cat.replace("_", " ")


def domain(u):
    m = re.match(r"(?:https?://)?(?:www\.)?([^/:?#]+)", (u or "").strip().lower())
    return m.group(1) if m else ""


def digits(p):
    d = re.sub(r"\D", "", p or "")
    return d[-9:] if len(d) >= 9 else d


def key(l):
    return l.get("domain") or digits(l.get("phone")) or (l.get("name", "").lower() + "|" + l.get("suburb", "").lower())


def main():
    out = os.path.join(DIR, "overture.geojsonl")
    w, s, e, n = bbox_union(CFG["areas"])
    print(f"Downloading Overture places for bbox {w},{s},{e},{n} ...")
    subprocess.run(["overturemaps", "download", f"--bbox={w},{s},{e},{n}", "-f", "geojsonseq", "--type=place", "-o", out], check=True)

    found = []
    for line in open(out):
        f = json.loads(line)
        p = f["properties"]
        if p.get("operating_status") and p["operating_status"] != "open":
            continue
        cat = (p.get("taxonomy") or {}).get("primary") or ""
        niche = niche_of(cat)
        if not niche or (p.get("confidence") or 0) < 0.5:
            continue
        lon, lat = f["geometry"]["coordinates"][:2]
        addr = (p.get("addresses") or [{}])[0] or {}
        web = (p.get("websites") or [""])[0] or ""
        suburb = addr.get("locality") or ""
        street = addr.get("freeform") or ""
        full = f"{street}, {suburb} NSW {addr.get('postcode') or ''}".strip().strip(",") if street else ""
        socials = p.get("socials") or []
        found.append({
            "id": "ovt-" + f["id"], "name": (p.get("names") or {}).get("primary") or "", "niche": niche, "category": pretty(cat),
            "suburb": suburb, "address": street, "postcode": addr.get("postcode") or "", "full_address": full,
            "phone": (p.get("phones") or [""])[0] or "", "website": web, "domain": domain(web),
            "email": (p.get("emails") or [""])[0] or "",
            "facebook": next((x for x in socials if "facebook" in x), ""), "instagram": next((x for x in socials if "instagram" in x), ""),
            "hours": "", "takes_reservations": "", "lat": lat, "lon": lon, "area": area_of(lon, lat),
            "source": "overture", "overture_confidence": p.get("confidence"), "status": "new",
        })
    print(f"Overture: {len(found)} matching businesses")

    leads = json.load(open(LEADS)) if os.path.exists(LEADS) else []
    index = {key(l): l for l in leads}
    added = merged = 0
    for o in found:
        k = key(o)
        if k in index:  # same business from OSM: fill gaps only
            l = index[k]
            for f_ in ["phone", "website", "domain", "email", "facebook", "instagram", "suburb", "postcode", "full_address"]:
                if not l.get(f_) and o.get(f_):
                    l[f_] = o[f_]
            l["source"] = "openstreetmap+overture"
            merged += 1
        else:
            leads.append(o); index[k] = o; added += 1
    json.dump(leads, open(LEADS, "w"), indent=2)
    web = sum(1 for l in leads if l.get("website"))
    print(f"Merged {merged} into existing leads, added {added} new. Total {len(leads)}, with website {web} ({round(100*web/max(1,len(leads)))}%).")


if __name__ == "__main__":
    sys.exit(main())
