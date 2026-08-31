#!/usr/bin/env node
// Rebuild a league's roster from its Wikipedia season article.
//
// The US pyramid needs scripts/build-rosters.mjs, which reads venue and city
// out of the league table because those clubs have no Wikidata items. Every
// other league in this project is the opposite case: the clubs *are* in
// Wikidata, so all this has to recover is which clubs are in the league this
// season. Once it has the QIDs, build-data.mjs fetches venue, coordinates,
// capacity and crest from Wikidata itself.
//
//   node scripts/build-rosters-intl.mjs                  # diff every league
//   node scripts/build-rosters-intl.mjs --league poland  # just one
//   node scripts/build-rosters-intl.mjs --write          # apply to rosters.json
//
// Without --write it prints what would change and touches nothing.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const USER_AGENT = "WorldXIMap/0.1 (https://github.com/mapzimus/world-xi-map)";
const write = process.argv.includes("--write");
const li = process.argv.indexOf("--league");
const onlyLeague = li !== -1 && process.argv[li + 1] ? process.argv[li + 1] : null;

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(host, params) {
  const url = `https://${host}/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
      if (!res.ok) throw new Error(`${host} ${res.status}`);
      const json = await res.json();
      await nap(700);
      return json;
    } catch (e) {
      if (attempt >= 2) throw e;
      await nap(3000 * 2 ** attempt);
    }
  }
}

// Which article each league's current teams come from. Kept here rather than in
// build-data.mjs because it is a property of *how the roster was sourced*, not
// of the league itself.
const SOURCES = JSON.parse(fs.readFileSync(path.join(root, "data", "roster-sources.json"), "utf8"));

const SKIP_LINK = /^(File|Image|Category|Template|Help|Portal|Special|Wikipedia):/i;

// Only the current-teams section counts. Sweeping every table on the page also
// picks up the all-time-participants and past-champions lists, which is how a
// first pass put Gwardia Warsaw — dissolved in 1996 — in this season's
// Ekstraklasa. So find the "Teams" section, and inside it skip the subsections
// that list something other than the clubs themselves.
// Which sections list the clubs. Articles are not consistent about this: the
// Ekstraklasa puts them under "Teams" with a "Stadiums and locations" child,
// while EFL League One has no "Teams" heading at all and goes straight to a
// top-level "Stadiums and locations".
// "Qualified" (past tense, anchored) is the New Zealand National League's
// heading for this season's field — the league is a qualification-then-national
// format, and "Qualified clubs" is its teams section. Anchoring keeps the
// forward-looking "Qualification for 2027…" sections out.
const TEAMS_SECTION = /^(teams|clubs|participating|stadium|stadia|venues|grounds|qualified)/i;
// last resort: some articles (UAE Pro League, Uzbekistan) have no teams or
// stadiums section at all, and the only per-club table is the kit/personnel one
// ...and Zimbabwe's article has no club listing at all, only a standings
// table, so the standings are the second-to-last resort: their Team column
// links the clubs, and the Wikidata vetting strips the rest.
// "Divisions" is the same case one level up: the USVISF Premier League article
// has no clubs section, only "Divisions" holding a standings table per island.
// It only ever fires on an article that offered nothing better, which is what
// keeps a word this generic safe here rather than in TEAMS_SECTION.
const FALLBACK_SECTION = /^(personnel|standings|league_table|divisions?)/i;
// A parent section named for a group — "Group A (North)", "Girone B",
// "Grupo 1" — holds one slice of a single division, not a division of its own.
const GROUP_PARENT = /^(group|girone|grupo|groupe|gruppe)[_\s]?[a-z0-9]/i;
// ...and which never do, at any depth. "Team changes" is the trap: it matches
// any loose "team" rule and lists the promoted and relegated sides, which is
// how a first pass returned 14 clubs for a 24-club division.
const NOT_TEAMS = /(change|personnel|kit|managerial|transfer|sponsor|promot|relegat|to_|from_)/i;

function teamTables(html) {
  const heads = [...html.matchAll(/<h([234])[^>]*id="([^"]+)"/g)]
    .map((m) => ({ level: +m[1], id: m[2], at: m.index }));
  const eligible = (h, re) => re.test(h.id) && !NOT_TEAMS.test(h.id);

  // Prefer top-level sections. Where there are none, the article is usually
  // covering several divisions at once — the National League page carries all
  // three tiers — so take only the *first* matching subsection, which is the
  // division the page is named for.
  //
  // Unless those parents are the *groups of one division*. Serie C runs as
  // Group A, B and C and Primera Federación as Group 1 and 2, each with its own
  // "Stadia and locations"; first-subsection-only read 20 clubs of Serie C's 60
  // and called it a league. A parent named for a group is not another tier, so
  // there every matching subsection counts. The name is the whole test, which
  // is what keeps the National League — whose parents are named for the tiers
  // themselves — reading exactly as before.
  let tops = heads.filter((h) => h.level === 2 && eligible(h, TEAMS_SECTION));
  if (!tops.length) {
    const subs = heads.filter((h) => h.level === 3 && eligible(h, TEAMS_SECTION));
    const parentOf = (h) => heads.filter((x) => x.level === 2 && x.at < h.at).pop();
    const grouped = subs.filter((h) => GROUP_PARENT.test(parentOf(h)?.id ?? ""));
    if (grouped.length > 1) tops = grouped;
    else if (subs.length) tops = [subs[0]];
  }
  const owner = (at) => heads.filter((h) => h.at < at).pop();  // nearest heading above
  const collect = (sections) => {
    const tables = [];
    for (const top of sections) {
      const after = heads.find((h) => h.level <= top.level && h.at > top.at);
      const end = after ? after.at : html.length;
      for (const m of html.matchAll(/<table[\s\S]*?<\/table>/g)) {
        if (m.index < top.at || m.index >= end) continue;
        const own = owner(m.index);
        // the fallback section *is* an excluded name, so only apply the
        // exclusion to subsections below whichever section was chosen.
        // The exclusion is by heading, and headings can lie by omission: the
        // Zambia Super League's club/stadium table follows the "Changes from
        // previous season" h3 with no heading of its own, so ownership filed
        // it as a changes list and the league read as empty. What a table *is*
        // beats where it sits — a promoted/relegated list never carries a
        // Stadium or Location column, so a table whose own header does is a
        // teams table wherever it appears.
        if (own && own !== top && NOT_TEAMS.test(own.id)) {
          const hdr = [...m[0].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)]
            .map((h) => h[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
          const clubCol = hdr.some((h) => /^(team|club)s?$/i.test(h));
          const placeCol = hdr.some((h) => /^(stadium|venue|ground|location|city)/i.test(h));
          if (!clubCol || !placeCol) continue;
        }
        tables.push(m[0]);
      }
    }
    // Not everything under a Teams heading is a roster. Superettan's section
    // carries a location map — a table with no data rows, only pin markers
    // linking each club — and read 22 clubs for a 16-club league; Super League
    // Greece 2 read 25 for 15 the same way. The Scottish Championship's stadium
    // table is pivoted, the clubs themselves as column headers, and read 13 for
    // 10. Both put clubs into leagues they are not in, which no placement or
    // crest check can catch, and which only showed up as one club appearing in
    // two tiers of the same country.
    //
    // These exclude what those tables *are*, not what they lack: an earlier
    // attempt kept only tables declaring a "Team" column and quietly cost
    // Puerto Rico and Brazil real clubs whose tables label the column something
    // else. A table is skipped only on positive evidence it is not a roster.
    return tables.filter((t) => {
      const rows = (t.match(/<tr/g) ?? []).length;
      if (rows < 2) return false;                       // a location map, not a list
      // Only the first row can be a header row. A standings table marks every
      // team cell `<th scope="row">` with a link in it, so testing every <th>
      // on the page called the league tables pivoted and emptied them.
      const firstRow = /<tr[\s\S]*?<\/tr>/.exec(t)?.[0] ?? "";
      const hdrs = [...firstRow.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((h) => h[1]);
      const linked = hdrs.filter((h) => /<a href="\/wiki\//.test(h)).length;
      return !(hdrs.length > 2 && linked > hdrs.length / 2);   // pivoted: clubs as headers
    });
  };

  let tables = tops.length ? collect(tops) : [];
  // A "Teams" heading whose every subsection is a changes/kits list yields no
  // tables at all (Uzbekistan). Falling through on an empty result, rather than
  // only on a missing heading, is what makes the fallback actually reachable.
  if (!tables.length) {
    const fb = heads.find((h) => FALLBACK_SECTION.test(h.id));
    if (fb) { tops = [fb]; tables = collect(tops); }
  }
  return { tables, sections: tops.map((t) => t.id) };
}

function tableLinks(html) {
  const titles = [];
  for (const table of teamTables(html).tables) {
    for (const m of table.matchAll(/<a href="\/wiki\/([^"#]+)"[^>]*>/g)) {
      const t = decodeURIComponent(m[1]).replace(/_/g, " ");
      if (!SKIP_LINK.test(t)) titles.push(t);
    }
  }
  return [...new Set(titles)];
}

// Most of these tables also carry the ground and the town. Wikidata usually has
// the venue (P115) and is preferred, but not always — AFC Fylde, Wealdstone,
// Worthing and Carrarese all have famous grounds and no P115, and with nothing
// else to go on the pipeline dropped them from the map entirely. Reading the
// column the article already prints gives build-data.mjs something to geocode.
const cellText = (html) => html
  .replace(/<sup[\s\S]*?<\/sup>/g, "")
  .replace(/<style[\s\S]*?<\/style>/g, "")
  .replace(/<br\s*\/?>/g, " · ")
  .replace(/<[^>]+>/g, "")
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
  .replace(/\s+/g, " ").trim();

// rowspan-aware: a shared ground is written once and spans the rows under it
function gridOf(table) {
  const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
  const grid = [];
  const carry = [];   // {col, text, left}
  rows.forEach((row, r) => {
    const out = [];
    for (const c of carry) if (c.left > 0) { out[c.col] = c.text; c.left--; }
    let col = 0;
    for (const m of row.matchAll(/<t([hd])([^>]*)>([\s\S]*?)<\/t\1>/g)) {
      while (out[col] !== undefined) col++;
      const attrs = m[2];
      const text = cellText(m[3]);
      const rowspan = +(/rowspan="?(\d+)/i.exec(attrs)?.[1] ?? 1);
      const colspan = +(/colspan="?(\d+)/i.exec(attrs)?.[1] ?? 1);
      for (let i = 0; i < colspan; i++) {
        out[col + i] = text;
        if (rowspan > 1) carry.push({ col: col + i, text, left: rowspan - 1 });
      }
      col += colspan;
    }
    grid[r] = out;
  });
  return grid;
}

const COL = {
  club: /^(team|club|school)s?$/i,
  venue: /^(stadium|venue|ground|home ground|home venue|stadia)s?/i,
  city: /^(location|city|town|home city|based in)/i,
};

// club article title -> { venue, city } read off the tables
function venuesByTitle(html) {
  const out = new Map();
  for (const table of teamTables(html).tables) {
    const grid = gridOf(table);
    if (grid.length < 2) continue;
    const header = grid[0] ?? [];
    const idx = {};
    header.forEach((h, i) => {
      for (const [k, re] of Object.entries(COL)) if (idx[k] === undefined && re.test(h ?? "")) idx[k] = i;
    });
    if (idx.venue === undefined && idx.city === undefined) continue;
    const rowHtml = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
    rowHtml.forEach((row, r) => {
      if (r === 0) return;
      const links = [...row.matchAll(/<a href="\/wiki\/([^"#]+)"[^>]*>/g)]
        .map((m) => decodeURIComponent(m[1]).replace(/_/g, " "))
        .filter((t) => !SKIP_LINK.test(t));
      if (!links.length) return;
      const cells = grid[r] ?? [];
      const venue = idx.venue !== undefined ? cells[idx.venue] : null;
      const city = idx.city !== undefined ? cells[idx.city] : null;
      // the club is whichever link came first in the row
      const title = links[0];
      if (!out.has(title)) out.set(title, { venue: venue || null, city: city || null });
    });
  }
  return out;
}

// Telling a club apart from the cities, stadiums and managers also linked in
// the table is done by what the item *has*, not by what it says it is. A P31
// whitelist looked tempting and was wrong within one league: Legia Warsaw is
// typed Q103229495, not the Q476028 every other Ekstraklasa side uses, so a
// whitelist quietly dropped the champions. Every football club carries a league
// (P118) or a home venue (P115); no city or stadium carries either.
const CLUB_MARKERS = ["P118", "P115"];
// In the nations Wikidata covers thinly, a club's item often carries *neither*
// marker — every club of the Zambia Super League and the Kyrgyz Premier League
// vetted out, and their leagues read as empty. For those, being *typed* as a
// club is accepted instead. This is a fallback under the markers, not a
// replacement for them: the Legia Warsaw lesson (typed Q103229495, not the
// Q476028 its whole league uses) is why a type whitelist alone was wrong, but
// as an OR it can only recover clubs, never lose one.
const CLUB_TYPES = new Set([
  "Q476028",     // association football club
  "Q103229495",  // professional sports club (Legia's type)
  "Q15944511",   // women's association football club
  "Q847017",     // sports club — never a city, stadium, or person
]);
// ...but a person carries P118 too. The kit-and-personnel tables name the
// manager in every row, so without this the Romanian, Iranian, Iraqi and UAE
// rosters picked up Paulo Sousa, Slaviša Jokanović and Thievy Bifouma as
// clubs — each then failing the build for having no home ground, which is one
// way to find out, but not a good one.
const HUMAN = "Q5";
// A national side is not a club either. Indonesia's and Uzbekistan's tables
// link them, and they pass every other test — Brazil and the Netherlands both
// have a home venue. What they have that no club has is P1532, "country for
// sport": the marker of a representative team.
const REPRESENTS_A_COUNTRY = "P1532";

// Wikidata matches sitelinks exactly, and league tables are full of redirects
// ("Wisła Kraków" -> "Wisła Kraków (football)"). Resolving them first is what
// takes Ligue 2 from 17 clubs to 18 — the missing ones were never absent from
// the table, just spelled differently from their article title.
async function canonicalTitles(titles) {
  const map = new Map(titles.map((t) => [t, t]));
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const d = await api("en.wikipedia.org", {
      action: "query", titles: batch.join("|"), redirects: "1",
    });
    for (const r of d.query?.redirects ?? []) map.set(r.from, r.to);
    for (const n of d.query?.normalized ?? []) {
      const target = map.get(n.to) ?? n.to;
      map.set(n.from, target);
    }
  }
  return [...new Set(map.values())];
}

const titleForQid = new Map();

async function qidsForTitles(titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 40) {
    // no `normalize` with batched titles — the API errors on the combination
    const batch = titles.slice(i, i + 40);
    const d = await api("www.wikidata.org", {
      action: "wbgetentities", sites: "enwiki", titles: batch.join("|"),
      props: "claims|labels|sitelinks", languages: "en",
    });
    for (const [qid, ent] of Object.entries(d.entities ?? {})) {
      if (qid.startsWith("-")) continue;
      const types = (ent.claims?.P31 ?? []).map((c) => c.mainsnak?.datavalue?.value?.id);
      if (types.includes(HUMAN)) continue;
      if (ent.claims?.[REPRESENTS_A_COUNTRY]?.length) continue;
      const marked = CLUB_MARKERS.some((prop) => ent.claims?.[prop]?.length);
      const typed = types.some((t) => CLUB_TYPES.has(t));
      if (!marked && !typed) continue;
      // a stadium can name the club that plays there; a club never has P641
      // "sport" pointing at itself with an occupant list, so exclude venues by
      // their own marker instead
      if (ent.claims?.P1083 && !ent.claims?.P118) continue;   // has capacity, no league: a ground
      // Not every club item carries an English label — Cultural y Deportiva
      // Leonesa has six languages and no "en" — and falling straight through to
      // the QID put a club called "Q582342" on the map. The article title this
      // came in under is a better name than its own identifier.
      out.set(qid, ent.labels?.en?.value ?? ent.sitelinks?.enwiki?.title ?? qid);
      // remember the article this came in as, so a redirect still finds the
      // ground the table printed under the pre-redirect name
      const site = ent.sitelinks?.enwiki?.title;
      if (site) titleForQid.set(qid, site);
    }
  }
  return out;
}

const rostersPath = path.join(root, "data", "rosters.json");
const rosters = JSON.parse(fs.readFileSync(rostersPath, "utf8"));
let changed = 0;

for (const [key, source] of Object.entries(SOURCES)) {
  if (onlyLeague && key !== onlyLeague) continue;
  let html;
  try {
    const d = await api("en.wikipedia.org", { action: "parse", page: source.article, prop: "text" });
    if (d.error) throw new Error(d.error.info);
    html = d.parse.text;
  } catch (e) {
    console.log(`${key.padEnd(16)} FAILED  ${source.article}: ${e.message}`);
    continue;
  }
  const { sections } = teamTables(html);
  if (!sections.length) {
    console.log(`${key.padEnd(16)} NO TEAMS SECTION  ${source.article}`);
    continue;
  }
  const rawTitles = tableLinks(html);
  const tableVenues = venuesByTitle(html);
  const canon = await canonicalTitles(rawTitles);
  const clubs = await qidsForTitles(canon);
  // A redirect means the table's title and the article title differ, so look the
  // ground up under both before giving up on it.
  const byLabel = new Map([...tableVenues].map(([t, v]) => [t.toLowerCase(), v]));
  const redirected = new Map();   // article title -> the table title it came from
  for (const t of tableVenues.keys()) redirected.set(t.toLowerCase(), t);
  const next = [...clubs.entries()].map(([qid, name, ]) => {
    const found = byLabel.get(name.toLowerCase())
      ?? byLabel.get((titleForQid.get(qid) ?? "").toLowerCase())
      ?? null;
    return {
      name, qid,
      ...(found?.venue ? { venue: found.venue } : {}),
      ...(found?.city ? { city: found.city } : {}),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const prev = rosters[key] ?? [];
  const prevQids = new Set(prev.map((c) => c.qid));
  const nextQids = new Set(next.map((c) => c.qid));
  const added = next.filter((c) => !prevQids.has(c.qid));
  const dropped = prev.filter((c) => !nextQids.has(c.qid));

  const expected = source.expect ?? null;
  const flag = expected && next.length !== expected ? `  ** expected ${expected} **` : "";
  console.log(`${key.padEnd(16)} ${String(next.length).padStart(3)} clubs  (+${added.length} -${dropped.length})  ${source.article}  [${sections.join(", ")}]${flag}`);
  for (const c of added.slice(0, 40)) console.log(`    + ${c.name} (${c.qid})`);
  for (const c of dropped.slice(0, 40)) console.log(`    - ${c.name} (${c.qid})`);
  if (added.length || dropped.length) changed++;
  if (write) rosters[key] = next;
}

if (write) {
  fs.writeFileSync(rostersPath, JSON.stringify(rosters, null, 1) + "\n");
  console.log(`\nwrote ${rostersPath}`);
} else {
  console.log(`\n${changed} league(s) would change · re-run with --write to apply`);
}
