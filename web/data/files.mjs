// Step 3. Writes the map's own files, <data>/v3 (their layouts are in src/engine/format.js), <data>/packs.json and <data>/order:
//   node files.mjs <state folder> <data folder> [workers]
// Small suburbs share a file with their neighbours. Which ones is kept in <state>/packs.json and never reshuffled: a new suburb gets a file of its own.
import fs from "node:fs";
import path from "node:path";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { deflateSync } from "fflate"; // not Node's own: its output differs between versions and computers, and every file would get a new name
import { VERSION, blockEnds, toDay } from "../src/engine/format.js";
const [STATE, DATA, WORKERS] = process.argv.slice(2),
  OUT = DATA + "/v3",
  STATES = ["ACT", "NSW", "NT", "OT", "QLD", "SA", "TAS", "VIC", "WA"];
const SMALL = 1000,
  PACK = 3000,
  S = 0.002,
  T = 0.0017; // area grid cells of about 185 m
const read = (f) => JSON.parse(fs.readFileSync(`${DATA}/${f}`)),
  text = new TextEncoder();
class Writer {
  constructor() {
    this.b = Buffer.alloc(4096);
    this.i = 0;
    this.byte(78).byte(VERSION);
  }
  byte(v) {
    if (this.i + 16 > this.b.length) this.b = Buffer.concat([this.b], this.b.length * 2);
    this.b[this.i++] = v;
    return this;
  }
  u(v) {
    if (!(v >= 0) || v % 1) throw new Error("bad number " + v);
    while (v > 127) {
      this.byte((v % 128) | 128);
      v = Math.floor(v / 128);
    }
    return this.byte(v);
  }
  z(v) {
    return this.u(v < 0 ? -2 * v - 1 : 2 * v);
  }
  s(t) {
    const e = text.encode(t);
    this.u(e.length);
    for (const c of e) this.byte(c);
    return this;
  }
  list(a) {
    return this.s(a.join("\n"));
  }
  save(f) {
    saveBytes(f, this.b.subarray(0, this.i));
  }
}
const saveBytes = (f, b) => {
  const p = `${OUT}/${f}`;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, b);
};
// Adds d.code (row of d.table: status, technology, the old map's colour; commonest first)
function enrich(d) {
  const seen = new Map(),
    codes = d.k.map((k, i) => {
      const v = (k << 16) | (d.t[i] << 8) | d.c[i];
      seen.set(v, (seen.get(v) || 0) + 1);
      return v;
    });
  const table = [...seen].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map((x) => x[0]),
    at = new Map(table.map((v, i) => [v, i]));
  d.table = table;
  d.code = codes.map((v) => at.get(v));
  d.raw = d.r;
  return d;
}
// Some names belong to several towns, or have a stray address far away. One box around all of it would make distant views download the file, so split at wide empty gaps: [[west, south, east, north], ...]
function boxes(points, left = 7) {
  const box = [0, 1].map((a) =>
      points.reduce(([lo, hi], p) => [Math.min(lo, p[a]), Math.max(hi, p[a])], [Infinity, -Infinity]),
    ),
    B = [box[0][0], box[1][0], box[0][1], box[1][1]];
  let gap = 0.08,
    at = null;
  if (left)
    for (const a of [0, 1]) {
      const v = points.map((p) => p[a]).sort((x, y) => x - y);
      for (let i = 1; i < v.length; i++)
        if (v[i] - v[i - 1] > gap) {
          gap = v[i] - v[i - 1];
          at = [a, v[i]];
        }
    }
  if (!at) return [B];
  const low = points.filter((p) => p[at[0]] < at[1]),
    high = points.filter((p) => p[at[0]] >= at[1]),
    one = boxes(low, left - 1);
  return [...one, ...boxes(high, Math.max(0, left - one.length))];
}
const writeTable = (w, table) => {
  w.u(table.length);
  for (const v of table)
    w.byte(v >> 16)
      .byte((v >> 8) & 255)
      .byte(v & 255);
};
// Puts a suburb's addresses in street order, one point per position. That order is why the files are small: neighbours are close, and house numbers count up.
function arrange(d) {
  const parts = d.h.map((h) => {
      const n = [];
      return { t: h.replace(/[1-9]\d*/g, (x) => (x.length > 9 ? x : (n.push(+x), "#"))), n };
    }),
    places = new Map();
  for (let i = 0; i < d.n; i++) {
    const k = d.x[i] + "," + d.y[i];
    if (!places.has(k)) places.set(k, []);
    places.get(k).push(i);
  }
  const house = (i) => {
    const { t, n } = parts[i];
    return (/#[A-Z]*-#\D*$/.test(t) ? n.at(-2) : n.at(-1)) ?? 0;
  };
  const unit = (a, b) => {
    if (d.s[a] !== d.s[b]) return d.s[a] - d.s[b];
    const A = parts[a],
      B = parts[b];
    if (house(a) !== house(b)) return house(a) - house(b);
    if (A.t !== B.t) return A.t < B.t ? -1 : 1;
    for (let i = 0; i < A.n.length; i++) if (A.n[i] !== B.n[i]) return A.n[i] - B.n[i];
    return a - b;
  };
  const points = [...places.values()];
  for (const p of points) p.sort(unit);
  points.sort(
    (a, b) =>
      d.s[a[0]] - d.s[b[0]] ||
      (house(a[0]) % 2) - (house(b[0]) % 2) ||
      house(a[0]) - house(b[0]) ||
      a[0] - b[0],
  );
  return { parts, points, units: points.flat() };
}
function writeMap(w, key, d, { points }, sizes) {
  w.s(key).s(d.name).u(toDay(d.date)).z(d.o[0]).z(d.o[1]).u(points.length);
  writeTable(w, d.table);
  let x = 0,
    y = 0;
  for (const [i] of points) {
    w.z(d.x[i] - x).z(d.y[i] - y);
    x = d.x[i];
    y = d.y[i];
  }
  for (const p of points) w.u(p.length);
  for (const p of points) {
    const c = new Map();
    for (const i of p) c.set(d.code[i], (c.get(d.code[i]) || 0) + 1);
    if (c.size === 1) w.u(d.code[p[0]] * 2);
    else {
      w.u(c.size * 2 + 1);
      for (const [k, n] of [...c].sort((a, b) => a[0] - b[0])) w.u(k).u(n);
    }
  }
  for (const s of sizes) w.u(s);
}
// Every block is a small file of its own (readBlock), compressed: [Buffer, ...]
function writeDetails(key, d, a) {
  let from = 0;
  const first = [0];
  for (const p of a.points) first.push(first.at(-1) + p.length);
  return blockEnds(first).map((to) => {
    const w = new Writer();
    writeBlock(w, key, d, a.parts, a.units.slice(from, to), from);
    from = to;
    return Buffer.from(deflateSync(w.b.subarray(0, w.i), { level: 9, mem: 9 }));
  });
}
function writeBlock(w, key, d, parts, units, from) {
  const dict = (values) => {
      const m = new Map();
      for (const v of values) if (!m.has(v)) m.set(v, m.size);
      return m;
    },
    streets = dict(units.map((i) => d.s[i])),
    templates = dict(units.map((i) => parts[i].t)),
    raws = dict(units.map((i) => d.raw[i]));
  if (raws.size > 255) throw new Error(key + " has too many kinds of raw values");
  const codes = dict(units.map((i) => d.p[i])),
    quarters = dict(units.map((i) => d.q[i]));
  w.s(key)
    .u(toDay(d.date))
    .u(from)
    .u(units.length)
    .list([...streets.keys()].map((i) => d.streets[i]))
    .list([...codes.keys()].map((i) => d.postcodes[i]))
    .list([...quarters.keys()].map((i) => d.quarters[i]))
    .list([...templates.keys()])
    .list([...raws.keys()]);
  let v = 0;
  for (const i of units) {
    const s = streets.get(d.s[i]);
    w.z(s - v);
    v = s;
  }
  for (const i of units) w.u(templates.get(parts[i].t));
  const prev = new Array(32).fill(0);
  for (const i of units) {
    const n = parts[i].n;
    for (let j = 0; j < n.length; j++) {
      const q = n[n.length - 1 - j];
      w.z(q - prev[j]);
      prev[j] = q;
    }
  }
  for (const i of units) w.u(d.t[i]);
  for (const i of units) w.u(quarters.get(d.q[i]));
  for (const i of units) w.u(codes.get(d.p[i]));
  for (const i of units) w.u(d.k[i]);
  for (const i of units) w.u(raws.get(d.raw[i]));
}
function writeIds(d, { units }) {
  const w = Buffer.alloc(units.length * 5);
  let j = 0;
  for (const i of units) {
    let v = d.l[i] ? +d.l[i].slice(3) : 0;
    for (let b = 0; b < 5; b++) {
      w[j++] = v % 256;
      v = Math.floor(v / 256);
    }
  }
  return w;
}
if (!isMainThread)
  parentPort.on("message", ({ pack, keys }) => {
    const m = new Writer(),
      b = [],
      l = [],
      out = [];
    m.u(keys.length);
    for (const key of keys) {
      const s = enrich(read(`s/${key}.json`)),
        a = arrange(s),
        blocks = writeDetails(key, s, a);
      b.push(...blocks);
      writeMap(
        m,
        key,
        s,
        a,
        blocks.map((x) => x.length),
      );
      l.push(writeIds(s, a));
      const f = `${DATA}/order/${key}.bin`;
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, Uint32Array.from(a.units)); // place in the map file -> place in s/: past.py needs it
      const cells = new Map();
      for (const p of a.points) {
        const c =
          Math.floor((s.o[0] + s.x[p[0]]) / 1e5 / S) * 65536 +
          Math.floor((s.o[1] + s.y[p[0]]) / 1e5 / T) +
          32768;
        cells.set(c, (cells.get(c) || 0) + 1);
      }
      out.push({
        key,
        boxes: boxes(a.points.map((p) => [(s.o[0] + s.x[p[0]]) / 1e5, (s.o[1] + s.y[p[0]]) / 1e5])),
        cells: Float64Array.from(cells.keys()),
        weight: Uint32Array.from(cells.values()),
      });
    }
    m.save(`m/${pack}.bin`);
    saveBytes(`b/${pack}.bin`, Buffer.concat(b));
    saveBytes(`l/${pack}.bin`, Buffer.concat(l));
    parentPort.postMessage(out);
  });
