"use strict";

const DATA_URL = "./data/clubs.geojson";
const CREST_SIZE = 128; // px, matches the thumbnails baked into clubs.geojson
const STORE_KEY = "worldxi.v3"; // key name kept; the payload carries its own v
const FALLBACK_TOP = ["epl", "laliga", "bundesliga", "seriea", "ligue1"];
// Only used if a stale clubs.geojson arrives with no metadata.groups; the
// pipeline is the source of truth. Kept in step with GROUPS in build-data.mjs.
const FALLBACK_GROUPS = [
  { key: "top", label: "Start here — the big five" },
  { key: "england", label: "England" },
  { key: "eu", label: "Europe" },
  { key: "usa", label: "United States & Canada" },
  { key: "ncaa", label: "NCAA college soccer" },
  { key: "americas", label: "Latin America" },
  { key: "asia", label: "Asia & Pacific" },
  { key: "africa", label: "Africa" },
];
const OTHER_GROUP = { key: "other", label: "Everything else" };

const REDUCED_MOTION = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/* ---------------------------------------------------------------- helpers */

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const httpsOnly = (url) => (/^https:\/\//.test(String(url ?? "")) ? String(url) : null);

// Crests are either an absolute https URL (hotlinked from Wikimedia) or a path
// relative to the data file, for the ones committed alongside it. Resolving
// against DATA_URL rather than the page keeps the hosted copy working, where
// the page lives at /lab/world-xi/ but the data is addressed absolutely.
const crestUrl = (crest) => {
  const v = String(crest ?? "");
  if (!v) return null;
  if (/^https:\/\//.test(v)) return v;
  if (/^(?:[a-z]+:|\/\/)/i.test(v)) return null;      // no http:, data:, javascript:
  try { return new URL(v, new URL(DATA_URL, location.href)).href; } catch { return null; }
};

// NFD strips the combining marks; the map covers letters that do not decompose
// (ø, ł, đ, ß …) which the Scandinavian and central-European leagues need.
const FOLD = { "ø": "o", "œ": "oe", "æ": "ae", "ł": "l", "đ": "d", "ð": "d", "þ": "th", "ß": "ss", "ı": "i", "’": "'", "–": "-", "—": "-" };
const fold = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[øœæłđðþßı’–—]/g, (c) => FOLD[c] ?? c);

function ordinal(n) {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

const R_KM = 6371.0088;
const rad = (d) => (d * Math.PI) / 180;
function haversineKm(a, b) {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}
const fmtKm = (km) => (km < 100 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`);
const fmtNum = (n) => Number(n).toLocaleString("en-US");
const coordKey = (coords) => coords.join(","); // pipeline rounds to 5 dp

// localStorage can throw on the property access itself under hardened settings
const store = (() => {
  let mem = null;
  return {
    read() {
      try { return JSON.parse(localStorage.getItem(STORE_KEY) ?? "null"); }
      catch { return mem; }
    },
    write(value) {
      mem = value;
      try { localStorage.setItem(STORE_KEY, JSON.stringify(value)); } catch { /* session-only */ }
    },
  };
})();

/* ------------------------------------------------------------------ state */

// Three filters, two of which reach the map. `activeLeagues` is what the user
// switched on; `gender` and `country` are facets that narrow both the list and
// the globe, so what the legend shows is always what the globe draws. `query`
// is transient typing and narrows the list only — it would be a nasty surprise
// for the map to empty out while you were still spelling a word.
const state = {
  activeLeagues: new Set(), collapsed: new Set(), selectedId: null,
  gender: "all", country: "", query: "", tiers: "top",
};

let leagues = [];
let groups = [];
let countries = [];
let places = [];
let allFeatures = [];
const byId = new Map();
const byCoord = new Map();
const featuresByLeague = new Map();
let searchIndex = [];
let ranks = new Map();
let stats = null;
let popup = null;
let popupIds = [];

/* -------------------------------------------------------------------- map */

let map;
try {
  map = new maplibregl.Map({
    container: "map",
    center: [10, 30],
    zoom: 1.5,
    minZoom: 1.05,
    maxZoom: 15,
    attributionControl: false,
    style: "https://tiles.openfreemap.org/styles/dark",
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
  map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
} catch (err) {
  console.error(err);
  document.body.classList.add("map-failed");
}

const readout = document.getElementById("readout");
const setReadout = (text) => { if (readout) readout.textContent = text; };

// Two elements, deliberately: `legendPanel` is the sheet the mobile bar opens
// and closes, `legendEl` is the list inside it that buildLegend() rewrites.
const legendPanel = document.getElementById("legend");
const legendEl = document.getElementById("legend-list");
const countrySelect = document.getElementById("country-filter");
const tierToggle = document.getElementById("tier-filter");
const listFilter = document.getElementById("league-filter");
const facetSummary = document.getElementById("facet-summary");
const statsEl = document.getElementById("stats");
const statsBody = document.getElementById("stats-body");
const statsToggle = document.getElementById("stats-toggle");
const searchInput = document.getElementById("club-search");
const searchResults = document.getElementById("search-results");
const searchClear = document.getElementById("search-clear");
const sheetCount = document.getElementById("sheet-count");

/* ----------------------------------------------------------------- crests */

// Drawn arithmetically rather than on a canvas, because reading a canvas back
// is exactly what browser fingerprinting defences block — Brave's shield,
// Firefox's resistFingerprinting, a number of privacy extensions. getImageData
// then throws a SecurityError, and since these fallback dots are registered
// before the club source and layers are added, the throw took the whole map
// down with it: the globe still drew, the legend still built, and not one club
// ever appeared. A circle needs no canvas, so this asks for nothing that can be
// refused.
const DOT = 48, DOT_R = 20, DOT_RING = 2, RING_RGB = [240, 236, 223]; // #f0ecdf

function parseRgb(color) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(color).trim());
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const short = /^#?([0-9a-f]{3})$/i.exec(String(color).trim());
  if (short) return [...short[1]].map((h) => parseInt(h + h, 16));
  return [136, 136, 136];
}

function circleImage(color) {
  const [r, g, b] = parseRgb(color);
  const px = new Uint8ClampedArray(DOT * DOT * 4);
  const c = (DOT - 1) / 2;
  const outer = DOT_R + DOT_RING, inner = DOT_R - DOT_RING;
  for (let y = 0; y < DOT; y++) {
    for (let x = 0; x < DOT; x++) {
      const d = Math.hypot(x - c, y - c);
      // one-pixel feather on each edge, so the dot is not visibly stair-stepped
      const alpha = Math.min(1, Math.max(0, outer + 0.5 - d));
      if (alpha <= 0) continue;
      const ring = Math.min(1, Math.max(0, d - (inner - 0.5)));
      const i = (y * DOT + x) * 4;
      px[i]     = r + (RING_RGB[0] - r) * ring;
      px[i + 1] = g + (RING_RGB[1] - g) * ring;
      px[i + 2] = b + (RING_RGB[2] - b) * ring;
      px[i + 3] = alpha * 255;
    }
  }
  return { width: DOT, height: DOT, data: px };
}

// A handful of crests are stored as JPEGs, or as PNGs flattened onto a solid
// background. Left alone they render as an opaque rectangle sitting on the
// globe while every other crest blends into it — New England Revolution II is
// the obvious one. Where the border is a single flat colour we can lift it back
// out, so the crest reads the same as the transparent ones.
//
// The guards matter more than the fill. A crest is only de-boxed when its
// entire 1px border is opaque AND overwhelmingly one colour, and the fill only
// spreads through pixels matching that colour — so a logo that genuinely bleeds
// to its edge (Blau-Weiß Linz) is left alone, and a crest whose own artwork is
// mostly white (QPR's hoops, Galatasaray) is never touched, because its border
// is transparent and it never enters this path at all.
const BOX_TOLERANCE = 26;     // per-channel distance still counted as background
const BOX_BORDER_PURITY = 0.8; // share of the opaque border that must be one colour

function deboxCrest(img) {
  const { width: w, height: h, data: d } = img;
  if (w < 8 || h < 8) return img;
  const at = (x, y) => (y * w + x) * 4;

  const border = [];
  for (let x = 0; x < w; x++) { border.push(at(x, 0)); border.push(at(x, h - 1)); }
  for (let y = 1; y < h - 1; y++) { border.push(at(0, y)); border.push(at(w - 1, y)); }
  const opaque = border.filter((o) => d[o + 3] > 240);
  if (opaque.length / border.length < 0.9) return img;   // already blends

  // Modal border colour, quantised so anti-aliasing does not split the vote.
  const bucket = new Map();
  for (const o of opaque) {
    const k = `${d[o] >> 5},${d[o + 1] >> 5},${d[o + 2] >> 5}`;
    bucket.set(k, (bucket.get(k) ?? 0) + 1);
  }
  const top = [...bucket.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const inTop = opaque.filter((o) => `${d[o] >> 5},${d[o + 1] >> 5},${d[o + 2] >> 5}` === top);
  if (inTop.length / opaque.length < BOX_BORDER_PURITY) return img;  // busy edge, not a flat plate
  const bg = [0, 1, 2].map((c) => Math.round(inTop.reduce((s, o) => s + d[o + c], 0) / inTop.length));

  const matches = (o) =>
    Math.abs(d[o] - bg[0]) <= BOX_TOLERANCE &&
    Math.abs(d[o + 1] - bg[1]) <= BOX_TOLERANCE &&
    Math.abs(d[o + 2] - bg[2]) <= BOX_TOLERANCE;

  // Flood from the border only: a white letter enclosed by the logo keeps its
  // white, because the fill cannot reach it. Only alpha is touched, so undoing
  // a fill that turns out to have eaten the logo means restoring that one plane.
  const alpha0 = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) alpha0[i] = d[i * 4 + 3];
  const restore = () => { for (let i = 0; i < w * h; i++) d[i * 4 + 3] = alpha0[i]; return img; };
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (const o of border) { const i = o / 4; if (!seen[i] && matches(o)) { seen[i] = 1; stack.push(i); } }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w, y = (i / w) | 0;
    d[i * 4 + 3] = 0;
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const ni = ny * w + nx;
      if (seen[ni]) continue;
      if (!matches(ni * 4)) continue;
      seen[ni] = 1;
      stack.push(ni);
    }
  }

  // A flat plate behind a logo and the white *inside* a piece of line art look
  // identical to the flood: Minneapolis City's crow and Orbit College's badge
  // are drawn as dark strokes over white that reaches the edge, so lifting the
  // background lifts the artwork with it and leaves a scatter of specks.
  //
  // What separates the two cases is what survives. Removing a true background
  // leaves the crest whole — one dominant mass of ink. Eating through line art
  // shatters it. So measure the largest surviving connected component: if the
  // ink no longer holds together, this was not a background, and the original
  // (boxed, but legible) crest is the better answer.
  const alive = (i) => d[i * 4 + 3] > 128;
  let remaining = 0;
  for (let i = 0; i < w * h; i++) if (alive(i)) remaining++;
  if (remaining < w * h * 0.02) return restore();
  const comp = new Uint8Array(w * h);
  let largest = 0;
  for (let i0 = 0; i0 < w * h; i0++) {
    if (comp[i0] || !alive(i0)) continue;
    let size = 0;
    const q = [i0];
    comp[i0] = 1;
    while (q.length) {
      const i = q.pop();
      size++;
      const x = i % w, y = (i / w) | 0;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (comp[ni] || !alive(ni)) continue;
        comp[ni] = 1;
        q.push(ni);
      }
    }
    if (size > largest) largest = size;
  }
  if (largest / remaining < 0.5) return restore();

  // Some crests are drawn *for* their white plate: Minneapolis City is a black
  // crow and black lettering, legible on white and all but invisible once the
  // white is gone and the dark globe shows through. Where nearly all the
  // surviving ink is dark, the plate is doing real work — keep it.
  let dark = 0;
  for (let i = 0; i < w * h; i++) {
    if (!alive(i)) continue;
    const o = i * 4;
    if (0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2] < 70) dark++;
  }
  if (dark / remaining > 0.85) return restore();

  // Anti-aliased edges leave a halo of part-background pixels the flood cannot
  // claim. Fade any surviving pixel that still sits close to the background and
  // touches a hole, so the silhouette does not come out with a hard fringe.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, o = i * 4;
      if (seen[i] || d[o + 3] === 0) continue;
      const near = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]
        .some(([nx, ny]) => nx >= 0 && ny >= 0 && nx < w && ny < h && seen[ny * w + nx]);
      if (!near) continue;
      const dist = Math.max(Math.abs(d[o] - bg[0]), Math.abs(d[o + 1] - bg[1]), Math.abs(d[o + 2] - bg[2]));
      if (dist < BOX_TOLERANCE * 2) d[o + 3] = Math.round(d[o + 3] * (dist / (BOX_TOLERANCE * 2)));
    }
  }
  return img;
}

// Crest thumbnails arrive around 250px on their long edge. Left alone that is
// ~4x the texture memory they need and renders the icons at roughly twice the
// intended size, because icon-size is expressed as a fraction of CREST_SIZE.
// Normalising the long edge to CREST_SIZE fixes both.
function fitCrest(source) {
  const w = source.width, h = source.height;
  const scale = Math.min(1, CREST_SIZE / Math.max(w, h));
  // deboxCrest reads pixels, so it needs ImageData — and what map.loadImage
  // hands back is an ImageBitmap, which has width and height but no `data`.
  // Returning it unscaled therefore threw on `d[o + 3]` for every crest already
  // at or under CREST_SIZE, and the caller's catch turned that into a silent
  // fallback dot. Every one of the 448 crests committed under data/crests is
  // exactly 128px on its long edge, so not one of them has ever rendered.
  // An image that needs no resizing still has to be read into a canvas.
  if (scale === 1 && source.data) return deboxCrest(source);
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(source, 0, 0, cw, ch);
  return deboxCrest(g.getImageData(0, 0, cw, ch));
}

// Symbol tiles resolve their icons when they are laid out, and MapLibre only
// reloads a tile for an image it recorded as a dependency — and an image that
// was missing at layout time never becomes one. Every crest is missing at
// layout time, because they stream in after the tile, so a crest arriving
// changes nothing on screen by itself. Re-setting the icon-image expression to
// itself was meant to force the re-layout, and never did: setLayoutProperty
// deep-compares old and new and returns early when they match. Not one crest
// ever painted that way; they showed only when a filter change or a zoom past
// a tile boundary happened to reload the tile, which is why the map looked
// fine on a stroll and broken under load.
//
// Nudging a layout property that has no visible effect is a real change.
// icon-padding feeds collision detection only, and both collision switches
// are off for this layer. Trailing-throttled, because each reload re-lays out
// every tile of the source: a burst of arriving crests costs one reload.
const ICON_REFRESH_MS = 400;
let refreshTimer = null;
let paddingFlip = false;
function refreshIcons() {
  if (refreshTimer || !map?.getLayer("clubs")) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (!map?.getLayer("clubs")) return;
    paddingFlip = !paddingFlip;
    map.setLayoutProperty("clubs", "icon-padding", paddingFlip ? 2.001 : 2);
  }, ICON_REFRESH_MS);
}

// Crests are the expensive thing on this map: each is a 128px RGBA texture, so
// the 4,660 clubs that have one are 305 MB of pixels if they are all resident.
// Residency used to follow the *leagues switched on*, which meant ticking
// "include lower tiers" and pressing All loaded every one of them — on a phone
// that is a dead tab, and on a desktop it is enough texture to lose the WebGL
// context. Worse, `icon-opacity` fades crests out entirely below zoom 3, so at
// the opening view all of that was loaded to draw nothing at all.
//
// So residency follows the *viewport* instead: only clubs on screen, only at a
// zoom where crests are actually drawn, and never more than the budget at
// once. That bounds texture memory by screen area rather than by how much data
// the map carries, which is what makes "switch everything on" survivable.
//
// The budget is not one number. Every tile packs the crests it draws into an
// atlas of its own — one texture, which has to fit the GPU's maximum texture
// size. That is 4096px on most phones and plenty of laptops: room for about
// 960 padded 128px crests and not one more, and past it the upload fails and
// the tile draws no icons at all. And below zoom 5 a crest is drawn at 43px or
// less, so a dense view there is a soup whichever crests are in it; a smaller
// budget costs nothing visible and keeps the atlases small exactly where the
// tiles are largest.
const CREST_BUDGET = 900;          // ≈59 MB of texture, well clear of any desktop limit
const CREST_BUDGET_PHONE = 300;    // a third of that where memory is the constraint
const CREST_MIN_ZOOM = 3;          // matches where icon-opacity starts fading in
const CREST_MARGIN = 0.25;         // load a little beyond the edge so panning is smooth

const resident = new Map();        // club id -> recency tick, for images actually added
const inFlight = new Set();
const crestFailures = [];
let crestTick = 0;
let syncTimer = null;
let budgetCeiling = CREST_BUDGET;  // settled once the map exists; halved on context loss
let budgetOverride = null;         // the browser check sets this to force eviction

// Decided once the map exists, from the device rather than from a constant.
function settleBudget() {
  let cap = CREST_BUDGET;
  const phone = (window.matchMedia?.("(hover: none)").matches ?? false)
    || Math.min(window.innerWidth, window.innerHeight) < 600;
  const mem = navigator.deviceMemory;   // Chromium only; undefined elsewhere
  if (phone || (mem && mem <= 4)) cap = CREST_BUDGET_PHONE;
  try {
    // Asking the canvas for the context MapLibre already made hands back that
    // same context; the wrong kind returns null and disturbs nothing.
    const canvas = map.getCanvas();
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    const maxTex = gl?.getParameter(gl.MAX_TEXTURE_SIZE);
    // each icon is padded by a pixel on every side in the atlas; keep a fifth
    // in hand for the packer's slack and the league dots that share it
    if (maxTex) cap = Math.min(cap, Math.floor(((maxTex / (CREST_SIZE + 2)) ** 2) * 0.8));
  } catch { /* keep the default */ }
  budgetCeiling = Math.max(50, cap);
}

function crestBudget() {
  if (budgetOverride != null) return budgetOverride;
  const z = map?.getZoom() ?? 0;
  const share = z < 5 ? 1 / 3 : z < 6.5 ? 2 / 3 : 1;
  return Math.max(50, Math.round(budgetCeiling * share));
}

function crestsWanted(budget) {
  if (!map || map.getZoom() < CREST_MIN_ZOOM) return [];
  let b, c;
  try { b = map.getBounds(); c = map.getCenter().wrap(); } catch { return []; }
  const padLng = (b.getEast() - b.getWest()) * CREST_MARGIN;
  const padLat = (b.getNorth() - b.getSouth()) * CREST_MARGIN;
  const w = b.getWest() - padLng, e = b.getEast() + padLng;
  const so = b.getSouth() - padLat, n = b.getNorth() + padLat;
  const on = new Set(visibleLeagues().map((l) => l.key));
  const cosLat = Math.cos(rad(c.lat));
  const out = [];
  for (const f of allFeatures) {
    const p = f.properties;
    if (!p.crest || !on.has(p.leagueKey)) continue;
    const [lng, lat] = f.geometry.coordinates;
    if (lat < so || lat > n) continue;
    // A globe can show more than 360° of longitude at low zoom; when the bounds
    // wrap, longitude cannot exclude anything.
    if (e - w < 360 && (lng < w || lng > e)) continue;
    let dx = lng - c.lng;
    if (dx > 180) dx -= 360; else if (dx < -180) dx += 360;
    dx *= cosLat;
    const dy = lat - c.lat;
    out.push({ f, d: dx * dx + dy * dy });
  }
  // Nearest the centre first. When the view holds more crests than the budget,
  // the ones that get it are the ones under the user's eye — not whichever
  // leagues happen to come first in the file, which is what "the first N
  // features" amounted to.
  out.sort((a, b) => a.d - b.d);
  return out.slice(0, budget).map((o) => o.f);
}

function dropCrest(id) {
  const key = `club-${id}`;
  const had = resident.delete(id);
  if (map?.hasImage(key)) { try { map.removeImage(key); } catch { /* already gone */ } }
  return had;
}

// Called on every camera move and whenever the filters change. Debounced: a
// drag fires moveend once, but a zoom animation fires plenty.
function syncCrests() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runCrestSync, 120);
}

let syncing = false;
let syncAgain = false;
async function runCrestSync() {
  if (!map) return;
  // One run at a time. Two of these interleaving would each measure the same
  // room and, between them, load twice the budget.
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    const budget = crestBudget();
    const want = crestsWanted(budget);
    crestTick += 1;
    const keep = new Set();
    for (const f of want) {
      const { id } = f.properties;
      keep.add(id);
      if (resident.has(id)) resident.set(id, crestTick);
    }
    const missing = want.filter((f) => !resident.has(f.properties.id) && !inFlight.has(f.properties.id));

    // Make room *before* loading. Eviction used to run only once the budget
    // was exceeded — which a loader that never exceeds it never triggered. So
    // the first dense view filled the budget, and every view after it got
    // plain dots for as long as the tab lived. Cold means off screen, oldest
    // first: the crest under the cursor is never the one that flickers away.
    const over = resident.size + inFlight.size + missing.length - budget;
    if (over > 0) {
      const cold = [...resident.entries()].filter(([id]) => !keep.has(id)).sort((a, b) => a[1] - b[1]);
      let dropped = 0;
      for (const [id] of cold.slice(0, over)) if (dropCrest(id)) dropped++;
      if (dropped) refreshIcons();
    }
    const room = budget - resident.size - inFlight.size;
    const queue = missing.slice(0, Math.max(0, room));
    if (!queue.length) return;

    const worker = async () => {
      for (;;) {
        const f = queue.shift();
        if (!f) return;
        const { id } = f.properties;
        const url = crestUrl(f.properties.crest);
        if (!url || resident.has(id)) continue;
        inFlight.add(id);
        try {
          const img = await map.loadImage(url);
          // the league may have been switched off, or the camera moved away,
          // while this was in flight
          if (visibleLeagues().some((l) => l.key === f.properties.leagueKey)) {
            if (!map.hasImage(`club-${id}`)) map.addImage(`club-${id}`, fitCrest(img.data));
            resident.set(id, crestTick);
            refreshIcons();   // throttled: paints what has arrived so far, not the batch at its end
          }
        } catch (err) {
          // The colored dot is a fine fallback for a crest that will not load,
          // but swallowing the reason is how a decode bug hid 448 crests. Count
          // them so the browser check can insist the number stays zero.
          crestFailures.push(`${id}: ${String(err).slice(0, 120)}`);
        } finally { inFlight.delete(id); }
      }
    };
    await Promise.allSettled(Array.from({ length: 6 }, worker));
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; syncCrests(); }
  }
}

// Switching a league off hands its textures back at once rather than waiting
// for the budget to notice.
function releaseCrests(leagueKey) {
  if (!map) return;
  let dropped = 0;
  for (const f of featuresByLeague.get(leagueKey) ?? []) if (dropCrest(f.properties.id)) dropped++;
  if (dropped) refreshIcons();
}

/* ----------------------------------------------------------------- filter */

// Every league carries exactly one gender and one country, so a facet is a
// predicate over leagues rather than over 4,182 features — which is why the
// club counts below can come straight from the metadata and still be exact.
function matchesFacets(lg) {
  if (state.tiers !== "all" && !lg.topFlight) return false;
  if (state.gender !== "all" && lg.gender !== state.gender) return false;
  if (state.country && lg.country !== state.country) return false;
  return true;
}

// What the globe draws: switched on AND surviving the facets. A league hidden
// by a facet keeps its own on/off state, so clearing the facet brings it back
// exactly as the user left it.
function visibleLeagues() {
  return leagues.filter((l) => state.activeLeagues.has(l.key) && matchesFacets(l));
}

const leagueFilter = () =>
  ["in", ["get", "leagueKey"], ["literal", visibleLeagues().map((l) => l.key)]];

function applyFilter() {
  const shown = new Set(visibleLeagues().map((l) => l.key));
  if (map?.getLayer("clubs")) {
    map.setFilter("clubs-ring", leagueFilter());
    map.setFilter("clubs", leagueFilter());

    // a popup whose clubs are all hidden no longer describes anything on screen
    if (popup && popupIds.length) {
      const stillShown = popupIds.some((q) => shown.has(byId.get(q)?.properties.leagueKey));
      if (!stillShown) closePopup();
    }
  }
  updateShownCount();
}

function shownClubCount() {
  return visibleLeagues().reduce((n, l) => n + l.count, 0);
}

// The facets are the one piece of state that can empty the globe without the
// user having switched anything off, so they have to be legible from the
// readout alone — otherwise "no clubs" reads as a bug rather than a filter.
function facetWords() {
  const bits = [];
  if (state.gender !== "all") bits.push(state.gender === "women" ? "women's" : "men's");
  if (state.country) bits.push(state.country);
  return bits;
}

function updateShownCount() {
  const n = shownClubCount();
  const on = visibleLeagues().length;
  if (sheetCount) sheetCount.textContent = String(on);
  const words = facetWords();
  const suffix = words.length ? ` · ${words.join(" · ")}` : "";
  if (n) setReadout(`${fmtNum(n)} clubs shown${suffix}`);
  else if (words.length && state.activeLeagues.size) setReadout(`Nothing matches ${words.join(" + ")} — clear a filter`);
  else setReadout("No leagues shown — pick one from the list");
  const reset = document.getElementById("legend-reset");
  if (reset) reset.hidden = state.activeLeagues.size > 0;
}

/* ----------------------------------------------------------------- legend */

// clubs.geojson is a committed artifact and can lag app.js, so never trust it
// to carry grouping — fall back to the built-in list and bucket by gender.
function normalizeGroups(meta) {
  const gs = Array.isArray(meta.groups) && meta.groups.length ? meta.groups : FALLBACK_GROUPS;
  const known = new Set(gs.map((g) => g.key));
  // A league whose group this build has never heard of still has to be listed.
  // Bucketing it by gender used to hide that; a visible "Everything else"
  // section says plainly that something arrived the frontend does not know.
  const orphans = meta.leagues.filter((lg) => !lg.group || !known.has(lg.group));
  for (const lg of orphans) lg.group = OTHER_GROUP.key;
  return orphans.length ? [...gs, OTHER_GROUP] : gs;
}

function defaultOn() {
  // The opening view is every nation's top flight; the lower tiers, college
  // and amateur leagues wait behind the tiers toggle.
  const top = leagues.filter((l) => l.topFlight).map((l) => l.key);
  return top.length ? top : FALLBACK_TOP;
}

let persistTimer = null;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    store.write({
      v: 4, on: [...state.activeLeagues], collapsed: [...state.collapsed],
      gender: state.gender, country: state.country, tiers: state.tiers,
    });
  }, 250);
}

function restoreState() {
  const known = new Set(leagues.map((l) => l.key));
  const groupKeys = new Set(groups.map((g) => g.key));
  const saved = store.read();

  // v3 carried no facets; its on/collapsed sets are still valid, so read it
  // rather than throwing the user's league choices away over a version bump.
  if (saved && (saved.v === 3 || saved.v === 4) && Array.isArray(saved.on)) {
    // leagues added since the last visit stay off, per the "off until opened" rule
    state.activeLeagues = new Set(saved.on.filter((k) => known.has(k)));
    const collapsed = Array.isArray(saved.collapsed) ? saved.collapsed.filter((k) => groupKeys.has(k)) : [];
    state.collapsed = new Set(collapsed);
    state.gender = ["men", "women"].includes(saved.gender) ? saved.gender : "all";
    // a country that no longer exists in the data would hide every league with
    // no way to tell why, so drop it rather than restore an unexplainable empty
    state.country = countries.some((c) => c.name === saved.country) ? saved.country : "";
    // Payloads saved before the tiers toggle existed carry no `tiers`. A
    // returning visitor with, say, NCAA switched on must not find it silently
    // hidden — so an old payload keeps everything eligible, and only a payload
    // that actually chose "top" gets the narrowed default.
    state.tiers = saved.tiers === "top" || saved.tiers === "all"
      ? saved.tiers
      : ([...state.activeLeagues].some((k) => leagues.some((l) => l.key === k && !l.topFlight)) ? "all" : "top");
  } else {
    state.activeLeagues = new Set(defaultOn());
    // Open the top section and the US pyramid: the pyramid is the reason most
    // of this map exists now, and a collapsed section is a section nobody finds.
    // Expanded, not enabled — the big five are still the only leagues switched on.
    state.collapsed = new Set(groups.map((g) => g.key).filter((k) => k !== "top" && k !== "usa"));
  }
}

function updateSectionHeader(groupKey) {
  const section = legendEl.querySelector(`[data-group="${groupKey}"]`);
  if (!section) return;
  // Count what the section is showing, not what it contains: "3/5" beside a
  // list of two rows is the kind of number that makes people distrust the rest.
  const inGroup = leagues.filter((l) => l.group === groupKey && listable(l));
  if (!inGroup.length) return;
  const on = inGroup.filter((l) => state.activeLeagues.has(l.key)).length;
  section.querySelector(".sec-count").innerHTML = `<b>${on}</b>/${inGroup.length}`;
  const all = section.querySelector(".sec-all");
  const allOn = on === inGroup.length;
  all.textContent = allOn ? "None" : "All";
  all.setAttribute("aria-label", `${allOn ? "Hide" : "Show"} all ${inGroup.length} leagues in ${groups.find((g) => g.key === groupKey)?.label}`);
}

function updateAllSectionHeaders() {
  for (const g of groups) updateSectionHeader(g.key);
}

function setLeague(key, on) {
  if (on) state.activeLeagues.add(key);
  else state.activeLeagues.delete(key);
  const row = legendEl.querySelector(`[data-league="${key}"]`);
  if (row) row.setAttribute("aria-pressed", String(on));
  const lg = leagues.find((l) => l.key === key);
  if (lg) updateSectionHeader(lg.group);
  if (on) syncCrests(); else releaseCrests(key);
  applyFilter();
  persist();
}

// Acts on the rows the section is currently showing. With "Women" and Spain
// set, All means "every Spanish women's league here", which is the whole point
// of pairing the facets with a per-section All.
function setGroup(groupKey, on) {
  for (const lg of leagues.filter((l) => l.group === groupKey && listable(l))) {
    if (on) state.activeLeagues.add(lg.key);
    else state.activeLeagues.delete(lg.key);
    const row = legendEl.querySelector(`[data-league="${lg.key}"]`);
    if (row) row.setAttribute("aria-pressed", String(on));
    if (!on) releaseCrests(lg.key);
  }
  updateSectionHeader(groupKey);
  applyFilter();
  syncCrests();
  persist();
}

function setCollapsed(groupKey, collapsed) {
  if (collapsed) state.collapsed.add(groupKey);
  else state.collapsed.delete(groupKey);
  const section = legendEl.querySelector(`[data-group="${groupKey}"]`);
  if (section) {
    section.querySelector(".sec-toggle").setAttribute("aria-expanded", String(!collapsed));
    section.querySelector(".sec-body").hidden = collapsed;
  }
  persist();
}

/* ----------------------------------------------------------------- facets */

// The list filter is matched against the same folded text as club search, so
// "turkiye", "cordoba" and "dusseldorf" all find their leagues.
function listable(lg) {
  if (!matchesFacets(lg)) return false;
  if (!state.query) return true;
  const hay = fold(`${lg.label} ${lg.country} ${lg.tier ?? ""}`);
  return state.query.split(/\s+/).every((t) => hay.includes(t));
}

// Narrowing to a handful of rows and then leaving them behind a collapsed
// header would defeat the filter, so while any facet is set every section that
// still has rows is open. The user's own collapse choices are untouched
// underneath and come back when the filters clear.
const narrowing = () => state.gender !== "all" || !!state.country || !!state.query;

function buildCountryOptions() {
  const counts = new Map();
  for (const lg of leagues) counts.set(lg.country, (counts.get(lg.country) ?? 0) + lg.count);
  countries = [...counts].map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
  if (!countrySelect) return;
  for (const c of countries) {
    const opt = document.createElement("option");
    opt.value = c.name;
    opt.textContent = `${c.name} (${fmtNum(c.count)})`;
    countrySelect.appendChild(opt);
  }
}

function updateFacetControls() {
  for (const btn of document.querySelectorAll("[data-gender]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.gender === state.gender));
  }
  if (countrySelect) countrySelect.value = state.country;
  if (tierToggle) tierToggle.checked = state.tiers === "all";
  if (listFilter && listFilter.value !== state.query) listFilter.value = state.query;
  if (facetSummary) {
    const rows = leagues.filter(listable);
    const clubs = rows.reduce((n, l) => n + l.count, 0);
    facetSummary.textContent = narrowing()
      ? `${rows.length} of ${leagues.length} leagues · ${fmtNum(clubs)} clubs`
      : `${leagues.length} leagues · ${fmtNum(clubs)} clubs`;
  }
}

// One mutation point for all three facets, mirroring setLeague.
function setFacet(patch) {
  Object.assign(state, patch);
  updateFacetControls();
  buildLegend();
  // A facet change can hide the league a crest batch was fetched for, but it
  // never changes which leagues are switched on — so crest loading follows
  // setLeague, not this, and nothing needs releasing here.
  applyFilter();
  syncCrests();
  persist();
}

function clearFacets() {
  // "Clear the filters" means every filter, the tiers toggle included —
  // search and stat rows rely on this to reveal a lower-tier club.
  setFacet({ gender: "all", country: "", query: "", tiers: "all" });
}

function wireFacets() {
  for (const btn of document.querySelectorAll("[data-gender]")) {
    btn.addEventListener("click", () => setFacet({ gender: btn.dataset.gender }));
  }
  tierToggle?.addEventListener("change", () =>
    setFacet({ tiers: tierToggle.checked ? "all" : "top" }));
  countrySelect?.addEventListener("change", () => {
    const name = countrySelect.value;
    setFacet({ country: name });
    if (!name) return;
    // Picking a country is a statement of intent: frame its clubs, and if
    // none of its leagues are switched on, switch its top flight on so the
    // camera does not land on an empty patch of globe.
    const lgs = leagues.filter((l) => l.country === name);
    if (!lgs.some((l) => state.activeLeagues.has(l.key))) {
      for (const l of lgs.filter((x) => x.topFlight)) setLeague(l.key, true);
    }
    const place = places.find((pl) => pl.kind === "country" && pl.name === name);
    if (place) flyToPlace(place, { announce: false });
  });
  listFilter?.addEventListener("input", () => setFacet({ query: fold(listFilter.value).trim() }));
  listFilter?.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && listFilter.value) { ev.stopPropagation(); setFacet({ query: "" }); }
  });
}

/* ----------------------------------------------------------------- legend */

function buildLegend() {
  legendEl.innerHTML = "";

  const reset = document.createElement("button");
  reset.type = "button";
  reset.id = "legend-reset";
  reset.className = "legend-reset";
  reset.textContent = "Show every top flight";
  reset.hidden = true;
  reset.addEventListener("click", () => {
    setFacet({ gender: "all", country: "", query: "", tiers: "top" });
    for (const k of defaultOn()) setLeague(k, true);
    setCollapsed("top", false);
  });
  legendEl.appendChild(reset);

  let rows = 0;
  for (const group of groups) {
    const inGroup = leagues.filter((l) => l.group === group.key && listable(l));
    if (!inGroup.length) continue;
    rows += inGroup.length;

    const section = document.createElement("section");
    section.className = "sec";
    section.dataset.group = group.key;
    const bodyId = `sec-${group.key}`;
    const collapsed = state.collapsed.has(group.key) && !narrowing();

    const head = document.createElement("h2");
    head.className = "sec-head";
    head.innerHTML =
      `<button type="button" class="sec-toggle" aria-expanded="${!collapsed}" aria-controls="${bodyId}">` +
      `<span class="caret" aria-hidden="true"></span>` +
      `<span class="sec-name">${esc(group.label)}</span>` +
      `<span class="sec-count"></span></button>` +
      `<button type="button" class="sec-all"></button>`;
    section.appendChild(head);

    const body = document.createElement("div");
    body.className = "sec-body";
    body.id = bodyId;
    body.hidden = collapsed;
    for (const lg of inGroup) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "league";
      btn.dataset.league = lg.key;
      btn.setAttribute("aria-pressed", String(state.activeLeagues.has(lg.key)));
      btn.innerHTML =
        `<span class="swatch" style="background:${esc(lg.color)}"></span>` +
        `<span class="league-name">${esc(lg.label)}<small>${esc(lg.tier ? `${lg.tier} · ${lg.country}` : lg.country)}</small></span>` +
        `<span class="count">${lg.count}</span>`;
      btn.addEventListener("click", () => setLeague(lg.key, !state.activeLeagues.has(lg.key)));
      body.appendChild(btn);
    }
    section.appendChild(body);
    legendEl.appendChild(section);

    head.querySelector(".sec-toggle").addEventListener("click", () =>
      setCollapsed(group.key, !state.collapsed.has(group.key)));
    head.querySelector(".sec-all").addEventListener("click", () => {
      const allOn = inGroup.every((l) => state.activeLeagues.has(l.key));
      setGroup(group.key, !allOn);
    });
    updateSectionHeader(group.key);
  }

  if (!rows) {
    const empty = document.createElement("p");
    empty.className = "legend-empty";
    empty.textContent = "No leagues match these filters.";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "legend-reset";
    clear.textContent = "Clear the filters";
    clear.addEventListener("click", clearFacets);
    legendEl.append(empty, clear);
  }
}

/* ------------------------------------------------------------ index build */

// Anything that is not "venue" is a stand-in for a ground we could not find:
// "city" is the club's town, "campus" is a college's campus centroid. Neither
// is a place two clubs genuinely share, and both have to say so in the popup.
const APPROXIMATE = {
  city: "the club's town",
  campus: "the campus",
  club: "the club's own map point, not a named ground",
};
const isApproximate = (p) => p.precision in APPROXIMATE;

function buildIndexes(features) {
  for (const f of features) {
    const p = f.properties;
    byId.set(p.id, f);
    if (!isApproximate(p)) {
      const ck = coordKey(f.geometry.coordinates);
      if (!byCoord.has(ck)) byCoord.set(ck, []);
      byCoord.get(ck).push(f);
    }
    if (!featuresByLeague.has(p.leagueKey)) featuresByLeague.set(p.leagueKey, []);
    featuresByLeague.get(p.leagueKey).push(f);
  }

  searchIndex = features.map((f) => {
    const p = f.properties;
    return {
      id: p.id, name: p.name, venue: p.venue, league: p.league, leagueKey: p.leagueKey,
      country: p.country, capacity: p.capacity, coords: f.geometry.coordinates,
      nameFold: fold(p.name),
      haystack: fold(`${p.name} ${(p.aka ?? []).join(" ")} ${p.venue ?? ""} ${p.country ?? ""}`),
    };
  });

  // competition ranking per league (ties share a rank), capacity-less clubs unranked
  for (const feats of featuresByLeague.values()) {
    const withCap = feats.filter((f) => f.properties.capacity).sort((a, b) => b.properties.capacity - a.properties.capacity);
    let rank = 0, prev = null;
    withCap.forEach((f, i) => {
      if (f.properties.capacity !== prev) { rank = i + 1; prev = f.properties.capacity; }
      ranks.set(f.properties.id, { rank, of: withCap.length, total: feats.length, league: f.properties.league });
    });
  }
}

// The nearest other club, found when a card asks for it. This used to be a
// table of every club's nearest, built once at idle — ~210k haversine pairs
// for the 650 clubs the map opened with, "tens of milliseconds". At 5,522
// clubs it is 15 million pairs and a second and a half of blocked main thread
// on a desktop, several on a phone, a few seconds after every load, and it
// doubles with every 40% the dataset grows. One club's nearest is a single
// pass over the rest, under half a millisecond; nobody opens 5,000 cards.
const nearestCache = new Map();
function nearestTo(id) {
  if (nearestCache.has(id)) return nearestCache.get(id);
  const f = byId.get(id);
  if (!f) return null;
  const c = f.geometry.coordinates;
  const ck = coordKey(c);
  let best = null;
  for (const g of allFeatures) {
    if (g === f) continue;
    const gc = g.geometry.coordinates;
    if (coordKey(gc) === ck) continue; // ground-sharers: covered by the shared note
    // a degree of latitude is 111 km anywhere, so a club further than the
    // current best in latitude alone cannot beat it — no trigonometry needed
    if (best && Math.abs(gc[1] - c[1]) * 111.2 > best.km) continue;
    const km = haversineKm(c, gc);
    if (!best || km < best.km) best = { id: g.properties.id, name: g.properties.name, km };
  }
  nearestCache.set(id, best);
  return best;
}

/* ------------------------------------------------------------------ stats */

function computeStats() {
  const withCap = allFeatures.filter((f) => f.properties.capacity);
  const bySize = [...withCap].sort((a, b) => b.properties.capacity - a.properties.capacity);
  const shared = [...byCoord.values()].filter((g) => g.length > 1)
    .sort((a, b) => b.length - a.length ||
      b.reduce((n, f) => n + (f.properties.capacity ?? 0), 0) - a.reduce((n, f) => n + (f.properties.capacity ?? 0), 0));

  const leagueAvg = leagues.map((lg) => {
    const feats = featuresByLeague.get(lg.key) ?? [];
    const caps = feats.map((f) => f.properties.capacity).filter(Boolean);
    return {
      key: lg.key, label: lg.label, color: lg.color, total: feats.length, n: caps.length,
      avg: caps.length ? Math.round(caps.reduce((a, b) => a + b, 0) / caps.length) : 0,
    };
  }).filter((l) => l.n).sort((a, b) => b.avg - a.avg);

  return {
    biggest: bySize.slice(0, 5),
    smallest: bySize.slice(-5).reverse(),
    shared,
    leagueAvg,
    withCapacity: withCap.length,
    totalClubs: allFeatures.length,
  };
}

function clubRow(f, extra) {
  const p = f.properties;
  return `<button type="button" class="stat-row" data-club="${esc(p.id)}">` +
    `<span class="swatch" style="background:${esc(leagueColor(p.leagueKey))}"></span>` +
    `<span class="stat-name">${esc(p.name)}<small>${esc(p.venue ?? "")}</small></span>` +
    `<span class="stat-val">${esc(extra)}</span></button>`;
}

function renderStats() {
  stats = computeStats();
  const maxAvg = stats.leagueAvg[0]?.avg || 1;

  const sub = (title, inner) =>
    `<section class="stat-sec"><h3>${esc(title)}</h3><div class="stat-list">${inner}</div></section>`;

  statsBody.innerHTML =
    sub("Biggest grounds", stats.biggest.map((f) => clubRow(f, fmtNum(f.properties.capacity))).join("")) +
    sub("Smallest grounds", stats.smallest.map((f) => clubRow(f, fmtNum(f.properties.capacity))).join("")) +
    sub(`Shared grounds (${stats.shared.length})`, stats.shared.map((g) =>
      `<button type="button" class="stat-row" data-club="${esc(g[0].properties.id)}">` +
      `<span class="stat-name">${esc(g.map((f) => f.properties.name).join(" + "))}` +
      `<small>${esc(g[0].properties.venue ?? "")}</small></span></button>`).join("")) +
    sub("Average capacity", stats.leagueAvg.map((l) =>
      `<button type="button" class="stat-row bar-row" data-league="${esc(l.key)}">` +
      `<span class="stat-name">${esc(l.label)}<small>${fmtNum(l.avg)} · ${l.n} of ${l.total} known</small></span>` +
      `<span class="bar" style="width:${Math.round((l.avg / maxAvg) * 100)}%;background:${esc(l.color)}"></span></button>`).join("")) +
    `<p class="stat-note">Across all ${leagues.length} leagues, regardless of filters.</p>`;

  statsBody.querySelectorAll(".stat-row[data-club]").forEach((el) =>
    el.addEventListener("click", () => selectClub(el.dataset.club, { zoom: 12 })));
  statsBody.querySelectorAll(".stat-row[data-league]").forEach((el) =>
    el.addEventListener("click", () => {
      const key = el.dataset.league;
      const lg = leagues.find((l) => l.key === key);
      if (lg && !matchesFacets(lg)) clearFacets();
      setLeague(key, true);
      if (lg) setCollapsed(lg.group, false);
    }));
}

/* ------------------------------------------------------------------ popup */

const leagueColor = (key) => leagues.find((l) => l.key === key)?.color ?? "#ffffff";

function popupHtml(feats) {
  // Only venue-precision clubs actually share a stadium. Clubs placed on a town
  // can land on one point too, and calling that a shared ground would invent a
  // fact — so decide here rather than trusting whoever assembled the group.
  const sharesGround = feats.length > 1 && feats.every((f) => !isApproximate(f.properties));
  const groupNote = feats.length < 2
    ? ""
    : sharesGround
      ? `<p class="shared-note">Shared ground — ${feats.length} clubs at ${esc(feats[0].properties.venue ?? "one stadium")}</p>`
      : `<p class="shared-note">${feats.length} clubs placed on the same town</p>`;

  const cards = feats.map((f) => {
    const p = f.properties;
    const crest = crestUrl(p.crest);
    const wd = httpsOnly(p.wikidata);
    const cap = p.capacity ? `${fmtNum(p.capacity)} seats` : "capacity unknown";
    // A city-precision club sits on its town, not its ground: say so rather
    // than letting the marker imply a stadium location we do not have.
    const approxLine = isApproximate(p)
      ? `<p class="approx">Approximate — placed on ${APPROXIMATE[p.precision]}${
          // `spread` means the pipeline nudged this club off the town centre so
          // the clubs sharing it could be told apart. Saying "approximate" alone
          // would leave the offset looking like a real position.
          p.spread ? ", and moved a few hundred metres off it so the clubs sharing that town can be told apart" : ""
        }${p.venue ? `; ${esc(p.venue)} is not mapped` : ""}</p>`
      : "";
    const r = ranks.get(p.id);
    const rankLine = r
      ? `<p class="rank">${ordinal(r.rank)} largest ${r.of < r.total ? `of ${r.of} ranked ` : ""}in ${esc(r.league)}</p>`
      : "";
    const n = feats.length === 1 ? nearestTo(p.id) : null;
    const nearLine = n ? `<p class="near">Nearest: ${esc(n.name)}, ${fmtKm(n.km)}</p>` : "";
    return `<article class="club-card">
      ${crest ? `<img class="club-crest" src="${esc(crest)}" alt="" width="56">` : ""}
      <div>
        <h3>${esc(p.name)}</h3>
        <p><span class="chip" style="background:${esc(leagueColor(p.leagueKey))}"></span>${esc(p.league)}</p>
        <p>${esc(p.venue ?? "Stadium unknown")} · ${cap}</p>
        ${rankLine}${nearLine}${approxLine}
        ${wd ? `<p><a href="${esc(wd)}" target="_blank" rel="noopener">Wikidata ↗</a></p>` : ""}
      </div>
    </article>`;
  }).join("<hr>");

  return groupNote + cards;
}

function closePopup() {
  if (popup) popup.remove();
  popup = null;
  popupIds = [];
  setSelected(null);
}

function openPopupFor(feats) {
  if (!feats.length) return;
  if (popup) popup.remove();
  popupIds = feats.map((f) => f.properties.id);
  popup = new maplibregl.Popup({ maxWidth: "320px" })
    .setLngLat(feats[0].geometry.coordinates)
    .setHTML(popupHtml(feats))
    .addTo(map);
  popup.on("close", () => { popupIds = []; popup = null; });
}

function setSelected(id) {
  state.selectedId = id;
  if (map?.getLayer("clubs-selected")) {
    map.setFilter("clubs-selected", ["==", ["get", "id"], id ?? ""]);
  }
}

/* ------------------------------------------------------------------ places */

// One chip per continent. The container is static markup (see index.html);
// only its contents are built here, and only when the data carries places.
function buildFocusChips() {
  const row = document.getElementById("focus-chips");
  if (!row) return;
  const continents = places.filter((pl) => pl.kind === "continent").sort((a, b) => b.count - a.count);
  if (!continents.length) return;
  row.hidden = false;
  for (const pl of continents) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "focus-chip";
    btn.textContent = pl.name;
    btn.addEventListener("click", () => flyToPlace(pl));
    row.appendChild(btn);
  }
}


// A place is a camera move, nothing more: it never switches a league on or
// off, so what you see inside the frame is whatever your filters already
// allow. The one exception is the country picker, which speaks for itself.
// The panels float *over* the map, so padding the camera evenly hides whatever
// sits under them. Framing Alaska put both its clubs behind the legend: the
// readout said two clubs were there and the map appeared to show none. Measure
// the panels that are actually on screen and keep the frame clear of them.
function cameraPadding() {
  const pad = { top: 40, bottom: 60, left: 40, right: 40 };
  const w = window.innerWidth, h = window.innerHeight;
  for (const [el, side] of [[legendPanel, "right"], [document.querySelector(".panel:not(.legend)"), "left"]]) {
    if (!el) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    // A panel docked to a side reserves its width; a bottom sheet on a phone
    // reserves its height instead.
    if (r.height > h * 0.6) pad[side] = Math.max(pad[side], (side === "right" ? w - r.left : r.right) + 16);
    else if (r.bottom > h * 0.6) pad.bottom = Math.max(pad.bottom, h - r.top + 16);
  }
  // fitBounds throws if the padding leaves no room at all; never take more
  // than a third of each axis.
  pad.left = Math.min(pad.left, w / 3); pad.right = Math.min(pad.right, w / 3);
  pad.top = Math.min(pad.top, h / 3); pad.bottom = Math.min(pad.bottom, h / 3);
  return pad;
}

// Which of a place's clubs the map is actually drawing right now. Flying to
// Alaska framed it perfectly and showed nothing: both its clubs are UPSL, a
// lower tier that is off by default, so the camera landed on an empty state
// while the readout counted two. Focusing on a place has to mean seeing it.
function clubsInPlace(place) {
  const [w, so, e, n] = place.bbox;
  return allFeatures.filter((f) => {
    const [x, y] = f.geometry.coordinates;
    return x >= w && x <= e && y >= so && y <= n;
  });
}

// Switch on what it takes to see a place, but only when none of its clubs are
// showing — a place you can already see never disturbs your filters. Prefer
// its top flights; where a place has none (Alaska is all amateur), take the
// leagues its clubs are actually in and open the tiers toggle to match.
function revealPlace(place) {
  const held = clubsInPlace(place);
  if (!held.length) return [];
  const drawn = new Set(visibleLeagues().map((l) => l.key));
  if (held.some((f) => drawn.has(f.properties.leagueKey))) return [];
  const lgs = [...new Set(held.map((f) => f.properties.leagueKey))]
    .map((k) => leagues.find((l) => l.key === k)).filter(Boolean);
  const top = lgs.filter((l) => l.topFlight);
  const pick = top.length ? top : lgs;
  // A gender or country facet set elsewhere would go on hiding these however
  // many leagues we switch on — picking Japan and then flying to Alaska has to
  // show Alaska. Reaching for a place is a direct instruction, so it wins over
  // the facets, exactly as search already does; only a facet that would hide
  // every one of the place's clubs is cleared.
  const patch = {};
  if (state.country && !pick.some((l) => l.country === state.country)) patch.country = "";
  if (state.gender !== "all" && !pick.some((l) => l.gender === state.gender)) patch.gender = "all";
  if (pick.some((l) => !l.topFlight) && state.tiers !== "all") patch.tiers = "all";
  if (Object.keys(patch).length) setFacet(patch);
  for (const l of pick) setLeague(l.key, true);
  return pick;
}

function flyToPlace(place, { announce = true } = {}) {
  if (!map) return;
  // fitBounds silently no-ops on a box whose west edge is exactly -180 — the
  // camera stays where it was and the place looks empty. The pipeline already
  // holds its boxes inside that line; this repeats it because a stale
  // clubs.geojson would otherwise bring the bug back with it.
  const [w, so, e, n] = place.bbox;
  map.fitBounds([[Math.max(w, -179.99), so], [Math.min(e, 179.99), n]], {
    padding: cameraPadding(), essential: true, duration: REDUCED_MOTION ? 0 : 2000,
  });
  const woken = revealPlace(place);
  if (!announce) return;
  setReadout(woken.length
    ? `${place.name} · ${fmtNum(place.count)} clubs — switched on ${woken.slice(0, 2).map((l) => l.label).join(", ")}${woken.length > 2 ? ` and ${woken.length - 2} more` : ""}`
    : `${place.name} · ${fmtNum(place.count)} clubs in the data here`);
}

const PLACE_KIND = { continent: "Continent", country: "Country", state: "US state", metro: "Metro area" };

function searchPlaces(query, limit = 3) {
  const q = fold(query).trim();
  if (!q) return [];
  const tokens = q.split(/\s+/);
  const hits = [];
  for (const pl of places) {
    const hay = fold(`${pl.name} ${PLACE_KIND[pl.kind] ?? pl.kind}`);
    if (!tokens.every((t) => hay.includes(t))) continue;
    hits.push({ pl, score: fold(pl.name).startsWith(q) ? 0 : 1 });
  }
  hits.sort((a, b) => a.score - b.score || b.pl.count - a.pl.count);
  return hits.slice(0, limit).map((h) => h.pl);
}

/* ----------------------------------------------------------------- search */

function searchClubs(query, limit = 8) {
  const q = fold(query).trim();
  if (!q) return [];
  const tokens = q.split(/\s+/);
  // built once per keystroke, not once per club: this sat inside the loop and
  // compiled 5,522 regular expressions for every character typed
  const atWordStart = new RegExp(`(^|[\\s.\\-])${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  const hits = [];
  for (const e of searchIndex) {
    if (!tokens.every((t) => e.haystack.includes(t))) continue;
    let score = 4;
    if (e.nameFold.startsWith(q)) score = 0;
    else if (atWordStart.test(e.nameFold)) score = 1;
    else if (e.nameFold.includes(q)) score = 2;
    else if (fold(e.venue ?? "").includes(q)) score = 3;
    hits.push({ e, score });
  }
  hits.sort((a, b) => a.score - b.score || (b.e.capacity ?? 0) - (a.e.capacity ?? 0) || a.e.name.localeCompare(b.e.name));
  return hits.slice(0, limit).map((h) => h.e);
}

let activeIndex = -1;
let renderPending = false;

function closeSuggestions() {
  searchResults.hidden = true;
  searchResults.innerHTML = "";
  searchInput.setAttribute("aria-expanded", "false");
  searchInput.removeAttribute("aria-activedescendant");
  activeIndex = -1;
}

function renderSuggestions() {
  const placeHits = searchPlaces(searchInput.value);
  const results = searchClubs(searchInput.value, 8 - placeHits.length);
  if (searchClear) searchClear.hidden = !searchInput.value;
  if (!searchInput.value.trim()) return closeSuggestions();

  // Places ride above the clubs: "london" should offer Greater London before
  // eight clubs whose names merely contain it.
  const placeRows = placeHits.map((pl, i) =>
    `<li role="option" id="sr-p${i}" aria-selected="false" class="search-row search-place" data-place="${esc(pl.name)}" data-place-kind="${esc(pl.kind)}">` +
    `<span class="swatch swatch-place" aria-hidden="true">◎</span>` +
    `<span class="sr-text"><b>${esc(pl.name)}</b><small>${esc(PLACE_KIND[pl.kind] ?? pl.kind)} · ${fmtNum(pl.count)} clubs</small></span></li>`).join("");
  const clubRows = results.map((e, i) =>
    `<li role="option" id="sr-${i}" aria-selected="false" class="search-row" data-club="${esc(e.id)}">` +
    `<span class="swatch" style="background:${esc(leagueColor(e.leagueKey))}"></span>` +
    `<span class="sr-text"><b>${esc(e.name)}</b><small>${esc(e.venue ?? "")} · ${esc(e.league)}</small></span></li>`).join("");
  searchResults.innerHTML = placeRows + clubRows ||
    `<li class="search-row is-empty" role="option" aria-selected="false">No clubs match “${esc(searchInput.value.trim())}”</li>`;

  searchResults.hidden = false;
  searchInput.setAttribute("aria-expanded", "true");
  activeIndex = -1;
  searchResults.querySelectorAll("[data-club]").forEach((el) => {
    el.addEventListener("mousedown", (ev) => { ev.preventDefault(); selectClub(el.dataset.club); });
  });
  searchResults.querySelectorAll("[data-place]").forEach((el) => {
    el.addEventListener("mousedown", (ev) => { ev.preventDefault(); selectPlace(el.dataset.place, el.dataset.placeKind); });
  });
}

function selectPlace(name, kind) {
  const pl = places.find((x) => x.name === name && x.kind === kind);
  if (!pl) return;
  closeSuggestions();
  if (searchInput && window.matchMedia?.("(hover: none)").matches) searchInput.blur();
  flyToPlace(pl);
}

function scheduleRender() {
  if (renderPending) return;
  renderPending = true;
  requestAnimationFrame(() => { renderPending = false; renderSuggestions(); });
}

function moveActive(delta) {
  const rows = [...searchResults.querySelectorAll("[data-club], [data-place]")];
  if (!rows.length) return;
  activeIndex += delta;
  if (activeIndex < 0) activeIndex = rows.length - 1;
  if (activeIndex >= rows.length) activeIndex = 0;
  rows.forEach((r, i) => {
    const on = i === activeIndex;
    r.classList.toggle("is-active", on);
    r.setAttribute("aria-selected", String(on));
    if (on) { searchInput.setAttribute("aria-activedescendant", r.id); r.scrollIntoView({ block: "nearest" }); }
  });
}

function selectClub(id, { zoom = 9 } = {}) {
  const f = byId.get(id);
  if (!f) return;
  const key = f.properties.leagueKey;
  const lg = leagues.find((l) => l.key === key);
  // Flying to a club the facets are hiding would land the camera on an empty
  // patch of globe. Search is a direct instruction, so it wins over the facets.
  if (lg && !matchesFacets(lg)) clearFacets();
  if (!state.activeLeagues.has(key)) {
    setLeague(key, true);
    if (lg) setCollapsed(lg.group, false);
  }
  setSelected(id);
  closeSuggestions();
  if (searchInput && window.matchMedia?.("(hover: none)").matches) searchInput.blur();

  const coords = f.geometry.coordinates;
  if (map) {
    map.flyTo({ center: coords, zoom, essential: true, duration: REDUCED_MOTION ? 0 : 2000 });
    openPopupFor(byCoord.get(coordKey(coords)) ?? [f]);
  }
  setReadout(`${f.properties.name} · ${f.properties.venue ?? "?"} · ${f.properties.league}`);
}

function wireSearch() {
  if (!searchInput) return;
  searchInput.addEventListener("input", scheduleRender);
  searchInput.addEventListener("focus", () => { if (searchInput.value.trim()) renderSuggestions(); });
  searchInput.addEventListener("blur", () => setTimeout(closeSuggestions, 120));
  searchInput.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      if (searchResults.hidden) renderSuggestions();
      moveActive(ev.key === "ArrowDown" ? 1 : -1);
    } else if (ev.key === "Enter") {
      const rows = [...searchResults.querySelectorAll("[data-club], [data-place]")];
      const row = rows[activeIndex] ?? rows[0];
      if (row) {
        ev.preventDefault();
        if (row.dataset.club) selectClub(row.dataset.club);
        else selectPlace(row.dataset.place, row.dataset.placeKind);
      }
    } else if (ev.key === "Escape") {
      if (!searchResults.hidden) closeSuggestions();
      else { searchInput.value = ""; if (searchClear) searchClear.hidden = true; setSelected(null); }
    } else if (ev.key === "Tab") {
      closeSuggestions();
    }
  });
  searchClear?.addEventListener("click", () => {
    searchInput.value = "";
    searchClear.hidden = true;
    closeSuggestions();
    setSelected(null);
    searchInput.focus();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "/" || ev.metaKey || ev.ctrlKey) return;
    const t = ev.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
    ev.preventDefault();
    searchInput.focus();
    searchInput.select();
  });
}

