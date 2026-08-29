#!/usr/bin/env node
// Download the crests that Wikipedia and Wikidata do not carry, and normalise
// them into data/crests/<club-id>.png.
//
// Most of the dataset hotlinks its crests from upload.wikimedia.org. The lower
// US pyramid is not there at all — 153 clubs across USL League Two, the NPSL and
// the USL W League have no free-licensed crest anywhere — so those come from the
// leagues' own club listings and, failing that, each club's own site. Where each
// one came from is recorded per club in data/crest-sources.json.
//
// They are committed rather than hotlinked for a practical reason as much as a
// licensing one: deboxCrest() in app.js needs pixel access to lift a solid
// background, club sites do not send CORS headers, and a club-site logo is
// exactly the kind that arrives as a white-backed JPEG.
//
//   node scripts/fetch-crests.mjs            # fetch anything missing
//   node scripts/fetch-crests.mjs --refresh  # re-fetch everything
//   node scripts/fetch-crests.mjs --check    # report only, write nothing
//
// A real browser does the fetching and the encoding: it decodes svg, webp and
// gif alongside png and jpeg, and canvas gives us one consistent 128px PNG out
// the other side without pulling in an image library.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const refresh = process.argv.includes("--refresh");
const checkOnly = process.argv.includes("--check");
const SIZE = 128;
const MIN_EDGE = 24;          // anything smaller is a favicon, not a crest
const BROWSER = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";

const sourcesPath = path.join(root, "data", "crest-sources.json");
const outDir = path.join(root, "data", "crests");
const sources = JSON.parse(fs.readFileSync(sourcesPath, "utf8"));

fs.mkdirSync(outDir, { recursive: true });
const wanted = Object.entries(sources).filter(([id]) =>
  refresh || !fs.existsSync(path.join(outDir, `${id}.png`)));
console.log(`${Object.keys(sources).length} crest sources · ${wanted.length} to fetch`);
if (checkOnly || !wanted.length) {
  const have = fs.readdirSync(outDir).filter((f) => f.endsWith(".png")).length;
  console.log(`${have} crest files present in data/crests/`);
  process.exit(0);
}

const browser = await chromium.launch({ executablePath: BROWSER, args: ["--no-sandbox", "--ignore-certificate-errors"] });
const ctx = await browser.newContext({
  userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
});
// Fetch through node and re-serve with permissive CORS: the canvas has to stay
// untainted for us to read the pixels back out, and no club site sends the
// header that would allow it.
await ctx.route("**/*", async (route) => {
  const url = route.request().url();
  if (url.startsWith("http://localhost:")) return route.continue();
  try {
    const res = await fetch(url, { headers: { "User-Agent": "WorldXIMap/0.1 (+https://github.com/mapzimus/world-xi-map)" } });
    return route.fulfill({
      status: res.status, body: Buffer.from(await res.arrayBuffer()),
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
      headers: { "access-control-allow-origin": "*" },
    });
  } catch { return route.abort(); }
});
const http = await import("node:http");
const srv = http.createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><title>crests</title>"); });
await new Promise((r) => srv.listen(8974, r));
const page = await ctx.newPage();
await page.goto("http://localhost:8974/", { waitUntil: "domcontentloaded" });

let ok = 0; const failed = [];
for (const [id, src] of wanted) {
  const urls = Array.isArray(src.url) ? src.url : [src.url];
  let data = null;
  for (const url of urls) {
    data = await page.evaluate(async ({ url, SIZE, MIN_EDGE }) => {
      const img = await new Promise((resolve) => {
        const i = new Image(); i.crossOrigin = "anonymous";
        const t = setTimeout(() => resolve(null), 25000);
        i.onload = () => { clearTimeout(t); resolve(i); };
        i.onerror = () => { clearTimeout(t); resolve(null); };
        i.src = url;
      });
      if (!img) return null;
      const w = img.naturalWidth, h = img.naturalHeight;
      if (!w || !h || Math.max(w, h) < MIN_EDGE) return null;
      const scale = Math.min(1, SIZE / Math.max(w, h));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      const g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, c.width, c.height);
      try { return { png: c.toDataURL("image/png").split(",")[1], w: c.width, h: c.height }; }
      catch { return null; }
    }, { url, SIZE, MIN_EDGE });
    if (data) break;
  }
  if (!data) { failed.push(`${id} (${src.how ?? "?"})`); console.log(`  !   ${id}`); continue; }
  fs.writeFileSync(path.join(outDir, `${id}.png`), Buffer.from(data.png, "base64"));
  ok++;
  console.log(`  +   ${id.padEnd(46)}${data.w}x${data.h}`);
}
await browser.close(); srv.close();
console.log(`\n${ok} written, ${failed.length} failed`);
failed.forEach((f) => console.log(`   ! ${f}`));
process.exit(failed.length && !ok ? 1 : 0);
