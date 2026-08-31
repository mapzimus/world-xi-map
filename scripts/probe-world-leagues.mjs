#!/usr/bin/env node
// Which of the world's remaining top flights can this pipeline actually add?
//
// The map covers 65 nations; FIFA has ~211 members. This asks Wikipedia, for
// every missing nation's top division, whether a current season article exists
// and carries a teams table the intl roster reader can walk. It writes nothing:
// the output is a report that says, per nation, "addable via <article>" or
// exactly why not — no article, an article but no teams section, or a league
// that is dormant. Guessing any of that would put wrong clubs on a map.
//
//   node scripts/probe-world-leagues.mjs
//
// Probing addable is necessary, not sufficient: Zimbabwe extracted 18 clubs
// and placed 3 (a standings-only article names no grounds and no towns), and
// Cameroon placed 3 of 7. Both were dropped after the build rather than
// shipped as half-leagues — re-probe them when a new season article appears.
//
// Re-probed after the top-flight completion pass: 49 of 113 addable, and every
// one of those already sourced. Zimbabwe now has a 2026 article but still no
// teams table; Cameroon's newest is 2025-26 and likewise; the Dominican
// Republic's only hit remains a cup, not a league. The 64 that are out are out
// because the source does not exist, so re-probing is cheap and worth repeating
// each season rather than assuming.
//
// Two territories that are FIFA nations in their own right are now in, found
// by hand rather than by this list because neither is a sovereign state:
// Puerto Rico (Liga Puerto Rico Pro) and the US Virgin Islands (USVISF Premier
// League). Hawaii has no equivalent: it fields no club in any league this
// project carries and has no league article of its own, so its only presence
// is its NCAA programmes. That is the honest answer until a source appears,
// not a gap to be filled by guessing.
import fs from "node:fs";

const UA = { "User-Agent": "WorldXIMap/0.1 (https://github.com/mapzimus/world-xi-map)" };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

