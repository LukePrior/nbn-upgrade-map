// The card for one address or one building. Loaded once the first view is up, or on the first tap.
import { STATUS } from "../engine/modes.js";
import { h, fmt, day, homes, sum, swatch } from "./util.js";
import { bar, drawer, quarterName } from "./panel.js";
import { headline } from "../lib/words.js";
import { KINDS, TECH_NAMES, NBN_CHECK_URL } from "../core.js";
import { MODES } from "../engine/engine.js";
const F = STATUS,
  QUARTER = {
    Mar: ["January to March", 3],
    Jun: ["April to June", 6],
    Sep: ["July to September", 9],
    Dec: ["October to December", 12],
  },
  BRIEF = { Mar: "Jan–Mar", Jun: "Apr–Jun", Sep: "Jul–Sep", Dec: "Oct–Dec" };
const quarterShort = (q) => {
    const [m, y] = q.split(" ");
    return BRIEF[m] ? `${BRIEF[m]} ${y}` : q;
  },
  quarterPast = (q) => {
    const [m, y] = q.split(" ");
    return QUARTER[m] && Date.UTC(+y, QUARTER[m][1], 1) < Date.now();
  },
  quarterOrder = (q) => {
    const [m, y] = q.split(" ");
    return +y * 12 + (QUARTER[m]?.[1] || 0);
  };
const TILE = {
    fibre: "Has fibre",
    ready: "Can order",
    building: "Coming",
    planned: "Coming",
    apartment: "Can apply",
    unknown: "Don't know",
  },
  rowId = (kind) => F.rows[F.to[kind]].id;

// What today's connection means in practice, for someone who doesn't know the names. Speeds are what NBN sells on each type, not what a home gets.
const GOOD = {
  HFC: "Cable can take most of the same fast plans as full fibre.",
  FTTC: "Plans top out at about 100 Mbps.",
  FTTN: "Plans top out at about 100 Mbps, and homes far from the street cabinet can get much less.",
  FTTB: "Plans top out at about 100 Mbps.",
  WIRELESS: "Speed depends on the signal and how busy the tower is.",
  SATELLITE: "It's slower than other types, with a delay on calls.",
};
// What NBN's data says about one address, in plain words. The facts are the same as core.js answer(), without assuming the reader lives there.
// "Fibre coming" with its date, or saying there isn't one. Homes being built almost never have a date, but are the furthest along.
export const comingWhen = (a) =>
  a.kind === 2
    ? ", being built"
    : a.kind !== 3
      ? ""
      : !a.quarter
        ? ", no date yet"
        : quarterPast(a.quarter)
          ? ", target date passed"
          : `, ${quarterName(a.quarter)}`;
// Some addresses have no NBN record of their own, and the updater fills in what is around them (code/main.py)
const BORROWED = {
  nearby: "NBN has no record for this exact address, so this is what its nearest neighbours all have. ",
  building: "NBN's record here is for the building or another unit in it. ",
};
export const describe = (a, sure = true) => (BORROWED[a.match] || "") + record(a, sure);
function record(a, sure) {
  const on = `Uses ${TECH_NAMES[a.tech]} today. ${sure && GOOD[a.tech] ? GOOD[a.tech] + " " : ""}`,
    when = a.quarter
      ? quarterPast(a.quarter)
        ? `The target was ${quarterName(a.quarter)}, which has passed.`
        : `The target is ${quarterName(a.quarter)}, and it can change.`
      : "NBN hasn't given a date yet.";
  switch (KINDS[a.kind].id) {
    case "fibre":
      return (
        "Full fibre (FTTP) is already connected here. It's the fastest type of NBN connection." +
        (a.tech !== "FTTP"
          ? " NBN lists the fibre as connected but still shows the old connection type in its record."
          : "")
      );
    case "ready":
      return (
        on +
        "NBN lists this address as eligible for a fibre upgrade. You order it through an internet provider."
      );
    case "building":
      return (
        on +
        "NBN is building fibre here, or has finished building it. " +
        (a.quarter ? when : "NBN doesn't list a date for it.")
      );
    case "planned":
      return on + "NBN plans to bring fibre here. " + when;
    case "apartment":
      return (
        on + "The owners corporation or building manager has to apply to NBN for fibre. Nothing is scheduled."
      );
    case "unknown":
      return "NBN hasn't told us what this address uses. Check with NBN directly.";
    default:
      return (
        on +
        "NBN doesn't list a fibre upgrade for this address." +
        (a.tech === "SATELLITE" && /^Eligible/i.test(a.status || "")
          ? " It does list it as eligible to move to fixed wireless. Ask an internet provider."
          : "")
      );
  }
}