/* ------------------------------------------------------------ panels/UI */

function wirePanels() {
  statsToggle?.addEventListener("click", () => {
    const open = statsToggle.getAttribute("aria-expanded") === "true";
    statsToggle.setAttribute("aria-expanded", String(!open));
    statsBody.hidden = open;
  });

  // One way in and one way out. Closing used to be possible only by pressing
  // the same pill again, which is not discoverable, and the sheet covered 59%
  // of a phone screen while it was up — so the map you were filtering was the
  // thing you could no longer see.
  const sheetHead = document.getElementById("sheet-head");
  const sheetTitle = document.getElementById("sheet-title");
  const sheetClose = document.getElementById("sheet-close");

  function closeSheets() {
    let wasOpen = false;
    for (const el of [legendPanel, statsEl]) {
      if (el?.classList.contains("is-open")) wasOpen = true;
      el?.classList.remove("is-open");
    }
    for (const b of document.querySelectorAll(".sheet-bar button")) b.setAttribute("aria-expanded", "false");
    if (sheetHead) sheetHead.hidden = true;
    return wasOpen;
  }

  function openSheet(name) {
    closeSheets();
    const target = document.getElementById(name);
    if (!target) return;
    target.classList.add("is-open");
    document.querySelector(`.sheet-bar button[data-sheet="${name}"]`)?.setAttribute("aria-expanded", "true");
    if (sheetHead) {
      sheetHead.hidden = false;
      if (sheetTitle) sheetTitle.textContent = name === "stats" ? "Numbers" : "Leagues";
    }
    if (name === "stats" && statsBody.hidden) statsToggle.click();
  }

  for (const btn of document.querySelectorAll(".sheet-bar button[data-sheet]")) {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.sheet);
      if (target?.classList.contains("is-open")) closeSheets();
      else openSheet(btn.dataset.sheet);
    });
  }

  sheetClose?.addEventListener("click", closeSheets);

  // Reaching for the map is the clearest possible "I am done with this panel".
  // Both are needed: a tap on the canvas, and the drag that starts a pan — the
  // latter is what makes the map usable while a sheet is up.
  map.on("dragstart", closeSheets);
  map.on("zoomstart", closeSheets);
  document.getElementById("map")?.addEventListener("pointerdown", (ev) => {
    if (ev.target.closest(".panel, .sheet-bar, .sheet-head, .maplibregl-popup, .maplibregl-ctrl")) return;
    closeSheets();
  });

  // A grabber that cannot be dragged is a lie about the affordance.
  if (sheetHead) {
    let startY = null;
    sheetHead.addEventListener("pointerdown", (ev) => {
      if (ev.target.closest(".sheet-close")) return;
      startY = ev.clientY;
      sheetHead.setPointerCapture?.(ev.pointerId);
    });
    sheetHead.addEventListener("pointerup", (ev) => {
      if (startY !== null && ev.clientY - startY > 48) closeSheets();
      startY = null;
    });
    sheetHead.addEventListener("pointercancel", () => { startY = null; });
  }

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") closeSheets();
  });
}

