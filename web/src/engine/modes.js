// What each colour mode shows. A mode reads one of the three things we store for an address: its status (KINDS), technology (TECHS, used by Classic) or Classic type (the live site's own, split by combine).
// rows: id, label, colour, outline (null = none), emphasis (drawing order: 2 on top), help. `to` turns the stored number into a row number.
import { KINDS as BASE } from "../core.js";
const rows = (list) =>
  list.map(([id, label, colour, outline, emphasis, help]) => ({
    id,
    label,
    colour,
    outline,
    emphasis,
    help,
  }));
export const MODES = {
  fibre: {
    id: "fibre",
    name: "Fibre upgrades",
    field: 0,
    size: 11,
    to: [0, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9],
    rows: rows([
      ["fibre", "Has fibre", "#1d7044", null, 1, "Full fibre (FTTP) is already connected here."],
      [
        "ready",
        "Can order fibre now",
        "#1557ff",
        null,
        2,
        "NBN lists this address as eligible to order a fibre upgrade.",
      ],
      [
        "coming",
        "Fibre coming",
        "#6f9df8",
        null,
        1,
        "NBN is building fibre here or plans to. Target dates can change.",
      ],
      [
        "apartment",
        "Building can apply",
        "#e7edff",
        "#1557ff",
        1,
        "The apartment building has to apply for fibre. Nothing is scheduled.",
      ],
      // no upgrade listed: a quiet tint of what the home uses today, so the map still shows where it's cable and where it's copper
      [
        "hfc",
        "No fibre planned yet (cable)",
        "#e3bd62",
        null,
        0,
        "Uses cable (HFC). NBN doesn't list a fibre upgrade.",
      ],
      [
        "fttc",
        "No fibre planned yet (FTTC)",
        "#e39a5c",
        null,
        0,
        "Uses fibre to the curb. NBN doesn't list a fibre upgrade.",
      ],
      [
        "fttn",
        "No fibre planned yet (FTTN or FTTB)",
        "#d17a72",
        null,
        0,
        "Uses fibre to the node or building, then copper. NBN doesn't list a fibre upgrade.",
      ],
      [
        "wireless",
        "No fibre planned yet (fixed wireless)",
        "#a88bbd",
        null,
        0,
        "Uses fixed wireless. NBN doesn't list a fibre upgrade.",
      ],
      [
        "satellite",
        "No fibre planned yet (satellite)",
        "#94806f",
        null,
        0,
        "Uses satellite. NBN doesn't list a fibre upgrade.",
      ],
      ["unknown", "We don't know", "#ffffff", "#a79e90", 0, "NBN hasn't told us the technology."],
    ]),
  },
  // What each address uses today, whatever is planned. Row ids are TECHS in lower case.
  connection: {
    id: "connection",
    name: "Connection type",
    field: 1,
    size: 8,
    to: [0, 1, 2, 3, 4, 5, 6, 7],
    rows: rows([
      ["fttp", "Full fibre (FTTP)", "#1D7044", null, 1, "Fibre all the way to the home."],
      ["hfc", "Cable (HFC)", "#FFBE00", null, 1, "The cable network once used for pay TV."],
      ["fttc", "Fibre to the curb (FTTC)", "#FF7E01", null, 1, "Fibre to the street outside, then copper."],
      ["fttn", "Fibre to the node (FTTN)", "#E3071D", null, 1, "Fibre to a street cabinet, then copper."],
      [
        "fttb",
        "Fibre to the building (FTTB)",
        "#F08A94",
        null,
        1,
        "Fibre to the building, then its own wiring.",
      ],
      ["wireless", "Fixed wireless", "#8E5BB5", null, 1, "A radio link from an NBN tower."],
      ["satellite", "Satellite", "#5B4636", null, 1, "NBN's Sky Muster satellites."],
      ["null", "Unknown", "#ffffff", "#888888", 0, "NBN hasn't told us the technology."],
    ]),
  },
  // The live site's colours, with planned upgrades counted whatever their date, with plain names, FTTB split from FTTN and satellite split from fixed wireless (combine() below adds types 10 and 11)
  classic: {
    id: "classic",
    name: "Old map colours",
    field: 2,
    size: 12,
    to: [0, 1, 2, 3, 4, 5, 6, 7, 9, 11, 8, 10],
    rows: rows([
      ["fttp", "Full fibre (FTTP)", "#1D7044", null, 1, "Fibre all the way to the home."],
      [
        "fttp-upgrade",
        "FTTP upgrade: order now",
        "#75AD6F",
        null,
        2,
        "NBN lists this address as eligible to order a fibre upgrade.",
      ],
      [
        "fttp-upgrade-soon",
        "FTTP upgrade: planned",
        "#C8E3C5",
        "#75AD6F",
        2,
        "NBN is building fibre here or plans to. Target dates can change.",
      ],
      [
        "other-upgrade",
        "Other upgrade: order now",
        "#4464AD",
        null,
        2,
        "An upgrade other than full fibre can be ordered.",
      ],
      [
        "other-upgrade-soon",
        "Other upgrade: planned",
        "#44C5E3",
        null,
        2,
        "An upgrade other than full fibre is on the way.",
      ],
      ["hfc", "Cable (HFC)", "#FFBE00", null, 1, "The cable network once used for pay TV."],
      ["fttc", "Fibre to the curb (FTTC)", "#FF7E01", null, 1, "Fibre to the street outside, then copper."],
      ["fttn", "Fibre to the node (FTTN)", "#E3071D", null, 1, "Fibre to a street cabinet, then copper."],
      [
        "fttb",
        "Fibre to the building (FTTB)",
        "#F08A94",
        null,
        1,
        "Fibre to the building, then its own wiring.",
      ],
      ["wireless", "Fixed wireless", "#8E5BB5", null, 1, "A radio link from an NBN tower."],
      ["satellite", "Satellite", "#5B4636", null, 1, "NBN's Sky Muster satellites."],
      ["unknown", "Unknown", "#888888", null, 0, "NBN hasn't told us the technology."],
    ]),
  },
};
// The same in six lines, for counting: the five tints together are "No fibre planned yet". Not a map mode.
export const STATUS = {
  to: [0, 1, 2, 2, 3, 4, 4, 4, 4, 4, 5],
  rows: [
    ...MODES.fibre.rows.slice(0, 4),
    {
      id: "none",
      label: "No fibre planned yet",
      colour: "#d9a866",
      outline: null,
      mixed: true,
      emphasis: 0,
      help: "NBN doesn't list a fibre upgrade for this address.",
    },
    MODES.fibre.rows[9],
  ],
};
export const statusRows = (counts) => {
  const out = STATUS.rows.map((r) => ({ ...r, count: 0 }));
  counts.forEach((n, k) => (out[STATUS.to[k]].count += n));
  out[4].parts = MODES.fibre.rows
    .slice(4, 9)
    .map((r, i) => ({ colour: r.colour, count: counts[5 + i] }))
    .filter((p) => p.count);
  return out;
};
// The live site's type, split by technology (TECHS index), with one rule changed: any fibre upgrade NBN lists as planned or being built counts (kinds 2 and 3), not only those due within about three months.
// Apartment buildings that would have to apply (kind 4) have nothing planned, so they show what they use today.
const TODAY = [0, 5, 6, 7, 10, 8, 11, 9];
export const combine = (tech, type, kind) =>
  kind === 2 || kind === 3
    ? type === 4
      ? 4
      : 2
    : kind === 4 && type === 2
      ? TODAY[tech]
      : type === 7 && tech === 4
        ? 10
        : type === 8 && tech === 6
          ? 11
          : type;
