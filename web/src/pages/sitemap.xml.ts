import { areas, withPage } from "../lib/data.ts";
import { SITE } from "../lib/site.ts";
export function GET() {
  const newest = withPage.reduce((d, s) => (s.date > d ? s.date : d), "");
  const urls = [
    { path: "/", date: newest },
    { path: "/about/", date: newest },
    ...areas.map((a) => ({ path: a.path, date: a.list.reduce((d, s) => (s.date > d ? s.date : d), "") })),
    ...withPage.map((s) => ({ path: `/${s.key.toLowerCase()}/`, date: s.date })),
  ];
  const body = urls
    .map((u) => `<url><loc>${SITE}${u.path}</loc><lastmod>${u.date}</lastmod></url>`)
    .join("\n");
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`,
    { headers: { "content-type": "application/xml" } },
  );
}
