# World XI

Every club of 182 leagues in 122 nations, plotted at its home stadium on an interactive 3D
globe — club crests on league-coloured markers, searchable, filterable, and
backed by a reproducible data pipeline.

**5,522 clubs across 182 leagues in 122 countries — including the whole United
States pyramid from MLS down through the open amateur tiers, and 1,634 NCAA
soccer programmes across Divisions I, II and III, men's and women's.**

**Top men's leagues** — 96 clubs

| League | Country | Clubs |
|---|---|---|
| Premier League | England | 20 |
| La Liga | Spain | 20 |
| Bundesliga | Germany | 18 |
| Serie A | Italy | 20 |
| Ligue 1 | France | 18 |

**United States — the pyramid** — 1,286 clubs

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
| United Premier Soccer League | amateur · men & women | United States | 607 |
| American Premier Soccer League | amateur · men | United States | 73 |
| Women's Premier Soccer League | pre-professional · women | United States | 171 |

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

**NCAA college soccer** — 1,634 programmes

| League | Country | Programmes |
|---|---|---|
| NCAA Division I — men | United States | 213 |
| NCAA Division I — women | United States | 349 |
| NCAA Division II — men | United States | 197 |
| NCAA Division II — women | United States | 254 |
| NCAA Division III — men | United States | 307 |
| NCAA Division III — women | United States | 314 |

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

- **Every nation's top flight is shown at first.** The lower tiers, college
  and amateur leagues wait behind one checkbox in the legend — otherwise five
  thousand crests arrive at once and the globe turns to soup. Ticking it lists
  them; each still has to be switched on. Your choices are remembered between
  visits.
- **Fly somewhere.** Search offers places as well as clubs — a continent, any
  nation, a US state, or a metro area like Greater London — and picking one
  frames it without touching your filters. The continent chips under the
  filters do the same, and picking a country in the dropdown flies there and
  switches its top flight on if nothing of it was showing.
- **Search** any club or stadium (`/` focuses the box). Accents are optional:
  `besiktas` finds Beşiktaş, `bodo` finds Bodø/Glimt, and `bernabeu` finds Real
  Madrid by its ground. Picking a club whose league is hidden switches that
  league on and flies to it.
- **Numbers** lists the biggest and smallest grounds, every shared stadium, and
  average capacity per league; each row flies to the club. The figures cover all
  182 leagues regardless of what is filtered, so they stay put as you toggle —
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
at load. Crests are fetched for the clubs in view, at zooms where a crest is
drawn at all, held to a budget the device sets (see below), and handed back
when the camera moves on or a league is switched off.

## Data

- **Rosters** (`data/rosters.json`) are pinned per league by reading that
  league's Wikipedia season article. Wikidata's own league-membership statements
  (P118) are far too stale to derive a season roster from. Two scripts do this,
  because the two halves of the dataset have opposite problems:
  `scripts/build-rosters-intl.mjs` resolves clubs to QIDs and lets Wikidata
  supply everything else, while `scripts/build-rosters.mjs` reads venue and city
  straight out of the table for the US amateur tiers, whose clubs are not in
  Wikidata at all. Which article each league comes from is recorded in
  `data/roster-sources.json`.
- **Stadiums** come from Wikidata (CC0): home venue (P115), coordinates (P625),
  capacity (P1083).
- **Crests** come from two places. Most are resolved from each club's English
  Wikipedia infobox (falling back to Wikidata P154) and hotlinked from
  `upload.wikimedia.org`. The lower US pyramid is not on Wikipedia at all, so
  448 crests are committed under `data/crests/` and addressed relative to the
  data file — see below. 4,660 of 5,522 clubs have one; the rest render as
  league-coloured dots. Crests remain the trademarks of their clubs.
- **Hand fixes** live in `data/overrides.json`, keyed by club id with a `note`
  explaining each one. They are merged last, so they survive regeneration. An
  override may also declare `source`, so a coordinate inherited from elsewhere
  keeps the licence it came with instead of being laundered into a generic
  "override" — three W League sides whose table gives no ground inherit it from
  the same club's men's entry in the same town, and say so.

### Reading a season article

