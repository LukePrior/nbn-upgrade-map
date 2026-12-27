// The map in a real browser. Start a preview first (npm run preview), then:  SITE=http://127.0.0.1:8600 node --test --test-force-exit tests/browser.test.mjs
import assert from "node:assert/strict";
import { after, before, test as run } from "node:test";
import puppeteer from "puppeteer-core";

const SITE = process.env.SITE || "http://127.0.0.1:8600";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// PART=2/4 runs every fourth test, starting with the second, so that several computers can share them
const [part, parts] = (process.env.PART || "1/1").split("/").map(Number);
let count = 0,
  browser;
const test = (name, body) => count++ % parts === part - 1 && run(name, body);
before(async () => {
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: (process.env.CHROME_ARGS || "--use-angle=metal --enable-gpu --ignore-gpu-blocklist").split(" "),
  });
});
after(async () => {
  await Promise.race([browser?.close(), sleep(3000)]); // Chrome sometimes never answers
  browser?.process()?.kill("SIGKILL");
});

/** A fresh visitor's page. `slow` delays matching requests: {pattern, ms}. */
async function visit(path, { nogl = false, width = 1280, height = 800, slow, before } = {}) {
  const context = await browser.createBrowserContext(),
    page = await context.newPage();
  page.errors = [];
  page.slow = slow;
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.setViewport({ width, height, isMobile: width < 800, hasTouch: width < 800 });
  if (before) await page.evaluateOnNewDocument(before);
  if (nogl)
    await page.evaluateOnNewDocument(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...a) {
        return /webgl/.test(kind) ? null : real.call(this, kind, ...a);
      };
    });
  if (slow) {
    await page.setRequestInterception(true);
    page.on("request", (r) =>
      page.slow?.pattern.test(r.url())
        ? setTimeout(() => r.continue().catch(() => {}), page.slow.ms)
        : r.continue(),
    );
  }
  await page.goto(SITE + path, { waitUntil: "domcontentloaded" });
  return page;
}
const text = (page, q) =>
  page.evaluate((q) => document.querySelector(q)?.innerText.replace(/\s+/g, " ").trim() || "", q);
/** Waits until `read` gives something `ok` accepts, and says what it last gave if it never does. */
async function until(read, ok, ms = 12000) {
  const end = Date.now() + ms;
  let last;
  do {
    last = await Promise.resolve(read()).catch((e) => {
      if (!/context was destroyed/.test(e.message)) throw e; // Back was loading a page just then
    });
    if (ok instanceof RegExp ? ok.test(last) : ok(last)) return last;
    await sleep(100);
  } while (Date.now() < end);
  assert.fail(`still ${JSON.stringify(last)}, wanted ${ok}`);
}
const name = (page, ok, ms) => until(() => text(page, "#name"), ok, ms);
const tab = (page, label) =>
  page.evaluate(
    (l) => [...document.querySelectorAll("#tabs button")].find((b) => b.innerText.trim() === l).click(),
    label,
  );
/** The page arrives with its tabs and rows in place. This waits until the app has replaced them with working ones. */
const drawn = (page) => page.waitForSelector("#tabs[data-k]");
/** Waits until `q` has been the same element for a second: a list is drawn again when the map stops, and takes the focus when it opens. */
const steady = (page, q) =>
  page.waitForFunction(
    (q) => {
      const el = document.querySelector(q),
        now = performance.now();
      if (el !== window.steady?.el || engine.map.isMoving()) window.steady = { el, since: now };
      return el && now - window.steady.since > 1000;
    },
    {},
    q,
  );
const find = async (page, words) => {
  await page.click("#q", { clickCount: 3 });
  await page.type("#q", words);
  await page.waitForSelector("#results [role=option]");
  await page.click("#results [role=option]");
};
const row = (page, label) =>
  page.evaluate(
    (l) => [...document.querySelectorAll("#rows button")].find((b) => b.innerText.includes(l))?.click(),
    label,
  );

test("a suburb page opens on its suburb, with the same headline on every tab", async () => {
  const p = await visit("/act/kambah/");
  await name(p, /^Kambah ACT/);
  await drawn(p);
  const lead = await text(p, "#lead");
  assert.match(lead, /^\d+% have or can order fibre$/);
  for (const t of ["Streets", "History", "Overview"]) {
    await tab(p, t);
    await sleep(700);
    assert.equal(await text(p, "#lead"), lead, t);
  }
  await until(() => text(p, "#report"), /Part of Australian Capital Territory/);
  assert.deepEqual(p.errors, []);
});

