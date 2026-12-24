// Serves the built site with the data folder beside it, the way Cloudflare does:  NBN_DATA=<folder> node scripts/preview.mjs [port]
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { redirect } from "../worker/links.mjs";
import { onRequestGet } from "../worker/address.mjs";

const dist = path.resolve(import.meta.dirname, "../dist");
const data = path.join(process.env.NBN_DATA, "out/store");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".jpg": "image/jpeg",
  ".xml": "application/xml",
  ".png": "image/png",
  ".txt": "text/plain",
};
const exists = (p) => fs.existsSync(path.join(dist, p, "index.html"));
let small;
const known = (key) =>
  (small ??= new Set(JSON.parse(fs.readFileSync(path.join(dist, "small.json"), "utf8")))).has(key);
globalThis.caches ??= { default: { match: async () => undefined, put: async () => {} } };

http
  .createServer(async (req, res) => {
    const url = new URL(req.url.replace(/^\/+/, "/"), `http://${req.headers.host}`);
    const to = await redirect(url, exists, known);
    if (to) return res.writeHead(302, { location: to }).end();
    if (url.pathname === "/api/address") {
      const r = await onRequestGet({ request: new Request(url), env: {}, waitUntil: () => {} });
      return res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
    }
    const isData = url.pathname.startsWith("/data/v3/");
    const root = isData ? data : dist;
    let file = path.join(root, decodeURIComponent(isData ? url.pathname.slice(9) : url.pathname));
    if (!file.startsWith(root)) return res.writeHead(403).end();
    if (url.pathname.endsWith("/")) file = path.join(file, "index.html");
    let status = 200;
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      status = 404;
      file = path.join(dist, "404.html");
      if (isData || !fs.existsSync(file)) return res.writeHead(404).end("Not found");
    }
    const body = fs.readFileSync(file);
    const type = TYPES[path.extname(file)] || "application/octet-stream";
    const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || "");
    if (range) {
      const part = body.subarray(+range[1], +range[2] + 1);
      return res
        .writeHead(206, {
          "content-type": type,
          "content-range": `bytes ${range[1]}-${+range[1] + part.length - 1}/${body.length}`,
        })
        .end(part);
    }
    const zip = /gzip/.test(req.headers["accept-encoding"] || "") && !/\/(b|l)\//.test(url.pathname);
    res
      .writeHead(status, { "content-type": type, ...(zip && { "content-encoding": "gzip" }) })
      .end(zip ? zlib.gzipSync(body, { level: 1 }) : body);
  })
  .listen(+process.argv[2] || 8600, "127.0.0.1", function () {
    console.log(`http://127.0.0.1:${this.address().port}/`);
  });
