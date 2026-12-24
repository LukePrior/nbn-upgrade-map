// Step 5. Adds up the history:  node totals.mjs <data folder>
//   v3/regions.json   {dates, data, status}: data[area][date] = change from the date before by technology (TECH order), status the same by KINDS; 0 = no change, or the area hasn't started.
//                     Every suburb keeps its last known record between checks. An area starts once suburbs holding 95% of its addresses have been checked. Only today's addresses are counted, so the last date equals the map.
//   v3/shares.bin     percent that had fibre or could order it by suburb on the same dates, for the zoomed out map (the first check stands in for earlier dates)
import fs from "node:fs";
import * as F from "../src/engine/format.js";
import { series } from "../src/engine/past.js";
const V3 = process.argv[2] + "/v3",
  dir = V3 + "/past",
  STEP = 28;
const { list } = F.readIndex(fs.readFileSync(V3 + "/index.bin")),
  areas = JSON.parse(fs.readFileSync(V3 + "/areas.json")),
  at = new Map(list.map((s, i) => [s.key, i])),
  N = areas.areas.length,
  first = F.toDay("2023-06-05");
let last = 0;
const files = [...new Set(list.map((s) => s.pack))].filter((p) => fs.existsSync(`${dir}/${p}.bin`)),
  all = [];
for (const p of files)
  for (const h of F.readPast(fs.readFileSync(`${dir}/${p}.bin`))) {
    last = Math.max(last, h.days.at(-1));
    all.push({ key: h.key, area: areas.of[at.get(h.key)], days: h.days, units: h.units, s: series(h) });
  }
const days = [];
for (let d = first; d < last; d += STEP) days.push(d);
days.push(last);
const D = days.length,
  zero = (n) => Array.from({ length: N }, () => Array.from({ length: D }, () => new Array(n).fill(0))),
  tech = zero(8),
  status = zero(11),
  seen = Array.from({ length: N }, () => new Array(D).fill(0)),
  size = new Array(N).fill(0);
let none = 0;
for (const x of all) {
  if (!(x.area >= 0)) {
    none++;
    continue;
  }
  size[x.area] += x.units;
  let j = -1;
  days.forEach((d, i) => {
    while (j + 1 < x.days.length && x.days[j + 1] <= d) j++;
    if (j < 0) return;
    seen[x.area][i] += x.units;
    x.s.tech[j].forEach((n, k) => (tech[x.area][i][k] += n));
    x.s.status[j].forEach((n, k) => (status[x.area][i][k] += n));
  });
}
const started = (a, i) => size[a] && seen[a][i] >= 0.95 * size[a],
  keep = days.map((_, i) => i).filter((i) => tech.some((_, a) => started(a, i))),
  steps = (t) =>
    t.map((l, a) => {
      let was = new Array(l[0].length).fill(0);
      return keep.map((i) => {
        if (!started(a, i)) return 0;
        const c = l[i],
          d = c.map((n, k) => n - was[k]);
        was = c;
        return d.some(Boolean) ? d : 0;
      });
    });
const out = { dates: keep.map((i) => F.toDate(days[i])), data: steps(tech), status: steps(status) };
fs.writeFileSync(V3 + "/regions.json", JSON.stringify(out));
const bytes = [],
  u = (v) => {
    while (v > 127) {
      bytes.push((v % 128) | 128);
      v = Math.floor(v / 128);
    }
    bytes.push(v);
  },
  of = new Map(all.map((x) => [x.key, x]));
bytes.push(78, F.VERSION);
u(D);
days.reduce((v, d) => (u(d - v), d), 0);
u(list.length);
for (const s of list) {
  const x = of.get(s.key);
  let j = -1,
    was = 0;
  for (const d of days) {
    while (j + 1 < x.days.length && x.days[j + 1] <= d) j++;
    const t =
        x.s.status[
          Math.max(
            x.s.status.findIndex((l) => l.some(Boolean)),
            j,
          )
        ],
      n = t.reduce((a, b) => a + b, 0),
      v = n ? 1 + Math.round((100 * (t[0] + t[1])) / n) : 0;
    bytes.push((v - was) & 255);
    was = v;
  }
}
fs.writeFileSync(V3 + "/shares.bin", Uint8Array.from(bytes));
const back = F.readShares(new Uint8Array(bytes).buffer),
  D1 = back.days.length,
  off = list.filter((s, i) => back.share[i * D1 + D1 - 1] - 1 !== s.yes).length;
if (off || none)
  throw new Error(`${off} suburbs end on another share than the map shows, ${none} are in no area`);
console.log(all.length, "suburbs in", N, "areas on", out.dates.length, "dates");
