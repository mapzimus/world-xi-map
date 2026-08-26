# World XI

Every club of 24 big leagues, plotted at its home stadium on an interactive
3D globe — club crests on league-colored markers, filterable per league.

**Leagues (432 clubs)**

| League | Country | Season | Clubs |
|---|---|---|---|
| Premier League | England | 2025–26 | 20 |
| La Liga | Spain | 2025–26 | 20 |
| Bundesliga | Germany | 2025–26 | 18 |
| Serie A | Italy | 2025–26 | 20 |
| Ligue 1 | France | 2025–26 | 18 |
| EFL Championship | England | 2025–26 | 24 |
| Eredivisie | Netherlands | 2025–26 | 18 |
| Primeira Liga | Portugal | 2025–26 | 18 |
| Scottish Premiership | Scotland | 2025–26 | 12 |
| Belgian Pro League | Belgium | 2025–26 | 16 |
| Süper Lig | Türkiye | 2025–26 | 18 |
| Major League Soccer | USA & Canada | 2026 | 30 |
| Liga MX | Mexico | 2025–26 | 18 |
| Brasileirão Série A | Brazil | 2026 | 20 |
| Primera División | Argentina | 2026 | 30 |
| Saudi Pro League | Saudi Arabia | 2025–26 | 18 |
| J1 League | Japan | 2026–27 | 20 |
| K League 1 | South Korea | 2026 | 12 |
| Women's Super League | England | 2025–26 | 12 |
| National Women's Soccer League | United States | 2026 | 16 |
| Liga F | Spain | 2025–26 | 16 |
| Frauen-Bundesliga | Germany | 2025–26 | 14 |
| Serie A Femminile | Italy | 2025–26 | 12 |
| Première Ligue | France | 2025–26 | 12 |

Rosters were cross-checked against each league's Wikipedia season article
(club QIDs resolved from the articles' team links).

## How it works

Plain HTML/CSS/JS, no build step. [MapLibre GL JS](https://maplibre.org/)
(vendored, see `vendor/README.md`) renders the globe over the
[OpenFreeMap](https://openfreemap.org/) dark basemap. Clubs live in
`data/clubs.geojson`; each is a league-colored circle at world zoom that
resolves into the club crest as you zoom in. Clicking a marker opens a card
with stadium, capacity, and a Wikidata link; shared grounds (San Siro, the
Stadio Olimpico, the Emirates) show every tenant in one card.

## Data

- **Rosters** (`data/rosters.json`) are hand-curated club QID lists per
  league. Wikidata's league-membership statements (P118) are too stale to
  derive a season roster from, and the 2025–26 season items carry no
  participant lists — so membership is pinned by hand and everything else is
  looked up.
- **Stadiums** come from Wikidata (CC0): home venue (P115), coordinates
  (P625), capacity (P1083).
- **Crests** are resolved from each club's English Wikipedia article infobox
  (falling back to Wikidata P154) and hotlinked from `upload.wikimedia.org`
  at runtime — image files are deliberately **not** committed to this repo,
  since current club crests are mostly non-free. Crests remain trademarks of
  their clubs.
- **Hand fixes** live in `data/overrides.json`, keyed by club QID with a
  `note` explaining each one; they are merged last so they survive
  regeneration.

Regenerate with:

```sh
node scripts/build-data.mjs            # uses cached SPARQL/API responses in .cache/
node scripts/build-data.mjs --refresh  # refetch everything
node scripts/build-data.mjs --check    # verify only, don't rewrite clubs.geojson
```

The script hard-fails if any club ends up without a coordinate and warns on
missing capacities, out-of-country coordinates, and shared stadium points.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000/
```

(A server is needed — `fetch()` of the GeoJSON doesn't work from `file://`.)

## Deploy

Pushes to `main` deploy to GitHub Pages via `.github/workflows/pages.yml`.
One-time setup: in the repo settings, under **Pages**, set the source to
**GitHub Actions**.