/* ------------------------------------------------------------------- boot */

// The panels are plain DOM and must not wait on the basemap: if the tile host
// is slow, blocked or down, style.load never fires, and gating everything on it
// leaves a page that looks alive but does nothing at all.
async function loadData() {
  const data = await fetch(DATA_URL).then((r) => {
    if (!r.ok) throw new Error("clubs.geojson failed to load");
    return r.json();
  });

  leagues = data.metadata.leagues;
  // clubs.geojson is a committed artifact and can lag app.js. Without the
  // topFlight flag the tiers toggle would silently hide every league, so a
  // file that does not carry it makes everything eligible and the toggle
  // becomes a no-op instead of a blackout.
  if (!leagues.some((l) => l.topFlight)) for (const l of leagues) l.topFlight = true;
  places = Array.isArray(data.metadata.places) ? data.metadata.places : [];
  groups = normalizeGroups(data.metadata);
  allFeatures = data.features;

  buildIndexes(allFeatures);
  buildFocusChips();
  buildCountryOptions();   // before restoreState: it vets a saved country against this
  restoreState();
  wireFacets();
  updateFacetControls();
  buildLegend();
  renderStats();
  updateShownCount();
  return data;
}

function addMapLayers(data) {
  settleBudget();
  if (typeof map.setProjection === "function") map.setProjection({ type: "globe" });
  map.setSky({ "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.85, 5, 0.85, 7, 0] });
  map.setLight({ anchor: "viewport", color: "#ffffff", intensity: 0.55, position: [1.15, 210, 30] });

  // fallback dots exist for every league from the start, so a league switched
  // on mid-session draws immediately while its crests stream in
  // Defence in depth: even if an icon cannot be built, the source and layers
  // below must still be added. A map with no fallback dots is degraded; a map
  // with no layers shows nothing at all.
  for (const lg of leagues) {
    try { map.addImage(`dot-${lg.key}`, circleImage(lg.color)); }
    catch (err) { console.warn(`fallback dot for ${lg.key} failed:`, err); }
  }

  map.addSource("clubs", { type: "geojson", data });

  map.addLayer({
    id: "clubs-selected",
    type: "circle",
    source: "clubs",
    filter: ["==", ["get", "id"], ""],
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 1.5, 8, 4, 16, 7, 26, 11, 38],
      "circle-color": "rgba(0,0,0,0)",
      "circle-stroke-width": 2,
      "circle-stroke-color": "#f0ecdf",
      "circle-stroke-opacity": 0.9,
    },
  });

  // league-colored ring behind each crest; also the visible mark at world zoom
  map.addLayer({
    id: "clubs-ring",
    type: "circle",
    source: "clubs",
    filter: leagueFilter(),
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 1.5, 3.5, 4, 9, 7, 17, 11, 26],
      "circle-color": ["match", ["get", "leagueKey"], ...leagues.flatMap((lg) => [lg.key, lg.color]), "#ffffff"],
      "circle-opacity": ["interpolate", ["linear"], ["zoom"], 3, 0.95, 5, 0.7],
      "circle-stroke-width": 1,
      "circle-stroke-color": "#0b1016",
    },
  });

  // crest icons resolve once you're close enough for them to be readable
  map.addLayer({
    id: "clubs",
    type: "symbol",
    source: "clubs",
    filter: leagueFilter(),
    layout: {
      "icon-image": ["coalesce", ["image", ["concat", "club-", ["get", "id"]]],
        ["image", ["concat", "dot-", ["get", "leagueKey"]]]],
      // Crests are normalised to a CREST_SIZE long edge (see fitCrest), where
      // they previously arrived at ~250px. These stops are scaled by that same
      // ratio so the on-screen size is unchanged — and now consistent, since
      // the handful of small raw logos used to render smaller than the rest.
      "icon-size": ["interpolate", ["linear"], ["zoom"],
        3, 16 / CREST_SIZE, 5, 43 / CREST_SIZE, 7, 59 / CREST_SIZE, 11, 90 / CREST_SIZE],
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "icon-padding": 2, // the value refreshIcons() nudges; see there
    },
    paint: { "icon-opacity": ["interpolate", ["linear"], ["zoom"], 3, 0, 4, 1] },
  });

  for (const layer of ["clubs", "clubs-ring"]) {
    map.on("click", layer, (e) => {
      if (e.defaultPrevented) return; // both club layers hit on the same click
      e.preventDefault();
      const pad = 6;
      const box = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
      const feats = map.queryRenderedFeatures(box, { layers: ["clubs", "clubs-ring"] });
      const seen = new Set();
      const unique = feats.filter((f) => !seen.has(f.properties.id) && seen.add(f.properties.id))
        .map((f) => byId.get(f.properties.id) ?? f);
      if (!unique.length) return;
      setSelected(unique[0].properties.id);
      openPopupFor(unique);
    });
  }
  map.on("click", (e) => { if (!e.defaultPrevented) closePopup(); });
  map.on("mousemove", "clubs-ring", (e) => {
    map.getCanvas().style.cursor = "pointer";
    const p = e.features[0].properties;
    setReadout(`${p.name} · ${p.venue ?? "?"} · ${p.league}`);
  });
  map.on("mouseleave", "clubs-ring", () => { map.getCanvas().style.cursor = ""; });

  // Crest residency follows the camera, so every settled move re-evaluates it.
  map.on("moveend", syncCrests);
  map.on("zoomend", syncCrests);

  // A lost WebGL context takes every texture with it. MapLibre brings the
  // context back and rebuilds its tiles, but the crests it held are gone, and
  // whatever budget lost it was evidently too much for this device.
  map.on("webglcontextlost", () => {
    for (const id of [...resident.keys()]) dropCrest(id);
    inFlight.clear();
    budgetCeiling = Math.max(50, Math.floor(budgetCeiling / 2));
  });
  map.on("webglcontextrestored", syncCrests);

  applyFilter();
  syncCrests();

  if (!REDUCED_MOTION) map.easeTo({ center: [0, 40], zoom: 2.6, duration: 2500 });
  else map.jumpTo({ center: [0, 40], zoom: 2.6 });
}

