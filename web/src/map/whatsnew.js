// For people who used the old site: a small bar once, and a short window if they want it.
import { $, h } from "./util.js";
import { show } from "./window.js";
const seen = () => {
  try {
    localStorage.setItem("nbn-combined-news", "1");
  } catch {}
};
export function bar(app) {
  const t = $("toast");
  t.setAttribute("role", "region");
  t.setAttribute("aria-label", "What's new");
  const gone = () => {
    t.hidden = true;
    t.setAttribute("role", "alert");
    t.removeAttribute("aria-label");
    seen();
  };
  t.replaceChildren(
    h("span", {}, "The map has changed"),
    h(
      "button",
      {
        onclick: () => {
          gone();
          open(app);
        },
      },
      "What's new",
    ),
    h("button", { onclick: gone }, "Close"),
  );
  t.hidden = false;
}
const pic = (...k) =>
    h(
      "svg",
      {
        viewBox: "0 0 96 64",
        width: 96,
        height: 64,
        "aria-hidden": "true",
        style: "flex:none;background:#f2f4f2;border-radius:6px",
      },
      k,
    ),
  c = (cx, cy, r, fill, stroke) =>
    h("svg:circle", { cx, cy, r, fill, stroke, "stroke-width": stroke ? 1.5 : null });
export function open(app) {
  seen();
  const item = (p, t, x) =>
    h(
      "div",
      { style: "display:flex;gap:14px;margin-top:18px;align-items:flex-start" },
      p,
      h("div", {}, h("h3", {}, t), h("p", { style: "font-size:15px" }, x)),
    );
  const d = show(app, "news", "What's new", [
    item(
      pic(
        h("svg:rect", { x: 8, y: 22, width: 80, height: 20, rx: 5, fill: "#fff", stroke: "#8a938e" }),
        h("svg:text", { x: 15, y: 36, "font-size": 10, fill: "#1b211f" }, "12 Smith St"),
      ),
      "Search for your address",
      "Type a street number and name to see what NBN lists for that home.",
    ),
    item(
      pic(
        ["#dbe2d6", "#bfd8c9", "#86b9a0", "#3f8f6e", "#bfd8c9", "#3f8f6e"].map((f, i) =>
          h("svg:rect", { x: 9 + (i % 3) * 27, y: 9 + (i > 2 ? 24 : 0), width: 25, height: 22, fill: f }),
        ),
      ),
      "The whole country in one map",
      "Move anywhere and the addresses appear. No need to pick a suburb first.",
    ),
    item(
      pic(c(20, 22, 6, "#1d7044"), c(42, 40, 6, "#1557ff"), c(64, 22, 6, "#6f9df8"), c(80, 44, 6, "#e3bd62")),
      "Colours that answer the main question",
      "Green has fibre, blue can order it now (that used to be light green), pale blue is coming. Homes with no fibre planned yet show what they use now: yellow for cable, orange for FTTC, red for FTTN and FTTB.",
    ),
    item(
      pic(
        c(48, 28, 15, "#1d7044"),
        h(
          "svg:text",
          { x: 48, y: 57, "text-anchor": "middle", "font-size": 10, "font-weight": 600, fill: "#1b211f" },
          "Unit 1204",
        ),
      ),
      "Apartments share one dot",
      "Tap it to search every unit in the building.",
    ),
    item(
      pic(
        h("svg:path", { d: "M8 50L30 44L52 36L88 16V56H8Z", fill: "#dcebe3" }),
        h("svg:path", { d: "M8 50L30 44L52 36L88 16", fill: "none", stroke: "#1d7044", "stroke-width": 2 }),
        c(52, 36, 5, "#1b211f"),
      ),
      "History",
      "See how any suburb or region has changed since 2023, month by month.",
    ),
    h(
      "div",
      { style: "display:flex;flex-wrap:wrap;gap:10px;margin-top:24px" },
      h("button", { cls: "btn main", onclick: () => d.close() }, "Go to the map"),
    ),
  ]);
  d.style.maxWidth = "min(560px,100vw)";
}
