// What the box says about a place, shared by the page as it's built (components/Box.astro) and the app that takes it over (map/box.js), so nothing changes when it does.
import { fmt } from "./words.js";
export const SHORT = { ready: "Can order now", none: "None planned yet", unknown: "Don't know" };
export const short = (n) =>
  n >= 1e6 ? (n / 1e6).toFixed(1) + "m" : n >= 1e5 ? Math.round(n / 1e3) + "k" : fmt(n);
export const SHARE_STEPS = ["Under 25%", "25 to 50%", "50 to 75%", "75% or more"];
export const SHARE_COLOURS = ["#dbe2d6", "#bfd8c9", "#86b9a0", "#3f8f6e"];
// The connections behind "No fibre planned yet", in KINDS order from 5
export const NONE = [
  ["hfc", "Cable (HFC)"],
  ["fttc", "FTTC"],
  ["fttn", "FTTN/FTTB"],
  ["wireless", "Fixed wireless"],
  ["satellite", "Satellite"],
];
export const noneBy = (counts) =>
  NONE.map(([id, label], i) => ({ id, label, count: counts[5 + i] }))
    .filter((r) => r.count)
    .sort((a, b) => b.count - a.count);
export const swatchStyle = (r) =>
  r.mixed
    ? "border:0;background:conic-gradient(#e3bd62 0 34%,#d17a72 0 67%,#e39a5c 0)"
    : `background:${r.colour};border-color:${r.outline || r.colour}`;
export const segments = (rows, total) =>
  rows
    .filter((r) => r.count)
    .flatMap((r) => (r.parts?.length ? r.parts : [r]))
    .map(
      (r) =>
        `width:${(100 * r.count) / total}%;background:${r.colour}${r.outline && r.count > total * 0.03 ? `;box-shadow:inset 0 0 0 1px ${r.outline}` : ""}`,
    );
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
