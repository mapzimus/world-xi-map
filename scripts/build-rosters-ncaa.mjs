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

// ---- Division III, from the sponsorship scan ----
// D1 and D2 have Wikipedia programme lists; D3 has none, so the programmes are
// derived from which schools actually field a team (see
// scripts/scan-d3-sponsorship.mjs) and the institution is all we get — no
// nickname, so no programme article, so no team crest or ground. These are
// campus pins by construction.
const d3Path = path.join(root, "data", "ncaa-d3-sponsorship.json");
if (fs.existsSync(d3Path)) {
  const { institutions } = JSON.parse(fs.readFileSync(d3Path, "utf8"));
  const known = institutions.filter((i) => i.men !== null);
    // `city` stays null: the directory gives a state code, and geocoding "MI"
  // would place a school in the middle of Michigan. The campus coordinate is
  // the placement, and a school without one is dropped rather than guessed at.
  // the directory pads some names — "Saint Francis University " — and that
  // trailing space would reach the map as part of the club's name
  const d3 = (i) => { const n = String(i.name).trim();
    return { article: n, program: null, nickname: null, name: n, city: null, state: i.state, conference: i.conference }; };
  programs.ncaad3m = known.filter((i) => i.men).map(d3);
  programs.ncaad3w = known.filter((i) => i.women).map(d3);
  const unknown = institutions.length - known.length;
  console.log(`ncaad3m   ${String(programs.ncaad3m.length).padStart(3)} programmes`);
  console.log(`ncaad3w   ${String(programs.ncaad3w.length).padStart(3)} programmes`);
  if (unknown) console.log(`          ${unknown} D3 institutions whose site could not be read are left out rather than guessed at`);
}

