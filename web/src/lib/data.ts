// Reads the map data while the site is being built. NBN_DATA is the folder with v3/ and facts.json (see scripts/facts.mjs).
import fs from "node:fs";
import path from "node:path";
import { readCounts, readIndex } from "../engine/format.js";
import { allAreas } from "../map/region.js";
import { aggregate, MIN_PAGE, sum } from "./facts.js";

export interface Suburb {
  key: string; // "NSW/marrickville"
  name: string;
  state: string;
  postcode: string;
  pack: string; // the data file it is in
  date: string;
  i: number;
  lon: number;
  lat: number;
  boxes: number[][];
  counts: number[];
  total: number;
}
export interface Area {
  name: string;
  level: "state" | "city" | "region" | "area";
  id: number;
  state: string;
  slug: string;
  path: string;
  list: Suburb[];
  total: number;
}
export interface Facts {
  streets: { name: string; rows: number[]; total: number }[];
  quarters: [string, number][];
  undated: number;
  noneBy: number[]; // those with no fibre planned, by technology
  techs: number[]; // all of them, by technology
}

const folder = process.env.NBN_DATA;
if (!folder) throw new Error("Set NBN_DATA to the folder with the map data");
const bytes = (f: string) => {
  const b = fs.readFileSync(path.join(folder, f));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
};
const json = (f: string) => JSON.parse(fs.readFileSync(path.join(folder, f), "utf8"));

export const suburbs: Suburb[] = readIndex(bytes("v3/index.bin")).list;
const counts = readCounts(bytes("v3/counts.bin"));
suburbs.forEach((s, i) => Object.assign(s, counts[i], { i, total: sum(counts[i].counts) }));
export const byKey = new Map(suburbs.map((s) => [s.key, s]));
export const withPage = suburbs.filter((s) => s.total >= MIN_PAGE);
export const sums = aggregate(suburbs);

export const zones: { of: number[]; areas: [string, number, number, number][] } = json("v3/areas.json");
if (zones.of.length !== suburbs.length) throw new Error("areas.json is for a different list of suburbs");
export const areas: Area[] = allAreas(zones, suburbs);
export const facts: Record<string, Facts> = json("facts.json");
export const history: { dates: string[]; status: (0 | number[])[][] } = json("v3/regions.json");

const LEVELS = ["area", "region", "city", "state"];
/** The areas a suburb is in, smallest first. An area that is the same as a bigger one has no page, so it is left out. */
export function areasOf(s: Suburb): Area[] {
  const k = zones.of[s.i];
  const row = zones.areas[k];
  const ids = [k, row[1], row[2], row[3]];
  return LEVELS.map((level, l) => areas.find((a) => a.level === level && a.id === ids[l])).filter((a) => !!a);
}

/** The versions in the data files' names, from scripts/version.mjs. */
export const versions: { all: string; packs: Record<string, string> } = json("out/versions.json");
