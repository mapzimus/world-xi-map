#!/usr/bin/env node
// Verify every crest the dataset points at actually resolves.
//
// A dead crest URL is worse than a missing one: the club looks resolved and
// renders as a coloured dot with nothing to say why. Hibernian's crest was
// removed from its Wikipedia article, the URL 404'd, and the map showed a dot
// for a Scottish Premiership side for as long as that went unnoticed.
//
//   node scripts/check-crests.mjs           # check everything
//   node scripts/check-crests.mjs --remote  # only the hotlinked ones
//
// Exits non-zero if anything is unreachable. Deliberately slow: upload.
// wikimedia.org rate-limits, and a 429 says nothing about whether a file
// exists, so those are retried with backoff rather than recorded as failures.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const remoteOnly = process.argv.includes("--remote");
const UA = { "User-Agent": "WorldXIMap/0.1 (https://github.com/mapzimus/world-xi-map)" };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

const fc = JSON.parse(fs.readFileSync(path.join(root, "data", "clubs.geojson"), "utf8"));
const withCrest = fc.features.filter((f) => f.properties.crest);
const local = withCrest.filter((f) => !/^https:/.test(f.properties.crest));
const remote = [...new Map(withCrest
  .filter((f) => /^https:/.test(f.properties.crest))
  .map((f) => [f.properties.crest, f.properties])).values()];

const broken = [];
if (!remoteOnly) {
  for (const f of local) {
    const p = path.join(root, "data", f.properties.crest);
    if (!fs.existsSync(p)) broken.push({ ...f.properties, status: "missing file" });
  }
  console.log(`${local.length} committed crests · ${broken.length} missing`);
}

console.log(`${remote.length} hotlinked crests to check (slowly — the CDN rate-limits)`);
let done = 0;
for (const p of remote) {
  let res = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try { res = await fetch(p.crest, { headers: UA }); }
    catch (e) { res = { ok: false, status: String(e).slice(0, 40) }; }
    if (res.status !== 429) break;
    await nap(3000 * (attempt + 1));
  }
  if (!res.ok) broken.push({ ...p, status: res.status });
  else await res.arrayBuffer?.().catch(() => {});
  if (++done % 100 === 0) process.stderr.write(`\r  ${done}/${remote.length}`);
  await nap(350);
}
process.stderr.write("\n");

if (!broken.length) { console.log("every crest resolves"); process.exit(0); }
console.log(`\n${broken.length} unreachable:`);
for (const b of broken) console.log(`  ${String(b.status).padEnd(14)}${b.leagueKey.padEnd(14)}${b.name}`);
process.exit(1);
