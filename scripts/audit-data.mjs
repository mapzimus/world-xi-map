#!/usr/bin/env node
// Check data/clubs.geojson for the defects that regeneration can introduce
// quietly: duplicate identities, a club that drifted to the wrong continent, a
// placeholder where a stadium name should be, an impossible capacity.
//
// Exits non-zero if anything is found, so it can gate a commit.
// Usage: node scripts/audit-data.mjs [--quiet]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const data = JSON.parse(fs.readFileSync(path.join(root, "data", "clubs.geojson"), "utf8"));
const quiet = process.argv.includes("--quiet");
const osmPath = path.join(root, "data", "osm-venues.json");
const osmVenues = fs.existsSync(osmPath) ? (JSON.parse(fs.readFileSync(osmPath, "utf8")).venues ?? {}) : {};
const groundPath = path.join(root, "data", "ground-locations.json");
const groundLocations = fs.existsSync(groundPath)
  ? (JSON.parse(fs.readFileSync(groundPath, "utf8")).venues ?? {})
  : {};
const campusPath = path.join(root, "data", "ncaa-campuses.json");
const ncaaCampuses = fs.existsSync(campusPath)
  ? (JSON.parse(fs.readFileSync(campusPath, "utf8")).campuses ?? {})
  : {};
const boundsPath = path.join(root, "data", "us-state-bounds.json");
const stateBounds = fs.existsSync(boundsPath)
  ? (JSON.parse(fs.readFileSync(boundsPath, "utf8")).bounds ?? {})
  : {};
const overridesPath = path.join(root, "data", "overrides.json");
const overrides = fs.existsSync(overridesPath) ? JSON.parse(fs.readFileSync(overridesPath, "utf8")) : {};

const features = data.features;
const leagues = data.metadata.leagues;
const prop = (f) => f.properties;
const issues = [];
const flag = (category, message) => issues.push({ category, message });

const byLeague = new Map();
for (const f of features) {
  if (!byLeague.has(prop(f).leagueKey)) byLeague.set(prop(f).leagueKey, []);
  byLeague.get(prop(f).leagueKey).push(f);
}

// --- identity -------------------------------------------------------------
const ids = features.map((f) => prop(f).id);
for (const id of new Set(ids.filter((v, i) => ids.indexOf(v) !== i))) {
  flag("identity", `duplicate id ${id} — the frontend keys every index by it, so one marker overwrites the other`);
}
for (const f of features) if (!prop(f).id) flag("identity", `${prop(f).name}: no id`);
// A name that is just a Wikidata identifier means a label lookup fell through;
// it reached the map once, as "Q582342" beside a perfectly good crest.
for (const f of features) {
  if (/^Q\d+$/.test(prop(f).name)) flag("identity", `${prop(f).id}: name is a bare Wikidata id, not a club name`);
}
for (const [key, fs_] of byLeague) {
  const names = fs_.map((f) => prop(f).name);
  for (const n of new Set(names.filter((v, i) => names.indexOf(v) !== i))) {
    flag("roster", `${key}: "${n}" appears twice`);
  }
}

// --- metadata agrees with the features ------------------------------------
for (const l of leagues) {
  const n = (byLeague.get(l.key) ?? []).length;
  if (n !== l.count) flag("metadata", `${l.key}: metadata says ${l.count} clubs, features have ${n}`);
  if (n === 0) flag("metadata", `${l.key}: no clubs`);
}
const groupKeys = new Set(data.metadata.groups.map((g) => g.key));
for (const l of leagues) if (!groupKeys.has(l.group)) flag("metadata", `${l.key}: unknown group "${l.group}"`);

