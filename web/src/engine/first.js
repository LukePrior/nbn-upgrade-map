/* Asks for the suburb, its street tiles and the font before MapLibre has arrived. In the page's <head>:
     <link rel="preconnect" href="https://tiles.basemaps.cartocdn.com" crossorigin>
     <link rel="modulepreload" href="/engine/first.js"> and the same for view.js, format.js and streets.js
     <script>import("/engine/first.js").then((m) => m.start());</script>
     <script defer src="/vendor/maplibre-gl.js"></script>          (defer, so the page isn't held up)
   Keep the import() line a plain script: Safari runs <script type="module" async> only after MapLibre has loaded, which made it 1.7 s slower.
   It reads the page address, as the engine does. m.start({ open: "NSW/marrickville" }) is for a page with its own suburb. Pass the same `padding` (and `width` and `height`, if the map doesn't fill
   the window) as the engine will use, or the wrong tiles are fetched.
   It returns a promise of {key, name, state, date, total, counts (KINDS order)}, or null: the suburb's name and numbers to show while the map loads, about 2 seconds before it on a slow phone.
   Suburbs under 1,000 addresses share a file named after a neighbour. A page made for one should say which, start({ open: "NSW/argenton", pack: "NSW/booragul" }) (`pack` in readIndex), or it waits for the whole suburb list.
   Leaving all of this out is safe: the engine then asks for everything itself, later. */
import { readMap, mercX, mercY } from "./format.js";
import { cameraFor, tilesIn } from "./view.js";
import { STREETS } from "./streets.js";
// Where the map data lives. PUBLIC_DATA is set when the site is built (a full address, or a path on the same site).
export const DATA = new URL(
  import.meta.env?.PUBLIC_DATA || "/data/v3/",
  globalThis.location?.href || "http://localhost",
).href;
// Data files are named after what's in them (scripts/version.mjs): index.bin is index.<v>.bin and m/NSW/marrickville.bin is m/NSW/marrickville.<v>.bin.
// The page knows the version of the first kind and of its own suburb; the index knows the rest. A page without versions uses the plain names.
export const packVersions = new Map();
const page = globalThis.nbnPage || {};
if (page.pv) packVersions.set(page.pack || page.key, page.pv);
/** The name `file` has on the server, or null while only the index could say. */
export function named(file) {
  if (!page.v) return file;
  const [, name, end] = /^(.*)(\.\w+)$/.exec(file),
    group = /^(?:m|b|l|past)\/(.*)$/.exec(name),
    v = group ? packVersions.get(group[1]) : page.v;
  return v ? `${name}.${v}${end}` : null;
}
/** fetch, but it gives up if nothing has come back after 12 seconds. A slow download that has started is left alone. */
export const patiently = (url, { signal, ...options } = {}) => {
  const stop = new AbortController(),
    timer = setTimeout(() => stop.abort(new Error("No reply from " + url)), 12000),
    pass = () => stop.abort(signal.reason);
  if (signal?.aborted) pass();
  signal?.addEventListener("abort", pass, { once: true });
  return fetch(url, { ...options, signal: stop.signal }).finally(() => clearTimeout(timer));
};
const asked = new Map(),
  ask = (url, read = (b) => b) => {
    if (asked.has(url)) return asked.get(url);
    const p = patiently(url).then(async (r) => {
      if (!r.ok) throw Object.assign(new Error("Couldn't load " + url), { status: r.status });
      return read(await r.arrayBuffer());
    });
    p.catch(() => {});
    asked.set(url, p);
    return p;
  };
export const waiting = (url) => asked.has(url),
  take = (url) => {
    const p = asked.get(url);
    asked.delete(url);
    return p;
  }; // the engine collects each one once
let late = false;
export const engineStarted = () => (late = true); // from here on the engine asks for things itself
export function readLink(l) {
  const q = new URLSearchParams(l.search),
    at = q.get("at")?.split(",").map(Number);
  return {
    suburb:
      q.get("suburb") && q.get("state")
        ? q.get("state").toUpperCase() + "/" + q.get("suburb").toLowerCase()
        : null,
    at: at?.length === 3 && at.every(Number.isFinite) ? at : null,
  };
}
export const packs = new Map(); // suburb -> the file it shares, when the page says so
export function start({
  open = null,
  pack = null,
  padding = 40,
  width = innerWidth,
  height = innerHeight,
  link = readLink(location),
  data = DATA,
} = {}) {
  if (late) return Promise.resolve(null);
  const tiles = (v) => {
      for (const t of v ? tilesIn(v, width, height, STREETS.maxzoom) : [])
        ask(STREETS.tiles.replace("{z}/{x}/{y}", t));
    },
    { at } = link,
    key = link.suburb || (at ? null : open);
  if (at) tiles({ x: mercX(at[1]), y: mercY(at[0]), zoom: clampZoom(at[2]) });
  else if (!key) tiles({ x: mercX(134), y: mercY(-28), zoom: 3.4 });
  ask(STREETS.font);
  if (key && pack && (!open || open === key)) packs.set(key, pack);
  const file = key && named(`m/${packs.get(key) || key}.bin`);
  if (file)
    return ask(data + file, readMap)
      .then((l) => {
        const s = l.find((s) => s.key === key);
        if (!at) tiles(cameraFor(s, width, height, padding));
        const counts = new Array(11).fill(0);
        s.codes.forEach((c, i) => (counts[s.table[c][0]] += s.counts[i]));
        return { key, name: s.name, state: key.split("/")[0], date: s.date, total: s.units, counts };
      })
      .catch(() => null);
  return Promise.resolve(null);
}
const clampZoom = (z) => Math.min(20, Math.max(2.5, z));
