// Shared data layer for every prototype. ES module; needs /vendor/maplibre-gl.js loaded first for the map helpers.
export const KINDS = [
  {
    id: "fibre",
    label: "Has fibre",
    colour: "#0b6b3a",
    help: "Full fibre (FTTP) is already connected here.",
  },
  {
    id: "ready",
    label: "Can order fibre now",
    colour: "#35b56a",
    help: "NBN lists this address as eligible to order a fibre upgrade.",
  },
  {
    id: "building",
    label: "Fibre being built",
    colour: "#7fd6c2",
    help: "NBN is building, or has finished building, fibre here.",
  },
  {
    id: "planned",
    label: "Fibre planned",
    colour: "#4aa3df",
    help: "NBN plans a fibre upgrade. Target dates may change.",
  },
  {
    id: "apartment",
    label: "Building can apply",
    colour: "#8f7ae0",
    help: "The apartment building has to apply for fibre. Nothing is scheduled.",
  },
  { id: "hfc", label: "HFC", colour: "#f2b705", help: "Pay-TV style cable. No fibre upgrade is listed." },
  { id: "fttc", label: "FTTC", colour: "#ee8a1d", help: "Fibre to the curb. No fibre upgrade is listed." },
  {
    id: "fttn",
    label: "FTTN/FTTB",
    colour: "#d6352b",
    help: "Fibre to a street cabinet or basement, then copper. No fibre upgrade is listed.",
  },
  {
    id: "wireless",
    label: "Fixed wireless",
    colour: "#b0578d",
    help: "NBN fixed wireless. No fibre upgrade is listed.",
  },
  {
    id: "satellite",
    label: "Satellite",
    colour: "#6b4a3a",
    help: "Sky Muster satellite. No fibre upgrade is listed.",
  },
  { id: "unknown", label: "Unknown", colour: "#8a8f98", help: "NBN hasn't told us the technology." },
];
export const TECHS = ["FTTP", "HFC", "FTTC", "FTTN", "FTTB", "WIRELESS", "SATELLITE", "NULL"];
export const TECH_NAMES = {
  FTTP: "full fibre (FTTP)",
  HFC: "HFC cable",
  FTTC: "fibre to the curb (FTTC)",
  FTTN: "fibre to the node (FTTN)",
  FTTB: "fibre to the building (FTTB)",
  WIRELESS: "fixed wireless",
  SATELLITE: "satellite",
  NULL: "an unknown technology",
};
export const TIMELINE_SUBURBS = ["NSW/marrickville", "VIC/werribee", "TAS/brighton", "ACT/calwell"];
const cache = new Map();
const getJSON = (url) => {
  if (!cache.has(url))
    cache.set(
      url,
      fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error(url + " " + r.status);
          return r.json();
        })
        .catch((e) => {
          cache.delete(url);
          throw e;
        }),
    );
  return cache.get(url);
};
export const slugify = (name) => name.toLowerCase().replace(/ /g, "-");
export const titleCase = (s) =>
  s
    .toLowerCase()
    .replace(/(^|[\s\-/])([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/\b([OD]')([a-z])/g, (m, a, b) => a + b.toUpperCase());
export const fmt = (n) => n.toLocaleString("en-AU");
export const fmtDate = (d) =>
  new Date(d + "T00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
export const pct = (n, total) => {
  const p = total ? (100 * n) / total : 0;
  return p > 0 && p < 1 ? "<1%" : p > 99 && p < 100 ? ">99%" : Math.round(p) + "%";
};
export const escapeHTML = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

// All suburbs with counts per kind: [{name,state,slug,key,postcode,lon,lat,bbox,counts,total,date,postcodes}]
export async function loadNational() {
  const d = await getJSON("/data/national.json");
  return (d.list ??= d.rows.map((r) => {
    const o = Object.fromEntries(d.columns.map((c, i) => [c, r[i]]));
    o.key = o.state + "/" + o.slug;
    o.total = o.counts.reduce((a, b) => a + b, 0);
    return o;
  }));
}
// 4-weekly technology counts since 2023: {techs, points: [[date, [counts in TECHS order]], ...]}
export const loadHistory = (key) => getJSON(`/data/h/${key}.json`);
export const loadNationalHistory = () => getJSON("/data/national-history.json");
// Per-address changes (TIMELINE_SUBURBS only): {dates, kinds: ["001..." one digit/letter per snapshot], quarters: [{snapshotIndex: "Mar 2028"}]}
export const loadTimeline = (key) => getJSON(`/data/t/${key}.json`);

// One suburb. addresses[i] = {i, number, street, postcode, label, full, lon, lat, kind (index into KINDS), tech, quarter, locID}
// places = one entry per map position (apartments share one): {lon, lat, items: [address indexes], kind (most common), counts}
export async function loadSuburb(key) {
  const d = await getJSON(`/data/s/${key}.json`);
  if (d.addresses) return d;
  d.key = key;
  d.title = d.name + " " + d.state;
  d.addresses = new Array(d.n);
  d.counts = new Array(KINDS.length).fill(0);
  const byPosition = new Map();
  for (let i = 0; i < d.n; i++) {
    const street = titleCase(d.streets[d.s[i]]),
      number = titleCase(d.h[i]).replace(/(\d)([A-Z])(?![a-z])/g, "$1$2");
    const a = (d.addresses[i] = {
      i,
      number,
      street,
      postcode: d.postcodes[d.p[i]],
      label: (number + " " + street).trim(),
      lon: (d.o[0] + d.x[i]) / 1e5,
      lat: (d.o[1] + d.y[i]) / 1e5,
      kind: d.k[i],
      tech: TECHS[d.t[i]],
      quarter: d.quarters[d.q[i]] || null,
      locID: d.l[i],
    });
    a.full = `${a.label}, ${d.name} ${d.state} ${a.postcode}`;
    d.counts[a.kind]++;
    const p = d.x[i] + "," + d.y[i];
    let place = byPosition.get(p);
    if (!place) byPosition.set(p, (place = { lon: a.lon, lat: a.lat, items: [], counts: {} }));
    place.items.push(i);
    place.counts[a.kind] = (place.counts[a.kind] || 0) + 1;
  }
  d.places = [...byPosition.values()];
  d.places.forEach((p) => (p.kind = +Object.entries(p.counts).sort((a, b) => b[1] - a[1])[0][0]));
  for (const k of ["x", "y", "s", "h", "k", "t", "q", "l", "p"]) delete d[k];
  return d;
}

// The plain-English answer for one address. tone: yes | soon | maybe | no
export function answer(a) {
  const has = TECH_NAMES[a.tech],
    due = a.quarter
      ? `NBN's target is ${a.quarter.replace(/^(\w+) /, (m, q) => ({ Mar: "January–March", Jun: "April–June", Sep: "July–September", Dec: "October–December" })[q] + " ")}, and dates can change.`
      : "NBN hasn't given a date.";
  switch (KINDS[a.kind].id) {
    case "fibre":
      return {
        tone: "yes",
        headline: "Yes, you already have fibre",
        detail: "This address is on full fibre (FTTP), the fastest NBN connection.",
      };
    case "ready":
      return {
        tone: "yes",
        headline: "Yes, you can order fibre now",
        detail: `You're on ${has} today. NBN lists this address as eligible for a fibre upgrade, which you order through an internet provider.`,
      };
    case "building":
      return {
        tone: "soon",
        headline: "Fibre is on its way",
        detail:
          `You're on ${has} today. NBN's fibre build here is under way or finished. ${a.quarter ? due : ""}`.trim(),
      };
    case "planned":
      return {
        tone: "soon",
        headline: "Not yet, but fibre is planned",
        detail: `You're on ${has} today. ${due}`,
      };
    case "apartment":
      return {
        tone: "maybe",
        headline: "Maybe, if your building applies",
        detail: `You're on ${has} today. The owners corporation or building manager has to apply for fibre. Nothing is scheduled yet.`,
      };
    case "unknown":
      return {
        tone: "maybe",
        headline: "We don't know yet",
        detail: "NBN hasn't told us what this address uses. Check with NBN directly.",
      };
    default:
      return {
        tone: "no",
        headline: "Not yet, and none is planned",
        detail: `You're on ${has}. NBN doesn't list a fibre upgrade for this address.`,
      };
  }
}
export const NBN_CHECK_URL = "https://www.nbnco.com.au/check-address";

// "14 of 32 homes on Smith Street have or can order fibre"
export function streetSummary(suburb, a) {
  const all = suburb.addresses.filter((b) => b.street === a.street && b.postcode === a.postcode),
    yes = all.filter((b) => b.kind <= 1).length;
  return {
    total: all.length,
    yes,
    addresses: all,
    text: `${fmt(yes)} of ${fmt(all.length)} addresses on ${a.street} have fibre or can order it`,
  };
}

export async function searchSuburbs(text, limit = 6) {
  const q = text.trim().toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ");
  if (q.length < 2) return [];
  const m = /^(.*?)(?:\s+(act|nsw|nt|qld|sa|tas|vic|wa|ot))?$/.exec(q),
    list = await loadNational();
  return list
    .map((s) => {
      const n = s.name.toLowerCase();
      let score =
        s.postcode === q ? 3 : n === m[1] ? 4 : n.startsWith(m[1]) ? 2 : n.includes(" " + m[1]) ? 1 : 0;
      if (m[2] && s.state.toLowerCase() !== m[2]) score = 0;
      return [score, s];
    })
    .filter((x) => x[0])
    .sort((a, b) => b[0] - a[0] || b[1].total - a[1].total)
    .slice(0, limit)
    .map((x) => x[1]);
}
// NBN's address lookup through our Cloudflare function: [{id, address, suburb, state}]
export async function searchAddresses(text, signal) {
  if (text.trim().length < 5) return [];
  const r = await fetch("/api/address?q=" + encodeURIComponent(text.trim()), { signal }),
    d = await r.json();
  if (!r.ok) throw new Error(d.error || "Address search isn't working right now");
  return d.suggestions;
}
const ABBREVIATIONS = {
  st: "street",
  rd: "road",
  av: "avenue",
  ave: "avenue",
  ct: "court",
  dr: "drive",
  pl: "place",
  cr: "crescent",
  cres: "crescent",
  la: "lane",
  ln: "lane",
  hwy: "highway",
  pde: "parade",
  tce: "terrace",
  cl: "close",
  cct: "circuit",
  bvd: "boulevard",
  gr: "grove",
  wy: "way",
  sq: "square",
};
const plain = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9/ -]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => ABBREVIATIONS[w] || w)
    .join(" ");
// Turns a suggestion into {suburb, address} (address is null if the suburb loads but the exact address isn't in our data)
export async function resolveSuggestion(s) {
  const suburb = await loadSuburb(s.state + "/" + slugify(s.suburb));
  let address = s.id && suburb.addresses.find((a) => a.locID === s.id);
  if (!address) {
    const want = plain(s.address.split(",").slice(0, -1).join(" ") || s.address);
    address =
      suburb.addresses.find((a) => plain(a.label) === want) ||
      suburb.addresses.find((a) => plain(a.label).endsWith(" " + want));
  }
  return { suburb, address: address || null };
}
export function nearestAddress(suburb, lon, lat) {
  let best = null,
    d = Infinity;
  for (const a of suburb.addresses) {
    const e = (a.lon - lon) ** 2 + (a.lat - lat) ** 2;
    if (e < d) {
      d = e;
      best = a;
    }
  }
  return best;
}

// ---- map helpers (MapLibre) ----
export const STYLES = {
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  colour: "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json",
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
};
export const AUSTRALIA = [
  [112.5, -44],
  [154, -10],
];
export const kindColour = (get = ["get", "k"]) => [
  "match",
  get,
  ...KINDS.flatMap((k, i) => [i, k.colour]),
  "#888",
];
export const placesGeoJSON = (suburb) => ({
  type: "FeatureCollection",
  features: suburb.places.map((p, i) => ({
    type: "Feature",
    id: i,
    geometry: { type: "Point", coordinates: [p.lon, p.lat] },
    properties: { k: p.kind, n: p.items.length, i, sub: suburb.key },
  })),
});
// share of addresses that have fibre or can order it, 0-1
export const nationalGeoJSON = (list) => ({
  type: "FeatureCollection",
  features: list.map((s) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [s.lon, s.lat] },
    properties: {
      key: s.key,
      name: s.name,
      n: s.total,
      yes: (s.counts[0] + s.counts[1]) / s.total,
      soon: (s.counts[2] + s.counts[3]) / s.total,
    },
  })),
});
// Dots for whichever suburbs are on screen; call on "moveend". Returns the loaded suburbs. Small files, so no national tile build is needed.
export function createViewportLoader({ minZoom = 12.5, max = 40, onChange }) {
  const loaded = new Map();
  let run = 0;
  return async function update(map) {
    const mine = ++run;
    if (map.getZoom() < minZoom) return [...loaded.values()];
    const b = map.getBounds(),
      c = map.getCenter(),
      list = (await loadNational())
        .filter(
          (s) =>
            s.bbox[0] < b.getEast() &&
            s.bbox[2] > b.getWest() &&
            s.bbox[1] < b.getNorth() &&
            s.bbox[3] > b.getSouth(),
        )
        .sort((p, q) => Math.hypot(p.lon - c.lng, p.lat - c.lat) - Math.hypot(q.lon - c.lng, q.lat - c.lat))
        .slice(0, max);
    for (const s of list) {
      if (mine !== run) return;
      if (!loaded.has(s.key)) {
        loaded.set(s.key, await loadSuburb(s.key));
        onChange([...loaded.values()]);
      }
    }
    if (loaded.size > 80) {
      const keep = new Set(list.map((s) => s.key));
      for (const k of loaded.keys()) if (!keep.has(k)) loaded.delete(k);
      onChange([...loaded.values()]);
    }
    return [...loaded.values()];
  };
}
