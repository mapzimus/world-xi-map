#!/usr/bin/env node
// Boot the site in a headless browser and assert the map actually initialises.
//
// This exists because of a bug that reached production. The fallback dots were
// registered with map.addImage(...circleImage(...)) *before* the club source
// and layers were added, and circleImage ended in getImageData — the one call
// browser fingerprinting defences block (Brave's shield, Firefox's
// resistFingerprinting, several privacy extensions). Under those settings it
// threw a SecurityError, addMapLayers aborted before addSource, and the result
// was a globe that drew, a legend that built, and not a single club on the map.
//
// Nothing in the data pipeline could have caught that, and neither could a
// browser check that only ever runs in a permissive browser. So the second
// case here is the point: boot with canvas readback denied and require the
// clubs to render anyway.
//
//   node scripts/check-browser.mjs
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css",
                ".json":"application/json", ".geojson":"application/geo+json", ".png":"image/png" };

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "") || "index.html";
  const file = path.join(root, rel.endsWith("/") ? rel + "index.html" : rel);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end("not found");
  }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64");

// A solid 128px magenta square, built here rather than committed: no crest in
// the data is that colour, so counting magenta pixels in a screenshot says
// whether crests are actually being *painted* — which the resident count
// cannot, since it is the page's own bookkeeping. That gap is how the map
// shipped a refresh call that was a no-op and never drew a single crest.
function solidPng(w, h, [r, g, b, a]) {
  const table = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (buf) => { let c = -1; for (const x of buf) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([r, g, b, a], y * (w * 4 + 1) + 1 + x * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const CREST_PNG = solidPng(128, 128, [255, 0, 255, 255]);

let failures = 0;
const ok = (name, cond, detail = "") => {
  console.log(`  ${cond ? "ok  " : "FAIL"}  ${name}${cond || !detail ? "" : `  — ${detail}`}`);
  if (!cond) failures++;
};

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
                                        args: ["--use-angle=swiftshader"] });

async function boot({ blockReadback, blockBasemap }) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // the basemap and the crest CDN are stubbed so this is a test of our code,
  // not of somebody else's uptime
  await ctx.route(/tiles\.openfreemap\.org/i, (r) => blockBasemap
    ? r.abort("failed")
    : /styles?\//.test(r.request().url())
      ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#101828" } }] }) })
      : r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" }));
  await ctx.route(/upload\.wikimedia\.org/i, (r) =>
    r.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: PNG }));
  if (blockReadback) {
    await ctx.addInitScript(() => {
      CanvasRenderingContext2D.prototype.getImageData = function () {
        throw new DOMException("Canvas readback blocked", "SecurityError");
      };
    });
  }
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => !!window.__worldxi, null, { timeout: 30000 }).catch(() => {});
  // the basemap fallback deliberately waits 8s before giving up on the tile host
  await page.waitForTimeout(blockBasemap ? 14000 : 6000);
  const state = await page.evaluate(() => ({
    clubLayers: window.__worldxi?.mapLayers?.() ?? [],
    readout: document.querySelector("#readout")?.textContent?.trim() ?? "",
    shown: window.__worldxi?.shownClubCount?.() ?? null,
    legendRows: document.querySelectorAll("#legend-list [data-league]").length,
    // shownClubCount counts the data, not the map — the whole point of the bug
    // was that those disagreed, so ask the map itself what it is drawing
    clubLayers: window.__worldxi?.mapLayers?.() ?? [],
  }));
  await ctx.close();
  return { ...state, pageErrors };
}

console.log("\nBoots normally");
{
  const r = await boot({ blockReadback: false });
  ok("the legend is built", r.legendRows > 0, `${r.legendRows} rows`);
  ok("clubs are on the map", (r.shown ?? 0) > 0, `shown=${r.shown} readout="${r.readout}"`);
  ok("the club layers exist", r.clubLayers.length > 0, `layers=[${r.clubLayers}]`);
  ok("no page errors", r.pageErrors.length === 0, r.pageErrors[0] ?? "");
}

console.log("\nBoots with canvas readback denied (fingerprinting defences)");
{
  const r = await boot({ blockReadback: true });
  ok("the legend is built", r.legendRows > 0, `${r.legendRows} rows`);
  // the regression: the layer list was empty and the readout read
  // "The map layers failed to initialise." — while shownClubCount still said 96
  ok("the club layers exist", r.clubLayers.length > 0, `layers=[${r.clubLayers}]`);
  ok("the map layers did initialise", !/failed to initialise/i.test(r.readout), r.readout);
}

