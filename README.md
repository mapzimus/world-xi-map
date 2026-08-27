# World XI

Every club of 46 leagues, plotted at its home stadium on an interactive 3D
globe — club crests on league-coloured markers, searchable, filterable, and
backed by a reproducible data pipeline.

**1,041 clubs across 46 leagues on five continents — including the United
States pyramid from MLS down to the fourth tier, men's and women's.**

**Top men's leagues** — 96 clubs

| League | Country | Clubs |
|---|---|---|
| Premier League | England | 20 |
| La Liga | Spain | 20 |
| Bundesliga | Germany | 18 |
| Serie A | Italy | 20 |
| Ligue 1 | France | 18 |

**United States — the pyramid** — 437 clubs

| League | Tier | Country | Clubs |
|---|---|---|---|
| Major League Soccer | D1 · men | USA & Canada | 30 |
| USL Championship | D2 · men | United States | 25 |
| MLS Next Pro | D3 · men | United States | 30 |
| USL League One | D3 · men | United States | 17 |
| USL League Two | D4 · pre-professional | United States | 158 |
| National Premier Soccer League | D4 · amateur | United States | 57 |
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
  non-free, and they remain trademarks of their clubs. 874 of 1,041 clubs have
  one; the rest render as league-coloured dots.
- **Hand fixes** live in `data/overrides.json`, keyed by club id with a `note`
  explaining each one. They are merged last, so they survive regeneration.

### Clubs below the professional tiers

Most of the lower US pyramid is missing from Wikidata: **143 of the 1,041 clubs
have no Wikidata item at all**, and many that do have no home venue on it. Three
consequences are baked into the schema rather than hidden:

- **`id` is the club's identity, not `qid`.** It is the Wikidata QID where one
  exists and a synthetic slug (`npsl:fc-pride-elite`) where none does. `qid` and
  `wikidata` are null for those clubs. 34 clubs field a men's and a women's side
  in different leagues from one Wikidata item; those ids are qualified with the
  league (`Q3930989@usl2`) so each side is its own marker.
- **Rosters may carry `venue` and `city` hints** read from the league article.
  They are used only when Wikidata has no venue: the pipeline geocodes the
  ground, then the town, from Wikipedia — falling back to the matching Wikidata
  item's P625, since plenty of US town articles carry no `{{coord}}`.
- **`precision` says how exact each point is.** 872 clubs sit on their ground
  (`"venue"`); **169 sit on their town** (`"city"`) because their ground is not
  mapped anywhere. Those are labelled as approximate in the popup, are excluded
  from the shared-stadium grouping — two clubs on one town centroid are a
  geocoding artefact, not tenants of one stadium — and never claim a ground they
  cannot support.

WPSL and UPSL are absent: neither has a Wikipedia article listing current
members in a form that can be read reliably, and a guessed roster is worse than
an omitted league.

Regenerate with:

```sh
node scripts/build-data.mjs            # uses cached API responses in .cache/
node scripts/build-data.mjs --refresh  # refetch everything
node scripts/build-data.mjs --check    # verify only, don't rewrite clubs.geojson
```

The script fails if any club ends up without a coordinate, validates that every
league declares a known `group` whose allowed genders include the league's own,
rejects duplicate league keys, and prints a warning for every missing capacity
and every shared stadium.

### Refreshing for a new season

Rosters go stale twice a year: **early August**, when European promotion and
relegation settle, and **early February** for the calendar-year leagues (MLS,
the US lower tiers, Brazil, Argentina, K League, the Chinese Super League,
Scandinavia). The US summer leagues — USL League Two, NPSL, the W League — turn
over between February and May. Re-read each league's article, update
`data/rosters.json`, then run `node scripts/build-data.mjs --refresh` and
re-check the per-league counts.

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
