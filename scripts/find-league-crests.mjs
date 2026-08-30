#!/usr/bin/env node
// Find crests for the WPSL and APSL clubs from the leagues' own member pages,
// and record them in data/crest-sources.json for scripts/fetch-crests.mjs.
//
// These clubs are not on Wikipedia and not on Wikidata, so the league that
// publishes their fixtures is the best source there is for their marks.
//
// The two leagues need different handling and, usefully, each carries its own
// way of proving the match:
//
//   WPSL  — the region pages embed each crest with the club's name in the file
//           name ("Albany Rush Crest.png"), so a candidate is only accepted
//           when that file name matches the club the roster names.
//   APSL  — each club has a page at /APSL/Team/<id> whose header_logo is the
//           club's mark, and whose heading gives the club's name to check it
//           against.
//
// Neither the UPSL nor the NPSL is reachable: both sit behind a bot challenge,
// which is a refusal, not an obstacle to route around. Their 597 clubs keep
// their league-coloured dots.
//
//   node scripts/find-league-crests.mjs           # report
//   node scripts/find-league-crests.mjs --write   # merge into crest-sources.json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const write = process.argv.includes("--write");
const UA = { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36" };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (url) => {
  for (let a = 0; a < 3; a++) {
    try { const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) }); if (r.ok) return await r.text(); }
    catch { /* retry */ }
    await nap(1500 * (a + 1));
  }
  return null;
};

const clubs = JSON.parse(fs.readFileSync(path.join(root, "data", "clubs.geojson"), "utf8"));
const missing = clubs.features.map((f) => f.properties).filter((p) => !p.crest);
const want = (key) => missing.filter((p) => p.leagueKey === key);

// Names are compared on their distinctive words. "FC", "SC" and the like are
// dropped: a league page and a league table rarely agree on them, and they
// carry no information about which club this is.
const NOISE = /\b(fc|sc|afc|cf|club|soccer|football|womens?|ladies|the|of|and|crest|logo|primary|secondary|final|copy|transparent)\b/g;
const words = (s) => new Set(decodeURIComponent(String(s)).toLowerCase()
  .normalize("NFD").replace(/[̀-ͯ]/g, "")
  // Two characters is a whole identity here — Union KC is not Union 10, and
  // dropping both left each of them as bare "Union", which handed one the
  // other's crest. Only single characters are too thin to mean anything.
  .replace(/[^a-z0-9]+/g, " ").replace(NOISE, " ").split(/\s+/).filter((w) => w.length > 1));
// Dividing the overlap by the SHORTER name scores a subset as a perfect match:
// "Philadelphia SC" against "Philadelphia Heritage SC" is 1.0, and so is
// "865 Alliance" against "Albuquerque Alliance". Both handed one club another
// club's crest. The distinctive words have to line up in both directions, so
// divide by the longer name.
function sameClub(a, b) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.max(A.size, B.size);
}

const additions = {};
const report = [];
// The guard is deliberately absolute — every distinctive word has to line up
// both ways — because a partial overlap is exactly how one Rush got the other
// Rush's crest. The rejects are not noise, though: most are a club the league
// spells differently from the roster. `--near` prints them with their best
// candidate and its score so they can be accepted by hand, against a contact
// sheet, rather than by loosening the threshold and hoping.
const near = process.argv.includes("--near");
const nearMisses = [];
const noteNear = (league, club, name, url, score) => {
  if (score > 0) nearMisses.push({ league, id: club.id, club: club.name, candidate: name, url, score });
};

