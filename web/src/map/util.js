// Small helpers. Text always goes in as text, never as HTML.
export const $ = (id) => document.getElementById(id);
export function h(tag, props = {}, ...kids) {
  const el =
    tag === "svg" || tag.startsWith("svg:")
      ? document.createElementNS("http://www.w3.org/2000/svg", tag.replace("svg:", ""))
      : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k === "cls" ? "class" : k, v === true ? "" : v);
  }
  el.append(
    ...kids
      .flat(3)
      .filter((x) => x != null && x !== false)
      .map((x) => (x instanceof Node ? x : String(x))),
  );
  return el;
}
const nf = new Intl.NumberFormat("en-AU");
export const fmt = (n) => nf.format(n);
export const big = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + " million" : fmt(n));
export const brief = (n, t) => pct(n, t).replace("under ", "<").replace("over ", ">"); // for columns of figures
export const pct = (n, t) => {
  const p = t ? (100 * n) / t : 0;
  return p > 0 && p < 1 ? "under 1%" : p > 99 && p < 100 ? "over 99%" : Math.round(p) + "%";
};
export const day = (d) =>
  new Date(d + "T00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
export const homes = (n) => fmt(n) + (n === 1 ? " address" : " addresses");
export const sum = (a) => a.reduce((x, y) => x + y, 0);
export const swatch = (r) =>
  h("span", {
    cls: "sw",
    style: r.mixed
      ? "border:0;background:conic-gradient(#e3bd62 0 34%,#d17a72 0 67%,#e39a5c 0)"
      : `background:${r.colour};border-color:${r.outline || r.colour}`,
  });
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
export const icon = (d, size = 20) =>
  h(
    "svg",
    {
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    },
    h("svg:path", { d }),
  );
export const ICONS = {
  play: "M7 4.5v15l12-7.5z",
  pause: "M8 5v14M16 5v14",
  back: "M15 5l-7 7 7 7",
  close: "M6 6l12 12M18 6L6 18",
  share: "M12 15V4M8 7.5L12 3.5l4 4M5 12v7h14v-7",
  go: "M9 5l7 7-7 7",
};
// A line over time. points: [[date, value 0-100 or null], ...]. Stretches to its box, so labels are HTML outside it.
export function line(
  points,
  { height = 60, top = null, mark = null, fill = "#dcebe3", stroke = "#1d7044" } = {},
) {
  const t = points.map((p) => Date.parse(p[0])),
    a = t[0],
    b = t.at(-1),
    max = top ?? Math.max(5, ...points.map((p) => p[1] || 0)) * 1.08,
    W = 1000,
    x = (v) => ((v - a) / (b - a || 1)) * W,
    y = (v) => height - 1 - (v / max) * (height - 3),
    run = points
      .map((p, i) => (p[1] == null ? null : [x(t[i]).toFixed(1), y(p[1]).toFixed(1)]))
      .filter(Boolean);
  if (run.length < 2) return h("svg", { viewBox: `0 0 ${W} ${height}`, height });
  const d = "M" + run.map((p) => p.join(" ")).join("L");
  return h(
    "svg",
    {
      viewBox: `0 0 ${W} ${height}`,
      preserveAspectRatio: "none",
      height,
      cls: "line",
      "aria-hidden": "true",
    },
    fill && h("svg:path", { d: `${d}L${run.at(-1)[0]} ${height}L${run[0][0]} ${height}Z`, fill }),
    h("svg:path", {
      d,
      fill: "none",
      stroke,
      "stroke-width": 2,
      "stroke-linejoin": "round",
      "vector-effect": "non-scaling-stroke",
    }),
    mark &&
      h("svg:line", {
        x1: x(Date.parse(mark)),
        x2: x(Date.parse(mark)),
        y1: 0,
        y2: height,
        stroke: "#1b211f",
        "stroke-width": 1.5,
        "vector-effect": "non-scaling-stroke",
      }),
  );
}
// A labelled bar for the statistics window
export const meter = (label, n, total, colour = "#6f7a75", max = total) =>
  h(
    "div",
    { style: "padding:6px 0;font-size:14px" },
    h(
      "div",
      { style: "display:flex;justify-content:space-between;gap:10px" },
      h("span", {}, label),
      h("span", {}, h("b", {}, fmt(n)), total ? h("span", { cls: "soft" }, ` ${pct(n, total)}`) : ""),
    ),
    h("div", {
      style: `height:7px;margin-top:4px;border-radius:0 3px 3px 0;min-width:2px;width:${(100 * n) / max}%;background:${colour}`,
    }),
  );
