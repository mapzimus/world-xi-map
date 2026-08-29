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
  const iCity = at(/^(city|location)/i), iState = at(/^state/i), iConf = at(/^conference/i);
  programs[key] = [];
  for (const r of rows.slice(1)) {
    const cells = [...r.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((m) => m[1]);
    const a = /<a href="\/wiki\/([^"#:]+)"/.exec(cells[0] ?? "");
    if (!a) continue;
    programs[key].push({
      article: decodeURIComponent(a[1]).replace(/_/g, " "),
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

const rostersPath = path.join(root, "data", "rosters.json");
const rosters = JSON.parse(fs.readFileSync(rostersPath, "utf8"));
const campuses = {};
let placed = 0, unplaced = [];
for (const [key, list] of Object.entries(programs)) {
  rosters[key] = list.map((p) => {
    const t = canon.get(p.article) ?? p.article;
    const w = info.get(t);
    const id = `${key}:${slug(p.name)}`;
    if (w?.coord) {
      campuses[id] = { name: p.name, coord: w.coord, article: t, institution: w.qid,
        source: w.coordSource ?? "wikidata",
        ...(w.logo ? { logo: w.logo } : {}), ...(p.conference ? { conference: p.conference } : {}) };
      placed++;
    } else unplaced.push(`${key}/${p.name}`);
    return { name: p.name, id, city: p.city };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
const total = Object.values(programs).reduce((a, b) => a + b.length, 0);
console.log(`\n${total} programmes · ${placed} with a campus coordinate · ${unplaced.length} without`);
unplaced.slice(0, 12).forEach((u) => console.log(`   - ${u}`));

if (!write) { console.log("\nnothing written — re-run with --write"); process.exit(0); }
fs.writeFileSync(rostersPath, JSON.stringify(rosters, null, 1) + "\n");
fs.writeFileSync(path.join(root, "data", "ncaa-campuses.json"),
  JSON.stringify({ generated: new Date().toISOString().slice(0, 10),
    note: "Campus coordinates for NCAA programmes. A university has no home venue on Wikidata (P115 is empty for every one checked), so these are campus centroids from P625 and are emitted with precision \"campus\" — approximate, and labelled as such.",
    campuses }, null, 1) + "\n");
console.log(`wrote ${rostersPath} and data/ncaa-campuses.json`);
