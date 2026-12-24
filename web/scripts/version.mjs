// Gives every data file a name made from what's in it:  NBN_DATA=<folder> node scripts/version.mjs
// v3/m/NSW/marrickville.bin becomes out/site/m/NSW/marrickville.<version>.bin. The version is the same for a file group's four parts (m, b, l, past), and
// index.bin lists them, so a browser can keep a file forever, can't pair a new map with old details, and rolling the site back rolls its data back.
//   out/site   goes out with the pages (plain files: free to serve, never through the Worker)
//   out/store  goes to R2: all of it, so taps can read parts of b and l, and a page left open can still find last week's files
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readIndex } from "../src/engine/format.js";

const folder = process.env.NBN_DATA;
if (!folder) throw new Error("Set NBN_DATA to the data folder");
const from = path.join(folder, "v3"),
  out = path.join(folder, "out");
fs.rmSync(out, { recursive: true, force: true });
const read = (f) => fs.readFileSync(path.join(from, f));
const hash = (...parts) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};
let files = 0;
function put(root, name, body) {
  const to = path.join(out, root, name);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (typeof body === "string") fs.linkSync(body, to);
  else fs.writeFileSync(to, body);
  files++;
}
const index = read("index.bin"),
  { list } = readIndex(index.buffer.slice(index.byteOffset, index.byteOffset + index.length)),
  packs = list.filter((s) => s.pack === s.key).map((s) => s.key),
  versions = Buffer.alloc(packs.length * 4);
packs.forEach((pack, i) => {
  const parts = ["m", "b", "l", "past"],
    v = hash(...parts.map((d) => read(`${d}/${pack}.bin`))).subarray(0, 4);
  v.copy(versions, i * 4);
  for (const d of parts) {
    const name = `${d}/${pack}.${v.toString("hex")}.bin`,
      source = path.join(from, `${d}/${pack}.bin`);
    if (d === "m" || d === "past") put("site", name, source);
    put("store", name, source);
  }
});
const tops = {
    "index.bin": Buffer.concat([index, versions]),
    ...Object.fromEntries(
      ["counts.bin", "shares.bin", "areas.json", "plans.json", "regions.json"].map((f) => [f, read(f)]),
    ),
  },
  shapes = fs.readdirSync(path.join(from, "a")).sort(),
  all = hash(...Object.values(tops), ...shapes.map((f) => read("a/" + f)))
    .toString("hex")
    .slice(0, 8);
for (const [f, body] of [...Object.entries(tops), ...shapes.map((f) => ["a/" + f, read("a/" + f)])])
  for (const root of ["site", "store"]) put(root, f.replace(/(\.\w+)$/, `.${all}$1`), body);
fs.writeFileSync(
  path.join(out, "versions.json"),
  JSON.stringify({
    all,
    packs: Object.fromEntries(packs.map((p, i) => [p, versions.toString("hex", i * 4, i * 4 + 4)])),
  }),
);
console.log(`${files} files, data version ${all}`);
