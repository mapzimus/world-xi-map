#!/usr/bin/env node
// Build data/clubs.geojson from the curated rosters in data/rosters.json.
//
// Rosters are hand-curated (Wikidata's league-membership statements are too
// dirty to derive a season roster from — thousands of stale P118 statements,
// and the 2025-26 season items carry no participant lists). Per club QID,
// Wikidata supplies the home venue (P115), its coordinates (P625) and
// capacity (P1083), the crest (P154, a Commons file), and colors (P6364).
//
// Usage: node scripts/build-data.mjs [--refresh] [--check]
//   --refresh  ignore cached SPARQL responses in .cache/
//   --check    verify only, do not write data/clubs.geojson
//
// Hand-corrections live in data/overrides.json keyed by club QID; they are
// merged after everything else so they survive regeneration.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cacheDir = path.join(root, ".cache");
const outPath = path.join(root, "data", "clubs.geojson");
const rostersPath = path.join(root, "data", "rosters.json");
const overridesPath = path.join(root, "data", "overrides.json");

const ENDPOINT = "https://query.wikidata.org/sparql";
const USER_AGENT = "WorldXIMap/0.1 (https://github.com/mapzimus/world-xi-map)";

// The sections answer "where", and nothing else. Gender used to be a group of
// its own — one global "Women" bucket — which filed Damallsvenskan away from
// Allsvenskan and the WSL away from the rest of England, so the sections
// answered neither "where" nor "who". Gender is a filter in the legend now, so
// it has no business also being an axis of the list.
const GROUPS = [
  { key: "top",      label: "Start here — the big five" },
  { key: "england",  label: "England" },
  { key: "eu",       label: "Europe" },
  { key: "usa",      label: "United States & Canada" },
  { key: "ncaa",     label: "NCAA college soccer" },
  { key: "americas", label: "Latin America & Caribbean" },
  { key: "asia",     label: "Asia & Pacific" },
  { key: "africa",   label: "Africa" },
];

