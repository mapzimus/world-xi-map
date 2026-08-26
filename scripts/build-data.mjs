#!/usr/bin/env node
// Build data/clubs.geojson from the curated rosters in data/rosters.json.
//
// Rosters are hand-curated (Wikidata's league-membership statements are too
// dirty to derive a season roster from — thousands of stale P118 statements,
// and the 2025-26 season items carry no participant lists). Per club QID,
// Wikidata supplies the home venue (P115), its coordinates (P625) and
// capacity (P1083), the crest (P154, a Commons file), and colors (P6364).
//
// Usage: node scripts/build-data.mjs [--refresh] [--check]
//   --refresh  ignore cached SPARQL responses in .cache/
//   --check    verify only, do not write data/clubs.geojson
//
// Hand-corrections live in data/overrides.json keyed by club QID; they are
// merged after everything else so they survive regeneration.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cacheDir = path.join(root, ".cache");
const outPath = path.join(root, "data", "clubs.geojson");
const rostersPath = path.join(root, "data", "rosters.json");
const overridesPath = path.join(root, "data", "overrides.json");

const ENDPOINT = "https://query.wikidata.org/sparql";
const USER_AGENT = "WorldXIMap/0.1 (https://github.com/mapzimus/world-xi-map)";

const LEAGUES = [
  { key: "epl",        label: "Premier League",                 country: "England",       gender: "men",   color: "#7c5cff", bbox: [-7, 49.8, 2.1, 56] },
  { key: "laliga",     label: "La Liga",                        country: "Spain",         gender: "men",   color: "#ff5a3c", bbox: [-18.5, 27.5, 4.5, 44] },
  { key: "bundesliga", label: "Bundesliga",                     country: "Germany",       gender: "men",   color: "#f0c23a", bbox: [5.5, 47.2, 15.1, 55.1] },
  { key: "seriea",     label: "Serie A",                        country: "Italy",         gender: "men",   color: "#2ec4a2", bbox: [6.5, 36.5, 18.6, 47.2] },
  { key: "ligue1",     label: "Ligue 1",                        country: "France",        gender: "men",   color: "#4aa3ff", bbox: [-5.2, 41.2, 9.7, 51.2] },
  { key: "wsl",        label: "Women's Super League",           country: "England",       gender: "women", color: "#ff7ab8", bbox: [-7, 49.8, 2.1, 56] },
  { key: "nwsl",       label: "National Women's Soccer League", country: "United States", gender: "women", color: "#9be15d", bbox: [-125, 24, -66, 49.5] },
];

const args = new Set(process.argv.slice(2));
const refresh = args.has("--refresh");
const checkOnly = args.has("--check");

