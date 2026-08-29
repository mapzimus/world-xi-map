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

let failures = 0;
const ok = (name, cond, detail = "") => {
  console.log(`  ${cond ? "ok  " : "FAIL"}  ${name}${cond || !detail ? "" : `  — ${detail}`}`);
  if (!cond) failures++;
};

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
                                        args: ["--use-angle=swiftshader"] });

async function boot({ blockReadback }) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // the basemap and the crest CDN are stubbed so this is a test of our code,
  // not of somebody else's uptime
  await ctx.route(/tiles\.openfreemap\.org/i, (r) => /styles?\//.test(r.request().url())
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
  await page.waitForTimeout(6000);
  const state = await page.evaluate(() => ({
    readout: document.querySelector("#readout")?.textContent?.trim() ?? "",
    shown: window.__worldxi?.shownClubCount?.() ?? null,
    legendRows: document.querySelectorAll("[data-league]").length,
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

await browser.close();
server.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
