#!/usr/bin/env node
// Rebuild the US pyramid rosters in data/rosters.json from Wikipedia.
//
// The European leagues are pinned from season articles by hand. The US lower
// tiers cannot be: their season articles are incomplete (the 2026 NPSL article
// lists 18 of ~57 teams), so membership comes from each league article's
// "Current teams" table, which also carries the ground and the town.
//
// Those tables use rowspan for Conference/Division, so the Team column shifts
// per row unless the table is expanded into a real grid first — hence the grid
// parser below rather than naive cell indexing.
//
// Usage: node scripts/build-rosters.mjs [--write] [--league <key>]
//   without --write it prints a diff against data/rosters.json and changes nothing

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const rostersPath = path.join(root, "data", "rosters.json");
const USER_AGENT = "WorldXIMap/0.1 (https://github.com/mapzimus/world-xi-map)";

// league key -> [article, heading of the current-teams section]
const SOURCES = {
  uslc:     ["USL Championship", /^Teams$/],
  mlsnp:    ["MLS Next Pro", /^Teams$/],
  usl1:     ["USL League One", /^Current clubs$/],
  uslsuper: ["USL Super League", /^Teams$/],
  usl2:     ["USL League Two", /^Current teams$/],
  npsl:     ["National Premier Soccer League", /^Current teams$/],
  wleague:  ["USL W League", /^Current teams$/],
};

// Some articles put current, future and former teams under one heading. A
// table with a "Last"/"Final" season column lists clubs that have left. Within
// the rest, a club whose first season is still in the future is an expansion
// side that has not played yet, so it is dropped row by row rather than by
// table — "Joining" appears in current-team tables too, which is why an
// earlier header-only rule silently emptied the W League.
const SEASON_NOW = new Date().getFullYear();
const isFormerTable = (head) => head.some((h) => /^(Last|Final)( season)?$/i.test(h));
const seasonYear = (text) => {  // pass stripped text: raw cells hide the year behind inlined CSS
  const year = Number((String(text ?? "").match(/\b(19|20)\d{2}\b/) ?? [])[0]);
  return Number.isFinite(year) ? year : null;
};
const startsInFuture = (text) => (seasonYear(text) ?? -Infinity) > SEASON_NOW;
// An expansion table often leaves the first season blank or "TBD" for the
// clubs furthest out, so a row-by-row year test keeps them. If nothing in the
// whole table has started yet, none of it has played: drop the table.
const isFutureTable = (rows, fi) => {
  if (fi < 0) return false;
  const years = rows.map((r) => seasonYear(r)).filter((y) => y !== null);
  return years.length > 0 && years.every((y) => y > SEASON_NOW);
};

const args = new Set(process.argv.slice(2));
const write = args.has("--write");
const leagueFlag = process.argv.indexOf("--league");
const onlyLeague = leagueFlag === -1 ? null : process.argv[leagueFlag + 1];

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
let lastRequest = 0;
async function fetchJson(url) {
  for (let attempt = 0; ; attempt++) {
    const wait = 300 - (Date.now() - lastRequest);
    if (wait > 0) await nap(wait);
    lastRequest = Date.now();
    let body = "";
    try {
      body = await (await fetch(url, { headers: { "User-Agent": USER_AGENT } })).text();
      return JSON.parse(body);
    } catch (e) {
      if (attempt >= 5) throw new Error(`${url} -> ${String(e).slice(0, 80)} :: ${body.slice(0, 120)}`);
      await nap(3000 * 2 ** attempt);
    }
  }
}

const decode = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ");

// Cells routinely hold two grounds ("<a>Allianz Field</a><br><a>National Sports
// Center</a>"). Stripping tags without a separator welds them into one
// nonsense name that geocodes nowhere, so put a separator in first.
const strip = (html) => decode(
  String(html ?? "")
    .replace(/<sup[\s\S]*?<\/sup>/g, "")
    // MediaWiki inlines TemplateStyles CSS inside header cells; left in, it
    // welds itself to the column name and no header match ever succeeds
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<(br|\/li|\/p|\/div|\/a|\/td|\/th)[^>]*>/g, "$& ")
    .replace(/<[^>]+>/g, ""),
).replace(/\s+/g, " ").replace(/\s+([),.;:])/g, "$1").trim();  // undo the separator before closing punctuation

