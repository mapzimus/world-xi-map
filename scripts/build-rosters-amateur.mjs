#!/usr/bin/env node
// Build rosters for the US amateur and semi-pro leagues that have no season
// article of their own: UPSL, the APSL (formerly the Eastern Premier Soccer
// League) and the WPSL.
//
// These are not covered by scripts/build-rosters-intl.mjs, which walks a
// season article's Teams section. There is no season article here — the
// league's own article carries a current-members table instead, and the same
// article also carries a *former* members table right next to it. Picking the
// wrong one silently adds folded clubs to the map, so the table is chosen by
// the heading above it and then checked for the columns a former-members table
// has and a current one does not.
//
//   node scripts/build-rosters-amateur.mjs           # diff
//   node scripts/build-rosters-amateur.mjs --write   # apply
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const write = process.argv.includes("--write");
const UA = { "User-Agent": "WorldXIMap/0.1 (https://github.com/mapzimus/world-xi-map)" };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (u) => { for (let a = 0; ; a++) {
  try { const r = await fetch(u, { headers: UA }); if (!r.ok) throw new Error(r.status); const j = await r.json(); await nap(400); return j; }
  catch (e) { if (a >= 2) throw e; await nap(2500 * (a + 1)); } } };

const cellText = (h) => h.replace(/<sup[\s\S]*?<\/sup>/g, "").replace(/<[^>]+>/g, " ")
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#039;|&apos;/g, "'").replace(/&quot;/g, '"')
  .replace(/\s+/g, " ").replace(/\s+([,.)])/g, "$1").trim();
const slug = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Each league names the heading its current-members table sits under. A
// heading is used rather than a table index because indices shift the moment
// somebody adds an infobox or a navbox.
const LISTS = {
  upsl:  { page: "United Premier Soccer League",  label: "UPSL",  sections: ["Premier Division", "Division 1", "Women's Division"] },
  apsl:  { page: "American Premier Soccer League", label: "APSL", sections: ["History", "Current clubs", "Clubs"] },
  wpsl:  { page: "Women's Premier Soccer League",  label: "WPSL", sections: ["Current teams"] },
  uws:   { page: "United Women's Soccer",          label: "UWS",  sections: ["League One"] },
  uws2:  { page: "United Women's Soccer",          label: "UWS League Two", sections: ["League Two"] },
  mwpl:  { page: "Midwest Premier League",         label: "MWPL", sections: ["Teams"] },
  // The GCPL's club column carries the divisions each club enters — "BRSC
  // Capitals - Premier, Women's" — and one club's former name. Neither is part
  // of the club's name, and both would reach the map as one. `nameFix` is
  // applied to that column only, and only for this league: the vocabulary is
  // the league's own division names, so it cannot eat a real club name.
  gcpl:  { page: "Gulf Coast Premier League",      label: "GCPL", sections: ["Teams"],
           nameFix: [
             [/\s*\(known as [^)]*\)/i, ""],
             [/\s+-\s+(?:Men's|Women's|Premier|League Two|Developmental|\(?U19\)?|and|,|\s)+$/i, ""],
           ] },
};

// A former-members table advertises itself: it records when the club left.
// "Last UWS Season" and "Final NPSL season" both name the season a club left,
// and neither matched a pattern anchored on "last season" — which let 103
// folded UWS clubs through. Allow the league's own name in the middle.
const FORMER_COL = /^(final|last)\b[\w\s]*\bseasons?\b|^(left|folded|departed|defunct)/i;
const COL = {
  club:  /^(team|club|school)s?$/i,
  venue: /^(stadium|venue|ground|home ground|home venue|stadia)s?$/i,
  city:  /^(location|city|town|city\/area|home city|based in)/i,
};

