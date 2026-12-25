// Explore: starts the engine, reveals streets and dots together, and passes what's in view to the panel.
import { createEngine, MODES } from "../engine/engine.js";
import { titleCase } from "../core.js";
import { $, h, day, fmt, STATES } from "./util.js";
import { MIN_PAGE } from "../lib/facts.js";
import { sheet } from "./sheet.js";
import { setupPanel } from "./panel.js";
import { setupFilters } from "./filters.js";
import { setupSearch, tidy, closest } from "./search.js";
const calm = matchMedia("(prefers-reduced-motion: reduce)"),
  Q = new URLSearchParams(location.search),
  BETA = location.hostname.startsWith("beta."),
  SITE = BETA ? location.origin + "/" : "https://nbn.lukeprior.com/",
  FEEDBACK = "https://github.com/LukePrior/nbn-upgrade-map/issues/485"; // linked on the beta address only

// The address as it was when the page was opened or Back was pressed. The map keeps rewriting the real one, and could drop the filters before they were read.
let arrived = location.search;
addEventListener("popstate", () => (arrived = location.search), true);

// ---- messages ----
let toastTimer = 0;
export function toast(text, action, label = "Try again") {
  const t = $("toast");
  clearTimeout(toastTimer);
  delete t.dataset.net;
  t.replaceChildren(
    h("span", {}, text),
    action
      ? h(
          "button",
          {
            onclick: () => {
              t.hidden = true;
              action();
            },
          },
          label,
        )
      : "",
    h("button", { onclick: () => (t.hidden = true) }, "Close"),
  );
  t.hidden = false;
  if (!action) toastTimer = setTimeout(() => (t.hidden = true), 7000);
}
const veil = (text, retry) => {
  $("veil").classList.remove("off");
  $("veiltext").textContent = text;
  $("veil").querySelector(".btn")?.remove();
  if (retry) $("veil").append(h("button", { cls: "btn main", onclick: retry }, "Try again"));
};

// ---- the address bar: the engine's own, plus which window is open. A freshly opened place keeps a clean link without a map position. ----
const link = { all: false };
let win = Q.get("view"),
  fresh = !Q.has("at"),
  opened = null,
  asked = location.href;
const home = nbnHome,
  sized = (k) => app.panel?.all?.find((s) => s.key === k) || window.engine?.suburb(k), // the list can come after a quick first search
  hasPage = (k) => k === nbnPage.key || sized(k)?.total >= MIN_PAGE;
