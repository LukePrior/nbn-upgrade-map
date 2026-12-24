// Builds the whole site into dist/:  NBN_DATA=<folder> node scripts/build.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const run = (...args) => execFileSync(process.execPath, args, { stdio: "inherit" });
const web = path.resolve(import.meta.dirname, "..");
process.chdir(web);
run("scripts/version.mjs");
run("node_modules/astro/bin/astro.mjs", "build");
fs.cpSync(path.join(process.env.NBN_DATA, "out/site"), "dist/data/v3", {
  recursive: true,
  mode: fs.constants.COPYFILE_FICLONE,
});
// People who opened the old site in the last few hours still have its page, which asks for these. Remove a month after the switch.
for (const f of ["main.js", "main.css"]) fs.copyFileSync(`../site/${f}`, `dist/${f}`);

const test = process.env.NBN_PICTURES; // set only for the test copy
if (test) fs.appendFileSync("dist/_headers", "/*\n  X-Robots-Tag: noindex, nofollow\n");
for (const f of ["index.html", "nsw/marrickville/index.html", "nsw/index.html"]) {
  const html = fs.readFileSync(`dist/${f}`, "utf8");
  if (html.includes("__FIRST_URL__")) throw new Error(`${f} was not finished`);
  if (!test && html.includes("workers.dev")) throw new Error(`${f} points at the test site`);
}
const count = fs
  .readdirSync("dist", { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile()).length;
console.log(`${count} files in dist (Cloudflare takes 20,000)`);
if (count > 19500) throw new Error("Too many files for Cloudflare's free plan");