console.log("\nBoots with the tile host unreachable");
{
  // Every club layer lives inside the map's style, so before the fallback this
  // left the page with no globe and no clubs at all — the whole map hostage to
  // one free third-party service.
  const r = await boot({ blockBasemap: true });
  ok("the club layers exist anyway", r.clubLayers.length > 0, `layers=[${r.clubLayers}] readout="${r.readout}"`);
  ok("clubs are on the map", (r.shown ?? 0) > 0, `shown=${r.shown}`);
}

// ---------------------------------------------------------------- facets
// 99 leagues in a flat list of nine sections is a list nobody reads. Gender and
// country narrow the list *and* the globe together, so what the legend shows is
// always what the map draws — these check the two never come apart.

console.log("\nThe gender and country facets narrow the list and the map together");
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.route(/tiles\.openfreemap\.org/i, (r) => /styles?\//.test(r.request().url())
    ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#101828" } }] }) })
    : r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" }));
  await ctx.route(/upload\.wikimedia\.org/i, (r) =>
    r.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: PNG }));
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => !!window.__worldxi?.leagues?.length, null, { timeout: 30000 });

  const look = () => page.evaluate(() => ({
    rows: [...document.querySelectorAll("#legend-list [data-league]")].map((el) => el.dataset.league),
    on: window.__worldxi.state.on,
    visible: window.__worldxi.state.visible,
    filter: window.__worldxi.mapFilter(),
    readout: document.querySelector("#readout").textContent.trim(),
    summary: document.querySelector("#facet-summary").textContent.trim(),
  }));
  const setAll = () => page.evaluate(() =>
    window.__worldxi.leagues.forEach((l) => window.__worldxi.setLeague(l.key, true)));

  const countries = await page.evaluate(() => window.__worldxi.countries.map((c) => c.name));
  // against the data itself, not a count that goes stale every expansion
  const distinct = await page.evaluate(() => new Set(window.__worldxi.leagues.map((l) => l.country)).size);
  ok("every country in the data is offered", countries.length === distinct && countries.length >= 65,
     `${countries.length} offered, ${distinct} in the data`);
  ok("the country list is in the select", await page.locator("#country-filter option").count() === countries.length + 1);

  await setAll();
  const all = await look();

  await page.evaluate(() => window.__worldxi.setFacet({ gender: "women" }));
  const women = await look();
  ok("women narrows the list", women.rows.length > 0 && women.rows.length < all.rows.length,
     `${women.rows.length} of ${all.rows.length} rows`);
  ok("and every row left is a women's league",
     await page.evaluate((keys) => keys.every((k) => window.__worldxi.leagues.find((l) => l.key === k).gender === "women"), women.rows));
  // As a set: the legend lists by section, the filter by the pipeline's own
  // order, and only the membership has to agree.
  const sameSet = (a, b) => a.length === b.length && new Set(a).size === new Set([...a, ...b]).size;
  ok("the map filter matches the list exactly",
     sameSet(women.filter[2][1], women.rows),
     `filter=${women.filter[2][1].length} rows=${women.rows.length}`);
  ok("the readout says why the map shrank", /women/i.test(women.readout), women.readout);

  await page.evaluate(() => window.__worldxi.setFacet({ country: "United States" }));
  const usw = await look();
  ok("country composes with gender", usw.rows.length > 0 && usw.rows.length < women.rows.length,
     `${usw.rows.length} rows`);
  ok("nothing was switched off, only hidden",
     usw.on.length === all.on.length && usw.visible.length === usw.rows.length,
     `on=${usw.on.length} of ${all.on.length}`);

  await page.evaluate(() => window.__worldxi.setFacet({ country: "Sweden", gender: "men" }));
  const swe = await look();
  ok("a country with one men's league lists one row", swe.rows.length === 1, `${swe.rows.length} rows`);

  await page.evaluate(() => window.__worldxi.setFacet({ query: "damall" }));
  const q = await look();
  ok("the list filter narrows the list", q.rows.length === 0, `${q.rows.length} rows`);
  ok("but the list filter never touches the map",
     JSON.stringify(q.filter) === JSON.stringify(swe.filter), "map filter changed while typing");
  ok("an empty list offers a way out", await page.locator(".legend-empty").count() === 1);

  // Searching for a club the facets are hiding has to reach it.
  await page.evaluate(() => window.__worldxi.setFacet({ gender: "women", country: "Japan", query: "" }));
  const hit = (await page.evaluate(() => window.__worldxi.searchClubs("arsenal")))[0];
  await page.evaluate((id) => window.__worldxi.selectClub(id), hit.id);
  const found = await page.evaluate(() => window.__worldxi.state);
  ok("search overrides the facets rather than flying to nothing",
     found.gender === "all" && found.country === "" && found.visible.includes("epl"),
     `gender=${found.gender} country="${found.country}"`);

  // Facets survive a reload; a country that no longer exists does not.
  await page.evaluate(() => window.__worldxi.setFacet({ gender: "women", country: "Sweden" }));
  // Writes are debounced, and with every league switched on this page is busy
  // decoding 4,182 stubbed crests — a fixed wait races the timer. Wait for the
  // write itself.
  await page.waitForFunction(() => (localStorage.getItem("worldxi.v3") ?? "").includes("Sweden"),
    null, { timeout: 10000 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__worldxi?.leagues?.length, null, { timeout: 30000 });
  const back = await page.evaluate(() => window.__worldxi.state);
  ok("facets survive a reload", back.gender === "women" && back.country === "Sweden",
     `gender=${back.gender} country="${back.country}"`);

  await page.evaluate(() => localStorage.setItem("worldxi.v3",
    JSON.stringify({ v: 4, on: ["epl"], collapsed: [], gender: "women", country: "Atlantis" })));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__worldxi?.leagues?.length, null, { timeout: 30000 });
  const junk = await page.evaluate(() => window.__worldxi.state);
  ok("a saved country that is gone from the data is dropped, not obeyed",
     junk.country === "" && junk.gender === "women", `country="${junk.country}"`);

  // v3 predates the facets; its league choices are still good.
  await page.evaluate(() => localStorage.setItem("worldxi.v3",
    JSON.stringify({ v: 3, on: ["epl", "nwsl"], collapsed: ["eu"] })));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__worldxi?.leagues?.length, null, { timeout: 30000 });
  const v3 = await page.evaluate(() => window.__worldxi.state);
  ok("a v3 save is migrated, not discarded",
     v3.on.length === 2 && v3.gender === "all" && v3.country === "", JSON.stringify(v3.on));

  // The sections answer "where" only; a global "Women" bucket used to be the
  // ninth, which is what the gender facet replaced.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__worldxi?.leagues?.length, null, { timeout: 30000 });
  const grouping = await page.evaluate(() => {
    // With the tiers facet at its default the all-lower-tier NCAA section is
    // rightly absent, so open it up before counting sections.
    window.__worldxi.setFacet({ tiers: "all" });
    const keys = [...document.querySelectorAll("#legend-list [data-group]")].map((el) => el.dataset.group);
    return { keys, leagues: window.__worldxi.leagues.map((l) => l.group) };
  });
  ok("the sections are geographic, and there are eight",
     grouping.keys.length === 8 && !grouping.keys.includes("women") && !grouping.keys.includes("other"),
     grouping.keys.join(", "));
  ok("every league lands in one of them",
     grouping.leagues.every((g) => grouping.keys.includes(g)),
     [...new Set(grouping.leagues.filter((g) => !grouping.keys.includes(g)))].join(", "));

  // A save from before the regrouping names a group that no longer exists.
  await page.evaluate(() => localStorage.setItem("worldxi.v3",
    JSON.stringify({ v: 4, on: ["epl"], collapsed: ["women", "top"], gender: "all", country: "" })));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__worldxi?.leagues?.length, null, { timeout: 30000 });
  const stale = await page.evaluate(() => window.__worldxi.state);
  ok("a collapsed group that no longer exists is dropped, not obeyed",
     !stale.collapsed.includes("women") && stale.collapsed.includes("top"), stale.collapsed.join(", "));

  // The NCAA lists spell the same school two ways; the pipeline picks one and
  // keeps the other as an alias so the short name people type still finds it.
  const aliasHits = await page.evaluate(() => ["Cal Poly", "UCSD", "UConn"]
    .map((q) => ({ q, hits: window.__worldxi.searchClubs(q).map((h) => h.name) })));
  for (const { q, hits } of aliasHits) ok(`"${q}" finds its programme`, hits.length > 0, hits.join(", "));

  ok("no page errors", pageErrors.length === 0, pageErrors[0] ?? "");
  await ctx.close();
}