// Is this the address of a region's page? The page says so itself; later the list of regions does.
const areaPath = (l) => l.pathname === nbnPage.area || !!app?.panel?.box?.areaAt(l.pathname);
function toURL(s) {
  const q = new URLSearchParams(),
    k = (!s.address && (app.filters?.key || app.panel?.box?.kept)) || s.on || s.suburb, // chosen homes can be centred outside their suburb
    at = s.at.join(",");
  if (fresh) opened = at;
  if (k) {
    q.set("suburb", k.split("/")[1]);
    q.set("state", k.split("/")[0]);
  }
  if (s.address) q.set("address", s.address);
  if (s.date) q.set("date", s.date);
  if (s.show) q.set("show", s.show.join(","));
  if (s.address && window.engine?.selected?.unit === null) q.set("all", "1");
  if (at !== opened || s.address) q.set("at", at);
  if (win) q.set("view", win);
  const area = app?.panel?.box?.held;
  if (area) {
    q.delete("suburb");
    q.delete("state");
  }
  const only = leaving && leaving.key === k ? leaving.only : app.filters?.query();
  for (const [n, v] of Object.entries(only || {})) q.set("only-" + n, v);
  const page = k && !area && hasPage(k);
  if (page) {
    q.delete("suburb");
    q.delete("state");
  }
  const t = q.toString().replace(/%2C/g, ",");
  return (area ? area.path : page ? `/${k.toLowerCase()}/` : "/") + (t ? "?" + t : "");
}
const plain = (path) => {
  try {
    return decodeURIComponent(path); // /act/o%27connor/
  } catch {
    return path;
  }
};
const nowhere = nbnPage.missing && plain(location.pathname); // this page's own address, if it is a made-up one
/** The suburb an address of this site is about, as "NSW/marrickville". */
function suburbIn(l) {
  const q = new URLSearchParams(l.search),
    path = plain(l.pathname);
  if (q.get("suburb") && q.get("state"))
    return q.get("state").toUpperCase() + "/" + q.get("suburb").toLowerCase();
  const p = !areaPath(l) && path !== nowhere && path.match(/^\/([a-z]+)\/([a-z0-9'-]+)\/$/);
  return p ? p[1].toUpperCase() + "/" + p[2] : null;
}
/** The filters of the suburb being left. Its address keeps them until the move is over, or Back would find it without. */
let leaving = null,
  moves = 0;
function depart() {
  const only = app.filters.query();
  if (Object.keys(only).length) leaving = { key: app.filters.key, only }; // on a second move before the first is over, what the first one kept still counts
  return ++moves;
}
function arrive(move) {
  if (!leaving || move !== moves) return;
  leaving = null;
  history.replaceState(history.state, "", e.url());
}
function fromURL(l) {
  asked = l.href;
  const q = new URLSearchParams(l.search),
    at = q.get("at")?.split(",").map(Number),
    d = q.get("date") || "",
    m = q.get("mode"),
    ok = at?.length === 3 && at.every(Number.isFinite);
  win = q.get("view");
  fresh = !ok;
  link.all = q.has("all");
  const key = suburbIn(l);
  return {
    suburb: key,
    address: q.get("address"),
    date: /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) ? d : null,
    mode: Object.keys(MODES).includes(m || "") ? m : null,
    show: q.get("show")?.split(",").filter(Boolean) || null,
    at: ok
      ? at
      : key
        ? null
        : areaPath(l) && l.pathname === nbnPage.area
          ? nbnPage.at
          : [home.center[1], home.center[0], home.zoom],
  };
}

// ---- start ----
let e;
const canvas = $("canvas");
try {
  e = window.engine = createEngine(canvas, {
    homeLabels: false,
    center: home.center,
    zoom: home.zoom,
    toURL,
    fromURL,
    attribution: '<a href="https://data.gov.au/data/dataset/geocoded-national-address-file-g-naf">G-NAF</a>',
    background: "#f7f8f6",
    padding: nbnPad(),
  });
  addEventListener("resize", () => e.setPadding(nbnPad()));
} catch (x) {
  console.error(x);
  document.documentElement.classList.add("nomap");
  document.documentElement.classList.remove("wait"); // the page's own figures are all there will be
  if (!window.maplibregl)
    veil("The map didn't load. Check your connection. The figures are below.", () => location.reload());
  else {
    veil(
      "This browser can't draw the map. It may be out of date, or have graphics acceleration turned off in its settings. The figures are below, and you can check one address on NBN Co's own site.",
    );
    $("veil").append(
      h("a", { href: "https://www.nbnco.com.au/check-address", cls: "btn main" }, "NBN Co address check"),
    );
  }
  throw x;
}
const map = e.map;
if (!sheet.phone.matches)
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
map.getCanvas().setAttribute("aria-label", "Map of NBN addresses. Arrow keys move it, plus and minus zoom.");
map.on("movestart", (ev) => {
  if (ev.originalEvent) fresh = false;
});
map.on("zoomstart", (ev) => {
  if (ev.originalEvent) fresh = false;
}); // a view someone moved to themselves keeps its position in the link

// The engine shows streets and dots in the same frame. Until then the card already has the suburb's name and numbers.
let shown = false,
  wait = 1500;
const tryStreets = () => {
  veil("Loading the street map");
  e.showBasemap();
};
veil("Loading streets and addresses");
e.revealed.then(() => {
  shown = true;
  $("veil").classList.add("off");
  performance.mark("streets-and-dots");
  window.revealed = performance.now();
  panel.ready();
  setTimeout(later, 300);
});
e.on("basemap", ({ ok }) => {
  if (ok) return shown && $("veil").classList.add("off");
  panel.ready();
  veil("The street map didn't load, so the map is hidden. Search and the figures still work.", tryStreets);
});
const index = () =>
  e.searchSuburbs("australia").then(
    () => {
      panel.ready();
      if ($("toast").dataset.net) $("toast").hidden = true;
    },
    () => setTimeout(index, (wait = Math.min(60000, wait * 2))),
  );
e.settled.then(index); // the list of suburbs, asked for again until it arrives
e.on("error", async ({ message, retry }) => {
  if (/that suburb/.test(message)) {
    // the engine can't always tell a misspelt suburb from a lost connection, so look it up in the list
    const all = await e.national().catch(() => null),
      q = new URLSearchParams(location.search),
      key = `${(q.get("state") || "").toUpperCase()}/${(q.get("suburb") || "").toLowerCase()}`;
    if (all && q.get("suburb") && !all.some((s) => s.key === key)) {
      history.replaceState({ nbn: 1 }, "", location.pathname);
      dispatchEvent(new PopStateEvent("popstate"));
      const name = q.get("suburb").replace(/-/g, " "),
        near = closest(all, `${name} ${q.get("state") || ""}`, 1)[0] || closest(all, name, 1)[0];
      panel.ready();
      return near
        ? toast(`No suburb called "${name}".`, () => app.go(near.key), `Open ${near.name}`)
        : toast("There are no NBN addresses in the place that link was for. Try searching for another.");
    }
  }
  if (/load that address/.test(message)) {
    const url = asked;
    return toast(message, () => location.replace(url));
  } // the engine has no retry for this one
  toast(message, retry);
  if (/that suburb/.test(message)) panel.box.unfiltered(); // a filter in the link has nothing to work on
  if (/connection/.test(message)) $("toast").dataset.net = 1;
});

// ---- places ----
const smooth = () => (calm.matches ? 0 : 900);
/** Somewhere new: its name and figures now, not when the map settles, and the keyboard and screen readers go to its name. */
const atName = () => {
  panel.box.draw();
  if ($("results").hidden) $("name").focus({ preventScroll: true });
};
export var app = {
  e,
  map,
  home,
  toast,
  sheet,
  MODES,
  calm,
  get wantAll() {
    return link.all;
  },
  set wantAll(v) {
    link.all = v;
  },
  async go(key) {
    panel.clear();
    const move = app.dark();
    if (e.selected) await e.select(null, { push: false });
    fresh = true;
    if (sheet.phone.matches) sheet.set(0);
    try {
      await e.open(key);
      atName();
    } catch {}
    arrive(move);
  },
  async building(a) {
    panel.clear();
    const move = app.dark();
    if (e.selected) await e.select(null, { push: false });
    fresh = false;
    panel.busy(a.address.split(",")[0]);
    try {
      if ((await e.building(a)) === null) panel.missing(a, { nearby: [] });
    } catch {
      panel.clear();
      toast("Couldn't open that building. Check your connection.", () => app.building(a));
    }
    arrive(move);
  },
  async address(a) {
    panel.clear();
    const move = app.dark();
    if (e.selected) await e.select(null, { push: false });
    fresh = false;
    panel.busy(tidy(a.address));
    try {
      const r = await e.goTo(a);
      if (r && !r.address) panel.missing(a, r); // nothing back: they went somewhere else while it loaded
    } catch {
      panel.clear();
      toast("Couldn't open that address. Check your connection.", () => app.address(a));
    }
    arrive(move);
  },
  zoomTo(center, zoom) {
    /* the middle of the part of the map that can be seen */ fresh = false;
    map.easeTo({ center, zoom, duration: smooth() });
  },
  dark() {
    const move = depart();
    app.filters.clear(true);
    panel.box.forget();
    return move;
  },
  async window(name, push = true) {
    if (name === "news")
      return import("./whatsnew.js")
        .then((m) => m.open(app))
        .catch(() => toast("That didn't load. Check your connection."));
    const m = await (name === "about" ? import("./about.js") : Promise.reject()).catch(() => null);
    if (!m) return toast("That didn't load. Check your connection.", () => app.window(name, push));
    if (push) {
      win = name;
      history.pushState({ nbn: 1, win: name }, "", e.url());
    }
    await m.open(app);
  },
  async area(a) {
    e.leave();
    depart();
    panel.clear();
    app.filters.clear(true);
    if (e.selected) await e.select(null, { push: false });
    fresh = false;
    if (sheet.phone.matches) sheet.set(0);
    leaving = null;
    history.pushState({ nbn: 1 }, "", e.url());
    panel.box.hold(a);
    history.replaceState({ nbn: 1 }, "", e.url());
    atName();
  },
  async country() {
    e.leave();
    depart();
    panel.clear();
    app.filters.clear(true);
    if (e.selected) await e.select(null, { push: false });
    fresh = true; // the plain home page address, until the map is moved
    if (sheet.phone.matches) sheet.set(0);
    leaving = null;
    history.pushState({ nbn: 1 }, "", e.url());
    panel.box.release();
    map.once("moveend", atName); // the heading changes with the view
    map.easeTo({ center: home.center, zoom: home.zoom, duration: app.calm.matches ? 0 : 700 });
  },
  state(k) {
    e.leave();
    app.fit(panel.all.filter((s) => s.state === k));
  },
  fit(list) {
    const big = list.filter((s) => s.total > 50),
      l = big.length ? big : list,
      x = l.map((s) => s.lon).sort((a, b) => a - b),
      y = l.map((s) => s.lat).sort((a, b) => a - b),
      i = Math.floor(l.length * 0.02);
    const edge = 0.012;
    map.fitBounds(
      [
        [x[i] - edge, y[i] - edge],
        [x.at(-1 - i) + edge, y.at(-1 - i) + edge],
      ],
      {
        maxZoom: 13.5,
        padding: app.sheet.phone.matches
          ? { top: 84, bottom: nbnPad().bottom + 10, left: 24, right: 24 }
          : { top: 50, bottom: 50, left: nbnPad().left + 20, right: 70 },
        duration: app.calm.matches ? 0 : 700,
      },
    );
  },
  closed() {
    if (!win) return;
    win = null;
    if (history.state?.win) history.back();
    else history.replaceState({ nbn: 1 }, "", e.url());
  },
  title(name, about) {
    const area = panel?.box?.held; // a region's page keeps its own title and address: they must match what Region.astro wrote
    const t = area
      ? `${area.level === "state" ? area.name : `${area.name}, ${area.state}`} NBN map: fibre rollout by suburb`
      : name
        ? `${name} NBN map: fibre rollout and upgrades`
        : "NBN rollout map of Australia: fibre upgrades by address";
    if (document.title !== t) document.title = t;
    const s = name && hasPage(app.at) && app.at, // small suburbs have no page of their own
      url = SITE + (area ? area.path.slice(1) : s ? s.toLowerCase() + "/" : "");
    document.querySelector("link[rel=canonical]").href = url;
    for (const [k, v] of [
      ["og:title", t],
      ["og:url", url],
      ["og:description", about],
      ["description", about],
    ])
      if (v) document.querySelector(`meta[property="${k}"],meta[name="${k}"]`).content = v;
  },
  at: null,
};
app.filters = setupFilters(app);
const panel = (app.panel = setupPanel(app));
document.addEventListener("click", (ev) => {
  const b = ev.target.closest?.("[data-open]");
  if (b && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey) {
    ev.preventDefault();
    app.opener = b;
    app.window(b.dataset.open);
  }
});
let me = null;
function locate() {
  if (!navigator.geolocation) return toast("This browser can't share your location");
  $("locate").setAttribute("aria-busy", "true");
  navigator.geolocation.getCurrentPosition(
    ({ coords: c }) => {
      $("locate").removeAttribute("aria-busy");
      if (c.longitude < 96 || c.longitude > 168 || c.latitude > -9 || c.latitude < -55)
        return toast("You seem to be outside Australia, so there's nothing to show there");
      e.leave();
      panel.clear();
      if (e.selected) e.select(null);
      fresh = false;
      me ||= new maplibregl.Marker({
        element: h("div", {
          style:
            "width:20px;height:20px;border-radius:50%;border:4px solid #1b211f;background:#fff;box-shadow:0 0 0 3px #fff",
          role: "img",
          "aria-label": "Your location",
        }),
      });
      me.setLngLat([c.longitude, c.latitude]).addTo(map);
      map.jumpTo({ center: [c.longitude, c.latitude], zoom: c.accuracy > 500 ? 15 : 17 });
    },
    (x) => {
      $("locate").removeAttribute("aria-busy");
      toast(
        x.code === 1
          ? "Location is switched off for this site. You can turn it on in your browser's settings, or search instead."
          : "Couldn't work out where you are. Try searching instead.",
      );
    },
    { timeout: 12000, maximumAge: 60000 },
  );
}
setupSearch({
  engine: e,
  areas: (t, n) => panel.box.find(t, n),
  area: (a) => {
    panel.box.overview();
    a.level === "country" ? app.country() : app.area(a);
  },
  go: (k) => {
    panel.box.overview();
    return app.go(k);
  },
  street: async (key, name) => {
    panel.box.overview();
    await app.go(key);
    app.filters.has("street", name) || app.filters.choose(key, "street", name);
  },
  address: (a) => {
    panel.box.overview();
    return app.address(a);
  },
  building: (a) => {
    panel.box.overview();
    return app.building(a);
  },
  here: locate,
});

// ---- windows, Back, and things that can wait ----
let backs = 0;
/** Once a link's filter has been tried, the box needn't wait for it. If it's on, the map may still have to move there. */
const tried = () => (app.filters.active ? map.once("idle", panel.box.unfiltered) : panel.box.unfiltered());
/** Filters go back on once the suburb the link is about has loaded, however long that takes. */
function filtersBack(link, suburb) {
  const me = ++backs,
    began = Date.now();
  if (link && suburb)
    (async function again() {
      if (me !== backs || app.filters.active || Date.now() - began > 30000) return;
      const there = e.suburb(suburb) && e.here()?.key === suburb,
        done = there && (await app.filters.restore(suburb, link));
      if (there) tried();
      if (!done) setTimeout(again, 200);
    })();
}
addEventListener("popstate", () => {
  leaving = null;
  document.querySelectorAll("dialog[open]").forEach((d) => {
    d.dataset.quiet = "1";
    d.close();
  });
  const v = new URLSearchParams(location.search).get("view");
  if (v === "about") app.window(v, false);
  panel.clear();
  panel.box.forget();
  askArea();
  const l = asLink(),
    to = fromURL(location);
  app.filters.clear(true);
  if (to.date) panel.box.show("hist"); // a past date only makes sense beside its date
  filtersBack(l, to.suburb);
});
// Tabbing on from the fully open panel lands on the map behind it, so bring that into sight
document.addEventListener("focusin", (ev) => {
  if (
    sheet.phone.matches &&
    sheet.at === 2 &&
    ev.target.closest("#map") &&
    ev.target.matches(":focus-visible")
  )
    sheet.set(0);
});
addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape" || document.querySelector("dialog[open]")) return;
  if (e.selected || panel.special) panel.dismiss();
  else if (app.filters.active) app.filters.clear();
  else if (panel.box.tab === "hist") {
    const had = $("report").contains(document.activeElement);
    panel.box.show("up");
    if (had) $("tab-up").focus({ preventScroll: true });
  }
});
function asLink() {
  const p = new URLSearchParams(arrived),
    q = Object.fromEntries(["status", "date", "tech", "street"].map((k) => [k, p.get("only-" + k)]));
  if (q.street) q.street = titleCase(q.street); // links from before "Mckay Street" became "McKay Street"
  return Object.values(q).some(Boolean) ? q : null;
}
const askArea = () => {
  const path = location.pathname,
    r = new URLSearchParams(location.search).get("region") || (areaPath(location) ? path : null);
  app.areaPending = false;
  app.areasReady = null;
  if (!r) return;
  if (r === "australia")
    return void setTimeout(
      () => panel.box.show(new URLSearchParams(location.search).has("date") ? "hist" : "place"),
      0,
    ); // the old statistics page
  const find = () => (r[0] === "/" ? panel.box.areaAt(r) : panel.box.area(r)),
    stop = (a) => {
      app.areaPending = false;
      app.areasReady = null;
      a ? panel.box.hold(a) : panel.later();
    };
  if (find()) return stop(find());
  // The list of regions isn't here yet. Until it is, the page keeps its own words, unless someone goes elsewhere meanwhile.
  app.areaPending = true;
  const mine = (app.areasReady = () => stop(find()));
  const left = () => app.areasReady === mine && stop();
  for (const t of ["dragstart", "zoomstart"]) map.on(t, (ev) => ev.originalEvent && left());
  e.on("here", ({ key }) => key && e.opened === key && left());
  setTimeout(left, 20000);
};
askArea();
// Shares whatever is open: the place, the address, the date and any filters. Uses the device's own share menu if it has one, or else copies the link.
$("share").onclick = async () => {
  const url = location.origin + e.url(),
    data = { title: document.title, url };
  if (navigator.canShare?.(data))
    try {
      return await navigator.share(data);
    } catch (x) {
      if (x.name === "AbortError") return; // they closed the menu
    }
  try {
    await navigator.clipboard.writeText(url);
    toast("Link copied");
  } catch {
    toast(`Copy this link: ${url}`);
  }
};
// Links from the old map to a past version name a commit. Its date is what the new map needs.
{
  const q = Q,
    c = q.get("commit");
  if (/^[0-9a-f]{40}$/.test(c || "") && !q.has("date"))
    Promise.all([
      fetch("https://api.github.com/repos/LukePrior/nbn-upgrade-map/commits/" + c).then((r) =>
        r.ok ? r.json() : Promise.reject(),
      ),
      e.revealed,
    ])
      .then(([x]) => {
        panel.box.show("hist");
        e.setDate(x.commit.committer.date.slice(0, 10));
      })
      .catch(() => toast("That link was to an older version we couldn't open, so this is the latest."));
}
// a link to a region waits for the list of areas
{
  const q = asLink(),
    suburb = suburbIn(location);
  if (q && suburb) filtersBack(q, suburb);
  else if (q)
    e.revealed.then(async () => {
      const k = e.here()?.key;
      if (k) await app.filters.restore(k, q);
      tried();
    });
}
if (nbnPage.missing) toast("That page doesn't exist. Search for an address or suburb, or move the map.");
if (win === "about") app.window(win, false);
else if (win) win = null;
if (BETA) {
  $("maker").append(h("a", { href: FEEDBACK, target: "_blank", rel: "noopener" }, "Give feedback"));
  $("maker").classList.add("beta");
}
/** Cloudflare's visitor count: no cookies, and nothing about who it was. The beta has a count of its own. */
function countVisit() {
  const token = {
    "nbn.lukeprior.com": "cb6a683ac0064d8cb52c86c282f40775",
    "beta.nbn.lukeprior.com": "6b4188cb61154e35bac1e94273e981bf",
  }[location.hostname];
  if (!token) return;
  const s = document.createElement("script");
  s.type = "module";
  s.src = "https://static.cloudflareinsights.com/beacon.min.js";
  s.dataset.cfBeacon = JSON.stringify({ token });
  document.head.append(s);
}
let did = false;
async function later() {
  if (did) return;
  did = true;
  countVisit();
  if (await window.nbnReturning) (await import("./whatsnew.js")).bar(app);
  else
    try {
      localStorage.setItem("nbn-combined-news", "1");
    } catch {}
}