// "Unit 1204, Level 12, 560" and "5/12": the street number is the last part, the rest is the unit
const cut = (a) => {
    const i = Math.max(a.number.lastIndexOf(", "), a.number.lastIndexOf("/"));
    return i < 0 ? ["", a.number] : [a.number.slice(0, i), a.number.slice(i + 1).trim()];
  },
  baseOf = (a) => cut(a)[1];
const most = (list, of) => {
  const m = new Map();
  for (const x of list) {
    const k = of(x);
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m].sort((x, y) => y[1] - x[1]);
};

export function setupAddress({ e, app, open, top, bringIntoView }) {
  const phone = app.sheet.phone,
    choose = (t) => e.select(t).then((s) => s && bringIntoView(s));
  const tile = (r, text, under, label, current, run) =>
    h(
      "button",
      { cls: "cell", "aria-current": current && "true", "aria-label": label, onclick: run },
      r ? swatch(r) : "",
      h("span", {}, text, under ? h("small", {}, under) : ""),
    );
  const grid = (list, max, draw, cls = "") => {
    const box = h("div", { cls: "cells " + cls }),
      fill = (n) =>
        box.replaceChildren(
          ...list.slice(0, n).map(draw),
          list.length > n
            ? h("button", { cls: "cell", onclick: () => fill(list.length) }, `Show all ${fmt(list.length)}`)
            : "",
        );
    fill(max);
    return box;
  };
  // single addresses, e.g. the units in a building
  const cells = (list, name, max = 120) =>
    grid(
      list,
      max,
      (a) => {
        const r = e.rowOf(a);
        return tile(r, name(a), "", `${a.label}, ${r ? r.label : "not in our records yet"}`, false, () =>
          choose({ key: a.key, point: a.point, unit: a.i }),
        );
      },
      list.some((a) => name(a).length > 11) ? "wide" : "",
    );

  async function rawFields(a) {
    const list = h("dl", { cls: "facts" }),
      add = (k, v) => list.append(h("dt", {}, k), h("dd", {}, v ?? "not given"));
    add("tech", a.tech);
    add("upgrade", a.upgrade);
    add("tech_change_status", a.status);
    add("programme_type", a.programme);
    add("target_eligibility_quarter", a.quarter);
    let id = null;
    try {
      id = await e.locationId(a);
    } catch {
      id = "couldn't load";
    }
    if (a.match) add("match", a.match);
    add("locID", id);
    add("checked", day(e.suburb(a.key).date));
    return list;
  }

  // What changed at this address, newest first
  async function historyPart(a, suburb) {
    const l = await e.timeline(a),
      quiet = (x) => h("p", { cls: "small soft" }, x);
    if (!l) return null;
    if (l.length === 1 && l[0].first)
      return [quiet(`No change since our records start here on ${day(l[0].date)}.`)];
    const box = h("div"),
      draw = (n) =>
        box.replaceChildren(
          ...l.slice(0, n).map((x) =>
            h(
              "div",
              { cls: "past" },
              h("span", { cls: "soft" }, day(x.date)),
              h(
                "div",
                {},
                x.lines.map((t) => h("div", {}, t)),
                x.first ? h("div", { cls: "small soft" }, "Our first record") : "",
              ),
            ),
          ),
          l.length > n
            ? h(
                "button",
                { cls: "link small", onclick: () => draw(l.length) },
                `Show ${l.length - n} earlier`,
              )
            : "",
          quiet("Dates are when we noticed, which can be weeks after NBN changed it."),
        );
    draw(l.length === 2 ? 2 : 1);
    return box;
  }

  // How the rest of the street compares, in a line or two
  async function streetPart(a) {
    const d = await e.details(a.key),
      same = d.addresses.filter((b) => b.street === a.street && b.postcode === a.postcode);
    if (same.length < 2) return "";
    const kinds = new Array(11).fill(0);
    for (const b of same) kinds[b.kind]++;
    const yes = kinds[0] + kinds[1],
      [figure, says, blank] = headline(kinds),
      rows = MODES[e.mode].rows.map((r) => ({
        ...r,
        count: same.filter((b) => e.rowOf(b)?.id === r.id).length,
      })),
      coming = same.filter((b) => rowId(b.kind) === "coming"),
      targets = most(coming, (b) => b.quarter || "");
    return h(
      "section",
      {},
      h("h2", {}, `On ${a.street}`),
      h(
        "p",
        { cls: "small" },
        ...(coming.length === same.length
          ? [h("b", {}, `All ${fmt(same.length)}`), " addresses have fibre coming."]
          : [h("b", {}, `${blank ? figure : fmt(yes)} of ${fmt(same.length)}`), ` addresses ${says}.`]),
        blank && yes + coming.length ? ` ${fmt(yes)} have or can order fibre.` : "",
        coming.length && coming.length < same.length
          ? ` ${fmt(coming.length)} ${coming.length === 1 ? "has" : "have"} it coming${
              targets.length === 1 && targets[0][0]
                ? `, with a target of ${quarterName(targets[0][0])}`
                : targets.length > 1
                  ? `: ${targets
                      .slice(0, 3)
                      .sort((x, y) => (x[0] ? quarterOrder(x[0]) : 1e9) - (y[0] ? quarterOrder(y[0]) : 1e9))
                      .map(([q, n]) => `${fmt(n)} ${q ? "by " + quarterShort(q) : "with no date"}`)
                      .join(", ")}`
                  : ""
            }.`
          : "",
      ),
      bar(rows, same.length),
      h(
        "button",
        {
          cls: "link small",
          onclick: () => {
            e.select(null);
            app.filters.clear(true);
            app.filters.choose(a.key, "street", a.street);
            app.panel.box.show("place");
          },
        },
        "Show the whole street",
      ),
    );
  }

  function address(s, a, units) {
    const r = e.rowOf(a),
      fr = F.rows[F.to[a.kind]],
      raw = e.mode === "classic",
      then = a.kindThen !== undefined,
      sub = e.suburb(s.key),
      quiet = (t) => h("p", { cls: "small soft" }, t),
      says = h("span", {}, describe(a)),
      unsure = h("div"),
      street = h(
        "div",
        {},
        h("p", { cls: "small soft", style: "margin-top:16px" }, "Checking the rest of the street"),
      ),
      past = h("div");
    open([
      top(
        a.label,
        null,
        units.length > 1
          ? {
              text: `All ${fmt(units.length)} at this spot`,
              run: () => e.select({ key: s.key, point: s.point }),
            }
          : null,
      ),
      h("p", { cls: "soft small" }, `${s.suburb} ${s.state} ${a.postcode}`),
      then
        ? h(
            "p",
            { cls: "status" },
            r ? swatch(r) : "",
            h("span", {}, `${day(e.date)}: ${r ? r.label : "not in our records yet"}`),
          )
        : "",
      h(
        "p",
        { cls: "status" },
        swatch(raw && !then ? r : fr.id === "none" ? MODES.fibre.rows[MODES.fibre.to[a.kind]] : fr),
        h("span", {}, (then ? "Today: " : "") + (raw && !then ? r.label : fr.label) + comingWhen(a)),
      ),
      h("p", { style: "margin-top:6px" }, says),
      unsure,
      h("p", { cls: "small soft", style: "margin-top:6px" }, `Checked ${day(sub.date)}.`),
      street,
      past,
      h(
        "div",
        { style: "margin-top:12px" },
        drawer(
          "NBN's own record",
          async () => [
            await rawFields(a),
            h(
              "a",
              { cls: "link small", href: NBN_CHECK_URL, target: "_blank", rel: "noopener" },
              "Check on NBN's site",
            ),
          ],
          raw,
        ),
      ),
    ]);
    if (units.length > 2)
      e.sharing([a]).then(
        ([n]) => {
          if (n > 2) {
            says.textContent = describe(a, false);
            unsure.replaceChildren(
              h(
                "p",
                { cls: "note" },
                `${fmt(n)} addresses here share this record in our data, so yours could be different. `,
                h("a", { href: NBN_CHECK_URL, target: "_blank", rel: "noopener" }, "Check yours with NBN"),
              ),
            );
          }
        },
        () => {},
      );
    const load = () =>
      historyPart(a, s.suburb).then(
        (x) =>
          past.replaceChildren(
            x ? h("section", {}, h("h2", { style: "margin-bottom:2px" }, "What's changed here"), x) : "",
          ),
        () =>
          past.replaceChildren(
            quiet("The history didn't load."),
            h("button", { cls: "link small", onclick: load }, "Try again"),
          ),
      );
    load();
    const fill = () =>
      streetPart(a).then(
        (x) => street.replaceChildren(x),
        () =>
          street.replaceChildren(
            h("p", { cls: "small soft", style: "margin-top:12px" }, "The rest of the street didn't load."),
          ),
      );
    if (sub.total > 30000 && phone.matches)
      street.replaceChildren(
        h("section", {}, h("button", { cls: "btn", onclick: fill }, `Compare with ${a.street}`)),
      );
    else (window.requestIdleCallback || setTimeout)(fill); // tens of thousands of addresses take a moment on a phone, so ask first
  }

  // One building: what most of it has and who has to act, then every unit
  const has = (n) => (n === 1 ? "has" : "have"),
    PHRASE = {
      fibre: (n) => `already ${has(n)} full fibre`,
      ready: () => "can order a fibre upgrade now",
      coming: (n) => `${has(n)} fibre coming`,
      apartment: (n) => `${n === 1 ? "needs" : "need"} the owners corporation or building manager to apply`,
      none: (n) => `${has(n)} no fibre upgrade listed`,
      unknown: (n) => `${n === 1 ? "has" : "have"} no connection type listed by NBN`,
    };
  function summary(units) {
    const groups = most(units, (u) => rowId(u.kind)),
      [id, n] = groups[0],
      t = units.length,
      l = units.filter((u) => rowId(u.kind) === id),
      can = units.filter((u) => u.kind === 4).length,
      tech = new Set(l.map((u) => u.tech)),
      q = new Set(l.map((u) => u.quarter));
    if (n <= t / 2 && t > 2)
      return `It's mixed here: ${groups
        .slice(0, 3)
        .map(([g, m]) => `${fmt(m)} ${PHRASE[g](m)}`)
        .join(
          ", ",
        )}${groups.length > 3 ? `, and ${fmt(t - groups.slice(0, 3).reduce((a, x) => a + x[1], 0))} are something else` : ""}.`;
    if (id === "unknown" && n === t) return `NBN doesn't say what these ${fmt(t)} addresses use.`;
    const who =
        n === t
          ? t === 2
            ? "Both"
            : `All ${fmt(t)}`
          : n > 0.95 * t
            ? "Nearly all"
            : n > 0.5 * t
              ? "Most"
              : "One",
      many = who === "One" ? 1 : 2,
      today = TECH_NAMES[[...tech][0]],
      better =
        n > t / 2 &&
        ["none", "apartment", "unknown"].includes(id) &&
        groups.find(([g, m]) => ["fibre", "ready", "coming"].includes(g) && m >= 0.1 * t);
    return `${id === "none" && tech.size === 1 ? `${who} ${many === 1 ? "uses" : "use"} ${today} today, with no fibre upgrade listed` : `${who} ${PHRASE[id](many)}${(id === "ready" || id === "coming") && tech.size === 1 ? ` and ${many === 1 ? "uses" : "use"} ${today} today` : ""}`}.${id === "coming" && q.size === 1 && l[0].quarter ? ` The target is ${quarterName(l[0].quarter)}, and it can change.` : ""}${can && id !== "apartment" ? ` ${fmt(can)} can only get it if the owners corporation or building manager applies.` : id === "apartment" && better?.[0] !== "coming" ? " Nothing is scheduled." : ""}${better ? ` ${fmt(better[1])} ${PHRASE[better[0]](better[1])}.` : ""}`;
  }
  function building(s, units) {
    const rows = s.rows,
      spots = most(units, (u) => baseOf(u) + " " + u.street),
      [main, n] = spots[0],
      second = spots[1]?.[1] >= 0.1 * units.length && spots[1][1] > 1 ? spots[1][0].trim() : "",
      named = n > 0.6 * units.length && !second && main.trim(),
      others = [...new Set(units.map((u) => u.street))].filter((x) => !named || !main.endsWith(" " + x)),
      oneSpot = spots.length === 1,
      groups = h("div"),
      said = h("p", { cls: "vh", role: "status" });
    const q = h("input", {
        cls: "field",
        type: "search",
        placeholder: "Find a unit number",
        "aria-label": "Find a unit number",
        oninput: () => list(),
      }),
      name = (u) => (baseOf(u) + " " + u.street === main && cut(u)[0]) || u.label;
    const parked = (u) => +/^(car|storage|parking|garage)/i.test(u.number); // parking spaces after homes
    function list() {
      // grouped in the order of the colours; a search opens every group that matches
      const want = q.value
          .trim()
          .toLowerCase()
          .replace(/^#|^no\.?\s+/, "")
          .replace(/^(unit|apartment|apt|flat|u)\s*(?=\d)/, "")
          .replace(/\/.*$/, "")
          .replace(/^(\d+)\s+([a-z])$/, "$1$2"),
        found = want
          ? units.filter(
              (u) =>
                u.label.toLowerCase().startsWith(want) ||
                cut(u)[0]
                  .toLowerCase()
                  .split(/[\s,/]+/)
                  .some((w) => w.startsWith(want)) ||
                (!oneSpot && baseOf(u).toLowerCase() === want) ||
                u.label.toLowerCase().includes(" " + want),
            )
          : units,
        by = new Map();
      for (const u of found) {
        const r = e.rowOf(u),
          k = r?.id || "none-yet";
        if (!by.has(k)) by.set(k, { r, l: [] });
        by.get(k).l.push(u);
      }
      said.textContent = want ? homes(found.length) + " found" : "";
      const order = MODES[e.mode].rows.map((r) => r.id),
        exact = (u) =>
          cut(u)[0]
            .toLowerCase()
            .split(/[\s,/]+/)
            .includes(want)
            ? 0
            : 1,
        sorted = [...by].sort((x, y) => order.indexOf(x[0]) - order.indexOf(y[0])).map((x) => x[1]);
      groups.replaceChildren(
        ...(found.length
          ? sorted.map(({ r, l }) => {
              if (want) l.sort((x, y) => exact(x) - exact(y) || x.i - y.i);
              return drawer(
                h(
                  "span",
                  { style: "display:flex;gap:9px;align-items:center" },
                  r ? swatch(r) : "",
                  `${r ? r.label : "Not in our records yet"}: ${fmt(l.length)}`,
                ),
                () =>
                  cells(
                    [...l].sort((x, y) => parked(x) - parked(y)),
                    name,
                    60,
                  ),
                !!want || units.length <= 24 || sorted.length === 1,
              );
            })
          : [h("p", { cls: "small" }, "No unit matches that.")]),
      );
    }
    const maybe = h("div");
    if (units.length > 4)
      e.sharing(units).then(
        (l) => {
          if (l.filter((x) => x > 4).length > units.length / 3)
            maybe.replaceChildren(
              h(
                "p",
                { cls: "note" },
                "Many flats here share one record in our data, so some may be different from what's shown.",
              ),
            );
        },
        () => {},
      );
    open([
      top(named || (second ? `${main.trim()} and ${second}` : `${homes(units.length)} here`)),
      h(
        "p",
        { cls: "soft small" },
        named
          ? `${homes(units.length)} at this spot${others.length ? `, some on ${others.slice(0, 2).join(" and ")}` : ""}`
          : others.slice(0, 2).join(" and ") + (others.length > 2 ? ` and ${others.length - 2} more` : ""),
        `, ${s.suburb} ${s.state}`,
      ),
      rows.length > 1 ? bar(rows, sum(rows.map((r) => r.count))) : "",
      h("p", { style: "margin-top:10px" }, e.date ? `Statuses on ${day(e.date)}.` : summary(units)),
      h(
        "p",
        { cls: "small soft", style: "margin:6px 0 12px" },
        `Checked ${day(e.suburb(s.key).date)}. Choose one for its details.`,
      ),
      maybe,
      units.length > 12 ? h("div", { style: "margin-bottom:12px" }, q) : "",
      said,
      groups,
    ]);
    list();
  }
  return { address, building, cells };
}
