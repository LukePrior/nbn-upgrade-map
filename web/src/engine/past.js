// Past records, address by address. A history h comes from readPast in format.js (past/<pack>.bin, one entry a suburb); address numbers are the map file's own, as in unitsAt(), details() and select().
//   dateIndex(h, "2024-05-01")            which check applies on a date: the latest one up to then, or the first if the date is earlier than all of them
//   addressAt(h, 12, "2024-05-01")        {status, tech, target} or null (not in NBN's data yet). status = KINDS index, tech = TECHS index, target = "Jun 2027" or null
//   snapshot(h, "2024-05-01")             the same for every address at once: {status, tech, target}, typed arrays; 255 = not in the data yet, h.quarters[target] is the text ("" = none)
//   series(h, [3, 4, 9] or null for all)  {dates, status: [[11 numbers], ...], tech: [[8 numbers], ...], missing: [...]}: totals at every check for any set of addresses (missing = not in the data yet)
//   eachChange(h, i, j, (address, from, to) => {})   what differs between check i and check j, either way round; from and to are rows of h.table, or -1 for not in the data yet
//   eachRow(h, i, (address, row) => {})   every address at check i
//   story(h, 12)                          one address in the shape changes.js reads
// Between checks, and where a check missed an address, the last known record stands. Nothing here is a guess: a value only changes when NBN's data gave a new one.
import { toDate, toDay, NOT_RECORDED } from "./format.js";
export function dateIndex(h, date) {
  const day = typeof date === "number" ? date : toDay(date);
  let a = 0,
    b = h.days.length - 1;
  while (a < b) {
    const m = (a + b + 1) >> 1;
    if (h.days[m] <= day) a = m;
    else b = m - 1;
  }
  return a;
}
// The row (or quarter, with odd = 1) every story is at on check i, -1 = none yet
function valuesAt(h, i, odd, out = new Int16Array(h.start.length - 1)) {
  for (let s = 0; s < out.length; s++) {
    let v = -1;
    for (let j = h.start[s]; j < h.start[s + 1] && h.at[j] <= i; j++)
      if ((h.value[j] & 1) === odd) v = h.value[j] >> 1;
    out[s] = v;
  }
  return out;
}
export function rowOf(h, unit, i) {
  const s = h.story[unit];
  let v = -1;
  for (let j = h.start[s]; j < h.start[s + 1] && h.at[j] <= i; j++)
    if (!(h.value[j] & 1)) v = h.value[j] >> 1;
  return v;
}
export function addressAt(h, unit, date) {
  const i = dateIndex(h, date),
    s = h.story[unit],
    v = rowOf(h, unit, i);
  if (v < 0) return null;
  let q = 0;
  for (let j = h.start[s]; j < h.start[s + 1] && h.at[j] <= i; j++) if (h.value[j] & 1) q = h.value[j] >> 1;
  return { status: h.table[v][0], tech: h.table[v][1], target: h.quarters[q] || null };
}
export function snapshot(
  h,
  date,
  out = { status: new Uint8Array(h.units), tech: new Uint8Array(h.units), target: new Uint8Array(h.units) },
) {
  const i = dateIndex(h, date),
    rows = valuesAt(h, i, 0),
    quarters = valuesAt(h, i, 1),
    n = rows.length,
    status = new Uint8Array(n),
    tech = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    const r = h.table[rows[s]];
    status[s] = r ? r[0] : NOT_RECORDED;
    tech[s] = r ? r[1] : NOT_RECORDED;
    if (quarters[s] < 0) quarters[s] = 0;
  }
  for (let u = 0; u < h.units; u++) {
    const s = h.story[u];
    out.status[u] = status[s];
    out.tech[u] = tech[s];
    out.target[u] = quarters[s];
  }
  return out;
}
export function series(h, units = null) {
  const many = new Uint32Array(h.start.length - 1),
    D = h.days.length,
    status = Array.from({ length: D }, () => new Array(11).fill(0)),
    tech = Array.from({ length: D }, () => new Array(8).fill(0)),
    missing = new Array(D).fill(0);
  let total = 0;
  if (units)
    for (const u of units) {
      many[h.story[u]]++;
      total++;
    }
  else {
    for (let u = 0; u < h.units; u++) many[h.story[u]]++;
    total = h.units;
  }
  for (let s = 0; s < many.length; s++) {
    const n = many[s];
    if (!n) continue;
    let was = null;
    for (let j = h.start[s]; j < h.start[s + 1]; j++) {
      if (h.value[j] & 1) continue;
      const r = h.table[h.value[j] >> 1],
        i = h.at[j];
      if (was) {
        status[i][was[0]] -= n;
        tech[i][was[1]] -= n;
      } else missing[i] -= n;
      status[i][r[0]] += n;
      tech[i][r[1]] += n;
      was = r;
    }
  } // changes at each check...
  missing[0] += total;
  for (let i = 1; i < D; i++) {
    for (let k = 0; k < 11; k++) status[i][k] += status[i - 1][k];
    for (let k = 0; k < 8; k++) tech[i][k] += tech[i - 1][k];
    missing[i] += missing[i - 1];
  } // ...added up
  return { dates: h.days.map(toDate), status, tech, missing };
}
export function eachChange(h, i, j, f) {
  const a = valuesAt(h, i, 0),
    b = valuesAt(h, j, 0),
    { story } = h;
  for (let u = 0; u < h.units; u++) {
    const s = story[u];
    if (a[s] !== b[s]) f(u, a[s], b[s]);
  }
}
export function eachRow(h, i, f) {
  const a = valuesAt(h, i, 0);
  for (let u = 0; u < h.units; u++) f(u, a[h.story[u]]);
}
export function story(h, unit) {
  const s = h.story[unit],
    groups = [],
    targets = [],
    units = [unit];
  let was = NOT_RECORDED;
  for (let j = h.start[s]; j < h.start[s + 1]; j++) {
    const at = h.at[j],
      v = h.value[j] >> 1;
    if (h.value[j] & 1) targets.push([at, h.quarters[v]]);
    else {
      if (at) groups.push({ at, from: was, to: v, units });
      was = v;
    }
  }
  return { days: h.days, table: h.table, groups, moved: targets.length ? [{ unit, targets }] : [] };
}