const LEAGUES = [
  // Added when the map went looking for what it was still missing: seven
  // women's top flights, and the second and third tiers of leagues whose top
  // division was already here. The tiers sit in LOWER_TIERS below, so none of
  // them changes the opening view.
  { key: "brasa1", label: "Brasileirão Feminino Série A1", country: "Brazil", gender: "women", color: "#ffd166", bbox: [-58, -31, -34, 0], group: "americas" },
  { key: "toppserien", label: "Toppserien", country: "Norway", gender: "women", color: "#ef476f", bbox: [4, 57.5, 31.5, 71.5], group: "eu" },
  { key: "portugalfem", label: "Campeonato Nacional Feminino", country: "Portugal", gender: "women", color: "#06d6a0", bbox: [-31.5, 32.4, -6, 42.3], group: "eu" },
  { key: "wkleague", label: "WK League", country: "South Korea", gender: "women", color: "#c77dff", bbox: [124, 33, 131, 39], group: "asia" },
  { key: "nsl", label: "Northern Super League", country: "Canada", gender: "women", color: "#ff9f80", bbox: [-141, 41.7, -52.6, 70], group: "americas" },
  { key: "czechfem", label: "Czech Women's First League", country: "Czechia", gender: "women", color: "#a5d8a0", bbox: [12.1, 48.5, 18.9, 51.1], group: "eu" },
  { key: "ligaportugal2", label: "Liga Portugal 2", country: "Portugal", gender: "men", color: "#4c9a7a", bbox: [-31.5, 32.4, -6, 42.3], group: "eu", tier: "D2" },
  { key: "scotchamp", label: "Scottish Championship", country: "Scotland", gender: "men", color: "#6f86c4", bbox: [-7.8, 54.5, 0, 58.8], group: "eu", tier: "D2" },
  { key: "challengerpro", label: "Challenger Pro League", country: "Belgium", gender: "men", color: "#d47ca6", bbox: [2.4, 49.4, 6.5, 51.6], group: "eu", tier: "D2" },
  { key: "brasb", label: "Brasileirão Série B", country: "Brazil", gender: "men", color: "#d4b13a", bbox: [-58, -31, -34, 0], group: "americas", tier: "D2" },
  { key: "primeranac", label: "Primera Nacional", country: "Argentina", gender: "men", color: "#6fa8c4", bbox: [-69.5, -38.5, -56, -24], group: "americas", tier: "D2" },
  { key: "kleague2", label: "K League 2", country: "South Korea", gender: "men", color: "#7fbf9f", bbox: [124, 33, 131, 39], group: "asia", tier: "D2" },
  { key: "swisschall", label: "Swiss Challenge League", country: "Switzerland", gender: "men", color: "#c46a6a", bbox: [5.8, 45.7, 10.6, 47.9], group: "eu", tier: "D2" },
  { key: "denmark1", label: "Danish 1st Division", country: "Denmark", gender: "men", color: "#c98a5a", bbox: [7.8, 54.5, 15.3, 57.8], group: "eu", tier: "D2" },
  { key: "superettan", label: "Superettan", country: "Sweden", gender: "men", color: "#7a9ec4", bbox: [10.5, 55, 24.5, 69.5], group: "eu", tier: "D2" },
  { key: "iliga", label: "I liga", country: "Poland", gender: "men", color: "#b07fc4", bbox: [14.1, 49, 24.2, 54.9], group: "eu", tier: "D2" },
  { key: "czechfnl", label: "Czech National Football League", country: "Czechia", gender: "men", color: "#7fc4b0", bbox: [12.1, 48.5, 18.9, 51.1], group: "eu", tier: "D2" },
  { key: "greece2", label: "Super League Greece 2", country: "Greece", gender: "men", color: "#8fa5d4", bbox: [19.3, 34.7, 28.3, 41.8], group: "eu", tier: "D2" },
  { key: "j2", label: "J2 League", country: "Japan", gender: "men", color: "#d48fa5", bbox: [128, 31, 142, 44], group: "asia", tier: "D2" },
  { key: "seriec", label: "Serie C", country: "Italy", gender: "men", color: "#bf7a5a", bbox: [6.6, 35.4, 18.6, 47.1], group: "eu", tier: "D3" },
  { key: "liga3", label: "3. Liga", country: "Germany", gender: "men", color: "#bfa05a", bbox: [5.5, 47.2, 15.1, 55.1], group: "eu", tier: "D3" },
  { key: "primerafed", label: "Primera Federación", country: "Spain", gender: "men", color: "#c4855a", bbox: [-18.5, 27.5, 4.5, 44], group: "eu", tier: "D3" },
  { key: "epl",        label: "Premier League",                 country: "England",       gender: "men",   color: "#7c5cff", bbox: [-7, 49.8, 2.1, 56], group: "top" },
  { key: "laliga",     label: "La Liga",                        country: "Spain",         gender: "men",   color: "#ff5a3c", bbox: [-18.5, 27.5, 4.5, 44], group: "top" },
  { key: "bundesliga", label: "Bundesliga",                     country: "Germany",       gender: "men",   color: "#f0c23a", bbox: [5.5, 47.2, 15.1, 55.1], group: "top" },
  { key: "seriea",     label: "Serie A",                        country: "Italy",         gender: "men",   color: "#2ec4a2", bbox: [6.5, 36.5, 18.6, 47.2], group: "top" },
  { key: "ligue1",     label: "Ligue 1",                        country: "France",        gender: "men",   color: "#4aa3ff", bbox: [-5.2, 41.2, 9.7, 51.2], group: "top" },
  { key: "championship", label: "EFL Championship",             country: "England",       gender: "men",   color: "#b39ddb", bbox: [-5.3, 49.8, 2.1, 56], tier: "D2", group: "england" },
  { key: "eredivisie", label: "Eredivisie",                     country: "Netherlands",   gender: "men",   color: "#ff8c1a", bbox: [3.2, 50.7, 7.3, 53.6], group: "eu" },
  { key: "primeira",   label: "Primeira Liga",                  country: "Portugal",      gender: "men",   color: "#0e8f62", bbox: [-31.5, 32.4, -6, 42.3], group: "eu" },
  { key: "scotprem",   label: "Scottish Premiership",           country: "Scotland",      gender: "men",   color: "#3d5aa8", bbox: [-7.8, 54.5, 0, 58.8], group: "eu" },
  { key: "proleague",  label: "Belgian Pro League",             country: "Belgium",       gender: "men",   color: "#ad1457", bbox: [2.4, 49.4, 6.5, 51.6], group: "eu" },
  { key: "superlig",   label: "Süper Lig",                      country: "Türkiye",       gender: "men",   color: "#d32f2f", bbox: [25, 35.8, 45, 42.3], group: "eu" },
  // ---- United States, top to bottom. `tier` is the level in the US pyramid;
  // it orders the legend section and is shown under each league's name.
  { key: "mls",        label: "Major League Soccer",            country: "USA & Canada",  gender: "men",   color: "#ff7043", bbox: [-124, 25, -66, 50.5], group: "usa", tier: "D1 · men" },
  { key: "uslc",       label: "USL Championship",               country: "United States", gender: "men",   color: "#ffa726", bbox: [-125, 24, -66, 50], group: "usa", tier: "D2 · men" },
  { key: "mlsnp",      label: "MLS Next Pro",                   country: "United States", gender: "men",   color: "#ff8a65", bbox: [-125, 24, -66, 50], group: "usa", tier: "D3 · men" },
  { key: "usl1",       label: "USL League One",                 country: "United States", gender: "men",   color: "#ffb74d", bbox: [-125, 24, -66, 50], group: "usa", tier: "D3 · men" },
  { key: "usl2",       label: "USL League Two",                 country: "United States", gender: "men",   color: "#a1887f", bbox: [-125, 24, -66, 50], group: "usa", tier: "D4 · pre-professional" },
  { key: "npsl",       label: "National Premier Soccer League", country: "United States", gender: "men",   color: "#90a4ae", bbox: [-125, 24, -66, 50], group: "usa", tier: "D4 · amateur" },
  { key: "nwsl",       label: "National Women's Soccer League", country: "United States", gender: "women", color: "#9be15d", bbox: [-125, 24, -66, 49.5], group: "usa", tier: "D1 · women" },
  { key: "uslsuper",   label: "USL Super League",               country: "United States", gender: "women", color: "#f06292", bbox: [-125, 24, -66, 50], group: "usa", tier: "D1 · women" },
  { key: "wleague",    label: "USL W League",                   country: "United States", gender: "women", color: "#ce93d8", bbox: [-125, 24, -66, 50], group: "usa", tier: "pre-professional · women" },
  { key: "upsl",       label: "United Premier Soccer League",    country: "United States", gender: "men",   color: "#bcaaa4", bbox: [-180, 15, -64, 72], group: "usa", tier: "amateur · men & women" },
  { key: "apsl",       label: "American Premier Soccer League",  country: "United States", gender: "men",   color: "#8d6e63", bbox: [-180, 15, -64, 72], group: "usa", tier: "amateur · men" },
  { key: "wpsl",       label: "Women's Premier Soccer League",   country: "United States", gender: "women", color: "#f48fb1", bbox: [-180, 15, -64, 72], group: "usa", tier: "pre-professional · women" },
  { key: "uws",        label: "United Women's Soccer",           country: "United States", gender: "women", color: "#ef9a9a", bbox: [-180, 15, -64, 72], group: "usa", tier: "pre-professional · women" },
  { key: "uws2",       label: "UWS League Two",                  country: "United States", gender: "women", color: "#c5e1a5", bbox: [-180, 15, -64, 72], group: "usa", tier: "amateur · women" },
  { key: "mwpl",       label: "Midwest Premier League",          country: "United States", gender: "men",   color: "#4dd0e1", bbox: [-180, 15, -64, 72], group: "usa", tier: "amateur · men" },
  // The GCPL runs men's, women's and League Two divisions, and several of its
  // twelve clubs enter more than one. A league carries a single gender here, so
  // this follows the UPSL's precedent and says so in the tier.
  { key: "gcpl",       label: "Gulf Coast Premier League",       country: "United States", gender: "men",   color: "#ffd54f", bbox: [-180, 15, -64, 72], group: "usa", tier: "amateur · men & women" },
  { key: "ncaad1m",    label: "NCAA Division I — men",           country: "United States", gender: "men",   color: "#4fc3f7", bbox: [-180, 15, -64, 72], group: "ncaa", tier: "college · men" },
  { key: "ncaad1w",    label: "NCAA Division I — women",         country: "United States", gender: "women", color: "#81d4fa", bbox: [-180, 15, -64, 72], group: "ncaa", tier: "college · women" },
  { key: "ncaad2m",    label: "NCAA Division II — men",          country: "United States", gender: "men",   color: "#4db6ac", bbox: [-180, 15, -64, 72], group: "ncaa", tier: "college · men" },
  { key: "ncaad2w",    label: "NCAA Division II — women",        country: "United States", gender: "women", color: "#80cbc4", bbox: [-180, 15, -64, 72], group: "ncaa", tier: "college · women" },
  { key: "ncaad3m",    label: "NCAA Division III — men",         country: "United States", gender: "men",   color: "#9575cd", bbox: [-180, 15, -64, 72], group: "ncaa", tier: "college · men" },
  { key: "ncaad3w",    label: "NCAA Division III — women",       country: "United States", gender: "women", color: "#b39ddb", bbox: [-180, 15, -64, 72], group: "ncaa", tier: "college · women" },
  { key: "ligamx",     label: "Liga MX",                        country: "Mexico",        gender: "men",   color: "#43a047", bbox: [-118, 17.9, -86, 33.5], group: "americas" },
  { key: "brasileirao", label: "Brasileirão Série A",           country: "Brazil",        gender: "men",   color: "#fdd835", bbox: [-58, -31, -34, 0], group: "americas" },
  { key: "argprimera", label: "Primera División",               country: "Argentina",     gender: "men",   color: "#8ecae6", bbox: [-69.5, -38.5, -56, -24], group: "americas" },
  { key: "saudipro",   label: "Saudi Pro League",               country: "Saudi Arabia",  gender: "men",   color: "#0d9488", bbox: [34, 16, 52, 32.5], group: "asia" },
  { key: "j1",         label: "J1 League",                      country: "Japan",         gender: "men",   color: "#ba68c8", bbox: [128, 31, 142, 44], group: "asia" },
  { key: "kleague1",   label: "K League 1",                     country: "South Korea",   gender: "men",   color: "#00acc1", bbox: [124, 33, 131, 39], group: "asia" },
  { key: "wsl",        label: "Women's Super League",           country: "England",       gender: "women", color: "#ff7ab8", bbox: [-7, 49.8, 2.1, 56], group: "england" },
  { key: "ligaf",      label: "Liga F",                         country: "Spain",         gender: "women", color: "#ffb300", bbox: [-18.5, 27.5, 4.5, 44], group: "eu" },
  { key: "frauenbl",   label: "Frauen-Bundesliga",              country: "Germany",       gender: "women", color: "#ce93d8", bbox: [5.5, 47.2, 15.1, 55.1], group: "eu" },
  { key: "serieafem",  label: "Serie A Femminile",              country: "Italy",         gender: "women", color: "#66d9e8", bbox: [6.5, 36.5, 18.6, 47.2], group: "eu" },
  { key: "premiereligue", label: "Première Ligue",              country: "France",        gender: "women", color: "#ffa8a8", bbox: [-5.2, 41.2, 9.7, 51.2], group: "eu" },
  { key: "eliteserien", label: "Eliteserien",                   country: "Norway",        gender: "men",   color: "#e57373", bbox: [4, 57.5, 31.5, 71.5], group: "eu" },
  { key: "allsvenskan", label: "Allsvenskan",                    country: "Sweden",        gender: "men",   color: "#4db6ac", bbox: [10.5, 55, 24.5, 69.5], group: "eu" },
  { key: "superliga",  label: "Danish Superliga",                country: "Denmark",       gender: "men",   color: "#c62828", bbox: [7.8, 54.5, 15.3, 57.8], group: "eu" },
  { key: "swiss",      label: "Swiss Super League",              country: "Switzerland",   gender: "men",   color: "#ef6c00", bbox: [5.8, 45.7, 10.6, 47.9], group: "eu" },
  { key: "austria",    label: "Austrian Bundesliga",             country: "Austria",       gender: "men",   color: "#8d6e63", bbox: [9.4, 46.3, 17.2, 49.1], group: "eu" },
  { key: "greece",     label: "Super League Greece",             country: "Greece",        gender: "men",   color: "#5c6bc0", bbox: [19.3, 34.7, 28.3, 41.8], group: "eu" },
  { key: "csl",        label: "Chinese Super League",            country: "China",         gender: "men",   color: "#ffa726", bbox: [73, 18, 135, 53.6], group: "asia" },
  { key: "egypt",      label: "Egyptian Premier League",         country: "Egypt",         gender: "men",   color: "#26a69a", bbox: [24.7, 21.7, 37, 31.7], group: "africa" },
  { key: "psl",        label: "South African Premiership",       country: "South Africa",  gender: "men",   color: "#7cb342", bbox: [16, -35, 33, -22], group: "africa" },
  { key: "isl",        label: "Indian Super League",             country: "India",         gender: "men",   color: "#ec407a", bbox: [68, 6.5, 97.5, 35.6], group: "asia" },
  { key: "aleaguem",   label: "A-League Men",                    country: "Australia & NZ", gender: "men",  color: "#42a5f5", bbox: [112, -47.5, 179, -10], group: "asia" },
  { key: "ligamxfem",  label: "Liga MX Femenil",                 country: "Mexico",        gender: "women", color: "#aed581", bbox: [-118, 17.9, -86, 33.5], group: "americas" },
  { key: "aleaguew",   label: "A-League Women",                  country: "Australia & NZ", gender: "women", color: "#80deea", bbox: [112, -47.5, 179, -10], group: "asia" },
  { key: "eredivisiev", label: "Eredivisie Vrouwen",             country: "Netherlands",   gender: "women", color: "#ffcc80", bbox: [3.2, 50.7, 7.3, 53.6], group: "eu" },
  { key: "damallsvenskan", label: "Damallsvenskan",              country: "Sweden",        gender: "women", color: "#f48fb1", bbox: [10.5, 55, 24.5, 69.5], group: "eu" },

  // --- England, below the Championship -------------------------------------
  { key: "efl1",       label: "EFL League One",                  country: "England",       gender: "men",   color: "#6d8fff", bbox: [-7, 49.8, 2.1, 56], tier: "D3", group: "england" },
  { key: "efl2",       label: "EFL League Two",                  country: "England",       gender: "men",   color: "#9aa9ff", bbox: [-7, 49.8, 2.1, 56], tier: "D4", group: "england" },
  { key: "natlge",     label: "National League",                 country: "England",       gender: "men",   color: "#c3b5fd", bbox: [-7, 49.8, 2.1, 56], tier: "D5", group: "england" },

  // --- second tiers of the big five (and the Netherlands) ------------------
  { key: "bundesliga2", label: "2. Bundesliga",                  country: "Germany",       gender: "men",   color: "#d4a72c", bbox: [5.5, 47.2, 15.1, 55.1], tier: "D2", group: "eu" },
  { key: "serieb",     label: "Serie B",                         country: "Italy",         gender: "men",   color: "#d96a5a", bbox: [6.6, 35.4, 18.6, 47.1], tier: "D2", group: "eu" },
  { key: "laliga2",    label: "Segunda División",                country: "Spain",         gender: "men",   color: "#e08a6a", bbox: [-18.5, 27.5, 4.5, 44], tier: "D2", group: "eu" },
  { key: "ligue2",     label: "Ligue 2",                         country: "France",        gender: "men",   color: "#7f9cd6", bbox: [-5.2, 41.3, 9.6, 51.1], tier: "D2", group: "eu" },
  { key: "eerste",     label: "Eerste Divisie",                  country: "Netherlands",   gender: "men",   color: "#d98a3a", bbox: [3.2, 50.7, 7.3, 53.6], tier: "D2", group: "eu" },

  // --- the rest of Europe ---------------------------------------------------
  { key: "poland",     label: "Ekstraklasa",                     country: "Poland",        gender: "men",   color: "#d64545", bbox: [14.1, 49, 24.2, 54.9], group: "eu" },
  { key: "czech",      label: "Czech First League",              country: "Czechia",       gender: "men",   color: "#4f9bd6", bbox: [12.1, 48.5, 18.9, 51.1], group: "eu" },
  { key: "croatia",    label: "Croatian Football League",        country: "Croatia",       gender: "men",   color: "#e05b5b", bbox: [13.4, 42.3, 19.5, 46.6], group: "eu" },
  { key: "serbia",     label: "Serbian SuperLiga",               country: "Serbia",        gender: "men",   color: "#b0453f", bbox: [18.8, 42.2, 23.0, 46.2], group: "eu" },
  { key: "romania",    label: "Liga I",                          country: "Romania",       gender: "men",   color: "#f2c14e", bbox: [20.2, 43.6, 29.7, 48.3], group: "eu" },
  { key: "ukraine",    label: "Ukrainian Premier League",        country: "Ukraine",       gender: "men",   color: "#5bc0eb", bbox: [22.1, 44.3, 40.2, 52.4], group: "eu" },
  { key: "russia",     label: "Russian Premier League",          country: "Russia",        gender: "men",   color: "#8fa1b3", bbox: [19.6, 41.2, 180, 82], group: "eu" },
  { key: "hungary",    label: "Nemzeti Bajnokság I",             country: "Hungary",       gender: "men",   color: "#4caf50", bbox: [16.1, 45.7, 22.9, 48.6], group: "eu" },
  { key: "bulgaria",   label: "First Professional League",       country: "Bulgaria",      gender: "men",   color: "#2e9e6b", bbox: [22.3, 41.2, 28.6, 44.2], group: "eu" },
  { key: "slovakia",   label: "Slovak First Football League",    country: "Slovakia",      gender: "men",   color: "#7e57c2", bbox: [16.8, 47.7, 22.6, 49.6], group: "eu" },
  { key: "slovenia",   label: "Slovenian PrvaLiga",              country: "Slovenia",      gender: "men",   color: "#26c6da", bbox: [13.3, 45.4, 16.6, 46.9], group: "eu" },
  { key: "finland",    label: "Veikkausliiga",                   country: "Finland",       gender: "men",   color: "#64b5f6", bbox: [19.1, 59.7, 31.6, 70.1], group: "eu" },
  { key: "ireland",    label: "League of Ireland Premier Div.",  country: "Ireland",       gender: "men",   color: "#43a047", bbox: [-10.7, 51.4, -5.3, 55.4], group: "eu" },

  // --- Africa ---------------------------------------------------------------
  { key: "morocco",    label: "Botola Pro",                      country: "Morocco",       gender: "men",   color: "#c1440e", bbox: [-17.1, 21, -1, 36], group: "africa" },
  { key: "nigeria",    label: "Nigeria Premier Football League", country: "Nigeria",       gender: "men",   color: "#2e7d32", bbox: [2.6, 4.2, 14.7, 13.9], group: "africa" },
  { key: "algeria",    label: "Ligue Professionnelle 1",         country: "Algeria",       gender: "men",   color: "#00897b", bbox: [-8.7, 18.9, 12, 37.1], group: "africa" },
  { key: "tunisia",    label: "Ligue Professionnelle 1",         country: "Tunisia",       gender: "men",   color: "#d84315", bbox: [7.5, 30.2, 11.6, 37.6], group: "africa" },
  { key: "ghana",      label: "Ghana Premier League",            country: "Ghana",         gender: "men",   color: "#fbc02d", bbox: [-3.3, 4.7, 1.2, 11.2], group: "africa" },

  // --- Asia -----------------------------------------------------------------
  { key: "iran",       label: "Persian Gulf Pro League",         country: "Iran",          gender: "men",   color: "#00838f", bbox: [44, 25, 63.4, 39.8], group: "asia" },
  { key: "thailand",   label: "Thai League 1",                   country: "Thailand",      gender: "men",   color: "#d81b60", bbox: [97.3, 5.6, 105.7, 20.5], group: "asia" },
  { key: "indonesia",  label: "Super League",                    country: "Indonesia",     gender: "men",   color: "#e53935", bbox: [95, -11, 141, 6], group: "asia" },
  { key: "uzbekistan", label: "Uzbekistan Super League",         country: "Uzbekistan",    gender: "men",   color: "#039be5", bbox: [55.9, 37.2, 73.2, 45.6], group: "asia" },
  { key: "uae",        label: "UAE Pro League",                  country: "UAE",           gender: "men",   color: "#6a1b9a", bbox: [51.5, 22.6, 56.4, 26.1], group: "asia" },
  { key: "qatar",      label: "Qatar Stars League",              country: "Qatar",         gender: "men",   color: "#ad1457", bbox: [50.7, 24.4, 51.7, 26.2], group: "asia" },
  { key: "vietnam",    label: "V.League 1",                      country: "Vietnam",       gender: "men",   color: "#c62828", bbox: [102.1, 8.2, 109.5, 23.4], group: "asia" },
  { key: "malaysia",   label: "Malaysia Super League",           country: "Malaysia",      gender: "men",   color: "#1565c0", bbox: [99.6, 0.8, 119.3, 7.4], group: "asia" },
  { key: "iraq",       label: "Iraq Stars League",               country: "Iraq",          gender: "men",   color: "#558b2f", bbox: [38.8, 29, 48.6, 37.4], group: "asia" },

  // --- the Americas ---------------------------------------------------------
  { key: "canada",     label: "Canadian Premier League",         country: "Canada",        gender: "men",   color: "#e53935", bbox: [-141, 41.7, -52.6, 70], group: "americas" },
  { key: "costarica",  label: "Liga FPD",                        country: "Costa Rica",    gender: "men",   color: "#1e88e5", bbox: [-86, 8, -82.5, 11.2], group: "americas" },
  { key: "colombia",   label: "Categoría Primera A",             country: "Colombia",      gender: "men",   color: "#fdd835", bbox: [-79.1, -4.3, -66.8, 12.6], group: "americas" },
  { key: "chile",      label: "Primera División",                country: "Chile",         gender: "men",   color: "#d32f2f", bbox: [-75.7, -56, -66.4, -17.5], group: "americas" },
  { key: "uruguay",    label: "Primera División",                country: "Uruguay",       gender: "men",   color: "#29b6f6", bbox: [-58.5, -35.0, -53.1, -30.1], group: "americas" },
  { key: "peru",       label: "Liga 1",                          country: "Peru",          gender: "men",   color: "#ef5350", bbox: [-81.4, -18.4, -68.6, 0.1], group: "americas" },
  { key: "ecuador",    label: "LigaPro Serie A",                 country: "Ecuador",       gender: "men",   color: "#ffb300", bbox: [-92.1, -5.0, -75.2, 1.7], group: "americas" },
  { key: "bolivia",    label: "División Profesional",            country: "Bolivia",       gender: "men",   color: "#66bb6a", bbox: [-69.7, -22.9, -57.5, -9.7], group: "americas" },
  { key: "venezuela",  label: "Liga FUTVE",                      country: "Venezuela",     gender: "men",   color: "#8e24aa", bbox: [-73.4, 0.6, -59.8, 12.2], group: "americas" },
  // ---- the rest of the world's top flights: every nation whose current
  // season has a Wikipedia article the roster reader can walk. The nations
  // missing from this list are missing because no such article exists — the
  // probe that decided that is scripts/probe-world-leagues.mjs.
  { key: "albania", label: "Kategoria Superiore", country: "Albania", gender: "men", color: "#cc3e3e", bbox: [18.8, 39.3, 21.5, 43], group: "eu" },
  { key: "andorra", label: "Primera Divisió", country: "Andorra", gender: "men", color: "#49da73", bbox: [1.2, 42.2, 2, 42.9], group: "eu" },
  { key: "armenia", label: "Armenian Premier League", country: "Armenia", gender: "men", color: "#aa56e6", bbox: [43, 38.5, 47, 41.6], group: "eu" },
  { key: "azerbaijan", label: "Azerbaijan Premier League", country: "Azerbaijan", gender: "men", color: "#dccf7a", bbox: [44.4, 38, 51.2, 42.2], group: "eu" },
  { key: "belarus", label: "Belarusian Premier League", country: "Belarus", gender: "men", color: "#34bad5", bbox: [22.8, 51, 33.1, 56.5], group: "eu" },
  { key: "bosnia", label: "Premier League BiH", country: "Bosnia & Herzegovina", gender: "men", color: "#e24098", bbox: [15.4, 42.3, 19.9, 45.6], group: "eu" },
  { key: "cyprus", label: "Cypriot First Division", country: "Cyprus", gender: "men", color: "#82d666", bbox: [32, 34.2, 34.9, 36], group: "eu" },
  { key: "estonia", label: "Meistriliiga", country: "Estonia", gender: "men", color: "#7873e2", bbox: [21.4, 57.2, 28.5, 60], group: "eu" },
  { key: "faroe", label: "Betri deildin", country: "Faroe Islands", gender: "men", color: "#df662a", bbox: [-8, 61.1, -5.9, 62.7], group: "eu" },
  { key: "georgia", label: "Erovnuli Liga", country: "Georgia", gender: "men", color: "#52d1a1", bbox: [39.7, 40.8, 47, 43.9], group: "eu" },
  { key: "iceland", label: "Besta deild karla", country: "Iceland", gender: "men", color: "#d35ede", bbox: [-24.8, 63, -13.2, 66.9], group: "eu" },
  { key: "israel", label: "Israeli Premier League", country: "Israel", gender: "men", color: "#cfe96d", bbox: [34, 29.2, 36.1, 33.6], group: "eu" },
  { key: "kazakhstan", label: "Kazakhstan Premier League", country: "Kazakhstan", gender: "men", color: "#3e85cc", bbox: [46.2, 40.3, 87.6, 55.7], group: "eu" },
  { key: "kosovo", label: "Superleague of Kosovo", country: "Kosovo", gender: "men", color: "#da4967", bbox: [19.8, 41.6, 22, 43.5], group: "eu" },
  { key: "latvia", label: "Virslīga", country: "Latvia", gender: "men", color: "#56e662", bbox: [20.7, 55.4, 28.5, 58.3], group: "eu" },
  { key: "lithuania", label: "A Lyga", country: "Lithuania", gender: "men", color: "#9f7adc", bbox: [20.7, 53.6, 27.1, 56.7], group: "eu" },
  { key: "luxembourg", label: "National Division", country: "Luxembourg", gender: "men", color: "#d5a034", bbox: [5.5, 49.2, 6.8, 50.4], group: "eu" },
  { key: "malta", label: "Maltese Premier League", country: "Malta", gender: "men", color: "#40e2dc", bbox: [13.9, 35.5, 14.8, 36.3], group: "eu" },
  { key: "montenegro", label: "Montenegrin First League", country: "Montenegro", gender: "men", color: "#d666ba", bbox: [18.2, 41.6, 20.6, 43.8], group: "eu" },
  { key: "nireland", label: "NIFL Premiership", country: "Northern Ireland", gender: "men", color: "#a6e273", bbox: [-8.4, 53.8, -5.2, 55.6], group: "eu" },
  { key: "sanmarino", label: "Campionato Sammarinese", country: "San Marino", gender: "men", color: "#2a48df", bbox: [12.1, 43.6, 12.8, 44.2], group: "eu" },
  { key: "wales", label: "Cymru Premier", country: "Wales", gender: "men", color: "#d16252", bbox: [-5.6, 51.1, -2.4, 53.7], group: "eu" },
  { key: "paraguay", label: "Primera División", country: "Paraguay", gender: "men", color: "#5ede93", bbox: [-62.9, -27.9, -54, -19], group: "americas" },
  { key: "jamaica", label: "Jamaica Premier League", country: "Jamaica", gender: "men", color: "#c56de9", bbox: [-78.7, 17.4, -75.9, 18.8], group: "americas" },
  { key: "puertorico", label: "Liga Puerto Rico Pro", country: "Puerto Rico", gender: "men", color: "#4dd0b1", bbox: [-67.5, 17.6, -65.1, 18.6], group: "americas" },
  { key: "usvi", label: "USVISF Premier League", country: "U.S. Virgin Islands", gender: "men", color: "#ffab91", bbox: [-65.2, 17.6, -64.5, 18.5], group: "americas" },
  { key: "kenya", label: "Kenyan Premier League", country: "Kenya", gender: "men", color: "#cccc3e", bbox: [33.6, -5, 42.1, 4.9], group: "africa" },
  { key: "tanzania", label: "NBC Premier League", country: "Tanzania", gender: "men", color: "#49b0da", bbox: [29.1, -12, 40.7, -0.7], group: "africa" },
  { key: "uganda", label: "Uganda Premier League", country: "Uganda", gender: "men", color: "#e65692", bbox: [29.3, -1.7, 35.2, 4.5], group: "africa" },
  { key: "zambia", label: "Zambia Super League", country: "Zambia", gender: "men", color: "#86dc7a", bbox: [21.7, -18.3, 33.9, -8], group: "africa" },
  { key: "angola", label: "Girabola", country: "Angola", gender: "men", color: "#4f34d5", bbox: [11.4, -18.3, 24.3, -4.1], group: "africa" },
  { key: "botswana", label: "Botswana Premier League", country: "Botswana", gender: "men", color: "#e28b40", bbox: [19.7, -27.2, 29.6, -17.5], group: "africa" },
  { key: "bangladesh", label: "Bangladesh Football League", country: "Bangladesh", gender: "men", color: "#66d6ba", bbox: [87.8, 20.3, 92.9, 26.9], group: "asia" },
  { key: "cambodia", label: "Cambodian Premier League", country: "Cambodia", gender: "men", color: "#e273de", bbox: [102.1, 10.2, 107.9, 14.9], group: "asia" },
  { key: "philippines", label: "Philippines Football League", country: "Philippines", gender: "men", color: "#a3df2a", bbox: [116.7, 4.3, 126.8, 21.4], group: "asia" },
  { key: "singapore", label: "Singapore Premier League", country: "Singapore", gender: "men", color: "#5281d1", bbox: [103.4, 1, 104.3, 1.7], group: "asia" },
  { key: "hongkong", label: "Hong Kong Premier League", country: "Hong Kong", gender: "men", color: "#de5e69", bbox: [113.6, 21.9, 114.7, 22.8], group: "asia" },
  { key: "mongolia", label: "Mongolian Premier League", country: "Mongolia", gender: "men", color: "#6de987", bbox: [87.5, 41.3, 120.1, 52.4], group: "asia" },
  { key: "jordan", label: "Jordanian Pro League", country: "Jordan", gender: "men", color: "#853ecc", bbox: [34.7, 28.9, 39.6, 33.6], group: "asia" },
  { key: "lebanon", label: "Lebanese Premier League", country: "Lebanon", gender: "men", color: "#dabc49", bbox: [34.8, 32.8, 36.9, 34.9], group: "asia" },
  { key: "kuwait", label: "Kuwait Premier League", country: "Kuwait", gender: "men", color: "#56dae6", bbox: [46.3, 28.3, 48.7, 30.3], group: "asia" },
  { key: "bahrain", label: "Bahraini Premier League", country: "Bahrain", gender: "men", color: "#dc7ab7", bbox: [50.1, 25.5, 51, 26.6], group: "asia" },
  { key: "yemen", label: "Yemeni League", country: "Yemen", gender: "men", color: "#6ad534", bbox: [42.3, 11.8, 54.8, 19.2], group: "asia" },
  { key: "kyrgyzstan", label: "Kyrgyz Premier League", country: "Kyrgyzstan", gender: "men", color: "#4047e2", bbox: [69, 38.9, 80.5, 43.5], group: "asia" },
  { key: "tajikistan", label: "Tajikistan Higher League", country: "Tajikistan", gender: "men", color: "#d68266", bbox: [67.1, 36.4, 75.4, 41.3], group: "asia" },
  { key: "turkmenistan", label: "Ýokary Liga", country: "Turkmenistan", gender: "men", color: "#73e2af", bbox: [52.2, 34.9, 66.9, 43], group: "asia" },
  { key: "bhutan", label: "Bhutan Premier League", country: "Bhutan", gender: "men", color: "#c12adf", bbox: [88.5, 26.5, 92.4, 28.6], group: "asia" },
  { key: "maldives", label: "Dhivehi Premier League", country: "Maldives", gender: "men", color: "#c1d152", bbox: [72.4, -1, 74, 7.4], group: "asia" },
  { key: "newzealand", label: "New Zealand National League", country: "New Zealand", gender: "men", color: "#5ea9de", bbox: [166.2, -47.6, 178.8, -34.1], group: "asia" },
  { key: "fiji", label: "Fiji Premier League", country: "Fiji", gender: "men", color: "#e96d91", bbox: [176.3, -19.5, 180, -15.8], group: "asia" },
  { key: "gibraltar", label: "Gibraltar Football League", country: "Gibraltar", gender: "men", color: "#3ecc3e", bbox: [-5.6, 35.8, -5.1, 36.4], group: "eu" },
  { key: "moldova", label: "Moldovan Liga", country: "Moldova", gender: "men", color: "#7349da", bbox: [26.4, 45.2, 30.4, 48.7], group: "eu" },
  { key: "macedonia", label: "Macedonian First League", country: "North Macedonia", gender: "men", color: "#e6aa56", bbox: [20.2, 40.6, 23.3, 42.6], group: "eu" },
  { key: "guatemala", label: "Liga Nacional", country: "Guatemala", gender: "men", color: "#7adccf", bbox: [-92.5, 13.4, -87.9, 18.1], group: "americas" },
  { key: "nicaragua", label: "Liga Primera", country: "Nicaragua", gender: "men", color: "#d534ba", bbox: [-87.9, 10.5, -82.4, 15.3], group: "americas" },
  { key: "myanmar", label: "Myanmar National League", country: "Myanmar", gender: "men", color: "#e27873", bbox: [92, 9.3, 101.4, 28.8], group: "asia" },
  { key: "laos", label: "Lao League 1", country: "Laos", gender: "men", color: "#2adf66", bbox: [99.8, 13.7, 107.9, 22.7], group: "asia" },
];

