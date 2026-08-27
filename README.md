# World XI

Every club of 39 big leagues, plotted at its home stadium on an interactive 3D
globe — club crests on league-coloured markers, searchable, filterable, and
backed by a reproducible data pipeline.

**650 clubs across 39 leagues on five continents.**

**Top men's leagues** — 96 clubs

| League | Country | Clubs |
|---|---|---|
| Premier League | England | 20 |
| La Liga | Spain | 20 |
| Bundesliga | Germany | 18 |
| Serie A | Italy | 20 |
| Ligue 1 | France | 18 |

**More Europe — men** — 170 clubs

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

**Americas — men** — 98 clubs

| League | Country | Clubs |
|---|---|---|
| Major League Soccer | USA & Canada | 30 |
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

**Women** — 156 clubs

| League | Country | Clubs |
|---|---|---|
| Women's Super League | England | 12 |
| National Women's Soccer League | United States | 16 |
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
  you open its section in the legend and switch it on — otherwise 650 crests
  arrive at once and the globe turns to soup. Your choices are remembered
  between visits.
- **Search** any club or stadium (`/` focuses the box). Accents are optional:
  `besiktas` finds Beşiktaş, `bodo` finds Bodø/Glimt, and `bernabeu` finds Real
  Madrid by its ground. Picking a club whose league is hidden switches that
  league on and flies to it.
- **Numbers** lists the biggest and smallest grounds, every shared stadium, and
  average capacity per league; each row flies to the club. The figures cover all
  39 leagues regardless of what is filtered, so they stay put as you toggle —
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
at load. Crests are fetched per league, only for leagues actually switched on.

## Data

- **Rosters** (`data/rosters.json`) are hand-curated club QID lists per league.
  Wikidata's league-membership statements (P118) are far too stale to derive a
  season roster from, so membership is pinned per season by reading each
  league's Wikipedia season article — both the standings table and the
  stadiums-and-locations table, cross-checked against each other — and resolving
  club articles to QIDs via enwiki sitelinks.
- **Stadiums** come from Wikidata (CC0): home venue (P115), coordinates (P625),
  capacity (P1083).
- **Crests** are resolved from each club's English Wikipedia infobox (falling
  back to Wikidata P154) and hotlinked from `upload.wikimedia.org` at runtime.
  Image files are deliberately **not** committed: current club crests are mostly
  non-free, and they remain trademarks of their clubs.
- **Hand fixes** live in `data/overrides.json`, keyed by club QID with a `note`
  explaining each one — clubs whose Wikidata entry has no usable venue, which is
  most often a women's side, a newly promoted club, or a ground built too
  recently to have been mapped. They are merged last, so they survive
  regeneration.

Regenerate with:

```sh
node scripts/build-data.mjs            # uses cached API responses in .cache/
node scripts/build-data.mjs --refresh  # refetch everything
node scripts/build-data.mjs --check    # verify only, don't rewrite clubs.geojson
```

The script fails if any club ends up without a coordinate, validates that every
league declares a known `group` and that women's leagues are grouped as such,
and prints a warning for every missing capacity and every shared stadium.

### Refreshing for a new season

Rosters go stale twice a year: **early August**, when European promotion and
relegation settle, and **early February** for the calendar-year leagues (MLS,
Brazil, Argentina, K League, the Chinese Super League, Scandinavia). Re-read
each league's new season article, update `data/rosters.json`, then run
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