const BAD_TITLE = /^(File|Category|Template|Help|Portal|Wikipedia|Special):/i;
const PLACEHOLDER = /^(tbd|tba|n\/?a|none|unknown|-|—|–)$/i;

// A venue cell sometimes names two grounds. Only two unambiguous shapes are
// treated as such: adjacent links with nothing at all between them (the table
// renders "Allianz Field" and "National Sports Center" welded together), and a
// slash with a space before it. Anything else is kept whole — "&" and "/"
// appear inside real names ("Kenneth & Ardyce Heiting Community Stadium",
// "Ragin' Cajuns Soccer/Track Facility") and splitting on them invents a
// stadium that does not exist.
function primaryVenue(html) {
  const raw = String(html ?? "");
  const links = [...raw.matchAll(/<a href="\/wiki\/[^"#]+"[^>]*>[\s\S]*?<\/a>/g)];
  let scope = raw;
  for (let i = 0; i + 1 < links.length; i++) {
    const gap = raw.slice(links[i].index + links[i][0].length, links[i + 1].index);
    if (strip(gap) === "") { scope = raw.slice(0, links[i + 1].index); break; }
  }
  const text = strip(scope)
    // "…Park (Commerce City)University of Denver…": the town is its own link,
    // so the gap between grounds is ")" rather than nothing and the scan above
    // finds no seam. A capital straight after a closing paren is that seam.
    .replace(/^(.*?\))\s*(?=[A-Z])[\s\S]*$/, "$1")
    .split(/\s+\/\s*/)[0]          // "Gaelic Park / Randall's Island"
    .replace(/[\s(,\-–—&]+$/, "")   // tidy anything left dangling by the cut
    .trim();
  if (!text || PLACEHOLDER.test(text)) return null;
  return text;
}

// Expand rowspan/colspan so every row has the same columns in the same places.
function grid(tableHtml) {
  const rows = [...tableHtml.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((r) => r[0]);
  const out = rows.map(() => []);
  const pending = new Map(); // column -> {left, html}
  rows.forEach((row, ri) => {
    const line = out[ri];
    for (const [col, p] of [...pending]) {
      if (p.left > 0) { line[col] = p.html; p.left--; if (p.left === 0) pending.delete(col); }
    }
    const cells = [...row.matchAll(/<(t[dh])([^>]*)>([\s\S]*?)<\/\1>/g)].map((m) => ({ attrs: m[2], html: m[3] }));
    let ci = 0;
    for (const c of cells) {
      while (line[ci] !== undefined) ci++;
      const rs = Math.max(1, Number(/rowspan="?(\d+)/.exec(c.attrs)?.[1] ?? 1));
      const cs = Math.max(1, Number(/colspan="?(\d+)/.exec(c.attrs)?.[1] ?? 1));
      for (let k = 0; k < cs; k++) {
        line[ci + k] = c.html;
        if (rs > 1) pending.set(ci + k, { left: rs - 1, html: c.html });
      }
      ci += cs;
    }
  });
  return out;
}

function tablesUnder(html, headingRe) {
  const parts = html.split(/(<h[23][^>]*>[\s\S]*?<\/h[23]>|<table[^>]*class="[^"]*wikitable[^"]*"[\s\S]*?<\/table>)/);
  let heading = "";
  const out = [];
  for (const p of parts) {
    if (/^<h[23]/.test(p)) { heading = p.replace(/<[^>]+>/g, "").replace(/\[edit\]/g, "").trim(); continue; }
    if (/^<table/.test(p) && headingRe.test(heading)) out.push(p);
  }
  return out;
}

const firstLink = (html) => {
  const m = /<a href="\/wiki\/([^"#]+)"[^>]*>/.exec(String(html ?? ""));
  if (!m) return null;
  const t = decode(decodeURIComponent(m[1])).replace(/_/g, " ");
  return BAD_TITLE.test(t) ? null : t;
};

async function scrape(key) {
  const [page, headingRe] = SOURCES[key];
  const d = await fetchJson(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(page)}` +
                            `&prop=text&format=json&formatversion=2`);
  if (d.error) throw new Error(`${page}: ${d.error.info}`);
  const clubs = [];
  for (const table of tablesUnder(d.parse.text, headingRe)) {
    const g = grid(table);
    if (!g.length) continue;
    const head = g[0].map((c) => strip(c));
    if (isFormerTable(head)) continue;
    const fi = head.findIndex((h) => /^(First|Joining|Joined)( season)?$/i.test(h));
    const ti = head.findIndex((h) => /^(Team|Club)s?$/i.test(h));
    const si = head.findIndex((h) => /^(Stadium|Venue|Ground)$/i.test(h));
    const li = head.findIndex((h) => /^(City|Location)$/i.test(h));
    const ci = head.findIndex((h) => /^(Cap\.?|Capacity)$/i.test(h));
    if (ti < 0) continue;
    const bodyRows = g.slice(1);
    if (isFutureTable(bodyRows.map((r) => (fi >= 0 ? strip(r[fi]) : "")), fi)) continue;
    for (const row of bodyRows) {
      if (new Set(row.filter((x) => x !== undefined)).size <= 1) continue; // full-width conference header
      const name = strip(row[ti]);
      if (!name || /(Conference|Division)$/i.test(name)) continue;
      if (fi >= 0 && startsInFuture(strip(row[fi]))) continue; // not playing yet
      clubs.push({
        name,
        title: firstLink(row[ti]),
        venue: si >= 0 ? primaryVenue(row[si]) : null,
        city: li >= 0 ? (strip(row[li]) || null) : null,
        capacity: ci >= 0 ? (Number(strip(row[ci]).replace(/[^\d]/g, "")) || null) : null,
      });
    }
  }
  const seen = new Set();
  return clubs.filter((c) => !seen.has(c.name) && seen.add(c.name));
}

async function qidsFor(titles) {
  const out = {};
  const list = [...new Set(titles.filter(Boolean))];
  for (let i = 0; i < list.length; i += 40) {
    const d = await fetchJson(`https://www.wikidata.org/w/api.php?action=wbgetentities&sites=enwiki` +
      `&titles=${encodeURIComponent(list.slice(i, i + 40).join("|"))}&props=sitelinks&format=json`);
    if (d.error) throw new Error(d.error.info);
    for (const [qid, e] of Object.entries(d.entities ?? {})) {
      const t = e.sitelinks?.enwiki?.title;
      if (t && !qid.startsWith("-")) out[t] = qid;
    }
  }
  return out;
}

const slug = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const rosters = JSON.parse(fs.readFileSync(rostersPath, "utf8"));
const keys = onlyLeague ? [onlyLeague] : Object.keys(SOURCES);
let changed = 0;

for (const key of keys) {
  if (!SOURCES[key]) throw new Error(`unknown league "${key}"`);
  const scraped = await scrape(key);
  const qidOf = await qidsFor(scraped.map((c) => c.title));
  const ids = new Set();
  const next = scraped.map((c) => {
    const qid = c.title ? qidOf[c.title] : null;
    const entry = { name: c.name };
    if (qid) entry.qid = qid;
    else {
      let id = `${key}:${slug(c.name)}`;
      while (ids.has(id)) id += "-2";
      entry.id = id;
    }
    ids.add(qid ?? entry.id);
    if (c.venue) entry.venue = c.venue;
    if (c.city) entry.city = c.city;
    return entry;
  });

  const before = JSON.stringify(rosters[key] ?? []);
  const after = JSON.stringify(next);
  const oldNames = new Set((rosters[key] ?? []).map((e) => e.name));
  const newNames = new Set(next.map((e) => e.name));
  const added = [...newNames].filter((n) => !oldNames.has(n));
  const dropped = [...oldNames].filter((n) => !newNames.has(n));
  const noVenue = next.filter((e) => !e.venue).length;

  console.log(`${key.padEnd(9)} ${String(next.length).padStart(4)} clubs` +
    `  (${next.filter((e) => e.qid).length} on Wikidata, ${noVenue} without a ground)` +
    (before === after ? "  unchanged" : "  CHANGED"));
  if (added.length) console.log(`  + ${added.join(", ")}`);
  if (dropped.length) console.log(`  - ${dropped.join(", ")}`);
  if (before !== after) { changed++; rosters[key] = next; }
}

if (!write) {
  console.log(`\n${changed} league(s) would change. Re-run with --write to apply.`);
} else {
  fs.writeFileSync(rostersPath, JSON.stringify(rosters, null, 1) + "\n");
  console.log(`\nwrote ${rostersPath} (${changed} league(s) changed)`);
}
