#!/usr/bin/env node
// Build the NCAA college rosters from Wikipedia's programme lists.
//
// College soccer does not fit the club pipeline cleanly, and the reason is
// worth stating: a university is not a football club. Wikidata has an item for
// the institution, not for its soccer programme, so P115 "home venue" is empty
// for every single one — checked across a 50-school sample, it is 0/50. What
// the institution does have is a campus coordinate (P625) and often a logo
// (P154).
//
// So these are placed on the campus with precision "campus", labelled
// approximate in the popup exactly like a club on its town, and the few
// programmes whose ground has its own Wikipedia article with coordinates are
// upgraded to "venue". Of 314 college soccer venue articles, only 70 carry a
// {{coord}}, so that upgrade is the exception rather than the rule.
//
// The programme is given its own id rather than the university's QID: two
// programmes (men's and women's) share one institution, and claiming the
// university's Wikidata item as the team's would be wrong on its face.
//
//   node scripts/build-rosters-ncaa.mjs           # diff
//   node scripts/build-rosters-ncaa.mjs --write   # apply
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const write = process.argv.includes("--write");
const UA = { "User-Agent": "WorldXIMap/0.1 (https://github.com/mapzimus/world-xi-map)" };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (u) => { for (let a = 0; ; a++) {
  try { const r = await fetch(u, { headers: UA }); if (!r.ok) throw new Error(r.status); const j = await r.json(); await nap(500); return j; }
  catch (e) { if (a >= 2) throw e; await nap(2500 * (a + 1)); } } };

const LISTS = {
  ncaad1m: { page: "List of NCAA Division I men's soccer programs",   label: "NCAA Division I — men",   tier: "D1" },
  ncaad1w: { page: "List of NCAA Division I women's soccer programs", label: "NCAA Division I — women", tier: "D1" },
  ncaad2m: { page: "List of NCAA Division II men's soccer programs",  label: "NCAA Division II — men",  tier: "D2" },
  ncaad2w: { page: "List of NCAA Division II women's soccer programs", label: "NCAA Division II — women", tier: "D2" },
};

