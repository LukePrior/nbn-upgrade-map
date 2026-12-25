// Makes the picture shown when a page's link is shared: node scripts/pictures.mjs <site> <out folder> <paths.json> [pages at once]
// The site is a running preview (scripts/preview.mjs). Pictures land at <out>/<path>.jpg, or <out>/australia.jpg for "/".
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";

const [site, out, file, at = 4] = process.argv.slice(2);
const queue = JSON.parse(fs.readFileSync(file, "utf8")).map((path) => ({ path, tries: 0 }));
const count = queue.length,
  failed = [],
  began = Date.now();
let made = 0,
  bytes = 0,
  tiles = 0;

// Drawn at 800 x 420 and saved at 1200 x 630, so dots and labels are still readable when a chat shrinks it
const VIEW = { width: 800, height: 420, deviceScaleFactor: 1.5 };
const CSS = `body>*:not(#map):not(#shot){display:none!important}#map{position:fixed!important;inset:0!important}
#maker,.maplibregl-ctrl-top-right,.maplibregl-ctrl-attrib-button{display:none!important}.maplibregl-ctrl-bottom-right{bottom:0!important;transform:none!important}.maplibregl-ctrl-attrib{padding:2px 8px!important}
#shot{position:fixed;left:26px;bottom:26px;min-width:300px;max-width:480px;width:max-content;background:#fff;border-radius:12px;padding:17px 22px 20px;box-shadow:0 2px 14px #0004;color:#1d1f1d;font-family:-apple-system,"Helvetica Neue",Arial,sans-serif}
#shot .n{font-size:27px;font-weight:700;letter-spacing:-.02em;line-height:1.12}#shot .n small{font-size:16px;font-weight:400;letter-spacing:0;color:#5c635f}
#shot .l{display:flex;align-items:baseline;gap:10px;margin:7px 0 11px;font-size:18px}#shot .l b{font-size:50px;line-height:1;letter-spacing:-.03em}
#shot .r{display:flex;height:12px;gap:1.5px;border-radius:4px;overflow:hidden}#shot .r i{display:block;height:100%}`;

// A browser each: Chrome stops drawing in tabs that aren't in front
const launch = () =>
  puppeteer.launch({
    executablePath: process.env.CHROME,
    channel: "chrome",
    userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), "pictures-")),
    args: [
      "--hide-scrollbars",
      ...(process.platform === "darwin"
        ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"]
        : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]), // GitHub's computers have no graphics card
    ],
  });

// Just after an update the site can still give out the old page for a moment. Its picture would count as up to date
const built = (place) => {
  const file = `dist${place}index.html`;
  return fs.existsSync(file) && /og:image:alt" content="([^"]*)"/.exec(fs.readFileSync(file, "utf8"))?.[1];
};

async function picture(page, place) {
  await page.goto(site + place, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () =>
      window.engine?.map?.loaded() &&
      document.querySelector("#veil")?.classList.contains("off") &&
      // a region first counts what's on screen, then the whole region
      !(nbnPage.area && document.querySelector("#lead").textContent.includes("in view")),
    { timeout: 20000, polling: 100 },
  );
  const says = await page.$eval(
      "#lead",
      (l) => `: ${l.querySelector("b").textContent} ${l.querySelector("span").textContent}`,
    ),
    want = built(place);
  if (want && !want.endsWith(says)) throw new Error(`says "${says.slice(2)}", not what was built`);
  await page.addStyleTag({ content: CSS });
  await page.evaluate(() => {
    const card = document.createElement("div"),
      get = (q) => document.querySelector(q);
    card.id = "shot";
    card.innerHTML = `<div class="n">${get("#name").innerHTML}</div><div class="l"><b>${get("#lead b").textContent}</b><span>${get("#lead span").textContent}</span></div><div class="r">${get("#bar").innerHTML}</div>`;
    document.body.append(card);
    engine.map.resize();
    // Spread-out places get bigger dots: about a third of the gap between homes, up to 3.2 pixels
    const homes = nbnPage.key && engine.suburb(nbnPage.key)?.total,
      z = engine.map.getZoom(),
      now = z < 14 ? 0.9 + 0.4 * Math.max(0, z - 12) : 1.7 + 1.05 * (z - 14);
    if (homes)
      engine.enlarge(Math.max(1, Math.min(3.2, 0.3 * Math.sqrt((innerWidth * innerHeight) / homes)) / now));
  });
  await new Promise((r) => setTimeout(r, 450));
  await page.waitForFunction(() => engine.map.loaded() && engine.map.areTilesLoaded(), {
    timeout: 15000,
    polling: 100,
  });
  const to = path.join(out, place === "/" ? "australia.jpg" : place.slice(1, -1) + ".jpg");
  fs.mkdirSync(path.dirname(to), { recursive: true });
  bytes += (await page.screenshot({ path: to, type: "jpeg", quality: 80 })).length;
  made++;
}

await Promise.all(
  Array.from({ length: +at }, async () => {
    const browser = await launch(),
      page = await browser.newPage();
    page.on("response", (r) => {
      if (/cartocdn/.test(r.url()) && !r.fromCache()) tiles++;
    });
    await page.setViewport(VIEW);
    await page.evaluateOnNewDocument(() => {
      // The wide layout's behaviour in a small window, with room for the card at the left
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q) =>
        /max-width:799px/.test(q) ? real("(max-width:1px)") : real(/reduced-motion/.test(q) ? "all" : q);
      Object.defineProperty(window, "nbnPad", {
        get: () => () => ({ top: 18, bottom: 18, left: 215, right: 18 }),
        set() {},
      });
      localStorage.setItem("nbn-combined-news", "1");
    });
    while (queue.length) {
      const job = queue.shift();
      try {
        await picture(page, job.path);
      } catch (e) {
        if (++job.tries < 3) queue.push(job);
        else failed.push(`${job.path} ${e.message.slice(0, 80)}`);
      }
      if (made && made % 200 === 0) console.log(`${made} of ${count}, ${tiles} tile requests`);
    }
    await browser.close();
  }),
);
console.log(
  `${made} of ${count} in ${Math.round((Date.now() - began) / 1000)} s, ${Math.round(bytes / made / 1024)} kB each, ${tiles} tile requests`,
  failed,
);
process.exit(failed.length ? 1 : 0); // Chrome can keep Node waiting for minutes after it's closed