// ---- institutions -> campus coordinate and logo ----
const titles = [...new Set(Object.values(programs).flat().map((p) => p.article))];
const canon = new Map(titles.map((t) => [t, t]));
for (let i = 0; i < titles.length; i += 50) {
  const d = await api(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&titles=${encodeURIComponent(titles.slice(i, i + 50).join("|"))}`);
  for (const r of d.query?.redirects ?? []) canon.set(r.from, r.to);
  for (const n of d.query?.normalized ?? []) canon.set(n.from, canon.get(n.to) ?? n.to);
}
// The NCAA's official name is not always a Wikipedia title ("Rutgers-Newark",
// "SUNY Poly"). Ask search for the misses, and accept a hit only if it looks
// like the same institution — a top search result is otherwise happy to hand
// back a town, a person, or a different college in another state.
// A name match can be a perfectly good university in the wrong place:
// "Manchester University" is in Indiana, and search happily returned the
// University of Manchester in England. The NCAA records a state, so use it.
const STATE_BOUNDS = JSON.parse(fs.readFileSync(path.join(root, "data", "us-state-bounds.json"), "utf8")).bounds;
const inState = (coord, st) => {
  const b = STATE_BOUNDS[st];
  if (!b || !coord) return true;          // unknown state: nothing to check against
  return coord[0] >= b[0] && coord[0] <= b[2] && coord[1] >= b[1] && coord[1] <= b[3];
};

const STATE = { AL:"Alabama",AK:"Alaska",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",DE:"Delaware",DC:"Washington, D.C.",FL:"Florida",GA:"Georgia",HI:"Hawaii",ID:"Idaho",IL:"Illinois",IN:"Indiana",IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",MI:"Michigan",MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",NH:"New Hampshire",NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",OH:"Ohio",OK:"Oklahoma",OR:"Oregon",PA:"Pennsylvania",PR:"Puerto Rico",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",TN:"Tennessee",TX:"Texas",UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",WY:"Wyoming" };
const stateOf = new Map(Object.values(programs).flat().filter((p) => p.state).map((p) => [p.article, p.state]));

const fold = (x) => String(x).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["university", "college", "the", "of", "at", "and", "state", "saint", "st"]);
const keyTokens = (x) => new Set(fold(x).split(" ").filter((w) => w.length > 2 && !STOP.has(w)));
// A list or a topic article is never an institution, however well its words
// happen to line up.
const NOT_AN_INSTITUTION = /^(list|lists|outline|index|category|timeline|history) of\b/i;
// The NCAA disambiguates with a state — "Centenary University (New Jersey)" —
// and that state is exactly what makes "List of colleges and universities in
// New Jersey" score 2 of 3. So the comparison is made on the bare name, and
// the institution's own leading word has to actually appear.
const bareName = (x) => String(x).replace(/\s*\([^)]*\)\s*$/, "").trim();
const looksSame = (a, b) => {
  if (NOT_AN_INSTITUTION.test(b)) return false;
  const A = keyTokens(bareName(a)), B = keyTokens(b);
  if (!A.size) return false;
  const head = [...A][0];
  if (!B.has(head)) return false;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / A.size >= 0.6;
};
{
  const missing = [];
  for (let i = 0; i < titles.length; i += 50) {
    const d = await api(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&titles=${encodeURIComponent(titles.slice(i, i + 50).map((t) => canon.get(t) ?? t).join("|"))}`);
    for (const pg of d.query?.pages ?? []) if (pg.missing) missing.push(pg.title);
  }
  let found = 0;
  for (const m of missing) {
    const orig = [...canon.entries()].find(([, v]) => v === m)?.[0] ?? m;
    const d = await api(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&list=search&srlimit=3&srsearch=${encodeURIComponent(orig)}`);
    const hit = (d.query?.search ?? []).find((r) => looksSame(orig, r.title));
    if (hit) { canon.set(orig, hit.title); found++; }
  }
  if (missing.length) console.log(`${missing.length} institution names are not Wikipedia titles: ${found} matched by search, ${missing.length - found} left unresolved`);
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
const R_KM = 6371;
const toRad = (v) => (v * Math.PI) / 180;
const haversineKm = (a, b) => {
  const dLat = toRad(b[1] - a[1]), dLon = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
};

const CAMPUS_OVERRIDES = JSON.parse(fs.readFileSync(path.join(root, "data", "campus-overrides.json"), "utf8")).campuses;
let overridden = 0;
for (const [name, o] of Object.entries(CAMPUS_OVERRIDES)) {
  // Overrides are keyed by the name the source lists, which the search passes
  // above may since have remapped onto a different article — so resolve
  // through the same canonical map rather than assuming the key is a title.
  const title = canon.get(name) ?? name;
  // An override may be for a name that resolves to no article at all: a
  // combined programme, or a campus that competes separately. There is then
  // nothing in `info` to extend, so start an entry.
  const known = new Set(targets);
  const cur = info.get(title) ?? ((known.has(title) || known.has(name)) ? { qid: null, logo: null } : null);
  if (!cur) { console.log(`campus override for an institution not in any list: ${name}`); continue; }
  // An article that now carries a coordinate does not make the override
  // redundant when the override exists precisely because that coordinate is
  // the wrong campus — Fairleigh Dickinson's Florham and Metropolitan campuses
  // share an article 30 km apart. Only a coordinate that agrees with the
  // override has made it unnecessary; the emit loop applies the rest per
  // programme, keyed on the name the source lists.
  // `info` is keyed on the article, and several programmes can share one:
  // Fairleigh Dickinson's Florham and Metropolitan campuses compete separately
  // 36 km apart. Writing a campus override into the shared entry would move
  // *both* onto one campus, so an article that already carries a coordinate is
  // left exactly as it is. The emit loop applies these per programme, keyed on
  // the name the source lists, which is the only key that tells them apart.
  if (cur.coord) {
    const km = Math.round(haversineKm(cur.coord, o.coord));
    if (km <= 1) console.log(`campus override no longer needed, upstream agrees: ${name}`);
    else console.log(`campus override applied per programme: upstream places ${name} ${km} km away (a different campus sharing its article)`);
    continue;
  }
  info.set(title, { ...cur, coord: o.coord, coordSource: o.source });
  overridden++;
}
console.log(`${noCoord.length} institutions have no P625: ${fromWikipedia} recovered from their Wikipedia article, ${overridden} from data/campus-overrides.json`);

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

// The same check applies to the coordinates the first pass took from Wikidata:
// a sitelink can point at the wrong institution just as a search hit can.
{
  let wrong = 0;
  for (const [name, st] of stateOf) {
    const t = canon.get(name) ?? name;
    const w = info.get(t);
    if (!w?.coord || inState(w.coord, st)) continue;
    console.log(`   dropped ${t} for ${name}: coordinate is not in ${st}`);
    info.set(t, { ...w, coord: null });
    wrong++;
  }
  if (wrong) console.log(`${wrong} institution coordinate(s) dropped for landing outside the state the NCAA records`);
}

// Second pass. A title can exist and still be useless — "Knox College" is a
// disambiguation page, "Catholic University" a redirect to a category of
// things. The state the NCAA records is the disambiguator, so ask search for
// the institution *in that state* and take a hit only if it both looks like
// the same school and actually carries a coordinate.
{
  const stillMissing = targets.filter((t) => !info.get(t)?.coord);
  let recovered = 0;
  for (const t of stillMissing) {
    const orig = [...canon.entries()].find(([, v]) => v === t)?.[0] ?? t;
    const st = STATE[stateOf.get(orig) ?? ""] ?? "";
    const bare = orig.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const d = await api(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&list=search&srlimit=5&srsearch=${encodeURIComponent(`${bare} ${st}`.trim())}`);
    const hits = (d.query?.search ?? []).filter((r) => looksSame(bare, r.title));
    if (!hits.length) continue;
    const co = await api(`https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=coordinates|pageprops&titles=${encodeURIComponent(hits.map((h) => h.title).join("|"))}`);
    for (const pg of co.query?.pages ?? []) {
      const c = pg.coordinates?.[0];
      const qid = pg.pageprops?.wikibase_item;
      if (!c || !qid) continue;
      // Names alone are not enough — "Catholic University" matched the article
      // "Catholic higher education". Ask Wikidata what the thing actually is.
      const ent = await api(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&ids=${qid}&props=claims`);
      const types = (ent.entities?.[qid]?.claims?.P31 ?? []).map((x) => x.mainsnak?.datavalue?.value?.id).filter(Boolean);
      if (!types.length) continue;
      const labels = await api(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&ids=${types.join("|")}&props=labels&languages=en`);
      const isSchool = Object.values(labels.entities ?? {}).some((e) =>
        /universit|college|school|institute|academy|seminary|campus/i.test(e.labels?.en?.value ?? ""));
      if (!isSchool) { console.log(`   rejected ${pg.title} for ${orig}: not an educational institution`); continue; }
      const coord = [Math.round(c.lon * 1e5) / 1e5, Math.round(c.lat * 1e5) / 1e5];
      const st = stateOf.get(orig);
      if (st && !inState(coord, st)) { console.log(`   rejected ${pg.title} for ${orig}: not in ${st}`); continue; }
      // record the article the coordinate actually came from. Leaving the old
      // one made Manchester University (Indiana) read "University of
      // Manchester" — right coordinate, wrong label, and nothing to catch it.
      info.set(t, { qid, logo: null, coord, coordSource: "wikipedia", article: pg.title });
      recovered++;
      break;
    }
  }
  if (stillMissing.length) console.log(`${stillMissing.length} institutions had no coordinate after the first pass: ${recovered} recovered by searching the name with its state`);
}