/* -------------------------------------------------------------------- WPSL */
{
  const pages = ["/teams", "/east-teams", "/central-teams", "/south-teams", "/west-teams", "/division-ii-teams"];
  const crests = new Map();          // file name -> url
  for (const p of pages) {
    const html = await get(`https://wpslsoccer.com${p}`);
    if (!html) { report.push(`wpsl: ${p} unreachable`); continue; }
    for (const m of html.matchAll(/https:\/\/cdn\.prod\.website-files\.com\/[^"')\s]+\.(?:png|jpg|jpeg|svg|webp)/gi)) {
      const url = m[0];
      // "6974df0cd345d320976d19cd_Albany Rush Crest.png" — the asset host
      // prefixes a content hash, which is not part of the club's name
      const file = decodeURIComponent(url.split("/").pop()).replace(/^[0-9a-f]{12,}_/i, "");
      // league furniture lives on a different asset path and has no club name
      if (/WPSL_|close-btn|menu-btn|Streaming|Fav\b/i.test(file)) continue;
      crests.set(file, url);
    }
    await nap(700);
  }
  report.push(`wpsl: ${crests.size} candidate crest files across ${pages.length} pages`);
  let hit = 0;
  for (const club of want("wpsl")) {
    let best = null, score = 0;
    for (const [file, url] of crests) {
      const s = sameClub(club.name, file.replace(/\.[a-z]+$/i, ""));
      if (s > score) { score = s; best = url; }
    }
    // every distinctive word of the shorter name has to line up; a partial
    // overlap is how "Rush" ends up on the wrong Rush
    if (best && score >= 1) { additions[club.id] = { url: best, how: "wpslsoccer.com region page, matched on the crest's file name" }; hit++; }
    else noteNear("wpsl", club, decodeURIComponent(String(best ?? "")).split("/").pop() ?? "", best, score);
  }
  report.push(`wpsl: ${hit} of ${want("wpsl").length} clubs matched`);
}

/* -------------------------------------------------------------------- MWPL */
{
  // The league site's seven division pages carry each club's crest as a
  // WordPress upload whose file name is the club's name — "TOLEDO-VILLA-FC.png"
  // — the same self-proving shape as the WPSL's region pages. League graphics
  // live under different names (MWPL-logo, season banners with "IG" in them)
  // and are excluded before matching rather than trusted to lose.
  const pages = [
    "/gateway-conference-east-division/", "/gateway-conference-west-division/",
    "/great-lakes-conference-east-division/", "/great-lakes-conference-west-division/",
    "/heartland-conference-division-1/", "/heartland-conference-division-2-group-a/",
    "/heartland-conference-division-2-group-b/",
  ];
  const crests = new Map();
  for (const p of pages) {
    const html = await get(`https://www.midwestpl.com${p}`);
    if (!html) { report.push(`mwpl: ${p} unreachable`); continue; }
    for (const m of html.matchAll(/https:\/\/www\.midwestpl\.com\/wp-content\/uploads\/[^"')\s?]+\.(?:png|jpg|jpeg|webp)/gi)) {
      const url = m[0];
      const file = decodeURIComponent(url.split("/").pop())
        .replace(/\.[a-z]+$/i, "")
        // gallery furniture, not club identity — the same class of prefix as
        // the WPSL asset host's content hash
        .replace(/^Club-Logos-with-Square-/i, "")
        .replace(/-(SQUARE|LOGO|CREST|BADGE)$/i, "")
        .replace(/-\d$/, "");
      if (/MWPL|-IG-|SportsEngine|banner|schedule|recap|preview|champion/i.test(file)) continue;
      crests.set(file.replace(/-/g, " "), url);
    }
    await nap(700);
  }
  report.push(`mwpl: ${crests.size} candidate crest files across ${pages.length} pages`);
  let hit = 0;
  for (const club of want("mwpl")) {
    let best = null, bestName = "", score = 0;
    for (const [name, url] of crests) {
      const s = sameClub(club.name, name);
      if (s > score) { score = s; best = url; bestName = name; }
    }
    if (best && score >= 1) { additions[club.id] = { url: best, how: "midwestpl.com division page, matched on the crest's file name" }; hit++; }
    else noteNear("mwpl", club, bestName, best, score);
  }
  report.push(`mwpl: ${hit} of ${want("mwpl").length} clubs matched`);
}

/* -------------------------------------------------------------------- APSL */
{
  const home = await get("https://apslsoccer.com/");
  // the club's name is the link text on the homepage; the team page itself
  // only ever says "American Premier Soccer League"
  const named = new Map();
  for (const m of (home ?? "").matchAll(/<a href="\/APSL\/Team\/(\d+)"[^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
    const text = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (text && !named.has(m[1])) named.set(m[1], text);
  }
  report.push(`apsl: ${named.size} team pages linked from the homepage`);
  const teams = [];
  for (const [id, name] of named) {
    const html = await get(`https://apslsoccer.com/APSL/Team/${id}`);
    if (!html) continue;
    // id=header_logo is the LEAGUE's header — byte-identical on all 173 pages.
    // Taking it would have given every APSL club the same mark. The club's own
    // crest is the first content image on the page: after the platform icon,
    // before the squad's head shots.
    const srcs = [...html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]);
    const logo = srcs.find((u) => /^\/mediacontent\/\//i.test(u)
      && !/tp_icon|header_logo|head_shot|crop_\d|sponsor/i.test(u)
      && !/Untitled_2_1746578664563/.test(u));
    if (logo) teams.push({ id, name, url: new URL(logo, "https://apslsoccer.com/").href });
    await nap(400);
  }
  report.push(`apsl: ${teams.length} team pages with a header logo`);
  let hit = 0;
  for (const club of want("apsl")) {
    let best = null, score = 0;
    for (const t of teams) {
      const s = sameClub(club.name, t.name);
      if (s > score) { score = s; best = t; }
    }
    if (best && score >= 1) { additions[club.id] = { url: best.url, how: `apslsoccer.com team page ${best.id} (${best.name})` }; hit++; }
    else noteNear("apsl", club, best?.name ?? "", best?.url, score);
  }
  report.push(`apsl: ${hit} of ${want("apsl").length} clubs matched`);
}

report.forEach((r) => console.log(r));
if (near) {
  console.log(`\n${nearMisses.length} club(s) with a candidate below the threshold:`);
  for (const n of nearMisses.sort((a, b) => b.score - a.score)) {
    console.log(`  ${n.score.toFixed(2)}  ${n.league}  ${n.id}\n        club: ${n.club}\n        cand: ${n.candidate}\n        url:  ${n.url}`);
  }
}
console.log(`\n${Object.keys(additions).length} crest source(s) found`);

if (!write) { console.log("\nnothing written — re-run with --write"); process.exit(0); }
const sourcesPath = path.join(root, "data", "crest-sources.json");
const sources = JSON.parse(fs.readFileSync(sourcesPath, "utf8"));
let added = 0;
for (const [id, rec] of Object.entries(additions)) if (!sources[id]) { sources[id] = rec; added++; }
const ordered = {};
for (const k of Object.keys(sources).sort()) ordered[k] = sources[k];
fs.writeFileSync(sourcesPath, JSON.stringify(ordered, null, 1) + "\n");
console.log(`added ${added} source(s) to data/crest-sources.json (${Object.keys(sources).length} total)`);
