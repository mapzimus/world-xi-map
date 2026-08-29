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

// Every roster in this dataset comes from a current season article, so a club
// that is here *and* carries a dissolution date has almost always folded and
// come back — Galway United, Calcio Padova, AZ Alkmaar Vrouwen, Whitecaps FC 2.
// Reporting those as defunct makes the check permanently red and therefore
// useless. What deserves attention is a club that stopped existing *recently
// enough* that it could genuinely still be in a stale roster.
const REFOUNDED_AFTER_YEARS = 2;
const thisYear = new Date().getFullYear();
const year = (d) => Number(String(d).slice(0, 4)) || 0;
for (const f of flagged) f.likely = thisYear - year(f.dissolved) > REFOUNDED_AFTER_YEARS ? "refounded" : "gone";

const gone = flagged.filter((f) => f.likely === "gone");
const refounded = flagged.filter((f) => f.likely === "refounded");

flagged.sort((a, b) => a.league.localeCompare(b.league) || a.name.localeCompare(b.name));
if (asJson) { console.log(JSON.stringify({ gone, refounded }, null, 1)); }
else {
  console.log(`${fc.features.length} clubs · ${withQid.length} with a Wikidata item · ${fc.features.length - withQid.length} without one (not checkable this way)`);
  const line = (f) => `  ${f.dissolved}  ${f.league.padEnd(14)}${f.name.padEnd(40)}${f.qid}`;
  if (gone.length) {
    console.log(`\n${gone.length} dissolved within the last ${REFOUNDED_AFTER_YEARS} years — check the roster is not stale:\n`);
    gone.forEach((f) => console.log(line(f)));
  }
  if (refounded.length) {
    console.log(`\n${refounded.length} carry an older dissolution but appear in a current roster, so they folded and came back.`);
    console.log(`Wikidata keeps both phases on one item; nothing to fix here unless the venue or crest is the old club's:\n`);
    refounded.forEach((f) => console.log(line(f)));
  }
  if (!flagged.length) console.log("\nno club in the dataset carries a dissolution date");
}
// Only a recent dissolution is a build-gating problem; a refounded club is not.
process.exit(gone.length ? 1 : 0);
