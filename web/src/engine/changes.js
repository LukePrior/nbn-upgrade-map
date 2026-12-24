// Turns one address's records into a timeline people can read: every change of connection, upgrade status and target date.
// timeline(timeline file, unit number, today's row) -> newest first: [{date, after (the check before it, so it happened between the two), first (true for the oldest record), lines: ["..."],
//   changes: [{what: "status" | "tech" | "target", from, to}]}]
import { NOT_RECORDED, toDate } from "./format.js";
const NAMES = [
  "full fibre (FTTP)",
  "cable (HFC)",
  "fibre to the curb (FTTC)",
  "fibre to the node (FTTN)",
  "fibre to the building (FTTB)",
  "fixed wireless",
  "satellite",
  null,
]; // TECHS order
const STATUS = {
  1: "Fibre became available to order",
  2: "Fibre being built, or just finished",
  3: "Fibre upgrade planned",
  4: "Building can apply for fibre",
};
const MONTHS = { Mar: "Jan–Mar", Jun: "Apr–Jun", Sep: "Jul–Sep", Dec: "Oct–Dec" };
const quarter = (q) => {
    const [m, y] = q.split(" ");
    return MONTHS[m] ? `${MONTHS[m]} ${y}` : q;
  },
  order = (q) => {
    const [m, y] = q.split(" ");
    return +y * 12 + ["Mar", "Jun", "Sep", "Dec"].indexOf(m) * 3;
  };
// On this day NBN dropped its in-between records ("FTTN_CT": fibre, still shown as the old connection). About 337,000 homes went from
// "can order" to "connected" at once, so for them the date says when NBN's records changed, not when fibre was put in.
const CLEANUP = "2026-11-13";
function entries(t, unit) {
  const steps = new Map(),
    at = (i) => {
      if (!steps.has(i)) steps.set(i, {});
      return steps.get(i);
    };
  let start = null;
  for (const g of t.groups)
    if (g.units.includes(unit)) {
      if (g.to === NOT_RECORDED) continue;
      const to = t.table[g.to],
        from = g.from === NOT_RECORDED ? null : t.table[g.from];
      if (!start) start = from ? { i: 0, row: from } : { i: g.at, row: to };
      if (from && (from[0] !== to[0] || from[1] !== to[1])) at(g.at).row = [from, to];
    }
  const targets = t.moved.find((m) => m.unit === unit)?.targets || [];
  targets.forEach(([i, q], n) => (at(i).target = [n ? targets[n - 1][1] : null, q]));
  return { start, steps: [...steps].sort((a, b) => a[0] - b[0]) };
}
export function timeline(t, unit, now) {
  // now = the address's row today, for homes that never changed
  const { start, steps } = entries(t, unit),
    first = start || { i: 0, row: now },
    out = [],
    day = (i) => toDate(t.days[i]);
  let kind = first.row[0];
  const firstTarget = steps.find(([i, s]) => i === first.i && s.target)?.[1].target[1];
  const opening = [NAMES[first.row[1]] ? "Connected by " + NAMES[first.row[1]] : "Connection type not given"];
  if (first.row[0] === 0 && first.row[1] !== 0) opening.push("Fibre connected");
  else if (first.row[0] === 1) opening.push("Fibre could already be ordered");
  else if (STATUS[first.row[0]]) opening.push(STATUS[first.row[0]]);
  if (firstTarget && first.row[0] > 1) opening.push("Target: " + quarter(firstTarget));
  out.push({ date: day(first.i), after: null, first: true, lines: opening, changes: [] });
  for (const [i, s] of steps) {
    const lines = [],
      changes = [];
    if (s.row) {
      const [a, b] = s.row;
      kind = b[0];
      const tech = a[1] !== b[1],
        status = a[0] !== b[0];
      const relisted =
        tech && status && a[0] === 1 && b[0] === 0 && day(i - 1) < CLEANUP && day(i) >= CLEANUP;
      if (relisted) {
        changes.push({ what: "tech", from: a[1], to: b[1] }, { what: "status", from: a[0], to: b[0] });
        lines.push(
          "NBN now lists fibre as connected" + (NAMES[a[1]] ? `. Before this it listed ${NAMES[a[1]]}` : ""),
        );
      } else if (tech) {
        changes.push({ what: "tech", from: a[1], to: b[1] });
        lines.push(
          b[1] === 0
            ? "Fibre connected" + (NAMES[a[1]] ? `, replacing ${NAMES[a[1]]}` : "")
            : !NAMES[b[1]]
              ? "Connection type no longer given"
              : NAMES[a[1]]
                ? `Connection changed from ${NAMES[a[1]]} to ${NAMES[b[1]]}`
                : "Connected by " + NAMES[b[1]],
        );
      }
      if (status && !relisted) {
        changes.push({ what: "status", from: a[0], to: b[0] });
        if (b[0] === 0) {
          if (!tech || b[1] !== 0) lines.push("Fibre connected");
        } else if (STATUS[b[0]])
          lines.push(
            a[0] === 1 && b[0] > 1 ? "Fibre can no longer be ordered. " + STATUS[b[0]] : STATUS[b[0]],
          );
        else if (a[0] === 0 && !tech) lines.push("Fibre no longer listed as connected");
        else if (a[0] >= 1 && a[0] <= 4) lines.push("Fibre upgrade no longer listed");
      }
    }
    if (s.target && i !== first.i && kind > 1) {
      const [a, b] = s.target;
      changes.push({ what: "target", from: a, to: b });
      lines.push(
        !a
          ? "Target: " + quarter(b)
          : `Target ${order(b) < order(a) ? "brought forward" : "pushed back"} to ${quarter(b)} (was ${quarter(a)})`,
      );
    }
    if (lines.length) out.push({ date: day(i), after: i ? day(i - 1) : null, first: false, lines, changes });
  }
  return out.reverse();
}
