#!/usr/bin/env node
// Find crests for the NCAA programmes no free source carries, from each
// school's own athletics site, and record them in data/crest-sources.json for
// scripts/fetch-crests.mjs to download.
//
// 803 programmes got the team's own crest from its Wikipedia article and most
// of the rest got the institution's Wikidata logo, but 153 have neither. Their
// athletics site does, and on the Sidearm platform — which nearly all of them
// run — it sits at a predictable place: og:image points at
// images/logos/site/site.png through an image-convert proxy, and the
// apple-touch-icon is the same file.
//
// The guard matters more than the extraction. An earlier pass at club sites
// took "logo" at face value and came back with Facebook's mark for one club and
// a local newspaper's for another, because a social button and a sponsor strip
// are both called logo. So a candidate is only accepted from the school's own
// host or the Sidearm CDN, and only when its path looks like a site mark.
//
//   node scripts/find-ncaa-crests.mjs           # report
//   node scripts/find-ncaa-crests.mjs --write   # merge into crest-sources.json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const write = process.argv.includes("--write");
const UA = { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36" };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

const clubs = JSON.parse(fs.readFileSync(path.join(root, "data", "clubs.geojson"), "utf8"));
const campuses = JSON.parse(fs.readFileSync(path.join(root, "data", "ncaa-campuses.json"), "utf8")).campuses;
const d3 = JSON.parse(fs.readFileSync(path.join(root, "data", "ncaa-d3-sponsorship.json"), "utf8")).institutions;

// athletics URL per institution: D3 from the sponsorship scan, D1 and D2 from
// the directory the scan itself came from
const siteFor = new Map(d3.filter((i) => i.site).map((i) => [i.name, i.site]));
for (const div of ["I", "II"]) {
  const list = await (await fetch(`https://web3.ncaa.org/directory/api/directory/memberList?type=12&division=${div}`, { headers: UA })).json();
  for (const o of list) if (o.athleticWebUrl) siteFor.set(o.nameOfficial, String(o.athleticWebUrl).replace(/^https?:\/\//, "").replace(/\/$/, ""));
  await nap(400);
}
console.log(`${siteFor.size} institutions with an athletics site`);

// The roster carries whatever name its source used — "Arkansas", "Siena" — and
// the directory carries the official one. Match on the distinctive words so the
// two meet, and refuse a tie rather than guess between two schools.
// "state", "saint" and "st" are NOT noise in American college names: dropping
// "state" collapsed "Arkansas State" onto "Arkansas", and the shorter official
// name then won as the closer match, so the Razorbacks got the Red Wolves'
// crest. Only genuinely generic words belong here.
const STOP = new Set(["university", "college", "the", "of", "at", "and"]);
const keyOf = (n) => new Set(String(n).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
const directory = [...siteFor.entries()].map(([name, site]) => ({ name, site, key: keyOf(name) }));
// Names the directory cannot settle on its own, resolved by hand against the
// institution's Wikipedia article. Each is a school the tie-breaker above
// correctly refused rather than guessed at, or one whose directory URL is dead.
const SITE_OVERRIDES = {
  // "Arkansas" in the D1 women's list is the Razorbacks, not Arkansas State,
  // Little Rock or Ozarks — all four match the bare name.
  "Arkansas": "razorbacks.com",
  // Emmanuel University (Georgia), the Lions — not Emmanuel College (Massachusetts).
  "Emmanuel University": "eclions.com",
  // Bloomsburg competes as the Huskies; the directory's URL for the merged
  // Commonwealth University points at the academic site, whose og:image is a
  // campus photograph.
  "Commonwealth University-Bloomsburg": "buhuskies.com",
};

const ambiguous = [];
function siteByName(name) {
  if (SITE_OVERRIDES[name]) return SITE_OVERRIDES[name];
  if (siteFor.has(name)) return siteFor.get(name);
  const want = keyOf(name);
  if (!want.size) return null;
  const hits = directory.filter((d) => [...want].every((w) => d.key.has(w)));
  if (hits.length === 1) return hits[0].site;
  // "Arkansas" still matches Arkansas, Arkansas State and Arkansas-Pine Bluff.
  // Only an exact set of distinctive words counts, and only if it is unique —
  // a tie is reported and skipped, never resolved by picking the shortest.
  const exact = hits.filter((d) => d.key.size === want.size);
  if (exact.length === 1) return exact[0].site;
  if (hits.length > 1) ambiguous.push(`${name} → ${hits.slice(0, 4).map((d) => d.name).join(" / ")}`);
  return null;
}

const missing = clubs.features.map((f) => f.properties)
  .filter((p) => !p.crest && p.leagueKey.startsWith("ncaa"));
// several programmes share one institution, so resolve per institution once
const byInstitution = new Map();
for (const p of missing) {
  const rec = campuses[p.id.split("@")[0]];
  const name = rec?.name ?? p.name;
  if (!byInstitution.has(name)) byInstitution.set(name, []);
  byInstitution.get(name).push(p.id);
}
console.log(`${missing.length} programmes without a crest, across ${byInstitution.size} institutions`);

const NOT_A_CREST = /facebook|twitter|instagram|youtube|tiktok|x\.com|linkedin|sponsor|advertis|ncaa|conference|footer/i;
const LOOKS_LIKE_A_MARK = /logos?\/site|site\.png|logo[-_]?(primary|main)|primary[-_]?logo|apple-touch/i;

function pick(html, base) {
  const abs = (u) => { try { return new URL(u.replace(/&amp;/g, "&"), base).href; } catch { return null; } };
  const cands = [];
  // og:image, unwrapping Sidearm's image-convert proxy back to the real file
  const og = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i.exec(html)?.[1]
          ?? /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html)?.[1];
  if (og) {
    const u = abs(og);
    const inner = u && /images\.sidearmdev\.com\/convert/.test(u) ? new URL(u).searchParams.get("url") : null;
    cands.push(inner ?? u);
  }
  const touch = /<link[^>]+rel=["'][^"']*apple-touch-icon[^"']*["'][^>]+href=["']([^"']+)/i.exec(html)?.[1]
             ?? /<link[^>]+href=["']([^"']+)["'][^>]+rel=["'][^"']*apple-touch-icon/i.exec(html)?.[1];
  if (touch) cands.push(abs(touch));
  for (const tag of html.match(/<img[^>]+>/gi) ?? []) {
    if (!/logo[-_]?(primary|main)|primary[-_]?logo/i.test(tag)) continue;
    const src = /src=["']([^"']+)/i.exec(tag)?.[1];
    if (src) cands.push(abs(src));
  }
  const host = new URL(base).hostname.replace(/^www\./, "");
  for (const u of cands) {
    if (!u || NOT_A_CREST.test(u)) continue;
    const h = new URL(u).hostname;
    // the school's own host, or the Sidearm CDN carrying that school's path
    const ours = h.endsWith(host) || u.includes(host) || /sidearm|prestosports|cloudfront/i.test(h);
    if (!ours || !LOOKS_LIKE_A_MARK.test(u)) continue;
    return u;
  }
  return null;
}

const found = new Map();
const failed = [];
const names = [...byInstitution.keys()];
let done = 0;
const queue = names.map((name) => async () => {
  const site = siteByName(name);
  if (!site) { failed.push(`${name}: no athletics site on record`); return; }
  const host = String(site).split("/")[0];
  let html = null, base = null;
  for (const u of [`https://${host}/`, `http://${host}/`]) {
    try {
      const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(30000) });
      if (r.ok) { html = await r.text(); base = r.url; break; }
    } catch { /* try the next form */ }
  }
  if (!html) { failed.push(`${name}: ${host} unreachable`); return; }
  const url = pick(html, base);
  if (!url) { failed.push(`${name}: no mark found on ${host}`); return; }
  found.set(name, url);
  done++;
});
const q = [...queue];
await Promise.all(Array.from({ length: 6 }, async () => {
  while (q.length) { await (q.shift())(); await nap(250);
    if ((done + failed.length) % 20 === 0) process.stderr.write(`\r  ${done + failed.length}/${names.length}`); }
}));
process.stderr.write("\n");

const additions = {};
for (const [name, url] of found) for (const id of byInstitution.get(name)) additions[id] = url;
console.log(`\n${found.size} of ${names.size ?? names.length} institutions resolved → ${Object.keys(additions).length} programmes`);
failed.slice(0, 15).forEach((f) => console.log(`   - ${f}`));
if (ambiguous.length) {
  console.log(`\n${ambiguous.length} name(s) matched more than one institution and were skipped rather than guessed:`);
  ambiguous.forEach((a) => console.log(`   ? ${a}`));
}
if (failed.length > 15) console.log(`   … and ${failed.length - 15} more`);

if (!write) { console.log("\nnothing written — re-run with --write"); process.exit(0); }
const sourcesPath = path.join(root, "data", "crest-sources.json");
const sources = JSON.parse(fs.readFileSync(sourcesPath, "utf8"));
let added = 0;
for (const [id, url] of Object.entries(additions)) {
  if (sources[id]) continue;
  // the file's shape is {url, how} — `how` is what makes a source reviewable
  // months later, when the only question is where a crest came from
  sources[id] = { url, how: "athletics site: og:image or apple-touch-icon" };
  added++;
}
// NB: JSON.stringify's second argument is a replacer, not a sort. Passing a key
// array here filtered `url` and `how` out of every existing entry and left 139
// of them as {}. Sort by rebuilding the object instead.
const ordered = {};
for (const k of Object.keys(sources).sort()) ordered[k] = sources[k];
fs.writeFileSync(sourcesPath, JSON.stringify(ordered, null, 1) + "\n");
console.log(`added ${added} source(s) to data/crest-sources.json (${Object.keys(sources).length} total)`);
