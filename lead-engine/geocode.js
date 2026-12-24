// Fill missing suburb / postcode / street from map coordinates using OpenStreetMap Nominatim (free).
// Usage policy: max 1 request a second, identify the app, credit OSM. https://operations.osmfoundation.org/policies/nominatim/
// Usage: node geocode.js  (reads and writes leads.json)
const fs = require("fs");
const path = require("path");
const FILE = path.join(__dirname, "leads.json");
const leads = JSON.parse(fs.readFileSync(FILE, "utf8"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const todo = leads.filter((l) => l.lat && l.lon && (!l.suburb || !l.postcode));
  console.log(`Looking up ${todo.length} addresses (1 per second)...`);
  let n = 0;
  for (const l of todo) {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${l.lat}&lon=${l.lon}`,
        { headers: { "user-agent": "lead-engine/0.1 (local business research)" }, signal: AbortSignal.timeout(15000) });
      const a = (await r.json()).address || {};
      l.suburb = l.suburb || a.suburb || a.town || a.village || a.city_district || a.city || "";
      l.postcode = l.postcode || a.postcode || "";
      if (!l.address && a.road) l.address = [a.house_number, a.road].filter(Boolean).join(" ");
      const street = l.address || "";
      const place = [l.suburb, "NSW", l.postcode].filter(Boolean).join(" ");
      if (!l.full_address || /, NSW$|^, /.test(l.full_address)) l.full_address = street ? `${street}, ${place}` : place;
      if (!l.address_best || /, NSW$/.test(l.address_best)) l.address_best = l.full_address;
      l.address_source = l.address_source || "map coordinates (Nominatim)";
    } catch (e) { /* skip */ }
    if (++n % 50 === 0) console.log(`  ${n}/${todo.length}`);
    await wait(1100);
  }
  fs.writeFileSync(FILE, JSON.stringify(leads, null, 2));
  console.log(`Done. Suburb now known for ${leads.filter((l) => l.suburb).length}/${leads.length}`);
})();
