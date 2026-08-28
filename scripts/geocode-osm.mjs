#!/usr/bin/env node
// Resolve the grounds that Wikidata and Wikipedia do not carry — high school
// fields, university pitches, municipal complexes — against OpenStreetMap, and
// write the results to data/osm-venues.json for build-data.mjs to consume.
//
// This is a separate, on-demand step rather than part of every build for two
// reasons: Nominatim's usage policy asks for one request a second and no bulk
// hammering, and keeping the OSM-derived coordinates in one reviewable file
// makes the ODbL surface of this dataset explicit instead of scattered.
//
//   OSM data is ODbL. Anything derived from this file must credit
//   "© OpenStreetMap contributors" and stays share-alike.
//   https://www.openstreetmap.org/copyright
//
// Usage: node scripts/geocode-osm.mjs [--write] [--refresh] [--limit N]
//   without --write it reports what it would resolve and changes nothing

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const clubsPath = path.join(root, "data", "clubs.geojson");
const rostersPath = path.join(root, "data", "rosters.json");
const outPath = path.join(root, "data", "osm-venues.json");
const USER_AGENT = "WorldXIMap/0.1 (https://github.com/mapzimus/world-xi-map)";

const args = process.argv.slice(2);
const write = args.includes("--write");
const refresh = args.includes("--refresh");
const limitIdx = args.indexOf("--limit");
const limit = limitIdx === -1 ? Infinity : Number(args[limitIdx + 1]);

// How far a match may sit from the town the league table names for the club.
// Wide enough for a suburban ground, tight enough that a same-named place in
// another state cannot win.
const MAX_KM = 40;
// The match must look like somewhere football is actually played, or the
// school/college campus that hosts it.
const OK_CATEGORY = /^(leisure|building|amenity|landuse|sport)$/;
const OK_TYPE = /^(stadium|pitch|sports_centre|track|park|recreation_ground|school|college|university|sports_hall|grandstand)$/;
const MIN_NAME_OVERLAP = 0.5;

// Token overlap alone cannot tell "Amerant Bank Field" from "Amerant Bank
// Arena" — two thirds of the words agree and they are different buildings.
// Venue nouns are grouped, and a match is refused when the groups disagree
// across the one boundary that matters: an indoor arena is never the pitch.
// "Stadium" against "Complex" is left alone, because the same ground is
// routinely described either way.
const VENUE_NOUN = /\b(stadium|fields?|pitch|bowl|grounds?|complex|cent(?:er|re)|park|sportsplex|campus|arena|coliseum)\b/gi;
const nounGroup = (w) =>
  /^(stadium|fields?|pitch|bowl|grounds?)$/i.test(w) ? "outdoor"
  : /^(complex|cent(?:er|re)|park|sportsplex|campus)$/i.test(w) ? "outdoor"
  : /^(arena|coliseum)$/i.test(w) ? "indoor" : null;
const nounGroups = (s) => [...new Set((String(s).match(VENUE_NOUN) ?? []).map(nounGroup).filter(Boolean))];
// Compare against the club's original venue name, never the shortened variant:
// the variants deliberately strip the noun, and "Amerant Bank" against
// "Amerant Bank Arena" has no noun left to disagree about.
function venueKindConflicts(query, candidate) {
  const a = nounGroups(query), b = nounGroups(candidate);
  return a.length > 0 && b.length > 0 && !a.some((g) => b.includes(g));
}

const R_KM = 6371;
const toRad = (v) => (v * Math.PI) / 180;
const haversineKm = (a, b) => {
  const dLat = toRad(b[1] - a[1]), dLon = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
};
const round5 = (n) => Math.round(n * 1e5) / 1e5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fold = (s) => String(s).toLowerCase().normalize("NFD")
  .replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
function nameOverlap(query, candidate) {
  const a = new Set(fold(query).split(" ").filter((w) => w.length > 2));
  const b = new Set(fold(candidate).split(" ").filter((w) => w.length > 2));
  if (!a.size) return 0;
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / a.size;
}

// OSM names a place slightly differently from a league table, so try a few
// honest reductions before giving up. Each is still the same name, shortened —
// never a different name.
function variants(venue) {
  const out = [];
  const push = (x) => {
    const t = String(x).replace(/\s+/g, " ").trim();
    if (t.length > 3 && !out.includes(t)) out.push(t);
  };
  push(venue);
  push(venue.replace(/&/g, " and "));
  const noParen = venue.replace(/\s*\([^)]*\)/g, "");
  push(noParen);
  const halves = noParen.split(/\s+at\s+/i);   // "X Stadium at Y High School"
  if (halves.length === 2) { push(halves[0]); push(halves[1]); }
  let trimmed = noParen;
  for (let i = 0; i < 2; i++) {
    const m = /^(.*)\s+(complex|center|centre|field|fields|stadium|park|campus|grounds?|facility)$/i.exec(trimmed);
    if (!m) break;
    trimmed = m[1];
    push(trimmed);
  }
  return out.slice(0, 5);
}