`build-rosters-intl.mjs` takes a league key and its season article and returns
the clubs. Almost all of the work is in not returning the wrong ones, and each
guard below is there because the naive version got it wrong:

- **Only the current-teams section.** Sweeping every table on the page also
  collects the all-time-participants and past-champions lists, which put Gwardia
  Warsaw — dissolved in 1996 — in this season's Ekstraklasa.
- **But not "Team changes".** That heading matches any loose rule containing
  "team" and lists only the promoted and relegated sides, which returned 14
  clubs for a 24-club division.
- **Articles disagree about where the clubs live.** The Ekstraklasa has them
  under `Teams`; EFL League One has no such heading and goes straight to
  `Stadiums and locations`; the National League covers three divisions at once,
  so only the first matching subsection counts; the UAE Pro League and the
  Uzbekistan Super League have no teams section at all and their only per-club
  table is the kit-and-personnel one, which is the last-resort fallback.
- **A club is identified by what it has, not what it says it is.** A P31
  whitelist looked reasonable and was wrong inside one league: Legia Warsaw is
  typed `Q103229495` rather than the `Q476028` every other Polish club uses, so
  the whitelist silently dropped the champions. Clubs carry a league (P118) or a
  home venue (P115); cities and stadiums carry neither.
- **But people carry P118 as well.** The kit-and-personnel tables name a manager
  in every row, so the property test alone signed up Paulo Sousa, Slaviša
  Jokanović, Vladimir Ivić, Thievy Bifouma, Alireza Mansourian and Ricardo
  Sousa as football clubs. They only surfaced because each then failed the build
  for having no home ground — an accidental safety net, not a check. Humans
  (`P31 = Q5`) are now excluded outright.
- **The ground is read from the table too.** Wikidata's P115 is preferred, but
  it is missing for plenty of well-known clubs — AFC Fylde, Wealdstone,
  Worthing and Carrarese among them — and with nothing to fall back on the
  pipeline dropped them from the map entirely rather than placing them
  approximately. The Stadium and Location columns the article already prints
  cover 574 of the 686 clubs in these leagues. Reading them is rowspan-aware,
  so a ground shared by two clubs attaches to both.
- **Redirects are resolved first.** Wikidata matches sitelinks exactly, and
  league tables are full of redirects. This alone is the difference between 17
  and 18 clubs in Ligue 2.

A league is only as complete as English Wikipedia is: a club with no article has
no QID and cannot be placed this way. That is why a few leagues come in under
their real size — the Ghana Premier League and the Malaysia Super League most
visibly — rather than being padded out with guesses.

### Clubs below the professional tiers

Most of the lower US pyramid is missing from Wikidata, no NCAA programme has an
item of its own, and neither does most of the amateur pyramid:
**2,810 of the 5,522 clubs have no Wikidata item at all**, and many that do have no home venue on it. Three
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
- **`precision` says how exact each point is.** 3,172 of the 5,522 sit on their
  own ground (`"venue"`). 1,415 NCAA programmes sit on their campus (`"campus"`)
  — see below. 917 are placed on their town (`"city"`), 18 on the club's own map
  point (`"club"`) where Wikidata has that and nothing else: of the town-placed,
  open amateur tiers, where Wikipedia leaves the stadium column blank, and the
  other 14 are Ghanaian, Moroccan, Serbian,
  Iranian and Uzbek grounds that OpenStreetMap does not map and that
  English Wikipedia does not carry under a matching name. Both approximate
  kinds are labelled as such in the popup and excluded from the
  shared-stadium grouping, because two clubs on one town centroid are a
  geocoding artefact rather than tenants of one stadium. Every club in the US
  pyramid is on its own pitch, and the harness asserts that specifically.

### Crests Wikipedia does not have

164 clubs — almost all USL League Two, NPSL and USL W — had no crest anywhere in
Wikipedia or Wikidata. Only about one in eight has an English Wikipedia article,
and those that do carry no infobox image. `data/crest-sources.json` records
where each replacement came from and `scripts/fetch-crests.mjs` downloads them:

