#!/usr/bin/env node
// Re-checks data/ground-locations.json against the geocoders that produced it.
//
// That file is the one hand-curated part of the pipeline: for each club whose
// venue Wikidata and Wikipedia do not carry, somebody read the club's own
// published ground and wrote down the address (or the place name) it resolves
// to. Choosing the ground is judgement and cannot be re-run; turning it into a
// coordinate is mechanical, and this script re-runs exactly that half, so a
// stale or mistyped row shows up as drift rather than sitting there looking
// authoritative.
//
//   node scripts/verify-grounds.mjs                 # every entry
//   node scripts/verify-grounds.mjs --source census # only one geocoder
//   node scripts/verify-grounds.mjs --max-km 0.5    # tighten the tolerance
//
// Exits non-zero if any entry drifts further than --max-km (default 1 km) or
// stops resolving at all. Entries whose note says they were placed on a street
// (because the site itself is not mapped) carry no address to re-check and are
// reported as skipped, not as failures.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const MAX_KM = Number(arg("--max-km", "1"));
const ONLY = arg("--source", null);

const UA = { "User-Agent": "WorldXIMap/0.1 (https://github.com/mapzimus/world-xi-map)" };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const R = 6371, rad = (v) => (v * Math.PI) / 180;
const km = (a, b) => {
  const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};

// Nominatim asks for one request a second; 1.2s leaves room for clock drift.
let last = 0;
async function nominatim(q) {
  const wait = 1200 - (Date.now() - last);
  if (wait > 0) await nap(wait);
  last = Date.now();
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&limit=5`;
  for (let attempt = 0; ; attempt++) {
    try { return JSON.parse(await (await fetch(url, { headers: UA })).text()); }
    catch (e) { if (attempt >= 2) throw e; await nap(4000 * 2 ** attempt); }
  }
}
async function census(address) {
  const url = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress" +
    `?address=${encodeURIComponent(address)}&benchmark=Public_AR_Current&format=json`;
  for (let attempt = 0; ; attempt++) {
    try {
      const j = JSON.parse(await (await fetch(url)).text());
      const m = j.result.addressMatches[0];
      return m ? [m.coordinates.x, m.coordinates.y] : null;
    } catch (e) { if (attempt >= 2) throw e; await nap(2000); }
  }
}

const file = path.join(root, "data", "ground-locations.json");
const { venues } = JSON.parse(fs.readFileSync(file, "utf8"));

let ok = 0, skipped = 0;
const drifted = [];
for (const [id, v] of Object.entries(venues)) {
  if (ONLY && v.source !== ONLY) continue;
  const query = v.address ?? v.query ?? null;
  // A wikipedia-sourced row is a coordinate lifted straight from an article and
  // a street-placed row has nothing to re-geocode; neither has a query to redo.
  if (!query || v.source === "wikipedia") {
    skipped++;
    console.log(`  skip ${id.padEnd(44)} ${v.venue ?? "?"} (${v.source}, nothing to re-run)`);
    continue;
  }
  // The question is "does this query still find this place", not "is this place
  // still the top hit": several of these names are shared across the country
  // (there is more than one St. Louis Park High School), and the original pass
  // already picked among the results by distance from the club's town. So take
  // the closest result to the recorded coordinate — matching the recorded OSM
  // id when there is one — and measure the drift from that.
  let found = null;
  try {
    if (v.source === "census") {
      found = await census(query);
    } else {
      const rows = await nominatim(query);
      const byId = v.osm && rows.find((r) => `${r.osm_type}/${r.osm_id}` === v.osm);
      const candidates = byId ? [byId] : rows;
      found = candidates
        .map((r) => [+r.lon, +r.lat])
        .sort((a, b) => km(v.coord, a) - km(v.coord, b))[0] ?? null;
    }
  } catch (e) {
    drifted.push(`${id}: ${v.source} lookup failed — ${e.message}`);
    continue;
  }
  if (!found) { drifted.push(`${id}: "${query}" no longer resolves (${v.source})`); continue; }
  const d = km(v.coord, found);
  if (d > MAX_KM) {
    drifted.push(`${id}: ${v.venue ?? "?"} now geocodes ${d.toFixed(2)} km away (${v.source})`);
  } else {
    ok++;
    console.log(`  ok   ${id.padEnd(44)} ${(v.venue ?? "?").slice(0, 34).padEnd(36)} ${d.toFixed(2)} km`);
  }
}

console.log(`\n${ok} unchanged, ${skipped} skipped, ${drifted.length} drifted (tolerance ${MAX_KM} km)`);
for (const d of drifted) console.error(`DRIFT ${d}`);
process.exit(drifted.length ? 1 : 0);
