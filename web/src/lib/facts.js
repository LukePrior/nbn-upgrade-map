// Turns counts into the facts a suburb page states. Used by the page generator (Node) and by the browser, so both say the same thing.
export const ROW_OF = [0, 1, 2, 2, 3, 4, 4, 4, 4, 4, 5]; // KINDS index -> fibre, ready, coming, apartment, none, unknown (same as MODES.fibre.to)
export const STATES = {
  NSW: "New South Wales",
  VIC: "Victoria",
  QLD: "Queensland",
  SA: "South Australia",
  WA: "Western Australia",
  TAS: "Tasmania",
  NT: "Northern Territory",
  ACT: "Australian Capital Territory",
  OT: "Other territories",
};
export const MIN_PAGE = 200; // suburbs with fewer addresses work on the map but don't get their own page
export const sum = (list) => list.reduce((a, b) => a + b, 0);
export const byRow = (counts) =>
  counts.reduce((out, n, k) => ((out[ROW_OF[k]] += n), out), [0, 0, 0, 0, 0, 0]);
export const share = (counts) => {
  const t = sum(counts);
  return t ? (counts[0] + counts[1]) / t : 0;
}; // has fibre or can order it
// NBN gives no details for so many of them that the share would mislead: over 30%, and more than have or can order fibre. Takes counts by kind or by row: unknown is last in both
export const unsure = (counts) => counts.at(-1) > 0.3 * sum(counts) && counts.at(-1) > counts[0] + counts[1];
export const quarterOrder = (q) => {
  const [m, y] = q.split(" ");
  return +y * 4 + ["Mar", "Jun", "Sep", "Dec"].indexOf(m);
};

// Suburb-wide sums from a list of {kind, tech (TECHS index), quarter, street}
export function tally(addresses) {
  const streets = new Map(),
    quarters = new Map(),
    noneBy = new Array(8).fill(0),
    techs = new Array(8).fill(0);
  let undated = 0;
  for (const a of addresses) {
    const row = ROW_OF[a.kind];
    let s = streets.get(a.street);
    if (!s) streets.set(a.street, (s = [0, 0, 0, 0, 0, 0]));
    s[row]++;
    techs[a.tech]++;
    if (row === 2) a.quarter ? quarters.set(a.quarter, (quarters.get(a.quarter) || 0) + 1) : undated++;
    if (row === 4) noneBy[a.tech]++;
  }
  return {
    streets: [...streets]
      .map(([name, rows]) => ({ name, rows, total: sum(rows) }))
      .filter((s) => s.name)
      .sort((a, b) => b.total - a.total || (a.name < b.name ? -1 : 1)),
    quarters: [...quarters].sort((a, b) => quarterOrder(a[0]) - quarterOrder(b[0])),
    undated,
    noneBy,
    techs,
  };
}

// National, state and nearby figures for one suburb. list = every suburb: {key, name, state, lon, lat, boxes, counts, total}
export function aggregate(list) {
  /** @type {Record<string, { counts: number[], shares: number[] }>} */
  const states = {};
  const all = new Array(11).fill(0);
  for (const s of list) {
    const t = (states[s.state] ??= { counts: new Array(11).fill(0), shares: [] });
    s.counts.forEach((n, k) => {
      t.counts[k] += n;
      all[k] += n;
    });
    if (s.total >= MIN_PAGE) t.shares.push(share(s.counts));
  }
  for (const t of Object.values(states)) t.shares.sort((a, b) => a - b);
  return { all, states };
}
const KM = 111.2,
  gap = (a0, a1, b0, b1) => Math.max(0, b0 - a1, a0 - b1);
export function near(list, me, n = 8) {
  const k = Math.cos((me.lat * Math.PI) / 180),
    far = (s) => {
      let d = Infinity;
      for (const p of me.boxes)
        for (const q of s.boxes)
          d = Math.min(d, Math.hypot(gap(p[0], p[2], q[0], q[2]) * k, gap(p[1], p[3], q[1], q[3])) * KM);
      return d;
    },
    mid = (s) => Math.hypot((s.lon - me.lon) * k, s.lat - me.lat) * KM;
  return list
    .filter(
      (s) =>
        s.key !== me.key &&
        s.total >= MIN_PAGE &&
        Math.abs(s.lat - me.lat) < 1.5 &&
        Math.abs(s.lon - me.lon) < 2,
    )
    .map((s) => ({ s, d: far(s) * 3 + mid(s) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map(({ s }) => {
      const a = (Math.atan2((s.lon - me.lon) * k, s.lat - me.lat) * 180) / Math.PI;
      return {
        key: s.key,
        name: s.name,
        state: s.state,
        total: s.total,
        counts: s.counts,
        way: ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round((a + 360) / 45) % 8],
      };
    });
}
export function placeOf(list, sums, me) {
  const st = sums.states[me.state],
    mine = share(me.counts),
    lower = st.shares.filter((v) => v < mine).length;
  return {
    near: near(list, me),
    state: st.counts,
    all: sums.all,
    ahead: st.shares.length > 20 && me.total >= MIN_PAGE ? lower / st.shares.length : null,
    spread:
      Math.max(...me.boxes.map((b) => b[2])) - Math.min(...me.boxes.map((b) => b[0])) > 0.6 &&
      me.boxes.length > 1,
  };
}

// 4-weekly technology totals. Some checks were half finished when they were counted; those would show as sudden dips, so they are left out.
export function cleanHistory(points) {
  const t = points.map((p) => sum(p[1]));
  return points.filter((p, i) => {
    const before = Math.max(0, ...t.slice(Math.max(0, i - 3), i)),
      after = Math.max(0, ...t.slice(i + 1, i + 4));
    return t[i] && !((!i || t[i] < 0.9 * before || i < 3) && i < t.length - 1 && t[i] < 0.9 * after);
  });
}