| source | crests |
|---|---|
| USL's own league-team pages | 80 |
| the men's side's crest, reused for the women's team | 21 |
| Wikipedia / Wikidata, name **and** country verified | 13 |
| the club's own website | 25 |

They are committed rather than hotlinked for a practical reason as much as a
licensing one: `deboxCrest()` needs pixel access to lift a solid background,
club sites do not send CORS headers, and a club-site logo is exactly the kind
that arrives as a white-backed JPEG. Fetching runs through a real browser, so
SVG, WebP and GIF sources all normalise to one 128px PNG without an image
library.

Three guards exist because the first pass got them wrong:

- **A name match is not enough.** "FC Olympia" found a Czech club and "Atlético
  Unión" one in Tenerife, both plausible on the name alone. Candidates are now
  checked against the league's country (P17).
- **The right site can still yield the wrong image.** Club sites tag their
  social buttons `logo` too, so Osner's FC was handed *Facebook's* mark.
  Filenames matching a social network are rejected, and one carrying the club's
  own name is preferred over its position in the markup.
- **The domain guess can find the wrong organisation.** `statesville.com` is the
  local newspaper and `santacruz.org` the tourism board; both mention soccer, so
  a content check passed. Those two are excluded by hand rather than shipped.

A wrong crest is worse than no crest, which is why the sheet gets looked at.

### Crests that render as a box

Most crests are transparent PNGs and sit on the globe cleanly. A handful are
JPEGs, or PNGs flattened onto a solid plate, and those render as an opaque
rectangle while everything around them blends — New England Revolution II being
the obvious one. `deboxCrest()` in `app.js` lifts a flat background back out at
load time, on the client, so nothing has to be re-hosted.

The interesting part is the three guards that decide when *not* to:

1. The entire 1px border must be opaque and at least 80% a single colour. A
   crest whose artwork genuinely bleeds to the edge (Blau-Weiß Linz, Kifisia)
   never enters the fill.
2. What survives must still hold together. Lifting a true background leaves the
   crest whole; eating through line art shatters it. If the largest surviving
   connected component is under half the remaining ink, the fill is undone —
   this is what rescues Orbit College and Como Women.
3. What survives must still be visible. Minneapolis City is a black crow and
   black lettering: legible on its white plate, all but invisible once the dark
   globe shows through. Where nearly all the surviving ink is dark, the plate is
   doing real work and is kept.

The fill only ever spreads inward from the border, so white enclosed *by* the
logo is safe. Measured over every crest in the dataset: 17 de-boxed, and the
other 750-odd untouched — including the 81 whose own artwork is more than half
white, which is also why a white backing plate was rejected as the fix.

### Crests that loaded and never painted

Two bugs in the frontend, both invisible until the map carried enough data to
hit them, and both found by asking the page for a screenshot rather than its
own bookkeeping:

- **A crest that arrives after its tile is laid out never paints.** MapLibre
  reloads a tile when an image it *depends on* changes, and an image that was
  missing at layout time is not a dependency. Every crest is missing at layout
  time, because they stream in after the tile. The code re-set the layer's
  `icon-image` expression to itself to force a re-layout, and that call is a
  no-op: `setLayoutProperty` deep-compares the old and new values and returns
  early when they match. Not one crest ever painted that way. They showed up
  when a filter change or a zoom past a tile boundary happened to reload the
  tile, which made the map look fine on a stroll and broken the moment
  everything was switched on. `refreshIcons()` now nudges `icon-padding`, a
  property with no visible effect on a layer whose collision detection is off,
  between two values — a real change, and one reload for a burst of crests.
- **Once the budget filled, it never emptied.** Eviction ran only when the
  resident count *exceeded* the budget, and a loader that stops at the budget
  never exceeds it. The first dense view with everything on filled the 900,
  and every view after it got plain dots for as long as the tab lived. Room is
  now made before loading, cold crests first, and the crests that get the
  budget in a view that holds more than it are the ones nearest the centre,
  not the first 900 in file order.

