// Old links, the address lookup and data files, without a browser:  node --test tests/worker.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { onRequestGet, normaliseQuery, parseSuggestion, visitorOf } from "../worker/address.mjs";
import { titleCase } from "../src/core.js";
import worker from "../worker/index.mjs";
import { redirect } from "../worker/links.mjs";

const pages = new Set(["/nsw/marrickville/", "/nsw/", "/act/o'connor/", "/nsw/summer-hill/"]);
const small = new Set(["WA/yuna", "NSW/summer-hill-2421", "QLD/o'briens-hill"]);
const go = (path) =>
  redirect(
    new URL("https://nbn.lukeprior.com" + path),
    async (p) => pages.has(p),
    async (k) => small.has(k),
  );

test("old links reach the right page", async () => {
  const sha = "a".repeat(40);
  for (const [from, to] of [
    ["/?suburb=marrickville&state=nsw", "/nsw/marrickville/"],
    ["/?suburb=Marrickville&state=NSW&commit=latest", "/nsw/marrickville/"],
    [`/?suburb=marrickville&state=nsw&commit=${sha}`, `/nsw/marrickville/?commit=${sha}`],
    ["/?suburb=o%27connor&state=act", "/act/o'connor/"],
    ["/?suburb=yuna&state=wa", null],
    ["/stats", "/?region=australia"],
    ["/stats.html?region=NSW", "/nsw/"],
    ["/NSW/Marrickville", "/nsw/marrickville/"],
    ["/wa/yuna/", "/?suburb=yuna&state=WA"],
    ["/qld/o'briens-hill/", "/?suburb=o'briens-hill&state=QLD"],
    ["/nsw/nowhere-at-all/", null],
    ["/nsw/marrickville/", null],
    ["/", null],
    ["/%E0%A4%A/", null],
  ])
    assert.equal((await go(from))?.replace("%27", "'") ?? null, to, from);
});

test("no redirect leads to another one", async () => {
  for (const from of ["/wa/yuna/", "/?suburb=marrickville&state=nsw", "/stats", "/NSW/Marrickville"])
    assert.equal(await go(await go(from)), null, from);
});

test("a permanent redirect isn't kept by browsers, or going back wouldn't work", async () => {
  const fetch = async ({ url }) => {
    const { pathname } = new URL(url);
    if (pathname === "/small.json") return Response.json([...small]);
    return new Response("", { status: pages.has(pathname) ? 200 : 404 });
  };
  for (const [from, status] of [
    ["/?suburb=marrickville&state=nsw", 301],
    ["/stats", 301],
    ["/wa/yuna/", 302],
  ]) {
    const reply = await worker.fetch(new Request("https://x.test" + from), { ASSETS: { fetch } });
    assert.deepEqual([reply.status, reply.headers.get("cache-control")], [status, "no-store"], from);
  }
});

const ask = async (q, { answer, status = 200, ip = "1.2.3.4", site, env = {} } = {}) => {
  const saved = [];
  globalThis.caches = {
    default: { match: async () => undefined, put: async (k, v) => saved.push([k.url, v.status]) },
  };
  let asked = 0;
  globalThis.fetch = async () => (
    asked++,
    new Response(JSON.stringify(answer ?? { suggestions: [] }), { status })
  );
  const headers = { "cf-connecting-ip": ip, ...(site && { "sec-fetch-site": site }) };
  const request = new Request("https://x.test/api/address?q=" + encodeURIComponent(q), { headers });
  const reply = await onRequestGet({ request, env, waitUntil: () => {} });
  return { status: reply.status, body: await reply.json(), saved, asked };
};

test("address lookup", async () => {
  const answer = {
    suggestions: [{ id: "LOC000012345678", formattedAddress: "12 Smith St, Marrickville, NSW" }],
  };
  const good = await ask("12 smith st", { answer });
  assert.equal(good.body.suggestions[0].suburb, "Marrickville");
  assert.equal(good.saved.length, 1);
  assert.equal((await ask("12")).status, 400);
  assert.equal((await ask("x".repeat(101))).status, 400);
  assert.equal((await ask("12 smith st", { site: "cross-site" })).status, 403);
  const odd = await ask("13 smith st", { answer: { message: "maintenance" } });
  assert.deepEqual([odd.status, odd.saved.length], [502, 0], "an odd reply isn't remembered as no results");
  const busy = await ask("14 smith st", { env: { SEARCHES: { limit: async () => ({ success: false }) } } });
  assert.deepEqual([busy.status, busy.asked], [429, 0]);
});

test("what people type never reaches the logs", async (t) => {
  const log = t.mock.method(console, "warn", () => {});
  t.mock.method(AbortSignal, "timeout", () => {
    throw new Error("12 smith st"); // stands in for an error that quotes the request
  });
  assert.equal((await ask("12 smith st")).status, 502);
  assert.equal(log.mock.callCount(), 1);
  assert.doesNotMatch(log.mock.calls[0].arguments.join(" "), /smith/);
});

test("one IPv6 connection counts as one visitor", async () => {
  assert.equal(visitorOf("2001:db8:1:2:3:4:5:6"), visitorOf("2001:db8:1:2::9"));
  assert.notEqual(visitorOf("2001:db8:1:2::1"), visitorOf("2001:db8:1:3::1"));
  assert.equal(visitorOf("1.2.3.4"), "1.2.3.4");
  let last;
  for (let i = 0; i < 70; i++)
    last = await ask(`${i} long street`, { ip: `2001:db8:9:9::${i.toString(16)}` });
  assert.equal(last.status, 429);
});

test("address text is cleaned", () => {
  assert.equal(normaliseQuery("  12/5 O'Brien <b>St</b>,, "), "12/5 o'brien b st /b");
  assert.equal(parseSuggestion({ formattedAddress: "somewhere" }), null);
});

test("data files", async () => {
  const bytes = new Uint8Array([...Array(100).keys()]);
  const env = {
    HIDE: "yes",
    ASSETS: {
      fetch: async (r) =>
        new Response(r.url.endsWith("og.png") ? "general" : "no", {
          status: r.url.endsWith("og.png") ? 200 : 404,
        }),
    },
    DATA: {
      get: async (name, { range } = {}) =>
        name === "v3/b/NSW/x.1234abcd.bin"
          ? {
              httpEtag: '"e"',
              size: 100,
              range: range && { length: Math.min(range.length, 100 - range.offset) },
              body: range ? bytes.slice(range.offset, range.offset + range.length) : bytes,
            }
          : null,
    },
  };
  const get = (path, headers = {}) =>
    worker.fetch(new Request("https://x.test/data/v3/" + path, { headers }), env, { waitUntil() {} });
  const part = await get("b/NSW/x.1234abcd.bin", { range: "bytes=10-19" });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), "bytes 10-19/100");
  assert.equal((await part.arrayBuffer()).byteLength, 10);
  assert.match(part.headers.get("cache-control"), /immutable/);
  assert.equal(part.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal((await get("b/NSW/x.1234abcd.bin", { range: "bytes=20-10" })).status, 416);
  assert.equal((await get("m/NSW/gone.00000000.bin")).status, 404);
  assert.equal(await (await get("share/nsw/new.jpg")).text(), "general");
});

test("street names get their capitals right", () => {
  for (const name of [
    "McGuiness Place",
    "Bells Line of Road",
    "Avenue of the Allies",
    "Burke and Wills Drive",
    "Queen Elizabeth II Avenue",
    "L'Estrange Street",
    "The Esplanade",
    "Hip On Street",
    "Mackay Street",
  ])
    assert.equal(titleCase(name.toUpperCase()), name);
});