// A league in no group would never be listed, and an empty group is a heading
// with nothing under it — both are silent in a way this legend cannot afford.
for (const lg of LEAGUES) {
  if (!GROUPS.some((g) => g.key === lg.group)) throw new Error(`${lg.key}: unknown group "${lg.group}"`);
}
for (const g of GROUPS) {
  if (!LEAGUES.some((l) => l.group === g.key)) throw new Error(`group "${g.key}" holds no leagues`);
}
if (new Set(LEAGUES.map((l) => l.key)).size !== LEAGUES.length) throw new Error("duplicate league key");

// The default view is every nation's top flight; anything below it — second
// tiers, the US lower pyramid, college and amateur leagues — waits behind a
// toggle. This names the exceptions rather than the rule so a newly added
// nation's top flight is on by default without anyone remembering a flag.
// NWSL and the USL Super League are both sanctioned Division I, so both count.
const LOWER_TIERS = new Set([
  "championship", "efl1", "efl2", "natlge",
  "bundesliga2", "serieb", "laliga2", "ligue2", "eerste",
  "uslc", "mlsnp", "usl1", "usl2", "npsl", "wleague",
  "upsl", "apsl", "wpsl", "uws", "uws2", "mwpl", "gcpl",
  "ncaad1m", "ncaad1w", "ncaad2m", "ncaad2w", "ncaad3m", "ncaad3w",
  "ligaportugal2", "scotchamp", "challengerpro", "brasb", "primeranac", "kleague2", "swisschall", "denmark1", "superettan", "iliga", "czechfnl", "greece2", "j2", "seriec", "liga3", "primerafed",
]);
for (const k of LOWER_TIERS) {
  if (!LEAGUES.some((l) => l.key === k)) throw new Error(`LOWER_TIERS names unknown league "${k}"`);
}
for (const lg of LEAGUES) lg.topFlight = !LOWER_TIERS.has(lg.key);

