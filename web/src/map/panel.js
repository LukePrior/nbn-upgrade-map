// Everything in the panel: the place in view, the colours, and the card for whatever was tapped.
import { $, h, fmt, big, pct, day, homes, sum, swatch, icon, ICONS, STATES } from "./util.js";
import { segments } from "../lib/box.js";
import { headline } from "../lib/words.js";
import { setupBox } from "./box.js";
import { NBN_CHECK_URL } from "../core.js";
const QUARTER = {
  Mar: ["January to March", 3],
  Jun: ["April to June", 6],
  Sep: ["July to September", 9],
  Dec: ["October to December", 12],
};
// Say something to screen readers when the card is about something new
let sayTimer = 0;
export const announce = (text) => {
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => {
    $("live").textContent = text();
  }, 900);
};
export const quarterName = (q) => {
  const [m, y] = q.split(" ");
  return QUARTER[m] ? `${QUARTER[m][0]} ${y}` : q;
};

export const bar = (rows, total) =>
  h(
    "div",
    {
      cls: "bar",
      role: "img",
      "aria-label": rows
        .filter((r) => r.count)
        .map((r) => `${r.label} ${pct(r.count, total)}`)
        .join(", "),
    },
    segments(rows, total).map((style) => h("i", { style })),
  );
export const drawer = (title, make, open = false) => {
  const d = h("details", { cls: "dr" }, h("summary", {}, title), h("div", { cls: "in" })),
    fill = async () => {
      if (!d.open || d.done) return;
      d.done = true;
      const box = d.lastElementChild;
      box.replaceChildren(h("p", { cls: "soft small" }, "Loading"));
      try {
        box.replaceChildren(...[await make()].flat());
      } catch {
        d.done = false;
        box.replaceChildren(
          h("p", { cls: "small" }, "That didn't load. "),
          h("button", { cls: "btn", onclick: fill }, "Try again"),
        );
      }
    };
  d.addEventListener("toggle", fill);
  if (open) d.open = true;
  return d;
};

export function nearby(app, all, key) {
  // the six closest suburbs
  const me = all.find((x) => x.key === key),
    l = all
      .filter(
        (x) =>
          x.key !== key && x.total >= 50 && Math.abs(x.lat - me.lat) < 0.5 && Math.abs(x.lon - me.lon) < 0.5,
      )
      .map((x) => [Math.hypot((x.lon - me.lon) * 0.83, x.lat - me.lat), x])
      .sort((a, b) => a[0] - b[0])
      .slice(0, 6);
  return h(
    "div",
    {},
    l.map(([, x]) =>
      h(
        "button",
        { cls: "item small", onclick: () => app.go(x.key) },
        x.name,
        h("b", { cls: "n" }, pct(x.counts[0] + x.counts[1], x.total)),
      ),
    ),
  );
}