wireSearch();
wirePanels();

(async () => {
  let data;
  try {
    data = await loadData();
  } catch (err) {
    console.error(err);
    setReadout("Club data failed to load — try reloading.");
    return;
  }
  if (!map) return; // WebGL unavailable: the legend, search and Numbers still work

  let layered = false;
  const startLayers = () => {
    if (layered) return;
    layered = true;
    try {
      addMapLayers(data);
    } catch (err) {
      console.error(err);
      setReadout("The map layers failed to initialise.");
    }
  };
  // `on`, not `once`: the fallback below replaces the style, and that second
  // style.load is the one that has to draw the clubs.
  map.on("style.load", startLayers);
  if (map.isStyleLoaded()) startLayers();

  // Every club layer lives inside the map's style, so until a style loads there
  // is nothing on the globe at all. That made the whole map a hostage of one
  // free third-party tile service: when tiles.openfreemap.org is unreachable —
  // an outage, a filtered network, a DNS block — the page rendered no globe and
  // no clubs, only a line of small text. The clubs are ours and do not need
  // anybody's basemap, so if it has not arrived in time, draw them on a plain
  // globe instead of nothing.
  const BASEMAP_GRACE_MS = 8000;
  setTimeout(() => {
    if (layered) return;
    setReadout("Basemap unavailable — showing the clubs on a plain globe.");
    try {
      map.setStyle({
        version: 8,
        sources: {},
        layers: [{ id: "backdrop", type: "background", paint: { "background-color": "#0d1424" } }],
      });
    } catch (err) {
      console.error(err);
      setReadout("The map layers failed to initialise.");
    }
  }, BASEMAP_GRACE_MS);
})();