// --- a club plays in one league per country ---------------------------------
// One Wikidata item in two men's leagues of the same country means a roster is
// wrong: either a season stale, or an extractor that swept up a table it should
// not have. That is exactly how a location map put six extra clubs into
// Superettan and a pivoted stadium table put three into the Scottish
// Championship — invisible to every other check here, since each club placed
// fine and drew a crest.
//
// A men's and a women's league legitimately share an item: most women's sides
// have no separate item, so the club's own is used for both. Pairs differing
// only by gender are therefore not a conflict.
// A US club really can enter a USL League Two side and a UPSL one in the same
// summer, so the open amateur tiers are excluded — there the pairing is a fact
// about American soccer, not a defect.
const OPEN_TIERS = new Set(["upsl", "npsl", "apsl", "wpsl", "uws", "uws2", "mwpl", "gcpl", "usl2", "wleague"]);
const tierClash = [];
{
  const byQid = new Map();
  for (const f of features) {
    const p = prop(f);
    if (!p.qid) continue;
    if (!byQid.has(p.qid)) byQid.set(p.qid, []);
    byQid.get(p.qid).push(p);
  }
  for (const [qid, entries] of byQid) {
    const seen = new Map();
    for (const e of entries) {
      if (OPEN_TIERS.has(e.leagueKey)) continue;
      const k = `${e.country}|${e.gender}`;
      if (seen.has(k) && seen.get(k) !== e.league) {
        tierClash.push(`${e.name} (${qid}) — ${e.country}, ${e.gender}: ${seen.get(k)} and ${e.league}`);
      }
      seen.set(k, e.league);
    }
  }
}

// --- geometry -------------------------------------------------------------
const R_KM = 6371;
const toRad = (v) => (v * Math.PI) / 180;
const haversineKm = (a, b) => {
  const dLat = toRad(b[1] - a[1]), dLon = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
};
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

for (const f of features) {
  const [lng, lat] = f.geometry?.coordinates ?? [];
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) flag("coords", `${prop(f).name}: coordinate is not a pair of numbers`);
  else if (lng === 0 && lat === 0) flag("coords", `${prop(f).name}: sitting on null island`);
  else if (Math.abs(lat) > 85) flag("coords", `${prop(f).name}: latitude ${lat}`);
}
// a club far from its league's centre is usually a geocode that matched the
// same stadium name on another continent
for (const [key, fs_] of byLeague) {
  if (fs_.length < 4) continue;
  const centre = [median(fs_.map((f) => f.geometry.coordinates[0])), median(fs_.map((f) => f.geometry.coordinates[1]))];
  // A campus point never went through a name geocode — it is the institution's
  // own coordinate — so it cannot be the wrong-continent match this check is
  // looking for, and NCAA divisions really do run from Honolulu to Maine.
  // build-data.mjs still bbox-checks these.
  const distances = fs_.filter((f) => prop(f).precision !== "campus")
    .map((f) => ({ f, km: haversineKm(centre, f.geometry.coordinates) }));
  if (distances.length < 4) continue;
  const typical = median(distances.map((d) => d.km)) || 1;
  for (const { f, km } of distances) {
    if (km > Math.max(2500, typical * 8)) {
      flag("coords", `${key}: ${prop(f).name} is ${Math.round(km)} km from the league centre (typical ${Math.round(typical)} km)`);
    }
  }
}

// --- what the popup will show ---------------------------------------------
const PLACEHOLDER = /^(tbd|tba|n\/?a|none|unknown|-|—|–)$/i;
for (const f of features) {
  const v = prop(f).venue;
  if (v == null) continue; // an unknown ground is honest; the popup says so
  if (PLACEHOLDER.test(v.trim())) flag("venue", `${prop(f).leagueKey}/${prop(f).name}: "${v}" is a placeholder, not a stadium`);
  else if (/\)[A-Z]/.test(v) || v.length > 60) flag("venue", `${prop(f).leagueKey}/${prop(f).name}: "${v}" looks like two grounds run together`);
}
for (const f of features) {
  const c = prop(f).capacity;
  if (c == null) continue;
  if (!Number.isInteger(c) || c <= 0) flag("capacity", `${prop(f).name}: capacity ${c}`);
  else if (c > 120000) flag("capacity", `${prop(f).leagueKey}/${prop(f).name}: capacity ${c} is larger than any real ground`);
}
// Things that are not clubs but pass every structural test. Extraction reads
// league-article tables, which also link managers and, in the Indonesian and
// Uzbek cases, national sides — Brazil and the Netherlands even have a home
// venue, so they placed cleanly and only a bbox warning betrayed them. The
// extractor now excludes humans and representative teams; this is the net under
// it, because the next variant will not announce itself either.
const NOT_A_CLUB = [
  [/\bnational\b.*\bteam\b/i, "a national side, not a club"],
  [/\b(men's|women's)\s+national\b/i, "a national side, not a club"],
  [/\bnational football team\b/i, "a national side, not a club"],
  [/\b(under-\d+|U-?\d+)\s+national\b/i, "a national youth side, not a club"],
];
for (const f of features) {
  for (const [re, why] of NOT_A_CLUB) {
    if (re.test(prop(f).name)) { flag("roster", `${prop(f).leagueKey}/${prop(f).name}: ${why}`); break; }
  }
}

