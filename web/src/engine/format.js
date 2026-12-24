// Readers for the files in data/v3 (written by build_engine_data.mjs). Used by worker.js, check.mjs and nothing else.
// Everything is little numbers: "u" = unsigned varint, "z" = signed (zigzag) varint, "s" = length + UTF-8. Each file starts "N", version.
// Suburbs with under 1,000 addresses share a file ("pack") with their neighbours; bigger ones have their own. A pack is named after its biggest suburb.
export const VERSION = 4,
  PAST_VERSION = 5,
  BLOCK = 1024,
  DAY0 = Date.UTC(2020, 0, 1) / 864e5,
  NOT_RECORDED = 255;
export const toDate = (day) => new Date((day + DAY0) * 864e5).toISOString().slice(0, 10);
export const toDay = (date) => Math.floor(Date.parse(date + "T00:00Z") / 864e5) - DAY0;
const utf8 = new TextDecoder();
class Reader {
  constructor(buffer, version = VERSION) {
    this.b = new Uint8Array(buffer);
    this.i = 2;
    if (this.b[0] !== 78 || this.b[1] !== version) throw new Error("Not a map data file");
  }
  byte() {
    return this.b[this.i++];
  }
  u() {
    const b = this.b;
    let c = b[this.i++];
    if (c < 128) return c;
    let v = c & 127,
      m = 128;
    do {
      c = b[this.i++];
      v += (c & 127) * m;
      m *= 128;
    } while (c > 127);
    return v;
  }
  z() {
    const v = this.u();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  }
  s() {
    const n = this.u(),
      t = utf8.decode(this.b.subarray(this.i, this.i + n));
    this.i += n;
    return t;
  }
  list() {
    const t = this.s();
    return t === "" ? [""] : t.split("\n");
  }
  bytes(n) {
    const v = this.b.slice(this.i, this.i + n);
    this.i += n;
    return v;
  }
}
export const mercX = (lon) => (180 + lon) / 360;
export const mercY = (lat) =>
  (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
export const lonOf = (x) => x * 360 - 180;
export const latOf = (y) => (360 / Math.PI) * Math.atan(Math.exp(((180 - y * 360) * Math.PI) / 180)) - 90;

// m/<pack>.bin -> [{key, name, date, points, units, mx, my, x, y, n, first, start, table, codes, counts, blocks: [{from, to, at, size}]}]
//   x, y: Float32 offsets from (mx, my) in web mercator (0-1 world); n: units at the point; first: index of its first unit;
//   the point's addresses are codes[j] with counts[j] units, for j in start[p]..start[p+1]. A code is a row of `table`: [KINDS index, TECHS index, CLASSIC index]
//   blocks: where to find the details of units from..to-1 in b/<pack>.bin (bytes at..at+size-1)
const readTable = (r) => Array.from({ length: r.u() }, () => [r.byte(), r.byte(), r.byte()]);
export function readMap(buffer) {
  const r = new Reader(buffer),
    out = [];
  let at = 0;
  for (let left = r.u(); left--;) {
    const key = r.s(),
      name = r.s(),
      date = toDate(r.u());
    let x = r.z(),
      y = r.z();
    const N = r.u(),
      table = readTable(r);
    const X = new Float64Array(N),
      Y = new Float64Array(N);
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (let p = 0; p < N; p++) {
      x += r.z();
      y += r.z();
      X[p] = mercX(x / 1e5);
      Y[p] = mercY(y / 1e5);
      if (X[p] < x0) x0 = X[p];
      if (X[p] > x1) x1 = X[p];
      if (Y[p] < y0) y0 = Y[p];
      if (Y[p] > y1) y1 = Y[p];
    }
    const mx = (x0 + x1) / 2,
      my = (y0 + y1) / 2,
      fx = new Float32Array(N),
      fy = new Float32Array(N),
      n = new Uint32Array(N),
      first = new Uint32Array(N + 1),
      start = new Uint32Array(N + 1),
      k = [],
      c = [];
    for (let p = 0; p < N; p++) {
      fx[p] = X[p] - mx;
      fy[p] = Y[p] - my;
      n[p] = r.u();
      first[p + 1] = first[p] + n[p];
    }
    for (let p = 0; p < N; p++) {
      const a = r.u();
      if (a % 2 === 0) {
        k.push(a / 2);
        c.push(n[p]);
      } else
        for (let j = a >> 1; j--;) {
          k.push(r.u());
          c.push(r.u());
        }
      start[p + 1] = k.length;
    }
    const blocks = blockEnds(first).map((to, i, ends) => {
      const size = r.u();
      return { from: i ? ends[i - 1] : 0, to, at: (at += size) - size, size };
    });
    out.push({
      key,
      name,
      date,
      points: N,
      units: first[N],
      mx,
      my,
      bounds: [x0, y0, x1, y1],
      x: fx,
      y: fy,
      n,
      first,
      start,
      table,
      codes: Uint8Array.from(k),
      counts: Uint32Array.from(c),
      blocks,
    });
  }
  return out;
}
// Details come in blocks of at least 1,024 units in the map file's order, cut only between points, so a building is never split. `first` as in readMap -> [end of each block]
export function blockEnds(first) {
  const out = [];
  let from = 0;
  for (let p = 1; p < first.length; p++)
    if (first[p] - from >= BLOCK || p === first.length - 1) out.push((from = first[p]));
  if (out.length > 1 && out.at(-1) - out.at(-2) < BLOCK / 4) out.splice(-2, 1);
  return out;
}
// b/<pack>.bin is every block of the pack, one after the other, each compressed on its own (raw deflate) so that one can be fetched with a range request.
// One block, unpacked -> {key, day, from, units, streets, postcodes, quarters, templates, raws, street, template, num, numStart, tech, quarter, postcode, kind, raw}, one entry per unit
//   raws[raw[i]] = [tech_change_status, program_type, upgrade, CLASSIC index] as NBN sent them ("" = not given)
export function readBlock(buffer) {
  const r = new Reader(buffer),
    key = r.s(),
    day = r.u(),
    from = r.u(),
    U = r.u(),
    streets = r.list(),
    postcodes = r.list(),
    quarters = r.list(),
    templates = r.list(),
    raws = r.list().map((l) => {
      const f = l.split("\t");
      f[3] = +f[3];
      return f;
    }),
    slots = templates.map((t) => t.split("#").length - 1);
  const street = new Uint16Array(U),
    template = new Uint16Array(U),
    numStart = new Uint32Array(U + 1),
    num = [],
    prev = new Array(32).fill(0);
  let v = 0;
  for (let i = 0; i < U; i++) street[i] = v += r.z();
  for (let i = 0; i < U; i++) template[i] = r.u();
  for (let i = 0; i < U; i++) {
    const s = slots[template[i]],
      a = num.length;
    for (let j = 0; j < s; j++) num[a + s - 1 - j] = prev[j] += r.z();
    numStart[i + 1] = num.length;
  } // last number first: the street number changes least
  const col = () => {
    const a = new Uint8Array(U);
    for (let i = 0; i < U; i++) a[i] = r.u();
    return a;
  };
  return {
    key,
    day,
    from,
    units: U,
    streets,
    postcodes,
    quarters,
    templates,
    raws,
    street,
    template,
    num: Uint32Array.from(num),
    numStart,
    tech: col(),
    quarter: col(),
    postcode: col(),
    kind: col(),
    raw: col(),
  };
}
const unpack = async (bytes) =>
  globalThis.DecompressionStream
    ? new Response(
        new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")),
      ).arrayBuffer()
    : (await import("./inflate.js")).inflate(bytes); // Safari before 16.4 can't do it itself
// buffer: the bytes of `blocks` (neighbours, from readMap) -> one block, or several joined into one with shared lists of streets and so on. Throws if they aren't the blocks the map file means.
export async function readDetails(buffer, { key, date, blocks }) {
  const all = new Uint8Array(buffer),
    parts = await Promise.all(
      blocks.map(async (b) => {
        const d = readBlock(await unpack(all.subarray(b.at - blocks[0].at, b.at - blocks[0].at + b.size)));
        if (d.key !== key || d.from !== b.from || d.units !== b.to - b.from || toDate(d.day) !== date)
          throw new Error("Details and map file don't match");
        return d;
      }),
    );
  if (parts.length === 1) return parts[0];
  const U = parts.reduce((a, d) => a + d.units, 0),
    out = {
      key,
      day: parts[0].day,
      from: parts[0].from,
      units: U,
      street: new Uint16Array(U),
      numStart: new Uint32Array(U + 1),
      num: new Uint32Array(parts.reduce((a, d) => a + d.num.length, 0)),
    };
  for (const [list, col] of [
    ["streets", "street"],
    ["templates", "template"],
    ["postcodes", "postcode"],
    ["quarters", "quarter"],
    ["raws", "raw"],
  ]) {
    const ids = new Map(),
      all = (out[list] = []),
      c = (out[col] = new Uint16Array(U));
    let i = 0;
    for (const d of parts) {
      const to = d[list].map((v) => {
        const k = String(v);
        if (!ids.has(k)) ids.set(k, all.push(v) - 1);
        return ids.get(k);
      });
      for (const v of d[col]) c[i++] = to[v];
    }
  }
  for (const col of ["tech", "kind"]) {
    const c = (out[col] = new Uint8Array(U));
    let i = 0;
    for (const d of parts) {
      c.set(d[col], i);
      i += d.units;
    }
  }
  let i = 0,
    n = 0;
  for (const d of parts) {
    out.num.set(d.num, n);
    for (let j = 1; j <= d.units; j++) out.numStart[++i] = n + d.numStart[j];
    n += d.num.length;
  }
  return out;
}
// "UNIT 3, 12" for the block's i-th unit
export function rawNumber(d, i) {
  let j = d.numStart[i];
  return d.templates[d.template[i]].replace(/#/g, () => d.num[j++]);
}
// l/<pack>.bin (NBN location IDs, 5 bytes a unit and nothing else, suburb after suburb in the map file's order) -> Uint8Array
export const readIds = (buffer) => new Uint8Array(buffer);
export function idAt(ids, i) {
  let v = 0;
  for (let b = 4; b >= 0; b--) v = v * 256 + ids[i * 5 + b];
  return v ? "LOC" + String(v).padStart(12, "0") : null;
}
// t/<suburb>.bin (address by address history) -> {days, table, groups: [{at, from, to, units}], moved: [{unit, targets: [[snapshot, "Mar 2028"], ...]}]}
//   A group is every unit that went from one code to another (rows of `table`, as above) at snapshot `at`; NOT_RECORDED as `from` means the address first appears there.
export function readTimeline(buffer) {
  const r = new Reader(buffer),
    days = [];
  let d = 0;
  for (let n = r.u(); n--;) days.push((d += r.u()));
  const table = readTable(r);
  const groups = [];
  let at = 0;
  for (let n = r.u(); n--;) {
    at += r.u();
    const from = r.byte(),
      to = r.byte(),
      units = new Uint32Array(r.u());
    let u = 0;
    for (let i = 0; i < units.length; i++) units[i] = u += r.u();
    groups.push({ at, from, to, units });
  }
  const names = r.list(),
    moved = [];
  let u = 0;
  for (let n = r.u(); n--;) {
    u += r.u();
    const targets = [];
    let s = 0;
    for (let m = r.u(); m--;) {
      s += r.u();
      targets.push([s, names[r.u()]]);
    }
    moved.push({ unit: u, targets });
  }
  return { days, table, groups, moved };
}
// past/<pack>.bin (address by address history; past.js answers questions about it) -> [{key, date (the map file it belongs to), units, days, table, quarters, start, at, value, story}]
//   Addresses that went through the same changes share a "story": story[unit] = s, and its changes are j = start[s] .. start[s+1]-1, oldest first. At check at[j] the address became
//   table[value[j] / 2] (even: [KINDS index, TECHS index, CLASSIC index as combine() gives it]) or got the target date quarters[value[j] >> 1] (odd). The first change is the oldest record.
export function readPast(buffer) {
  const r = new Reader(buffer, PAST_VERSION),
    out = [];
  for (let left = r.u(); left--;) {
    const key = r.s(),
      date = toDate(r.u()),
      units = r.u(),
      days = [];
    let d = 0;
    for (let n = r.u(); n--;) days.push((d += r.u()));
    const table = readTable(r),
      quarters = r.list(),
      S = r.u(),
      start = new Uint32Array(S + 1),
      at = [],
      value = [];
    for (let s = 0; s < S; s++) {
      let i = 0;
      for (let n = r.u(); n--;) {
        at.push((i += r.u()));
        value.push(r.u());
      }
      start[s + 1] = at.length;
    }
    const story = new Uint16Array(units);
    for (let u = 0; u < units;) {
      const v = r.u(),
        n = v & 1 ? r.u() + 2 : 1;
      story.fill(v >> 1, u, u + n);
      u += n;
    }
    out.push({
      key,
      date,
      units,
      days,
      table,
      quarters,
      start,
      at: Uint8Array.from(at),
      value: Uint16Array.from(value),
      story,
    });
  }
  return out;
}
// h/<pack>.bin (technology totals every 4 weeks) -> [{key, points: [[day, [counts in TECHS order]], ...]}]
export function readTotals(buffer) {
  const r = new Reader(buffer),
    days = [];
  let d = 0;
  for (let n = r.u(); n--;) days.push((d += r.u()));
  const out = [],
    M = Math.ceil(days.length / 8);
  for (let left = r.u(); left--;) {
    const key = r.s(),
      mask = r.bytes(M),
      have = days.map((_, i) => i).filter((i) => (mask[i >> 3] >> (i & 7)) & 1),
      points = have.map((i) => [days[i], new Array(8).fill(0)]);
    for (let t = 0; t < 8; t++) {
      let v = 0;
      for (const p of points) p[1][t] = v += r.z();
    }
    out.push({ key, points });
  }
  return out;
}
// index.bin -> {date, list: [{key, name, state, slug, postcode, lon, lat, bbox, boxes, total, yes, pack, timeline, manyPostcodes}]}
//   For search and for knowing which files a view needs. bbox is rounded outwards by up to 200 m; yes = percent that have fibre or can order it.
//   boxes = the same as [bbox], or a few smaller boxes when a name's addresses are far apart.
export function readIndex(buffer) {
  const r = new Reader(buffer),
    date = toDate(r.u()),
    list = [],
    states = r.list(),
    sizes = states.map(() => r.u()),
    names = r.list();
  let i = 0;
  states.forEach((state, s) => {
    for (let n = sizes[s]; n--; i++) {
      const name = names[i],
        slug = name.toLowerCase().replace(/ /g, "-");
      list.push({ key: state + "/" + slug, name, state, slug });
    }
  });
  const each = (f) => {
    for (const o of list) f(o);
  };
  let v = 0,
    x = 0,
    y = 0;
  let last = null;
  each((o) => {
    o.postcode = String((v += r.z())).padStart(4, "0");
    if (o.name === last?.name && o.state === last.state) {
      o.slug += "-" + o.postcode; // another place of the same name, like the second Summer Hill in NSW: the first one is the biggest
      o.key = o.state + "/" + o.slug;
    } else last = o;
  });
  each((o) => {
    o.lon = (x += r.z()) / 500;
    o.lat = (y += r.z()) / 500;
  });
  each((o) => {
    const a = Math.round(o.lon * 500),
      b = Math.round(o.lat * 500);
    o.bbox = [(a - r.u()) / 500, (b - r.u()) / 500, (a + r.u()) / 500, (b + r.u()) / 500];
  });
  each((o) => (o.total = r.u()));
  each((o) => (o.yes = r.byte()));
  each((o) => {
    const f = r.byte();
    o.timeline = !!(f & 1);
    o.manyPostcodes = !!(f & 2);
    o.boxes = f & 4 ? null : [o.bbox];
  });
  list.forEach((o, j) => (o.pack = list[j - r.z()].key));
  each((o) => {
    if (o.boxes) return;
    const a = Math.round(o.lon * 500),
      b = Math.round(o.lat * 500);
    o.boxes = Array.from({ length: r.u() }, () => {
      const w = a + r.z(),
        s = b + r.z();
      return [w / 500, s / 500, (w + r.u()) / 500, (s + r.u()) / 500];
    });
  });
  // Added by scripts/version.mjs: the version in each file group's name
  if (r.i < r.b.length) {
    const versions = new Map();
    for (const o of list)
      if (o.pack === o.key)
        versions.set(o.key, Array.from(r.bytes(4), (x) => x.toString(16).padStart(2, "0")).join(""));
    each((o) => (o.version = versions.get(o.pack)));
  }
  return { date, list };
}
// counts.bin (exact addresses per status and the data date for every suburb, for comparing suburbs) -> [{counts, date}] in index order
export function readCounts(buffer) {
  const r = new Reader(buffer),
    out = Array.from({ length: r.u() }, () => ({ counts: new Array(11).fill(0) }));
  let v = 0;
  for (let k = 0; k < 11; k++) for (const o of out) o.counts[k] = r.u();
  for (const o of out) o.date = toDate((v += r.z()));
  return out;
}
// shares.bin (for the zoomed out map in time mode) -> {days, share: Uint8Array[suburb * days]} percent that had fibre or could order it (as `yes` in index.bin) + 1, 0 = no data. Before a suburb's first check it has the first check's value
export function readShares(buffer) {
  const r = new Reader(buffer),
    days = [];
  let d = 0;
  for (let n = r.u(); n--;) days.push((d += r.u()));
  const share = r.bytes(r.u() * days.length);
  for (let i = 0; i < share.length; i++) if (i % days.length) share[i] += share[i - 1];
  return { days, share };
}
// a/<cell>.bin (rough suburb areas) -> [{key, polygons: [[ring, hole, ...], ...]}], rings as [lon, lat]
export function readAreas(buffer) {
  const r = new Reader(buffer),
    S = r.u() / 1e6,
    T = r.u() / 1e6,
    ox = r.z(),
    oy = r.z(),
    out = [];
  for (let left = r.u(); left--;) {
    const key = r.s(),
      polygons = [];
    for (let n = r.u(); n--;) {
      const ring = [],
        h = r.byte();
      let x = ox,
        y = oy;
      for (let m = r.u(); m--;) {
        x += r.z();
        y += r.z();
        ring.push([(x * S) / 2, (y * T) / 2]);
      }
      ring.push(ring[0]);
      if (h) polygons.at(-1).push(ring);
      else polygons.push([ring]);
    }
    out.push({ key, polygons });
  }
  return out;
}