async function sparql(name, query) {
  const cacheFile = path.join(cacheDir, `${name}.json`);
  if (!refresh && fs.existsSync(cacheFile)) {
    return JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  }
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/sparql-results+json",
      "User-Agent": USER_AGENT,
    },
    body: new URLSearchParams({ query }),
  });
  if (!res.ok) throw new Error(`WDQS ${res.status} for ${name}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify(json));
  await new Promise((r) => setTimeout(r, 1500));
  return json;
}

function detailsQuery(qids) {
  return `SELECT ?club ?venue ?venueLabel ?coord ?capacity ?logo ?colorLabel ?article WHERE {
  VALUES ?club { ${qids.map((q) => `wd:${q}`).join(" ")} }
  OPTIONAL { ?article schema:about ?club ; schema:isPartOf <https://en.wikipedia.org/> . }
  OPTIONAL {
    ?club p:P115 ?venueSt .
    ?venueSt ps:P115 ?venue .
    FILTER NOT EXISTS { ?venueSt wikibase:rank wikibase:DeprecatedRank . }
    FILTER NOT EXISTS { ?venueSt pq:P582 ?venueEnd . }
    OPTIONAL { ?venue wdt:P625 ?coord . }
    OPTIONAL { ?venue wdt:P1083 ?capacity . }
  }
  OPTIONAL { ?club wdt:P154 ?logo . }
  OPTIONAL { ?club wdt:P6364 ?color . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`;
}

const qidOf = (uri) => uri.replace(/^http:\/\/www\.wikidata\.org\/entity\//, "");

function parsePoint(wkt) {
  const m = /^Point\(([-\d.eE]+) ([-\d.eE]+)\)$/.exec(wkt || "");
  if (!m) return null;
  return [Math.round(Number(m[1]) * 1e5) / 1e5, Math.round(Number(m[2]) * 1e5) / 1e5];
}

// rows -> per-club record; a club repeats across venues/colors
function collect(rows) {
  const clubs = new Map();
  for (const b of rows) {
    const qid = qidOf(b.club.value);
    let c = clubs.get(qid);
    if (!c) {
      c = { qid, venues: [], colors: new Set(), logo: null };
      clubs.set(qid, c);
    }
    if (b.logo && !c.logo) c.logo = b.logo.value;
    if (b.article && !c.article) c.article = decodeURIComponent(b.article.value.replace("https://en.wikipedia.org/wiki/", "")).replaceAll("_", " ");
    if (b.colorLabel) c.colors.add(b.colorLabel.value);
    if (b.venue) {
      const vq = qidOf(b.venue.value);
      let v = c.venues.find((x) => x.qid === vq);
      if (!v) {
        v = { qid: vq, name: b.venueLabel?.value ?? vq, coord: null, capacity: null };
        c.venues.push(v);
      }
      if (!v.coord && b.coord) v.coord = parsePoint(b.coord.value);
      if (!v.capacity && b.capacity) v.capacity = Math.round(Number(b.capacity.value));
    }
  }
  for (const c of clubs.values()) {
    // prefer a venue that has a coordinate; break ties by capacity
    c.venues.sort((a, b) => (b.coord ? 1 : 0) - (a.coord ? 1 : 0) || (b.capacity ?? 0) - (a.capacity ?? 0));
    c.venue = c.venues[0] ?? null;
    c.colors = [...c.colors];
  }
  return clubs;
}

// Crest lookup: the current crest is usually a non-free file on English
// Wikipedia (not Commons), referenced by the club article's infobox `image`
// parameter. Resolve it to a hotlinkable 128px thumbnail on upload.wikimedia.org.
const crestCachePath = path.join(cacheDir, "crests.json");
const crestCache = !refresh && fs.existsSync(crestCachePath) ? JSON.parse(fs.readFileSync(crestCachePath, "utf8")) : {};

async function wikiApi(params) {
  const url = `https://en.wikipedia.org/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`enwiki ${res.status}`);
  const json = await res.json();
  await new Promise((r) => setTimeout(r, 600));
  return json;
}

async function crestForArticle(article) {
  if (article in crestCache) return crestCache[article];
  let result = null;
  try {
    const d = await wikiApi({ action: "parse", page: article, prop: "wikitext", section: "0" });
    const wt = d.parse?.wikitext ?? "";
    const m = /\|\s*image\s*=\s*(?:\[\[)?(?:File:|Image:)?([^|\]\n]+?)(?:\s*[|\]\n])/i.exec(wt);
    const file = m?.[1]?.trim();
    if (file) {
      const info = await wikiApi({ action: "query", titles: `File:${file}`, prop: "imageinfo", iiprop: "url", iiurlwidth: "128" });
      const thumb = info.query?.pages?.[0]?.imageinfo?.[0]?.thumburl;
      if (thumb) result = thumb.split("?")[0];
    }
  } catch (err) {
    console.warn(`WARN crest lookup failed for ${article}: ${err.message}`);
  }
  crestCache[article] = result;
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(crestCachePath, JSON.stringify(crestCache, null, 1));
  return result;
}

// P154 Commons files render via Special:FilePath, also as 128px thumbs
const commonsThumb = (fileUri) =>
  `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(decodeURIComponent(fileUri.replace("http://commons.wikimedia.org/wiki/Special:FilePath/", "")))}?width=128`;

const rosters = JSON.parse(fs.readFileSync(rostersPath, "utf8"));
const overrides = fs.existsSync(overridesPath) ? JSON.parse(fs.readFileSync(overridesPath, "utf8")) : {};

const inBbox = ([lng, lat], [w, s, e, n]) => lng >= w && lng <= e && lat >= s && lat <= n;

const features = [];
const problems = [];
const warnings = [];

for (const league of LEAGUES) {
  const roster = rosters[league.key];
  if (!roster) throw new Error(`no roster for ${league.key}`);
  const details = collect(
    (await sparql(`details-${league.key}`, detailsQuery(roster.map((r) => r.qid)))).results.bindings,
  );

  for (const { name, qid } of roster) {
    const club = details.get(qid) ?? { venues: [], venue: null, colors: [], logo: null };
    const o = overrides[qid] ?? {};
    const coord = o.coord ?? club.venue?.coord ?? null;
    const venueName = o.venue ?? club.venue?.name ?? null;
    const capacity = o.capacity ?? club.venue?.capacity ?? null;
    if (!coord) {
      problems.push(`${league.label} / ${name} (${qid}): no coordinate (venue: ${venueName ?? "none"})`);
      continue;
    }
    if (!inBbox(coord, league.bbox)) {
      warnings.push(`${league.label} / ${name} (${qid}): coordinate ${coord} outside ${league.country} bbox`);
    }
    if (!capacity) warnings.push(`${league.label} / ${name} (${qid}): no capacity`);
    let crest = o.crest ?? null;
    if (!crest && club.article) crest = await crestForArticle(club.article);
    if (!crest && club.logo) crest = commonsThumb(club.logo);
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: coord },
      properties: {
        qid,
        name: o.name ?? name,
        league: league.label,
        leagueKey: league.key,
        gender: league.gender,
        country: league.country,
        venue: venueName,
        capacity,
        colors: club.colors,
        crest,
        wikidata: `https://www.wikidata.org/wiki/${qid}`,
      },
    });
  }
  const count = features.filter((f) => f.properties.leagueKey === league.key).length;
  console.log(`${league.label}: ${count}/${roster.length} clubs${count === roster.length ? "" : " [INCOMPLETE]"}`);
  const missingCrests = features.filter((f) => f.properties.leagueKey === league.key && !f.properties.crest).length;
  if (missingCrests) console.log(`  ${missingCrests} without crest (will render as colored circles)`);
}

// shared stadiums are legitimate (San Siro, Stadio Olimpico) — just note them
const byCoord = new Map();
for (const f of features) {
  const k = f.geometry.coordinates.join(",");
  if (!byCoord.has(k)) byCoord.set(k, []);
  byCoord.get(k).push(f.properties.name);
}
for (const [k, names] of byCoord) {
  if (names.length > 1) console.log(`shared point ${k}: ${names.join(" + ")}`);
}

for (const w of warnings) console.warn(`WARN ${w}`);
for (const p of problems) console.error(`FAIL ${p}`);

if (!checkOnly) {
  const fc = {
    type: "FeatureCollection",
    metadata: {
      generated: new Date().toISOString().slice(0, 10),
      seasons: "2025-26 (Europe), 2026 (NWSL)",
      source: "Wikidata (CC0); rosters hand-curated",
      leagues: LEAGUES.map(({ key, label, country, gender, color }) => ({
        key, label, country, gender, color,
        count: features.filter((f) => f.properties.leagueKey === key).length,
      })),
    },
    features,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(fc, null, 1) + "\n");
  console.log(`wrote ${outPath} (${features.length} clubs)`);
}

process.exit(problems.length ? 1 : 0);
