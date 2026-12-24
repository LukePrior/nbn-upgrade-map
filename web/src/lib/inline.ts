// The styles and the first script are written into every page, so the first screen needs no other file.
import fs from "node:fs";
import { transform } from "lightningcss";
import { minifySync } from "rolldown/utils";

export const css = transform({
  filename: "map.css",
  code: Buffer.concat([fs.readFileSync("src/styles/map.css"), fs.readFileSync("src/styles/about.css")]),
  minify: true,
}).code.toString();
const small = minifySync("start.js", fs.readFileSync("src/map/start.js", "utf8"));
if (small.errors?.length) throw new Error("start.js: " + small.errors[0].message);
export const start = small.code;