The budget itself is no longer one number. Each tile packs the crests it draws
into an atlas of its own, one texture that has to fit the GPU's maximum texture
size — 4096px on most phones and plenty of laptops, room for about 960 padded
128px crests and not one more; past that the upload fails and the tile draws
no icons at all. The ceiling is read from the WebGL context at boot, cut to 300
on a phone, halved if the context is ever lost, and scaled down below zoom 6.5,
where a crest is drawn at 43px or less and a dense view is soup whichever
crests are in it. The browser check now paints the crests as a solid colour and
counts pixels, forces a budget of 40 and moves the camera on, and fails if
either the painting or the eviction stops working.

One more that grew with the data: the nearest-club table was built for every
club at idle, ~210k great-circle pairs for the 650 clubs the map opened with.
At 5,522 clubs it is 15 million pairs and a second and a half of blocked main
thread on a desktop, several on a phone, a few seconds after every load. It is
now computed for one club when its card opens, under half a millisecond.

### Grounds from OpenStreetMap

High school pitches, university fields and municipal complexes are largely
absent from Wikidata and Wikipedia but present in OpenStreetMap.
`scripts/geocode-osm.mjs` resolves them against Nominatim and writes
`data/osm-venues.json`, which `build-data.mjs` reads as one more coordinate
source. **213 of the clubs are placed from that file.**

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

The automated passes above got 959 of the 1,039 clubs the dataset held at the
time onto their own ground. The remaining 80 — almost all USL League Two, NPSL and USL W sides playing on a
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

### The open amateur tiers, where the grounds are not recorded

UPSL, the APSL (formerly the Eastern Premier Soccer League) and the WPSL have
no season article. Their own league article carries a current-members table
instead — and, sitting right next to it, a *former* members table.
`scripts/build-rosters-amateur.mjs` picks the table by the heading above it and
then checks it for the column a former-members table has and a current one does
not ("Final season"), because adding folded clubs to the map is the kind of
error nothing downstream would catch.

Two bugs found while writing it, both of which produced plausible-looking data:

- Reading the first wikilink in a table *row* rather than in the club's own
  cell picks up the region, the conference or the city instead. 527 of 554 UPSL
  clubs appeared to be on Wikidata that way. The real figure is 32 — these are
  amateur sides, and almost none of them have an item.
- A conference banner is one `colspan` cell across the full width, which the
  rowspan expander spreads into every column — so the club column reads
  "Atlantic Conference". 37 conferences and divisions were being mapped as
  football clubs. A row whose filled cells all hold the same value is a banner.

**These clubs are the one part of the map that is mostly not venue-precise, and
that is a limit of the sources, not of the passes.** Of 851 placed, 228 sit on
a real ground; 623 sit on their town. 492 of those name no ground *anywhere* —
Wikipedia's stadium column is simply blank for most of UPSL and the WPSL — and
the remaining 131 name one that neither Wikidata, Wikipedia nor OpenStreetMap
can find. Every one is labelled approximate in the popup and excluded from
shared-ground grouping. Placing the rest means reading each club's own site,
and a good number of amateur sides do not publish a fixed ground at all.

### College programmes, which are not clubs

A university is not a football club, and the data is blunt about it: Wikidata
has an item for the *institution*, not for its soccer programme, so P115
("home venue") is empty for every one checked. Two programmes — the men's and
the women's — share a single institution, so claiming the university's QID as
the team's would be wrong on its face. `scripts/build-rosters-ncaa.mjs`
therefore gives each programme its own id, `ncaad1m:duke-university`.

Wikipedia's four programme lists carry a **Nickname** column, and that column
links to the programme's own article — "Albany Great Danes men's soccer". That
article is the real source: it carries the team's crest, its ground as a
wikilink, and often a capacity. Following it gets 803 of the 1,013 programmes a
crest that is actually the team's rather than a university wordmark, and names
a ground for 785 of them.

370 end up on that ground. 99 come from the stadium's own Wikipedia article,
where the infobox wikilink points at one that has coordinates. The other 271
come from searching Wikidata for the ground by name — safe only because the
campus is right there to bound it: a hit counts only within 40 km of it.
Georgia Southern's "Eagle Field" has no match near Statesboro, so it keeps its
campus pin rather than being placed on somebody else's.

