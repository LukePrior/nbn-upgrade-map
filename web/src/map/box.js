// The box: one place, one sentence, one bar, then three tabs. Every row in Overview and Streets can be chosen, and choices stack. The colours mean the same thing everywhere.
import { DATA, named as fileName } from "../engine/first.js";
import { STATUS, statusRows } from "../engine/modes.js";
import { $, h, fmt, big, brief, day, homes, sum, swatch, STATES } from "./util.js";
import { unsure } from "../lib/facts.js";
import { headline } from "../lib/words.js";
import { NONE as LINES, noneBy, SHORT, short, TECH } from "../lib/box.js";
import { bar, announce, quarterName } from "./panel.js";
import { nameView, allAreas, findAreas, inArea } from "./region.js";
import { shortDate } from "./filters.js";
const QUARTERS = { Mar: 1, Jun: 2, Sep: 3, Dec: 4 },
  when = (q) => (q === "built" ? 0 : q === "none" ? 1e9 : +q.slice(4) * 4 + QUARTERS[q.slice(0, 3)]);
const TABS = [
  ["up", "Overview"],
  ["place", "Streets"],
  ["hist", "History"],
];
export function setupBox(app, parts) {
  const { e, map, sheet, MODES } = app,
    F = STATUS,
    body = $("tab"),
    report = $("report"),
    clearAll = $("unlight");
  let all = null,
    areas = null,
    plans = null,
    kept = null,
    about = null,
    spoken = "",
    asked = new URLSearchParams(location.search),
    tab = /^\d{4}-\d\d-\d\d$/.test(asked.get("date")) ? "hist" : "up",
    ctx = null,
    view = null,
    leaving = false;
  const fibreRows = statusRows,
    tally = (list) => {
      const c = new Array(11).fill(0);
      for (const a of list) c[a.kind]++;
      return c;
    };

  // ---- which place is it about? ----
  // In the middle zooms, where many suburbs are on screen, it's the region until one fills most of the view; it then stays until it clearly doesn't.
  for (const t of ["wheel", "dblclick"]) map.on(t, () => release());
  map.getCanvas().addEventListener("keydown", (ev) => /^(Arrow|[-+=_])/.test(ev.key) && release());
  for (const t of ["dragstart", "zoomstart"])
    map.on(t, (ev) => {
      if (ev.originalEvent) {
        kept = null;
        release();
      }
    });
  let held = null,
    named = null; // held: an area someone asked for by name. Its figures are for all of it, whatever the map shows, until they move the map or go somewhere else.
  const places5 = () => (areas && all ? (named ||= allAreas(areas, all)) : []),
    release = () => {
      if (!held) return;
      held = null;
      filled = "";
      app.panel.later();
    };
  function hold(a) {
    held = a;
    filtering = false;
    filled = "";
    more = few();
    if (tab === "place") pick("up");
    app.fit(a.list);
    app.panel.later();
  }
  const keep = (k) => (kept = k),
    forget = () => {
      kept = null;
      held = null;
      filtering = false;
    };
  function whose(v) {
    const k = e.near && (app.filters?.key || kept),
      x = k && e.suburb(k);
    if (x) return x;
    const s = e.here();
    if (!s || !all || e.opened === s.key || map.getZoom() >= 14) return s;
    return v.mainShare >= (about === v.main ? 0.35 : 0.5) && v.main === s.key ? s : null;
  }
  const inView = () => {
    const p = nbnPad(),
      g = map.getContainer(),
      a = map.unproject([p.left, p.top]),
      z = map.unproject([g.clientWidth, g.clientHeight - p.bottom]);
    return all.filter((s) => s.lon > a.lng && s.lon < z.lng && s.lat > z.lat && s.lat < a.lat);
  };
  function region(v) {
    if (held) {
      const c = new Array(11).fill(0);
      for (const s of held.list) s.counts.forEach((n, i) => (c[i] += n));
      return {
        list: held.list,
        total: held.total,
        counts: c,
        name: held.name,
        level: held.level,
        ids: [held.id],
        held: true,
        whole: true,
      };
    }
    const list = inView(),
      dots = e.near && v.total,
      c = dots ? v.counts : new Array(11).fill(0);
    if (!dots) for (const s of list) for (let i = 0; i < 11; i++) c[i] += s.counts[i];
    const total = sum(c),
      whole = sum(all.map((s) => s.total)),
      n = !total
        ? { name: "No addresses here" }
        : total > 0.9 * whole || !areas
          ? { name: "Australia", level: "country" }
          : nameView(
              areas,
              list.map((s) => [s.i, s.total]),
            ) || { name: "No addresses here" };
    const country = n.level === "country",
      inside = country ? () => true : !e.near && n.ids?.length === 1 && inArea(areas, n.level, n.ids[0]);
    if (inside) {
      // the screen may not show all of the country, or of the one area it's named after, but the figures are for all of it
      const c = new Array(11).fill(0);
      for (const s of all) if (inside(areas?.of[s.i])) s.counts.forEach((x, i) => (c[i] += x));
      return { ...n, list: country ? all : list, total: sum(c), counts: c, whole: true };
    }
    return { list, total, counts: c, name: n.name, level: n.level, ids: n.ids };
  }
  // Until the lists are here, what the page itself says about its suburb
  const own = (key) => (key === nbnPage.key ? nbnPage : {});
  const due = (key) => {
    if (!plans && own(key).due) return `mostly by ${nbnPage.due}`;
    const p = plans?.[key],
      s = p && (all?.find((x) => x.key === key) || e.suburb(key)),
      n = s && s.counts[2] + s.counts[3];
    return p && p[1] > n / 2 ? `mostly by ${p[0]}` : null;
  }; // when most of a suburb's planned homes share one target

  // ---- the top: name, choices, one sentence, one bar ----
  function head(name, small, big, text, rows, total, left, picked) {
    if (spoken !== name + left + app.filters.chosen.length) {
      spoken = name + left + app.filters.chosen.length;
      if (!e.playing)
        announce(() => `${$("name").innerText}: ${$("lead").innerText.replace(/\s*Clear$/, "")}`);
    }
    $("name").replaceChildren(name, small ? " " : "", small ? h("small", {}, small) : "");
    $("lead").replaceChildren(
      ...(big
        ? [
            h("b", {}, big),
            " ",
            picked
              ? h("span", { cls: "sel" }, picked, h("span", { cls: "soft" }, text))
              : h("span", {}, text),
          ]
        : [h("span", {}, text)]),
      clearAll,
    );
    clearAll.hidden = !picked;
    const b = $("bar");
    b.hidden = !rows;
    if (rows) {
      b.replaceChildren(...bar(rows, total).childNodes);
      if (left !== undefined && left < total) b.append(h("i", { cls: "rest", style: "flex:1" }));
    }
  }
  const picked = () =>
    ctx.s && app.filters.key === ctx.s.key ? app.filters.chosen.map((c) => c.label).join(", ") : "";

  // ---- rows: the colour key, the counts and the filters, all in one ----
  const made = new Map();
  function rowsOf(items) {
    const out = items.map((r) => {
      let b = made.get(r.key);
      if (!b) {
        b = h(
          "button",
          { cls: "row" + (r.child ? " child" : "") },
          r.child ? h("span") : swatch(r),
          h(
            "span",
            { cls: "t" },
            h("span", { cls: "long" }, r.label),
            h("span", { cls: "short" }, r.short || r.label),
            h("small"),
          ),
          h("b"),
        );
        b.onclick = () => b.run?.();
        if (r.help) b.title = r.help;
        made.set(r.key, b);
      }
      b.run = r.run;
      b.disabled = !r.run;
      b.classList.toggle("nil", !!r.nil);
      const n = r.text ?? fmt(r.count),
        sub = b.querySelector("small");
      if (b.lastChild.textContent !== n) b.lastChild.textContent = n;
      if (sub.textContent !== (r.sub || "")) sub.textContent = r.sub || "";
      r.run ? b.setAttribute("aria-pressed", String(!!r.on)) : b.removeAttribute("aria-pressed");
      return b;
    });
    const box = $("rows");
    if (out.length !== box.children.length || out.some((b, i) => box.children[i] !== b)) {
      const f = document.activeElement;
      box.replaceChildren(...out);
      if (out.includes(f)) f.focus({ preventScroll: true });
    }
  }
  function upgrades() {
    const s = ctx.s,
      f = s && app.filters.key === s.key ? app.filters : null,
      counts = f ? f.counts("status", "date") : null;
    const out = [];
    for (const r of fibreRows(s ? s.counts : ctx.r.counts)) {
      const n = counts ? counts.get(r.id) || 0 : r.count,
        on =
          !!f?.has("status", r.id) ||
          (r.id === "coming" && !!f?.chosen.some((c) => c.kind === "date")) ||
          (!s && e.near && !!e.filter?.includes(r.id === "none" ? "hfc" : r.id));
      if (!r.count && !on) continue;
      out.push({
        ...r,
        key: "up-" + r.id,
        nil: !n && !on,
        short: SHORT[r.id],
        count: n,
        text: s ? undefined : short(n),
        on,
        sub: s && r.id === "coming" && !f ? due(s.key) || "" : "",
        run:
          !n && !on
            ? null
            : s
              ? () => app.filters.choose(s.key, "status", r.id)
              : e.near
                ? () => e.setFilter(on ? null : r.id === "none" ? NONE : [r.id])
                : null,
      });
    }
    return out;
  }
  const NONE = LINES.map((l) => l[0]),
    TINT = Object.fromEntries(
      NONE.map((id) => [id.toUpperCase(), MODES.fibre.rows.find((r) => r.id === id)]),
    );
  TINT.FTTB = TINT.FTTN;
  const key5 = () => {
    const l = noneBy(ctx.r.counts);
    return l.length
      ? [
          h("h2", { cls: "group" }, "No fibre planned yet, connected by"),
          h(
            "div",
            { cls: "cells2" },
            l.map(({ id, label, count }) =>
              h(
                "div",
                { cls: "opt" },
                h("span", {}, swatch(TINT[id.toUpperCase()]), label),
                h("b", {}, short(count)),
              ),
            ),
          ),
        ]
      : [];
  };
  // How the homes connect today, each with the tint its homes have when no fibre is planned for them:
  async function connections(mine) {
    const s = ctx.s,
      f = app.filters.key === s.key ? app.filters : null;
    let base;
    try {
      base = await app.filters.load(s.key);
    } catch {
      filled = "";
      return report.replaceChildren();
    }
    if (mine !== filled) return;
    const src = f || base,
      open = f && (f.has("status", "coming") || f.chosen.some((c) => c.kind === "date")),
      had = document.activeElement?.dataset?.cell,
      all = (kind) =>
        [...base.counts(kind, "status", "date", "tech", "street")].filter(([v, n]) => n && v !== null);
    const cells = (title, kind, list, name, now) =>
      list.length
        ? [
            h("h2", { cls: "group" }, title),
            h(
              "div",
              { cls: "cells2" },
              list.map(([v]) => {
                const n = now.get(v) || 0,
                  on = !!f?.has(kind, v);
                return h(
                  "button",
                  {
                    cls: "opt",
                    "data-cell": kind + v,
                    disabled: !n && !on,
                    "aria-pressed": String(on),
                    onclick: () => app.filters.choose(s.key, kind, v),
                  },
                  h("span", {}, TINT[v] ? swatch(TINT[v]) : "", name(v)),
                  h("b", {}, fmt(n)),
                );
              }),
            ),
          ]
        : [];
    report.replaceChildren(
      ...(open
        ? cells(
            "Target date",
            "date",
            all("date").sort((a, b) => when(a[0]) - when(b[0])),
            shortDate,
            src.counts("date", "status"),
          )
        : []),
      ...cells(
        "Without fibre, connected by",
        "tech",
        all("tech")
          .filter(([t]) => t !== "FTTP" && t !== "NULL")
          .sort((a, b) => b[1] - a[1]),
        (t) => TECH[t] || t,
        src.counts("tech"),
      ),
      h("p", { cls: "small soft checked" }, `Checked with NBN ${day(s.date)}`, ...within(s)),
    );
    if (had) report.querySelector(`[data-cell="${had}"]`)?.focus({ preventScroll: true });
  }
  const ramp = (l) => {
    const box = $("ramp"),
      k = l ? l.label : "";
    if (box.dataset.key === k) return;
    box.dataset.key = k;
    box.replaceChildren(
      ...(k
        ? [
            h("p", { cls: "small soft" }, "Map: share that has or can order fibre"),
            h(
              "div",
              { cls: "ramp" },
              l.steps.map((s) => h("span", {}, h("i", { style: `background:${s.colour}` }), s.label)),
            ),
          ]
        : []),
    );
  };

  const within = (s) => {
    if (!(areas && all)) {
      const { up } = own(s.key);
      return up ? [h("br"), "Part of ", h("a", { cls: "link", href: up.path }, up.name)] : [];
    }
    const i = all?.find((x) => x.key === s.key)?.i,
      k = areas?.of[i],
      a =
        k !== undefined &&
        ["region", "city", "state"]
          .map((l, n) => places5().find((x) => x.level === l && x.id === areas.areas[k][n + 1]))
          .find(Boolean); // the ACT has no regions
    return a ? [h("br"), "Part of ", h("button", { cls: "link", onclick: () => app.area(a) }, a.name)] : [];
  };
  // The next bigger area that has a name of its own: local area, region, city or rest of the state, state, Australia.
  const partOf = () => {
    const { level, ids } = ctx.r,
      order = ["area", "region", "city", "state"],
      from = order.indexOf(level);
    if (!areas || !ctx.r.total || level === "country" || !ids) return [];
    const row =
        from < 0 ? null : from === 0 ? areas.areas[ids[0]] : areas.areas.find((a) => a[from] === ids[0]),
      up =
        row &&
        order
          .slice(from + 1)
          .map((l) => places5().find((x) => x.level === l && x.id === row[order.indexOf(l)]))
          .find((x) => x && x.name !== ctx.r.name);
    return [
      h(
        "p",
        { cls: "small soft checked" },
        "Part of ",
        h(
          "button",
          { cls: "link", onclick: () => (up ? app.area(up) : app.country()) },
          up ? up.name : "Australia",
        ),
      ),
    ];
  };
  // ---- streets, or suburbs when zoomed out ----
  const few = () => (sheet.phone.matches ? 20 : 8);
  let filled = "",
    more = few();
  const next = () => {
    more += 25;
    filled = "";
    draw();
  };
  const mini = (name, n, rows, run) =>
    h(
      "button",
      { cls: "item small", onclick: run },
      h("span", {}, name, h("span", { cls: "soft" }, ` ${n >= 1e6 ? big(n) : fmt(n)}`)),
      h("span", { cls: "mini", "aria-hidden": "true" }, bar(rows, n)),
      h("b", { cls: "n" }, unsure(rows.map((r) => r.count)) ? "?" : brief(rows[0].count + rows[1].count, n)),
    );
  const caption = () => h("p", { cls: "small soft" }, "With the share that has or can order fibre"),
    states = () => ctx.r.level === "country",
    split = () =>
      ctx.r.held &&
      /state|city/.test(ctx.r.level) &&
      new Set(ctx.r.list.map((s) => areas.areas[areas.of[s.i]][1])).size > 1;
  function places() {
    if (states()) {
      const by = new Map();
      for (const s of all) {
        const x = by.get(s.state) || new Array(11).fill(0);
        s.counts.forEach((n, i) => (x[i] += n));
        by.set(s.state, x);
      }
      return report.replaceChildren(
        caption(),
        h(
          "div",
          {},
          [...by]
            .map(([k, c]) => [k, c, sum(c)])
            .sort((a, b) => b[2] - a[2])
            .map(([k, c, n]) =>
              mini(STATES[k] || k, n, fibreRows(c), () => {
                const a = places5().find((x) => x.level === "state" && x.state === k);
                a ? app.area(a) : app.state(k);
              }),
            ),
        ),
      );
    }
    if (split()) {
      const inside = new Set(ctx.r.list.map((s) => areas.areas[areas.of[s.i]][1])),
        l = places5()
          .filter((a) => a.level === "region" && inside.has(a.id))
          .sort((a, b) => b.total - a.total);
      return report.replaceChildren(
        caption(),
        h(
          "div",
          {},
          l.map((a) => {
            const c = new Array(11).fill(0);
            for (const s of a.list) s.counts.forEach((n, i) => (c[i] += n));
            return mini(a.name, a.total, fibreRows(c), () => app.area(a));
          }),
        ),
      );
    }
    const l = [...ctx.r.list].sort((a, b) => b.total - a.total),
      had = report.contains(document.activeElement);
    report.replaceChildren(
      caption(),
      h(
        "div",
        {},
        l.slice(0, more).map((s) => mini(s.name, s.total, fibreRows(s.counts), () => app.go(s.key))),
      ),
      l.length > more
        ? h("button", { cls: "link small", onclick: next }, `Show more (${fmt(l.length - more)} left)`)
        : "",
    );
    if (had) $("tab-" + tab).focus({ preventScroll: true });
  }
  async function streets(mine) {
    const s = ctx.s,
      f = app.filters.key === s.key ? app.filters : null;
    if (!report.childElementCount || report.dataset.at !== s.key)
      report.replaceChildren(h("p", { cls: "soft small" }, "Loading"));
    let base;
    try {
      base = await app.filters.load(s.key);
    } catch {
      filled = "";
      return report.replaceChildren(
        h("p", {}, "The streets didn't load. Check your connection."),
        h("button", { cls: "btn", onclick: draw }, "Try again"),
      );
    }
    if (mine !== filled) return;
    report.dataset.at = s.key;
    const chosen = f?.chosen.find((c) => c.kind === "street")?.value;
    if (chosen) {
      const P = await parts();
      if (mine !== filled) return;
      const no = (a) =>
          +(a.label.match(/(\d+)[A-Z]?(-\d+[A-Z]?)? \D+$/i)?.[1] || a.label.match(/\d+/)?.[0] || 1e9),
        l = [...f.list].sort((a, b) => no(a) - no(b) || a.i - b.i);
      const focused = report.contains(document.activeElement) || document.activeElement === document.body,
        up = h("button", { cls: "link small", onclick: () => app.filters.drop("street") }, "‹ All streets");
      report.replaceChildren(
        up,
        l.length ? "" : h("p", { cls: "small soft" }, "None here match your other choices"),
        P.cells(l, (a) => a.label.replace(" " + chosen, ""), 60),
      );
      if (focused) up.focus({ preventScroll: true }); // the street they chose has gone from the list
      return;
    }
    const n = new Map();
    for (const a of f ? f.list : base.list) {
      const x = n.get(a.street) || { name: a.street, n: 0, c: new Array(11).fill(0) };
      x.n++;
      x.c[a.kind]++;
      n.set(a.street, x);
    }
    const l = [...n.values()].sort((a, b) => b.n - a.n);
    const list = document.createElement("div");
    list.append(
      l.length
        ? f
          ? h("p", { cls: "small soft" }, "Addresses that match, by street")
          : caption()
        : h("p", { cls: "small soft" }, "None match all your choices"),
      h(
        "div",
        {},
        l.slice(0, more).map((x) => {
          const b = mini(x.name, x.n, fibreRows(x.c), () => app.filters.choose(s.key, "street", x.name));
          if (f) {
            b.firstChild.lastChild.remove();
            b.lastChild.textContent = fmt(x.n);
          }
          return b;
        }),
      ),
      l.length > more
        ? h("button", { cls: "link small", onclick: next }, `Show more (${fmt(l.length - more)} left)`)
        : "",
    );
    // drawing the same list again would swallow a click that is halfway through
    if (f || list.textContent !== report.textContent || !report.querySelector(".item")) {
      const had = report.contains(document.activeElement);
      report.replaceChildren(...list.childNodes);
      if (had) $("tab-" + tab).focus({ preventScroll: true }); // what they were on has gone
    }
  }

  // ---- drawing ----
  function tabs() {
    const list = TABS,
      box = $("tabs"),
      k = tab + (ctx.s ? "" : ctx.r.level);
    if (box.dataset.k === k) return;
    box.dataset.k = k;
    const had = box.contains(document.activeElement);
    box.replaceChildren(
      ...list.map(([id, t]) =>
        h(
          "button",
          {
            role: "tab",
            id: "tab-" + id,
            "aria-selected": String(id === tab),
            "aria-controls": "tab",
            tabindex: id === tab ? "0" : "-1",
            onclick: () => pick(id, true),
          },
          id === "place" && !ctx.s ? (states() ? "States" : split() ? "Regions" : "Suburbs") : t,
        ),
      ),
    );
    body.setAttribute("aria-labelledby", "tab-" + tab);
    if (had) $("tab-" + tab)?.focus({ preventScroll: true });
  }
  // The page arrives with its tabs in place. One tapped before there's anything to show opens as soon as there is.
  let early = null;
  $("tabs").addEventListener("click", (ev) => {
    if (!ctx) early = ev.target.id.slice(4);
  });
  $("tabs").addEventListener("keydown", (ev) => {
    if (!ctx) return;
    const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
    if (!d) return;
    ev.preventDefault();
    const l = [...$("tabs").children],
      i = l.findIndex((b) => b.id === "tab-" + tab);
    pick(l[(i + d + l.length) % l.length].id.slice(4), true);
    $("tab-" + tab).focus({ preventScroll: true });
  });
  function pick(id, byHand) {
    if (id === tab && byHand) return void (sheet.phone.matches && !sheet.at && sheet.set(1));
    const was = tab;
    tab = id;
    filled = "";
    more = few();
    made.clear();
    $("rows").replaceChildren();
    report.replaceChildren();
    if (was === "hist") {
      hist?.stop();
      if (e.date) e.setDate(null);
    }
    if (e.filter) e.setFilter(null);
    if (byHand) {
      $("scroll").scrollTop = 0;
      if (sheet.phone.matches && !sheet.at && id !== "up") sheet.set(1);
    }
    draw();
  }
  let filtering = /[?&]only-(status|date|tech|street)=[^&]/.test(location.search); // a filter in the link takes a moment longer
  const ready = () => document.documentElement.classList.remove("wait", "naming");
  let hist = null;
  function draw() {
    if (app.areaPending) return; // a region's own page: keep what it says until the list of regions is here
    if (!all && !e.here()) return;
    const v = e.viewCounts(),
      s = held ? null : whose(v);
    if (!s && !all) return;
    if (!s && e.near && e.busy() && !v.total) return;
    if (s && e.filter) e.setFilter(null);
    ctx = { v, s, r: s ? null : region(v) };
    ctx.rows = fibreRows(s ? s.counts : ctx.r.counts);
    ctx.total = s ? s.total : ctx.r.total;
    ctx.list = s && app.filters.key === s.key ? app.filters.list : null;
    ctx.picked = picked;
    const key = s ? s.key : "",
      f = s && app.filters.key === s.key ? app.filters : null;
    tabs();
    if (tab !== "hist") {
      if (s) {
        const c = s.counts;
        if (f) {
          const c = tally(f.list);
          const road =
              f.list.length &&
              !f.chosen.some((c) => c.kind === "status" || c.kind === "date") &&
              f.chosen.find((c) => c.kind === "street"),
            [figure, says] = headline(c);
          head(
            s.name,
            `${s.state} ${s.postcode || ""}`,
            road ? figure : fmt(f.list.length),
            road ? `${homes(f.list.length)}: ${picked()}` : `of ${homes(s.total)}`,
            fibreRows(c),
            road ? f.list.length : s.total,
            f.list.length,
            road ? says : picked(),
          );
        } else {
          const [figure, says, of] = headline(c);
          head(s.name, `${s.state} ${s.postcode || ""}`, figure, of + says, fibreRows(c), s.total);
        }
      } else {
        const [figure, says, of] = headline(ctx.r.counts);
        head(
          ctx.r.name,
          null,
          ctx.r.total ? figure : "",
          ctx.r.total ? `${of}${ctx.r.whole ? "" : "in view "}${says}` : "Pan or zoom out to find some",
          ctx.r.total ? fibreRows(ctx.r.counts) : null,
          ctx.r.total,
        );
      }
    }
    const l = e.legend(v);
    ramp(tab !== "place" ? l.areas : null);
    rowsOf(tab === "up" ? upgrades() : []);
    const want =
      tab +
      key +
      (tab === "hist"
        ? s
          ? JSON.stringify(f?.chosen.map((c) => c.value) || 0)
          : ctx.r.name + !!ctx.r.whole
        : s
          ? JSON.stringify(f?.chosen.map((c) => c.value) || 0) + s.date
          : tab === "place"
            ? ctx.r.list.length + ctx.r.name
            : ctx.r.counts.join() + ctx.r.name + (areas ? "a" : "")) +
      more;
    if (filled !== want) {
      filled = want;
      if (tab === "place") s ? streets(want) : places();
      else if (tab === "hist") history().then(ready);
      else if (s) connections(want);
      else report.replaceChildren(...key5(), ...partOf());
    }
    const page = held ? held.path : key + (s?.postcode || ""); // the postcode comes a moment after the name
    if (about !== page) {
      about = page;
      app.at = key || null;
      if (s) {
        const [figure, says, of] = headline(s.counts),
          where = `in ${s.name} ${s.state}`;
        app.title(
          [s.name, s.state, s.postcode].filter(Boolean).join(" "),
          `${of ? `${figure} ${of}${where} ${says}` : `${figure} of ${homes(s.total)} ${where} have full fibre or can order it`}. See each address, its upgrade status and NBN's target date. Checked ${day(s.date)}.`,
        );
      } else app.title(null);
    }
    if (tab !== "hist" && (f || !filtering)) ready();
    if (early) {
      const id = early;
      early = null;
      pick(id, true);
    }
  }
  async function history() {
    const mine = filled;
    try {
      hist ??= (await import("./history.js")).setupHistory(app, head);
    } catch {
      filled = "";
      return report.replaceChildren(
        h("p", {}, "The history didn't load. Check your connection."),
        h("button", { cls: "btn", onclick: draw }, "Try again"),
      );
    }
    if (mine !== filled) return;
    await hist.show(report, ctx, areas, () => mine === filled && tab === "hist");
  }
  clearAll.onclick = () => {
    kept = app.filters.key;
    app.filters.clear();
    $("name").focus({ preventScroll: true });
  };

  queueMicrotask(() => e.mode !== "fibre" && e.setMode("fibre", { remember: false })); // someone who chose other colours in an earlier version
  const loadAll = async () => {
    if (all) return;
    const get = (f) =>
      fetch(DATA + fileName(`${f}.json`))
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    try {
      const [l, a, q] = await Promise.all([e.national(), get("areas"), get("plans")]);
      plans = q;
      if (a?.of.length === l.length) areas = a;
      all = l;
      filled = "";
      app.areasReady?.();
      app.panel.later();
    } catch {}
  };
  return {
    draw,
    loadAll,
    forget,
    keep,
    get kept() {
      return kept;
    },
    /** The filter in the link has been dealt with. If it matched nothing, that means the normal figures. */
    unfiltered() {
      filtering = false;
      draw();
    },
    overview() {
      if (tab !== "up") pick("up");
      else if (e.date) e.setDate(null);
    }, // somewhere new from the search starts at the beginning
    fibreRows,
    whose: () => (held ? null : whose(e.viewCounts())),
    hold,
    release,
    find: (t, n) => findAreas(places5(), t, n),
    areaAt: (path) => places5().find((a) => a.path === path),
    get held() {
      return held;
    },
    area: (slug) =>
      places5().find((a) => a.slug === slug) ||
      places5().find((a) => a.level === "state" && a.state.toLowerCase() === slug.toLowerCase()),
    get all() {
      return all;
    },
    show: pick,
    get tab() {
      return tab;
    },
    redraw() {
      filled = tab === "hist" ? filled : "";
      app.panel.later();
    },
    early(s) {
      if (!ctx && s.key !== nbnPage.key) {
        const [figure, says, of] = headline(s.counts);
        head(s.name, s.state, figure, of + says, fibreRows(s.counts), s.total);
      }
    },
  };
}