const rostersPath = path.join(root, "data", "rosters.json");
const rosters = JSON.parse(fs.readFileSync(rostersPath, "utf8"));

// ---- one name per institution ----
// Each division's men's and women's list is written by different hands, so the
// same school arrives as "American University" in one and "American" in the
// other: 184 pairs that read on the map as two institutions at one point, and
// a search for the full name that finds only half of them. 109 names also
// carry the directory's raw alias parenthetical — "California State
// University, Bakersfield (Bakersfield/Cal State Bakersfield)".
//
// The alias is worth keeping, so it moves to `aka` rather than being deleted:
// "Cal Poly", "UCSD" and "Army" are what people type.
const ALIAS = /\s*[([](.+)[)\]]\s*$/;
function splitAlias(name) {
  const m = ALIAS.exec(name);
  if (!m) return { base: name, aka: [] };
  const base = name.slice(0, m.index).trim();
  if (!base) return { base: name, aka: [] };
  return { base, aka: m[1].split("/").map((a) => a.trim()).filter(Boolean) };
}

// Merging every name that resolves to one article would be wrong: Fairleigh
// Dickinson's Metropolitan and Florham campuses compete separately and share
// an article, and calling the D3 programme "Fairleigh Dickinson University"
// would erase the campus that distinguishes it. So a name is only folded into
// another when it is a *reduction* of it — its words are a subset, or it is one
// of the longer name's declared aliases. A name that adds a word is left alone
// and reported, which is exactly how a second Florham would surface.
// "state" stays in: dropping it once collapsed Arkansas onto Arkansas State and
// gave the Razorbacks the Red Wolves' crest. It cannot do that here — this only
// ever compares names that already resolve to the same article — but the rule
// is cheap to keep and the failure was not.
const NAME_STOP = new Set(["university", "college", "the", "of", "at", "and"]);
const nameWords = (s) => new Set(s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .split(/[^a-z0-9]+/).filter((w) => w && !NAME_STOP.has(w)));
// A word the longer name lacks usually means a different campus — "Florham" —
// but a word of three letters or less is an abbreviation of the institution,
// not a place: "UT Rio Grande Valley" is the University of Texas Rio Grande
// Valley, and no campus is called "UT".
const subsetOf = (a, b) => {
  const big = nameWords(b);
  return [...nameWords(a)].every((w) => big.has(w) || w.length <= 3);
};