// An NCAA ground came from the stadium article the programme's infobox linked
// to. If that article turned out to be another school's ground, or the wrong
// "Wildcat Stadium", the giveaway is distance from the programme's own campus.
for (const f of features) {
  if (prop(f).precision !== "venue") continue;
  const rec = ncaaCampuses[prop(f).id.split("@")[0]];
  // rec.campus on a record the extractor already resolved to a ground;
  // rec.coord where the record is still the campus and build-data found the
  // ground by searching near it.
  const campusAt = rec?.campus ?? (rec?.precision === "campus" ? rec.coord : null);
  if (!campusAt) continue;
  const km = haversineKm(campusAt, f.geometry.coordinates);
  if (km > 40) {
    flag("coords", `${prop(f).name}: ${prop(f).venue ?? "its ground"} is ${Math.round(km)} km from the campus`);
  }
}

// A college programme resolved by name can land on a real university in the
// wrong place — Manchester University is in Indiana, the University of
// Manchester is in England. The NCAA records a state; check against it.
for (const [id, rec] of Object.entries(ncaaCampuses)) {
  const b = rec.state ? stateBounds[rec.state] : null;
  if (!b || !rec.coord) continue;
  const [x, y] = rec.coord;
  if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) {
    flag("coords", `${rec.name} (${id}): placed outside ${rec.state}, at ${rec.coord} via ${rec.article}`);
  }
}

const KNOWN_SOURCES = new Set(["wikidata", "wikipedia", "osm", "census", "override"]);
// A club in two leagues carries an id qualified with the league ("Q16958734@usl2"),
// but the hand-resolved files are keyed by the bare id. build-data.mjs falls back
// to the base; so must this, or a correctly-sourced ground reads as untraceable.
const base = (id) => String(id).split("@")[0];
const traced = (table, id, src) => table[id]?.source === src || table[base(id)]?.source === src;
for (const f of features) {
  if (!["venue", "city", "campus", "club"].includes(prop(f).precision)) flag("precision", `${prop(f).name}: precision "${prop(f).precision}"`);
  if (!KNOWN_SOURCES.has(prop(f).source)) flag("provenance", `${prop(f).name}: source "${prop(f).source}"`);
  // an OSM-derived point is the ODbL part of this dataset; it must be listed in
  // data/osm-venues.json so the attribution can be traced back to a feature
  if (prop(f).source === "osm"
      && !osmVenues[prop(f).id] && !osmVenues[base(prop(f).id)]
      && !traced(groundLocations, prop(f).id, "osm")
      && !traced(ncaaCampuses, prop(f).id, "osm")
      && !traced(overrides, prop(f).id, "osm")) {
    flag("provenance", `${prop(f).name}: sourced from OSM but traceable to none of data/osm-venues.json, data/ground-locations.json or a declared override`);
  }
  // the census geocoder is public domain, but the claim still has to be
  // traceable to the list that made it
  if (prop(f).source === "census"
      && !traced(groundLocations, prop(f).id, "census")
      && !traced(ncaaCampuses, prop(f).id, "census")) {
    flag("provenance", `${prop(f).name}: sourced from the census geocoder but not listed in data/ground-locations.json or data/ncaa-campuses.json`);
  }
  const { crest, wikidata, qid } = prop(f);
  // A crest is either hotlinked from Wikimedia or committed under data/crests
  // and addressed relative to the data file. A local one has to actually be
  // there — a path in the geojson pointing at a missing file would render as a
  // broken image with nothing else to say so.
  if (crest) {
    if (/^crests\/[^/]+\.png$/.test(crest)) {
      if (!fs.existsSync(path.join(root, "data", crest))) {
        flag("crests", `${prop(f).name}: crest file data/${crest} is missing`);
      }
    } else if (!/^https:\/\/(upload|commons)\.wikimedia\.org\//.test(crest)) {
      flag("links", `${prop(f).name}: crest served from ${String(crest).slice(0, 60)}`);
    }
  }
  if (qid && wikidata !== `https://www.wikidata.org/wiki/${qid}`) flag("links", `${prop(f).name}: wikidata link does not match its qid`);
  if (!qid && wikidata !== null) flag("links", `${prop(f).name}: no qid but a wikidata link`);
}

