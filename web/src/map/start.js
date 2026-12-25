// Runs first. Has this browser used the old site? (looked up before anything is stored)  Then ask for the suburb, its streets and the font before the map code arrives.
{
  const q = new URLSearchParams(location.search),
    get = (k) => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    },
    W = innerWidth,
    H = innerHeight,
    phone = matchMedia("(max-width:799px),(max-height:480px)").matches;
  // A link can ask for something the page doesn't have the figures for: the box stays blank until they're here
  if ((nbnPage.key ? /[?&](date|only-\w+)=/ : /[?&](suburb|date|at)=/).test(location.search))
    document.documentElement.classList.add("wait");
  window.nbnReturning = (async () =>
    q.get("whatsnew") === "1" ||
    (!get("nbn-combined-news") &&
      (!!get("suburb-cache") ||
        /(^|; )_ga=/.test(document.cookie) ||
        (window.caches
          ? (await caches.keys().catch(() => [])).some((n) => /^cache-(persistent|other|tiles)$/.test(n))
          : false))))();
  window.nbnPad = (phone = matchMedia("(max-width:799px),(max-height:480px)").matches) =>
    phone
      ? {
          top: 70,
          bottom: document.documentElement.classList.contains("tucked")
            ? 90
            : innerHeight <= 480
              ? 130
              : innerWidth < 375
                ? 346
                : 298,
          left: 14,
          right: 14,
        }
      : { top: 28, bottom: 40, left: 396, right: 56 };
  const p = nbnPad(phone),
    w = W - p.left - p.right,
    h = H - p.top - p.bottom,
    z = Math.max(2.5, Math.log2(Math.min(w / (512 * (43 / 360)), h / (512 * 0.122))) - 0.05),
    px = 512 * 2 ** z;
  window.nbnHome = {
    zoom: z,
    center: [133.6 - ((p.left - p.right) / 2 / px) * 360, -28.2 - ((p.bottom - p.top) / 2 / px) * 318],
  };
  // A region's page says which box to show: work out the same view app.fit() will settle on, so the right tiles are asked for.
  if (nbnPage.box) {
    const [west, south, east, north] = nbnPage.box,
      f = phone
        ? { top: 84, bottom: p.bottom + 10, left: 24, right: 24 }
        : { top: 50, bottom: 50, left: p.left + 20, right: 70 },
      y = (lat) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI),
      zoom = Math.min(
        13.5,
        Math.log2((W - f.left - f.right) / (512 * ((east - west) / 360))),
        Math.log2((H - f.top - f.bottom) / (512 * (y(south) - y(north)))),
      ),
      size = 512 * 2 ** zoom,
      mid = (y(south) + y(north)) / 2 - (f.top - f.bottom) / 2 / size;
    nbnPage.at = [
      (Math.atan(Math.exp((0.5 - mid) * 2 * Math.PI)) * 360) / Math.PI - 90,
      (west + east) / 2 - ((f.left - f.right) / 2 / size) * 360,
      zoom,
    ];
  }
  const asked =
      q.get("suburb") && q.get("state")
        ? q.get("state").toUpperCase() + "/" + q.get("suburb").toLowerCase()
        : null,
    key = asked || nbnPage.key || null,
    at = (q.get("at") || "").split(",").map(Number),
    ok = at.length === 3 && at.every(Number.isFinite);
  import("__FIRST_URL__")
    .then((m) =>
      m.start({
        open: nbnPage.key,
        pack: nbnPage.pack,
        padding: p,
        link: {
          suburb: key,
          at: ok ? at : key ? null : nbnPage.at || [nbnHome.center[1], nbnHome.center[0], z],
        },
      }),
    )
    .then((s) => {
      window.nbnFirstLook = s;
      dispatchEvent(new Event("nbn-first"));
    });
}
