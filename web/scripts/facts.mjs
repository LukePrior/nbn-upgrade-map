// Adds up what the written part of each suburb page needs (biggest streets, target dates, connection types) into
// facts.json, so building the site doesn't have to read every address:  NBN_DATA=<folder> node scripts/facts.mjs
import fs from "node:fs";
import path from "node:path";
import { readIndex } from "../src/engine/format.js";
import { tally } from "../src/lib/facts.js";
import { titleCase } from "../src/core.js";

const data = process.env.NBN_DATA;
if (!data) throw new Error("Set NBN_DATA to the data folder");
const bytes = fs.readFileSync(path.join(data, "v3/index.bin"));
const { list } = readIndex(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
const facts = {};
for (const { key } of list) {
  const file = path.join(data, `s/${key}.json`);
  if (!fs.existsSync(file)) continue;
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  const t = tally(
    d.k.map((kind, i) => ({
      kind,
      tech: d.t[i],
      quarter: d.quarters[d.q[i]],
      street: titleCase(d.streets[d.s[i]]),
    })),
  );
  facts[key] = { ...t, streets: t.streets.slice(0, 6) };
}
fs.writeFileSync(path.join(data, "facts.json"), JSON.stringify(facts));
console.log(`${Object.keys(facts).length} suburbs`);
