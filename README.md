# World XI

Every club of 46 leagues, plotted at its home stadium on an interactive 3D
globe — club crests on league-coloured markers, searchable, filterable, and
backed by a reproducible data pipeline.

**1,039 clubs across 46 leagues on five continents — including the United
States pyramid from MLS down to the fourth tier, men's and women's.**

**Top men's leagues** — 96 clubs

| League | Country | Clubs |
|---|---|---|
| Premier League | England | 20 |
| La Liga | Spain | 20 |
| Bundesliga | Germany | 18 |
| Serie A | Italy | 20 |
| Ligue 1 | France | 18 |

**United States — the pyramid** — 435 clubs

| League | Tier | Country | Clubs |
|---|---|---|---|
| Major League Soccer | D1 · men | USA & Canada | 30 |
| USL Championship | D2 · men | United States | 25 |
| MLS Next Pro | D3 · men | United States | 30 |
| USL League One | D3 · men | United States | 17 |
| USL League Two | D4 · pre-professional | United States | 158 |
| National Premier Soccer League | D4 · amateur | United States | 55 |
| National Women's Soccer League | D1 · women | United States | 16 |
| USL Super League | D1 · women | United States | 8 |
| USL W League | pre-professional · women | United States | 96 |

**More Europe — men** — 188 clubs

| League | Country | Clubs |
|---|---|---|
| EFL Championship | England | 24 |
| Eredivisie | Netherlands | 18 |
| Primeira Liga | Portugal | 18 |
| Scottish Premiership | Scotland | 12 |
| Belgian Pro League | Belgium | 16 |
| Süper Lig | Türkiye | 18 |
| Eliteserien | Norway | 16 |
| Allsvenskan | Sweden | 16 |
| Danish Superliga | Denmark | 12 |
| Swiss Super League | Switzerland | 12 |
| Austrian Bundesliga | Austria | 12 |
| Super League Greece | Greece | 14 |

**Americas — men** — 68 clubs

| League | Country | Clubs |
|---|---|---|
| Liga MX | Mexico | 18 |
| Brasileirão Série A | Brazil | 20 |
| Primera División | Argentina | 30 |

**Asia, Africa & Pacific — men** — 130 clubs

| League | Country | Clubs |
|---|---|---|
| Saudi Pro League | Saudi Arabia | 18 |
| J1 League | Japan | 20 |
| K League 1 | South Korea | 12 |
| Chinese Super League | China | 16 |
| Egyptian Premier League | Egypt | 21 |
| South African Premiership | South Africa | 16 |
| Indian Super League | India | 14 |
| A-League Men | Australia & NZ | 13 |

**Women — rest of the world** — 122 clubs

| League | Country | Clubs |
|---|---|---|
| Women's Super League | England | 12 |
| Liga F | Spain | 16 |
| Frauen-Bundesliga | Germany | 14 |
| Serie A Femminile | Italy | 12 |
| Première Ligue | France | 12 |
| Liga MX Femenil | Mexico | 18 |
| A-League Women | Australia & NZ | 12 |
| Eredivisie Vrouwen | Netherlands | 12 |
| Damallsvenskan | Sweden | 14 |

Seasons: 2025-26 across Europe, Saudi Arabia and the southern-hemisphere
leagues; 2026 calendar seasons in the Americas, China, Korea and Scandinavia;
Japan's first autumn-spring 2026-27 season.

## Using it

- **Only the big five are shown at first.** Every other league stays off until
  you open its section in the legend and switch it on — otherwise a thousand
  crests arrive at once and the globe turns to soup. Your choices are remembered
  between visits. The US section starts *expanded but switched off*, so the
  pyramid is visible without being loaded.
- **Search** any club or stadium (`/` focuses the box). Accents are optional:
  `besiktas` finds Beşiktaş, `bodo` finds Bodø/Glimt, and `bernabeu` finds Real
  Madrid by its ground. Picking a club whose league is hidden switches that
  league on and flies to it.
- **Numbers** lists the biggest and smallest grounds, every shared stadium, and
  average capacity per league; each row flies to the club. The figures cover all
  46 leagues regardless of what is filtered, so they stay put as you toggle —
  and double as a way into leagues you have not turned on.
- **Click any marker** for stadium, capacity, that club's capacity rank within
  its league, and the nearest other club in the dataset by great-circle
  distance. Grounds with more than one tenant show every club in one card.

## How it works

