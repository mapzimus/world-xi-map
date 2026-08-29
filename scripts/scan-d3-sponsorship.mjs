#!/usr/bin/env node
// Work out which NCAA Division III institutions actually field a soccer team.
//
// This exists because nothing else answers the question. There is no Wikipedia
// list of Division III soccer programmes the way there is for Divisions I and
// II; the two categories cover 77 programmes between them, not ~650; and the
// NCAA's own directory API has no sport dimension at all (memberList happily
// accepts and ignores a sportCode). The conference articles list members and
// nicknames but never say who sponsors what.
//
// So the source of truth is each school's own athletics site, from the
// athleticWebUrl the NCAA directory gives. **The HTTP status of
// /sports/mens-soccer is useless**: these sites soft-404, and
// /sports/quidditch returns 200 on every one tried. Checking status would have
// invented a programme for all 424 schools twice over. The homepage navigation
// is the real signal — it lists the sports the school actually fields — so
// that is what is read, and club slugs ("club-soccer") are excluded because an
// intramural side is not a programme.
//
//   node scripts/scan-d3-sponsorship.mjs           # report
//   node scripts/scan-d3-sponsorship.mjs --write   # write data/ncaa-d3-sponsorship.json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const write = process.argv.includes("--write");
const UA = { "User-Agent": "Mozilla/5.0 (compatible; WorldXIMap/0.1; +https://github.com/mapzimus/world-xi-map)" };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

const MEN = /^\/sports\/(mens?-soccer|m-soccer|msoc|men-s-soccer|mensoccer|msoccer)$/;
const WOMEN = /^\/sports\/(womens?-soccer|w-soccer|wsoc|women-s-soccer|womensoccer|wsoccer)$/;
// Any sport at all. A page listing twenty sports and no soccer is a real "no";
// a page listing none is a page we failed to read, and the difference is the
// whole point — see the null-vs-false note below.
const ANY_SPORT = /^\/sports\/[a-z0-9-]+$/;

const orgs = await (await fetch("https://web3.ncaa.org/directory/api/directory/memberList?type=12&division=III", { headers: UA })).json();
console.log(`${orgs.length} Division III institutions from the NCAA directory`);

const sportSlugs = (html) =>
  [...new Set(html.match(/\/sports\/[a-z0-9-]+/g) ?? [])].filter((s) => ANY_SPORT.test(s));

// Some sites answer a plain GET with 405 unless the request looks like a
// browser. Nothing here depends on hiding what this is — the identifying UA is
// tried first, and this is only the fallback for hosts that refuse it.
const BROWSER_UA = { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36" };

async function fetchPage(u) {
  for (const headers of [UA, BROWSER_UA]) {
    try {
      const r = await fetch(u, { headers, signal: AbortSignal.timeout(30000) });
      // A 404 is not a dead end on these sites: they soft-404, and the page
      // they return is the whole server-rendered site including its navigation.
      const html = await r.text();
      if (html) return html;
    } catch { /* try the next form */ }
    await nap(400);
  }
  return null;
}

async function homepage(raw) {
  const host = String(raw).split("/")[0].toLowerCase();
  const rest = String(raw).slice(String(raw).split("/")[0].length) || "/";
  // The directory's URL wins. Reading the bare host first put 31 schools'
  // *college* homepage under the scanner — Bowdoin's athletics site lives at
  // www.bowdoin.edu/athletics — which lists no sports at all, and every one of
  // them was recorded as fielding no soccer.
  const tries = [...new Set([
    `https://${host}${rest}`, `https://${host}/`, `http://${host}/`,
    host.startsWith("www.") ? `https://${host.slice(4)}/` : `https://www.${host}/`,
    // Sidearm's newer sites serve a ~29 KB client-rendered shell at "/" with no
    // navigation in the HTML at all, while any missing path returns the fully
    // rendered site. Asking for one is the only way to read their nav without
    // running their JavaScript.
    `https://${host}/sitemap.xml`,
  ])];
  for (const u of tries) {
    const html = await fetchPage(u);
    if (html && sportSlugs(html).length) return { html, url: u };
    await nap(300);
  }
  return null;
}

const rows = [];
const queue = orgs.map((o) => async () => {
  const raw = String(o.athleticWebUrl ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const row = { orgId: o.orgId, name: o.nameOfficial, state: o.memberOrgAddress?.state ?? null,
                conference: o.conferenceName ?? null, site: raw || null, men: null, women: null };
  rows.push(row);
  if (!raw) return;
  const hit = await homepage(raw);
  // Left null: unknown, not "no". `homepage` only returns a page that listed
  // at least one sport, so reaching here means we read a real sports
  // navigation and soccer genuinely was not in it.
  if (!hit) return;
  const slugs = sportSlugs(hit.html);
  row.men = slugs.some((s) => MEN.test(s));
  row.women = slugs.some((s) => WOMEN.test(s));
  row.sports = slugs.length;
  row.readFrom = hit.url;
});
const q = [...queue];
await Promise.all(Array.from({ length: 6 }, async () => {
  while (q.length) { await (q.shift())(); await nap(300);
    if (rows.length % 40 === 0) process.stderr.write(`\r  ${rows.length}/${orgs.length}`); }
}));
process.stderr.write("\n");

rows.sort((a, b) => a.name.localeCompare(b.name));
const unknown = rows.filter((r) => r.men === null);
console.log(`${rows.length - unknown.length} institutions read, ${unknown.length} whose sports navigation could not be read`);
console.log(`sponsors men's soccer: ${rows.filter((r) => r.men).length} · women's: ${rows.filter((r) => r.women).length}`);
if (unknown.length) console.log(`unknown: ${unknown.map((r) => r.site).slice(0, 8).join(", ")}${unknown.length > 8 ? ", …" : ""}`);

if (!write) { console.log("\nnothing written — re-run with --write"); process.exit(0); }
fs.writeFileSync(path.join(root, "data", "ncaa-d3-sponsorship.json"),
  JSON.stringify({ generated: new Date().toISOString().slice(0, 10),
    note: "Which Division III institutions field a soccer team, read from each school's own athletics-site navigation. `men`/`women` null means the navigation could not be read, which is not the same as 'no team' — those schools are left out rather than guessed at. A false is only recorded for a page that listed other sports and not soccer; `sports` is how many it listed.",
    institutions: rows }, null, 1) + "\n");
console.log("wrote data/ncaa-d3-sponsorship.json");