// ------------------------------------------------- default view & places
// The opening view is every nation's top flight; the lower tiers, college and
// amateur leagues wait behind one checkbox. And a place — a nation, continent,
// US state or metro — is a camera move offered in search, never a filter.
console.log("\nThe default view is every nation's top flight, with places to fly to");
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.route(/tiles\.openfreemap\.org/i, (r) => /styles?\//.test(r.request().url())
    ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#101828" } }] }) })
    : r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" }));
  await ctx.route(/upload\.wikimedia\.org/i, (r) =>
    r.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: PNG }));
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => !!window.__worldxi?.leagues?.length, null, { timeout: 30000 });
  await page.waitForTimeout(3000);

  const fresh = await page.evaluate(() => ({
    state: window.__worldxi.state,
    topKeys: window.__worldxi.leagues.filter((l) => l.topFlight).map((l) => l.key),
    lowerCount: window.__worldxi.leagues.filter((l) => !l.topFlight).length,
    shown: window.__worldxi.shownClubCount(),
  }));
  ok("the data marks a lower tier at all", fresh.lowerCount >= 20, `${fresh.lowerCount} lower-tier leagues`);
  ok("a first visit switches on exactly the top flights",
     fresh.state.on.length === fresh.topKeys.length && fresh.state.on.every((k) => fresh.topKeys.includes(k)),
     `${fresh.state.on.length} on, ${fresh.topKeys.length} top flights`);
  ok("and the tiers facet starts narrowed", fresh.state.tiers === "top", fresh.state.tiers);
  ok("far more than the big five are drawn", fresh.shown > 1500, `shown=${fresh.shown}`);

  // The checkbox is the one way in to the lower tiers, so it has to really
  // reveal them — and unticking has to hide, not switch off.
  const before = await page.evaluate(() => document.querySelectorAll("#legend-list [data-league]").length);
  await page.locator("#tier-filter").check();
  const opened = await page.evaluate(() => ({
    rows: document.querySelectorAll("#legend-list [data-league]").length,
    tiers: window.__worldxi.state.tiers, on: window.__worldxi.state.on.length,
  }));
  ok("ticking the box lists the lower tiers", opened.tiers === "all" && opened.rows > before,
     `${before} -> ${opened.rows} rows`);
  await page.locator("#tier-filter").uncheck();
  const closed = await page.evaluate(() => ({
    rows: document.querySelectorAll("#legend-list [data-league]").length,
    on: window.__worldxi.state.on.length,
  }));
  ok("unticking hides them without switching anything off",
     closed.rows === before && closed.on === opened.on, `rows=${closed.rows} on=${closed.on}`);

  // Places: the metadata carries all four kinds, search offers them, and
  // choosing one moves the camera without touching a single filter.
  const kinds = await page.evaluate(() => new Set(window.__worldxi.places.map((pl) => pl.kind)).size);
  ok("places carry all four kinds", kinds === 4, `${kinds} kinds`);
  await page.fill("#club-search", "greater london");
  // The suggestion list renders on an animation frame, so a fixed wait races
  // it — that raced once and reported "0 rows" for a list that was about to
  // appear. Wait for the row itself.
  const placeRow = await page.waitForSelector(".search-place", { timeout: 5000 })
    .then(() => page.locator(".search-place").count()).catch(() => 0);
  ok("searching a place offers a place row", placeRow > 0, `${placeRow} rows`);
  const pre = await page.evaluate(() => ({ on: window.__worldxi.state.on.length, tiers: window.__worldxi.state.tiers }));
  await page.evaluate(() => {
    const pl = window.__worldxi.searchPlaces("greater london")[0];
    window.__worldxi.flyToPlace(pl);
  });
  await page.waitForTimeout(2500);
  const after = await page.evaluate(() => ({
    center: window.__worldxi.mapCenter(), on: window.__worldxi.state.on.length, tiers: window.__worldxi.state.tiers,
  }));
  ok("flying to Greater London lands on London",
     after.center && Math.abs(after.center[0] - -0.1) < 1.5 && Math.abs(after.center[1] - 51.5) < 1.5,
     JSON.stringify(after.center));
  // Greater London's clubs are top-flight and already drawn, so focusing it
  // must leave every filter exactly as it was.
  ok("a place you can already see never touches the filters",
     after.on === pre.on && after.tiers === pre.tiers);

  // The country picker is the exception by design: it frames the country and
  // makes sure something of it is visible.
  await page.selectOption("#country-filter", "Japan");
  await page.waitForTimeout(2500);
  const jp = await page.evaluate(() => ({
    center: window.__worldxi.mapCenter(), country: window.__worldxi.state.country,
    visible: window.__worldxi.state.visible,
  }));
  ok("picking a country flies to it",
     jp.center && jp.center[0] > 125 && jp.center[0] < 150 && jp.center[1] > 28 && jp.center[1] < 46,
     JSON.stringify(jp.center));
  ok("and its clubs are visible", jp.country === "Japan" && jp.visible.length > 0,
     `visible=${jp.visible.join(",")}`);

  // Alaska, Hawaii and Puerto Rico read as empty on the map until you look:
  // Alaska's two UPSL clubs are absent from the league article that feeds the
  // roster, and Puerto Rico is a FIFA nation whose league was never carried.
  // These assert the map now answers for all three rather than silently not.
  const outposts = await page.evaluate(() => {
    const inBox = ([w, s, e, n]) => window.__worldxi.features()
      .filter((f) => { const [x, y] = f.geometry.coordinates; return x >= w && x <= e && y >= s && y <= n; });
    return {
      alaska: inBox([-180, 51, -129, 71.6]).map((f) => f.properties.name),
      hawaii: inBox([-160.6, 18.5, -154.5, 22.5]).length,
      pr: inBox([-67.5, 17.6, -65.1, 18.6]).length,
      prLeague: window.__worldxi.leagues.find((l) => l.country === "Puerto Rico"),
      usvi: window.__worldxi.leagues.find((l) => l.country === "U.S. Virgin Islands"),
      placeNames: window.__worldxi.places.filter((pl) => ["Alaska", "Puerto Rico", "Hawaii"].includes(pl.name))
        .map((pl) => `${pl.name}/${pl.kind}:${pl.count}`),
    };
  });
  ok("Alaska has clubs", outposts.alaska.length >= 2, outposts.alaska.join(", "));
  ok("Hawaii still has its NCAA programmes", outposts.hawaii >= 7, `${outposts.hawaii} clubs`);
  ok("Puerto Rico has its own top flight", !!outposts.prLeague?.topFlight && outposts.pr >= 10,
     `${outposts.pr} clubs in the box, league=${outposts.prLeague?.label}`);
  ok("the US Virgin Islands are on the map", !!outposts.usvi, outposts.usvi?.label ?? "absent");
  // Puerto Rico is a US territory and a nation; it must not be offered twice.
  ok("Puerto Rico is offered once, as a nation",
     outposts.placeNames.filter((n) => n.startsWith("Puerto Rico")).length === 1,
     outposts.placeNames.join(", "));
  ok("Alaska is offered as a place to fly to",
     outposts.placeNames.some((n) => n.startsWith("Alaska/state")), outposts.placeNames.join(", "));

  // The panels float over the map. Framing Alaska once put both its clubs
  // behind the legend — the readout counted two, the map appeared to show
  // none — so assert the frame actually leaves them visible.
  await page.evaluate(() => {
    window.__worldxi.setFacet({ tiers: "all" });
    window.__worldxi.flyToPlace(window.__worldxi.places.find((p) => p.name === "Alaska"));
  });
  await page.waitForTimeout(3000);
  const framed = await page.evaluate(() => {
    const panel = document.querySelector("#legend").getBoundingClientRect();
    const pts = window.__worldxi.features()
      .filter((f) => /Alaska|MatSu/.test(f.properties.name))
      .map((f) => window.__worldxi.project(f.geometry.coordinates));
    return pts.map((p) => ({
      onScreen: p.x > 0 && p.x < innerWidth && p.y > 0 && p.y < innerHeight,
      underPanel: p.x >= panel.left && p.x <= panel.right && p.y >= panel.top && p.y <= panel.bottom,
    }));
  });
  ok("Alaska's clubs are framed clear of the panels",
     framed.length >= 2 && framed.every((p) => p.onScreen && !p.underPanel), JSON.stringify(framed));

  // Being in frame is not the same as being on the map. Alaska's two clubs are
  // UPSL — a lower tier, off by default — so the first version of this framed
  // an empty state perfectly and the check above still passed. Assert what the
  // map is drawing, and that reaching for a place says what it switched on.
  const drawn = await page.evaluate(() => {
    const shown = new Set(window.__worldxi.state.visible);
    const pl = window.__worldxi.places.find((p) => p.name === "Alaska");
    const [w, s, e, n] = pl.bbox;
    return {
      here: window.__worldxi.features().filter((f) => {
        const [x, y] = f.geometry.coordinates;
        return x >= w && x <= e && y >= s && y <= n && shown.has(f.properties.leagueKey);
      }).length,
      readout: document.querySelector("#readout").textContent.trim(),
    };
  });
  ok("and they are actually drawn, not just in shot", drawn.here >= 2, `${drawn.here} drawn · "${drawn.readout}"`);
  ok("the readout says what focusing Alaska switched on",
     /switched on/i.test(drawn.readout), drawn.readout);

  ok("no page errors", pageErrors.length === 0, pageErrors[0] ?? "");
  await ctx.close();
}