const byInstitution = new Map();
for (const p of Object.values(programs).flat()) {
  // The canonical title, not the raw one: "Tusculum College" redirects to
  // "Tusculum University", and grouping on the raw name left the same school
  // under both.
  const t = canon.get(p.article) ?? p.article;
  if (!byInstitution.has(t)) byInstitution.set(t, new Set());
  byInstitution.get(t).add(p.name);
}

const canonName = new Map();   // raw name -> { name, aka }
const notFolded = [];
for (const [title, nameSet] of byInstitution) {
  const names = [...nameSet];
  const parts = new Map(names.map((n) => [n, splitAlias(n)]));
  // The base is the name that absorbs the most others; length breaks ties, so
  // the official long form wins over an abbreviation that absorbs as many.
  const absorbs = (c) => names.filter((n) => n !== c &&
    (subsetOf(parts.get(n).base, parts.get(c).base) ||
     parts.get(c).aka.some((a) => a.toLowerCase() === parts.get(n).base.toLowerCase()))).length;
  // The article title is the anchor. Without it "Fairleigh Dickinson
  // University, Florham" wins on the tie-break above — it absorbs both shorter
  // FDU names — and the Metropolitan campus gets renamed after the one 36 km
  // away. A name equal to the shared article is the institution itself, and
  // any name that adds a word to it is a campus, not a spelling.
  const exact = names.find((n) => parts.get(n).base === title);
  const best = exact ?? names.slice().sort((a, b) => absorbs(b) - absorbs(a) || b.length - a.length)[0];
  const bestParts = parts.get(best);
  for (const n of names) {
    const np = parts.get(n);
    // The alias relation reads both ways. Where the article is titled "Virginia
    // Tech", that short form is the base, and the long official name folds into
    // it because it declares "Virginia Tech" as its own alias — not because its
    // words are a subset, which they are not.
    const folds = n === best ||
      subsetOf(np.base, bestParts.base) ||
      bestParts.aka.some((a) => a.toLowerCase() === np.base.toLowerCase()) ||
      np.aka.some((a) => a.toLowerCase() === bestParts.base.toLowerCase());
    if (folds) {
      const aka = [...new Set([...bestParts.aka, ...np.aka, np.base, n]
        .filter((a) => a && a.toLowerCase() !== bestParts.base.toLowerCase()))];
      canonName.set(n, { name: bestParts.base, aka });
    } else {
      canonName.set(n, { name: np.base, aka: np.aka });
      if (names.length > 1) notFolded.push(`${title}: "${n}" kept apart from "${bestParts.base}"`);
    }
  }
}

