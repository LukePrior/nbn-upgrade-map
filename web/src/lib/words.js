// Numbers, dates and sentences.
import { byRow, share, sum, unsure, STATES } from "./facts.js";
export const fmt = (n) => n.toLocaleString("en-AU");
export const pct = (p) =>
  p > 0 && p < 0.01 ? "under 1%" : p > 0.99 && p < 1 ? "over 99%" : Math.round(p * 100) + "%";
export const shortPct = (p) =>
  p > 0 && p < 0.01 ? "<1%" : p > 0.99 && p < 1 ? ">99%" : Math.round(p * 100) + "%";
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
export const date = (d) => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
export const month = (d) => `${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
export const shortMonth = (d) => `${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)} ${d.slice(0, 4)}`;
export const quarter = (q) =>
  q.replace(
    /^(\w+) /,
    (m, k) =>
      ({ Mar: "January–March", Jun: "April–June", Sep: "July–September", Dec: "October–December" })[k] + " ",
  );
const Q = { Mar: "Jan–Mar", Jun: "Apr–Jun", Sep: "Jul–Sep", Dec: "Oct–Dec" };
export const shortQuarter = (q) => q.replace(/^\w+/, (m) => Q[m] || m);
export const passed = (q, date) => {
  const [m, y] = q.split(" "),
    last = { Mar: "03-31", Jun: "06-30", Sep: "09-30", Dec: "12-31" }[m];
  return !!last && `${y}-${last}` < date;
}; // a target quarter that had ended when NBN was last asked
export const shortDate = (d) => `${+d.slice(8)} ${shortMonth(d)}`;
export const street = (s) => s.replace(/\bO'([a-z])/g, (m, c) => "O'" + c.toUpperCase());
export const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const many = (n, one, more) => `${fmt(n)} ${n === 1 ? one : more}`;
const TECH = [
  "full fibre",
  "HFC cable",
  "fibre to the curb",
  "fibre to the node",
  "fibre to the building",
  "fixed wireless",
  "satellite",
  "an unlisted technology",
];

// The headline, in the page and in the app: [figure, what it says, what it's out of if that has to be said]
export const headline = (counts, past) => {
  const n = counts.at(-1);
  return unsure(counts)
    ? [
        fmt(n),
        `${past ? "had" : n === 1 ? "has" : "have"} no details from NBN`,
        `of ${many(sum(counts), "address", "addresses")} `,
      ]
    : [pct(share(counts)), past ? "had or could order fibre" : "have or can order fibre", ""];
};
// One line under the suburb's name
export function lead(name, counts) {
  const [fibre, ready] = byRow(counts),
    total = sum(counts),
    is = (n) => (n === 1 ? "has" : "have");
  if (!total) return "";
  if (unsure(counts)) {
    const [n, says, of] = headline(counts);
    return `${n} ${of}${says}.${fibre ? ` ${fmt(fibre)} ${is(fibre)} fibre${ready ? `, and ${fmt(ready)} can order it now` : ""}.` : ready ? ` ${fmt(ready)} can order fibre now.` : ""}`;
  }
  if (fibre === total) return `All ${fmt(total)} addresses have fibre.`;
  if (!fibre && !ready) return `None of the ${fmt(total)} addresses has fibre or can order it yet.`;
  const p = pct(fibre / total);
  return `${p[0].toUpperCase() + p.slice(1)} of ${fmt(total)} addresses ${fibre / total > 0.02 || fibre !== 1 ? "have" : "has"} fibre${ready ? `, and ${ready / total >= 0.01 ? pct(ready / total) : many(ready, "more", "more")} can order it now` : ""}.`;
}
// The rest of the summary. Every sentence is left out unless it says something about this suburb.
export function summary(f) {
  const [fibre, ready, coming, apartment, none, unknown] = byRow(f.counts),
    total = sum(f.counts),
    mine = share(f.counts),
    out = [],
    theirs = share(f.state);
  const nearby = f.near
      .filter((s) => !unsure(s.counts))
      .map((s) => ({ ...s, p: share(s.counts) }))
      .sort((a, b) => b.p - a.p),
    hi = nearby[0],
    lo = nearby.at(-1);
  let s = unsure(f.counts)
    ? ""
    : !mine
      ? theirs
        ? `Across ${STATES[f.st]} it's ${pct(theirs)}.`
        : ""
      : `${pct(mine)[0].toUpperCase() + pct(mine).slice(1)} have it or can order it, ${Math.abs(mine - theirs) < 0.03 ? `about the same as ${STATES[f.st]} overall (${pct(theirs)})` : `against ${pct(theirs)} across ${STATES[f.st]}`}.`;
  if (nearby.length > 2 && hi.p - lo.p > 0.05)
    s += ` Of the suburbs around it, ${hi.name} is furthest along at ${pct(hi.p)} and ${lo.name} has the least at ${pct(lo.p)}.`;
  if (s) out.push(s.trim());
  if (coming) {
    const top = [...f.quarters].sort((a, b) => b[1] - a[1])[0];
    out.push(
      `NBN is building or planning fibre at ${many(coming, "address", "addresses")}.` +
        (top
          ? ` ${top[1] === coming ? (coming === 1 ? "Its target is" : "The target for all of them is") : `The most common target, for ${fmt(top[1])} of them, is`} ${quarter(top[0])}.`
          : " It hasn't given target dates."),
    );
  } else if (none + apartment && !unsure(f.counts))
    out.push("NBN doesn't list any planned fibre builds here.");
  if (apartment)
    out.push(
      `${many(apartment, "address is", "addresses are")} in apartment buildings or complexes that have to apply before anything is scheduled.`,
    );
  if (none) {
    const top = f.noneBy.indexOf(Math.max(...f.noneBy)),
      p = f.noneBy[top] / none;
    out.push(
      `No fibre is planned yet for ${fmt(none)} (${pct(none / total)})${top < 7 && p > 0.5 ? `, ${p === 1 ? "all" : p > 0.95 ? "nearly all" : "most"} of ${none === 1 ? "it" : "them"} on ${TECH[top]}` : ""}.`,
    );
  }
  if (unknown / total > 0.03 && !unsure(f.counts))
    out.push(`NBN hasn't told us what ${fmt(unknown)} addresses use.`);
  return out;
}
export function description(f) {
  const [fibre, ready, coming] = byRow(f.counts),
    total = sum(f.counts);
  if (unsure(f.counts))
    return `${f.name} ${f.st} ${f.postcode}: ${lead(f.name, f.counts)} See each address, target dates and changes since 2023.`;
  return `${fmt(fibre)} of ${fmt(total)} addresses in ${f.name} ${f.st} ${f.postcode} have NBN fibre${ready ? `, ${fmt(ready)} can order it` : ""}${coming ? ` and ${fmt(coming)} ${coming === 1 ? "is" : "are"} planned` : ""}. See each address, target dates and changes since 2023.`;
}
export const title = (f) => `${f.name} ${f.st} ${f.postcode} NBN map: fibre rollout and upgrades`;
