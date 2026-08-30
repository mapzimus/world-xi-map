#!/usr/bin/env node
// Fill in the Division III institutions whose own athletics site cannot be
// read, from their conference's sport-sponsorship table on Wikipedia.
//
// scripts/scan-d3-sponsorship.mjs reads each school's athletics-site
// navigation, and 58 schools refuse it: Carnegie Mellon, Wittenberg, Moravian,
// Ohio Northern and Simpson all answer 405 with an identical 2,515-byte body,
// and the PrestoSports-hosted sites answer 403. That is a refusal, not an
// obstacle to route around.
//
// Their conferences publish the same fact in a better shape — one page per
// conference rather than one per school, and 24 conferences cover all 58:
//
//   Massachusetts State Collegiate Athletic Conference
//     h3 "Men's Sports"    School | Baseball | … | Soccer | …  Bridgewater State … Y
//     h3 "Women's Sports"  School | Basketball | … | Soccer | … Bridgewater State … Y
//
// A "Y" here confirms the school fields the sport. An "N" does NOT deny it: the
// table records what the *conference* sponsors for that member, and a school
// can field soccer outside its conference. So Y sets the flag and N leaves the
// school unknown — the same rule the sponsorship scan applies to a page it
// could not read, and inverting it here would put back exactly the silent
// false that scan was fixed to stop producing.
//
//   node scripts/scan-d3-conferences.mjs           # report
//   node scripts/scan-d3-conferences.mjs --write   # merge into ncaa-d3-sponsorship.json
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

const cell = (h) => h.replace(/<sup[\s\S]*?<\/sup>/g, "").replace(/<[^>]+>/g, " ")
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
  .replace(/&#160;|&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#039;|&apos;/g, "'")
  .replace(/\s+/g, " ").trim();

// Match a school against a table row. Conference tables use the athletic short
// name — "Bridgewater State" for "Bridgewater State University" — so compare on
// distinctive words, both ways, and refuse anything short of a full match.
// "state", "saint" and "st" are NOT noise in American college names: dropping
// "state" once collapsed Arkansas onto Arkansas State and handed the Razorbacks
// the Red Wolves' crest.
const STOP = new Set(["university", "college", "the", "of", "at", "and", "institute", "technology"]);
const words = (s) => new Set(String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/\(.*?\)/g, " ").replace(/[^a-z0-9 ]+/g, " ")
  .split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)));
function sameSchool(a, b) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return false;
  const small = A.size <= B.size ? A : B;
  const big = A.size <= B.size ? B : A;
  // every distinctive word of the shorter name has to appear in the longer one,
  // and the shorter one may not be a bare fragment of it
  return [...small].every((w) => big.has(w)) && small.size >= Math.min(2, big.size);
}

// The sponsorship tables use the athletic short name and carry no links —
// "MCLA", "Mass Maritime". Resolving those against all 424 D3 schools would be
// reckless, but a conference's own members table names its eight or ten, and
// against a set that small an abbreviation is safe to read: a word that is a
// prefix of a member's word, or an initialism of its words. A short name that
// fits two members is refused rather than guessed at.
// "MCLA" is Massachusetts College of Liberal Arts — the initials of every word
// except the connectives. "College" and "University" are NOT connectives here:
// dropping them turns MCLA into "mla" and the match is lost.
const TINY = new Set(["of", "the", "and", "at", "for", "in"]);
const initials = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/\(.*?\)/g, " ").replace(/[^a-z ]+/g, " ").split(/\s+/)
  .filter((w) => w && !TINY.has(w)).map((w) => w[0]).join("");
function resolveShortName(short, members) {
  const exact = members.filter((m) => sameSchool(m, short));
  if (exact.length === 1) return exact[0];
  const S = [...words(short)];
  const prefix = members.filter((m) => {
    const M = [...words(m)];
    return S.length > 0 && S.every((w) => M.some((x) => x.startsWith(w) || w.startsWith(x)));
  });
  if (prefix.length === 1) return prefix[0];
  const flat = String(short).toLowerCase().replace(/[^a-z]/g, "");
  const init = members.filter((m) => flat.length >= 3 && initials(m).includes(flat));
  if (init.length === 1) return init[0];
  return null;
}

// The Institution column of a conference's current-members table. Anything
// under a Former/Future/Associate heading is skipped: an affiliate's row says
// nothing about who is a full member fielding a team.
function currentMembers(parts, outlineOf) {
  const names = [];
  for (let i = 1; i < parts.length; i++) {
    const table = "<table" + parts[i].split("</table>")[0];
    const header = [...table.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => cell(m[1]));
    // "Institution", not "School": the members tables say the former and the
    // sponsorship tables say the latter. Reading both let "MCLA" resolve to
    // itself out of a sponsorship table instead of to its full name.
    if (!/^institution/i.test(header[0] ?? "")) continue;
    if (header.some((h) => SOCCER_COL.test(h))) continue;
    if (outlineOf(i).some((h) => SKIP_HEADING.test(h))) continue;
    for (const row of [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].slice(1)) {
      const first = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/.exec(row[1])?.[1] ?? "";
      const name = cell(first).replace(/\s*\[\s*[a-z]\s*\]\s*$/i, "").trim();
      if (/^\d{4}$/.test(name)) continue;      // a stray year cell from a rowspan
      if (name) names.push(name);
    }
  }
  return [...new Set(names)];
}