// ---- rough suburb areas: every grid cell within two cells of an address belongs to the nearest suburb; outlines are traced and smoothed so neighbours share the same edge
function areas(order, info) {
  const label = new Map(),
    best = new Map();
  let front = []; // cell = column * 65536 + row
  order.forEach((key, i) => {
    const { cells, weight } = info.get(key);
    cells.forEach((c, j) => {
      if (weight[j] > (best.get(c) || 0)) {
        best.set(c, weight[j]);
        label.set(c, i);
      }
    });
  });
  best.clear();
  front = [...label.keys()].sort((a, b) => a - b);
  for (let step = 0; step < 2; step++) {
    const next = [];
    for (const c of front)
      for (const e of [1, -1, 65536, -65536])
        if (!label.has(c + e)) {
          label.set(c + e, label.get(c));
          next.push(c + e);
        }
    front = next;
  }
  const own = order.map(() => []);
  for (const [c, i] of label) own[i].push(c);
  const at = (c) => label.get(c) ?? -1,
    node = (v) => {
      const a = at(v),
        b = at(v - 65536),
        c = at(v - 1),
        d = at(v - 65537);
      return (a !== b) + (c !== d) + (a !== c) + (b !== d) > 2;
    }; // v = grid corner, named after the cell to its north-east
  const smooth = (P) => {
    // midpoints of the staircase, then drop points that hardly matter; always worked out from the same end so both suburbs get the same line
    const flip = P[0][0] !== P.at(-1)[0] ? P[0][0] > P.at(-1)[0] : P[0][1] > P.at(-1)[1];
    if (flip) P = P.slice().reverse();
    const Q = [P[0]];
    for (let i = 1; i < P.length; i++) Q.push([(P[i - 1][0] + P[i][0]) / 2, (P[i - 1][1] + P[i][1]) / 2]);
    Q.push(P.at(-1));
    const keep = new Uint8Array(Q.length);
    keep[0] = keep[Q.length - 1] = 1;
    const stack = [[0, Q.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop(),
        [ax, ay] = Q[a],
        [bx, by] = Q[b],
        L = Math.hypot(bx - ax, by - ay);
      let m = 0,
        w = 0;
      for (let i = a + 1; i < b; i++) {
        const e = L
          ? Math.abs((by - ay) * (Q[i][0] - ax) - (bx - ax) * (Q[i][1] - ay)) / L
          : Math.hypot(Q[i][0] - ax, Q[i][1] - ay);
        if (e > m) {
          m = e;
          w = i;
        }
      }
      if (m > 1.3) {
        keep[w] = 1;
        stack.push([a, w], [w, b]);
      }
    }
    const R = Q.filter((_, i) => keep[i]);
    return flip ? R.reverse() : R;
  };
  const xy = (v) => {
      const r = ((v % 65536) + 65536) % 65536;
      return [((v - r) / 65536) * 2, (r - 32768) * 2];
    },
    result = new Map();
  order.forEach((key, i) => {
    const next = new Map(),
      add = (a, b) => {
        if (next.has(a)) next.get(a).push(b);
        else next.set(a, [b]);
      };
    for (const c of own[i]) {
      if (at(c - 1) !== i) add(c, c + 65536);
      if (at(c + 65536) !== i) add(c + 65536, c + 65537);
      if (at(c + 1) !== i) add(c + 65537, c + 1);
      if (at(c - 65536) !== i) add(c + 1, c);
    } // anticlockwise
    const rings = [];
    while (next.size) {
      const a = next.keys().next().value;
      let v = a,
        dir = 0;
      const loop = [];
      do {
        loop.push(v);
        const o = next.get(v);
        let j = 0;
        if (o.length > 1) {
          const left = { 65536: 1, 1: -65536, "-65536": -1, "-1": 65536 }[dir];
          j = Math.max(
            0,
            o.findIndex((q) => q - v === left),
          );
        }
        const q = o.splice(j, 1)[0];
        if (!o.length) next.delete(v);
        dir = q - v;
        v = q;
      } while (v !== a);
      let A = 0;
      for (let j = 0; j < loop.length; j++) {
        const p = xy(loop[j]),
          q = xy(loop[(j + 1) % loop.length]);
        A += p[0] * q[1] - q[0] * p[1];
      }
      A /= 8;
      const cuts = loop.map((_, j) => j).filter((j) => node(loop[j]));
      if (!cuts.length) cuts.push(loop.indexOf(loop.reduce((p, q) => (q < p ? q : p))));
      const ring = [];
      cuts.forEach((c, j) => {
        const e = cuts[(j + 1) % cuts.length],
          arc = [];
        let p = c;
        do {
          arc.push(loop[p % loop.length]);
          p++;
        } while (p % loop.length !== e);
        arc.push(loop[e]);
        ring.push(...smooth(arc.map(xy)).slice(0, -1));
      });
      rings.push({ A, ring });
    }
    const outer = rings.filter((r) => r.A > 0 && r.ring.length > 2).sort((a, b) => b.A - a.A),
      keep = outer.filter((r, j) => !j || r.A >= 14).slice(0, 12),
      holes = rings.filter((r) => r.A <= -14 && r.ring.length > 2);
    const inside = ([x, y], R) => {
      let c = false;
      for (let a = 0, b = R.length - 1; a < R.length; b = a++)
        if (
          R[a][1] > y !== R[b][1] > y &&
          x < ((R[b][0] - R[a][0]) * (y - R[a][1])) / (R[b][1] - R[a][1]) + R[a][0]
        )
          c = !c;
      return c;
    };
    result.set(
      key,
      keep.map((r) => ({
        ring: r.ring,
        holes: holes
          .filter((h) => inside([h.ring[0][0] + 0.01, h.ring[0][1] + 0.013], r.ring))
          .map((h) => h.ring),
      })),
    );
  });
  return result;
}
if (isMainThread) {
  const started = Date.now(),
    rows = read("suburbs.json"),
    total = (r) => r[7].reduce((a, b) => a + b, 0),
    key = (r) => r[1] + "/" + r[2],
    packs = [];
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.rmSync(DATA + "/order", { recursive: true, force: true });
  const known = `${STATE}/packs.json`;
  if (fs.existsSync(known)) {
    const left = new Set(rows.map(key));
    for (const keys of Object.values(JSON.parse(fs.readFileSync(known)))) {
      const now = keys.filter((k) => left.delete(k));
      if (now.length) packs.push(now);
    }
    for (const k of left) packs.push([k]);
    if (left.size) console.log("new suburbs:", [...left].join(", "));
  } else {
    for (const st of STATES) {
      // neighbouring small suburbs share a file: halve the list on its longer side until each part is small enough
      const all = rows.filter((r) => r[1] === st),
        split = (l) => {
          const n = l.reduce((a, r) => a + total(r), 0);
          if (l.length < 2 || (n <= PACK && l.length <= 40)) {
            if (l.length) packs.push(l.sort((a, b) => total(b) - total(a)).map(key));
            return;
          }
          const span = (i) => Math.max(...l.map((r) => r[i])) - Math.min(...l.map((r) => r[i])),
            i = span(4) * 0.8 > span(5) ? 4 : 5;
          l.sort((a, b) => a[i] - b[i]);
          let c = 0,
            j = 0;
          while (j < l.length - 1 && c < n / 2) c += total(l[j++]);
          split(l.slice(0, Math.max(1, j)));
          split(l.slice(Math.max(1, j)));
        };
      for (const r of all) if (total(r) >= SMALL) packs.push([key(r)]);
      split(all.filter((r) => total(r) < SMALL));
    }
  }
  fs.writeFileSync(DATA + "/packs.json", JSON.stringify(Object.fromEntries(packs.map((p) => [p[0], p]))));
  const info = new Map(),
    queue = packs.map((keys) => ({ pack: keys[0], keys })).sort((a, b) => b.keys.length - a.keys.length);
  await Promise.all(
    Array.from(
      { length: +(WORKERS || 4) },
      () =>
        new Promise((done, fail) => {
          const w = new Worker(new URL(import.meta.url), { argv: process.argv.slice(2) }),
            go = () => {
              const j = queue.pop();
              if (j) w.postMessage(j);
              else {
                w.terminate();
                done();
              }
            };
          w.on("message", (o) => {
            for (const s of o) info.set(s.key, s);
            go();
          });
          w.on("error", fail);
          go();
        }),
    ),
  );
  console.log("suburb files", ((Date.now() - started) / 1000).toFixed(0) + " s");
  const list = rows
      .slice()
      .sort(
        (a, b) =>
          STATES.indexOf(a[1]) - STATES.indexOf(b[1]) ||
          (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : total(b) - total(a)),
      ),
    order = list.map(key),
    where = new Map(order.map((k, i) => [k, i])),
    leader = new Map(packs.flatMap((p) => p.map((k) => [k, p[0]])));
  const w = new Writer(),
    st = STATES.filter((s) => list.some((r) => r[1] === s));
  w.u(
    toDay(
      list
        .map((r) => r[8])
        .sort()
        .at(-1),
    ),
  ).list(st);
  for (const s of st) w.u(list.filter((r) => r[1] === s).length);
  w.list(list.map((r) => r[0]));
  let v = 0;
  for (const r of list) {
    w.z(+r[3] - v);
    v = +r[3];
  }
  let x = 0,
    y = 0;
  const c = list.map((r) => [Math.round(r[4] * 500), Math.round(r[5] * 500)]);
  for (const [a, b] of c) {
    w.z(a - x).z(b - y);
    x = a;
    y = b;
  }
  list.forEach((r, i) => {
    const b = r[6].map((q) => q * 500),
      [p, q] = c[i];
    for (const e of [p - Math.floor(b[0]), q - Math.floor(b[1]), Math.ceil(b[2]) - p, Math.ceil(b[3]) - q])
      w.u(Math.max(0, e));
  });
  for (const r of list) w.u(total(r));
  for (const r of list) w.byte(Math.round((100 * (r[7][0] + r[7][1])) / total(r)));
  list.forEach((r) => w.byte((r[9] > 1 ? 2 : 0) | (info.get(key(r)).boxes.length > 1 ? 4 : 0)));
  order.forEach((k, i) => w.z(i - where.get(leader.get(k))));
  let extra = 0;
  list.forEach((r, i) => {
    const l = info.get(key(r)).boxes;
    if (l.length < 2) return;
    extra++;
    w.u(l.length);
    for (const b of l)
      w.z(Math.floor(b[0] * 500) - c[i][0])
        .z(Math.floor(b[1] * 500) - c[i][1])
        .u(Math.ceil(b[2] * 500) - Math.floor(b[0] * 500))
        .u(Math.ceil(b[3] * 500) - Math.floor(b[1] * 500));
  });
  console.log(extra, "suburbs in more than one box");
  w.save("index.bin");
  const n = new Writer();
  n.u(list.length);
  for (let k = 0; k < 11; k++) for (const r of list) n.u(r[7][k]);
  v = 0;
  for (const r of list) {
    n.z(toDay(r[8]) - v);
    v = toDay(r[8]);
  }
  n.save("counts.bin");
  const shapes = areas(order, info),
    cells = new Map();
  for (const r of list) {
    const id = Math.floor(Math.round(r[4] * 500) / 1000) + "_" + Math.floor(Math.round(r[5] * 500) / 1000);
    if (!cells.has(id)) cells.set(id, []);
    cells.get(id).push(key(r));
  }
  for (const [id, keys] of cells) {
    const a = new Writer(),
      [i, j] = id.split("_"),
      ox = Math.round((i * 4) / S),
      oy = Math.round((j * 4) / T);
    a.u(S * 1e6)
      .u(T * 1e6)
      .z(ox)
      .z(oy)
      .u(keys.length);
    for (const k of keys) {
      const R = shapes.get(k).flatMap((p) => [[0, p.ring], ...p.holes.map((h) => [1, h])]);
      a.s(k).u(R.length);
      for (const [h, ring] of R) {
        a.byte(h).u(ring.length);
        let x = ox,
          y = oy;
        for (const [p, q] of ring) {
          a.z(p - x).z(q - y);
          x = p;
          y = q;
        }
      }
    }
    a.save(`a/${id}.bin`);
  }
  console.log(
    rows.length,
    "suburbs in",
    packs.length,
    "files,",
    ((Date.now() - started) / 1000).toFixed(0) + " s",
  );
}
