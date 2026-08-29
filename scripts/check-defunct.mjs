#!/usr/bin/env node
// Find clubs in the dataset that no longer exist.
//
// Rosters come from season articles, so a folded club should age out on its
// own — but only if the article was updated, and the US amateur tiers are
// pinned to league articles that keep dead sides in the table for years. This
// asks Wikidata directly instead of trusting the roster.
//
//   node scripts/check-defunct.mjs            # report
//   node scripts/check-defunct.mjs --json     # machine-readable
//
// Exits non-zero if anything is flagged, so it can gate a build.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const asJson = process.argv.includes("--json");
const UA = { "User-Agent": "WorldXIMap/0.1 (https://github.com/mapzimus/world-xi-map)" };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

const fc = JSON.parse(fs.readFileSync(path.join(root, "data", "clubs.geojson"), "utf8"));
const withQid = fc.features.filter((f) => f.properties.qid);
const byQid = new Map(withQid.map((f) => [f.properties.qid, f.properties]));

// P576 dissolved/abolished/demolished, P2669 discontinued date. Either is a
// club that has stopped existing; a club that merely changed name has neither.
const flagged = [];
const qids = [...byQid.keys()];
for (let i = 0; i < qids.length; i += 50) {
  const batch = qids.slice(i, i + 50);
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&ids=${batch.join("|")}&props=claims|labels&languages=en`;
  let d;
  try { d = await (await fetch(url, { headers: UA })).json(); }
  catch (e) { console.error(`WARN batch ${i}: ${e.message}`); await nap(2000); continue; }
  for (const [qid, ent] of Object.entries(d.entities ?? {})) {
    const p = byQid.get(qid);
    if (!p) continue;
    const dissolved = ent.claims?.P576?.[0]?.mainsnak?.datavalue?.value?.time
      ?? ent.claims?.P2669?.[0]?.mainsnak?.datavalue?.value?.time;
    if (!dissolved) continue;
    flagged.push({ id: p.id, name: p.name, league: p.leagueKey, qid,
      dissolved: String(dissolved).replace(/^\+/, "").slice(0, 10) });
  }
  await nap(400);
  process.stderr.write(`\r  checked ${Math.min(i + 50, qids.length)}/${qids.length}`);
}
process.stderr.write("\n");

flagged.sort((a, b) => a.league.localeCompare(b.league) || a.name.localeCompare(b.name));
if (asJson) { console.log(JSON.stringify(flagged, null, 1)); }
else {
  console.log(`${fc.features.length} clubs · ${withQid.length} with a Wikidata item · ${fc.features.length - withQid.length} without one (not checkable this way)`);
  console.log(`${flagged.length} carry a dissolved date:\n`);
  for (const f of flagged) console.log(`  ${f.dissolved}  ${f.league.padEnd(14)}${f.name.padEnd(40)}${f.qid}`);
}
process.exit(flagged.length ? 1 : 0);