test("where NBN gives few details, that is the headline on every tab, not a share", async () => {
  const p = await visit("/qld/yarrabilba/", { before: watchBox });
  await drawn(p);
  for (const t of ["Streets", "History", "Overview"]) {
    await tab(p, t);
    await sleep(700);
  }
  const leads = new Set((await p.evaluate(() => shown)).map((s) => JSON.parse(s)[1][1].replace(/\s+/g, " ")));
  assert.equal(leads.size, 1, [...leads].join(" / "));
  assert.match([...leads][0], /^[\d,]+ of [\d,]+ addresses have no details from NBN$/);
});

test("names with an apostrophe", async () => {
  const p = await visit("/act/o'connor/");
  await name(p, /^O'Connor ACT/);
  assert.match(decodeURIComponent(new URL(p.url()).pathname), /^\/act\/o'connor\/$/);
  await p.goto(SITE + "/?suburb=o%27connor&state=act&commit=latest");
  await name(p, /^O'Connor ACT/);
});

test("Mc names, and links from before they had their second capital", async () => {
  const p = await visit("/act/mckellar/?only-street=Mcguiness%20Place");
  await name(p, /^McKellar ACT/);
  await until(() => p.url(), /only-street=McGuiness/);
});

test("Australia's figures are for all of it on any screen", async () => {
  const seen = [];
  for (const [width, height] of [
    [320, 568],
    [844, 390],
    [1280, 800],
  ]) {
    const p = await visit("/", { width, height });
    await drawn(p);
    await sleep(500);
    seen.push([await text(p, "#lead"), await text(p, "#rows b")].join());
  }
  assert.equal(new Set(seen).size, 1, seen.join(" / "));
});

test("zoomed out to one region, every tab has that region's own figure", async () => {
  const p = await visit("/?at=-33.85,151,10");
  await drawn(p);
  await name(p, /^Greater Sydney$/);
  const lead = await until(() => text(p, "#lead"), /^\d+% have or can order fibre$/);
  for (const t of ["Suburbs", "History"]) {
    await tab(p, t);
    await sleep(1200);
    assert.equal(await text(p, "#lead"), lead, t);
  }
  await p.goto(SITE + "/nsw/greater-sydney/");
  assert.equal(await text(p, "#lead"), lead);
});

test("a region adds up its suburbs, says what it is part of, and links up to Australia", async () => {
  const p = await visit("/nsw/sydney-inner-west/");
  await name(p, /Inner West/);
  const names = [];
  for (let i = 0; i < 6; i++) {
    const link = await p.waitForSelector("#report .checked button", { timeout: 4000 }).catch(() => null);
    if (!link) break;
    const next = await link.evaluate((b) => b.innerText);
    await link.click();
    await name(p, (n) => n === next);
    names.push(next);
  }
  assert.deepEqual(names, ["Greater Sydney", "New South Wales", "Australia"]);
});

// Notes every different thing the box shows, frame by frame, from the moment the page is there
const watchBox = () => {
  window.shown = [];
  const look = () => {
    const el = (id) => document.getElementById(id),
      seen = (id) => getComputedStyle(el(id)).visibility === "visible",
      now = JSON.stringify([
        el("panel").offsetHeight,
        seen("place") && [el("name").innerText, el("lead").innerText.trim()],
        seen("place") && [...document.querySelectorAll("#bar i")].map((i) => i.offsetWidth).join(),
        seen("explore") && ["tabs", "ramp", "rows", "report"].map((id) => el(id).innerText),
      ]);
    if (now !== shown.at(-1)) shown.push(now);
    requestAnimationFrame(look);
  };
  addEventListener("DOMContentLoaded", () => requestAnimationFrame(look));
};
test("the box doesn't change when the app takes over from the page", async () => {
  // components/Box.astro and map/box.js each write it out: change one and this says so
  for (const path of ["/", "/nsw/greater-sydney/", "/nsw/marrickville/"]) {
    const p = await visit(path, {
      slow: { pattern: /\/data\/v3\/(plans|areas|counts)/, ms: 1000 },
      before: watchBox,
    });
    await drawn(p);
    await p.waitForFunction(() => engine.national);
    await sleep(2000);
    const all = (await p.evaluate(() => shown)).map((s) => JSON.parse(s));
    assert.ok(all.length, path);
    for (const now of all) assert.deepEqual(now, all[0], path);
  }
});

test("a link to something the page doesn't have starts blank, not with other figures", async () => {
  for (const [path, want] of [
    ["/nsw/marrickville/?only-status=fibre", /Has fibre\s+of/],
    ["/nsw/marrickville/?date=2024-06-01", /had or could order fibre/],
    ["/?at=-36.08,146.9,10", /in view/],
  ]) {
    const p = await visit(path, { before: watchBox });
    await p.waitForFunction(() => !document.documentElement.classList.contains("wait"));
    const seen = await until(
      async () => (await p.evaluate(() => shown)).map((s) => JSON.parse(s)[1]).filter(Boolean),
      (l) => l.length,
    );
    for (const [, lead] of seen) assert.match(lead, want, path);
  }
});

test("a link whose filter matches nothing shows the normal figures, not a blank box", async () => {
  for (const [path, want] of [
    ["/nsw/marrickville/?only-date=Sep+2020", /^Marrickville/],
    ["/nsw/marrickville/?only-street=No+Such+Street", /^Marrickville/],
    ["/nsw/marrickville/?only-status=", /^Marrickville/],
    ["/nsw/greater-sydney/?only-date=Sep+2020", /^Greater Sydney/],
    ["/?only-status=coming", /^Australia/],
  ]) {
    const p = await visit(path);
    await p.waitForFunction(() => !document.documentElement.classList.contains("wait"), { timeout: 8000 }); // it gives up waiting at 15 s
    assert.match(await text(p, "#name"), want, path);
    assert.match(await text(p, "#lead"), /^\d+% have or can order fibre$/, path);
  }
});

test("a tab tapped before the app is ready opens once it is", async () => {
  const p = await visit("/nsw/marrickville/", { slow: { pattern: /maplibre|\/data\/v3\//, ms: 1500 } });
  await tab(p, "Streets");
  await p.waitForSelector("#report .item");
  assert.equal(await text(p, "#tabs [aria-selected=true]"), "Streets");
});

test("clicking a suburb's shape opens it", async () => {
  const p = await visit("/");
  await drawn(p);
  await p.evaluate(() => engine.map.jumpTo({ center: [151.15, -33.9], zoom: 10.3 }));
  await sleep(1500);
  await p.mouse.click(800, 400);
  await name(p, / NSW \d{4}$/);
});

test("search: names, postcodes, spelling", async () => {
  const p = await visit("/");
  await p.waitForFunction(() => window.engine?.map);
  for (const [words, want] of [
    ["summer hill 2421", /^Summer Hill NSW 2421/],
    ["Summer Hill, 2130", /^Summer Hill NSW 2130/],
    ["mt druitt", /^Mount Druitt NSW/],
    ["saint kilda", /^St Kilda VIC/],
    ["o’connor act", /^O'Connor ACT/],
    ["marickville", /^Marrickville NSW/],
  ]) {
    await p.click("#q", { clickCount: 3 });
    await p.type("#q", words);
    await until(() => text(p, "#results [role=option]"), want);
    await p.keyboard.press("Escape");
  }
});

test("searching for Australia goes back to the whole country, and Back returns", async () => {
  const p = await visit("/nsw/marrickville/?only-status=coming");
  await until(() => text(p, "#lead"), /Fibre coming/);
  await p.click("#q");
  await p.type("#q", "australia");
  await until(() => text(p, "#results [role=option]"), /^Australia whole country/);
  await p.keyboard.press("Enter");
  await name(p, /^Australia$/);
  assert.match(await text(p, "#lead"), /^\d+% have or can order fibre$/);
  await until(() => new URL(p.url()).pathname + new URL(p.url()).search, /^\/$/);
  await p.goBack();
  await name(p, /^Marrickville NSW 2204$/);
});

test("a house number we don't have offers its street, if we have that", async () => {
  const p = await visit("/");
  await p.waitForFunction(() => window.engine?.map);
  const street = (address) =>
    p.evaluate(
      async (address) => (await engine.goTo({ address, suburb: "Tarneit", state: "VIC" })).street,
      address,
    );
  assert.equal(await street("999 Zambezi St, Tarneit, VIC"), "Zambezi Street");
  assert.ok(!(await street("999 Old Zambezi St, Tarneit, VIC")));
});

test("an address NBN can't look up offers the suburb that was typed", async () => {
  const p = await visit("/", {
    before: () => {
      const real = window.fetch;
      window.fetch = (u, o) =>
        /\/api\/address/.test(u) ? Promise.resolve(Response.json({}, { status: 503 })) : real(u, o);
    },
  });
  await p.waitForFunction(() => window.engine?.map);
  await p.type("#q", "8 march street richmond nsw 2753");
  await until(() => text(p, "#results"), /^Richmond NSW 2753 Address search isn't working/);
  await p.keyboard.press("Enter");
  await name(p, /^Richmond NSW 2753/);
});

test("a slow address doesn't pull you back from where you went next", async () => {
  const p = await visit("/", { slow: { pattern: /\/data\/v3\/b\//, ms: 3000 } });
  await p.waitForFunction(() => window.engine?.map);
  await p.evaluate(
    () =>
      void engine.goTo({
        address: "19 Arthur Street, Marrickville, NSW",
        suburb: "Marrickville",
        state: "NSW",
      }),
  );
  await sleep(900);
  await find(p, "newtown");
  await name(p, /^Newtown NSW/);
  await sleep(4500);
  assert.match(await text(p, "#name"), /^Newtown NSW/);
  assert.equal(await p.evaluate(() => engine.here()?.key), "NSW/newtown");
});

test("Back to a past date shows History, not old figures as today's", async () => {
  const p = await visit("/nsw/marrickville/?date=2023-09-15");
  await until(
    () => p.evaluate(() => document.querySelector("#tabs [aria-selected=true]")?.innerText.trim()),
    /History/,
  );
  await tab(p, "Overview");
  await sleep(500);
  assert.doesNotMatch(p.url(), /date=/);
  await p.goBack().catch(() => {});
  await sleep(1500);
  if (/date=/.test(p.url())) assert.equal(await text(p, "#tabs [aria-selected=true]"), "History");
});

test("a street that runs into the next suburb keeps its own suburb in the address", async () => {
  const p = await visit("/nsw/newtown/?only-street=King+Street");
  const full = await until(() => text(p, "#lead"), /addresses: King Street/);
  await sleep(1500);
  assert.equal(new URL(p.url()).pathname, "/nsw/newtown/");
  await p.reload();
  assert.equal(await until(() => text(p, "#lead"), /addresses: King Street/), full);
  await p.click("#unlight");
  await until(() => text(p, "#lead"), /^\d+% have or can order fibre$/);
  await sleep(700);
  assert.equal(new URL(p.url()).pathname, "/nsw/newtown/");
});

test("History says which date it's on, and doesn't pass its figures off as another date's", async () => {
  const p = await visit("/nsw/marrickville/?only-status=coming&date=2023-09-15");
  const cells = (label) =>
    p.evaluate((l) => {
      const row = [...document.querySelectorAll(".then tr")].find((r) => r.innerText.includes(l));
      return [...row.children].map((c) => c.innerText.trim());
    }, label);
  await name(p, /^Marrickville NSW, \d+ Sept? 2023$/);
  await until(() => text(p, "#lead"), /^[\d,]+ Fibre coming of [\d,]+ addresses today/);
  assert.match((await cells("Fibre coming"))[1], /^–/); // NBN didn't list these yet
  assert.match(await text(p, "#report"), /until November 2023/);
  await p.click("#unlight");
  // without a choice made by today's status, the headline is that date's, like the map and the table's first column
  const then = await until(() => text(p, "#lead"), /^\d+% had or could order fibre$/);
  assert.equal(then.split(" ")[0], (await cells("Has or can order"))[1]);
  await p.focus(".plot input");
  await p.keyboard.press("End");
  await name(p, /^Marrickville NSW 2204$/);
  assert.equal(await text(p, "#lead"), `${(await cells("Has or can order"))[2]} have or can order fibre`);
  const spoken = await p.$eval(".plot input", (x) => x.getAttribute("aria-valuetext"));
  assert.equal(spoken, `Today, ${(await cells("Full fibre"))[2]} on full fibre`);
});

test("the box keeps still while History's slider moves, even with a long name", async () => {
  const p = await visit("/nsw/macquarie-park/", { width: 360, height: 740 });
  await drawn(p);
  await tab(p, "History");
  await p.waitForSelector(".plot input");
  await sleep(600);
  const tops = await p.evaluate(async () => {
    const at = (q) => document.querySelector(q).getBoundingClientRect().top,
      seen = new Set();
    for (let d = 0; d < 1200; d += 25) {
      const range = document.querySelector(".plot input"); // it may have been drawn again
      range.value = d;
      range.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise(requestAnimationFrame);
      seen.add(Math.round(at(".plot input") - at("#name")));
    }
    return [...seen];
  });
  assert.equal(tops.length, 1, `the slider was at ${tops}`);
});

test("Back to a filtered suburb brings back the suburb and the filter, however slow", async () => {
  const p = await visit("/nsw/marrickville/", { slow: { pattern: /nothing/, ms: 0 } });
  await drawn(p);
  await sleep(500);
  await row(p, "Has fibre");
  await until(() => p.url(), /only-status=fibre/);
  await find(p, "bondi nsw");
  await name(p, /^Bondi NSW/);
  await p.reload();
  await name(p, /^Bondi NSW/);
  p.slow = { pattern: /\/data\/v3\/m\//, ms: 1500 };
  await p.evaluate(() => history.back());
  await name(p, /^Marrickville NSW/, 20000);
  await until(() => p.url(), /only-status=fibre/);
  await until(() => text(p, "#lead"), /Has fibre/);
});

test("leaving a filtered suburb doesn't take the filter out of its address", async () => {
  const p = await visit("/nsw/marrickville/?only-status=fibre", { slow: { pattern: /nothing/, ms: 0 } });
  await until(() => text(p, "#lead"), /Has fibre/);
  await p.evaluate(() => {
    window.saved = [];
    const replace = history.replaceState;
    history.replaceState = function (state, title, url) {
      saved.push(url);
      return replace.apply(this, arguments);
    };
  });
  p.slow = { pattern: /\/data\/v3\/m\//, ms: 1500 };
  await find(p, "broome wa");
  await sleep(300);
  await p.evaluate(() => engine.map.fire("moveend")); // the map can settle, and save its address, while the next suburb is loading
  await name(p, /^Broome WA/);
  await until(() => p.url(), /\/wa\/broome\/$/);
  const lost = (await p.evaluate(() => saved)).filter(
    (u) => /marrickville/.test(u) && !/only-status/.test(u),
  );
  assert.deepEqual(lost, []);
  await p.evaluate(() => history.back());
  await until(() => text(p, "#lead"), /Has fibre/);
});

test("a region's page doesn't pull the map back once it has been moved", async () => {
  const p = await visit("/nsw/sydney-inner-west/", { slow: { pattern: /areas\.\w+\.json/, ms: 4000 } });
  await p.waitForFunction(() => window.engine?.map?.loaded());
  await p.mouse.move(900, 400);
  await p.mouse.down();
  await p.mouse.move(600, 300, { steps: 8 });
  await p.mouse.up();
  await sleep(1200);
  const before = await p.evaluate(() => engine.map.getCenter().lng);
  await sleep(5000);
  assert.ok(Math.abs((await p.evaluate(() => engine.map.getCenter().lng)) - before) < 0.01);
});

test("a page that doesn't exist says so", async () => {
  const p = await visit("/nsw/nowhere-at-all/");
  await until(() => text(p, "#toast"), /doesn't exist/);
  await sleep(1500);
  assert.match(await text(p, "#toast"), /doesn't exist/);
});

test("What's new can be opened from About", async () => {
  const p = await visit("/");
  await p.waitForFunction(() => window.engine?.map);
  await p.click("#maker [data-open=about]");
  await p.waitForSelector("dialog[open] [data-open=news]");
  await p.evaluate(() => document.querySelector("dialog[open] [data-open=news]").click());
  await until(
    () => p.evaluate(() => [...document.querySelectorAll("dialog[open]")].at(-1)?.innerText || ""),
    /Search for your address/,
  );
  assert.deepEqual(p.errors, []);
});

test("closing a card goes back to what opened it", async () => {
  const p = await visit("/nsw/marrickville/");
  await drawn(p);
  await tab(p, "Streets");
  await p.waitForSelector("#report .item");
  await p.focus("#report .item");
  await p.keyboard.press("Enter");
  await until(() => p.evaluate(() => document.activeElement.innerText), /All streets/);
  await steady(p, "#report .cell");
  await p.focus("#report .cell");
  await p.keyboard.press("Enter");
  await p.waitForSelector("#pop:not([hidden]) h1");
  await sleep(800);
  await p.click("#pop [aria-label=Close]");
  await sleep(500);
  assert.match(await p.evaluate(() => document.activeElement.className), /cell/);
});

test("a data file without the suburb gives an error, not a frozen tab", async () => {
  const p = await visit("/", { slow: { pattern: /nothing/, ms: 0 } });
  await p.waitForFunction(
    () =>
      window.engine?.map &&
      performance.getEntriesByType("resource").some((r) => /index\.\w+\.bin/.test(r.name) && r.responseEnd),
  );
  const other = await p.evaluate(() =>
    fetch(performance.getEntriesByType("resource").find((r) => /index\.\w+\.bin/.test(r.name)).name).then(
      (r) => r.status,
    ),
  );
  assert.equal(other, 200);
  const wrong = await p.evaluate(async () => {
    const { list } = await (async () => ({ list: await engine.national() }))();
    const s = list.find((x) => x.key === "NSW/marrickville");
    return `/data/v3/m/${s.pack}.${s.version}.bin`;
  });
  const bytes = Buffer.from(await (await fetch(SITE + wrong)).arrayBuffer());
  p.removeAllListeners("request");
  p.on("request", (r) =>
    /\/m\/NSW\/ariah-park\.|\/m\/NSW\/[^/]*\.\w+\.bin/.test(r.url())
      ? r.respond({ status: 200, contentType: "application/octet-stream", body: bytes })
      : r.continue(),
  );
  await find(p, "ariah park");
  await until(() => text(p, "#toast"), /don't have that suburb|Couldn't|didn't/);
  assert.equal(await p.evaluate(() => 1 + 1), 2);
});

test("streets come back after the graphics are lost", async () => {
  const p = await visit("/nsw/marrickville/");
  await p.waitForFunction(() => window.engine?.map?.loaded());
  await sleep(1000);
  const streets = () =>
    p.evaluate(() => engine.map.queryRenderedFeatures().filter((f) => f.layer.id !== "areas").length);
  assert.ok((await streets()) > 50);
  await p.evaluate(async () => {
    const gl =
        document.querySelector("canvas").getContext("webgl2") ||
        document.querySelector("canvas").getContext("webgl"),
      x = gl.getExtension("WEBGL_lose_context");
    x.loseContext();
    await new Promise((r) => setTimeout(r, 500));
    x.restoreContext();
  });
  await until(streets, (n) => n > 50);
  await until(
    () => p.evaluate(() => engine.map.areTilesLoaded()),
    (x) => x,
  );
  await sleep(800);
  await p.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + "/restored.png" : undefined });
  assert.deepEqual(p.errors, []);
});

test("a suburb file that never arrives ends in a message with a way out", async () => {
  const p = await visit("/nsw/marrickville/", {
    slow: { pattern: /\/data\/v3\/m\/NSW\/marrickville/, ms: 60000 },
  });
  await until(
    () => p.evaluate(() => document.body.innerText),
    /Couldn't load|Check your connection|Try again/,
    28000,
  );
});

test("a link to a suburb without a page opens it, with no error on the way", async () => {
  for (const [link, want] of [
    ["/?suburb=yuna&state=WA", /^Yuna WA/],
    ["/?suburb=summer-hill-2421&state=nsw", /^Summer Hill NSW 2421/],
  ]) {
    const p = await visit(link);
    await p.evaluate(() => {
      window.said = [];
      new MutationObserver(() => window.said.push(document.querySelector("#toast").innerText)).observe(
        document.querySelector("#toast"),
        { childList: true, subtree: true, attributes: true },
      );
    });
    await name(p, want);
    await sleep(700);
    assert.deepEqual(await p.evaluate(() => window.said.filter(Boolean)), []);
  }
});

test("a region or Australia isn't taken over by what was still loading", async () => {
  const slow = { pattern: /\/data\/v3\/(b|m)\/NSW\/(marrickville|newtown)/, ms: 3000 };
  for (const start of [
    () => void engine.open("NSW/newtown"),
    () =>
      void engine.goTo({
        address: "19 Arthur Street, Marrickville, NSW",
        suburb: "Marrickville",
        state: "NSW",
      }),
  ]) {
    const p = await visit("/", { slow });
    await drawn(p);
    await p.evaluate(start);
    await sleep(500);
    await find(p, "greater sydney");
    await name(p, /^Greater Sydney/);
    await sleep(1000);
    const zoom = await p.evaluate(() => engine.map.getZoom());
    await sleep(3500);
    assert.ok(Math.abs((await p.evaluate(() => engine.map.getZoom())) - zoom) < 0.1);
    assert.match(await text(p, "#name"), /^Greater Sydney/);
  }
});

test("a link to a past date that was left behind doesn't change what's shown next", async () => {
  const p = await visit("/nsw/marrickville/?date=2023-09-15", {
    slow: { pattern: /\/data\/v3\/m\/NSW\/marrickville/, ms: 4000 },
  });
  await p.waitForFunction(() => window.engine?.map);
  await find(p, "newtown nsw");
  await name(p, /^Newtown NSW/);
  await sleep(5000);
  assert.equal(await p.evaluate(() => engine.date ?? null), null);
  assert.match(await text(p, "#name"), /^Newtown NSW/);
});

test("on a phone, choosing a street shows all of it above the panel", async () => {
  for (const [width, height] of [
    [390, 844],
    [320, 568],
  ]) {
    const p = await visit("/nsw/marrickville/", { width, height });
    await drawn(p);
    await tab(p, "Streets");
    await p.waitForSelector("#report .item");
    const zoom = () => p.evaluate(() => (engine.map.isMoving() ? null : engine.map.getZoom())),
      before = await until(zoom, (z) => z);
    await p.click("#report .item");
    await until(zoom, (z) => z && Math.abs(z - before) > 0.1); // the map has gone there and stopped
    const [seen, all] = await p.evaluate(async () => {
      const top = document.querySelector("#panel").getBoundingClientRect().top,
        l = (await engine.details("NSW/marrickville")).addresses.filter((a) => a.street === "Illawarra Road"),
        shown = l.filter((a) => {
          const q = engine.map.project([a.lon, a.lat]);
          return q.y > 60 && q.y < top && q.x > 0 && q.x < innerWidth;
        });
      return [shown.length, l.length];
    });
    assert.ok(all > 100 && seen > 0.95 * all, `${seen} of ${all} at ${width}`);
  }
});

test("opening a home closes its hover label, until the next hover", async () => {
  const p = await visit("/nsw/marrickville/?at=-33.9105,151.1575,17");
  await p.waitForFunction(() => window.engine?.map?.loaded());
  const [x, y] = await p.evaluate(async () => {
      const { addresses } = await engine.details("NSW/marrickville"),
        q = addresses.map((a) => engine.map.project([a.lon, a.lat]));
      return q.filter((s) => s.x > 600 && s.x < 800 && s.y > 300 && s.y < 500).map((s) => [s.x, s.y])[0];
    }),
    label = () => p.evaluate(() => !document.querySelector("#tip").hidden);
  await until(
    async () => {
      await p.mouse.move(x, y, { steps: 3 }); // again if the dots weren't ready
      return label();
    },
    (on) => on,
  );
  await p.mouse.click(x, y);
  await p.waitForSelector("#pop:not([hidden]) .status");
  assert.equal(await label(), false);
  await p.keyboard.press("Escape");
  await p.mouse.move(x + 1, y);
  await until(label, (on) => on);
});

test("Escape goes back to what opened the card", async () => {
  const p = await visit("/nsw/marrickville/");
  await drawn(p);
  await tab(p, "Streets");
  await p.waitForSelector("#report .item");
  await p.click("#report .item");
  await steady(p, "#report .cell");
  await p.focus("#report .cell");
  await p.keyboard.press("Enter");
  await p.waitForSelector("#pop:not([hidden]) h1");
  await sleep(700);
  await p.keyboard.press("Escape");
  await sleep(500);
  assert.match(await p.evaluate(() => document.activeElement.className), /cell/);
});

test("Show the whole street leaves out nothing, whatever was filtered", async () => {
  const p = await visit("/nsw/newtown/?only-status=coming");
  await until(() => text(p, "#lead"), /Fibre coming/);
  await p.evaluate(async () => {
    const { addresses } = await engine.details("NSW/newtown"),
      a = addresses.find((x) => x.street === "King Street" && x.kind === 3);
    engine.select({ key: a.key, point: a.point, unit: a.i });
  });
  const street = await until(() => text(p, "#pop"), /On King Street [\d,]+ of [\d,]+/),
    all = /On King Street [\d,]+ of ([\d,]+)/.exec(street)[1];
  await p.evaluate(() =>
    [...document.querySelectorAll("#pop button")].find((b) => /whole street/.test(b.innerText)).click(),
  );
  await until(
    () => text(p, "#lead"),
    (t) => t.includes(`${all} addresses: King Street`),
  );
});

test("the keyboard's place isn't lost when what it was on goes away", async () => {
  const p = await visit("/nsw/marrickville/"),
    on = () => p.evaluate(() => document.activeElement.innerText.trim());
  await drawn(p);
  await tab(p, "Streets");
  await p.waitForSelector("#report .item");
  await p.focus("#report .item");
  await p.keyboard.press("Enter");
  await until(on, /All streets/);
  await p.keyboard.press("Escape");
  await until(on, /^Streets$/);
  await tab(p, "Overview");
  await p.waitForSelector("#report .checked button");
  await p.focus("#report .checked button");
  await p.keyboard.press("Enter");
  await until(on, /^Sydney, /);
  await p.evaluate(() => {
    const address = "9999 Illawarra Road, Marrickville, NSW";
    window.fetch = ((real) => (u, o) =>
      /\/api\/address/.test(u)
        ? Promise.resolve(Response.json({ suggestions: [{ address, suburb: "Marrickville", state: "NSW" }] }))
        : real(u, o))(window.fetch);
  });
  await find(p, "9999 illawarra road marrickville");
  await until(on, /^We don't have that address$/);
});

test("the streets still come if CARTO refuses our key", async () => {
  const p = await visit("/about/", { slow: { pattern: /nothing/, ms: 0 } });
  let refused = 0;
  p.removeAllListeners("request");
  p.on("request", (r) =>
    /cartocdn.*[?&]key=/.test(r.url())
      ? (refused++, r.respond({ status: 403, headers: { "access-control-allow-origin": "*" } }))
      : r.continue(),
  );
  await p.goto(SITE + "/nsw/marrickville/", { waitUntil: "domcontentloaded" });
  await until(
    () => p.evaluate(() => engine.map.queryRenderedFeatures().filter((f) => f.layer.id !== "areas").length),
    (n) => n > 50,
    20000,
  );
  assert.ok(refused > 0, "the key is sent");
  assert.deepEqual(p.errors, []);
});

test("a browser that can't draw the map still shows the figures", async () => {
  const p = await visit("/nsw/marrickville/", { nogl: true, width: 390, height: 844 });
  await until(() => text(p, "#veil"), /can't draw the map/);
  assert.match(await text(p, "#lead"), /have or can order fibre/);
  assert.match(await text(p, "#words"), /Biggest streets/);
  const [wide, tall] = await p.evaluate(() => {
    scrollTo(0, 1e6);
    return [document.documentElement.scrollWidth - innerWidth, scrollY];
  });
  assert.ok(wide <= 0 && tall > 0, "the page scrolls down, not sideways");
});

test("a map that didn't download says so and offers another try, with the figures", async () => {
  const p = await visit("/nsw/marrickville/?only-status=coming", {
    before: () => Object.defineProperty(window, "maplibregl", { get() {}, set() {} }),
  });
  await until(() => text(p, "#veil"), /map didn't load.*Try again$/);
  assert.match(await p.$eval("#lead", (l) => getComputedStyle(l).visibility + l.innerText), /^visible\d+%/);
});