Plain HTML/CSS/JS — no build step, no dependencies.
[MapLibre GL JS](https://maplibre.org/) (vendored, see `vendor/README.md`)
renders the globe over the [OpenFreeMap](https://openfreemap.org/) dark
basemap. `data/clubs.geojson` is the frontend's single source of truth; `app.js`
builds its indexes, search table, capacity ranks and nearest-club table from it
at load. Crests are fetched per league, only for leagues actually switched on,
and released again when a league is switched off.

## Data

- **Rosters** (`data/rosters.json`) are hand-curated per league. Wikidata's
  league-membership statements (P118) are far too stale to derive a season
  roster from, so membership is pinned by reading each league's Wikipedia
  article — the season article's standings and stadium tables for the
  professional leagues, the league article's "Current teams" table for the US
  amateur tiers, whose season articles are incomplete — and resolving club
  articles to QIDs via enwiki sitelinks.
- **Stadiums** come from Wikidata (CC0): home venue (P115), coordinates (P625),
  capacity (P1083).
- **Crests** are resolved from each club's English Wikipedia infobox (falling
  back to Wikidata P154) and hotlinked from `upload.wikimedia.org` at runtime.
  Image files are deliberately **not** committed: current club crests are mostly
  non-free, and they remain trademarks of their clubs. 873 of 1,039 clubs have
  one; the rest render as league-coloured dots.
- **Hand fixes** live in `data/overrides.json`, keyed by club id with a `note`
  explaining each one. They are merged last, so they survive regeneration. An
  override may also declare `source`, so a coordinate inherited from elsewhere
  keeps the licence it came with instead of being laundered into a generic
  "override" — three W League sides whose table gives no ground inherit it from
  the same club's men's entry in the same town, and say so.

### Clubs below the professional tiers

Most of the lower US pyramid is missing from Wikidata: **142 of the 1,039 clubs
have no Wikidata item at all**, and many that do have no home venue on it. Three
consequences are baked into the schema rather than hidden:

- **`id` is the club's identity, not `qid`.** It is the Wikidata QID where one
  exists and a synthetic slug (`npsl:fc-pride-elite`) where none does. `qid` and
  `wikidata` are null for those clubs. 34 clubs field a men's and a women's side
  in different leagues from one Wikidata item; those ids are qualified with the
  league (`Q3930989@usl2`) so each side is its own marker.
- **Rosters may carry `venue` and `city` hints** read from the league article.
  They are used only when Wikidata has no venue. The pipeline then tries, in
  order: the ground's Wikipedia article; the matching Wikidata item's P625,
  since plenty of US town and ground articles carry no `{{coord}}`; the ground
  without a trailing `(Town)` disambiguator; a Wikidata label search accepted
  only if it lands within 40 km of the club's stated town — names like "City
  Stadium" match all over the world, and without that guard the search would
  scatter clubs across the map; `data/osm-venues.json` (see below); and finally
  the town itself.
- **`source` says where each coordinate came from** — `wikidata`, `wikipedia`,
  `osm`, `census` or `override` — so the ODbL-licensed subset of this dataset
  can be identified without guessing.
- **`precision` says how exact each point is.** All 1,039 clubs now sit on
  their own ground (`"venue"`); none is left on a town centroid. The
  approximate-placement path is still there and still tested, because a future
  expansion will reintroduce clubs whose ground nobody has published yet: such
  a club is labelled approximate in the popup and excluded from the
  shared-stadium grouping — two clubs on one town centroid are a geocoding
  artefact, not tenants of one stadium.

### Grounds from OpenStreetMap

High school pitches, university fields and municipal complexes are largely
absent from Wikidata and Wikipedia but present in OpenStreetMap.
`scripts/geocode-osm.mjs` resolves them against Nominatim and writes
`data/osm-venues.json`, which `build-data.mjs` reads as one more coordinate
source. **54 of the 1,039 clubs are placed from that file.**

A ground is searched for by name, by the name with generic tail words dropped,
and by any institution the name embeds — "Union College College Park Field"
finds the university even though the pitch itself is unmapped. A club already
placed from OSM stays in scope on a re-run, measured against the town stored
with its entry: selecting only on "still on its town" would mean a refresh
could not see its own previous results and would silently empty the file.

It is a separate on-demand step rather than part of every build: Nominatim asks
for at most one request a second and no bulk hammering, and keeping the results
in one reviewable file makes the ODbL part of this dataset explicit rather than
scattered through the output. Each entry records the matched name, the OSM
type and id, the tag, and how far the match sits from the club's stated town.

A match is only accepted when it is within 40 km of that town, carries a tag
that means football is played there or that it is the school or college campus
hosting it, and shares at least half its name tokens with the ground. One more
rule earns its place: token overlap cannot tell "Amerant Bank Field" from
"Amerant Bank Arena" — two of three words agree and they are different
buildings, and OSM tags that arena `leisure=stadium`, so no structural check
catches it either. Venue nouns are therefore grouped, and an indoor noun never
matches an outdoor one. The check runs against the club's original venue name,
because the search deliberately tries shortened variants and "Amerant Bank" has
no noun left to disagree about.

### The last eighty grounds

The automated passes above got 959 of 1,039 clubs onto their own ground. The
remaining 80 — almost all USL League Two, NPSL and USL W sides playing on a
high school field or a club-owned complex — are not in Wikidata, not in
Wikipedia and not searchable in OSM by the name the league table uses. Nothing
short of reading each club's own published ground would place them, so that is
what `data/ground-locations.json` records: one entry per club, naming the
ground, the address or place query it resolves to, the geocoder used, and how
far the result sits from the town the roster gives.

Two of those eighty were league-table errors rather than gaps. Wikipedia has
Staten Island ASC at the "Lions for Hope Sports Complex", which is a facility in
Chicago's Near West Side; the club's own site says Hameline Field at Wagner
College. East Atlanta FC's "Friends Field" is at the Rockdale Youth Soccer
Complex in Conyers, thirty-eight kilometres out, per the club's ticketing.

Three are honest approximations, and say so in their `note`: Tryzub, the Real
Colorado complex and UTSA's Park West are not mapped as features anywhere, so
each is placed on the street its published address names — within roughly a
kilometre, which is the width of the site itself.

Choosing the ground took judgement and cannot be re-run. Turning it into a
coordinate is mechanical, and `scripts/verify-grounds.mjs` re-runs exactly that
half: it feeds each entry's stored address or query back through the same
geocoder and fails on drift beyond a kilometre, so a stale row shows up instead
of sitting there looking authoritative. Entries placed on a street, and the one
lifted from a Wikipedia article, have nothing to re-run and are reported as
skipped.

**Licence.** OpenStreetMap data is ODbL. `data/clubs.geojson` embeds
OSM-derived coordinates and is therefore a derived database: it is distributed
under [ODbL 1.0](https://www.openstreetmap.org/copyright) and any use must
credit "© OpenStreetMap contributors". Coordinates marked `census` come from
the US Census Bureau geocoder, a work of the US government and public domain.
Everything else remains Wikidata (CC0) and Wikipedia; the `source` field on
every club says which is which. The code in this repository stays MIT.

WPSL and UPSL are absent: neither has a Wikipedia article listing current
members in a form that can be read reliably, and a guessed roster is worse than
an omitted league.

Regenerate with:

```sh
node scripts/build-rosters.mjs         # diff the US rosters against Wikipedia
node scripts/build-rosters.mjs --write # apply that diff to data/rosters.json
node scripts/geocode-osm.mjs           # report which unplaced grounds OSM can resolve
node scripts/geocode-osm.mjs --write   # apply that to data/osm-venues.json
node scripts/verify-grounds.mjs        # re-geocode data/ground-locations.json, fail on drift
node scripts/build-data.mjs            # uses cached API responses in .cache/
node scripts/build-data.mjs --refresh  # refetch everything
node scripts/build-data.mjs --check    # verify only, don't rewrite clubs.geojson
node scripts/audit-data.mjs            # check the committed geojson for defects
```

`build-rosters.mjs` rebuilds the seven US pyramid leagues from each league
article's current-teams table. It prints what would change and writes nothing
unless given `--write`, so a Wikipedia edit can never silently rewrite the
roster. It reads the ground and town out of the same table, skips clubs whose
first season has not started yet, and keeps a cell naming two grounds from
being welded into one name that geocodes nowhere. The European rosters are
pinned by hand from season articles and this script does not touch them.

`audit-data.mjs` reads the committed `data/clubs.geojson` and exits non-zero on
the things regeneration can break quietly: a duplicate id (the frontend keys
every index by it, so one marker would overwrite another), a club that has
drifted thousands of kilometres from its league, a placeholder such as "TBD"
sitting where a stadium name belongs, an impossible capacity, a crest served
from somewhere other than Wikimedia. It needs no dependencies.

`build-data.mjs` fails if any club ends up without a coordinate, validates that
every league declares a known `group` whose allowed genders include the
league's own, rejects duplicate league keys, ignores placeholder venues such as
"TBD" rather than presenting them as stadiums, and prints a warning for every
missing capacity and every shared stadium.

### Refreshing for a new season

Rosters go stale twice a year: **early August**, when European promotion and
relegation settle, and **early February** for the calendar-year leagues (MLS,
the US lower tiers, Brazil, Argentina, K League, the Chinese Super League,
Scandinavia). The US summer leagues — USL League Two, NPSL, the W League — turn
over between February and May.

For the US leagues, run `node scripts/build-rosters.mjs`, read the diff, then
re-run it with `--write`. For everything else, re-read the league's new season
article and edit `data/rosters.json` by hand. Then run
`node scripts/build-data.mjs --refresh` and re-check the per-league counts.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000/
```

(A server is needed — `fetch()` of the GeoJSON does not work from `file://`.)

## Deploy

Pushes to `main` deploy to GitHub Pages via `.github/workflows/pages.yml`.
GitHub serves Pages from a private repo only on a paid plan, so this repo needs
to be public for that deploy to publish. A copy is also hosted at
[mapzimus.com/lab/world-xi/](https://mapzimus.com/lab/world-xi/).