// ------------------------------------------------------- crest memory
// Each crest is a 128px RGBA texture. Residency used to follow the leagues
// switched on, so "include lower tiers" plus All loaded all 4,660 — 305 MB of
// pixels, enough to kill a phone tab, and all of it below the zoom where
// icon-opacity even draws a crest. Residency follows the viewport now; these
// hold that line, and hold the crests to actually appearing.
console.log("\nCrest textures stay bounded, and still show up");
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.route(/tiles\.openfreemap\.org/i, (r) => /styles?\//.test(r.request().url())
    ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#101828" } }] }) })
    : r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" }));
  // every hotlinked crest comes back as the magenta square; the committed ones
  // under data/crests are served as themselves
  await ctx.route(/upload\.wikimedia\.org|commons\.wikimedia\.org/i, (r) =>
    r.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: CREST_PNG }));
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => !!window.__worldxi?.leagues?.length, null, { timeout: 30000 });
  await page.waitForTimeout(4000);

  // Magenta pixels in a screenshot of the page. The screenshot is decoded in
  // the page itself, which saves this script a PNG decoder.
  const painted = async () => {
    const b64 = (await page.screenshot({ type: "png" })).toString("base64");
    return page.evaluate(async (b64) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width; c.height = img.height;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 80 && d[i + 2] > 200) n++;
      return n;
    }, b64);
  };
  const look = () => page.evaluate(() => ({
    resident: window.__worldxi.crestsResident(),
    budget: window.__worldxi.crestBudget(),
    failures: window.__worldxi.crestFailures(),
  }));

  // The opening view is below the zoom at which crests are drawn at all.
  const opening = await look();
  ok("nothing is loaded at the opening zoom, where crests are invisible",
     opening.resident === 0, `${opening.resident} resident`);

  await page.evaluate(() => {
    window.__worldxi.setFacet({ tiers: "all", gender: "all", country: "" });
    window.__worldxi.leagues.forEach((l) => window.__worldxi.setLeague(l.key, true));
  });
  await page.waitForTimeout(6000);
  const all = await look();
  ok("switching every league on loads no crests at world zoom",
     all.resident === 0, `${all.resident} resident with ${await page.evaluate(() => window.__worldxi.shownClubCount())} clubs shown`);

  // ...but zooming in must still produce crests, or this is just a broken map.
  await page.evaluate(() => window.__worldxi.flyToPlace(
    window.__worldxi.places.find((p) => p.name === "Greater London")));
  await page.waitForTimeout(8000);
  const london = await look();
  ok("zooming in loads the crests in view", london.resident > 0, `${london.resident} resident`);
  ok("and stays inside the texture budget",
     london.resident <= london.budget, `${london.resident}/${london.budget}`);
  ok("no crest failed to decode", london.failures.length === 0, london.failures[0] ?? "");
  // Loaded is not painted. A symbol tile resolves its icons when it is laid
  // out, and nothing re-laid it out when a crest arrived: the refresh that was
  // meant to was a no-op, and every one of the crests counted above stayed
  // invisible until a filter change happened to reload the tile.
  const londonPx = await painted();
  ok("and the crests are actually painted", londonPx > 1000, `${londonPx} crest pixels on screen`);

  // Once full, the budget has to empty again. It used to evict only when the
  // count *exceeded* the budget, which a loader that stops at the budget never
  // did — so the first dense view got crests and every view after it got dots.
  // Forty is small enough that Manchester alone overflows it.
  await page.evaluate(() => window.__worldxi.setCrestBudget(40));
  await page.waitForTimeout(3000);
  const squeezed = await look();
  ok("a smaller budget hands textures back", squeezed.resident <= 40, `${squeezed.resident} resident`);
  await page.evaluate(() => window.__worldxi.flyToPlace(
    window.__worldxi.places.find((p) => p.name === "Greater Manchester")));
  await page.waitForTimeout(9000);
  const manc = await look();
  const mancPx = await painted();
  const mancIds = new Set(await page.evaluate(() => window.__worldxi.crestResidentIds()));
  const mancHere = await page.evaluate(() => {
    const [w, s, e, n] = window.__worldxi.places.find((p) => p.name === "Greater Manchester").bbox;
    return window.__worldxi.features()
      .filter((f) => { const [x, y] = f.geometry.coordinates; return x >= w && x <= e && y >= s && y <= n && f.properties.crest; })
      .map((f) => f.properties.id);
  });
  const mancResident = mancHere.filter((id) => mancIds.has(id)).length;
  ok("moving on with a full budget still loads the new view's crests",
     mancResident > 0 && manc.resident <= 40, `${mancResident} of Manchester's resident, ${manc.resident}/40`);
  ok("and paints them", mancPx > 1000, `${mancPx} crest pixels on screen`);
  await page.evaluate(() => window.__worldxi.setCrestBudget(null));

  // Every crest committed under data/crests is 128px on its long edge, which
  // took a code path handing an ImageBitmap to a function that reads pixels.
  // It threw, the catch swallowed it, and all 448 rendered as plain dots.
  const local = await page.evaluate(async () => {
    const f = window.__worldxi.features().find((x) => String(x.properties.crest || "").startsWith("crests/"));
    if (!f) return null;
    window.__worldxi.setLeague(f.properties.leagueKey, true);
    window.__worldxi.selectClub(f.properties.id, { zoom: 11 });
    return f.properties.name;
  });
  await page.waitForTimeout(9000);
  const after = await look();
  ok(`a committed 128px crest renders (${local})`,
     after.resident > 0 && after.failures.length === 0,
     `${after.resident} resident, ${after.failures.length} failed`);

  ok("no page errors", pageErrors.length === 0, pageErrors[0] ?? "");
  await ctx.close();
}