// --- report ---------------------------------------------------------------
const counts = (key) => features.reduce((n, f) => n + (prop(f)[key] ? 1 : 0), 0);
const byPrecision = (p) => features.filter((f) => prop(f).precision === p).length;
if (!quiet) {
  console.log(`${features.length} clubs · ${leagues.length} leagues · generated ${data.metadata.generated}`);
  console.log(`  ${byPrecision("venue")} on their ground, ${byPrecision("campus")} on a campus, ${byPrecision("city")} on their town, ${byPrecision("club")} on their own point`);
  console.log(`  ${counts("capacity")} with a capacity, ${counts("crest")} with a crest, ` +
              `${features.filter((f) => !prop(f).qid).length} with no Wikidata item`);
  const bySource = {};
  for (const f of features) bySource[prop(f).source] = (bySource[prop(f).source] ?? 0) + 1;
  console.log(`  coordinates by source: ${Object.entries(bySource).map(([k, v]) => `${k} ${v}`).join(", ")}`);
}
// Clubs the pipeline could not place on a ground sit on their town's centre,
// and where several shared one they are spread onto a small ring so each is
// clickable. Two things have to hold, or the spread is inventing a location
// rather than making one legible.
{
  const spread = features.filter((f) => prop(f).spread);
  // 1. no two town-placed clubs are left on the same point
  const at = new Map();
  for (const f of features) {
    if (prop(f).precision !== "city") continue;
    const k = f.geometry.coordinates.join(",");
    at.set(k, (at.get(k) ?? 0) + 1);
  }
  for (const [k, n] of at) if (n > 1) flag("spread", `${n} town-placed clubs still share ${k}`);

  // 2. every club stays inside the town it belongs to, measured against the
  //    centre the pipeline recorded on it. An earlier version of this check
  //    inferred the centre by bucketing nearby points, which merged two rings
  //    3.7 km apart and flagged four clubs that were never more than 480 m out.
  const R_KM = 6371.0088, rad = (d) => (d * Math.PI) / 180;
  const km = (a, b) => {
    const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
    return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  };
  for (const f of spread) {
    const centre = prop(f).spread;
    if (!Array.isArray(centre) || centre.length !== 2) {
      flag("spread", `${prop(f).name} is marked spread but records no town centre`);
      continue;
    }
    const d = km(centre, f.geometry.coordinates);
    if (d > 0.801) flag("spread", `${prop(f).name} sits ${Math.round(d * 1000)} m from its town centre, past the 800 m ring`);
  }
  if (spread.length) console.log(`  ${spread.length} town-placed clubs spread off a shared centre`);
}

// A club in two tiers of one country means a roster is out of date, not that
// the data is malformed — and the leagues it still catches are pinned to an
// older season than the tier below them, which is a backlog to work through
// rather than a reason to refuse the build. It is reported every run so it
// cannot quietly grow.
if (tierClash.length) {
  console.log(`\n${tierClash.length} club(s) in two tiers of one country — a roster is a season behind:`);
  for (const c of tierClash) console.log(`  ${c}`);
}

if (!issues.length) {
  console.log("no issues found");
  process.exit(0);
}
const byCategory = new Map();
for (const i of issues) {
  if (!byCategory.has(i.category)) byCategory.set(i.category, []);
  byCategory.get(i.category).push(i.message);
}
console.error(`\n${issues.length} issue(s):`);
for (const [category, messages] of byCategory) {
  console.error(`\n${category} (${messages.length})`);
  for (const m of messages) console.error(`  - ${m}`);
}
process.exit(1);