const path_ = path.join(root, "data", "ncaa-d3-sponsorship.json");
const doc = JSON.parse(fs.readFileSync(path_, "utf8"));
const unknown = doc.institutions.filter((i) => i.men === null);
const byConference = new Map();
for (const i of unknown) {
  const c = i.conference;
  if (!c) continue;
  if (!byConference.has(c)) byConference.set(c, []);
  byConference.get(c).push(i);
}
console.log(`${unknown.length} institutions with no reading, across ${byConference.size} conferences`);

// Only current full members. A former, future or associate member's row says
// nothing about who is fielding a team this season.
const SKIP_HEADING = /former|future|associate|previous|departing/i;
const MENS = /^men'?s\b/i;
const WOMENS = /^women'?s\b/i;
const SOCCER_COL = /^soccer$/i;

let found = 0; const missing = [], unmatched = [];
for (const [conference, schools] of byConference) {
  const j = await api(`https://en.wikipedia.org/w/api.php?action=parse&format=json&formatversion=2&prop=text&redirects=1&page=${encodeURIComponent(conference)}`);
  if (j.error) { missing.push(`${conference}: no article`); continue; }
  const html = j.parse.text;
  const parts = html.split("<table");

  // Which section a table sits in, read as a document outline: a heading pops
  // everything at its level or deeper before it is pushed. An h4 sits between
  // the men's and women's tables ("Men's varsity sports *not* sponsored by the
  // MASCAC…"), and reading the last few headings instead mis-attributes it.
  const outlineOf = (i) => {
    const before = parts.slice(0, i).join("<table");
    const hs = [...before.matchAll(/<h([234])\b[^>]*>([\s\S]*?)<\/h\1>/g)];
    const stack = [];
    for (const h of hs) {
      const level = +h[1];
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      stack.push({ level, text: cell(h[2]) });
    }
    return stack.map((h) => h.text);
  };
  const members = currentMembers(parts, outlineOf);

  for (let i = 1; i < parts.length; i++) {
    const table = "<table" + parts[i].split("</table>")[0];
    const header = [...table.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => cell(m[1]));
    const iSoccer = header.findIndex((h) => SOCCER_COL.test(h));
    if (iSoccer < 0) continue;

    const trail = outlineOf(i);
    if (trail.some((h) => SKIP_HEADING.test(h))) continue;
    const gender = trail.some((h) => WOMENS.test(h)) ? "women"
                 : trail.some((h) => MENS.test(h)) ? "men" : null;
    if (!gender) continue;

    const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
    for (const row of rows.slice(1)) {
      const cells = [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((m) => cell(m[1]));
      const school = cells[0];
      if (!school) continue;
      // A "Totals" row closes the full members; what follows is the affiliate
      // block, whose rows are other conferences' members playing one sport here.
      if (/^totals?$/i.test(school)) break;
      // Resolve the short name inside this conference first, so "MCLA" is only
      // ever compared against its own eight members.
      const full = resolveShortName(school, members) ?? school;
      const hit = schools.find((s) => sameSchool(s.name, full));
      if (!hit) { unmatched.push(`${conference}: "${school}"${full !== school ? ` (${full})` : ""}`); continue; }
      // Y confirms; anything else — N, a dash, a blank — leaves it unknown.
      if (!/^y/i.test(cells[iSoccer] ?? "")) continue;
      if (hit[gender] !== true) {
        hit[gender] = true;
        // one note per gender: the men's confirmation would otherwise be
        // overwritten by the women's and the record would name only the latter
        hit.readFrom = [...new Set([...(hit.readFrom ? [hit.readFrom] : []),
          `${conference} (Wikipedia, ${gender === "women" ? "Women's" : "Men's"} Sports table)`])].join(" + ");
        found++;
      }
    }
  }
}

// A school confirmed for one gender and never named for the other stays null
// there, not false: the conference table only ever confirms.
const stillUnknown = unknown.filter((i) => i.men === null && i.women === null);
const recovered = unknown.filter((i) => i.men !== null || i.women !== null);
console.log(`\n${found} confirmation(s) across ${recovered.length} institutions; ${stillUnknown.length} still unread`);
for (const i of recovered) console.log(`   ${i.name.padEnd(46)} men=${i.men} women=${i.women}   ${i.readFrom}`);
if (missing.length) { console.log(`\n${missing.length} conference article(s) unusable:`); missing.forEach((m) => console.log(`   - ${m}`)); }
// The rows a sponsorship table named that no institution we are looking for
// matched. Most are members already read from their own site; the ones that are
// not are the name-resolution misses, and printing them is how they get found.
if (unmatched.length) {
  const want = new Set(unknown.map((i) => i.name));
  console.log(`\n${unmatched.length} sponsorship row(s) matched no institution being looked up (mostly schools already read from their own site)`);
  console.log(`   in the conferences that still have unread schools:`);
  const relevant = [...new Set(unmatched)].filter((u) => byConference.has(u.split(":")[0]));
  for (const u of relevant.slice(0, 40)) console.log(`     ${u}`);
}
if (stillUnknown.length) {
  console.log(`\nstill unread (${stillUnknown.length}):`);
  for (const i of stillUnknown) console.log(`   ${i.name.padEnd(46)} ${i.conference ?? "(no conference)"}`);
}

if (!write) { console.log("\nnothing written — re-run with --write"); process.exit(0); }
doc.note = doc.note + " Institutions whose own site refused a read are filled in from their conference's sport-sponsorship table on Wikipedia, where a \"Y\" confirms the school fields the sport; an \"N\" there records only that the conference does not sponsor it for them, so it leaves the school unknown.";
fs.writeFileSync(path_, JSON.stringify(doc, null, 1) + "\n");
console.log("\nmerged into data/ncaa-d3-sponsorship.json");