// core.js KINDS with the colours the map draws them in, so a page's own swatches match the dots
export const KINDS = BASE.map((k, i) => {
  const r = MODES.fibre.rows[MODES.fibre.to[i]];
  return { ...k, colour: r.colour, outline: r.outline, row: r.id };
});
const between = (z, stops) => {
  if (z <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [a, v] = stops[i - 1],
      [b, w] = stops[i];
    if (z < b) return v + ((w - v) * (1.6 ** (z - a) - 1)) / (1.6 ** (b - a) - 1);
  }
  return stops.at(-1)[1];
};
const SIZE = [
  [12, 0.9],
  [14, 1.7],
  [16, 3.8],
  [18, 7],
]; // dot radius in pixels by zoom. Size means number of addresses and nothing else; colour and drawing order carry the status.
export const radiusOf = (mode, row, z) => between(z, SIZE);
export const outlineOf = (mode, row, z) => {
  const t = Math.min(1, Math.max(0, (z - 13) / 3));
  return row.outline ? (z < 13 ? Math.max(0.4, 0.8 - 0.22 * (13 - z)) : 0.8 + 0.7 * t) : 0.8 * t;
}; // the soft white edge only appears close up; rings thin out so they don't look heavier than solid dots from afar
export const GROWTH = 0.4 / Math.log2(10),
  growthOf = (mode, n) => Math.min(2.2, 1 + GROWTH * Math.log2(n)); // a building's dot: 1.4 times the size at 10 addresses, 1.8 at 100, never more than 2.2
