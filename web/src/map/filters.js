// The filters someone has chosen, the homes that are left, and those homes on the map (everything else fades).
// One choice per question: status (or a target date, which is a finer status), connection, street. Counting is in facets.js.
import { STATUS } from "../engine/modes.js";
import { createFacets } from "./facets.js";
const EMPTY = { type: "FeatureCollection", features: [] },
  LAYERS = ["lit-dots", "lit-fade"],
  KINDS = ["status", "date", "tech", "street"];
export const TECH = {
  FTTP: "Full fibre",
  HFC: "Cable (HFC)",
  FTTC: "FTTC",
  FTTN: "FTTN",
  FTTB: "FTTB",
  WIRELESS: "Fixed wireless",
  SATELLITE: "Satellite",
  NULL: "Unknown connection",
};
const SPAN = { Mar: "Jan–Mar", Jun: "Apr–Jun", Sep: "Jul–Sep", Dec: "Oct–Dec" };
export const shortDate = (q) =>
  q === "built"
    ? "Being built"
    : q === "none"
      ? "No date yet"
      : SPAN[q.slice(0, 3)]
        ? `${SPAN[q.slice(0, 3)]} ${q.slice(4)}`
        : q;
export function setupFilters(app) {
  const { e, map, MODES } = app,
    F = STATUS,
    DOT = MODES.fibre,
    row = (a) => F.rows[F.to[a.kind]],
    cache = new Map();
  let key = null,
    f = null,
    turn = 0,
    own = false,
    drawn = 0,
    back = null; // back: the view before anything was chosen
  const load = async (k) => {
    const date = e.suburb(k)?.date,
      hit = cache.get(k);
    if (hit?.date === date && hit) return hit.f;
    const { addresses } = await e.details(k);
    if (cache.size > 5) cache.delete(cache.keys().next().value);
    const x = createFacets(addresses, {
      status: (a) => row(a).id,
      date: (a) => (a.kind === 2 ? "built" : a.kind === 3 ? a.quarter || "none" : null),
      tech: (a) => a.tech,
      street: (a) => a.street,
    });
    cache.set(k, { f: x, date });
    return x;
  };
  const label = ({ kind, value }) =>
    kind === "status"
      ? F.rows.find((r) => r.id === value).label
      : kind === "tech"
        ? TECH[value]
        : kind === "date"
          ? value === "built"
            ? "Being built"
            : value === "none"
              ? "Coming, no date yet"
              : `Coming ${shortDate(value)}`
          : value;
  const colour = ({ kind, value }) =>
    kind === "status" ? F.rows.find((r) => r.id === value) : kind === "date" ? F.rows[2] : null;
  function features(then) {
    const spots = new Map();
    for (const a of f.list) {
      const k = then ? then[a.i] : a.kind,
        r = k < 0 ? null : DOT.rows[DOT.to[k]],
        s = spots.get(a.point) || { a, n: 0, by: new Map() };
      s.n++;
      if (r) s.by.set(r, (s.by.get(r) || 0) + 1);
      spots.set(a.point, s);
    }
    return {
      type: "FeatureCollection",
      features: [...spots.values()]
        .filter((s) => s.by.size)
        .map(({ a, n, by }) => {
          const r = [...by].sort((p, q) => q[1] - p[1])[0][0];
          return {
            type: "Feature",
            geometry: { type: "Point", coordinates: [a.lon, a.lat] },
            properties: { c: r.colour, o: r.outline || "#fff", g: Math.min(2.2, 1 + 0.12 * Math.log2(n)) },
          };
        }),
    };
  }
  function paint() {
    const on = !!f?.any && e.near && (!e.date || !!e.suburb(key)?.history);
    if (!on) {
      if (map.style)
        for (const id of LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
      return;
    }
    if (!map.getSource("lit-dots")) {
      const size = (k) => ["*", ["get", "g"], k],
        order = map.getLayersOrder(),
        above = order[order.indexOf("dots") + 1];
      map.addSource("lit-fade", {
        type: "geojson",
        data: {
          type: "Feature",
          properties: {},
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [90, -60],
                [180, -60],
                [180, 5],
                [90, 5],
                [90, -60],
              ],
            ],
          },
        },
      });
      map.addSource("lit-dots", { type: "geojson", data: EMPTY });
      map.addLayer(
        {
          id: "lit-fade",
          type: "fill",
          source: "lit-fade",
          paint: { "fill-color": "#f7f8f6", "fill-opacity": 0.86 },
        },
        above,
      );
      map.addLayer(
        {
          id: "lit-dots",
          type: "circle",
          source: "lit-dots",
          paint: {
            "circle-color": ["get", "c"],
            "circle-stroke-color": ["get", "o"],
            "circle-stroke-width": 1,
            "circle-radius": [
              "interpolate",
              ["exponential", 1.6],
              ["zoom"],
              9,
              size(1.4),
              12,
              size(2),
              14,
              size(3),
              16,
              size(4.8),
              18,
              size(7.5),
            ],
          },
        },
        above,
      );
    }
    for (const id of LAYERS) map.setLayoutProperty(id, "visibility", "visible");
    if (!e.date) return map.getSource("lit-dots").setData(features());
    const me = ++drawn;
    e.kindsThen(key).then(
      (then) => me === drawn && e.date && f && map.getSource("lit-dots").setData(features(then)),
      () => {},
    );
  }
  const swapTo = (next, k, want) => {
    if (f && f !== next) f.clear();
    next.set(want);
    f = next;
    key = k;
  }; // the suburb left behind forgets its filters, or its own numbers would be wrong next time
  function changed(move) {
    if (f && !f.any) {
      app.panel.box.keep(key);
      f = null;
      key = null;
      if (back && move !== null) {
        map.easeTo({ ...back, duration: app.calm.matches ? 0 : 500 }, { own: true });
      }
      back = null;
    }
    paint();
    history.replaceState(history.state || { nbn: 1 }, "", e.url());
    app.panel?.redraw();
    if (f && move) show();
  }
  function show() {
    // go to the homes that are left, leaving out a few stragglers, and never so far out that dots turn into shapes
    const l = f.list;
    if (!l.length) return;
    const p = nbnPad(),
      phone = app.sheet.phone.matches,
      x = l.map((a) => a.lon).sort((a, b) => a - b),
      y = l.map((a) => a.lat).sort((a, b) => a - b),
      cut = l.length > 100 ? Math.floor(l.length * 0.01) : 0,
      z = l.length - 1 - cut;
    const c = map.cameraForBounds(
      [
        [x[cut], y[cut]],
        [x[z], y[z]],
      ],
      {
        padding: phone
          ? { top: 84, bottom: Math.min(app.sheet.height, innerHeight * 0.56) + 10, left: 30, right: 30 } // it may be pulled up
          : { top: 50, bottom: 60, left: p.left + 20, right: 80 },
        maxZoom: 17,
      },
    );
    if (c)
      map.easeTo(
        {
          center: c.center,
          zoom: Math.max(c.zoom, e.dotsZoom() + 0.05),
          duration: app.calm.matches ? 0 : 600,
        },
        { own: true },
      );
  }
  const api = {
    get key() {
      return f?.any ? key : null;
    },
    get active() {
      return !!f?.any;
    },
    get chosen() {
      return f ? f.chosen.map((c) => ({ ...c, label: label(c), row: colour(c) })) : [];
    },
    get list() {
      return f?.any ? f.list : null;
    },
    get total() {
      return f?.total;
    },
    load,
    has: (kind, v) => !!f?.has(kind, v),
    counts: (kind, ...also) => f.counts(kind, ...also),
    rowId: (a) => row(a).id,
    async choose(k, kind, value) {
      const me = ++turn;
      let next;
      try {
        next = await load(k);
      } catch {
        return app.toast("Those addresses didn't load. Check your connection.", () =>
          api.choose(k, kind, value),
        );
      }
      if (me !== turn) return;
      if (next !== f) {
        swapTo(next, k, f && key !== k ? values(f) : {});
      }
      if (e.filter) e.setFilter(null);
      if (e.selected) e.select(null);
      const was = f.has("date", value);
      back ??= { center: map.getCenter(), zoom: map.getZoom() };
      if (kind === "status") f.clear("date");
      if (kind === "date") f.clear("status");
      f.only(kind, value);
      if (was && kind === "date" && !f.has("date", value)) f.only("status", "coming");
      changed("fit"); // letting go of a date goes back to everything that's coming
    },
    drop(kind) {
      if (!f) return;
      f.clear(kind);
      changed("fit");
    },
    clear(quiet) {
      turn++;
      if (!f) return;
      f.clear();
      if (quiet) {
        f = null;
        key = null;
        paint();
        return app.panel.redraw();
      }
      changed();
    },
    query() {
      return f?.any ? Object.fromEntries(f.chosen.map((c) => [c.kind, String(c.value)])) : {};
    },
    /** Says whether it worked: something else may have been chosen meanwhile. */
    async restore(k, q) {
      const want = Object.fromEntries(KINDS.filter((n) => q[n]).map((n) => [n, [q[n]]]));
      if (!Object.keys(want).length) return true;
      const me = ++turn;
      try {
        const next = await load(k);
        if (me !== turn) return;
        swapTo(next, k, want);
        changed("fit");
        return true;
      } catch {}
    },
  };
  const values = (x) =>
    Object.fromEntries(
      KINDS.map((n) => [n, n === "street" ? [] : x.chosen.filter((c) => c.kind === n).map((c) => c.value)]),
    );
  map.on("movestart", (ev) => {
    own = !!ev.own;
    if (ev.originalEvent) back = null;
  }); // our own move to the homes that are left doesn't count as going to another suburb
  e.on("mode", paint);
  e.on("time", paint);
  let was = null;
  e.on("change", () => {
    if (f?.any && was !== e.near) {
      was = e.near;
      paint();
    }
  });
  e.on("here", async ({ key: k }) => {
    if (!f?.any || own || !k || k === key || !e.near) return;
    const want = values(f),
      me = ++turn;
    try {
      const next = await load(k);
      if (me !== turn || !f?.any) return;
      swapTo(next, k, want);
      changed();
    } catch {}
  }); // the same filters carry on in the next suburb, except its street
  return api;
}
