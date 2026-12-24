// Which area each suburb is in, v3/areas.json:  node areas.mjs <data folder>
// areas.json here has the ABS areas (SA3, 2021) with the city, region and state around them, and the area of every suburb we know. A new suburb gets the area of the nearest one in its state.
import fs from "node:fs";
import { readIndex } from "../src/engine/format.js";
const V3 = process.argv[2] + "/v3",
  { names, of } = JSON.parse(fs.readFileSync(import.meta.dirname + "/areas.json", "utf8")),
  bytes = fs.readFileSync(V3 + "/index.bin"),
  { list } = readIndex(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)),
  known = list.filter((s) => of[s.key]),
  code = list.map((s) => {
    if (of[s.key]) return of[s.key];
    const away = (o) => ((o.lon - s.lon) * 0.8) ** 2 + (o.lat - s.lat) ** 2,
      near = known.filter((o) => o.state === s.state).sort((a, b) => away(a) - away(b))[0];
    console.log(`${s.key} is new: put in ${names[of[near.key]][0]}, like ${near.name}`);
    return of[near.key];
  }),
  used = [...new Set(code)].sort(),
  level = (i) => [...new Set(used.map((c) => names[c][i]))].sort(),
  [regions, cities, states] = [level(1), level(2), level(3)];
fs.writeFileSync(
  V3 + "/areas.json",
  JSON.stringify({
    states,
    cities,
    regions,
    areas: used.map((c) => {
      const [name, region, city, state] = names[c];
      return [name, regions.indexOf(region), cities.indexOf(city), states.indexOf(state)];
    }),
    of: code.map((c) => used.indexOf(c)),
  }),
);
fs.copyFileSync(process.argv[2] + "/plans.json", V3 + "/plans.json");