const args = new Set(process.argv.slice(2));
const refresh = args.has("--refresh");
const checkOnly = args.has("--check");

async function sparql(name, query) {
  const cacheFile = path.join(cacheDir, `${name}.json`);
  if (!refresh && fs.existsSync(cacheFile)) {
    return JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  }
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/sparql-results+json",
      "User-Agent": USER_AGENT,
    },
    body: new URLSearchParams({ query }),
  });
  if (!res.ok) throw new Error(`WDQS ${res.status} for ${name}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify(json));
  await new Promise((r) => setTimeout(r, 1500));
  return json;
}

function detailsQuery(qids) {
  return `SELECT ?club ?venue ?venueLabel ?coord ?capacity ?logo ?colorLabel ?article ?clubCoord ?hqCoord WHERE {
  VALUES ?club { ${qids.map((q) => `wd:${q}`).join(" ")} }
  OPTIONAL { ?article schema:about ?club ; schema:isPartOf <https://en.wikipedia.org/> . }
  OPTIONAL {
    ?club p:P115 ?venueSt .
    ?venueSt ps:P115 ?venue .
    FILTER NOT EXISTS { ?venueSt wikibase:rank wikibase:DeprecatedRank . }
    FILTER NOT EXISTS { ?venueSt pq:P582 ?venueEnd . }
    OPTIONAL { ?venue wdt:P625 ?coord . }
    OPTIONAL { ?venue wdt:P1083 ?capacity . }
  }
  OPTIONAL { ?club wdt:P154 ?logo . }
  OPTIONAL { ?club wdt:P6364 ?color . }
  OPTIONAL { ?club wdt:P625 ?clubCoord . }
  OPTIONAL { ?club wdt:P159 ?hq . ?hq wdt:P625 ?hqCoord . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`;
}

const qidOf = (uri) => uri.replace(/^http:\/\/www\.wikidata\.org\/entity\//, "");

function parsePoint(wkt) {
  const m = /^Point\(([-\d.eE]+) ([-\d.eE]+)\)$/.exec(wkt || "");
  if (!m) return null;
  return [Math.round(Number(m[1]) * 1e5) / 1e5, Math.round(Number(m[2]) * 1e5) / 1e5];
}

// rows -> per-club record; a club repeats across venues/colors
function collect(rows) {
  const clubs = new Map();
  for (const b of rows) {
    const qid = qidOf(b.club.value);
    let c = clubs.get(qid);
    if (!c) {
      c = { qid, venues: [], colors: new Set(), logo: null, coord: null, hqCoord: null };
      clubs.set(qid, c);
    }
    if (b.logo && !c.logo) c.logo = b.logo.value;
    if (b.clubCoord && !c.coord) c.coord = parsePoint(b.clubCoord.value);
    if (b.hqCoord && !c.hqCoord) c.hqCoord = parsePoint(b.hqCoord.value);
    if (b.article && !c.article) c.article = decodeURIComponent(b.article.value.replace("https://en.wikipedia.org/wiki/", "")).replaceAll("_", " ");
    if (b.colorLabel) c.colors.add(b.colorLabel.value);
    if (b.venue) {
      const vq = qidOf(b.venue.value);
      let v = c.venues.find((x) => x.qid === vq);
      if (!v) {
        v = { qid: vq, name: b.venueLabel?.value ?? vq, coord: null, capacity: null };
        c.venues.push(v);
      }
      if (!v.coord && b.coord) v.coord = parsePoint(b.coord.value);
      if (!v.capacity && b.capacity) v.capacity = Math.round(Number(b.capacity.value));
    }
  }
  for (const c of clubs.values()) {
    // prefer a venue that has a coordinate; break ties by capacity
    c.venues.sort((a, b) => (b.coord ? 1 : 0) - (a.coord ? 1 : 0) || (b.capacity ?? 0) - (a.capacity ?? 0));
    c.venue = c.venues[0] ?? null;
    c.colors = [...c.colors];
  }
  return clubs;
}

// Crest lookup: the current crest is usually a non-free file on English
// Wikipedia (not Commons), referenced by the club article's infobox `image`
// parameter. Resolve it to a hotlinkable 128px thumbnail on upload.wikimedia.org.
const crestCachePath = path.join(cacheDir, "crests.json");
const crestMisses = new Set();   // this run only — see crestForArticle
const crestCache = !refresh && fs.existsSync(crestCachePath) ? JSON.parse(fs.readFileSync(crestCachePath, "utf8")) : {};

async function wikiApi(params) {
  const url = `https://en.wikipedia.org/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`enwiki ${res.status}`);
  const json = await res.json();
  await new Promise((r) => setTimeout(r, 600));
  return json;
}

// A club's crest in an infobox is not always a bare filename. Some articles
// wrap it — Hanoi FC's is `image = {{Switcher|[[File:HN FC Logo.svg|200px]]|…`
// — so look inside a [[File:…]] link first and fall back to the bare value.
//
// The bare value used to be anchored to end of line, which quietly cost 21 of
// the 53 crests this project was missing outside its US blocks. Plenty of
// infoboxes put several parameters on one line, so `| image = Foo logo.svg |
// image_size = 150px` never matched and the club shipped without a crest. A
// parameter value ends at the next pipe, not at the newline.
//
// That anchor was doing real work, though: without it the pattern would happily
// return "150px", or whatever `ground =` held. An extension test replaces it —
// a filename ends in an image extension and a stray token does not.
const IMAGE_FILE = /\.(?:svg|png|jpe?g|gif|webp)$/i;
const CREST_NAME = /logo|crest|badge|escudo|emblem|shield/i;

function infoboxImage(wt) {
  // Only the infobox: a File: link further down the article is as likely to be
  // a kit diagram or a photograph of the ground as it is the crest.
  const box = wt.slice(0, wt.indexOf("\n}}") + 1 || 4000);
  for (const m of box.matchAll(/\|\s*(?:image|logo|crest|badge)\s*=\s*([^|\n}]*)/gi)) {
    const value = m[1].trim();
    const linked = /\[\[\s*(?:File|Image):([^|\]]+)/i.exec(value)?.[1]?.trim();
    if (linked && IMAGE_FILE.test(linked)) return linked;
    const bare = value.replace(/^(?:File|Image):/i, "").trim();
    if (IMAGE_FILE.test(bare)) return bare;
  }
  // A `{{Switcher}}` or similar wrapper can push the file out of the value the
  // scan above sees; take a crest-shaped File: link from the infobox instead.
  for (const m of box.matchAll(/\[\[\s*(?:File|Image):([^|\]]+)/gi)) {
    const file = m[1].trim();
    if (IMAGE_FILE.test(file) && CREST_NAME.test(file)) return file;
  }
  return null;
}

async function crestForArticle(article) {
  if (article in crestCache) return crestCache[article];
  // A miss is deliberately kept out of the on-disk cache. Hibernian's crest
  // was frozen out of the map for a release because a null cached before the
  // article carried one never expired, and nothing said so.
  if (crestMisses.has(article)) return null;
  let result = null;
  try {
    const d = await wikiApi({ action: "parse", page: article, prop: "wikitext", section: "0" });
    const wt = d.parse?.wikitext ?? "";
    const file = infoboxImage(wt);
    if (file) {
      const info = await wikiApi({ action: "query", titles: `File:${file}`, prop: "imageinfo", iiprop: "url", iiurlwidth: "128" });
      const thumb = info.query?.pages?.[0]?.imageinfo?.[0]?.thumburl;
      if (thumb) result = thumb.split("?")[0];
    }
  } catch (err) {
    console.warn(`WARN crest lookup failed for ${article}: ${err.message}`);
  }
  if (!result) { crestMisses.add(article); return null; }
  crestCache[article] = result;
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(crestCachePath, JSON.stringify(crestCache, null, 1));
  return result;
}

// Crests committed alongside the data, for the clubs no free source carries.
const crestDir = path.join(root, "data", "crests");
const localCrests = new Set(
  fs.existsSync(crestDir)
    ? fs.readdirSync(crestDir).filter((f) => f.endsWith(".png")).map((f) => f.slice(0, -4))
    : []);

// P154 Commons files render via Special:FilePath, also as 128px thumbs
const commonsThumb = (fileUri) =>
  `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(decodeURIComponent(fileUri.replace("http://commons.wikimedia.org/wiki/Special:FilePath/", "")))}?width=128`;

// Most of the lower US pyramid has no Wikidata item at all, let alone a P115
// home venue, so rosters may carry `venue` and `city` read from the league's
// Wikipedia article. Those are hints of last resort: Wikidata still wins when
// it has an answer. A club placed from its city rather than its ground is
// marked precision "city" so the map can say so instead of implying a stadium.
const geoCachePath = path.join(cacheDir, "geocode.json");
const geoCache = fs.existsSync(geoCachePath) ? JSON.parse(fs.readFileSync(geoCachePath, "utf8")) : {};
let geoDirty = false;
let geoSinceFlush = 0;

const GEO_CACHE_V = 4;
const round5 = (n) => Math.round(n * 1e5) / 1e5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The geocoder makes one request per title, so it needs a rate limit of its
// own: unpaced it trips Wikipedia's "too many requests", which comes back as
// an HTML/plain-text body rather than an error status — parse failures are
// retried for exactly that reason.
let lastRequest = 0;
async function paced(minGapMs = 250) {
  const wait = minGapMs - (Date.now() - lastRequest);
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
}

async function fetchJson(url) {
  for (let attempt = 0; ; attempt++) {
    await paced();
    let body = "";
    try {
      const r = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
      body = await r.text();
      return JSON.parse(body);
    } catch (e) {
      if (attempt >= 5) throw new Error(`${url} -> ${String(e).slice(0, 80)} :: ${body.slice(0, 120)}`);
      await sleep(3000 * 2 ** attempt);
    }
  }
}

// Plenty of US town and ground articles carry no {{coord}} even though the
// matching Wikidata item has P625 — Marshfield, Wisconsin is one — so fall
// through to Wikidata rather than sending the club to overrides.
// Returns { coord, source } so the emitted data can say where each point came
// from — which matters now that the set mixes CC0 sources with ODbL ones.
async function geocode(title) {
  if (!title) return null;
  const hit = geoCache[title];
  if (hit && hit.v === GEO_CACHE_V && !refresh) return hit.result;

  let result = null;
  const wp = await fetchJson(`https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(title)}` +
                             `&prop=coordinates&format=json&formatversion=2&redirects=1`);
  const c = wp.query?.pages?.[0]?.coordinates?.[0];
  if (c) result = { coord: [round5(c.lon), round5(c.lat)], source: "wikipedia" };

  if (!result) {
    const wd = await fetchJson(`https://www.wikidata.org/w/api.php?action=wbgetentities&sites=enwiki` +
                               `&titles=${encodeURIComponent(title)}&props=claims&format=json`);
    for (const [q, e] of Object.entries(wd.entities ?? {})) {
      if (q.startsWith("-")) continue;
      const p = e.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
      if (p) { result = { coord: [round5(p.longitude), round5(p.latitude)], source: "wikidata" }; break; }
    }
  }

  geoCache[title] = { v: GEO_CACHE_V, result };
  geoDirty = true;
  if (++geoSinceFlush >= 25) saveGeoCache();
  return result;
}

const R_KM = 6371;
const toRad = (v) => (v * Math.PI) / 180;
function haversineKm(a, b) {
  const dLat = toRad(b[1] - a[1]), dLon = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 +
            Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Last resort for a ground with no article of its own: search Wikidata by
// label. Names like "City Stadium" or "Memorial Field" match all over the
// world, so a hit only counts if it lands near the town the league table gives
// for the club — without that guard this would scatter clubs across the map.
const NEAR_TOWN_KM = 40;
async function geocodeByLabel(label, near) {
  if (!label || !near) return null;
  const key = `label:${label}`;
  // The cache holds the search *candidates*, not the accepted answer. Caching
  // the answer keyed on the label alone silently handed the second club with a
  // ground called "Alumni Stadium" the first club's coordinate — which is how
  // Delaware State ended up 946 km away, in Boston. The proximity guard has to
  // be applied per club, so it is applied on the way out of the cache.
  let candidates = geoCache[key]?.v === GEO_CACHE_V && !refresh ? geoCache[key].candidates : null;
  if (!candidates) {
    candidates = [];
    const found = await fetchJson(`https://www.wikidata.org/w/api.php?action=wbsearchentities` +
      `&search=${encodeURIComponent(label)}&language=en&format=json&limit=5&type=item`);
    const ids = (found.search ?? []).map((x) => x.id);
    if (ids.length) {
      const ents = await fetchJson(`https://www.wikidata.org/w/api.php?action=wbgetentities` +
        `&ids=${ids.join("|")}&props=claims&format=json`);
      for (const qid of ids) {
        const p = ents.entities?.[qid]?.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
        if (p) candidates.push([round5(p.longitude), round5(p.latitude)]);
      }
    }
    geoCache[key] = { v: GEO_CACHE_V, candidates };
    geoDirty = true;
    if (++geoSinceFlush >= 25) saveGeoCache();
  }
  const coord = candidates.find((c) => haversineKm(near, c) <= NEAR_TOWN_KM) ?? null;
  return coord ? { coord, source: "wikidata" } : null;
}

function saveGeoCache() {
  if (!geoDirty) return;
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(geoCachePath, JSON.stringify(geoCache, null, 1));
  geoDirty = false;
  geoSinceFlush = 0;
}

const rosters = JSON.parse(fs.readFileSync(rostersPath, "utf8"));
const overrides = fs.existsSync(overridesPath) ? JSON.parse(fs.readFileSync(overridesPath, "utf8")) : {};

// Grounds resolved from OpenStreetMap by scripts/geocode-osm.mjs, for the clubs
// Wikidata and Wikipedia do not carry. Kept in its own file so the ODbL part of
// this dataset is one reviewable list rather than scattered through the output.
const osmPath = path.join(root, "data", "osm-venues.json");
const osmVenues = fs.existsSync(osmPath) ? (JSON.parse(fs.readFileSync(osmPath, "utf8")).venues ?? {}) : {};

// Grounds resolved by hand for the clubs the automated passes could not place:
// each traced to the ground the club itself publishes, then geocoded. Every
// entry carries its own `source`, because the geocoders differ in licence.
const groundPath = path.join(root, "data", "ground-locations.json");
const groundLocations = fs.existsSync(groundPath)
  ? (JSON.parse(fs.readFileSync(groundPath, "utf8")).venues ?? {})
  : {};

// NCAA programmes are placed on their campus, not a ground: a university is
// not a football club, and Wikidata carries no home venue (P115) for any of
// them. These are campus centroids and are emitted with precision "campus",
// which the map labels approximate exactly as it does a club on its town.
const campusPath = path.join(root, "data", "ncaa-campuses.json");
const ncaaCampuses = fs.existsSync(campusPath)
  ? (JSON.parse(fs.readFileSync(campusPath, "utf8")).campuses ?? {})
  : {};

// Rosters are data and can be hand-edited, so the pipeline does not trust them
// to be free of the league tables' own placeholders. "TBD" is not a stadium.
const PLACEHOLDER_VENUE = /^(tbd|tba|n\/?a|none|unknown|-|—|–)$/i;
const cleanVenue = (v) => {
  const t = typeof v === "string" ? v.trim() : "";
  return t && !PLACEHOLDER_VENUE.test(t) ? t : null;
};

const inBbox = ([lng, lat], [w, s, e, n]) => lng >= w && lng <= e && lat >= s && lat <= n;

// A club with a men's and a women's side — 34 of them in the US pyramid — has
// one Wikidata item but belongs on the map once per league. Ids must stay
// unique, so a base id used by more than one league is qualified with it.
const idUses = new Map();
for (const [leagueKey, roster] of Object.entries(rosters)) {
  for (const e of roster) {
    const base = e.id ?? e.qid;
    if (!base) continue;
    if (!idUses.has(base)) idUses.set(base, new Set());
    idUses.get(base).add(leagueKey);
  }
}

const features = [];
const problems = [];
const warnings = [];

for (const league of LEAGUES) {
  const roster = rosters[league.key];
  if (!roster) throw new Error(`no roster for ${league.key}`);
  const details = collect(
    (await sparql(`details-${league.key}`, detailsQuery(roster.filter((r) => r.qid).map((r) => r.qid)))).results.bindings,
  );

  for (const entry of roster) {
    const { name, qid = null } = entry;
    const base = entry.id ?? qid;
    if (!base) throw new Error(`${league.key}: roster entry "${name}" has neither id nor qid`);
    const id = idUses.get(base).size > 1 ? `${base}@${league.key}` : base;
    const club = (qid && details.get(qid)) || { venues: [], venue: null, colors: [], logo: null };
    const o = overrides[id] ?? overrides[base] ?? {};
    let coord = o.coord ?? club.venue?.coord ?? null;
    let precision = coord ? (o.precision ?? "venue") : null;
    // An override may inherit a coordinate from elsewhere; when it declares
    // where that came from, the licence travels with it rather than being
    // laundered into a generic "override".
    let source = coord ? (o.coord ? (o.source ?? "override") : "wikidata") : null;
    let venueName = cleanVenue(o.venue) ?? club.venue?.name ?? cleanVenue(entry.venue);
    const capacity = o.capacity ?? club.venue?.capacity ?? entry.capacity ?? null;
    // Resolve the ground before the town, and say which one we ended up on.
    // A trailing "(Town)" is a Wikipedia disambiguator, not part of the name,
    // so the bare name is tried too.
    // An NCAA placement short-circuits the ground and town lookups. Where the
    // programme's article names its ground as a wikilink the coordinate is that
    // stadium's own, and the record says precision "venue"; otherwise it is the
    // campus centroid, and says so.
    const campus = !coord ? ncaaCampuses[base] : null;
    if (campus?.coord) {
      coord = campus.coord;
      precision = campus.precision ?? "campus";
      source = campus.source ?? "wikidata";
      if (campus.venue && !o.venue) venueName = campus.venue;
    }
    // 686 programmes name a ground whose article does not exist. Those names
    // are searchable, but "Ranger Field" or "Soccer Complex" will match
    // somewhere in the world if asked without qualification — so the campus
    // doubles as the guard: a hit is only accepted within 35 km of it.
    // Otherwise the programme keeps its campus pin and says so.
    if (precision === "campus" && cleanVenue(entry.venue)) {
      const near = await geocodeByLabel(cleanVenue(entry.venue), coord);
      if (near) { coord = near.coord; precision = "venue"; source = near.source; }
    }
    const rosterVenue = cleanVenue(entry.venue);
    // The town is resolved first so it can vet the ground. Looking a ground up
    // by title alone accepts any article that happens to carry that name:
    // "Blackburn High School" is in Melbourne and "Lions Stadium" is in
    // Queensland, which is where two Nebraska and Minnesota clubs ended up.
    // Distinctive stadium names are fine either way; generic American ones are
    // a coin flip across the planet without this.
    const townCoord = !coord && entry.city ? await geocode(entry.city) : null;
    if (!coord && rosterVenue) {
      const bare = rosterVenue.replace(/\s*\([^)]*\)\s*$/, "").trim();
      for (const candidate of bare && bare !== rosterVenue ? [rosterVenue, bare] : [rosterVenue]) {
        const hit = await geocode(candidate);
        if (!hit) continue;
        if (townCoord && haversineKm(townCoord.coord, hit.coord) > NEAR_TOWN_KM) {
          warnings.push(`${league.label} / ${name} (${id}): "${candidate}" resolves ${Math.round(haversineKm(townCoord.coord, hit.coord))} km from ${entry.city}, rejected`);
          continue;
        }
        coord = hit.coord; precision = "venue"; source = hit.source; break;
      }
    }
    if (!coord && rosterVenue) {
      const byLabel = await geocodeByLabel(rosterVenue, townCoord?.coord ?? null);
      if (byLabel) { coord = byLabel.coord; precision = "venue"; source = byLabel.source; }
    }
    const osmHit = !coord ? osmVenues[id] ?? osmVenues[base] : null;
    if (osmHit?.coord) {
      coord = osmHit.coord;
      precision = "venue";
      source = "osm";
    }
    const groundHit = !coord ? groundLocations[id] ?? groundLocations[base] : null;
    if (groundHit?.coord) {
      coord = groundHit.coord;
      precision = "venue";
      source = groundHit.source ?? "osm";
      // The hand-resolved file names the ground we actually placed, which is
      // the one to show — it fills the blanks the roster left and corrects the
      // handful the league table got wrong.
      if (groundHit.venue && !o.venue) venueName = groundHit.venue;
    }
    // Wikidata sometimes pins the club itself (P625) or its headquarters
    // town (P159) even when the venue statement carries nothing. These are
    // the last mechanical fallbacks before a club is dropped for want of a
    // point: the club's own coordinate lands closer than any town centroid
    // but does not claim to be the ground, and the headquarters coordinate
    // is exactly a town placement.
    if (!coord && club.coord) {
      coord = club.coord;
      precision = "club";
      source = "wikidata";
    }
    if (!coord && townCoord) {
      coord = townCoord.coord;
      precision = "city";
      source = townCoord.source;
    }
    if (!coord && club.hqCoord) {
      coord = club.hqCoord;
      precision = "city";
      source = "wikidata";
    }
    if (!coord) {
      problems.push(`${league.label} / ${name} (${id}): no coordinate (venue: ${venueName ?? "none"})`);
      continue;
    }
    // A coordinate outside the league's own country is not a warning, it is a
    // wrong placement: Wikidata handed the Zambian Green Buffaloes Shreveport's
    // Independence Stadium and Botswana's Mochudi Centre Chiefs the University
    // at *Buffalo*'s ground, and three Maldivian clubs geocoded onto Port
    // Moresby's National Football Stadium. Warn-and-ship buried those among
    // 1,900 warnings and put five clubs on the wrong continent. Discard the
    // coordinate, fall back to the club's town, and failing that exclude the
    // club by name — a missing dot is honest, a transplanted one is not.
    if (!inBbox(coord, league.bbox)) {
      const rescue = entry.city ? await geocode(entry.city) : null;
      if (rescue && inBbox(rescue.coord, league.bbox)) {
        warnings.push(`${league.label} / ${name} (${id}): "${venueName}" at ${coord} is outside ${league.country} — placed on ${entry.city} instead`);
        coord = rescue.coord; precision = "city"; source = rescue.source; venueName = null;
      } else {
        problems.push(`${league.label} / ${name} (${id}): resolved outside ${league.country} (${coord}) and the town could not rescue it`);
        continue;
      }
    }
    if (!capacity && precision !== "campus") warnings.push(`${league.label} / ${name} (${id}): no capacity`);
    // A crest committed under data/crests wins: those are the clubs Wikipedia
    // and Wikidata have nothing for, fetched by scripts/fetch-crests.mjs. The
    // path stays relative to the data file so the hosted mirror resolves it too.
    let crest = o.crest ?? null;
    if (!crest && localCrests.has(base)) crest = `crests/${base}.png`;
    if (!crest && localCrests.has(id)) crest = `crests/${id}.png`;
    // The programme's own crest is already a resolved thumbnail URL; the
    // institution's is a Commons file that still needs one.
    if (!crest && campus?.crest) crest = campus.crest;
    if (!crest && campus?.logo) crest = commonsThumb(campus.logo);
    if (!crest && club.article) crest = await crestForArticle(club.article);
    if (!crest && club.logo) crest = commonsThumb(club.logo);
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: coord },
      properties: {
        id,
        qid,
        name: o.name ?? name,
        league: league.label,
        leagueKey: league.key,
        gender: league.gender,
        country: league.country,
        venue: venueName,
        precision,
        source,
        capacity,
        colors: club.colors,
        // Short names people actually type — "Cal Poly", "UCSD", "Army" —
        // kept out of the display name but searchable.
        ...(entry.aka?.length ? { aka: entry.aka } : {}),
        crest,
        wikidata: qid ? `https://www.wikidata.org/wiki/${qid}` : null,
      },
    });
  }
  const count = features.filter((f) => f.properties.leagueKey === league.key).length;
  console.log(`${league.label}: ${count}/${roster.length} clubs${count === roster.length ? "" : " [INCOMPLETE]"}`);
  const missingCrests = features.filter((f) => f.properties.leagueKey === league.key && !f.properties.crest).length;
  if (missingCrests) console.log(`  ${missingCrests} without crest (will render as colored circles)`);
}

// Two differently-named institutions on one campus coordinate is how Fairleigh
// Dickinson's Florham campus spent a release pinned 30 km away in Teaneck: one
// Wikipedia article, two programmes, and nothing that said so. Report it, so
// the next one is caught here and not by somebody looking at the map.
{
  const campusAt = new Map();
  for (const f of features) {
    if (f.properties.precision !== "campus") continue;
    const k = f.geometry.coordinates.join(",");
    if (!campusAt.has(k)) campusAt.set(k, new Set());
    campusAt.get(k).add(f.properties.name);
  }
  const collisions = [...campusAt].filter(([, names]) => names.size > 1);
  if (collisions.length) {
    console.log(`\n${collisions.length} campus coordinate(s) shared by differently-named institutions:`);
    for (const [k, names] of collisions) console.log(`   ${k}  ${[...names].join("  |  ")}`);
  }
}

// Shared stadiums are legitimate (San Siro, Stadio Olimpico) — just note them.
// Only venue-precision clubs can share a ground: two clubs placed on the same
// city centroid are an artefact of geocoding, not tenants of one stadium.
const byCoord = new Map();
for (const f of features) {
  if (f.properties.precision !== "venue") continue;
  const k = f.geometry.coordinates.join(",");
  if (!byCoord.has(k)) byCoord.set(k, []);
  byCoord.get(k).push(f.properties.name);
}
for (const [k, names] of byCoord) {
  if (names.length > 1) console.log(`shared point ${k}: ${names.join(" + ")}`);
}

// A club we could not place on a ground sits on its town's centre, and in the
// open US tiers a lot of clubs share a town: 16 on San Antonio's centre, 16 on
// Chicago's. They drew as one dot, so fifteen of them were unclickable and the
// density of the amateur game was invisible.
//
// Spread them on a small ring around that centre. This invents no precision —
// the point was never the ground, and the popup already says so — and the ring
// is smaller than the town, so every club stays inside the place it belongs to.
// Only "city" precision moves: a shared *ground* is a real fact (San Siro), and
// so is a men's and women's programme on one campus.
const SPREAD_MAX_M = 800;
// FNV-1a, seeded so one id can yield several independent values. Everything
// here is derived from it and nothing from Math.random: a build with no data
// change has to produce byte-identical coordinates, or every rebuild churns
// the file.
function hash32(str, seed = 0x811c9dc5) {
  let h = seed;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}
const unit = (str, seed) => hash32(str, seed) / 0x100000000;
{
  const townGroups = new Map();
  for (const f of features) {
    if (f.properties.precision !== "city") continue;
    const k = f.geometry.coordinates.join(",");
    if (!townGroups.has(k)) townGroups.set(k, []);
    townGroups.get(k).push(f);
  }
  let spread = 0, piles = 0;
  for (const [k, group] of townGroups) {
    if (group.length < 2) continue;
    piles++;
    // sorted by id so the ring order is the same on every rebuild
    group.sort((a, b) => a.properties.id.localeCompare(b.properties.id));
    const [lng, lat] = group[0].geometry.coordinates;
    const rotate = unit(k) * 2 * Math.PI;
    // Sized so a bigger pile spreads wider, capped so nothing leaves its town.
    const radius = Math.min(SPREAD_MAX_M, 200 * Math.sqrt(group.length));
    const step = (2 * Math.PI) / group.length;
    const mPerDegLat = 111320;
    const mPerDegLng = 111320 * Math.cos((lat * Math.PI) / 180) || 1;
    group.forEach((f, i) => {
      // Sixteen clubs at even angles and one radius drew a rosette on San
      // Antonio's centre — a flower that reads as a rendering artefact rather
      // than as data. Each club keeps its own angular slot, so they stay as far
      // apart as the radius allows, but jitters inside it and takes a radius
      // that fills the disc instead of sitting on its edge. sqrt() on the
      // radius keeps the points evenly dense rather than bunched at the middle.
      const id = f.properties.id;
      const angle = rotate + step * i + step * 0.7 * (unit(id, 0x9e3779b1) - 0.5);
      const r = radius * Math.sqrt(0.18 + 0.82 * unit(id, 0x85ebca6b));
      f.geometry.coordinates = [
        round5(lng + (r * Math.cos(angle)) / mPerDegLng),
        round5(lat + (r * Math.sin(angle)) / mPerDegLat),
      ];
      // The town centre this club was actually placed on. Recording it rather
      // than just a flag keeps the real position in the data — and lets the
      // audit measure the offset against the true centre instead of inferring
      // one, which merged two rings 3.7 km apart and mis-flagged four clubs.
      f.properties.spread = [round5(lng), round5(lat)];
      spread++;
    });
  }
  if (piles) console.log(`${spread} town-placed clubs on ${piles} shared points spread onto a ring of up to ${SPREAD_MAX_M} m`);
}

const cityPlaced = features.filter((f) => f.properties.precision === "city");
if (cityPlaced.length) {
  console.log(`${cityPlaced.length}/${features.length} clubs placed on their city, not their ground`);
}
saveGeoCache();

// --- places: quick geographic focus targets --------------------------------
// The app's search box and country picker fly to these. Continents and metros
// are hand-set boxes; country boxes are computed from the clubs we actually
// placed; US state boxes come from data/us-state-bounds.json, which is
// deliberately generous — fine for framing a camera, useless for boundaries.
// Counts are by bbox containment, so neighbours double-count a border club;
// they order the list and set expectations, nothing else.
const CONTINENTS = [
  // Priority order for counting: first box containing the club claims it.
  { name: "Oceania",       bbox: [110, -48, 180, -5] },
  { name: "South America", bbox: [-82, -56, -34, 13] },
  { name: "North America", bbox: [-170, 5, -50, 72] },
  { name: "Africa",        bbox: [-18, -35, 52, 38] },
  { name: "Europe",        bbox: [-25, 34, 45, 72] },
  { name: "Asia",          bbox: [25, -11, 180, 56] },
];
const METROS = [
  { name: "Greater London",         bbox: [-0.51, 51.28, 0.33, 51.69] },
  { name: "Greater Manchester",     bbox: [-2.73, 53.33, -1.91, 53.69] },
  { name: "Merseyside",             bbox: [-3.11, 53.31, -2.73, 53.58] },
  { name: "Paris (Île-de-France)",  bbox: [1.9, 48.5, 2.8, 49.1] },
  { name: "Madrid",                 bbox: [-4.1, 40.1, -3.3, 40.7] },
  { name: "Barcelona",              bbox: [1.8, 41.2, 2.4, 41.6] },
  { name: "Milan",                  bbox: [8.9, 45.3, 9.5, 45.7] },
  { name: "Rome",                   bbox: [12.2, 41.7, 12.8, 42.1] },
  { name: "Berlin",                 bbox: [13.0, 52.3, 13.8, 52.7] },
  { name: "Munich",                 bbox: [11.3, 47.9, 11.9, 48.3] },
  { name: "Istanbul",               bbox: [28.5, 40.8, 29.5, 41.3] },
  { name: "Lisbon",                 bbox: [-9.5, 38.5, -8.9, 38.9] },
  { name: "Glasgow & Clyde",        bbox: [-4.6, 55.7, -3.9, 56.0] },
  { name: "Buenos Aires",           bbox: [-58.9, -35.0, -58.2, -34.3] },
  { name: "São Paulo",              bbox: [-47.1, -24.0, -46.2, -23.2] },
  { name: "Rio de Janeiro",         bbox: [-43.8, -23.1, -42.9, -22.6] },
  { name: "Mexico City",            bbox: [-99.4, 19.1, -98.8, 19.7] },
  { name: "New York metro",         bbox: [-74.6, 40.3, -73.4, 41.2] },
  { name: "Greater Los Angeles",    bbox: [-118.9, 33.4, -117.1, 34.4] },
  { name: "San Francisco Bay Area", bbox: [-122.8, 36.9, -121.6, 38.4] },
  { name: "Chicagoland",            bbox: [-88.5, 41.3, -87.3, 42.3] },
  { name: "Dallas–Fort Worth",      bbox: [-97.6, 32.4, -96.4, 33.3] },
  { name: "Greater Boston",         bbox: [-71.6, 42.0, -70.6, 42.7] },
  { name: "Seattle–Tacoma",         bbox: [-122.7, 47.0, -121.9, 47.9] },
  { name: "Greater Toronto",        bbox: [-80.0, 43.3, -78.9, 44.1] },
  { name: "Tokyo",                  bbox: [139.2, 35.3, 140.2, 35.9] },
  { name: "Seoul",                  bbox: [126.6, 37.2, 127.3, 37.8] },
  { name: "Greater Cairo",          bbox: [31.0, 29.8, 31.6, 30.3] },
  { name: "Johannesburg–Pretoria",  bbox: [27.7, -26.5, 28.5, -25.5] },
  { name: "Greater Sydney",         bbox: [150.5, -34.2, 151.4, -33.4] },
  { name: "Greater Melbourne",      bbox: [144.5, -38.2, 145.5, -37.5] },
];
const US_STATE_NAMES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
  CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "Washington, D.C.",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana",
  ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan",
  MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
  OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  PR: "Puerto Rico", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont",
  VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin",
  WY: "Wyoming",
};
function buildPlaces() {
  const places = [];
  const contains = ([lng, lat], [w, so, e, n]) => lng >= w && lng <= e && lat >= so && lat <= n;
  const inside = (bbox) => features.filter((f) => contains(f.geometry.coordinates, bbox));
  // A place's box is drawn around the clubs it holds, not around the region:
  // Alaska's own bounds run from the Aleutians to the panhandle, and framing
  // all 51° of that to show two clubs in Anchorage and Palmer is a camera move
  // that appears to do nothing. Half a degree of padding keeps the outermost
  // dot off the viewport edge; the minimum span stops a lone club zooming to
  // rooftop level. A group straddling the antimeridian gets its east edge
  // pushed past 180 rather than a box wrapping the planet.
  const boxOf = (coords, { pad = 0.5, min = 0.3 } = {}) => {
    let lngs = coords.map((c) => c[0]);
    const lats = coords.map((c) => c[1]);
    if (Math.max(...lngs) - Math.min(...lngs) > 180) lngs = lngs.map((x) => (x < 0 ? x + 360 : x));
    const grow = (lo, hi) => {
      const short = Math.max(0, min - (hi - lo)) / 2;
      return [lo - pad - short, hi + pad + short];
    };
    const [w, e] = grow(Math.min(...lngs), Math.max(...lngs));
    const [so, n] = grow(Math.min(...lats), Math.max(...lats));
    return [w, so, e, n].map((v) => Math.round(v * 100) / 100);
  };

  // Continents keep their authored boxes: they are meant to show the whole
  // region, empty ocean included, not to crop to wherever clubs happen to be.
  const claimed = new Map();
  for (const f of features) {
    const c = CONTINENTS.find((x) => contains(f.geometry.coordinates, x.bbox));
    if (c) claimed.set(c.name, (claimed.get(c.name) ?? 0) + 1);
  }
  for (const c of CONTINENTS) {
    places.push({ name: c.name, kind: "continent", bbox: c.bbox, count: claimed.get(c.name) ?? 0 });
  }

  const byCountry = new Map();
  for (const f of features) {
    const k = f.properties.country;
    if (!byCountry.has(k)) byCountry.set(k, []);
    byCountry.get(k).push(f.geometry.coordinates);
  }
  for (const [country, coords] of [...byCountry.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    places.push({ name: country, kind: "country", count: coords.length, bbox: boxOf(coords) });
  }

  // The state and metro boxes below decide which clubs belong to the place;
  // what gets framed is then drawn around those clubs.
  const stateBounds = JSON.parse(fs.readFileSync(path.join(root, "data", "us-state-bounds.json"), "utf8")).bounds;
  for (const [code, bbox] of Object.entries(stateBounds)) {
    const name = US_STATE_NAMES[code];
    if (!name) continue;
    // Puerto Rico is both a US territory and a FIFA nation with its own league,
    // so it would otherwise appear twice under the same name with two different
    // counts. The nation row is the one that belongs on a football map.
    if (places.some((pl) => pl.kind === "country" && pl.name === name)) continue;
    const held = inside(bbox);
    if (!held.length) continue;
    places.push({ name, kind: "state", count: held.length, bbox: boxOf(held.map((f) => f.geometry.coordinates)) });
  }
  for (const m of METROS) {
    const held = inside(m.bbox);
    if (!held.length) {
      warnings.push(`metro "${m.name}" frames no clubs — check its bbox`);
      continue;
    }
    places.push({ name: m.name, kind: "metro", count: held.length, bbox: boxOf(held.map((f) => f.geometry.coordinates), { pad: 0.08, min: 0.12 }) });
  }

  // MapLibre's fitBounds silently does nothing when the west edge sits exactly
  // on -180 — no throw, no warning, the camera simply stays put, which is how
  // Alaska read as an empty frame. Nothing here needs to touch the antimeridian
  // exactly, so hold every box a hair inside it.
  for (const pl of places) {
    pl.bbox[0] = Math.max(pl.bbox[0], -179.99);
    pl.bbox[2] = Math.min(pl.bbox[2], 179.99);
  }
  return places;
}
const places = buildPlaces();

for (const w of warnings) console.warn(`WARN ${w}`);
for (const p of problems) console.error(`FAIL ${p}`);

if (!checkOnly) {
  const fc = {
    type: "FeatureCollection",
    metadata: {
      generated: new Date().toISOString().slice(0, 10),
      // Every league's roster comes from a named season article, and they do not
      // all run to the same calendar. The exact article per league is recorded
      // in data/roster-sources.json rather than summarised away here.
      seasons: "2026-27 Europe, Africa & much of Asia · 2026 the Americas, Japan & Korea · a few leagues still on 2025-26",
      source: "Wikidata (CC0) and Wikipedia; rosters hand-curated; some grounds geocoded from OpenStreetMap and the US Census Bureau",
      attribution: "Club and stadium data from Wikidata (CC0) and Wikipedia. " +
                   "Grounds marked source \"osm\" are © OpenStreetMap contributors, ODbL 1.0 " +
                   "(https://www.openstreetmap.org/copyright); as a derived database this file " +
                   "is distributed under ODbL. Grounds marked source \"census\" were geocoded " +
                   "with the US Census Bureau geocoder (public domain).",
      groups: GROUPS,
      places,
      leagues: LEAGUES.map(({ key, label, country, gender, color, group, tier, topFlight }) => ({
        key, label, country, gender, color, group, topFlight, ...(tier ? { tier } : {}),
        count: features.filter((f) => f.properties.leagueKey === key).length,
      })),
    },
    features,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(fc, null, 1) + "\n");
  console.log(`wrote ${outPath} (${features.length} clubs)`);
}

process.exit(problems.length ? 1 : 0);
