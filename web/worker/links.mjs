// Where addresses that aren't a page should go: the old site's links, and places without a page of their own.
const STATE = "nsw|vic|qld|sa|wa|tas|nt|act|ot";
const tidy = (t) => encodeURIComponent((t || "").trim().toLowerCase().replace(/\s+/g, "-"));

/** The new address for an old one, or null. `exists(path)` says whether the site has that page, `known(key)` whether "NSW/marrickville" is a suburb. */
export async function redirect(url, exists, known) {
  let path = url.pathname;
  try {
    path = decodeURIComponent(path); // /act/o%27connor/
  } catch {}
  path = path
    .replace(/\/(index\.html)?$/, "")
    .replace(/\.html$/, "")
    .toLowerCase();
  const q = url.searchParams;

  // The old statistics page, for one state or the country
  if (path === "/stats") {
    const region = (q.get("region") || "").toLowerCase();
    return new RegExp(`^(${STATE})$`).test(region) && region !== "ot" ? `/${region}/` : "/?region=australia";
  }
  // The old map: /?suburb=marrickville&state=nsw&commit=... Anything the new map added (at, address, date) is the map's own.
  if (path === "" && q.get("suburb") && q.get("state")) {
    const page = `/${tidy(q.get("state"))}/${tidy(q.get("suburb"))}/`;
    const commit = /^[0-9a-f]{40}$/.test(q.get("commit") || "") ? `commit=${q.get("commit")}` : "";
    if (await exists(page)) {
      q.delete("suburb");
      q.delete("state");
      q.delete("commit");
      const rest = [commit, q.toString().replace(/%2C/g, ",")].filter(Boolean).join("&");
      return page + (rest ? "?" + rest : "");
    }
    return null; // a small suburb: the home page opens it
  }
  // /NSW/Marrickville, or a suburb too small for a page: open it on the map
  const place = new RegExp(`^/(${STATE})(?:/([a-z0-9'-]+))?$`).exec(path);
  if (place) {
    const page = path + "/";
    if (url.pathname !== page && (await exists(page))) return page + url.search;
    const state = place[1].toUpperCase();
    if (place[2] && !(await exists(page)) && (await known(`${state}/${place[2]}`)))
      return `/?suburb=${place[2]}&state=${state}`;
  }
  return null;
}