// key, country, league label, base article title, season style:
//   "eu"  = autumn–spring, so 2026–27 first, then 2025–26
//   "cal" = calendar year, so 2026 first, then 2025
// The base titles are Wikipedia's names for the competitions, which are not
// always the leagues' own ("Besta deild karla", not "Úrvalsdeild").
const CANDIDATES = [
  // ---- UEFA
  ["albania",      "Albania",           "Kategoria Superiore",                        "Kategoria Superiore", "eu"],
  ["andorra",      "Andorra",           "Primera Divisió",                            "Primera Divisió", "eu"],
  ["armenia",      "Armenia",           "Armenian Premier League",                    "Armenian Premier League", "eu"],
  ["azerbaijan",   "Azerbaijan",        "Azerbaijan Premier League",                  "Azerbaijan Premier League", "eu"],
  ["belarus",      "Belarus",           "Belarusian Premier League",                  "Belarusian Premier League", "cal"],
  ["bosnia",       "Bosnia & Herzegovina", "Premier League BiH",                      "Premier League of Bosnia and Herzegovina", "eu"],
  ["cyprus",       "Cyprus",            "Cypriot First Division",                     "Cypriot First Division", "eu"],
  ["estonia",      "Estonia",           "Meistriliiga",                               "Meistriliiga", "cal"],
  ["faroe",        "Faroe Islands",     "Betri deildin",                              "Faroe Islands Premier League", "cal"],
  ["georgia",      "Georgia",           "Erovnuli Liga",                              "Erovnuli Liga", "cal"],
  ["gibraltar",    "Gibraltar",         "Gibraltar Football League",                  "Gibraltar Football League", "eu"],
  ["iceland",      "Iceland",           "Besta deild karla",                          "Besta deild karla", "cal"],
  ["israel",       "Israel",            "Israeli Premier League",                     "Israeli Premier League", "eu"],
  ["kazakhstan",   "Kazakhstan",        "Kazakhstan Premier League",                  "Kazakhstan Premier League", "cal"],
  ["kosovo",       "Kosovo",            "Superleague of Kosovo",                      "Football Superleague of Kosovo", "eu"],
  ["latvia",       "Latvia",            "Virslīga",                                   "Latvian Higher League", "cal"],
  ["lithuania",    "Lithuania",         "A Lyga",                                     "A Lyga", "cal"],
  ["luxembourg",   "Luxembourg",        "National Division",                          "Luxembourg National Division", "eu"],
  ["malta",        "Malta",             "Maltese Premier League",                     "Maltese Premier League", "eu"],
  ["moldova",      "Moldova",           "Super Liga",                                 "Moldovan Super Liga", "eu"],
  ["montenegro",   "Montenegro",        "Montenegrin First League",                   "Montenegrin First League", "eu"],
  ["macedonia",    "North Macedonia",   "Macedonian First League",                    "Macedonian First Football League", "eu"],
  ["nireland",     "Northern Ireland",  "NIFL Premiership",                           "NIFL Premiership", "eu"],
  ["sanmarino",    "San Marino",        "Campionato Sammarinese",                     "Campionato Sammarinese di Calcio", "eu"],
  ["wales",        "Wales",             "Cymru Premier",                              "Cymru Premier", "eu"],
  // ---- CONMEBOL
  ["paraguay",     "Paraguay",          "Primera División",                           "Paraguayan Primera División season", "cal"],
  // ---- CONCACAF
  ["guatemala",    "Guatemala",         "Liga Nacional",                              "Liga Nacional de Fútbol de Guatemala", "eu"],
  ["honduras",     "Honduras",          "Liga Nacional",                              "Liga Nacional de Fútbol Profesional de Honduras", "eu"],
  ["elsalvador",   "El Salvador",       "Primera División",                           "Primera División de Fútbol de El Salvador", "eu"],
  ["nicaragua",    "Nicaragua",         "Liga Primera",                               "Liga Primera de Nicaragua", "eu"],
  ["panama",       "Panama",            "Liga Panameña de Fútbol",                    "Liga Panameña de Fútbol", "eu"],
  ["belize",       "Belize",            "Premier League of Belize",                   "Premier League of Belize", "eu"],
  ["jamaica",      "Jamaica",           "Jamaica Premier League",                     "Jamaica Premier League", "eu"],
  ["trinidad",     "Trinidad & Tobago", "TT Premier Football League",                 "TT Premier Football League", "eu"],
  ["haiti",        "Haiti",             "Ligue Haïtienne",                            "Ligue Haïtienne", "eu"],
  ["domrep",       "Dominican Republic","Liga Dominicana de Fútbol",                  "Liga Dominicana de Fútbol", "cal"],
  ["cuba",         "Cuba",              "Campeonato Nacional",                        "Campeonato Nacional de Fútbol de Cuba", "cal"],
  ["guyana",       "Guyana",            "GFF Elite League",                           "GFF Elite League", "eu"],
  ["suriname",     "Suriname",          "SML Eerste Divisie",                         "Surinamese Eerste Divisie", "eu"],
  ["bermuda",      "Bermuda",           "Bermudian Premier Division",                 "Bermudian Premier Division", "eu"],
  ["curacao",      "Curaçao",           "Curaçao Promé Divishon",                     "Curaçao Sekshon Pagá", "eu"],
  ["barbados",     "Barbados",          "Barbados Premier League",                    "Barbados Premier League", "cal"],
  // ---- CAF
  ["kenya",        "Kenya",             "Kenyan Premier League",                      "Kenyan Premier League", "eu"],
  ["tanzania",     "Tanzania",          "NBC Premier League",                         "Tanzanian Premier League", "eu"],
  ["uganda",       "Uganda",            "Uganda Premier League",                      "Uganda Premier League", "eu"],
  ["ethiopia",     "Ethiopia",          "Ethiopian Premier League",                   "Ethiopian Premier League", "eu"],
  ["sudan",        "Sudan",             "Sudan Premier League",                       "Sudan Premier League", "eu"],
  ["senegal",      "Senegal",           "Ligue 1",                                    "Senegal Premier League", "eu"],
  ["ivorycoast",   "Ivory Coast",       "Ligue 1",                                    "Ligue 1 (Ivory Coast)", "eu"],
  ["cameroon",     "Cameroon",          "Elite One",                                  "Elite One", "eu"],
  ["drcongo",      "DR Congo",          "Linafoot",                                   "Linafoot", "eu"],
  ["congo",        "Congo",             "Ligue 1",                                    "Congo Premier League", "eu"],
  ["zambia",       "Zambia",            "Zambia Super League",                        "Zambia Super League", "eu"],
  ["zimbabwe",     "Zimbabwe",          "Zimbabwe Premier Soccer League",             "Zimbabwe Premier Soccer League", "cal"],
  ["angola",       "Angola",            "Girabola",                                   "Girabola", "eu"],
  ["mozambique",   "Mozambique",        "Moçambola",                                  "Moçambola", "cal"],
  ["libya",        "Libya",             "Libyan Premier League",                      "Libyan Premier League", "eu"],
  ["mali",         "Mali",              "Malian Première Division",                   "Malian Première Division", "eu"],
  ["burkina",      "Burkina Faso",      "Burkinabé Premier League",                   "Burkinabé Premier League", "eu"],
  ["guinea",       "Guinea",            "Ligue 1 Pro",                                "Guinée Championnat National", "eu"],
  ["gabon",        "Gabon",             "Championnat National D1",                    "Gabon Championnat National D1", "eu"],
  ["botswana",     "Botswana",          "Botswana Premier League",                    "Botswana Premier League", "eu"],
  ["namibia",      "Namibia",           "Namibia Premier Football League",            "Namibia Premier Football League", "eu"],
  ["rwanda",       "Rwanda",            "Rwanda Premier League",                      "Rwanda Premier League", "eu"],
  ["burundi",      "Burundi",           "Ligue A",                                    "Burundi Ligue A", "eu"],
  ["madagascar",   "Madagascar",        "Orange Pro League",                          "Malagasy Pro League", "eu"],
  ["malawi",       "Malawi",            "Super League of Malawi",                     "Super League of Malawi", "cal"],
  ["niger",        "Niger",             "Niger Premier League",                       "Niger Premier League", "eu"],
  ["chad",         "Chad",              "Chad Premier League",                        "Chad Premier League", "eu"],
  ["togo",         "Togo",              "Championnat National",                       "Togolese Championnat National", "eu"],
  ["benin",        "Benin",             "Benin Premier League",                       "Benin Premier League", "eu"],
  ["sierraleone",  "Sierra Leone",      "Sierra Leone Premier League",                "Sierra Leone National Premier League", "eu"],
  ["liberia",      "Liberia",           "Liberian First Division",                    "Liberian First Division League", "eu"],
  ["gambia",       "Gambia",            "GFA League First Division",                  "GFA League First Division", "eu"],
  ["mauritania",   "Mauritania",        "Super D1",                                   "Super D1", "eu"],
  ["eswatini",     "Eswatini",          "Premier League of Eswatini",                 "Premier League of Eswatini", "eu"],
  ["lesotho",      "Lesotho",           "Lesotho Premier League",                     "Lesotho Premier League", "eu"],
  ["mauritius",    "Mauritius",         "Mauritian Premier League",                   "Mauritian Premier League", "eu"],
  ["capeverde",    "Cape Verde",        "Campeonato Nacional",                        "Cape Verdean Football Championship", "cal"],
  // ---- AFC
  ["bangladesh",   "Bangladesh",        "Bangladesh Premier League",                  "Bangladesh Premier League (football)", "eu"],
  ["nepal",        "Nepal",             "Martyr's Memorial A-Division League",        "Martyr's Memorial A-Division League", "eu"],
  ["srilanka",     "Sri Lanka",         "Sri Lanka Super League",                     "Sri Lanka Super League", "eu"],
  ["myanmar",      "Myanmar",           "Myanmar National League",                    "Myanmar National League", "cal"],
  ["cambodia",     "Cambodia",          "Cambodian Premier League",                   "Cambodian Premier League", "eu"],
  ["laos",         "Laos",              "Lao League 1",                               "Lao League 1", "cal"],
  ["philippines",  "Philippines",       "Philippines Football League",                "Philippines Football League", "eu"],
  ["singapore",    "Singapore",         "Singapore Premier League",                   "Singapore Premier League", "eu"],
  ["hongkong",     "Hong Kong",         "Hong Kong Premier League",                   "Hong Kong Premier League", "eu"],
  ["taiwan",       "Taiwan",            "Taiwan Football Premier League",             "Taiwan Football Premier League", "cal"],
  ["mongolia",     "Mongolia",          "Mongolian Premier League",                   "Mongolian Premier League", "eu"],
  ["northkorea",   "North Korea",       "DPR Korea Premier Football League",          "DPR Korea Premier Football League", "eu"],
  ["jordan",       "Jordan",            "Jordanian Pro League",                       "Jordanian Pro League", "eu"],
  ["lebanon",      "Lebanon",           "Lebanese Premier League",                    "Lebanese Premier League", "eu"],
  ["syria",        "Syria",             "Syrian Premier League",                      "Syrian Premier League", "eu"],
  ["kuwait",       "Kuwait",            "Kuwait Premier League",                      "Kuwaiti Premier League", "eu"],
  ["bahrain",      "Bahrain",           "Bahraini Premier League",                    "Bahraini Premier League", "eu"],
  ["oman",         "Oman",              "Oman Professional League",                   "Oman Professional League", "eu"],
  ["yemen",        "Yemen",             "Yemeni League",                              "Yemeni League", "eu"],
  ["palestine",    "Palestine",         "West Bank Premier League",                   "West Bank Premier League", "eu"],
  ["kyrgyzstan",   "Kyrgyzstan",        "Kyrgyz Premier League",                      "Kyrgyz Premier League", "cal"],
  ["tajikistan",   "Tajikistan",        "Tajikistan Higher League",                   "Tajikistan Higher League", "cal"],
  ["turkmenistan", "Turkmenistan",      "Ýokary Liga",                                "Ýokary Liga", "cal"],
  ["bhutan",       "Bhutan",            "Bhutan Premier League",                      "Bhutan Premier League", "cal"],
  ["maldives",     "Maldives",          "Dhivehi Premier League",                     "Dhivehi Premier League", "eu"],
  ["timor",        "Timor-Leste",       "Liga Futebol Amadora",                       "Liga Futebol Amadora", "cal"],
  ["macau",        "Macau",             "Liga de Elite",                              "Liga de Elite", "cal"],
  // ---- OFC
  ["newzealand",   "New Zealand",       "New Zealand National League",                "New Zealand National League", "cal"],
  ["fiji",         "Fiji",              "Fiji Premier League",                        "Fiji Premier League", "cal"],
  ["png",          "Papua New Guinea",  "PNG National Soccer League",                 "Papua New Guinea National Soccer League", "eu"],
  ["tahiti",       "Tahiti",            "Tahiti Ligue 1",                             "Tahiti Ligue 1", "eu"],
  ["solomons",     "Solomon Islands",   "Telekom S-League",                           "Solomon Islands S-League", "eu"],
  ["newcaledonia", "New Caledonia",     "New Caledonia Super Ligue",                  "New Caledonia Super Ligue", "cal"],
  ["vanuatu",      "Vanuatu",           "VFF National Super League",                  "Port Vila Football League", "cal"],
];