// ---------------------------------------------------------------- mobile
// The sheet used to be closable only by pressing the same pill again — no
// header, no close button, nothing dismissing it — while covering 59% of a
// phone screen. Reaching for the map has to get you back to the map.
async function phone(steps) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.route(/tiles\.openfreemap\.org/i, (r) => /styles?\//.test(r.request().url())
    ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#101828" } }] }) })
    : r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" }));
  await ctx.route(/upload\.wikimedia\.org/i, (r) =>
    r.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: PNG }));
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(6000);
  const shown = (sel) => page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && el.getBoundingClientRect().height > 0;
  }, sel);
  const openLegend = () => page.locator('.sheet-bar button[data-sheet="legend"]').click();
  await steps({ page, shown, openLegend });
  await ctx.close();
}

console.log("\nOn a phone, the filter sheet gets out of the way");
await phone(async ({ page, shown, openLegend }) => {
  ok("nothing covers the map at rest", !(await shown(".legend")) && !(await shown("#sheet-head")));
  await openLegend(); await page.waitForTimeout(500);
  ok("the sheet opens with a visible way to close it", await shown("#sheet-head"));
  const h = await page.evaluate(() => Math.round(document.querySelector(".legend").getBoundingClientRect().height / innerHeight * 100));
  ok(`the sheet leaves most of the screen as map (${h}%)`, h <= 50, `${h}% of the viewport`);
  await page.locator("#sheet-close").click(); await page.waitForTimeout(500);
  ok("Done closes it", !(await shown(".legend")) && !(await shown("#sheet-head")));
});
await phone(async ({ page, shown, openLegend }) => {
  await openLegend(); await page.waitForTimeout(500);
  await page.mouse.move(195, 200); await page.mouse.down();
  await page.mouse.move(235, 250, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(700);
  ok("reaching for the map closes it", !(await shown(".legend")));
});
await phone(async ({ page, shown, openLegend }) => {
  await openLegend(); await page.waitForTimeout(500);
  await page.locator(".legend [data-league]").first().click(); await page.waitForTimeout(500);
  ok("but toggling a league does not", await shown(".legend"));
});

await browser.close();
server.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