The rest sit on the campus centroid from the institution's P625, with
`precision: "campus"` — labelled approximate in the popup and excluded from
shared-ground grouping, the same treatment the 12 town-placed clubs get. That
is a deliberate answer rather than a gap: a campus pin that says it is a campus
pin is honest, and better than a stadium name geocoded hopefully.

Ten institutions have no coordinate on Wikidata at all; five were recovered
from their Wikipedia article and five resolved by hand into
`data/campus-overrides.json`, each with its source.

**Division III has no list at all.** There is no Wikipedia list of D3 soccer
programmes the way there is for Divisions I and II; the two categories cover 77
programmes between them, not ~620; and the NCAA's own directory API has no
sport dimension (`memberList` accepts a `sportCode` and ignores it). So
`scripts/scan-d3-sponsorship.mjs` asks each school's own athletics site, from
the `athleticWebUrl` the directory gives, and writes the answer to
`data/ncaa-d3-sponsorship.json` so the scrape is reviewable rather than
implicit.

The trap there is worth recording: **the HTTP status of `/sports/mens-soccer`
is worthless.** These sites soft-404, and `/sports/quidditch` returns 200 on
every one tried. Checking status would have invented a men's and a women's
programme for all 424 schools. The homepage navigation is the real signal,
because it lists the sports the school actually fields; club slugs are excluded,
since an intramural side is not a programme. 387 of 424 sites could be read; the
37 behind bot protection are left out rather than guessed at, and the file
records them as `null` — which is not the same as "no team".

D3 gives an institution and nothing else — no nickname, so no programme article,
so no team crest and no ground. Those are campus pins by construction.

**A name match is not an identification.** The NCAA's official name is often
not a Wikipedia title, so unresolved names are searched for — and a top search
result will happily hand back a county, a list article, or a real university on
another continent. Three guards, each added after it caught something:

- the candidate must not be a list or topic article, and must share the
  institution's leading word — "Centenary University (New Jersey)" scored 2 of 3
  against "List of colleges and universities in New Jersey", because the state
  in the disambiguator carried the match;
- its Wikidata item must actually be an educational institution — "Catholic
  University" had matched the article "Catholic higher education", and "Franklin
  College" matched Franklin County, Indiana;
- and its coordinate must fall inside the state the NCAA records, checked
  against `data/us-state-bounds.json`. This is the one that caught **Heidelberg
  University resolving to the one in Germany and Manchester University (Indiana)
  to the University of Manchester in England.** `audit-data.mjs` re-checks it
  against the committed data.

**The other guard is distance from the campus.** A college ground
is rarely uniquely named — "Alumni Stadium", "Eagle Field", "Ranger Field" —
so a linked stadium article more than 40 km from its own campus is rejected and
the programme keeps its campus pin, and `audit-data.mjs` re-checks that
distance against the committed data. That check is what caught Delaware State
sitting on Boston College's Alumni Stadium, 946 km away, and through it a
latent bug in `geocodeByLabel`: it cached its accepted answer keyed on the
label alone, ignoring the reference point its own proximity guard used, so the
second club with a given ground name inherited the first one's coordinate. The
cache now holds the search candidates and applies the guard per club on the way
out.

### Clubs that no longer exist

`scripts/check-defunct.mjs` asks Wikidata for a dissolution date (P576 or
P2669) on every club in the dataset that has an item, rather than trusting a
roster to have aged out on its own.

Run across all 5,522 clubs it flags 13, and **none of them is defunct**. Every
one folded and came back — Galway United, Calcio Padova, AZ Alkmaar Vrouwen,
FC Utrecht Women, Whitecaps FC 2, Hornchurch, Central Coast Mariners Women,
Tianjin Jinmen Tiger — and Wikidata keeps both phases on a single item. Since
every roster here comes from a *current* season article, a club that is in the
data and carries an old dissolution date has by definition returned.

So the check reports the two cases separately and only exits non-zero for a
dissolution within the last two years, which is the window in which a stale
roster could plausibly still be carrying a club that is genuinely gone. A
permanently red check is one nobody reads.

Its reach is limited and the output says so: 2,735 of the 5,522 clubs have a
Wikidata item. For the other 2,810 — the amateur tiers and every college
programme — the guard is the extractors refusing a former-members table
instead.