function gridOf(table) {
  const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
  const grid = [];
  const carry = [];
  rows.forEach((row, r) => {
    const out = [];
    for (const c of carry) if (c.left > 0) { out[c.col] = c.text; c.left--; }
    let col = 0;
    for (const m of row.matchAll(/<t([hd])([^>]*)>([\s\S]*?)<\/t\1>/g)) {
      while (out[col] !== undefined) col++;
      const attrs = m[2];
      const v = { text: cellText(m[3]), html: m[3] };
      const rowspan = +(/rowspan="?(\d+)/i.exec(attrs)?.[1] ?? 1);
      const colspan = +(/colspan="?(\d+)/i.exec(attrs)?.[1] ?? 1);
      for (let i = 0; i < colspan; i++) {
        out[col + i] = v;
        if (rowspan > 1) carry.push({ col: col + i, text: v, left: rowspan - 1 });
      }
      col += colspan;
    }
    grid[r] = out;
  });
  return grid;
}
const txt = (v) => String(v?.text ?? "").trim();

const rosters = JSON.parse(fs.readFileSync(path.join(root, "data", "rosters.json"), "utf8"));
const out = {};
const notes = [];

for (const [key, { page, sections, nameFix = [] }] of Object.entries(LISTS)) {
  const j = await api(`https://en.wikipedia.org/w/api.php?action=parse&format=json&formatversion=2&prop=text&page=${encodeURIComponent(page)}`);
  if (j.error) { notes.push(`${key}: article missing (${page})`); continue; }
  const html = j.parse.text;
  const parts = html.split(/<table/);
  const seen = new Map();   // club name -> entry, so a club in two divisions lands once
  for (let i = 1; i < parts.length; i++) {
    const before = parts.slice(0, i).join("<table");
    const hs = [...before.matchAll(/<h([234])\b[^>]*>([\s\S]*?)<\/h\1>/g)];
    const heading = hs.length ? cellText(hs[hs.length - 1][2]) : "";
    // An h4 like "Division II" sits inside its parent section, so the table has
    // to match any heading *above* it — but "above" means ancestors, not the
    // last three seen. Taking the last three kept a sibling h2 in scope, so
    // United Women's Soccer's "Former members" table still looked like it sat
    // under "League One", and 103 folded clubs came with it. Pop back to the
    // enclosing level the way a document outline does.
    const stack = [];
    for (const h of hs) {
      const level = +h[1];
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      stack.push({ level, text: cellText(h[2]).toLowerCase() });
    }
    const trail = stack.map((h) => h.text);
    if (!sections.some((s) => trail.some((h) => h.startsWith(s.toLowerCase())))) continue;

    const grid = gridOf(parts[i]);
    const header = (grid[0] ?? []).map(txt);
    if (header.some((h) => FORMER_COL.test(h))) { notes.push(`${key}: skipped a former-members table under "${heading}"`); continue; }
    const iClub = header.findIndex((h) => COL.club.test(h));
    if (iClub < 0) continue;
    const iVenue = header.findIndex((h) => COL.venue.test(h));
    const iCity = header.findIndex((h) => COL.city.test(h));

    let rows = 0;
    for (let r = 1; r < grid.length; r++) {
      const row = grid[r] ?? [];
      const raw = txt(row[iClub]);
      const name = nameFix.reduce((v, [re, to]) => v.replace(re, to), raw).trim();
      if (!name || COL.club.test(name)) continue;   // a repeated header row
      // A conference banner is one colspan cell across the whole width, which
      // gridOf spreads into every column — so the club column reads "Atlantic
      // Conference". A row whose cells are all the same value is a banner, not
      // a club.
      const filled = row.filter((v) => txt(v));
      if (filled.length > 1 && filled.every((v) => txt(v) === raw)) continue;
      // The link must come from the club's own cell. Reading the first link in
      // the whole row picks up the region, the conference or the city instead,
      // which would attach a city's QID to a football club — 527 of 554 UPSL
      // clubs appeared to be on Wikidata that way, and almost none of them are.
      const link = /<a href="\/wiki\/([^"#:]+)"/.exec(row[iClub]?.html ?? "");
      const entry = {
        name,
        id: `${key}:${slug(name)}`,
        city: iCity >= 0 ? (txt(grid[r][iCity]) || null) : null,
        venue: iVenue >= 0 ? (txt(grid[r][iVenue]) || null) : null,
        article: link ? decodeURIComponent(link[1]).replace(/_/g, " ") : null,
      };
      // a club listed in two divisions keeps whichever row named its ground
      const prev = seen.get(entry.id);
      if (!prev || (!prev.venue && entry.venue)) seen.set(entry.id, entry);
      rows++;
    }
    notes.push(`${key}: ${rows} rows under "${heading}"`);
  }
  out[key] = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Resolve QIDs for the clubs that link to an article. Most of these leagues is
// not on Wikidata at all, which the pipeline already handles: `id` is the
// identity, `qid` is a bonus.
const titles = [...new Set(Object.values(out).flat().map((e) => e.article).filter(Boolean))];
const qidFor = new Map();
for (let i = 0; i < titles.length; i += 40) {
  const d = await api(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&sites=enwiki&titles=${encodeURIComponent(titles.slice(i, i + 40).join("|"))}&props=sitelinks&languages=en`);
  for (const [qid, e] of Object.entries(d.entities ?? {})) {
    if (qid.startsWith("-")) continue;
    const t = e.sitelinks?.enwiki?.title;
    if (t) qidFor.set(t, qid);
  }
  process.stderr.write(`\r  articles ${Math.min(i + 40, titles.length)}/${titles.length}`);
}
if (titles.length) process.stderr.write("\n");

for (const list of Object.values(out)) {
  for (const e of list) {
    const q = e.article ? qidFor.get(e.article) : null;
    if (q) e.qid = q;
    delete e.article;
  }
}

// Clubs the league article's own member tables leave out. The UPSL runs a Last
// Frontier Division in Alaska — two clubs with their own Wikipedia articles,
// each naming the UPSL as its league — but the league article lists no Alaskan
// club and never mentions the division, so a harvest of that article alone
// reports Alaska as having no soccer at all. That is a gap in the source, not a
// fact about Alaska, so it is closed here where it stays visible and survives
// the next regeneration. Each entry is a club whose *own* article states
// current membership and whose Wikidata item carries no dissolution date; drop
// one the moment either stops being true. (Alaska Arctic Rush appears in UPSL
// scheduling for 2026 but has no Wikipedia article, and the league's own site
// sits behind a bot challenge, so it stays out until a citable source exists.)
const SUPPLEMENT = {
  upsl: [
    { name: "Alaska Timbers", id: "upsl:alaska-timbers", city: "Anchorage, Alaska",
      venue: "ConocoPhillips Stadium", qid: "Q97356086" },
    { name: "MatSu United FC", id: "upsl:matsu-united-fc", city: "Palmer, Alaska",
      venue: "Meadow Lakes Park", qid: "Q55603517" },
  ],
};
for (const [key, extra] of Object.entries(SUPPLEMENT)) {
  const list = out[key];
  if (!list) continue;
  for (const e of extra) {
    // If the article ever starts listing them, the harvest wins and this no-ops.
    if (list.some((x) => x.id === e.id || x.qid === e.qid)) continue;
    list.push({ ...e });
    notes.push(`${key}: added ${e.name} — in the league by its own article, absent from the league's`);
  }
  list.sort((a, b) => a.name.localeCompare(b.name, "en"));
}

notes.forEach((n) => console.log(n));
console.log("");
for (const [key, list] of Object.entries(out)) {
  console.log(`${key.padEnd(6)} ${String(list.length).padStart(4)} clubs · ${list.filter((e) => e.venue).length} name a ground · ${list.filter((e) => e.qid).length} on Wikidata`);
}

if (!write) { console.log("\nnothing written — re-run with --write"); process.exit(0); }
for (const [key, list] of Object.entries(out)) rosters[key] = list;
fs.writeFileSync(path.join(root, "data", "rosters.json"), JSON.stringify(rosters, null, 1) + "\n");
console.log("\nwrote data/rosters.json");