const seasonsFor = (style) => style === "cal"
  ? ["2026", "2025"]
  : ["2026–27", "2025–26"];

// A season article is only usable if it names this season's clubs. The teams
// table is the tell: a header row carrying Team/Club plus Stadium/Location/City.
const cell = (h) => h.replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
function teamsTable(html) {
  const tabs = html.split("<table").slice(1).map((x) => "<table" + x.split("</table>")[0]);
  let best = null;
  for (const tb of tabs) {
    const hdr = [...tb.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => cell(m[1]));
    const hasClub = hdr.some((h) => /^(team|club)s?\b/i.test(h));
    const hasPlace = hdr.some((h) => /stadium|venue|ground|location|city|capacity/i.test(h));
    if (!hasClub || !hasPlace) continue;
    const rows = (tb.match(/<tr/g) || []).length - 1;
    if (rows >= 4 && (!best || rows > best)) best = rows;
  }
  return best;
}

async function api(params) {
  const url = `https://en.wikipedia.org/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", redirects: "1", ...params })}`;
  for (let a = 0; ; a++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      await nap(600);
      return j;
    } catch (e) { if (a >= 2) throw e; await nap(3000 * (a + 1)); }
  }
}

const found = [], failed = [];
for (const [key, country, label, base, style] of CANDIDATES) {
  let hit = null;
  for (const season of seasonsFor(style)) {
    const title = `${season} ${base}`;
    const j = await api({ action: "parse", page: title, prop: "text" });
    if (j.error) continue;
    const rows = teamsTable(j.parse.text);
    if (rows) { hit = { title: j.parse.title, rows, season }; break; }
    hit = hit ?? { title: j.parse.title, rows: 0, season };
  }
  if (hit && hit.rows) {
    found.push({ key, country, label, article: hit.title, rows: hit.rows });
    console.log(`  ok    ${key.padEnd(14)} ${hit.title}  (${hit.rows} rows)`);
  } else {
    failed.push({ key, country, label, why: hit ? `article "${hit.title}" has no teams table` : "no current season article" });
    console.log(`  --    ${key.padEnd(14)} ${hit ? "no teams table in " + hit.title : "no article for " + base}`);
  }
}

console.log(`\n${found.length} of ${CANDIDATES.length} nations addable; ${failed.length} not`);
fs.writeFileSync("/tmp/world-probe.json", JSON.stringify({ found, failed }, null, 1));
console.log("wrote /tmp/world-probe.json");