### Two checks that exist because the failure was silent

`check-crests.mjs` verifies every crest the dataset points at. A dead URL is
worse than a missing one: a 404 falls back to the league-coloured dot, which
looks exactly like a club that never had a crest. Hibernian's crest was removed
from its Wikipedia article, the cached URL went stale, and a Scottish
Premiership side rendered as a plain dot for as long as nobody looked. Across
1,405 hotlinked URLs it is the only one. The script is single-threaded and
retries 429s with backoff, because the first ad-hoc version ran four workers at
120 ms, rate-limited itself, and reported 1,113 failures that were not real.

`check-defunct.mjs` asks Wikidata for a dissolution date (P576/P2669) on every
club. It reports rather than deletes, and the distinction matters: all eight
clubs it currently flags still exist. Hornchurch is in the 2026–27 National
League despite Wikidata recording it as dissolved in 2005, because the article
covers a club that folded and reformed under one item. What the check really
finds is a *conflict* between a current-season roster and Wikidata's history —
which is a thing to look at, not a thing to act on automatically.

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
node scripts/build-rosters-intl.mjs    # diff every non-US league against its season article
node scripts/build-rosters-intl.mjs --write
node scripts/fetch-crests.mjs          # download the crests Wikipedia does not carry
node scripts/check-crests.mjs          # verify every crest still resolves
node scripts/check-defunct.mjs         # clubs Wikidata says have dissolved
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

Every league's season article is now recorded in `data/roster-sources.json`,
including the top flights that used to be pinned by hand — `node
scripts/build-rosters-intl.mjs` diffs all of them and `--write` applies. Eight
clubs still appear in two tiers of one country, which `npm run audit` prints
every run: those leagues' top flights are pinned to an older season than the
tier below them (Scotland, Belgium, Czechia, Greece), or are a reserve side
whose Wikidata item is the parent club's. Both are roster work, not code.


Rosters go stale twice a year: **early August**, when European promotion and
relegation settle, and **early February** for the calendar-year leagues (MLS,
the US lower tiers, Brazil, Argentina, K League, the Chinese Super League,
Scandinavia). The US summer leagues — USL League Two, NPSL, the W League — turn
over between February and May.

`data/roster-sources.json` records the exact season article each of the 44
article-driven leagues was read from, so the first step is to check those titles
against the new season rather than trying to remember which is which.

Four scripts build rosters, and which one a league needs depends on what
Wikipedia publishes for it. Each prints a diff first and only writes with
`--write`, so read the diff every time:

| script | covers |
|---|---|
| `build-rosters-intl.mjs` | every league with a season article — most of the world |
| `build-rosters.mjs` | the professional US pyramid, whose season articles are incomplete |
| `build-rosters-amateur.mjs` | UPSL, APSL, WPSL, UWS, MWPL, GCPL — league articles with a current-members table |
| `build-rosters-ncaa.mjs` | the college programmes |

The NCAA path has a step before it: Division III has no programme list, so
`scan-d3-sponsorship.mjs` reads each school's athletics-site navigation and
`scan-d3-conferences.mjs` fills in the schools whose site refuses a read, from
their conference's sponsorship table. Re-run those when the season turns over,
not on every build — they are slow and mostly unchanged year to year.

Then rebuild and check:

```sh
node scripts/build-data.mjs --refresh   # --refresh ignores the cached SPARQL
npm run audit                           # data invariants; must report no issues
npm run check-defunct                   # a club that folded and came back is fine
npm run check-browser                   # the headless browser suite, crest painting included
```

Re-check the per-league counts against the season articles, then mirror
`index.html`, `app.js`, `styles.css` and `data/` into the lab copy per the
procedure at the top of this file.

**What to watch.** A count that drops is the signal that matters: a league whose
article was restructured yields fewer clubs rather than failing. `check-defunct`
separates a club that folded and came back from one that folded and stayed gone
— only the latter should ever be dropped. And every silent bug this project has
shipped was one where a lookup that *could not tell* got recorded as a definite
"no", so if a scan reports a school or club as absent, check that it actually
read the page before believing it.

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
