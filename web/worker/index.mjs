// The site's server side: old links, address search and the map data. Every page and script is a plain file and doesn't come through here.
import { onRequestGet } from "./address.mjs";
import { redirect } from "./links.mjs";

const YEAR = 365 * 86400,
  HOUR = 3600;
const TYPES = { bin: "application/octet-stream", json: "application/json", jpg: "image/jpeg" };

/** A data file from R2, or the part of one that a tap asks for. Most data files are plain files that never get here: this is for
 *  parts of b/ and l/, for share pictures, and for older versions that a page left open still asks for. */
async function dataFile(request, env, name) {
  const range = /^bytes=(\d{1,10})-(\d{1,10})$/.exec(request.headers.get("range") || "");
  if (range && +range[2] < +range[1]) return new Response("Bad range", { status: 416 });
  const picture = name.startsWith("v3/share/");
  const object = await env.DATA.get(name, {
    ...(range && { range: { offset: +range[1], length: +range[2] - +range[1] + 1 } }),
    ...(!range && { onlyIf: request.headers }),
  });
  if (!object) {
    // A page whose picture hasn't been made yet shares the general one
    if (picture) return env.ASSETS.fetch(new Request(new URL("/og.png", request.url)));
    return new Response("Not found", { status: 404 });
  }
  const headers = new Headers({
    "content-type": TYPES[name.split(".").pop()] || TYPES.bin,
    etag: object.httpEtag,
    // names carry the version of what's inside, so a data file never changes; a picture does
    "cache-control": picture ? `public, max-age=${HOUR}` : `public, max-age=${YEAR}, immutable`,
  });
  if (!object.body) return new Response(null, { status: 304, headers });
  if (!range) return new Response(object.body, { headers });
  headers.set("content-range", `bytes ${range[1]}-${+range[1] + object.range.length - 1}/${object.size}`);
  return new Response(object.body, { status: 206, headers });
}

// Suburbs without a page of their own, from src/pages/small.json.ts
let places = null;
async function small(env, url, key) {
  places ??= env.ASSETS.fetch(new Request(url.origin + "/small.json"))
    .then((r) => r.json())
    .then((l) => new Set(l));
  return places.then(
    (l) => l.has(key),
    () => ((places = null), true),
  );
}

/** Once a day: delete the data files that the last update listed as unused for a month (data/publish.mjs). */
async function tidy(env) {
  const list = await env.DATA.get("state/remove.json");
  const names = list
    ? (await list.json()).filter((n) => /^v3\/(m|b|l|past|a)\/|^v3\/\w+\.\w{8}\./.test(n))
    : [];
  for (let i = 0; i < names.length && i < 30000; i += 1000) await env.DATA.delete(names.slice(i, i + 1000));
  if (names.length) await env.DATA.delete("state/remove.json");
}

/** The map library, already compressed as tightly as it goes (scripts/build.mjs). Cloudflare unpacks it for a browser that can't. */
async function library(env, url) {
  const packed = await env.ASSETS.fetch(new Request(`${url.origin}${url.pathname}.br`));
  if (packed.status !== 200) return null;
  return new Response(packed.body, {
    encodeBody: "manual",
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "content-encoding": "br",
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}

export default {
  scheduled: (event, env, ctx) => ctx.waitUntil(tidy(env)),
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const hidden = env.HIDE === "yes" || /^beta\.|\.workers\.dev$/.test(url.hostname); // test copies stay out of search engines
    const done = (r) => {
      if (!hidden) return r;
      const out = new Response(r.body, r);
      out.headers.set("x-robots-tag", "noindex, nofollow");
      return out;
    };
    if (request.method !== "GET" && request.method !== "HEAD")
      return new Response("Not allowed", { status: 405 });
    if (url.pathname === "/robots.txt")
      return new Response(
        hidden
          ? "User-agent: *\nAllow: /\n" // the noindex header keeps it out of search; blocking it here would also block link previews
          : `User-agent: *\nAllow: /\nSitemap: https://nbn.lukeprior.com/sitemap.xml\n`,
      );
    if (url.pathname === "/api/address")
      return done(await onRequestGet({ request, env, waitUntil: (p) => ctx.waitUntil(p) }));
    if (/^\/_astro\/maplibre-gl\.[^/]+\.js$/.test(url.pathname)) {
      const packed = await library(env, url);
      if (packed) return packed;
    }
    if (url.pathname.startsWith("/data/v3/"))
      return done(await dataFile(request, env, url.pathname.slice(6)));

    const exists = async (path) =>
      (await env.ASSETS.fetch(new Request(url.origin + path, { method: "HEAD" }))).status === 200;
    const to = await redirect(url, exists, (key) => small(env, url, key));
    // 301 tells search engines the page has moved for good. Browsers would keep that too, and be stuck if a suburb loses its page or the
    // old site has to come back, so no-store. A suburb without a page may get one later: 302.
    if (to)
      return done(
        new Response(null, {
          status: to.startsWith("/?suburb=") ? 302 : 301,
          headers: { location: to, "cache-control": "no-store" },
        }),
      );
    const page = await env.ASSETS.fetch(request);
    if (page.status !== 404) return done(page);
    const missing = await env.ASSETS.fetch(new Request(url.origin + "/404/"));
    return done(new Response(missing.body, { status: 404, headers: missing.headers }));
  },
};