let lastRequest = 0;
async function nominatim(query) {
  const wait = 1200 - (Date.now() - lastRequest);   // policy: <= 1 request/second
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}` +
              `&format=jsonv2&limit=25`;
  for (let attempt = 0; ; attempt++) {
    let body = "";
    try {
      body = await (await fetch(url, { headers: { "User-Agent": USER_AGENT } })).text();
      return JSON.parse(body);
    } catch (e) {
      if (attempt >= 3) throw new Error(`${query}: ${String(e).slice(0, 60)} :: ${body.slice(0, 80)}`);
      await sleep(4000 * 2 ** attempt);
    }
  }
}

const clubs = JSON.parse(fs.readFileSync(clubsPath, "utf8"));
const rosters = JSON.parse(fs.readFileSync(rostersPath, "utf8"));
const existing = !refresh && fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, "utf8")) : { venues: {} };
const resolved = { ...(existing.venues ?? {}) };

const targets = [];
for (const f of clubs.features) {
  const p = f.properties;
  if (p.precision !== "city") continue;                 // already on its ground
  if (resolved[p.id] !== undefined && !refresh) continue; // cached, hit or miss
  const entry = (rosters[p.leagueKey] ?? []).find((e) => e.name === p.name);
  if (!entry?.venue) continue;                           // nothing to search for
  targets.push({ id: p.id, club: p.name, league: p.leagueKey, venue: entry.venue, town: f.geometry.coordinates });
}

console.log(`${targets.length} club(s) to look up (${Object.keys(resolved).length} already cached)`);
let hits = 0, misses = 0;

for (const t of targets.slice(0, limit)) {
  let results = [], usedQuery = "";
  for (const v of variants(t.venue)) {
    try {
      const r = await nominatim(v);
      if (r.length) { results = r; usedQuery = v; break; }
    } catch (e) { console.error(`  ! ${e.message}`); }
  }
  const best = results
    .map((x) => ({
      name: x.name || x.display_name,
      category: x.category, type: x.type,
      osm: `${x.osm_type}/${x.osm_id}`,
      coord: [round5(+x.lon), round5(+x.lat)],
      km: haversineKm(t.town, [+x.lon, +x.lat]),
      overlap: nameOverlap(usedQuery, x.name || x.display_name),
    }))
    .filter((x) => x.km <= MAX_KM && OK_CATEGORY.test(x.category) && OK_TYPE.test(x.type) &&
                   x.overlap >= MIN_NAME_OVERLAP && !venueKindConflicts(t.venue, x.name))
    .sort((a, b) => b.overlap - a.overlap || a.km - b.km)[0];

  if (best) {
    hits++;
    resolved[t.id] = {
      club: t.club, league: t.league, venue: t.venue,
      matched: best.name, osm: best.osm, tag: `${best.category}=${best.type}`,
      coord: best.coord, kmFromTown: Math.round(best.km * 10) / 10,
    };
    console.log(`  ok   ${t.club.slice(0, 26).padEnd(28)} ${t.venue.slice(0, 30).padEnd(32)} -> ${best.name.slice(0, 28)} (${best.osm}, ${best.km.toFixed(1)} km)`);
  } else {
    misses++;
    resolved[t.id] = null;   // remembered so a re-run does not ask again
    console.log(`  --   ${t.club.slice(0, 26).padEnd(28)} ${t.venue.slice(0, 30)}`);
  }
}

const found = Object.values(resolved).filter(Boolean).length;
console.log(`\n${hits} resolved, ${misses} not found in OSM this run · ${found} grounds in the file overall`);

if (!write) {
  console.log("nothing written — re-run with --write");
} else {
  fs.writeFileSync(outPath, JSON.stringify({
    note: "Ground coordinates resolved from OpenStreetMap for clubs Wikidata and Wikipedia do not cover. " +
          "Regenerate with scripts/geocode-osm.mjs.",
    licence: "Data © OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright",
    generated: new Date().toISOString().slice(0, 10),
    venues: resolved,
  }, null, 1) + "\n");
  console.log(`wrote ${outPath}`);
}
