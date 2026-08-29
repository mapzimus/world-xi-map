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

const MEN = /^\/sports\/(mens?-soccer|msoc|men-s-soccer|mensoccer)$/;
const WOMEN = /^\/sports\/(womens?-soccer|wsoc|women-s-soccer|womensoccer)$/;

const orgs = await (await fetch("https://web3.ncaa.org/directory/api/directory/memberList?type=12&division=III", { headers: UA })).json();
console.log(`${orgs.length} Division III institutions from the NCAA directory`);

async function homepage(raw) {
  const host = String(raw).split("/")[0].toLowerCase();
  const rest = String(raw).slice(String(raw).split("/")[0].length) || "/";
  // the directory stores hosts inconsistently: some with a path, some with a
  // stale www, some in mixed case
  const tries = [...new Set([`https://${host}/`, `http://${host}/`, `https://${host}${rest}`,
    host.startsWith("www.") ? `https://${host.slice(4)}/` : `https://www.${host}/`])];
  for (const u of tries) {
    try {
      const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(30000) });
      if (r.ok) return { html: await r.text(), url: u };
    } catch { /* try the next form */ }
    await nap(500);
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
  if (!hit) return;                      // left null: unknown, not "no"
  const slugs = [...new Set(hit.html.match(/\/sports\/[a-z0-9-]+/g) ?? [])];
  row.men = slugs.some((s) => MEN.test(s));
  row.women = slugs.some((s) => WOMEN.test(s));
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
console.log(`${rows.length - unknown.length} institutions read, ${unknown.length} unreachable (bot protection, mostly)`);
console.log(`sponsors men's soccer: ${rows.filter((r) => r.men).length} · women's: ${rows.filter((r) => r.women).length}`);
if (unknown.length) console.log(`unknown: ${unknown.map((r) => r.site).slice(0, 8).join(", ")}${unknown.length > 8 ? ", …" : ""}`);

if (!write) { console.log("\nnothing written — re-run with --write"); process.exit(0); }
fs.writeFileSync(path.join(root, "data", "ncaa-d3-sponsorship.json"),
  JSON.stringify({ generated: new Date().toISOString().slice(0, 10),
    note: "Which Division III institutions field a soccer team, read from each school's own athletics-site navigation. `men`/`women` null means the site could not be read, which is not the same as 'no team' — those schools are left out rather than guessed at.",
    institutions: rows }, null, 1) + "\n");
console.log("wrote data/ncaa-d3-sponsorship.json");