// read-only surface for the headless test suite
window.__worldxi = {
  get state() {
    return {
      on: [...state.activeLeagues], collapsed: [...state.collapsed], selected: state.selectedId,
      gender: state.gender, country: state.country, query: state.query, tiers: state.tiers,
      visible: visibleLeagues().map((l) => l.key),
    };
  },
  get leagues() { return leagues; },
  get countries() { return countries; },
  get places() { return places; },
  searchPlaces,
  flyToPlace,
  setFacet,
  setLeague,
  mapFilter: () => leagueFilter(),
  get stats() { return stats; },
  searchClubs,
  selectClub,
  nearestOf: nearestTo,
  imageOf: (id) => { const i = map?.getImage(`club-${id}`); return i ? { width: i.data.width, height: i.data.height } : null; },
  capacityRankOf: (id) => ranks.get(id),
  features: () => allFeatures,
  popupHtmlFor: (feats) => popupHtml(feats),
  shownClubCount,
  // What is actually on the map, as opposed to what the data says. The two
  // came apart once — layers absent, readout still counting clubs — so the
  // browser check needs to be able to tell the difference.
  mapCenter: () => { const c = map?.getCenter?.(); return c ? [c.lng, c.lat] : null; },
  // What the map is actually holding in texture memory, and the ceiling it is
  // held to. The crash this bounds was invisible to every other measure: the
  // images live GPU-side, so the JS heap stayed flat at 29 MB while 305 MB of
  // crests piled up behind it.
  crestsResident: () => resident.size,
  crestResidentIds: () => [...resident.keys()],
  crestBudget,
  // Forces a tiny budget so the check can prove eviction hands textures back
  // when the camera moves on, without needing a thousand stubbed crests.
  setCrestBudget: (n) => { budgetOverride = n == null ? null : Math.max(1, n | 0); syncCrests(); },
  crestFailures: () => crestFailures.slice(0, 10),
  zoom: () => map?.getZoom?.() ?? 0,
  project: (lngLat) => { const p = map?.project?.(lngLat); return p ? { x: p.x, y: p.y } : null; },
  mapLayers: () => {
    try { return (map?.getStyle?.()?.layers ?? []).map((l) => l.id).filter((id) => id.startsWith("clubs")); }
    catch { return []; }
  },
};
