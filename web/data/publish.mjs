// Step 9. Puts a finished build online:  node data/publish.mjs <state folder> <data folder>
//   WRANGLER   the config file (wrangler.jsonc)     BUCKET  the R2 bucket     SITE  where to check that it works     DRY=1  only say what would happen
// New data files go up first, then the pages that ask for them, then the state. If any step fails the old site stays as it was, and running it again is safe.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [STATE, DATA] = process.argv.slice(2).map((p) => path.resolve(p)),
  {
    WRANGLER = "wrangler.jsonc",
    BUCKET = "nbn-map-data",
    SITE = "https://nbn.lukeprior.com",
    DRY,
  } = process.env,
  KEEP = 30, // days that replaced files stay, for pages left open
  STORE = DATA + "/out/store",
  read = (f) => JSON.parse(fs.readFileSync(f, "utf8")),
  sleep = (s) => new Promise((r) => setTimeout(r, s * 1000)),
  wrangler = (...args) => ["npx", ["wrangler", ...args]];
async function keepTrying(what, command, times = 8) {
  if (DRY) return console.log("would", what);
  for (let i = 1; ; i++) {
    const r = spawnSync(...command, { encoding: "utf8" });
    if (r.status === 0) return console.log(what); // null when it was killed or isn't there
    if (i === times)
      throw new Error(
        `${what} failed ${times} times: ${(r.stderr || r.stdout || String(r.error || r.signal)).slice(-600)}`,
      );
    await sleep(60); // Cloudflare takes about 1,200 files in 5 minutes, then says no for a while
  }
}

const now = read(DATA + "/published.json"),
  was = fs.existsSync(STATE + "/published.json") ? read(STATE + "/published.json") : {},
  versions = read(DATA + "/out/versions.json"),
  parts = (packs) =>
    Object.entries(packs || {}).flatMap(([p, v]) => ["b", "l", "m", "past"].map((d) => `${d}/${p}.${v}.bin`)),
  tops = fs
    .readdirSync(STORE, { withFileTypes: true })
    .flatMap((f) =>
      f.isFile() ? f.name : f.name === "a" ? fs.readdirSync(STORE + "/a").map((x) => "a/" + x) : [],
    ),
  names = new Set([...parts(versions.packs), ...tops]),
  had = new Set([...parts(was.packs), ...(was.tops || [])]),
  fresh = [...names].filter((n) => !had.has(n)),
  today = new Date().toISOString().slice(0, 10),
  before = (days) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10),
  old = before(KEEP),
  replaced = [...(was.replaced || []), { day: today, names: [...had].filter((n) => !names.has(n)) }],
  again = new Set(replaced.filter((r) => r.day > old).flatMap((r) => r.names)),
  gone = replaced
    .filter((r) => r.day <= old)
    .flatMap((r) => r.names.filter((n) => !names.has(n) && !again.has(n)));
const groups = parts(versions.packs).filter((n) => n[0] === "m" && !had.has(n)).length;
console.log(
  `${fresh.length} new files (${groups} of ${Object.keys(versions.packs).length} groups of suburbs), ${gone.length} old ones to delete`,
);
if (was.packs && groups > 800 && !process.env.FORCE)
  throw new Error(
    "Far more suburbs changed than a day of checks can. If that's right, run it again with FORCE=1.",
  );

for (let i = 0; i < fresh.length; i += 500) {
  const list = `${DATA}/upload.json`;
  fs.writeFileSync(
    list,
    JSON.stringify(fresh.slice(i, i + 500).map((n) => ({ key: "v3/" + n, file: `${STORE}/${n}` }))),
  );
  await keepTrying(
    `upload files ${i + 1} to ${Math.min(i + 500, fresh.length)}`,
    wrangler("r2", "bulk", "put", BUCKET, "--remote", "-f", list, "--concurrency", "8"),
    15,
  );
}
await keepTrying("publish the pages", wrangler("deploy", "-c", WRANGLER), 5);

// Does it work? One page, one data file from the pages, one from R2, and a page that shouldn't exist
async function works() {
  const v = versions.packs["NSW/marrickville"],
    get = (p, headers) =>
      fetch(SITE + p, { headers, redirect: "manual", signal: AbortSignal.timeout(20000) }),
    page = await get("/nsw/marrickville/"),
    html = await page.text(),
    part = await get(`/data/v3/b/NSW/marrickville.${v}.bin`, { range: "bytes=0-9" });
  if (!page.ok || !html.includes(versions.all)) return "the page isn't the new one yet";
  if (!(await get(`/data/v3/m/NSW/marrickville.${v}.bin`)).ok) return "no map data";
  if (part.status !== 206 || (await part.arrayBuffer()).byteLength !== 10) return "no address details";
  if ((await get("/nsw/no-such-place/")).status !== 404) return "a page that doesn't exist opens";
}
if (!DRY) {
  let problem;
  for (let i = 0; i < 12; i++) {
    problem = await works().catch((e) => e.message);
    if (!problem) break;
    await sleep(10);
  }
  if (problem) {
    console.error("The new version doesn't work, going back to the one before:", problem);
    execFileSync(...wrangler("rollback", "-c", WRANGLER, "-y", "-m", "Automatic: " + problem), {
      stdio: "inherit",
    });
    process.exit(1);
  }
  console.log("checked", SITE);
}

if (DRY) process.exit();
fs.writeFileSync(
  STATE + "/published.json",
  JSON.stringify({
    ...now,
    packs: versions.packs,
    tops,
    replaced: replaced.filter((r) => r.day > before(KEEP + 3) && r.names.length), // listed for a few days, as the Worker only looks once a day,
  }),
);
fs.copyFileSync(DATA + "/packs.json", STATE + "/packs.json");
fs.writeFileSync(DATA + "/remove.json", JSON.stringify(gone.map((n) => "v3/" + n)));
execFileSync("tar", [
  "-cf",
  DATA + "/state.tar",
  "-C",
  STATE,
  "commit",
  "packs.json",
  "published.json",
  "raw",
]);
const put = (name, file) =>
  wrangler("r2", "object", "put", `${BUCKET}/state/${name}`, "--remote", "--file", file);
await keepTrying("list the old files for the Worker to delete", put("remove.json", DATA + "/remove.json"));
await keepTrying("save the state", put("state.tar", DATA + "/state.tar"));
// and a copy that stays for four weeks: state-0.tar to state-3.tar, one a week
await keepTrying(
  "save this week's copy",
  put(`state-${Math.floor(Date.now() / 6048e5) % 4}.tar`, DATA + "/state.tar"),
);
