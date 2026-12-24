import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";

/* The page starts loading its suburb before the map code has arrived, from a plain script in <head> (Safari runs module
   scripts too late for this). That script needs the built name of engine/first.js, which only exists after the build, so
   the page is written with __FIRST_URL__ and this fills it in, along with a preload for every file the map starts with. */
const FIRST = fileURLToPath(new URL("./src/engine/first.js", import.meta.url));
const APP = fileURLToPath(new URL("./src/map/app.js", import.meta.url));

function earlyStart() {
  let first = null;
  let preload = [];
  return {
    name: "early-start",
    hooks: {
      "astro:config:setup": ({ command, updateConfig }) => {
        if (command === "dev") first = "/src/engine/first.js";
        updateConfig({
          vite: {
            plugins: [
              {
                name: "early-start",
                apply: "build",
                applyToEnvironment: (env) => env.name === "client",
                buildStart() {
                  this.emitFile({ type: "chunk", id: FIRST, name: "first", preserveSignature: "strict" });
                },
                generateBundle(_, bundle) {
                  const chunks = Object.values(bundle).filter((c) => c.type === "chunk");
                  const find = (id) => chunks.find((c) => c.facadeModuleId?.split("?")[0] === id) || chunks.find((c) => c.moduleIds.includes(id));
                  const wanted = new Set();
                  const add = (c) => {
                    if (!c || wanted.has(c.fileName)) return;
                    wanted.add(c.fileName);
                    for (const f of c.imports) add(bundle[f]);
                  };
                  const start = find(FIRST);
                  if (!start) throw new Error("engine/first.js is missing from the build");
                  add(start);
                  add(find(APP));
                  first = "/" + start.fileName;
                  preload = [...wanted];
                },
              },
            ],
          },
        });
      },
      "astro:server:setup": ({ server }) => {
        server.middlewares.use((req, res, next) => {
          const end = res.end.bind(res);
          const write = res.write.bind(res);
          const fill = (b) => (b && String(res.getHeader("content-type")).includes("text/html") ? String(b).replace("__FIRST_URL__", first) : b);
          res.write = (b, ...a) => write(typeof b === "string" || Buffer.isBuffer(b) ? fill(b) : b, ...a);
          res.end = (b, ...a) => end(typeof b === "string" || Buffer.isBuffer(b) ? fill(b) : b, ...a);
          next();
        });
      },
      "astro:build:done": ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        const links = preload.map((f) => `<link rel="modulepreload" href="/${f}">`).join("");
        let pages = 0;
        for (const f of fs.readdirSync(root, { recursive: true })) {
          if (!f.endsWith(".html")) continue;
          const file = path.join(root, f);
          const html = fs.readFileSync(file, "utf8");
          if (!html.includes("__FIRST_URL__")) continue;
          fs.writeFileSync(file, html.replace("__FIRST_URL__", first).replace(/<meta name="nbn-preload"\s*\/?>/, links));
          pages++;
        }
        if (!pages) throw new Error("No page had __FIRST_URL__ to fill in");
        logger.info(`${pages} pages start with ${first}; ${preload.length} files preloaded`);
      },
    },
  };
}

export default defineConfig({
  site: "https://nbn.lukeprior.com",
  trailingSlash: "always",
  compressHTML: true,
  integrations: [earlyStart()],
  vite: { build: { assetsInlineLimit: 0 } },
});