// A trailing parenthetical is usually an alias — "(Cal Poly)", "(UConn)" — but
// on Wikipedia it is just as often a disambiguator: "Wheaton College
// (Illinois)" and "Wheaton College (Massachusetts)" are two different schools
// that both play Division III soccer. Stripping it turned five such pairs into
// one name each, which the roster audit caught.
//
// Rather than guess from the content of the bracket — "(Indiana)" is a
// disambiguator for Wheaton and an alias for Indiana University Bloomington —
// test the thing that actually matters: if two institutions would end up
// sharing a name, neither gets the short one.
{
  const claimed = new Map();     // proposed name -> Set of institution titles
  for (const [title, nameSet] of byInstitution) {
    for (const n of nameSet) {
      const c = canonName.get(n);
      if (!c) continue;
      if (!claimed.has(c.name)) claimed.set(c.name, new Set());
      claimed.get(c.name).add(title);
    }
  }
  const contested = [...claimed].filter(([, titles]) => titles.size > 1).map(([name]) => name);
  for (const [title, nameSet] of byInstitution) {
    for (const n of nameSet) {
      const c = canonName.get(n);
      if (!c || !contested.includes(c.name)) continue;
      // Fall back to the longest name this institution was listed under, which
      // is the one that still carries the disambiguator.
      const full = [...nameSet].sort((a, b) => b.length - a.length)[0];
      canonName.set(n, { name: full, aka: c.aka.filter((a) => a !== full) });
    }
  }
  if (contested.length) {
    console.log(`${contested.length} name(s) claimed by more than one institution, kept long: ${contested.join(", ")}`);
  }
}

let renamed = 0, aliased = 0;
for (const p of Object.values(programs).flat()) {
  const c = canonName.get(p.name);
  if (!c) continue;
  if (c.name !== p.name) renamed++;
  if (c.aka.length) aliased++;
  // The id is keyed on the name as the source wrote it, not the tidied one.
  // Ids are opaque keys that committed crests and overrides are filed under;
  // renaming 351 of them to improve a label would orphan every one of those.
  p.idName = p.name;
  p.name = c.name;
  p.aka = c.aka;
}
console.log(`\n${renamed} programme names canonicalised, ${aliased} carry an \`aka\``);
for (const line of [...new Set(Object.values(programs).flat()
  .filter((p) => p.aka?.length).map((p) => `   ${p.name}  —  ${p.aka.join(", ")}`))].slice(0, 20)) console.log(line);
if (notFolded.length) {
  console.log(`${notFolded.length} name(s) share an article but are not the same institution:`);
  for (const l of [...new Set(notFolded)]) console.log(`   - ${l}`);
}

const campuses = {};
let onGround = 0, onCampus = 0;
const unplaced = [], misplaced = [];
for (const [key, list] of Object.entries(programs)) {
  rosters[key] = list.map((p) => {
    const t = canon.get(p.article) ?? p.article;
    // A hand-resolved campus wins, and is looked up by the name the source
    // lists rather than the article title: two programmes can share one
    // article — Johnson & Wales has a Providence campus and a Charlotte one —
    // and a title-keyed map cannot hold both.
    const ov = CAMPUS_OVERRIDES[p.article];
    const w = ov ? { ...(info.get(t) ?? { qid: null, logo: null }), coord: ov.coord, coordSource: ov.source }
                 : info.get(t);
    const pr = p.program ? prog.get(p.program) : null;
    // A stadium name is not unique — Delaware State's "Alumni Stadium" links to
    // Boston College's, 946 km away. The campus is the guard: a linked ground
    // further than that from it is the wrong ground, so keep the campus pin.
    const linked = pr?.venueArticle ? venueCoord.get(pr.venueArticle) : null;
    const ground = linked && (!w?.coord || haversineKm(w.coord, linked) <= 40) ? linked : null;
    if (linked && !ground) misplaced.push(`${key}/${p.name}: ${pr.venue} is ${Math.round(haversineKm(w.coord, linked))} km from campus`);
    const id = `${key}:${slug(p.idName ?? p.name)}`;
    // The programme's own ground wins; the campus is the fallback, and is
    // still recorded either way so a later ground fix has something to sit
    // beside.
    const entry = { name: p.name, id, city: p.city };
    if (p.aka?.length) entry.aka = p.aka;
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
        article: w.article ?? t, institution: w.qid, ...(p.state ? { state: p.state } : {}),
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
