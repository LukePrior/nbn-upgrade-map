// The written part of a region's page. Every sentence is left out unless it says something about that region.
import { zones, history, type Area, type Facts, type Suburb, facts } from "./data.ts";
import { byRow, quarterOrder, share, STATES, sum, unsure } from "./facts.js";
import { fmt, lead, month, pct, quarter } from "./words.js";

const SMALL = 500; // suburbs too small to be called the furthest along
export const countsOf = (list: Suburb[]) =>
  list.reduce((all, s) => all.map((n, i) => n + s.counts[i]), new Array<number>(11).fill(0));

/** Share that had fibre or could order it at the first check that covers the whole region: {date, share}. */
export function before(a: Area) {
  const column = { area: 0, region: 1, city: 2, state: 3 }[a.level];
  const mine = zones.areas
    .map((row, k) => ({ row, k }))
    .filter(({ row, k }) => (column ? row[column] === a.id : k === a.id));
  const run = mine.map(() => new Array<number>(11).fill(0));
  const on = mine.map(() => false);
  for (let i = 0; i < history.dates.length; i++) {
    mine.forEach(({ k }, m) => {
      const d = history.status[k]?.[i];
      if (d) {
        on[m] = true;
        d.forEach((n, x) => (run[m][x] += n));
      }
    });
    if (on.every(Boolean)) {
      const total = run.reduce((all, r) => all.map((n, x) => n + r[x]), new Array<number>(11).fill(0));
      return { date: history.dates[i], share: share(total) };
    }
  }
  return null;
}
export function targets(list: Suburb[]) {
  const all = new Map<string, number>();
  for (const s of list)
    for (const [q, n] of (facts[s.key] as Facts | undefined)?.quarters ?? [])
      all.set(q, (all.get(q) || 0) + n);
  return [...all].sort((a, b) => quarterOrder(a[0]) - quarterOrder(b[0]));
}
export const nameOf = (a: Area) => (a.level === "state" ? STATES[a.state as keyof typeof STATES] : a.name);

export function summary(a: Area, australia: number[], state: number[]) {
  const counts = countsOf(a.list);
  const [fibre, ready, coming] = byRow(counts);
  const total = sum(counts);
  const mine = share(counts);
  const out: string[] = [lead(a.name, counts)];
  const wider =
    a.level === "state"
      ? { name: "Australia", share: share(australia) }
      : { name: STATES[a.state as keyof typeof STATES], share: share(state) };
  const was = before(a);
  let s = `Together that's ${pct(mine)}, ${Math.abs(mine - wider.share) < 0.03 ? `about the same as ${wider.name} overall (${pct(wider.share)})` : `against ${pct(wider.share)} across ${wider.name}`}.`;
  if (was && mine - was.share > 0.02) s += ` It was ${pct(was.share)} in ${month(was.date)}.`;
  if (fibre + ready) out.push(s);
  const ranked = a.list
    .filter((x) => x.total >= SMALL && !unsure(x.counts))
    .sort((x, y) => share(y.counts) - share(x.counts) || y.total - x.total);
  if (ranked.length > 3) {
    const hi = ranked[0],
      lo = ranked[ranked.length - 1];
    if (share(hi.counts) - share(lo.counts) > 0.05)
      out.push(
        `Of its suburbs with at least ${SMALL} addresses, ${hi.name} is furthest along at ${pct(share(hi.counts))} and ${lo.name} has the least at ${pct(share(lo.counts))}.`,
      );
  }
  if (coming) {
    const top = targets(a.list).sort((x, y) => y[1] - x[1])[0];
    out.push(
      `NBN is building or planning fibre at ${fmt(coming)} more addresses.${top ? ` The most common target is ${quarter(top[0])}, for ${fmt(top[1])} of them.` : ""}`,
    );
  }
  return { counts, total, paragraphs: out };
}
export function box(list: Suburb[]) {
  // the same trimming as app.fit(), so the page opens on the view the map settles on
  const big = list.filter((s) => s.total > 50),
    l = big.length ? big : list,
    edge = 0.012;
  const x = l.map((s) => s.lon).sort((p, q) => p - q),
    y = l.map((s) => s.lat).sort((p, q) => p - q);
  const i = Math.floor(l.length * 0.02);
  return [x[i] - edge, y[i] - edge, x[x.length - 1 - i] + edge, y[y.length - 1 - i] + edge].map(
    (n) => +n.toFixed(4),
  );
}
