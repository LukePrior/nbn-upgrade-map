/* NBN map engine. One MapLibre map that shows every Australian suburb's addresses as dots, loads what's in view and drops it again as you pan.
   Needs /vendor/maplibre-gl.js (a normal script) on the page first. No other libraries.

   import { createEngine, KINDS, answer } from "/engine/engine.js";
   const e = createEngine(document.querySelector("#map"), { open: "NSW/marrickville" });   // or leave `open` out: the page address decides
   e.on("change", () => showCounts(e.viewCounts()));                       // files arrived, the map moved, or the filter or date changed
   e.on("select", async (s) => s && showUnits(await s.units));             // someone tapped a dot
   button.onclick = () => e.play();                                        // time playback from June 2023

   Fastest start: see first.js. Three lines in <head> ask for the suburb, its street tiles and the font before MapLibre arrives, and hand back the suburb's name and numbers to show meanwhile.
   Add <link rel="modulepreload"> for engine.js, modes.js, dots.js, changes.js and shared/core.js as well (test.html does all of it).

   STREETS     Dots never show without streets. The map stays invisible until both can appear in the same frame, so put the suburb's name and numbers there until then. After a jump the dots
               wait for the streets under them. If some tiles are still missing after `patience` (5 s), the rest are shown.
               event reveal {streets, dots, ms}   the map has just appeared, once     revealed   the same as a promise
               event basemap {ok}        true: streets are on screen. false: none could be loaded (or nothing has come after 15 s): say so and offer showBasemap(), "Try again". Search, counts
                                         and details keep working. If the streets turn up later anyway, basemap {ok: true} follows.
               firstDots waits for the reveal, so don't hold text back for it. basemap: false leaves out the street map and all of this waiting.
   OPENING     open(key, {fit, push})    show a suburb, e.g. "VIC/werribee" -> its summary. Neighbours load by themselves once zoomed in.
               middle(), setPadding(p)   the middle of the part that can be seen, when `padding` {top, bottom, left, right} says a card covers some of the map. homeLabels: false leaves out the "181 homes" labels
               here()                    the suburb under that middle (null when zoomed out)     loaded()  keys on the map now
               goTo(suggestion)          open an address search result -> {suburb, address, nearby, street} (address is null if we don't have it; nearby then lists
                                         addresses at the same street number, which may be the same building: say so, don't present one as the answer; street is its street, if we have that)
   COLOURS     setMode("fibre" | "classic", {remember})   mode     what the dots mean. Remembered for next time unless remember is false, and kept in the address bar.
               MODES                     each mode's name and rows: {id, label, colour, outline (or null), help}. Draw your own swatches from these.
               legend()                  {mode, name, rows: [{id, label, colour, outline, help, count (addresses in view, at the date shown), on (false = filtered out)}],
                                         cue (a line explaining the blue centre, or null), noHistory (suburbs in view greyed out for lack of history),
                                         areas (null, or {label, steps: [{label, colour}], noData} when suburbs are shown as shaded areas)}. Call it on "change". rows is empty when no dots show.
                                         rows and areas can both be there: a big suburb opens before its neighbours' dots load.
               rowOf(address)            the row an address from unitsAt() belongs to, at the date shown (null = not in NBN's data yet)
               A building is one dot in the colour most of its homes have. In Fibre, a small blue centre means some can order fibre but most can't.
               Classic is the live site's own rules and colours, with plain names, FTTB split from FTTN and satellite from fixed wireless. Dot size means number of addresses in both modes. On a past date it applies today's rules to that day's data, so "Upgrade Soon" is what was
               due within three months then. The site's own rules may have been different at the time. Suburbs without address history turn grey in every mode.
               Zoomed out, every mode shows the same thing: how much of each suburb has fibre or can order it, today or on the date shown.
   COUNTS      suburb(key)               {key, name, state, date, counts (KINDS order), total, points, history, rows (counts in the order of the mode's rows)} for a loaded suburb, at the date shown
               viewCounts()              {counts, rows, total, points, suburbs, waiting (files still loading), failed (files that will be tried again), noHistory: [keys]} for what's on screen (only when dots are showing)
               national()                Promise: every suburb with exact counts and data date, for comparing
               details(key)              Promise: {addresses: [...], streets: [{name, total, counts}]} for a suburb report
   ADDRESSES   select({key, point, unit}, {push, zoom})   unit is optional; select(null) clears        selected    the current one, or null
                                         {key, suburb, point, unit, lon, lat, total, counts and rows (at the date shown), label, units: Promise}
               unitsAt(key, point)       Promise (1 to 2 kB, fetched as soon as a finger or mouse rests on a dot; rejects with {updated: true} if the data has just changed: ask again): every address at a dot, each usable with core.js answer(). answer() is about today; in time mode, where there is
                                         address history, each unit also has kindThen, techThen and classicThen: the same on the date shown (null = not in NBN's data yet)
                                         Units also carry NBN's own values: status ("Build Finalised"), programme, upgrade ("FTTP_NA"), each null if not given
               spot(key, point)          at once, nothing to download: {total, lon, lat, rows (with counts, biggest first)} for a dot, e.g. for a hover label
               hit({x, y}, tolerance)    dots near a screen position, nearest first
               locationId(address)       Promise: NBN's own ID (a separate request of a few bytes)
   FILTER      setFilter(["ready", "coming"] or null)     show only these rows of the current mode (in Fibre, KINDS ids such as "planned" work too). Buildings count only
                                         the homes that match. Changing mode clears it.      filter    the current ids, or null
   SEARCH      searchSuburbs(text)       Promise, instant after the 220 kB index      searchAddresses(text, signal)   Promise, asks NBN through /api/address
   TIME        setDate("2024-05-01" or null for now), play({from, to, every: 28, ms: 500}), pause(), date, playing, dates (one every 4 weeks)
               Dates outside the data move to the nearest end; setDate throws if it isn't a date.
               timeline(address)         Promise: USE THIS for "what changed here". Newest first: [{date, after, first, lines: ["Fibre connected, replacing ..."], changes}], every change of
                                         connection, status and target date in plain words; the last entry (first: true) is our oldest record. null when we have no address history there.
               history(address)          Promise: [{date, kind, from, target}] changes for one address, or null when we have a single check
               series(key, units)        Promise: [{date, counts (KINDS order), techs (TECHS order), missing}] at every check of the suburb, for all of it or for the addresses whose numbers (`i` from details() or
                                         unitsAt()) you give, e.g. one street. missing = not in NBN's data yet. null if `units` is given and we have a single check. suburbHistory(key) and totals(key) are the same thing without `units`
               kindsThen(key)            Promise: status (KINDS index) of every address of a loaded suburb on the date shown, by `i`; -1 = not in the data yet; null when we have none
               setOnly(key, units)       on past dates, draw and count only these addresses of a suburb; null for all of it. Today isn't affected
               Before 20 Nov 2023 NBN's data had no build status, so "Building can apply" and "being built" can't appear earlier (DETAIL_FROM).
               Suburbs without address history turn grey in time mode.
   GONE        Low-data mode. lowData is always false and setLowData() does nothing, so older pages don't break.
   EVENTS      change, loading {busy}, select, hover, filter, mode {mode}, time {date, playing}, here {key}, basemap {ok}, error {message, retry (a function, only when trying again could help)}     on(name, fn) -> function that stops listening
   ADDRESS BAR ?suburb=marrickville&state=NSW&address=5-12-smith-street&date=2024-05-01&mode=classic&show=fttn&at=-33.91,151.15,15   (old links keep working; mode is left out for Fibre)
               Opening and selecting add a Back step; panning, filtering, colours and time replace the current one. Going Back keeps the colours in use. Pass url: false to turn this off, or toURL/fromURL to change it. */
import { TECHS, answer, titleCase } from "../core.js";
import { SHARE_COLOURS, SHARE_STEPS } from "../lib/box.js";
import { unsure } from "../lib/facts.js";
import { MODES, KINDS, GROWTH, combine, radiusOf, outlineOf, growthOf } from "./modes.js";
import { mercX, mercY, lonOf, latOf, toDate, toDay, rawNumber, idAt, NOT_RECORDED } from "./format.js";
import * as format from "./format.js";
import { timeline as readable } from "./changes.js";
import { dateIndex, eachChange, eachRow, rowOf as pastRow, series as pastSeries, story } from "./past.js";
import { dotsLayer, bubblesLayer, rgb } from "./dots.js";
import { STREETS } from "./streets.js";
import { clamp, cameraFor, dotsZoomFor, tilesIn } from "./view.js";
import {
  DATA,
  named,
  packVersions,
  readLink,
  take,
  waiting,
  engineStarted,
  packs as knownPacks,
  patiently,
} from "./first.js";
export { KINDS, TECHS, MODES, answer };
export const DETAIL_FROM = "2023-11-20",
  FIRST_DATE = "2023-06-05";
const K = KINDS.length,
  FIELDS = [0, 11, 19],
  WIDTH = 31,
  LABEL_ZOOM = 16.4,
  smooth = (a, b, v) => {
    v = clamp((v - a) / (b - a), 0, 1);
    return v * v * (3 - 2 * v);
  };
