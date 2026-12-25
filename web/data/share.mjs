// Step 10. Keeps the pictures of shared links up to date, a few each run:  node data/share.mjs due|save <folder>
//   due   compares what each page's picture should say with what it said when it was made, and lists pages to redo in <folder>/due.json
//   save  uploads the pictures that scripts/pictures.mjs has made of them since, and remembers what those say
// A picture counts as made only once it's uploaded, so whatever goes wrong is tried again next time.
import { spawnSync } from "node:child_process";
import fs from "node:fs";

const [step, folder] = process.argv.slice(2),
  { BUCKET = "nbn-map-data", GITHUB_OUTPUT } = process.env,
  MOST = 30, // each run, a minute or two. The rest wait for the next one
  RECORD = `${BUCKET}/state/pictures.json`, // {page: the words in its picture}
  read = (f) => JSON.parse(fs.readFileSync(`${folder}/${f}`, "utf8")),
  write = (f, what) => fs.writeFileSync(`${folder}/${f}`, JSON.stringify(what)),
  r2 = (...args) => {
    const run = () => spawnSync("npx", ["wrangler", "r2", ...args, "--remote"], { encoding: "utf8" });
    let r = run();
    if (r.status !== 0 && !/key does not exist/.test(r.stderr + r.stdout)) r = run(); // Cloudflare has its moments
    return r.status === 0 ? "" : r.stderr + r.stdout || String(r.error || r.signal);
  };

/** Every page with a picture of its own: {page: [what the picture should say, its file]} */
function pages() {
  const all = {};
  for (const f of fs.readdirSync("dist", { recursive: true })) {
    if (!/(^|\/)index\.html$/.test(f)) continue;
    const html = fs.readFileSync("dist/" + f, "utf8"),
      file = /og:image" content="[^"]*\/(share\/[^"]+)"/.exec(html),
      says = /og:image:alt" content="([^"]*)"/.exec(html);
    if (file && says) all["/" + f.slice(0, -10)] = [says[1], file[1]];
  }
  return all;
}

const all = pages();
if (step === "due") {
  fs.mkdirSync(folder, { recursive: true });
  const problem = r2("object", "get", RECORD, "--file", `${folder}/said.json`);
  if (/key does not exist/.test(problem)) write("said.json", {});
  else if (problem) throw new Error(problem.slice(-600));
  const said = read("said.json"),
    old = Object.keys(all).filter((p) => said[p] !== all[p][0]),
    // those known to be wrong before those nobody has a record of
    due = [...old.filter((p) => said[p]), ...old.filter((p) => !said[p])].slice(0, MOST);
  write("due.json", due);
  console.log(`${old.length} pictures are out of date, ${due.length} to make now`);
  if (GITHUB_OUTPUT) fs.appendFileSync(GITHUB_OUTPUT, `count=${due.length}\n`);
} else {
  const due = read("due.json"),
    said = read("said.json"),
    made = due.filter((p) => fs.existsSync(`${folder}/${all[p][1]}`));
  if (!made.length) throw new Error(`None of the ${due.length} pictures could be made`);
  write(
    "upload.json",
    made.map((p) => ({ key: "v3/" + all[p][1], file: `${folder}/${all[p][1]}` })),
  );
  const now = Object.fromEntries(
    Object.keys(all).flatMap((p) => {
      const says = made.includes(p) ? all[p][0] : said[p];
      return says ? [[p, says]] : [];
    }),
  );
  write("says.json", now);
  const problem =
    r2("bulk", "put", BUCKET, "-f", `${folder}/upload.json`) ||
    r2("object", "put", RECORD, "--file", `${folder}/says.json`);
  if (problem) throw new Error(problem.slice(-600));
  console.log(`${made.length} of ${due.length} pictures made and uploaded`);
}
