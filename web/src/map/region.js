// Names what the map is showing, using the ABS's own areas (ASGS Edition 3): local area (SA3), region (SA4), capital city or the rest of the state, state, country.
// It picks the smallest area that holds most of the homes in view AND most of the suburbs in view, so a big city can't stand in for its whole state.
const HOMES = 0.75,
  PLACES = 0.6,
  tidy = (n) =>
    n
      .replace(/ - /g, "–")
      .replace(/^(.+?)–(.+)$/, (all, a, b) =>
        /^(Sydney|Melbourne|Brisbane|Adelaide|Perth)$/.test(a) ? `${a}, ${b}` : all,
      )
      .replace(
        /^Rest of (.+?)\.?$/,
        (_, s) =>
          "Regional " +
          ({
            Vic: "Victoria",
            Qld: "Queensland",
            SA: "South Australia",
            WA: "Western Australia",
            Tas: "Tasmania",
          }[s] || s),
      );
export function nameView(areas, seen) {
  // seen: [[position in the national list, homes], …]
  const { states, cities, regions, areas: A, of } = areas;
  let homes = 0;
  const by = [new Map(), new Map(), new Map(), new Map()];
  for (const [i, n] of seen) {
    homes += n;
    const k = of[i],
      a = A[k];
    [k, a[1], a[2], a[3]].forEach((id, l) => {
      const m = by[l].get(id) || [0, 0];
      m[0] += n;
      m[1]++;
      by[l].set(id, m);
    });
  }
  if (!homes) return null;
  const names = [(k) => A[k][0], (k) => regions[k], (k) => cities[k], (k) => states[k]];
  for (let l = 0; l < 4; l++) {
    const [id, [n, c]] = [...by[l]].sort((x, y) => y[1][0] - x[1][0])[0];
    if (n >= HOMES * homes && c >= PLACES * seen.length)
      return { name: tidy(names[l](id)), level: ["area", "region", "city", "state"][l], ids: [id] };
  }
  const l = [...by[3]].sort((x, y) => y[1][0] - x[1][0]);
  let sum = 0;
  const top = [],
    ids = [];
  for (const [id, [n]] of l) {
    top.push(states[id]);
    ids.push(id);
    sum += n;
    if (sum >= 0.93 * homes) break;
  }
  return top.length === 2
    ? { name: top.join(" and "), level: "states", ids }
    : { name: "Australia", level: "country" };
}

// Every named area as something to search for or link to: [{name, level, id, side, slug, list: its suburbs, total}]. An area that is the same as a bigger one, or shares its name, is left out.
const KINDS = { state: "state", city: "wider area", region: "region", area: "local area" },
  CODE = ["ACT", "NSW", "NT", "OT", "QLD", "SA", "TAS", "VIC", "WA"];
export const inArea = (areas, level, id) => {
  const col = { region: 1, city: 2, state: 3 }[level];
  return (k) => (level === "area" ? k === id : areas.areas[k]?.[col] === id);
};
export function allAreas(areas, all) {
  const out = [],
    seen = new Set(),
    within = { area: new Map(), region: new Map(), city: new Map(), state: new Map() },
    file = (level, id, s) => {
      const list = within[level].get(id);
      if (list) list.push(s);
      else within[level].set(id, [s]);
    },
    put = (name, level, id) => {
      const list = within[level].get(id);
      if (!list) return;
      const state = CODE[areas.areas[areas.of[list[0].i]][3]],
        key = `${name.toLowerCase()} ${state}`;
      if (seen.has(key) || state === "OT") return;
      seen.add(key);
      out.push({
        name,
        level,
        id,
        state,
        list,
        total: list.reduce((n, s) => n + s.total, 0),
        side:
          level === "state"
            ? /^(ACT|NT)$/.test(state)
              ? "whole territory"
              : "whole state"
            : `${KINDS[level]}, ${state}`,
      });
    };
  // Once through the suburbs, not once for every area: this runs while the page is opening
  for (const s of all) {
    const k = areas.of[s.i],
      a = areas.areas[k];
    file("area", k, s);
    if (a) (file("region", a[1], s), file("city", a[2], s), file("state", a[3], s));
  }
  areas.states.forEach((n, i) => put(n, "state", i));
  areas.cities.forEach((n, i) => put(tidy(n), "city", i));
  areas.regions.forEach((n, i) => put(tidy(n), "region", i));
  areas.areas.forEach((a, i) => put(tidy(a[0]), "area", i));
  const used = new Set(),
    suburbs = new Set(all.map((s) => s.key));
  for (const a of out) {
    const s = a.name
      .toLowerCase()
      .replace(/\(.*?\)/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    a.slug = used.has(s) ? `${s}-${a.state.toLowerCase()}` : s;
    used.add(a.slug);
    // The page's address: /nsw/ for a state, /nsw/sydney-inner-west/ for the rest. A suburb of the same name keeps the plain one.
    const st = a.state.toLowerCase(),
      taken = suburbs.has(`${a.state}/${a.slug}`);
    a.path =
      a.level === "state"
        ? `/${st}/`
        : `/${st}/${a.slug}${taken ? (a.level === "area" ? "-area" : "-region") : ""}/`;
  }
  return out;
}
// The areas a search might mean, best first. Every word typed has to start a word of the name; "nsw" and "canberra" work too.
export function findAreas(list, text, limit = 3) {
  const words = (t) =>
      t
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .split(" "),
    typed = words(text);
  if (!typed[0] || typed.join("").length < 2) return [];
  const country = "australia".startsWith(typed.join(" "))
    ? [{ name: "Australia", level: "country", side: "whole country", exact: typed[0] === "australia" }]
    : [];
  const found = list
    .map((a) => {
      const w = [
          ...words(a.name),
          a.state.toLowerCase(),
          ...(a.state === "ACT" && a.level === "state" ? ["canberra"] : []),
        ],
        own = words(a.name),
        code = typed.join(" ") === a.state.toLowerCase();
      if (code) return [a, a.level === "state" ? 9 : 0];
      if (
        !typed.every((t) => w.some((x) => x.startsWith(t))) ||
        !typed.some((t) => own.some((x) => x.startsWith(t)) || t.startsWith("canb"))
      )
        return [a, 0];
      return [
        a,
        own.join(" ") === typed.join(" ") || (a.state === "ACT" && a.level === "state")
          ? 8
          : a.level === "city" && own.includes(typed.join(" "))
            ? 6
            : ` ${own.join(" ")}`.includes(` ${typed.join(" ")}`) && typed.length > 1
              ? 4
              : own[0].startsWith(typed[0])
                ? 3
                : 2,
      ];
    })
    .filter((x) => x[1])
    .sort((x, y) => y[1] - x[1] || y[0].total - x[0].total)
    .slice(0, limit)
    .map((x) => ({ ...x[0], exact: x[1] >= 8 }));
  return [...country, ...found];
}