const ABBREVIATIONS = {
  st: "street",
  rd: "road",
  av: "avenue",
  ave: "avenue",
  ct: "court",
  dr: "drive",
  pl: "place",
  cr: "crescent",
  cres: "crescent",
  la: "lane",
  ln: "lane",
  hwy: "highway",
  pde: "parade",
  tce: "terrace",
  cl: "close",
  cct: "circuit",
  bvd: "boulevard",
  gr: "grove",
  wy: "way",
  sq: "square",
  se: "suite",
  u: "unit",
  apt: "unit",
  flat: "unit",
};
const plain = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9/ -]/g, " ")
    .replace(/\//g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => ABBREVIATIONS[w] || w)
    .filter((w) => w !== "unit")
    .join(" ");
const slug = (label) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const streetNames = (d) => (d.names ??= d.streets.map(titleCase));
// The words are put together when they're asked for: a big suburb has 79,000 addresses, and a list shows a few of them
class Address {
  constructor(s, d, i, point) {
    const j = i - d.from,
      raw = d.raws[d.raw[j]];
    this.key = s.key;
    this.i = i;
    this.point = point;
    this.street = streetNames(d)[d.street[j]];
    this.postcode = d.postcodes[d.postcode[j]];
    this.lon = lonOf(s.mx + s.x[point]);
    this.lat = latOf(s.my + s.y[point]);
    this.kind = d.kind[j];
    this.tech = TECHS[d.tech[j]];
    this.quarter = d.quarters[d.quarter[j]] || null;
    this.status = raw[0] || null;
    this.programme = raw[1] || null;
    this.upgrade = raw[2] || null;
    this.match = raw[4] || null; // how well NBN's record fits, if not exactly (code/nbn.py)
    this.classic = combine(d.tech[j], raw[3], d.kind[j]);
    this.in = s;
    this.from = d;
    this.words = null;
  }
  get number() {
    return (this.words ??= titleCase(rawNumber(this.from, this.i - this.from.from)).replace(
      /\d[a-z]\b/g,
      (x) => x.toUpperCase(),
    ));
  }
  get label() {
    return (this.number + " " + this.street).trim();
  }
  get full() {
    return `${this.label}, ${this.in.name} ${this.in.state} ${this.postcode}`;
  }
}
const defaults = {
  data: DATA,
  style: null,
  basemap: true,
  patience: 5000,
  open: null,
  url: true,
  center: [134, -28],
  zoom: 3.4,
  padding: 40,
  maxLoads: 6,
  keepPoints: 150000,
  lookAhead: 1500,
  homeLabels: true,
  mode: null,
  ramp: SHARE_COLOURS,
  background: "#f2f3f1",
  noData: "#c9ced8",
  theme: { ink: [0.15, 0.14, 0.12] },
}; // lookAhead: how far ahead of a moving map to fetch, in ms of travel (0 = off). patience: how long to wait for every street tile before showing the ones that have arrived

export function createEngine(container, options = {}) {
  const o = { ...defaults, ...options, theme: { ...defaults.theme, ...options.theme } },
    maplibregl = o.maplibregl || globalThis.maplibregl;
  const listeners = new Map(),
    emit = (n, v) => {
      for (const f of listeners.get(n) || []) f(v);
    };
  const on = (n, f) => {
    if (!listeners.has(n)) listeners.set(n, new Set());
    listeners.get(n).add(f);
    return () => listeners.get(n).delete(f);
  };
  const packs = new Map(),
    subs = new Map(); // packs: file name -> {state, abort, promise, keys}; subs: suburb key -> suburb on the map
  const memory = {
    get(k) {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, v);
      } catch {}
    },
  }; // some browsers block storage
  let mode = MODES.fibre,
    filterIds = null; // `shown` is the filter: true or false for each stored value the mode reads
  let index = null,
    indexPromise = null,
    pinned = null,
    pinnedZoom = 0,
    shown = null,
    day = null,
    playing = null,
    selected = null,
    fadeStart = 0,
    bubble = null,
    shares = null,
    hereKey = null,
    basemapWanted = o.basemap,
    basemapState = 0,
    dead = false;
  const calm = matchMedia("(prefers-reduced-motion: reduce)"),
    FADE = 380,
    coarse = matchMedia("(pointer: coarse)");

  // ---- files ----
  let worker = null,
    ready = false,
    nextId = 0;
  const jobs = new Map();
  const startWorker = () => {
    if (worker || worker === false) return;
    try {
      worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
      worker.onmessage = ({ data: d }) => {
        if (d.ready) return void (ready = true);
        const j = jobs.get(d.id);
        jobs.delete(d.id);
        d.error ? j.no(new Error(d.error)) : j.yes(d.value);
      };
      worker.onerror = () => {
        ready = false;
        worker = false;
        for (const j of jobs.values()) j.no(new Error("Decoding failed"));
        jobs.clear();
      };
    } catch {
      worker = false;
    }
  };
  const decode = (reader, buffer, extra) =>
    ready
      ? new Promise((yes, no) => {
          const id = ++nextId;
          jobs.set(id, { yes, no });
          worker.postMessage({ id, reader, buffer, extra }, [buffer]);
        })
      : format[reader](buffer, extra); // the very first file is read here, so the dots don't wait for the worker to start
  const requested = (file) => {
    const l = globalThis.nbnFirst,
      k = new URL(o.data + file, location.href).pathname,
      p = l?.[k];
    if (p) delete l[k];
    return p;
  }; // a file the page asked for itself before this script arrived
  async function get(file, reader, signal) {
    const name = named(file) || (await needIndex(), named(file)) || file;
    let d = await take(o.data + name);
    if (!d) {
      const r = await (requested(name) ||
        patiently(o.data + name, {
          signal,
          cache:
            (file[0] === "m" && stale.delete(file.slice(2, -4))) || renew.delete(file) ? "reload" : "default",
        }));
      if (!r.ok) throw Object.assign(new Error("Couldn't load " + file), { status: r.status });
      d = await decode(reader, await r.arrayBuffer());
    }
    if (reader === "readMap")
      for (const { table } of [].concat(d)) for (const row of table) row[2] = combine(row[1], row[2], row[0]);
    return d;
  }
  const renew = new Set(),
    once = new Map(),
    fetchOnce = (file, reader) => {
      if (!once.has(file)) {
        once.set(
          file,
          get(file, reader).catch((e) => {
            once.delete(file);
            throw e;
          }),
        );
        if (once.size > 24) once.delete(once.keys().next().value);
      }
      return once.get(file);
    };
  const needIndex = () =>
    (indexPromise ??= get("index.bin", "readIndex")
      .then((d) => {
        d.list.forEach((s, i) => {
          s.i = i;
          if (s.version && s.pack === s.key) packVersions.set(s.key, s.version);
        });
        index = { ...d, by: new Map(d.list.map((s) => [s.key, s])) };
        for (const s of subs.values()) s.entry = index.by.get(s.key);
        makeBubbles();
        refresh();
        changed();
        return index;
      })
      .catch((e) => {
        indexPromise = null;
        throw e;
      }));
  // Details, b/<pack>.bin: a tap fetches one block of about 1,000 addresses (1 to 2 kB), a report the whole suburb
  const wholes = new Map(),
    blocks = new Map(),
    keepLast = (m, n) => {
      while (m.size > n) m.delete(m.keys().next().value);
    };
  async function bytes(file, from, to) {
    // part of a file. A server that ignores range requests sends all of it, so keep that for the next tap
    if (!wholes.has(file)) {
      const r = await patiently(
        o.data + (named(file) || (await needIndex(), named(file)) || file),
        from === null ? {} : { headers: { Range: `bytes=${from}-${to - 1}` } },
      );
      if (!r.ok) throw Object.assign(new Error("Couldn't load " + file), { status: r.status });
      const b = await r.arrayBuffer();
      if (r.status === 206 || from === null) return b;
      wholes.set(file, b);
      keepLast(wholes, 4);
    }
    return wholes.get(file).slice(from, to);
  }
  const detailsOf = async (s, list, alone) => {
    const [a, z] = [list[0], list.at(-1)],
      b = await bytes(`b/${s.pack}.bin`, alone ? null : a.at, z.at + z.size);
    return decode("readDetails", b, { key: s.key, date: s.date, blocks: list }).catch((e) => {
      if (packs.has(s.pack)) {
        stale.add(s.pack);
        wholes.delete(`b/${s.pack}.bin`);
        drop(s.pack);
        queueRefresh();
      }
      throw Object.assign(e, { updated: true });
    });
  }; // the map file and the details are from different days: fetch the map file again
  const stale = new Set(),
    remember = (m, k, make, n) => {
      if (!m.has(k)) {
        const p = make();
        m.set(k, p);
        p.catch(() => m.delete(k));
        keepLast(m, n);
      }
      return m.get(k);
    };
  const detail = async (key) => {
    const s = await suburbReady(key);
    return remember(
      once,
      "b:" + key + s.date,
      () => detailsOf(s, s.blocks, packs.get(s.pack)?.keys.length === 1),
      24,
    );
  };
  const blockAt = (s, unit) => {
    const whole = once.get("b:" + s.key + s.date);
    if (whole) return whole;
    const b = s.blocks.find((b) => unit < b.to);
    return remember(blocks, s.key + s.date + b.from, () => detailsOf(s, [b], false), 40);
  };
  const failed = new Map(); // file -> {n, until}: a file that failed waits 2 s, then 4, 8 ... up to a minute
  const failing = (f) => failed.get(f)?.until > performance.now(),
    fail = (f, e) => {
      if (e.name === "AbortError") return;
      const n = (failed.get(f)?.n || 0) + 1,
        wait = Math.min(60, 2 ** n) * 1000;
      failed.set(f, { n, until: performance.now() + wait });
      setTimeout(queueRefresh, wait + 50);
    };
  const packOf = (key) => subs.get(key)?.pack || index?.by.get(key)?.pack || knownPacks.get(key) || key;

  // ---- suburbs on the map ----
  // `look` is what the shader reads, 4 bytes a point: row, cue, address count. `order` is the drawing order: quiet dots first, then normal ones, then the ones that stand out; within each, big below small.
  const tmp = new Uint32Array(16),
    bucket = new Uint32Array(50);
  function look(s, p) {
    const { field: f, to, id } = mode,
      b = s.look,
      i = p * 4;
    let n = 0,
      best = 0,
      more = 0;
    if (!s.live && s.start[p + 1] - s.start[p] === 1) {
      const v = s.table[s.codes[s.start[p]]][f];
      if (!shown || shown[v]) {
        n = s.counts[s.start[p]];
        best = to[v];
      }
    } else {
      tmp.fill(0);
      if (s.live) {
        for (let v = 0, j = p * WIDTH + FIELDS[f]; v < mode.size; v++, j++)
          if (s.live[j] && (!shown || shown[v])) {
            tmp[to[v]] += s.live[j];
            n += s.live[j];
          }
      } else
        for (let j = s.start[p]; j < s.start[p + 1]; j++) {
          const v = s.table[s.codes[j]][f];
          if (!shown || shown[v]) {
            tmp[to[v]] += s.counts[j];
            n += s.counts[j];
          }
        }
      for (let r = 0; r < mode.rows.length; r++) if (tmp[r] > more) more = tmp[(best = r)];
    }
    b[i] = best;
    b[i + 1] = id === "fibre" && best !== 1 && more && tmp[1] ? 1 : 0;
    b[i + 2] = n & 255;
    b[i + 3] = n >> 8; // the cue: some addresses here can order fibre, but most can't
  }
  function arrange(s) {
    const b = s.look,
      of = (p) =>
        mode.rows[b[p * 4]].emphasis * 16 + 15 - (31 - Math.clz32((b[p * 4 + 2] + b[p * 4 + 3] * 256) | 1));
    bucket.fill(0);
    for (let p = 0; p < s.points; p++) bucket[of(p) + 1]++;
    for (let i = 1; i < 50; i++) bucket[i] += bucket[i - 1];
    for (let p = 0; p < s.points; p++) s.order[bucket[of(p)]++] = p;
    s.dirty = true;
    s.version++;
  }
  const fresh = (s) => {
    if (!s.stale) return;
    for (let p = 0; p < s.points; p++) look(s, p);
    s.was = null;
    s.stale = false;
    arrange(s);
  }; // only worked out when a suburb is about to be drawn, so switching colours with 100 suburbs loaded is quick
  function add(s, pack) {
    s.pack = pack;
    s.state = s.key.split("/")[0];
    s.entry = index?.by.get(s.key);
    s.order = new Uint16Array(s.points);
    s.xy = new Float32Array(s.points * 2);
    for (let p = 0; p < s.points; p++) {
      s.xy[p * 2] = s.x[p];
      s.xy[p * 2 + 1] = s.y[p];
    }
    s.look = new Uint8Array(s.points * 4);
    s.version = 0;
    s.stale = true;
    s.sum = new Array(K).fill(0);
    for (let j = 0; j < s.codes.length; j++) s.sum[s.table[s.codes[j]][0]] += s.counts[j];
    subs.set(s.key, s);
  }
  function drop(pack) {
    const p = packs.get(pack);
    if (!p) return;
    p.abort?.abort();
    for (const k of p.keys || []) {
      const s = subs.get(k);
      if (s) {
        layer.free(s);
        subs.delete(k);
      }
    }
    packs.delete(pack);
  }
  function load(pack) {
    let p = packs.get(pack);
    if (p) return p.promise;
    const abort = new AbortController();
    p = { state: 0, abort, keys: [], used: performance.now() };
    packs.set(pack, p);
    p.promise = get(`m/${pack}.bin`, "readMap", abort.signal)
      .then(async (list) => {
        if (packs.get(pack) !== p || dead) throw new DOMException("Dropped", "AbortError");
        p.keys = list.map((s) => s.key);
        let ids = 0;
        for (const s of list) {
          s.idFrom = ids;
          ids += s.units;
          add(s, pack);
        }
        p.state = 1;
        p.abort = null;
        failed.delete(pack);
        map.triggerRepaint();
        changed();
        return list;
      })
      .catch((e) => {
        if (packs.get(pack) === p) packs.delete(pack);
        fail(pack, e);
        throw e;
      })
      .finally(() => {
        emit("loading", { busy: busy() });
        queueRefresh();
      });
    p.promise.catch(() => {});
    emit("loading", { busy: true });
    return p.promise;
  }
  const busy = () => [...packs.values()].some((p) => !p.state);
  const atPinned = () => {
    const s = pinned && subs.get(pinned);
    if (!s) return false;
    const c = map.getCenter(),
      X = mercX(c.lng),
      Y = mercY(c.lat),
      w = (s.bounds[2] - s.bounds[0]) / 4,
      t = (s.bounds[3] - s.bounds[1]) / 4;
    return X > s.bounds[0] - w && X < s.bounds[2] + w && Y > s.bounds[1] - t && Y < s.bounds[3] + t;
  };
  const dotsZoom = () => {
    const c = map.getContainer(),
      z = dotsZoomFor(c.clientWidth, c.clientHeight);
    return pinnedZoom && pinnedZoom < z && atPinned() ? Math.max(9.7, pinnedZoom) : z;
  }; // a sprawling country suburb opens from further out, so there everything changes to dots sooner
  let want = [],
    inView = new Set(),
    was = null,
    speed = null;
  const boxIn = (s, w, so, e, n) => {
    if (s.bbox[0] >= e || s.bbox[2] <= w || s.bbox[1] >= n || s.bbox[3] <= so) return null;
    for (const q of s.boxes) if (q[0] < e && q[2] > w && q[1] < n && q[3] > so) return q;
    return null;
  };
  function travel(c, z) {
    // how fast the map is moving, in degrees a second; null when it's still, zooming or jumping
    const now = performance.now();
    if (!was || Math.abs(was.z - z) > 0.35 || now - was.at > 700) {
      was = { c, z, at: now };
      return (speed = null);
    }
    const dt = (now - was.at) / 1000;
    if (dt < 0.05) return speed;
    const v = [(c.lng - was.c.lng) / dt, (c.lat - was.c.lat) / dt];
    speed = speed ? [(speed[0] + v[0]) / 2, (speed[1] + v[1]) / 2] : v;
    was = { c, z, at: now };
    return map.isMoving() ? speed : (speed = null);
  }
  function refresh() {
    if (dead || !started) return;
    const z = map.getZoom(),
      dz = dotsZoom(),
      c = map.getCenter(),
      b = map.getBounds(),
      keep = new Set(pinned ? [packOf(pinned)] : []);
    want = [];
    inView = new Set(pinned ? [pinned] : []);
    let ahead = [];
    if (index && z >= dz - 0.6) {
      const w = b.getWest(),
        e = b.getEast(),
        so = b.getSouth(),
        n = b.getNorth(),
        px = (e - w) * 0.05,
        py = (n - so) * 0.05,
        near = new Map();
      for (const s of index.list) {
        const q = boxIn(s, w - px, so - py, e + px, n + py);
        if (!q) continue;
        inView.add(s.key);
        const d =
          Math.hypot(clamp(c.lng, q[0], q[2]) - c.lng, clamp(c.lat, q[1], q[3]) - c.lat) * 9 +
          Math.hypot(s.lon - c.lng, s.lat - c.lat);
        if (!(d > near.get(s.pack))) near.set(s.pack, d);
      }
      want = [...near].sort((p, q) => p[1] - q[1]).map((p) => p[0]);
      for (const p of want) keep.add(p);
      const v = o.lookAhead ? travel(c, z) : null;
      if (v) {
        // the next suburbs in the direction of travel, at most a screen ahead and three files at a time, after everything in view
        const W = b.getEast() - b.getWest(),
          H = b.getNorth() - b.getSouth(),
          dx = clamp((v[0] * o.lookAhead) / 1000, -W, W),
          dy = clamp((v[1] * o.lookAhead) / 1000, -H, H);
        if (Math.abs(dx) > W * 0.1 || Math.abs(dy) > H * 0.1) {
          const far = new Map(),
            x0 = w + Math.min(dx, 0),
            x1 = e + Math.max(dx, 0),
            y0 = so + Math.min(dy, 0),
            y1 = n + Math.max(dy, 0),
            X = c.lng + dx,
            Y = c.lat + dy;
          for (const s of index.list) {
            const q = !near.has(s.pack) && boxIn(s, x0, y0, x1, y1);
            if (!q) continue;
            const d = Math.hypot(clamp(X, q[0], q[2]) - X, clamp(Y, q[1], q[3]) - Y);
            if (!(d > far.get(s.pack))) far.set(s.pack, d);
          }
          ahead = [...far]
            .filter((p) => p[1] < Math.max(W, H) / 2)
            .sort((p, q) => p[1] - q[1])
            .slice(0, 3)
            .map((p) => p[0]);
          for (const p of ahead) keep.add(p);
        }
      }
    }
    let going = 0,
      points = 0;
    for (const [k, p] of packs) {
      if (keep.has(k)) p.used = performance.now();
      else if (!p.state && !(p.ahead && !map.isMoving())) {
        drop(k);
        continue;
      }
      if (!p.state) going++;
      else for (const s of p.keys) points += subs.get(s)?.points || 0;
    }
    for (const k of want) {
      if (going >= o.maxLoads) break;
      if (!packs.has(k) && !failing(k)) {
        load(k).catch(() => {});
        going++;
      }
    }
    for (const k of ahead) {
      if (going >= Math.min(4, o.maxLoads)) break;
      if (!packs.has(k) && !failing(k)) {
        load(k).catch(() => {});
        packs.get(k).ahead = true;
        going++;
      }
    }
    if (points > o.keepPoints || packs.size > 90)
      for (const [k, p] of [...packs].sort((a, q) => a[1].used - q[1].used)) {
        if (points <= o.keepPoints && packs.size <= 90) break;
        if (keep.has(k)) continue;
        for (const s of p.keys) points -= subs.get(s)?.points || 0;
        drop(k);
      }
    if (index) refreshAreas(z, dz, b);
    if (day !== null) prepareView();
  }
  let timer = 0;
  const queueRefresh = () => {
    timer ||= setTimeout(() => {
      timer = 0;
      refresh();
    }, 120);
  };
  let changeTimer = 0;
  const changed = () => {
    swap();
    changeTimer ||= setTimeout(() => {
      changeTimer = 0;
      const h = here()?.key || null;
      if (h !== hereKey) {
        hereKey = h;
        emit("here", { key: h });
      }
      saveURL(false);
      drawLabels();
      emit("change");
    }, 60);
  };

  // ---- map ----
  const TILE = "nbn-early:";
  try {
    maplibregl.addProtocol(TILE.slice(0, -1), async ({ url }) => {
      url = url.slice(TILE.length + 2);
      return {
        data:
          (await take(url)?.catch(() => null)) ||
          (await fetch(url).then((r) => {
            if (!r.ok) throw new Error(r.status);
            return r.arrayBuffer();
          })),
      };
    });
  } catch {}
  // The first view of Australia held back for a second font file (41 KB) because of one letter, the ā in Sāmoa
  const withoutMacron = (l) => ({
    ...l,
    layout: {
      ...l.layout,
      "text-field": ["case", ["==", ["get", "name:en"], "Sāmoa"], "Samoa", l.layout["text-field"]],
    },
  });
  const plainStyle = {
      version: 8,
      sources: {},
      layers: [{ id: "background", type: "background", paint: { "background-color": o.background } }],
    },
    streetsStyle = (tiles = STREETS.tiles) => ({
      version: 8,
      glyphs: STREETS.glyphs,
      sources: {
        [STREETS.id]: {
          type: "vector",
          tiles: [tiles],
          maxzoom: STREETS.maxzoom,
          attribution: STREETS.attribution,
        },
      },
      layers: STREETS.layers
        .filter((l) => !o.keepLayer || l.type === "background" || o.keepLayer(l))
        .map((l) => (l.id.startsWith("place_country") ? withoutMacron(l) : l)),
    });
  const map = new maplibregl.Map({
    container,
    center: o.center,
    zoom: o.zoom,
    minZoom: 2.5,
    maxZoom: 20,
    maxPitch: 0,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    renderWorldCopies: false,
    fadeDuration: 0,
    refreshExpiredTiles: false,
    attributionControl: false,
    validateStyle: false,
    pixelRatio: Math.min(devicePixelRatio, 2),
    maxTileCacheSize: 60,
    transformRequest: (url) => ({ url: waiting(url) ? TILE + "//" + url : url }),
    ...o.map,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  const attribution = new maplibregl.AttributionControl({ compact: true, customAttribution: o.attribution });
  map.addControl(attribution, o.attributionPosition || "bottom-right");
  const paint = {},
    colourRows = () => {
      const c = (l) => {
        const f = new Float32Array(36);
        f.set(l.flatMap(rgb));
        return f;
      };
      paint.fills = c(mode.rows.map((r) => (mode.id === "fibre" && o.colours?.[r.id]) || r.colour));
      paint.lines = c(mode.rows.map((r) => r.outline || "#ffffff"));
      paint.radii = new Float32Array(12);
      paint.widths = new Float32Array(12);
      paint.growth = GROWTH;
      paint.solid = 1;
    };
  let dotScale = 1;
  const lookAt = (z) => {
    mode.rows.forEach((r, i) => {
      paint.radii[i] = radiusOf(mode, r, z) * dotScale;
      paint.widths[i] = outlineOf(mode, r, z);
    });
    return paint;
  };
  let onDots = null,
    drawnPoints = 0;
  const host = {
    map,
    theme: o.theme,
    hint: new Float32Array(rgb(o.colours?.ready || MODES.fibre.rows[1].colour)),
    look: lookAt,
    veiled: () => veiled,
    fresh,
    ramp: new Float32Array([...o.ramp, o.noData].flatMap(rgb)),
    suburbs: () => subs.values(),
    isGrey: (s) => day !== null && !s.live && day < lastDay(),
    alphaOf: () => nearness(), // every suburb is dots or every suburb is a shape, never a mix
    fade: () =>
      fadeStart
        ? performance.now() - fadeStart >= FADE
          ? ((fadeStart = 0), 1)
          : (performance.now() - fadeStart) / FADE
        : 1,
    selected: () => {
      const s = selected && subs.get(selected.key);
      return s ? { suburb: s, point: selected.point } : null;
    },
    onDraw: (n) => {
      drawnPoints = n;
      if (n && onDots) {
        onDots();
        onDots = null;
      }
    },
    bubbles: () => bubble,
    bubbleAlpha: (z) => 1 - smooth(8.6, 9.6, z),
  };
  const layer = dotsLayer(host);
  let started = false;
  const firstDots = new Promise((r) => (onDots = r));
  // Suburb shapes give way to dots in one quick step, not a long fade that leaves half-drawn suburbs on screen. It happens a little further out than it's undone, and only once the dots have arrived.
  const SWAP = 200;
  let near = false,
    nearAt = -1e9,
    asked = 0;
  const nearness = () => {
    const t = clamp((performance.now() - nearAt) / SWAP, 0, 1);
    return near ? t : 1 - t;
  };
  function swap() {
    if (dead) return;
    const z = map.getZoom(),
      dz = dotsZoom(),
      go = z >= dz - (near ? 0.5 : 0.35);
    if (!go) asked = 0;
    if (go === near) return;
    if (go && started && !atPinned()) {
      asked ||= performance.now();
      if (want.some((k) => !packs.get(k)?.state && !failing(k)) && performance.now() - asked < 1500)
        return void setTimeout(swap, 60);
    }
    near = go;
    nearAt = started ? performance.now() : -1e9;
    if (!started) return;
    const show = () =>
      dead ||
      (map.setPaintProperty("areas", "fill-opacity", areaOpacity()),
      map.setPaintProperty("area-lines", "line-opacity", lineOpacity()));
    near ? setTimeout(show, SWAP) : show();
    const run = () => {
      if (dead) return;
      map.triggerRepaint();
      if (performance.now() - nearAt < SWAP + 40) requestAnimationFrame(run);
      else changed();
    };
    run();
    changed();
  }
  function areaOpacity() {
    // areas give way to dots
    return near ? 0 : ["interpolate", ["linear"], ["zoom"], 8.6, 0, 9.4, 0.72];
  }
  const lineOpacity = () => (near ? 0 : ["interpolate", ["linear"], ["zoom"], 9, 0, 10, 0.9]);
  let placed;
  new Promise((r) => (placed = r)).then(
    () => dead || map.setStyle(basemapWanted && !o.style ? streetsStyle() : plainStyle),
  ); // the style goes in once we know where to open, or the map would fetch streets for all of Australia first
  const styleReady = new Promise((r) => map.once("style.load", r)).then(() => {
    const above = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    map.addSource("areas", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      promoteId: "key",
      tolerance: 0.2,
      buffer: 8,
    });
    const v = ["coalesce", ["feature-state", "v"], ["get", "v"]],
      z0 = dotsZoom();
    map.addLayer(
      {
        id: "areas",
        type: "fill",
        source: "areas",
        minzoom: 8,
        paint: {
          "fill-color": [
            "case",
            ["<", v, 0],
            o.noData,
            ["step", v, o.ramp[0], 25, o.ramp[1], 50, o.ramp[2], 75, o.ramp[3]],
          ],
          "fill-opacity": areaOpacity(),
          "fill-antialias": false,
        },
      },
      above,
    );
    map.addLayer(
      {
        id: "area-lines",
        type: "line",
        source: "areas",
        minzoom: 9,
        paint: { "line-color": "#fff", "line-width": 1, "line-opacity": lineOpacity() },
      },
      above,
    );
    map.addLayer(bubblesLayer(host), above);
    map.addLayer(layer, above);
    addLabels();
    started = true;
    refresh();
  });
  // ---- streets ----
  // Dots never show without streets. `veiled` hides the dots until the streets under them have arrived; the very first time the whole map stays invisible, so both appear in the same frame.
  let veiled = basemapWanted,
    since = performance.now(),
    appeared = false,
    streetIds = basemapWanted && !o.style ? [STREETS.id] : [],
    tileURL = STREETS.tiles,
    renewed = false,
    renewing = false,
    appear;
  const lost = new Set(),
    got = new Set(),
    revealed = new Promise((r) => (appear = r)),
    sheet = map.getCanvas().style;
  const nap = (ms) => setTimeout(() => dead || map.triggerRepaint(), ms),
    tileKey = (e) => {
      const c = e.tile?.tileID?.canonical;
      return c && streetIds.includes(e.sourceId) ? `${c.z}/${c.x}/${c.y}` : null;
    };
  if (veiled) {
    basemapState = 3;
    sheet.opacity = 0;
    nap(o.patience + 20);
    nap(o.patience * 3 + 20);
  } else appear({ streets: false, dots: false, ms: 0 });
  function jump(cam) {
    map.jumpTo(cam);
    placed();
    if (basemapWanted) veil();
  }
  function veil() {
    veiled = true;
    since = performance.now();
    nap(0);
    nap(o.patience + 20);
    nap(o.patience * 3 + 20);
  }
  function streetsAre(state) {
    if (basemapState === state) return;
    basemapState = state;
    emit("basemap", { ok: state === 1 });
  }
  map.on("error", (e) => {
    const k = tileKey(e);
    if (k) {
      lost.add(k);
      nap(0);
    } else if (!/^(AbortError)$/.test(e.error?.name)) console.warn(e.error || e);
  });
  map.on("data", (e) => {
    if (e.tile?.state !== "loaded") return;
    const k = tileKey(e);
    if (k) {
      lost.delete(k);
      if (got.size > 2000) got.clear();
      got.add(k);
    }
  });
  map.on("render", () => {
    // after every frame: are the streets for this view in?
    if (!basemapWanted || !started) return;
    const c = map.getCenter(),
      box = map.getContainer(),
      id = streetIds[0],
      done = !!id && !!map.getSource(id) && map.isSourceLoaded(id),
      waited = performance.now() - since;
    if (veiled || lost.size) {
      const need = tilesIn(
          { x: mercX(c.lng), y: mercY(c.lat), zoom: map.getZoom() },
          box.clientWidth,
          box.clientHeight,
          STREETS.maxzoom,
        ),
        gone = need.filter((t) => lost.has(t)).length,
        some = need.some((t) => got.has(t)),
        late = waited > o.patience;
      if (done && gone === need.length) {
        if (renewing || basemapState === 2) return;
        if (!renewed && !o.style) return void renewStreets();
        veiled = true;
        streetsAre(2);
        map.triggerRepaint();
        return;
      }
      if (veiled) {
        if (!done && waited > o.patience * 3 && !some) streetsAre(2);
        if (!(done || (late && some)) || (pinned && !subs.has(pinned) && !failing(packOf(pinned)) && !late))
          return;
        veiled = false;
        map.triggerRepaint();
        return;
      }
    } // the dots join in the next frame
    if (!appeared) {
      appeared = true;
      sheet.opacity = 1;
      const v = { streets: true, dots: drawnPoints > 0, ms: Math.round(performance.now()) };
      streetsAre(1);
      emit("reveal", v);
      appear(v);
    }
    if (done) streetsAre(1);
  });
  async function renewStreets() {
    // every tile failed: the address in streets.js may have expired, so ask CARTO for today's before giving up
    renewed = renewing = true;
    const now = await fetch(STREETS.latest, { signal: AbortSignal.timeout?.(8000) })
      .then((r) => r.json())
      .then((s) => s.sources[STREETS.id].tiles[0])
      .catch(() => null);
    renewing = false;
    if (dead) return;
    if (now && now !== tileURL) {
      tileURL = now;
      await layStreets();
    } else map.triggerRepaint();
  }
  async function layStreets() {
    // puts the street map in again from the start, under our own layers
    await styleReady;
    let s = o.style || streetsStyle(tileURL);
    if (typeof s === "string") {
      const r = await fetch(s, { signal: AbortSignal.timeout?.(12000) });
      if (!r.ok) throw new Error("No street map style");
      s = await r.json();
    }
    if (dead) return;
    for (const l of map.getStyle().layers) if (streetIds.includes(l.source)) map.removeLayer(l.id);
    for (const id of streetIds) if (map.getSource(id)) map.removeSource(id);
    lost.clear();
    got.clear();
    if (s.glyphs) map.setGlyphs(s.glyphs);
    if (s.sprite) map.setSprite(typeof s.sprite === "string" ? s.sprite : s.sprite[0].url);
    for (const [id, source] of Object.entries(s.sources)) map.addSource(id, source);
    streetIds = Object.keys(s.sources).filter((id) => s.sources[id].type === "vector");
    for (const l of s.layers) {
      if (l.type === "background") {
        for (const [k, v] of Object.entries(l.paint || {})) map.setPaintProperty("background", k, v);
        continue;
      }
      if (o.style && (o.keepLayer ? !o.keepLayer(l) : /poi|housenumber/.test(l.id))) continue;
      map.addLayer(l, l.type !== "symbol" ? "areas" : "homes");
    }
  }
  async function showBasemap() {
    // "Try again"
    if (basemapWanted && (basemapState === 1 || basemapState === 3)) return;
    basemapWanted = true;
    basemapState = 3;
    renewed = false;
    veil();
    await layStreets().catch(() => streetsAre(2));
    map.triggerRepaint();
  }

  // ---- zoomed out ----
  function makeBubbles() {
    const l = index.list,
      xy = new Float32Array(l.length * 2),
      lk = new Float32Array(l.length * 2);
    l.forEach((s, i) => {
      xy[i * 2] = mercX(s.lon);
      xy[i * 2 + 1] = mercY(s.lat);
      lk[i * 2] = 0.5 + Math.sqrt(s.total) / 90;
      lk[i * 2 + 1] = s.yes / 100;
    });
    bubble = { xy, look: lk, count: l.length, dirty: true };
    map.triggerRepaint();
  }
  const areas = new Map();
  let areaKeys = "",
    areasShow = "now";
  const showing = () => (day === null || !shares ? "now" : String(day));
  function refreshAreas(z, dz, b) {
    if (z < 7.9 || z > dz + 0.2) return;
    const cells = new Set();
    for (const s of index.list)
      if (boxIn(s, b.getWest(), b.getSouth(), b.getEast(), b.getNorth()))
        cells.add(
          Math.floor(Math.round(s.lon * 500) / 1000) + "_" + Math.floor(Math.round(s.lat * 500) / 1000),
        );
    for (const c of cells)
      if (!areas.has(c) && !failing("a/" + c)) {
        areas.set(c, null);
        get(`a/${c}.bin`, "readAreas")
          .then((l) => {
            areas.set(
              c,
              l.map(({ key, polygons }) => ({
                type: "Feature",
                properties: { key, v: index.by.get(key)?.yes ?? 0 },
                geometry: { type: "MultiPolygon", coordinates: polygons },
              })),
            );
            queueRefresh();
          })
          .catch((e) => {
            areas.delete(c);
            fail("a/" + c, e);
          });
      }
    if (areas.size > 14)
      for (const c of areas.keys())
        if (!cells.has(c) && areas.get(c)) {
          areas.delete(c);
          if (areas.size <= 14) break;
        }
    const have = [...areas]
      .filter((a) => a[1])
      .map((a) => a[0])
      .join();
    if (have !== areaKeys) {
      areaKeys = have;
      map
        .getSource("areas")
        .setData({ type: "FeatureCollection", features: [...areas.values()].filter(Boolean).flat() });
      areasShow = "";
    }
    if (areasShow !== showing()) colourSuburbs();
  }
  function colourSuburbs() {
    // share that has or can order fibre, at the date shown. -1: NBN gives no details for much of it (grey), -2: no records yet (grey, and no circle)
    if (!index || !bubble) return;
    let at = -1;
    if (day !== null && shares) while (at + 1 < shares.days.length && shares.days[at + 1] <= day) at++;
    const value = (i) => {
      if (index.list[i].blank) return -1;
      if (day === null || !shares) return index.list[i].yes;
      for (let a = Math.max(0, at); a >= 0; a--) {
        const v = shares.share[i * shares.days.length + a];
        if (v) return v - 1;
      }
      return -2;
    };
    index.list.forEach((s, i) => (bubble.look[i * 2 + 1] = value(i) / 100));
    bubble.dirty = true;
    if (map.getZoom() > 7.9 && map.getZoom() < dotsZoom() + 0.2) {
      areasShow = showing();
      for (const l of areas.values())
        for (const f of l || []) {
          const v = value(index.by.get(f.properties.key).i);
          if (f.was !== v) map.setFeatureState({ source: "areas", id: f.properties.key }, { v: (f.was = v) });
        }
    }
    map.triggerRepaint();
  }

  // ---- "181 homes" labels, close up ----
  let labelled = "";
  const HOMES = { type: "FeatureCollection", features: [] };
  function drawLabels() {
    // only where they fit: MapLibre leaves out any that would touch another label, biggest building first
    if (!started || !o.homeLabels) return;
    const near = map.getZoom() >= LABEL_ZOOM - 0.4,
      b = near && map.getBounds(),
      list = !near
        ? []
        : [...subs.values()].filter(
            (s) =>
              host.alphaOf(s, map.getZoom()) > 0 &&
              !host.isGrey(s) &&
              lonOf(s.bounds[0]) < b.getEast() &&
              lonOf(s.bounds[2]) > b.getWest() &&
              latOf(s.bounds[3]) < b.getNorth() &&
              latOf(s.bounds[1]) > b.getSouth(),
          );
    if (!near) return;
    list.forEach(fresh);
    const key = list.map((s) => s.key + s.version).join();
    if (key === labelled) return;
    labelled = key;
    const features = [];
    for (const s of list)
      for (let p = 0; p < s.points; p++) {
        const n = s.look[p * 4 + 2] + s.look[p * 4 + 3] * 256;
        if (n > 1)
          features.push({
            type: "Feature",
            geometry: { type: "Point", coordinates: [lonOf(s.mx + s.x[p]), latOf(s.my + s.y[p])] },
            properties: { n },
          });
      }
    map.getSource("homes").setData({ type: "FeatureCollection", features });
  }
  map.on("styleimagemissing", ({ id }) => {
    if (!id.startsWith("n:") || map.hasImage(id)) return;
    const c = document.createElement("canvas"),
      x = c.getContext("2d"),
      f = "600 22px system-ui, sans-serif",
      text = `${(+id.slice(2)).toLocaleString("en-AU")} homes`;
    x.font = f;
    c.width = Math.ceil(x.measureText(text).width) + 10;
    c.height = 32;
    x.font = f;
    x.lineWidth = 6;
    x.lineJoin = "round";
    x.strokeStyle = "#fff";
    x.fillStyle = "#26241f";
    x.strokeText(text, 5, 23);
    x.fillText(text, 5, 23);
    map.addImage(id, x.getImageData(0, 0, c.width, c.height), { pixelRatio: 2 });
  });
  function addLabels() {
    const down = (r) => [
      "step",
      ["get", "n"],
      ["literal", [0, r * 1.3 + 2]],
      10,
      ["literal", [0, r * 1.6 + 2]],
      100,
      ["literal", [0, r * 2 + 2]],
    ];
    map.addSource("homes", { type: "geojson", data: HOMES });
    map.addLayer({
      id: "homes",
      type: "symbol",
      source: "homes",
      minzoom: LABEL_ZOOM,
      filter: [">=", ["get", "n"], ["step", ["zoom"], 20, 18, 8, 19, 2]],
      layout: {
        visibility: o.homeLabels ? "visible" : "none",
        "icon-image": ["concat", "n:", ["to-string", ["get", "n"]]],
        "icon-anchor": "top",
        "icon-offset": ["interpolate", ["linear"], ["zoom"], 16, down(4.2), 18, down(7)],
        "icon-padding": 5,
        "symbol-sort-key": ["-", 0, ["get", "n"]],
      },
    });
  }

  // ---- addresses ----
  const suburbReady = async (key) => {
    if (!subs.has(key)) {
      if (!index) await needIndex();
      await load(packOf(key));
    }
    return subs.get(key);
  };
  const pointOf = (s, unit) => {
    let a = 0,
      b = s.points - 1;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (s.first[m] <= unit) a = m;
      else b = m - 1;
    }
    return a;
  };
  const address = (s, d, i, point = pointOf(s, i)) => new Address(s, d, i, point);
  async function unitsAt(key, point) {
    const s = await suburbReady(key),
      [d] = await Promise.all([blockAt(s, s.first[point]), day !== null && prepareTime(s)]),
      out = [];
    for (let i = s.first[point]; i < s.first[point + 1]; i++) out.push(address(s, d, i, point));
    if (s.live) statusThen(s, out);
    return out;
  }
  function statusThen(s, units) {
    // each address on the date shown
    for (const u of units) {
      const r = s.time.table[pastRow(s.time, u.i, s.at)];
      u.kindThen = r ? r[0] : null;
      u.techThen = r ? TECHS[r[1]] : null;
      u.classicThen = r ? r[2] : null;
    }
  }
  const rowOf = (a) => {
    const at = a.kindThen !== undefined,
      v = [at ? a.kindThen : a.kind, TECHS.indexOf(at ? a.techThen : a.tech), at ? a.classicThen : a.classic][
        mode.field
      ];
    return at && a.kindThen === null ? null : mode.rows[mode.to[v]];
  };
  async function details(key) {
    const s = await suburbReady(key),
      d = await detail(key),
      streets = streetNames(d).map((name) => ({ name, total: 0, counts: new Array(K).fill(0) })),
      addresses = [];
    for (let p = 0; p < s.points; p++)
      for (let i = s.first[p]; i < s.first[p + 1]; i++) {
        const t = streets[d.street[i]];
        t.total++;
        t.counts[d.kind[i]]++;
        addresses.push(address(s, d, i, p));
      }
    return { addresses, streets };
  }
  async function locationId(a) {
    const s = await suburbReady(a.key),
      from = s.first[a.point],
      ids = await remember(
        blocks,
        `l${s.key}${s.date}:${a.point}`,
        async () =>
          format.readIds(
            await bytes(`l/${s.pack}.bin`, (s.idFrom + from) * 5, (s.idFrom + s.first[a.point + 1]) * 5),
          ),
        40,
      );
    return idAt(ids, a.i - from);
  }
  function hit({ x, y }, tolerance = coarse.matches ? 22 : 8) {
    const z = map.getZoom(),
      c = map.unproject([x, y]),
      scale = 512 * 2 ** z,
      X = mercX(c.lng),
      Y = mercY(c.lat),
      { radii, widths } = lookAt(z),
      found = [],
      reach = (tolerance + 17) / scale;
    if (veiled) return found;
    for (const s of subs.values()) {
      if (
        host.alphaOf(s, z) < 0.5 ||
        X < s.bounds[0] - reach ||
        X > s.bounds[2] + reach ||
        Y < s.bounds[1] - reach ||
        Y > s.bounds[3] + reach
      )
        continue;
      fresh(s);
      const ax = X - s.mx,
        ay = Y - s.my;
      for (let p = 0; p < s.points; p++) {
        const dx = s.x[p] - ax,
          dy = s.y[p] - ay;
        if (dx > reach || dx < -reach || dy > reach || dy < -reach) continue;
        const i = p * 4,
          n = s.look[i + 2] + s.look[i + 3] * 256;
        if (!n) continue;
        const d = Math.hypot(dx, dy) * scale,
          edge = Math.max(0, d - radii[s.look[i]] * growthOf(mode, n) - widths[s.look[i]]);
        if (edge <= tolerance) found.push({ key: s.key, point: p, total: n, distance: d, edge });
      }
    }
    return found.sort((a, b) => a.edge - b.edge || a.distance - b.distance);
  }
  const countsAt = (s, p, into, f = 0) => {
    if (s.live) for (let v = 0, j = p * WIDTH + FIELDS[f]; v < into.length; v++) into[v] += s.live[j + v];
    else for (let j = s.start[p]; j < s.start[p + 1]; j++) into[s.table[s.codes[j]][f]] += s.counts[j];
    return into;
  };
  const byRow = (values) => {
      const out = mode.rows.map(() => 0);
      values.forEach((n, v) => (out[mode.to[v]] += n));
      return out;
    },
    stored = () => new Array(mode.size).fill(0);
  const spot = (key, p) => {
    const s = subs.get(key);
    return (
      s && {
        total: s.n[p],
        lon: lonOf(s.mx + s.x[p]),
        lat: latOf(s.my + s.y[p]),
        rows: byRow(countsAt(s, p, stored(), mode.field))
          .map((count, i) => ({ ...mode.rows[i], count }))
          .filter((r) => r.count)
          .sort((a, b) => b.count - a.count),
      }
    );
  };
  async function select(t, { push = true, zoom = null } = {}) {
    if (!t) {
      if (!selected) return;
      selected = null;
      map.triggerRepaint();
      saveURL(push);
      emit("select", null);
      return;
    }
    const s = await suburbReady(t.key),
      point = t.point ?? pointOf(s, t.unit);
    selected = {
      key: s.key,
      suburb: s.name,
      state: s.state,
      point,
      unit: t.unit ?? (s.n[point] === 1 ? s.first[point] : null),
      lon: lonOf(s.mx + s.x[point]),
      lat: latOf(s.my + s.y[point]),
      get counts() {
        return countsAt(subs.get(s.key) || s, point, new Array(K).fill(0));
      },
      get rows() {
        return byRow(countsAt(subs.get(s.key) || s, point, stored(), mode.field))
          .map((count, i) => ({ ...mode.rows[i], count }))
          .filter((r) => r.count);
      },
      total: s.n[point],
      units: unitsAt(s.key, point),
    };
    const me = selected;
    me.units.catch(() => {});
    if (zoom)
      map.easeTo({
        center: [me.lon, me.lat],
        zoom: Math.max(zoom, map.getZoom()),
        duration: calm.matches ? 0 : 500,
      });
    map.triggerRepaint();
    emit("select", me);
    await me.units
      .then((u) => {
        if (selected === me) {
          me.label = (me.unit !== null ? u.find((a) => a.i === me.unit) : u[0])?.label;
          saveURL(push);
        }
      })
      .catch(() => {});
    return me;
  }
  map.on("click", (e) => {
    const h = hit(e.point)[0];
    if (h) select(h);
    else select(null);
  });
  let warming = 0;
  const warm = (h) => {
    clearTimeout(warming);
    if (h)
      warming = setTimeout(() => {
        const s = subs.get(h.key);
        if (s) blockAt(s, s.first[h.point]).catch(() => {});
      }, 40);
  }; // a finger or mouse resting on a dot: a tap usually follows
  let hoverAt = null;
  if (!coarse.matches) {
    map.on("mousemove", (e) => {
      if (!hoverAt)
        requestAnimationFrame(() => {
          const h = hoverAt && !map.isMoving() ? hit(hoverAt)[0] : null;
          hoverAt = null;
          map.getCanvas().style.cursor = h ? "pointer" : "";
          warm(h);
          emit("hover", h || null);
        });
      hoverAt = e.point;
    });
  }
  map.on("touchstart", (e) => warm(e.points.length === 1 && hit(e.point)[0]));
  map.on("touchmove", () => warm(null));

  // ---- counts ----
  const suburb = (key) => {
    const s = subs.get(key);
    if (!s) return null;
    let counts = s.sum;
    if (s.live) {
      counts = new Array(K).fill(0);
      for (let p = 0; p < s.points; p++) countsAt(s, p, counts);
    }
    return {
      key,
      name: s.name,
      state: s.state,
      date: s.date,
      counts,
      total: counts.reduce((a, b) => a + b, 0),
      points: s.points,
      history: !s.noPast,
      postcode: s.entry?.postcode || (key === window.nbnPage?.key ? nbnPage.postcode : undefined),
      get rows() {
        const c = stored();
        for (let p = 0; p < s.points; p++) countsAt(s, p, c, mode.field);
        return byRow(c);
      },
    };
  };
  function viewCounts() {
    let most = 0,
      main = null;
    const counts = new Array(K).fill(0),
      values = mode.field ? stored() : counts,
      b = map.getBounds(),
      x0 = mercX(b.getWest()),
      x1 = mercX(b.getEast()),
      y0 = mercY(b.getNorth()),
      y1 = mercY(b.getSouth()),
      z = map.getZoom(),
      suburbs = [],
      noHistory = [];
    let points = 0,
      all = 0;
    for (const s of subs.values()) {
      if (
        host.alphaOf(s, z) <= 0 ||
        s.bounds[2] < x0 ||
        s.bounds[0] > x1 ||
        s.bounds[3] < y0 ||
        s.bounds[1] > y1
      )
        continue;
      const a = x0 - s.mx,
        c = x1 - s.mx,
        d = y0 - s.my,
        e = y1 - s.my,
        grey = host.isGrey(s);
      let any = 0;
      for (let p = 0; p < s.points; p++)
        if (s.x[p] >= a && s.x[p] <= c && s.y[p] >= d && s.y[p] <= e) {
          any++;
          if (!grey) {
            countsAt(s, p, counts);
            if (mode.field) countsAt(s, p, values, mode.field);
          }
        }
      if (any) {
        if (grey) noHistory.push(s.key);
        else points += any;
        suburbs.push(s.key);
        if (any > most) {
          most = any;
          main = s.key;
        }
        all += any;
      }
    }
    return {
      counts,
      rows: byRow(values),
      total: counts.reduce((a, b) => a + b, 0),
      points,
      suburbs,
      noHistory,
      main,
      mainShare: all ? most / all : 0,
      waiting: want.filter((k) => !packs.get(k)?.state && !failing(k)).length,
      failed: want.filter((k) => !packs.has(k) && failing(k)).length,
    };
  }
  function legend(view = viewCounts()) {
    const z = map.getZoom(),
      wide = index && bubble && !near;
    return {
      mode: mode.id,
      name: mode.name,
      rows: view.suburbs.length
        ? mode.rows.map(({ id, label, colour, outline, help }, i) => ({
            id,
            label,
            colour: (mode.id === "fibre" && o.colours?.[id]) || colour,
            outline,
            help,
            count: view.rows[i],
            on: !shown || mode.to.some((r, v) => r === i && shown[v]),
          }))
        : [],
      cue:
        mode.id === "fibre"
          ? "A blue centre means some homes in the building can order fibre, but most can't."
          : null,
      noHistory: view.noHistory.length,
      areas: wide
        ? {
            label: "Addresses that have fibre or can order it, by suburb",
            steps: SHARE_STEPS.map((label, i) => ({ label, colour: o.ramp[i] })),
            noData: null,
          }
        : null,
    };
  }
  let openedAt = null; // a suburb you just opened stays the current one until you move the map, even if its middle is a park or river closer to the next suburb
  const middle = () => {
    const p = o.padding,
      b = map.getContainer();
    return typeof p === "number"
      ? map.getCenter()
      : map.unproject([
          (b.clientWidth + (p.left || 0) - (p.right || 0)) / 2,
          (b.clientHeight + (p.top || 0) - (p.bottom || 0)) / 2,
        ]);
  }; // the middle of what can be seen: a page may lay a card over part of the map and say so with `padding`
  function here() {
    const z = map.getZoom();
    if (openedAt && pinned && subs.has(pinned)) {
      const a = map.project(openedAt.center),
        b = map.project(map.getCenter());
      if (Math.hypot(a.x - b.x, a.y - b.y) < 60 && z > openedAt.zoom - 0.5) return suburb(pinned);
      openedAt = null;
    }
    let best = null,
      D = Infinity;
    const c = middle(),
      X = mercX(c.lng),
      Y = mercY(c.lat);
    for (const s of subs.values()) {
      if (host.alphaOf(s, z) <= 0) continue;
      const ox = Math.max(s.bounds[0] - X, 0, X - s.bounds[2]),
        oy = Math.max(s.bounds[1] - Y, 0, Y - s.bounds[3]);
      if (ox * ox + oy * oy >= D) continue;
      for (let p = 0; p < s.points; p++) {
        const d = (s.x[p] + s.mx - X) ** 2 + (s.y[p] + s.my - Y) ** 2;
        if (d < D) {
          D = d;
          best = s;
        }
      }
    }
    return best && Math.sqrt(D) * 512 * 2 ** z < 400 ? suburb(best.key) : null;
  }
  const national = async () => {
    const [i, c] = await Promise.all([needIndex(), fetchOnce("counts.bin", "readCounts")]);
    i.list.forEach((s, j) => (s.blank = unsure(c[j].counts)));
    colourSuburbs();
    return i.list.map((s, j) => ({ ...s, ...c[j] }));
  };

  // ---- opening ----
  async function open(key, { fit = true, push = true, padding = o.padding } = {}) {
    const ticket = (open.last = {});
    unopened = null;
    pinned = key;
    if (selected && selected.key !== key) {
      selected = null;
      emit("select", null);
    }
    const guess = packOf(key);
    try {
      await load(guess);
    } catch (e) {
      if (open.last !== ticket) return null;
      const lost = (e) => {
        emit("error", {
          message: "Couldn't load that suburb. Check your connection.",
          retry: () => open(key, { fit, push, padding }),
        });
        return Object.assign(e, { offline: true });
      };
      // The list of suburbs may have arrived meanwhile and say it's in another file. If not, it's the connection.
      if (index?.by.has(key) && packOf(key) === guess) throw lost(e);
      await needIndex().catch((e) => {
        throw open.last === ticket ? lost(e) : e;
      });
      if (open.last !== ticket) return null;
      if (!index.by.has(key)) {
        emit("error", { message: "We don't have that suburb" });
        throw new Error("Unknown suburb " + key);
      }
      await load(packOf(key)).catch((e) => {
        throw lost(e);
      });
    } // small suburbs share a file, so the first guess can miss
    if (open.last !== ticket) return null;
    const s = subs.get(key);
    if (!s) {
      if (!index) await needIndex();
      const pack = packOf(key),
        there = packs.get(pack)?.state === 1;
      if (pack === key || there) {
        // the file it should be in is here without it, so asking again would go round forever
        emit("error", { message: "We don't have that suburb" });
        throw new Error("Unknown suburb " + key);
      }
      return open(key, { fit, push, padding });
    }
    const box = map.getContainer(),
      v = cameraFor(s, box.clientWidth, box.clientHeight, padding),
      cam = v && { center: [lonOf(v.x), latOf(v.y)], zoom: v.zoom };
    pinnedZoom = cam?.zoom ?? 13;
    if (fit) jump(cam || { center: [lonOf(s.mx), latOf(s.my)], zoom: 14 });
    if (started) map.setPaintProperty("areas", "fill-opacity", areaOpacity());
    openedAt = { center: map.getCenter(), zoom: map.getZoom() };
    hereKey = here()?.key || null;
    emit("here", { key: hereKey });
    saveURL(push);
    changed();
    map.triggerRepaint();
    refresh();
    return suburb(key);
  }
  async function searchSuburbs(text, limit = 6) {
    const plain = (t) => t.replace(/^mt /, "mount ").replace(/^saint /, "st "), // "Mt Druitt", "Saint Kilda"
      q = plain(text.trim().toLowerCase().replace(/[,.]/g, " ").replace(/[’`]/g, "'").replace(/\s+/g, " "));
    if (q.length < 2) return [];
    const m = /^(.*?)(?:\s+(act|nsw|nt|qld|sa|tas|vic|wa|ot))?(?:\s+(\d{4}))?$/.exec(q),
      { list } = await needIndex(),
      out = [];
    for (const s of list) {
      if ((m[2] && s.state.toLowerCase() !== m[2]) || (m[3] && s.postcode !== m[3])) continue;
      const n = s.name.toLowerCase(),
        v = s.postcode === q ? 3 : n === m[1] ? 4 : n.startsWith(m[1]) ? 2 : n.includes(" " + m[1]) ? 1 : 0;
      if (v) out.push([v, s]);
    }
    return out
      .sort((a, b) => b[0] - a[0] || b[1].total - a[1].total)
      .slice(0, limit)
      .map((x) => x[1]);
  }
  async function searchAddresses(text, signal) {
    if (text.trim().length < 5) return [];
    const r = await fetch("/api/address?q=" + encodeURIComponent(text.trim()), { signal }),
      d = await r.json();
    if (!r.ok) throw new Error(d.error || "Address search isn't working right now");
    return d.suggestions;
  }
  function findAddress(s, d, text) {
    const want = plain(text),
      all = [];
    if (!want) return all;
    const words = want.split(" "),
      last = words.at(-1),
      streets = new Set(d.streets.map((n, i) => (want.endsWith(plain(n)) ? i : -1)).filter((i) => i >= 0));
    if (!last || !streets.size) return all;
    for (let i = 0; i < d.units; i++)
      if (streets.has(d.street[i]) && plain(rawNumber(d, i) + " " + d.streets[d.street[i]]) === want)
        all.push(i);
    return all;
  }
  function sameNumber(s, d, text, most = 200) {
    // our data can list a building as 10-14 when the search says unit 3, 14
    const want = plain(text),
      st = d.streets.findIndex((n) => want.endsWith(" " + plain(n))),
      no = +(
        want
          .slice(0, st < 0 ? 0 : -plain(d.streets[st]).length)
          .match(/(\d+)[a-z]?(?:-\d+[a-z]?)? *$/)?.[1] || 0
      ),
      out = [];
    if (st < 0 || !no) return out;
    for (let i = 0; i < d.units && out.length < most; i++)
      if (d.street[i] === st) {
        const m = /(\d+)[A-Z]?(?:-(\d+)[A-Z]?)?$/.exec(rawNumber(d, i));
        if (m && no >= +m[1] && no <= +(m[2] || m[1])) out.push(address(s, d, i));
      }
    return out;
  }
  function sameFlat(s, d, text) {
    // NBN's search says "Unit 1204 560 Lonsdale St", our data "Unit 1204, Level 12, 560"
    const flat = /^(?:[a-z]+\s+)?([a-z]?\d+[a-z]?)[\s,/]+(?=.*\d)/i.exec(text)?.[1].toLowerCase(),
      near = sameNumber(s, d, text, Infinity);
    if (!flat) return { near, flats: [] };
    const flats = near.filter((a) =>
        a.number
          .toLowerCase()
          .replace(/,?\s*(level|floor)\s+\w+/g, "")
          .split(/[\s,/]+/)
          .slice(0, -1)
          .includes(flat),
      ),
      homes = flats.filter((a) => !/^(car|storage|garage|shop|office|kiosk)/i.test(a.number));
    return { near, flats: homes.length ? homes : flats };
  }
  // How many addresses at this spot carry the same NBN record as each one. Flats often share one, so what we show may be a neighbour's.
  async function sharing(units) {
    if (!units.length) return [];
    const { key, point } = units[0],
      s = await suburbReady(key),
      from = s.first[point],
      ids = format.readIds(
        await bytes(`l/${s.pack}.bin`, (s.idFrom + from) * 5, (s.idFrom + s.first[point + 1]) * 5),
      ),
      n = new Map(),
      of = units.map((u) => idAt(ids, u.i - from));
    for (let i = 0; i < s.n[point]; i++) {
      const id = idAt(ids, i);
      n.set(id, (n.get(id) || 0) + 1);
    }
    return of.map((id) => (id ? n.get(id) : 0));
  }
  const streetPart = (g) =>
    g.address.replace(/,[^,]*$/, "").replace(new RegExp(",?\\s+" + g.suburb + "$", "i"), "") || g.address;
  // Which suburb a search result is in. A state can have two places of one name, and the result doesn't say which: it's the one that has the address, or failing that the street number.
  async function placeOf(g) {
    const plainKey = g.state + "/" + g.suburb.toLowerCase().replace(/ /g, "-"),
      name = g.suburb.toLowerCase(),
      { list } = await needIndex(),
      same = list.filter((s) => s.state === g.state && s.name.toLowerCase() === name);
    if (same.length < 2) return plainKey;
    const text = streetPart(g),
      found = await Promise.all(
        same.map(async ({ key }) => {
          const s = await suburbReady(key),
            d = await detail(key),
            units = findAddress(s, d, text);
          let score = units.length ? 2 : sameNumber(s, d, text, 1).length ? 1 : 0;
          if (g.id && units.length) {
            const l = format.readIds(await bytes(`l/${s.pack}.bin`, s.idFrom * 5, (s.idFrom + s.units) * 5));
            if (units.some((i) => idAt(l, i) === g.id)) score = 3;
          }
          return { key, score };
        }),
      );
    return found.reduce((a, b) => (b.score > a.score ? b : a)).key; // the biggest place is first, so it wins a tie
  }
  async function building(g) {
    // a street number without a unit: the spot with the most addresses at that number
    const before = open.last,
      key = await placeOf(g);
    if (open.last !== before) return; // somewhere else was opened while this one was looked up: leave them there
    if (!(await open(key, { push: false, fit: false }))) return;
    const mine = open.last,
      d = await detail(key);
    if (open.last !== mine) return;
    const s = subs.get(key),
      n = new Map();
    for (const a of sameNumber(s, d, g.address.split(",")[0], Infinity))
      n.set(a.point, (n.get(a.point) || 0) + 1);
    const best = [...n].sort((a, b) => b[1] - a[1])[0];
    if (!best) return null;
    const p = best[0];
    jump({ center: [lonOf(s.mx + s.x[p]), latOf(s.my + s.y[p])], zoom: 17.5 });
    return select({ key, point: p });
  }
  async function goTo(g, { push = true } = {}) {
    const before = open.last,
      key = await placeOf(g);
    if (open.last !== before || !(await open(key, { push: false, fit: false }))) return; // overtaken, as above
    const mine = open.last,
      d = await detail(key);
    if (open.last !== mine) return;
    const s = subs.get(key),
      text = streetPart(g);
    let found = findAddress(s, d, text),
      unit = found.length === 1 ? found[0] : null;
    unit ??= found[0] ?? null;
    let near = null;
    if (unit === null) {
      const f = sameFlat(s, d, text);
      near = f.flats.length > 1 ? f.flats : f.near;
      if (f.flats.length === 1) unit = f.flats[0].i;
    }
    if (unit === null && g.id) {
      // the same NBN record, but only if the street number agrees and it isn't one shared by several addresses: some of our records carry a neighbour's id
      const l = format.readIds(await bytes(`l/${s.pack}.bin`, s.idFrom * 5, (s.idFrom + s.units) * 5)),
        same = [];
      if (open.last !== mine) return;
      for (let i = 0; i < d.units; i++) if (idAt(l, i) === g.id) same.push(i);
      const no = same.length === 1 && rawNumber(d, same[0]).match(/(\d+)[A-Z]?$/i)?.[1];
      if (no && (text.match(/\d+/g) || []).includes(no)) unit = same[0];
    }
    if (unit === null) {
      const nearby = near.slice(0, 200),
        want = plain(text),
        // the number has to come right before it: 5 Old North Road isn't on North Road
        street = !near.length && streetNames(d).find((n) => new RegExp(`\\d[a-z]? ${plain(n)}$`).test(want));
      await open(key, { push: false, fit: !nearby.length });
      if (nearby.length) jump({ center: [nearby[0].lon, nearby[0].lat], zoom: 17.5 });
      saveURL(push);
      return { suburb: suburb(key), address: null, nearby, street };
    }
    const p = pointOf(s, unit);
    jump({ center: [lonOf(s.mx + s.x[p]), latOf(s.my + s.y[p])], zoom: 17.5 });
    await select({ key, point: p, unit }, { push });
    return { suburb: suburb(key), address: address(s, d, unit, p) };
  }
  const known = (id) =>
      mode.rows.some((r) => r.id === id) || (mode.id === "fibre" && KINDS.some((k) => k.id === id)),
    repaint = () => {
      for (const s of subs.values()) s.stale = true;
      map.triggerRepaint();
    };
  function filterTo(ids) {
    filterIds = ids && [...new Set(ids)].filter(known);
    shown =
      filterIds &&
      mode.to.map(
        (r, v) =>
          filterIds.includes(mode.rows[r].id) || (mode.id === "fibre" && filterIds.includes(KINDS[v].id)),
      );
    if (shown?.every(Boolean)) shown = filterIds = null;
  }
  function setFilter(ids, { push = false } = {}) {
    filterTo(ids);
    repaint();
    saveURL(push);
    emit("filter", filterIds);
    changed();
  }
  function useMode(id) {
    mode = MODES[id];
    colourRows();
    if (filterIds) {
      filterTo(null);
      emit("filter", null);
    }
    repaint();
  }
  function setMode(id, { remember = true } = {}) {
    if (!Object.keys(MODES).includes(id)) throw new Error("Unknown colour mode " + id);
    if (remember) memory.set("nbn-mode", id);
    if (mode.id === id) return;
    useMode(id);
    fadeStart = 0;
    saveURL(false);
    emit("mode", { mode: id });
    changed();
  }

  // ---- time ----
  // Past records come from past/<pack>.bin, read by past.js. `at` is the check a suburb's dots are showing; `live` counts each dot's addresses by status, technology and Classic colour on that check.
  const preparing = new Map(),
    only = new Map(); // only: suburb -> Uint8Array, 1 for each address that setOnly lets through
  async function past(s) {
    // rejects if the records belong to another version of the map file, after asking for a fresh copy once
    const file = `past/${s.pack}.bin`;
    for (let again = false; ; again = true) {
      const h = (await fetchOnce(file, "readPast")).find((x) => x.key === s.key);
      if (h?.units === s.units && h.date === s.date) return h;
      once.delete(file);
      if (again) throw new Error("Past records and map file don't match");
      renew.add(file);
    }
  }
  function prepareTime(s) {
    // fetch one suburb's address history and take its dots to the date shown
    if (s.live || s.noPast || failing("past/" + s.key)) return null;
    if (preparing.has(s)) return preparing.get(s);
    const p = past(s)
      .then((h) => {
        if (h.days.length < 2) return void (s.noPast = true);
        if (s.live || subs.get(s.key) !== s || day === null) return;
        s.time = h;
        s.whichPoint = new Uint32Array(s.units);
        for (let p = 0; p < s.points; p++) s.whichPoint.fill(p, s.first[p], s.first[p + 1]);
        recount(s);
        map.triggerRepaint();
        changed();
      })
      .catch((e) => fail("past/" + s.key, e))
      .finally(() => preparing.delete(s));
    preparing.set(s, p);
    return p;
  }
  const tally = (s, u, row, by) => {
    const q = s.whichPoint[u] * WIDTH,
      r = s.time.table[row];
    s.live[q + r[0]] += by;
    s.live[q + 11 + r[1]] += by;
    s.live[q + 19 + r[2]] += by;
  };
  function recount(s) {
    s.live = new Uint16Array(s.points * WIDTH);
    s.at = dateIndex(s.time, day);
    const keep = only.get(s.key);
    eachRow(s.time, s.at, (u, row) => {
      if (row >= 0 && (!keep || keep[u])) tally(s, u, row, 1);
    });
    s.stale = true;
  }
  function setOnly(key, units) {
    // on past dates, count and draw only these addresses of a suburb (numbers as in details()); null for all
    if (units) {
      const s = subs.get(key),
        keep = new Uint8Array(s ? s.units : Math.max(0, ...units) + 1);
      for (const u of units) keep[u] = 1;
      only.set(key, keep);
    } else if (!only.delete(key)) return;
    const s = subs.get(key);
    if (s?.live) {
      recount(s);
      s.was = null;
      fadeStart = 0;
      map.triggerRepaint();
      changed();
    }
  }
  const prepareView = () =>
    Promise.all(
      [...inView]
        .map((k) => subs.get(k))
        .filter(Boolean)
        .map(prepareTime),
    );
  const dots = [];
  let marks = new Uint8Array(0);
  function moveTo(s, day) {
    // apply only what differs between the two dates
    const to = dateIndex(s.time, day),
      keep = only.get(s.key);
    if (to === s.at) {
      if (s.was) {
        s.was = null;
        s.dirty = true;
      }
      return 0;
    }
    if (marks.length < s.points) marks = new Uint8Array(s.points);
    dots.length = 0;
    eachChange(s.time, s.at, to, (u, from, now) => {
      if (keep && !keep[u]) return;
      if (from >= 0) tally(s, u, from, -1);
      if (now >= 0) tally(s, u, now, 1);
      const p = s.whichPoint[u];
      if (!marks[p]) {
        marks[p] = 1;
        dots.push(p);
      }
    });
    s.at = to;
    for (const p of dots) marks[p] = 0;
    if (!dots.length || s.stale) return dots.length;
    s.was = s.look.slice();
    let n = 0;
    for (const p of dots) {
      look(s, p);
      for (let i = p * 4; i < p * 4 + 4; i++)
        if (s.look[i] !== s.was[i]) {
          n++;
          break;
        }
    }
    if (n) arrange(s);
    else s.was = null;
    return n; // only changes you can see in this mode
  }
  const lastDay = () =>
      Math.max(
        ...[...subs.values()].map((s) => toDay(s.date)),
        index ? toDay(index.date) : 0,
        toDay(FIRST_DATE) + 28,
      ),
    dates = () => {
      const l = lastDay(),
        out = [];
      for (let d = toDay(FIRST_DATE); d < l; d += 28) out.push(toDate(d));
      out.push(toDate(l));
      return out;
    };
  let timeTicket = null;
  async function setDate(date, { fade = true, push = false } = {}) {
    const ticket = (timeTicket = {});
    if (date === null) {
      if (day === null) return;
      pause();
      day = null;
      for (const s of subs.values())
        if (s.live) {
          s.live = s.time = s.whichPoint = null;
          s.stale = true;
        }
      fadeStart = 0;
      colourSuburbs();
      map.triggerRepaint();
      saveURL(push);
      emit("time", { date: null, playing: false });
      changed();
      return;
    }
    const asked = toDay(date);
    if (!Number.isFinite(asked)) throw new Error("Not a date: " + date);
    if (!index) {
      try {
        await needIndex();
      } catch {
        if (timeTicket === ticket) {
          pause();
          emit("error", { message: "Couldn't load the history" });
        }
        return;
      }
      if (timeTicket !== ticket) return;
    }
    const first = day === null;
    day = clamp(asked, toDay(FIRST_DATE), lastDay());
    if (first) {
      refresh();
      const wide =
        !shares &&
        fetchOnce("shares.bin", "readShares")
          .then((v) => {
            shares = v;
            if (day !== null) colourSuburbs();
          })
          .catch(() => {});
      await (map.getZoom() < dotsZoom() ? wide : prepareView());
    }
    if (timeTicket !== ticket) return;
    let n = 0;
    for (const s of subs.values()) if (s.live) n += moveTo(s, day);
    fadeStart = n && fade && !calm.matches ? performance.now() : 0;
    colourSuburbs();
    map.triggerRepaint();
    if (!playing) saveURL(push);
    emit("time", { date: toDate(day), playing: !!playing, changed: n });
    changed();
  }
  async function play({ from = null, to = null, every = 28, ms = 500 } = {}) {
    pause();
    const me = (playing = {}),
      end = to ? toDay(to) : lastDay();
    let d = from ? toDay(from) : day !== null && day < end - every ? day : toDay(FIRST_DATE);
    await setDate(toDate(d), { fade: false });
    while (playing === me && d < end) {
      await new Promise((r) => setTimeout(r, ms));
      if (playing !== me || dead) return;
      if (document.hidden) continue;
      d = Math.min(end, d + every);
      await setDate(toDate(d));
    }
    if (playing === me) pause();
  }
  function pause() {
    if (!playing) return;
    playing = null;
    saveURL(false);
    emit("time", { date: day === null ? null : toDate(day), playing: false });
  }
  const pastFor = async (key) => past(await suburbReady(key));
  async function timeline(a) {
    const h = await pastFor(a.key);
    if (h.days.length < 2) return null;
    const t = story(h, a.i);
    return Object.assign(readable(t, a.i, h.table[pastRow(h, a.i, h.days.length - 1)]), {
      since: toDate(h.days[0]),
    });
  }
  async function history(a) {
    const h = await pastFor(a.key);
    if (h.days.length < 2) return null;
    const t = story(h, a.i),
      out = [];
    for (const g of t.groups) {
      const from = g.from === NOT_RECORDED ? null : t.table[g.from][0],
        kind = t.table[g.to][0];
      if (from !== kind)
        out.push({ date: toDate(t.days[g.at]), after: g.at ? toDate(t.days[g.at - 1]) : null, from, kind });
    }
    for (const [i, q] of t.moved[0]?.targets || []) out.push({ date: toDate(t.days[i]), target: q });
    out.sort((p, q) => (p.date < q.date ? -1 : 1));
    return Object.assign(out, { since: toDate(t.days[0]) });
  }
  async function series(key, units = null) {
    const h = await pastFor(key);
    if (units && h.days.length < 2) return null;
    const t = pastSeries(h, units);
    return t.dates.map((date, i) => ({ date, counts: t.status[i], techs: t.tech[i], missing: t.missing[i] }));
  }
  async function kindsThen(key) {
    const s = subs.get(key);
    if (!s?.live) return null;
    const out = new Int8Array(s.units);
    eachRow(s.time, s.at, (u, row) => (out[u] = row < 0 ? -1 : s.time.table[row][0]));
    return out;
  } // the status of every address in a loaded suburb on the date shown, by its `i`; -1 = not in the data yet
  const suburbHistory = (key) => series(key),
    totals = (key) => series(key);

  // ---- address bar ----
  const state = () => {
    const c = map.getCenter(),
      z = map.getZoom();
    return {
      suburb:
        hereKey && z >= dotsZoom() - 0.6
          ? hereKey
          : pinned && subs.has(pinned) && host.alphaOf(subs.get(pinned), z) > 0
            ? pinned
            : null,
      address: selected?.label ? slug(selected.label) : null,
      on: selected?.key,
      date: day === null ? null : toDate(day),
      mode: mode.id,
      show: filterIds,
      at: [+c.lat.toFixed(5), +c.lng.toFixed(5), +z.toFixed(2)],
    };
  };
  const toURL =
    o.toURL ||
    ((s) => {
      const q = new URLSearchParams(),
        k = s.on || s.suburb;
      if (k) {
        q.set("suburb", k.split("/")[1]);
        q.set("state", k.split("/")[0]);
      }
      if (s.address) q.set("address", s.address);
      if (s.date) q.set("date", s.date);
      if (s.mode !== "fibre") q.set("mode", s.mode);
      if (s.show) q.set("show", s.show.join(","));
      q.set("at", s.at.join(","));
      return location.pathname + "?" + q.toString().replace(/%2C/g, ",");
    });
  const fromURL =
    o.fromURL ||
    ((l) => {
      const q = new URLSearchParams(l.search),
        { suburb, at } = readLink(l);
      return {
        suburb,
        address: q.get("address"),
        date:
          /^\d{4}-\d\d-\d\d$/.test(q.get("date") || "") && Number.isFinite(Date.parse(q.get("date")))
            ? q.get("date")
            : null,
        mode: Object.keys(MODES).includes(q.get("mode") || "") ? q.get("mode") : null,
        show: q.get("show")?.split(",").filter(Boolean) || null,
        at,
      };
    });
  let restoring = true;
  function saveURL(push) {
    if (!o.url || restoring || unopened || dead) return;
    const u = toURL(state());
    if (push) window.history.pushState({ nbn: 1 }, "", u);
    else if (u !== location.pathname + location.search) window.history.replaceState({ nbn: 1 }, "", u);
  }
  let unopened = null,
    tries = 0; // a link that couldn't be opened because the network was down: kept in the address bar and tried again
  // Someone went somewhere that isn't a suburb: whatever is still loading must not pull them back when it arrives
  function leave() {
    open.last = {};
    restore.last = {};
    restoring = false;
    unopened = null;
  }
  async function restore(s) {
    leave();
    const ticket = (restore.last = {}),
      old = () => restore.last !== ticket || dead;
    restoring = true;
    unopened = null;
    try {
      const show = s.show?.length && (s.mode || "fibre") === mode.id ? s.show : null;
      if (show?.join() !== filterIds?.join()) setFilter(show); // Back keeps the colours you're using now, so a filter from other colours is left out
      if (s.at) jump({ center: [s.at[1], s.at[0]], zoom: s.at[2] });
      const retry = (e) => {
        if (!old() && e.offline) {
          unopened = s;
          setTimeout(() => unopened === s && restore(s), Math.min(60, 3 * 2 ** tries++) * 1000);
        }
      };
      if (s.suburb) {
        const got = await open(s.suburb, { fit: !s.at, push: false }).then((x) => ((tries = 0), x), retry);
        if (got === null) return; // overtaken: the rest of the link is about somewhere they've left
      } else {
        pinned = null;
        needIndex().catch((e) => {
          emit("error", {
            message: "Couldn't load the suburb list. Check your connection.",
            retry: () => restore(s),
          });
          retry(Object.assign(e, { offline: true }));
        });
        refresh();
      }
      if (old() || unopened) return;
      if (s.address && s.suburb && subs.has(s.suburb)) {
        const d = await detail(s.suburb).catch(() => null),
          sub = subs.get(s.suburb);
        if (old()) return;
        if (d && sub)
          for (let i = 0; i < d.units; i++)
            if (slug(rawNumber(d, i) + " " + d.streets[d.street[i]]) === s.address) {
              await select({ key: s.suburb, unit: i }, { push: false, zoom: s.at ? null : 17 });
              break;
            }
        if (old()) return;
        if (!selected)
          emit("error", {
            message: d ? "We don't have that address" : "Couldn't load that address. Check your connection.",
          });
      } else await select(null, { push: false });
      if (s.date || day !== null) await setDate(s.date, { fade: false });
    } finally {
      if (restore.last === ticket) restoring = false;
    }
  }
  const onOnline = () => {
    failed.clear();
    if (basemapState === 2) showBasemap();
    if (unopened) restore(unopened);
    else queueRefresh();
  };
  addEventListener("online", onOnline);
  const onPop = () => {
    pause();
    restore(fromURL(location));
  };
  if (o.url) addEventListener("popstate", onPop);

  // ---- start ----
  map.on("move", queueRefresh);
  map.on("moveend", () => {
    queueRefresh();
    changed();
    if (appeared && !index && started && !restoring) needIndex().catch(() => {});
  });
  map.on("webglcontextrestored", () => {
    for (const id of ["bubbles", "dots"]) if (map.getLayer(id)) map.removeLayer(id);
    for (const s of subs.values()) s.gpu = null;
    const above = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    map.addLayer(bubblesLayer(host), above);
    map.addLayer(layer, above);
    if (basemapWanted) {
      basemapState = 0;
      showBasemap(); // the street tiles went too: dots stay hidden until they are back
    }
  }); // phones drop the drawing context in the background
  engineStarted();
  const first = o.url ? fromURL(location) : {};
  if (!first.suburb && !first.at && o.open) first.suburb = o.open;
  useMode(
    first.mode ||
      (first.show
        ? "fibre"
        : [memory.get("nbn-mode"), o.mode].find((m) => m && Object.keys(MODES).includes(m))) ||
      "fibre",
  );
  const early = first.suburb ? load(packOf((pinned = first.suburb))) : null;
  early?.catch(() => {}); // ask for the first suburb before the map exists
  if (!first.suburb && !first.at) placed();
  const begun = restore(first)
      .finally(placed)
      .then(() => styleReady),
    started2 = begun.then(async () => {
      startWorker();
      if (o.style && basemapWanted) layStreets().catch(() => streetsAre(2));
      if (basemapWanted)
        await Promise.race([
          revealed,
          new Promise((r) => {
            const off = on("basemap", (b) => b.ok || (off(), r()));
          }),
        ]);
      needIndex().catch(() => {});
    }); // the suburb list and the neighbours wait until the first view is on screen
  function destroy() {
    dead = true;
    pause();
    removeEventListener("popstate", onPop);
    removeEventListener("online", onOnline);
    for (const p of packs.values()) p.abort?.abort();
    worker && worker.terminate();
    map.remove();
  }
  return {
    map,
    on,
    ready: begun,
    settled: started2,
    firstDots,
    open,
    leave,
    goTo,
    here,
    loaded: () => [...subs.keys()],
    suburb,
    viewCounts,
    national,
    details,
    select,
    unitsAt,
    hit,
    spot,
    locationId,
    setFilter,
    setMode,
    legend,
    rowOf,
    searchSuburbs,
    searchAddresses,
    setDate,
    play,
    pause,
    timeline,
    history,
    series,
    setOnly,
    kindsThen,
    suburbHistory,
    totals,
    setLowData() {},
    middle,
    setPadding: (p) => {
      o.padding = p;
      changed();
    },
    showBasemap,
    revealed,
    destroy,
    busy,
    dotsZoom,
    sharing,
    building,
    /** Makes homes' dots bigger, for the share pictures (scripts/pictures.mjs) */
    enlarge(by) {
      dotScale = by;
      map.triggerRepaint();
    },
    get near() {
      return near;
    },
    get latest() {
      return day !== null && day >= lastDay();
    },
    get opened() {
      return openedAt ? pinned : null;
    },
    url: () => toURL(state()),
    get selected() {
      return selected;
    },
    get date() {
      return day === null ? null : toDate(day);
    },
    get playing() {
      return !!playing;
    },
    get dates() {
      return dates();
    },
    lowData: false,
    get filter() {
      return filterIds;
    },
    get mode() {
      return mode.id;
    },
    get stats() {
      let points = 0;
      for (const s of subs.values()) points += s.points;
      return {
        packs: packs.size,
        suburbs: subs.size,
        points,
        drawn: drawnPoints,
        basemap: basemapState,
        veiled,
      };
    },
  };
}
