// The History tab: how far fibre has got at each date since 2023, with any date beside today. Loaded when first opened.
import { DATA, named as fileName } from "../engine/first.js";
import { STATUS, statusRows } from "../engine/modes.js";
import { headline } from "../lib/words.js";
import { day, fmt, h, homes, pct as share, sum, swatch, icon, ICONS } from "./util.js";
const pct = (n, t) => share(n, t).replace("under ", "<").replace("over ", ">"),
  month = (d) => new Date(d + "T00:00").toLocaleDateString("en-AU", { month: "short", year: "numeric" }),
  GAP = 120 * 864e5,
  LISTED = "2023-11-05", // NBN's data had no upgrade status or target date before this
  ms = (p) => Date.parse(p.date);
// Some checks missed part of a suburb (Calwell lost 800 homes for two months). A date with far fewer addresses than those around it is left out rather than drawn as a jump, but never the newest one.
export const steady = (l) => {
  const t = l.map((p) => sum(p.techs));
  return l.filter((p, i) => {
    const near = t.slice(Math.max(0, i - 4), i + 5).sort((a, b) => a - b);
    return t[i] && (i === l.length - 1 || t[i] >= 0.85 * near[near.length >> 1]);
  });
};
export function setupHistory(app, head) {
  const { e, MODES } = app,
    TECHS = MODES.connection.rows,
    F = STATUS,
    UP = F.rows.slice(0, 4);
  let regions = null,
    timer = 0,
    pts = [],
    at = 0,
    ui = null,
    me = 0;
  async function series(ctx, areas) {
    if (ctx.s) {
      const some =
        ctx.list &&
        (await e.series(
          ctx.s.key,
          ctx.list.map((a) => a.i),
        ));
      ctx.whole = !!ctx.list && !some;
      const out = steady(some || (await e.series(ctx.s.key)));
      for (const p of out)
        if (p.counts) {
          p.kinds = new Array(F.rows.length).fill(0);
          p.counts.forEach((n, i) => (p.kinds[F.to[i]] += n));
        }
      return out;
    }
    regions ??= await fetch(DATA + fileName("regions.json")).then((r) => {
      if (!r.ok) throw 0;
      return r.json();
    });
    const { level, ids } = ctx.r,
      col = { area: null, region: 1, city: 2, state: 3, states: 3 }[level];
    const mine = regions.data
        .map((_, k) => k)
        .filter(
          (k) =>
            level === "country" ||
            !ids ||
            (level === "area" ? ids.includes(k) : ids.includes(areas.areas[k][col])),
        ),
      out = regions.dates.map((date) => ({
        date,
        techs: new Array(8).fill(0),
        counts: regions.status ? new Array(11).fill(0) : null,
        miss: 0,
      })); // stored as changes from the date before
    for (const k of mine) {
      const run = new Array(8).fill(0);
      let on = false;
      regions.data[k].forEach((d, i) => {
        if (d) {
          d.forEach((n, t) => (run[t] += n));
          on = true;
        }
        if (!on) out[i].miss++;
        run.forEach((n, t) => (out[i].techs[t] += n));
      });
    }
    if (regions.status) {
      for (const k of mine) {
        const run = new Array(11).fill(0);
        regions.status[k].forEach((d, i) => {
          if (d) d.forEach((n, t) => (run[t] += n));
          run.forEach((n, t) => (out[i].counts[t] += n));
        });
      }
      for (const p of out) {
        p.kinds = new Array(F.rows.length).fill(0);
        p.counts.forEach((n, t) => (p.kinds[F.to[t]] += n));
      }
    }
    return steady(out.filter((p) => !p.miss));
  }
  // One stack in the map's own colours: has fibre, can order, coming, can apply. Where only connection totals exist it is just the green part. The stretch without checks is joined up and drawn paler.
  const days = (i) => Math.round((ms(pts[i]) - ms(pts[0])) / 864e5),
    nearest = (d) => pts.reduce((b, _, i) => (Math.abs(days(i) - d) < Math.abs(days(b) - d) ? i : b), 0); // the handle sits on the date it shows
  const parts = (p) => {
    const l = p.kinds,
      n = sum(l || p.techs);
    return l ? UP.map((_, i) => l[i] / n) : [p.techs[0] / n];
  };
  function chart() {
    const a = ms(pts[0]),
      z = ms(pts.at(-1)),
      X = (p) => (1000 * (ms(p) - a)) / (z - a || 1),
      H = 110,
      all = pts.map(parts),
      most = Math.max(...all.map(sum)),
      top = [0.1, 0.25, 0.5, 1].find((t) => t >= most * 1.05) || 1,
      low = pts.map(() => 0),
      paths = [],
      pt = (v, i) => `${X(pts[i]).toFixed(1)} ${(H * (1 - v / top)).toFixed(1)}`;
    all[0].forEach((_, t) => {
      const up = all.map((v, i) => low[i] + v[t]);
      if (all.some((v) => v[t] > 0.002))
        paths.push(
          h("svg:path", {
            d: `M${up.map(pt).join("L")}L${low.map(pt).reverse().join("L")}Z`,
            fill: UP[t].colour,
            stroke: "#fff",
            "stroke-width": 1,
            "vector-effect": "non-scaling-stroke",
          }),
        );
      up.forEach((v, i) => (low[i] = v));
    });
    const gaps = pts.flatMap((p, i) =>
        i && ms(p) - ms(pts[i - 1]) > GAP
          ? [
              h("span", {
                cls: "gap",
                style: `left:${X(pts[i - 1]) / 10}%;width:${(X(p) - X(pts[i - 1])) / 10}%`,
              }),
            ]
          : [],
      ),
      years = [];
    for (let y = new Date(a).getFullYear() + 1; Date.parse(y + "-01-01") < z; y++)
      years.push(
        h("span", { style: `left:${(100 * (Date.parse(y + "-01-01") - a)) / (z - a)}%` }, String(y)),
      );
    return h(
      "div",
      { cls: "hist" },
      h("p", { cls: "scale small soft" }, h("span", {}, "Share of addresses"), h("span", {}, pct(top, 1))),
      h(
        "div",
        { cls: "plot" },
        h("svg", { viewBox: `0 0 1000 ${H}`, preserveAspectRatio: "none", "aria-hidden": "true" }, paths),
        gaps,
        ui.mark,
        ui.range,
      ),
      h("div", { cls: "years", "aria-hidden": "true" }, years),
    );
  }
  const follows = (ctx) => !e.near || !!ctx.s?.history;
  let sending = false,
    wanted;
  async function send(d) {
    wanted = d;
    if (sending) return;
    sending = true;
    while (wanted !== undefined) {
      const x = wanted;
      wanted = undefined;
      await e.setDate(x).catch(() => {});
    }
    sending = false;
  }
  function set(i, move, ctx) {
    at = i;
    const last = i === pts.length - 1,
      p = pts[last ? 0 : i],
      now = pts.at(-1),
      a = sum(p.techs),
      z = sum(now.techs),
      when = ctx.s ? day(p.date) : month(p.date); // a region's figures come from many checks
    ui.range.value = days(i);
    ui.mark.style.left = `${(100 * (ms(pts[i]) - ms(pts[0]))) / (ms(now) - ms(pts[0]) || 1)}%`;
    ui.range.setAttribute(
      "aria-valuetext",
      `${last ? "Today" : when}, ${last ? pct(now.techs[0], z) : pct(p.techs[0], a)} on full fibre`,
    );
    ui.then.textContent = when;
    const unlisted = (r) => p.date < LISTED && (r === UP[2] || r === UP[3]),
      line = ([r, x, y]) =>
        h(
          "tr",
          {},
          h("th", { scope: "row" }, r.colour ? swatch(r) : "", r.label),
          h(
            "td",
            {},
            unlisted(r)
              ? [h("span", { "aria-hidden": "true" }, "–"), h("span", { cls: "vh" }, "Not listed yet")]
              : pct(x, 1),
          ),
          h("td", {}, h("b", {}, pct(y, 1))),
        ),
      real = ([, x, y]) => x >= 0.0005 || y >= 0.0005,
      ups = p.kinds
        ? UP.map((r, t) => [r, p.kinds[t] / sum(p.kinds), now.kinds[t] / sum(now.kinds)]).filter(real)
        : [];
    ui.rows.replaceChildren(
      ...(p.kinds
        ? [
            [
              { label: "Has or can order fibre" },
              (p.kinds[0] + p.kinds[1]) / sum(p.kinds),
              (now.kinds[0] + now.kinds[1]) / sum(now.kinds),
            ],
          ].map(line)
        : []),
      ...ups.map(line),
      ups.some(([r]) => unlisted(r))
        ? h(
            "tr",
            { cls: "sub" },
            h("th", { colspan: 3 }, "NBN didn't list most planned upgrades until November 2023."),
          )
        : "",
      p.kinds ? h("tr", { cls: "sub" }, h("th", { colspan: 3 }, "Connected by")) : "",
      ...TECHS.map((r, t) => [{ label: r.label }, p.techs[t] / a, now.techs[t] / z])
        .filter(real)
        .map(line),
    );
    // The same headline as on the other tabs: with choices, how many addresses they leave. The table compares then with now.
    // Looking back, the date the map is on takes the postcode's place beside the name, and the headline is that date's too.
    // Only choices made by today's status or connection keep today's, and say so: that's what picked the addresses.
    const s = ctx.s,
      back = !last && follows(ctx),
      n = ctx.list && !ctx.whole ? ctx.list.length : 0,
      kinds = app.filters.chosen.map((c) => c.kind),
      road = kinds.includes("street") && !kinds.includes("status") && !kinds.includes("date"),
      past = back && p.counts && (!n || kinds.every((k) => k === "street")),
      shown = past ? p : now,
      [figure, says, of] = shown.counts
        ? headline(shown.counts, past)
        : [share(now.techs[0], z), "have fibre", ""],
      total = n ? app.filters.total : 0, // the suburb's own figures are for the date the map is on
      today = back && !past ? " today" : "",
      say = says + today;
    const [big, text, picked] =
      n && !road
        ? [fmt(n), `of ${homes(total)}${today}`, ctx.picked()]
        : n
          ? [figure, `${homes(n)}: ${ctx.picked()}`, say]
          : ctx.whole
            ? [figure, `All of ${s.name}`, of + say]
            : [figure, `${of}${s || ctx.r.whole ? "" : "of the whole area "}${say}`];
    head(
      s ? s.name : ctx.r.name,
      back
        ? h("span", {}, s ? s.state + ", " : "", h("span", { cls: s ? "day" : "month" }, when))
        : s
          ? `${s.state} ${s.postcode || ""}`
          : null,
      big,
      text,
      shown.counts ? statusRows(shown.counts) : ctx.rows,
      n && !road ? total : past ? a : z,
      n || undefined,
      picked,
    );
    if (move && follows(ctx)) send(last ? null : p.date);
  }
  const stop = () => {
    clearInterval(timer);
    timer = 0;
    wanted = undefined;
    ui?.play.replaceChildren(icon(ICONS.play, 16), "Play");
  };
  return {
    stop,
    follows,
    async show(box, ctx, areas, still) {
      stop();
      const run = ++me;
      box.replaceChildren(h("p", { cls: "soft small" }, "Loading"));
      let l;
      try {
        l = await series(ctx, areas);
      } catch {
        return (
          run === me &&
          still() &&
          box.replaceChildren(
            h("p", {}, "The history didn't load. Check your connection."),
            h("button", { cls: "btn", onclick: () => this.show(box, ctx, areas, still) }, "Try again"),
          )
        );
      }
      if (run !== me || !still()) return;
      pts = l;
      if (pts.length < 2)
        return box.replaceChildren(h("p", { cls: "small" }, "We don't have enough past records here."));
      ui = {
        mark: h("i", { cls: "mark" }),
        range: h("input", {
          type: "range",
          min: 0,
          max: days(pts.length - 1),
          step: 1,
          "aria-label": "Compare with",
          oninput: () => {
            stop();
            set(nearest(+ui.range.value), true, ctx);
          },
          onkeydown: (ev) => {
            const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[ev.key];
            if (d) {
              ev.preventDefault();
              stop();
              set(Math.max(0, Math.min(pts.length - 1, at + d)), true, ctx);
            }
          },
        }),
        then: h("th", { scope: "col" }),
        rows: h("tbody"),
        play: h(
          "button",
          {
            cls: "btn play",
            onclick: () => {
              if (timer) return stop();
              if (at >= pts.length - 1) set(0, true, ctx);
              ui.play.replaceChildren(icon(ICONS.pause, 16), "Pause");
              timer = setInterval(
                () => {
                  if (sending) return;
                  at >= pts.length - 1 ? stop() : set(at + 1, true, ctx);
                },
                app.slow ? 800 : 350,
              );
            },
          },
          icon(ICONS.play, 16),
          "Play",
        ),
      };
      const note = [
          follows(ctx) || ctx.whole ? "" : "The map stays on today here: past records are only totals.",
          pts.some((p, i) => i && ms(p) - ms(pts[i - 1]) > GAP)
            ? "The paler part is estimated: there were no checks then."
            : "",
        ]
          .filter(Boolean)
          .join(" "),
        whole = ctx.whole
          ? h(
              "p",
              { cls: "small", style: "margin-top:6px" },
              `This shows all of ${ctx.s.name}. We don't have past records for just your choice here yet.`,
            )
          : "";
      const bare = pts.every((p) => sum(parts(p)) < 0.0005); // satellite and wireless country: an empty chart says nothing
      box.replaceChildren(
        whole,
        ...(bare
          ? [
              h(
                "p",
                { style: "margin:10px 0" },
                `No fibre or fibre upgrades listed at any check since ${month(pts[0].date)}.`,
              ),
            ]
          : [
              chart(),
              h("div", { cls: "hrow" }, h("span", { cls: "small soft" }, "Drag back to compare"), ui.play),
            ]),
        h(
          "table",
          { cls: "then" },
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              h("th", {}, h("span", { cls: "vh" }, "Connection")),
              ui.then,
              h("th", { scope: "col" }, "Latest"),
            ),
          ),
          ui.rows,
        ),
        note ? h("p", { cls: "small soft" }, note) : "",
      );
      let i = e.date ? 0 : pts.length - 1; // a date before this place's first check shows the first
      if (e.date) {
        pts.forEach((p, k) => {
          if (p.date <= e.date) i = k;
        });
      }
      set(i, false, ctx);
    },
  };
}