export function setupPanel(app) {
  const { e, map, sheet } = app,
    card = $("card"),
    place = $("place"),
    pop = $("pop"),
    explore = $("explore");
  let special = null;
  const box = setupBox(app, () => loadParts());

  // ---- cards ----
  // On a wide screen a home opens beside its dot and the card stays put. On a phone it takes over the sheet.
  let shown = false,
    popAt = null;
  const beside = () => !sheet.phone.matches && special === null && e.selected;
  function follow() {
    if (!popAt) return;
    const p = map.project(popAt.at);
    pop.style.transform = `translate(${Math.round(p.x + popAt.x)}px,${Math.round(p.y + popAt.y)}px)`;
  }
  function settle() {
    const s = e.selected;
    if (!s || pop.hidden) return;
    const p = map.project([s.lon, s.lat]),
      W = map.getContainer().clientWidth,
      H = map.getContainer().clientHeight,
      w = pop.offsetWidth,
      t = pop.offsetHeight,
      right = p.x + 18 + w < W - 56 || p.x - 18 - w < 392;
    popAt = {
      at: [s.lon, s.lat],
      x: right ? 18 : -18 - w,
      y: Math.max(12, Math.min(H - t - 34, p.y - 40)) - p.y,
    };
    follow();
  }
  map.on("move", follow);
  new ResizeObserver(() => settle()).observe(pop);
  const open = (kids, phone = 1) => {
      const l = [kids].flat(2).filter(Boolean);
      shown = true;
      if (beside()) {
        if (!card.hidden) shut();
        shown = true;
        pop.replaceChildren(...l);
        pop.hidden = false;
        pop.scrollTop = 0;
        return settle();
      }
      pop.hidden = true;
      popAt = null;
      card.replaceChildren(...l);
      card.hidden = false;
      place.hidden = explore.hidden = true;
      $("scroll").scrollTop = 0;
      if (sheet.phone.matches && sheet.at < phone) sheet.set(phone);
    },
    shut = () => {
      shown = false;
      pop.hidden = true;
      popAt = null;
      pop.replaceChildren();
      card.hidden = true;
      card.replaceChildren();
      place.hidden = explore.hidden = false;
    },
    dismiss = () => {
      const back = opener;
      api.clear();
      if (e.selected) e.select(null);
      if (sheet.phone.matches) sheet.set(0);
      // the list may have been drawn again meanwhile, so look for the same words
      const same =
        back && !back.isConnected
          ? [...$("explore").querySelectorAll("button")].find((b) => b.textContent === back.textContent)
          : back;
      (same?.offsetParent ? same : map.getCanvas()).focus({ preventScroll: true });
    };
  const top = (title, small, back) => [
    back
      ? h(
          "button",
          { cls: "link small", style: "margin-left:-4px", onclick: back.run },
          icon(ICONS.back, 18),
          back.text,
        )
      : "",
    h(
      "div",
      { cls: "top" },
      h("h1", { tabindex: "-1" }, title, small ? " " : "", small ? h("small", {}, small) : ""),
      h("button", { cls: "btn icon", "aria-label": "Close", onclick: dismiss }, icon(ICONS.close)),
    ),
  ];
  function bringIntoView(s) {
    const p = map.project([s.lon, s.lat]),
      H = map.getContainer().clientHeight,
      bottom = sheet.phone.matches ? innerHeight - sheet.height - 50 : H - 60,
      w = map.getContainer().clientWidth,
      left = sheet.phone.matches ? 30 : 400;
    if (p.x < left || p.x > w - 30 || p.y < 90 || p.y > bottom)
      map.panBy([p.x - (left + w) / 2, p.y - (90 + bottom) / 2], { duration: app.calm.matches ? 0 : 300 });
  }

  let opener = null,
    parts = null;
  const loadParts = () =>
    (parts ??= import("./address.js")
      .then((m) => (loadParts.then$?.(m), m).setupAddress({ e, app, open, top, bringIntoView }))
      .catch((x) => {
        parts = null;
        throw x;
      }));
  async function showSelected(s) {
    const on = document.activeElement;
    if (!card.contains(on) && !pop.contains(on)) opener = $("explore").contains(on) ? on : null; // where to go back to
    if (app.wantAll) {
      app.wantAll = false;
      if (s.unit !== null && s.total > 1)
        return void e.select({ key: s.key, point: s.point }, { push: false });
    } // a link to a whole building
    special = null;
    open([top(s.total > 1 && s.unit === null ? homes(s.total) + " here" : "Loading address", s.suburb)]);
    let units, P;
    try {
      [units, P] = await Promise.all([s.units, loadParts()]);
    } catch {
      if (e.selected === s)
        open([
          top("Address didn't load"),
          h("p", {}, "Check your connection."),
          h(
            "button",
            {
              cls: "btn",
              onclick: () => e.select({ key: s.key, point: s.point, unit: s.unit }, { push: false }),
            },
            "Try again",
          ),
        ]);
      return;
    }
    if (e.selected !== s) return;
    const a = s.unit === null ? null : units.find((u) => u.i === s.unit);
    a ? P.address(s, a, units) : P.building(s, units);
    bringIntoView(s);
    if (!pop.hidden) map.once("moveend", settle);
    const inside = pop.hidden ? card : pop;
    const st = [...inside.querySelectorAll(".status")].at(-1),
      t1 = inside.querySelector("h1");
    if (st && t1) {
      st.id = "answer";
      t1.setAttribute("aria-describedby", "answer");
    }
    if (!inside.contains(document.activeElement)) inside.querySelector("h1")?.focus({ preventScroll: true });
  }
  // Zoomed out: a tap on a suburb's shape opens that suburb. Further out, where shapes are too small to aim at, it moves closer.
  function enter(s, p) {
    if (map.getZoom() < 8.8) {
      return map.flyTo({
        center: [s.lon, s.lat],
        zoom: 9.9,
        duration: app.calm.matches ? 0 : 900,
        offset: sheet.phone.matches ? [0, -90] : [170, 0],
      });
    }
    outline(null);
    app.go(s.key);
    hideTip();
  }
  let lined = null;
  const outline = (k) => {
    if (k === lined || !map.getLayer("areas")) return;
    lined = k;
    if (!map.getLayer("area-hover"))
      map.addLayer(
        {
          id: "area-hover",
          type: "line",
          source: "areas",
          paint: { "line-color": "#1b211f", "line-width": 2.5 },
        },
        "homes",
      );
    map.setFilter("area-hover", ["==", ["get", "key"], k || ""]);
  };

  // ---- keeping up with the map, no more often than the device manages ----
  let timer = 0,
    gap = 120;
  const later = () => {
    timer ||= setTimeout(
      () => {
        timer = 0;
        const t = performance.now();
        draw();
        gap = Math.min(900, Math.max(120, (performance.now() - t) * 14));
      },
      map.isMoving() || e.playing ? gap : 30,
    );
  };
  function draw() {
    if (!card.hidden && special !== null) return;
    box.draw();
  }
  e.on("change", later);
  e.on("mode", () => {
    later();
    if (e.selected) showSelected(e.selected);
  });
  e.on("time", () => {
    if (e.selected && !e.playing && shown) {
      clearTimeout(api.t);
      api.t = setTimeout(
        () =>
          e.selected &&
          e.select({ key: e.selected.key, point: e.selected.point, unit: e.selected.unit }, { push: false }),
        400,
      );
    }
  });
  e.on("select", (s) => {
    if (s) showSelected(s);
    else if (special === null) {
      shut();
      later();
    }
  });

  // ---- tapping and pointing at suburbs when zoomed out ----
  const suburbAt = (p) => {
    const all = box.all;
    if (!all || e.near) return null;
    if (map.getZoom() > 8.8 && map.getLayer("areas")) {
      const l = { layers: ["areas"] },
        f =
          map.queryRenderedFeatures([p.x, p.y], l)[0] ||
          map.queryRenderedFeatures(
            [
              [p.x - 8, p.y - 8],
              [p.x + 8, p.y + 8],
            ],
            l,
          )[0]; /* a tap on the line between two */
      if (f) return all.find((s) => s.key === f.properties.key);
    }
    if (map.getZoom() > 9.4) return null;
    let best = null,
      top = 0;
    const c = map.unproject([p.x, p.y]),
      r = (sheet.phone.matches ? 20 : 10) * (360 / (512 * 2 ** map.getZoom()));
    for (const s of all) {
      const d = Math.hypot(s.lon - c.lng, (s.lat - c.lat) * 1.2) / r;
      if (d < 1) {
        const v = Math.sqrt(s.total) * (1.15 - d);
        if (v > top) {
          top = v;
          best = s;
        }
      }
    }
    return best;
  };
  map.on("click", (ev) => {
    if (e.hit(ev.point)[0]) return;
    const s = suburbAt(ev.point);
    if (s) enter(s, ev.point);
    else if (special) {
      api.clear();
      if (sheet.phone.matches) sheet.set(0);
    } else if (sheet.phone.matches && !e.selected) sheet.set(Math.min(sheet.at, 0));
  });
  const tip = $("tip");
  let tipRun = 0;
  const hideTip = () => {
      tipRun++;
      tip.hidden = true;
    },
    tipAt = (p, ...kids) => {
      tip.replaceChildren(...kids.flat(5).filter(Boolean));
      tip.hidden = false;
      const w = map.getContainer().clientWidth;
      tip.style.left = Math.min(p.x + 14, w - tip.offsetWidth - 8) + "px";
      tip.style.top = Math.max(8, p.y - tip.offsetHeight - 10) + "px";
    };
  if (matchMedia("(hover:hover)").matches) {
    let at = null;
    map.on("mousemove", (ev) => {
      const p = (at = ev.point);
      if (map.isMoving()) return hideTip();
      if (!e.near)
        requestAnimationFrame(() => {
          if (at !== p || map.isMoving()) return;
          const s = suburbAt(p);
          map.getCanvas().style.cursor = s ? "pointer" : "";
          outline(s && map.getZoom() >= 8.8 ? s.key : null);
          const [figure, says, of] = s ? headline(s.counts) : [];
          s && !e.date ? tipAt(p, h("b", {}, s.name), ` ${figure} ${of}${says}`) : hideTip();
        });
    });
    map.on("mouseout", () => {
      hideTip();
      outline(null);
    });
    map.on("movestart", () => {
      hideTip();
      outline(null);
    });
    let soon = null;
    loadParts.then$ = (m) => (soon = m.comingWhen);
    let over = "";
    const quietTip = () => {
        over = "";
        hideTip();
      },
      label = (d, name, extra = "") => {
        const s = e.spot(d.key, d.point);
        if (!s) return;
        const p = map.project([s.lon, s.lat]);
        tip.replaceChildren(
          h("b", {}, name || (s.total > 1 ? homes(s.total) : s.rows[0]?.label || "Not in our records yet")),
          ...(name || s.total > 1
            ? s.rows
                .slice(0, 3)
                .flatMap((r) => [
                  h("br"),
                  s.total === 1
                    ? r.label + extra
                    : s.rows.length === 1
                      ? `All: ${r.label}`
                      : `${r.label}: ${fmt(r.count)}`,
                ])
            : []),
        );
        tip.hidden = false;
        const w = map.getContainer().clientWidth;
        tip.style.left = Math.max(8, Math.min(w - tip.offsetWidth - 8, p.x - tip.offsetWidth / 2)) + "px";
        tip.style.top = (p.y - tip.offsetHeight - 14 < 8 ? p.y + 16 : p.y - tip.offsetHeight - 14) + "px";
      };
    map.on("movestart", () => (over = ""));
    e.on("select", quietTip);
    e.on("hover", (d) => {
      const k = d ? d.key + d.point : "";
      if (k === over) return;
      if (!d || (e.selected && e.selected.key + e.selected.point === k)) return quietTip();
      over = k;
      let named = false;
      e.unitsAt(d.key, d.point).then(
        (u) => {
          named = true;
          if (over === k)
            label(
              d,
              u.length === 1 ? u[0].label : null,
              u.length === 1 && u[0].kindThen === undefined && soon ? soon(u[0]) : "",
            );
        },
        () => {},
      );
      requestAnimationFrame(() => !named && over === k && label(d, null));
    });
    const ahead = () => {
      const s = e.here();
      if (s && s.total < 40000) e.details(s.key).catch(() => {});
    };
    e.on("here", () => {
      clearTimeout(ahead.t);
      ahead.t = setTimeout(ahead, 900);
    });
    e.revealed.then(() => (ahead.t = setTimeout(ahead, 900))); // with a mouse, fetch the suburb's addresses early (about 16 kB) so names are there too
  }

  const loadAll = box.loadAll;
  const api = {
    box,
    dismiss,
    later,
    get all() {
      return box.all;
    },
    get special() {
      return special;
    },
    get suburb() {
      return box.whose();
    },
    redraw: box.redraw,
    ready() {
      const run = () => {
        loadAll();
        loadParts().catch(() => {});
      };
      e.here() || first ? (window.requestIdleCallback || ((f) => setTimeout(f, 400)))(run) : run();
    },
    clear() {
      if (special !== null || shown) {
        special = null;
        if (!e.selected) {
          shut();
          later();
        }
      }
    },
    busy(text) {
      special = "busy";
      open([top(text), h("p", { cls: "soft" }, "Opening")]);
    },
    async missing(a, r) {
      if (special !== "busy") return;
      const spots = new Map();
      for (const u of r.nearby) spots.set(u.point, (spots.get(u.point) || 0) + 1);
      const [point, n] = [...spots].sort((x, y) => y[1] - x[1])[0] || [];
      if (n > 1) {
        special = null;
        app.toast(`We don't have ${a.address.split(",")[0]} listed separately. Here's the building.`);
        return e.select({ key: r.suburb.key, point });
      }
      const P = await loadParts().catch(() => null);
      if (special !== "busy") return;
      special = "missing";
      const street = () => {
        api.clear();
        app.filters.choose(r.suburb.key, "street", r.street);
        box.show("place");
      };
      open([
        top("We don't have that address"),
        h("p", {}, a.address),
        h(
          "p",
          { cls: "soft small", style: "margin:6px 0 12px" },
          r.nearby.length
            ? "These are at the same street number."
            : `It isn't in our data for ${r.suburb?.name || "that suburb"}. You can look nearby on the map.`,
        ),
        r.nearby.length && P ? P.cells(r.nearby, (u) => u.label, 40) : "",
        r.street
          ? h(
              "p",
              { style: "margin-bottom:12px" },
              h("button", { cls: "btn", onclick: street }, `Show ${r.street}`),
            )
          : "",
        h(
          "a",
          { cls: "link small", href: NBN_CHECK_URL, target: "_blank", rel: "noopener" },
          "Check on NBN's site",
        ),
      ]);
      if ($("results").hidden) card.querySelector("h1").focus({ preventScroll: true });
    },
  };
  // The suburb's own file brings its name and numbers a second or two before the map is ready
  const q = new URLSearchParams(location.search),
    first = q.get("suburb") || nbnPage.key;
  if (first && !nbnPage.key) {
    $("name").textContent = first
      .replace(/-\d{4}$/, "")
      .replace(/(^|-)([a-z])/g, (m, a, b) => (a ? " " : "") + b.toUpperCase());
    $("lead").textContent = "Loading";
    for (const id of ["bar", "ramp", "rows", "report"]) $(id).replaceChildren();
    document.documentElement.classList.replace("wait", "naming");
  }
  const early = () => {
    const s = window.nbnFirstLook;
    if (s) box.early(s);
  };
  addEventListener("nbn-first", early);
  early();
  return api;
}
