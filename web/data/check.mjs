// Step 7. Refuses to publish data that doesn't add up:  node check.mjs <state folder> <data folder>
// FORCE=1 skips the comparison with what is published now, for a change that is meant to be big.
import fs from "node:fs";
import { readCounts, readIndex, readMap, readPast, toDay } from "../src/engine/format.js";
import { series } from "../src/engine/past.js";
const [STATE, DATA] = process.argv.slice(2),
  V3 = DATA + "/v3",
  read = (f) => {
    const b = fs.readFileSync(`${V3}/${f}`);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  },
  wrong = [],
  { list } = readIndex(read("index.bin")),
  counts = readCounts(read("counts.bin")),
  packs = Map.groupBy(list, (s) => s.pack),
  row = new Map(list.map((s, i) => [s.key, i]));
let total = 0,
  dates = 0,
  stories = 0;
for (const [pack, suburbs] of packs) {
  try {
    const maps = [readMap(read(`m/${pack}.bin`))].flat(),
      past = readPast(read(`past/${pack}.bin`)),
      size = fs.statSync(`${V3}/b/${pack}.bin`).size,
      key = (l) => l.map((s) => s.key).join();
    if (
      key(maps) !== key(past) ||
      [...suburbs]
        .map((s) => s.key)
        .sort()
        .join() !==
        maps
          .map((s) => s.key)
          .sort()
          .join()
    )
      throw new Error("the files list different suburbs");
    if (maps.reduce((a, m) => a + m.blocks.reduce((b, x) => b + x.size, 0), 0) !== size)
      throw new Error("details have the wrong length");
    const units = maps.reduce((a, m) => a + m.units, 0);
    if (fs.statSync(`${V3}/l/${pack}.bin`).size !== units * 5)
      throw new Error("the list of NBN IDs has the wrong length");
    maps.forEach((m, i) => {
      const s = suburbs.find((x) => x.key === m.key);
      if (m.units !== s.total || past[i].units !== m.units)
        throw new Error(`${m.key} has ${m.units}, ${s.total} and ${past[i].units} addresses`);
      if (past[i].days.at(-1) !== toDay(m.date))
        throw new Error(`${m.key}: map and history end on different days`);
      const end = series(past[i]).status.at(-1),
        map = counts[row.get(m.key)].counts;
      if (end.join() !== map.join()) throw new Error(`${m.key}: history ends on ${end}, the map has ${map}`);
    });
    total += units;
    for (const p of past) {
      dates = Math.max(dates, p.days.length);
      stories = Math.max(stories, p.start.length);
    }
  } catch (e) {
    wrong.push(`${pack}: ${e.message}`);
  }
}
// readPast keeps these in one and two bytes
if (dates > 250 || stories > 65000)
  wrong.push(`the history format is full: ${dates} dates, ${stories} stories in one suburb`);
console.log(
  `most dates in a suburb ${dates} (limit 256), most different histories ${stories} (limit 65,536)`,
);
console.log(`${list.length} suburbs in ${packs.size} files, ${total} addresses`);
const share = [0, 1].reduce((a, k) => a + list.reduce((b, s, i) => b + counts[i].counts[k], 0), 0) / total,
  now = { suburbs: Object.fromEntries(list.map((s) => [s.key, s.total])), total, share },
  last = STATE + "/published.json";
if (fs.existsSync(last) && !process.env.FORCE) {
  const was = JSON.parse(fs.readFileSync(last)),
    before = Object.entries(was.suburbs),
    gone = before.map((x) => x[0]).filter((k) => !now.suburbs[k]),
    shrunk = before.filter(([k, n]) => n - now.suburbs[k] > 100 && now.suburbs[k] < 0.8 * n);
  for (const [k, n] of shrunk) wrong.push(`${k} went from ${n} addresses to ${now.suburbs[k]}`);
  if (gone.length > 3) wrong.push(`${gone.length} suburbs have gone: ${gone.slice(0, 5)}`);
  if (Math.abs(total / was.total - 1) > 0.005) wrong.push(`${was.total} addresses became ${total}`);
  if (Math.abs(share - was.share) > 0.01)
    wrong.push(`${(was.share * 100).toFixed(1)}% with fibre became ${(share * 100).toFixed(1)}%`);
}
if (wrong.length) {
  console.error(wrong.slice(0, 20).join("\n"));
  console.error(`${wrong.length} problems. Nothing was published.`);
  process.exit(1);
}
fs.writeFileSync(DATA + "/published.json", JSON.stringify(now));