const cell = (h) => h.replace(/<sup[\s\S]*?<\/sup>/g, "").replace(/<[^>]+>/g, " ")
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/\s+([,.)])/g, "$1").replace(/\(\s+/g, "(").trim();
const slug = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// ---- programmes, from the first table of each list ----
const programs = {};
for (const [key, { page }] of Object.entries(LISTS)) {
  const j = await api(`https://en.wikipedia.org/w/api.php?action=parse&format=json&formatversion=2&prop=text&page=${encodeURIComponent(page)}`);
  if (j.error) { console.log(`${key}: MISSING (${page})`); continue; }
  const table = j.parse.text.split(/<table/)[1] ?? "";
  const rows = [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
  const header = [...(rows[0] ?? "").matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => cell(m[1]));
  const at = (re) => header.findIndex((h) => re.test(h));
  const iCity = at(/^(city|location)/i), iState = at(/^state/i), iConf = at(/^conference/i), iNick = at(/^nickname/i);
  programs[key] = [];
  for (const r of rows.slice(1)) {
    const cells = [...r.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((m) => m[1]);
    const a = /<a href="\/wiki\/([^"#:]+)"/.exec(cells[0] ?? "");
    if (!a) continue;
    // The Nickname column links to the programme's own article — "Albany Great
    // Danes men's soccer" — which is the actual team: its own logo, its own
    // ground, its own capacity. That is a far better source than the
    // institution, which only knows a campus and a university wordmark.
    const nick = /<a href="\/wiki\/([^"#:]+)"/.exec(cells[iNick] ?? "");
    programs[key].push({
      article: decodeURIComponent(a[1]).replace(/_/g, " "),
      program: nick ? decodeURIComponent(nick[1]).replace(/_/g, " ") : null,
      nickname: iNick >= 0 ? cell(cells[iNick] ?? "") || null : null,
      name: cell(cells[0]),
      city: [iCity >= 0 ? cell(cells[iCity] ?? "") : "", iState >= 0 ? cell(cells[iState] ?? "") : ""].filter(Boolean).join(", ") || null,
      conference: iConf >= 0 ? cell(cells[iConf] ?? "") : null,
    });
  }
  console.log(`${key.padEnd(9)} ${String(programs[key].length).padStart(3)} programmes`);
}

// ---- institutions -> campus coordinate and logo ----
const titles = [...new Set(Object.values(programs).flat().map((p) => p.article))];
const canon = new Map(titles.map((t) => [t, t]));
for (let i = 0; i < titles.length; i += 50) {
  const d = await api(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&titles=${encodeURIComponent(titles.slice(i, i + 50).join("|"))}`);
  for (const r of d.query?.redirects ?? []) canon.set(r.from, r.to);
  for (const n of d.query?.normalized ?? []) canon.set(n.from, canon.get(n.to) ?? n.to);
}
const info = new Map();
const targets = [...new Set(canon.values())];
for (let i = 0; i < targets.length; i += 40) {
  const d = await api(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&sites=enwiki&titles=${encodeURIComponent(targets.slice(i, i + 40).join("|"))}&props=claims|sitelinks&languages=en`);
  for (const [qid, e] of Object.entries(d.entities ?? {})) {
    if (qid.startsWith("-")) continue;
    const co = e.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
    info.set(e.sitelinks?.enwiki?.title ?? "", {
      qid,
      coord: co ? [Math.round(co.longitude * 1e5) / 1e5, Math.round(co.latitude * 1e5) / 1e5] : null,
      logo: e.claims?.P154?.[0]?.mainsnak?.datavalue?.value ?? null,
    });
  }
  process.stderr.write(`\r  institutions ${Math.min(i + 40, targets.length)}/${targets.length}`);
}
process.stderr.write("\n");

// A handful of institutions have no P625 on Wikidata but do carry a {{coord}}
// in their Wikipedia infobox. Ask the article directly rather than dropping a
// programme onto no map at all.
const noCoord = targets.filter((t) => !info.get(t)?.coord);
for (let i = 0; i < noCoord.length; i += 50) {
  const d = await api(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&prop=coordinates&titles=${encodeURIComponent(noCoord.slice(i, i + 50).join("|"))}`);
  for (const pg of d.query?.pages ?? []) {
    const c = pg.coordinates?.[0];
    if (!c) continue;
    const cur = info.get(pg.title) ?? { qid: null, logo: null };
    info.set(pg.title, { ...cur, coord: [Math.round(c.lon * 1e5) / 1e5, Math.round(c.lat * 1e5) / 1e5], coordSource: "wikipedia" });
  }
}
const fromWikipedia = noCoord.filter((t) => info.get(t)?.coord).length;

// ...and five that neither source knows, resolved by hand. See the file's note.
const CAMPUS_OVERRIDES = JSON.parse(fs.readFileSync(path.join(root, "data", "campus-overrides.json"), "utf8")).campuses;
for (const [title, o] of Object.entries(CAMPUS_OVERRIDES)) {
  const cur = info.get(title);
  if (!cur) { console.log(`campus override for an institution not in any list: ${title}`); continue; }
  if (cur.coord) { console.log(`campus override no longer needed, upstream now has a coordinate: ${title}`); continue; }
  info.set(title, { ...cur, coord: o.coord, coordSource: o.source });
}
console.log(`${noCoord.length} institutions have no P625: ${fromWikipedia} recovered from their Wikipedia article, ${noCoord.length - fromWikipedia} from data/campus-overrides.json`);

// ---- programme articles -> team logo, ground and capacity ----
// The infobox names the ground as a wikilink, so the coordinate comes from the
// stadium's own article rather than a geocode of a string like "Soccer
// Complex" — precise where it exists, and simply absent where it does not.
const progTitles = [...new Set(Object.values(programs).flat().map((p) => p.program).filter(Boolean))];
const wikitext = new Map();
for (let i = 0; i < progTitles.length; i += 40) {
  const d = await api(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=revisions&rvprop=content&rvslots=main&titles=${encodeURIComponent(progTitles.slice(i, i + 40).join("|"))}`);
  const back = new Map((d.query?.redirects ?? []).map((r) => [r.to, r.from]));
  for (const pg of d.query?.pages ?? []) {
    const wt = pg.revisions?.[0]?.slots?.main?.content;
    if (!wt) continue;
    // only the lead infobox is of interest, and these articles carry long
    // season tables underneath
    const head = wt.slice(0, 6000);
    wikitext.set(pg.title, head);
    if (back.has(pg.title)) wikitext.set(back.get(pg.title), head);
  }
  process.stderr.write(`\r  programme articles ${Math.min(i + 40, progTitles.length)}/${progTitles.length}`);
}
process.stderr.write("\n");

// `[^\S\n]` and not `\s`: `\s` matches a newline, so an empty "| stadium ="
// would swallow the next line of the infobox and report the basketball arena
// as the soccer ground. The audit caught exactly that, 14 times.
const field = (wt, name) => {
  const m = new RegExp(`\\|[^\\S\\n]*${name}[^\\S\\n]*=[^\\S\\n]*([^\\n]*)`, "i").exec(wt ?? "");
  const v = m?.[1]?.trim();
  return v || null;
};

// A citation is not part of a ground's name.
const stripRefs = (v) => (v ?? "")
  .replace(/<ref[^>]*\/>/gi, "")
  .replace(/<ref[\s\S]*?<\/ref>/gi, "")
  .replace(/<!--[\s\S]*?-->/g, "")
  .replace(/\[https?:[^\]]*\]/g, "")
  .trim();
// ...and neither is the second ground in a "<br>"-separated list of them.
// Splitting has to happen *after* wikilinks are flattened: a display title can
// itself contain a <br>, and splitting first cuts the link in half.
const flattenLinks = (v) => (v ?? "").replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, "$1");
const firstOf = (v) => flattenLinks(stripRefs(v))
  .split(/<br\s*\/?>|\{\{\s*(?:break|plainlist|ubl|unbulleted list)/i)[0]
  .replace(/\{\{[^}]*\}\}/g, "")
  .trim();
const linkTarget = (v) => {
  const m = /\[\[([^|\]]+)/.exec(v ?? "");
  return m ? m[1].trim() : null;
};

const prog = new Map();      // programme article -> { logoFile, venue, venueArticle, capacity }
for (const t of progTitles) {
  const wt = wikitext.get(t);
  if (!wt) continue;
  const logo = stripRefs(field(wt, "logo") ?? field(wt, "image") ?? "").replace(/^\[\[|\]\]$/g, "").replace(/^(File|Image):/i, "").split("|")[0].trim() || null;
  // Some nicknames link to the athletics department rather than the soccer
  // programme; there, "stadium" is the football ground and "soccerstadium" is
  // the one we want.
  const stadiumRaw = stripRefs(field(wt, "soccerstadium") ?? field(wt, "stadium") ?? field(wt, "stadium_name") ?? "") || null;
  // "[[Bob Ford Field|Bob Ford Field at Tom & Mary Casey Stadium]]" — the
  // display half is the name in use, the target half is where to look it up.
  // The first wikilink is the first ground, which is the one kept.
  const venueArticle = linkTarget(stadiumRaw);
  // Some infoboxes put the capacity inside the stadium field —
  // "Rogers Stadium (Capacity 7,909)". That is a capacity, not part of the
  // ground's name, so it moves to the field that means it.
  const named = stadiumRaw
    ? cell(firstOf(stadiumRaw)).replace(/\s+(?:presented|sponsored)\s+by\s+.*$/i, "").trim()
    : "";
  const inName = /\(\s*(?:capacity[:\s]*)?([\d,]{3,})\s*\)\s*$/i.exec(named);
  const venue = (inName ? named.slice(0, inName.index).trim() : named) || null;
  const capRaw = firstOf(field(wt, "capacity") ?? "") || inName?.[1] || null;
  const cap = capRaw ? Number(String(capRaw).replace(/\[\[|\]\]|,/g, "").match(/\d+/)?.[0] ?? "") : null;
  prog.set(t, { logo, venue: venue || null, venueArticle, capacity: Number.isFinite(cap) && cap > 0 ? cap : null });
}

// stadium articles -> coordinates
const venueTitles = [...new Set([...prog.values()].map((p) => p.venueArticle).filter(Boolean))];
const venueCoord = new Map();
for (let i = 0; i < venueTitles.length; i += 50) {
  const d = await api(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=coordinates&titles=${encodeURIComponent(venueTitles.slice(i, i + 50).join("|"))}`);
  const back = new Map((d.query?.redirects ?? []).map((r) => [r.to, r.from]));
  for (const pg of d.query?.pages ?? []) {
    const c = pg.coordinates?.[0];
    if (!c) continue;
    const co = [Math.round(c.lon * 1e5) / 1e5, Math.round(c.lat * 1e5) / 1e5];
    venueCoord.set(pg.title, co);
    if (back.has(pg.title)) venueCoord.set(back.get(pg.title), co);
  }
  process.stderr.write(`\r  stadium articles ${Math.min(i + 50, venueTitles.length)}/${venueTitles.length}`);
}
process.stderr.write("\n");

// logo files -> a thumbnail URL
const logoFiles = [...new Set([...prog.values()].map((p) => p.logo).filter(Boolean))];
const logoUrl = new Map();
for (let i = 0; i < logoFiles.length; i += 40) {
  const d = await api(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url&iiurlwidth=128&titles=${encodeURIComponent(logoFiles.slice(i, i + 40).map((f) => `File:${f}`).join("|"))}`);
  for (const pg of d.query?.pages ?? []) {
    const u = pg.imageinfo?.[0]?.thumburl;
    if (u) logoUrl.set(pg.title.replace(/^File:/, ""), u.split("?")[0]);
  }
  process.stderr.write(`\r  logos ${Math.min(i + 40, logoFiles.length)}/${logoFiles.length}`);
}
process.stderr.write("\n");
console.log(`${progTitles.length} programme articles: ${[...prog.values()].filter((p) => p.logo).length} with a logo, ${venueCoord.size} grounds with coordinates, ${[...prog.values()].filter((p) => p.capacity).length} with a capacity`);

const rostersPath = path.join(root, "data", "rosters.json");
const rosters = JSON.parse(fs.readFileSync(rostersPath, "utf8"));
const R_KM = 6371;
const toRad = (v) => (v * Math.PI) / 180;
const haversineKm = (a, b) => {
  const dLat = toRad(b[1] - a[1]), dLon = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
};

const campuses = {};
let onGround = 0, onCampus = 0;
const unplaced = [], misplaced = [];
for (const [key, list] of Object.entries(programs)) {
  rosters[key] = list.map((p) => {
    const t = canon.get(p.article) ?? p.article;
    const w = info.get(t);
    const pr = p.program ? prog.get(p.program) : null;
    // A stadium name is not unique — Delaware State's "Alumni Stadium" links to
    // Boston College's, 946 km away. The campus is the guard: a linked ground
    // further than that from it is the wrong ground, so keep the campus pin.
    const linked = pr?.venueArticle ? venueCoord.get(pr.venueArticle) : null;
    const ground = linked && (!w?.coord || haversineKm(w.coord, linked) <= 40) ? linked : null;
    if (linked && !ground) misplaced.push(`${key}/${p.name}: ${pr.venue} is ${Math.round(haversineKm(w.coord, linked))} km from campus`);
    const id = `${key}:${slug(p.name)}`;
    // The programme's own ground wins; the campus is the fallback, and is
    // still recorded either way so a later ground fix has something to sit
    // beside.
    const entry = { name: p.name, id, city: p.city };
    if (pr?.venue) entry.venue = pr.venue;
    if (pr?.capacity) entry.capacity = pr.capacity;
    if (ground) {
      onGround++;
      campuses[id] = { name: p.name, coord: ground, precision: "venue", source: "wikipedia",
        // kept so the audit can check the ground actually sits near its own
        // campus — the cheapest way to catch a stadium article that turned out
        // to be a different school's
        campus: w?.coord ?? null,
        venue: pr.venue ?? null, venueArticle: pr.venueArticle, article: t, institution: w?.qid ?? null,
        ...(pr.logo && logoUrl.has(pr.logo) ? { crest: logoUrl.get(pr.logo) } : w?.logo ? { logo: w.logo } : {}),
        ...(p.conference ? { conference: p.conference } : {}) };
    } else if (w?.coord) {
      onCampus++;
      campuses[id] = { name: p.name, coord: w.coord, precision: "campus", source: w.coordSource ?? "wikidata",
        article: t, institution: w.qid,
        ...(pr?.logo && logoUrl.has(pr.logo) ? { crest: logoUrl.get(pr.logo) } : w.logo ? { logo: w.logo } : {}),
        ...(p.conference ? { conference: p.conference } : {}) };
    } else unplaced.push(`${key}/${p.name}`);
    return entry;
  }).sort((a, b) => a.name.localeCompare(b.name));
}
const total = Object.values(programs).reduce((a, b) => a + b.length, 0);
const withCrest = Object.values(campuses).filter((c) => c.crest || c.logo).length;
console.log(`\n${total} programmes · ${onGround} on their own ground · ${onCampus} on their campus · ${unplaced.length} unplaced`);
console.log(`${withCrest} with a crest (${Object.values(campuses).filter((c) => c.crest).length} the programme's own, the rest the institution's)`);
unplaced.slice(0, 12).forEach((u) => console.log(`   - ${u}`));
if (misplaced.length) {
  console.log(`${misplaced.length} linked ground(s) rejected as too far from the campus:`);
  misplaced.forEach((m) => console.log(`   - ${m}`));
}

if (!write) { console.log("\nnothing written — re-run with --write"); process.exit(0); }
fs.writeFileSync(rostersPath, JSON.stringify(rosters, null, 1) + "\n");
fs.writeFileSync(path.join(root, "data", "ncaa-campuses.json"),
  JSON.stringify({ generated: new Date().toISOString().slice(0, 10),
    note: "Campus coordinates for NCAA programmes. A university has no home venue on Wikidata (P115 is empty for every one checked), so these are campus centroids from P625 and are emitted with precision \"campus\" — approximate, and labelled as such.",
    campuses }, null, 1) + "\n");
console.log(`wrote ${rostersPath} and data/ncaa-campuses.json`);
