// GET /api/address?q=12+illawarra+rd  ->  {"suggestions": [{id, address, suburb, state}]}
// NBN's address lookup only answers requests with an nbnco.com.au referer, which a web page can't send, so the browser
// asks this function and it asks NBN (the same call as code/nbn.py). Results are cached to keep requests to NBN low.
const LOOKUP_URL = "https://places.nbnco.net.au/places/v1/autocomplete?query=";
const MIN_LENGTH = 5;
const MAX_LENGTH = 100;
const CACHE_SECONDS = 24 * 60 * 60;
const TIMEOUT_MS = 5000;
const MAX_LOOKUPS_PER_MINUTE = 60;
const BLOCK_PAUSE_MS = 5 * 60 * 1000; // NBN blocks last about this long: don't keep hitting it

const visitors = new Map();
let pausedUntil = 0;

/** Who to count: an IPv4 address, or the first half of an IPv6 one, since one connection has endless second halves. */
export function visitorOf(ip) {
  if (!ip?.includes(":")) return ip || "local";
  const [head, tail] = ip.split("::");
  const parts = head ? head.split(":") : [];
  if (tail !== undefined) while (parts.length + (tail ? tail.split(":").length : 0) < 8) parts.push("0");
  return parts
    .concat(tail ? tail.split(":") : [])
    .slice(0, 4)
    .map((x) => x.replace(/^0+(?=.)/, ""))
    .join(":");
}

function reply(status, body, maxAge = 0) {
  return Response.json(body, {
    status,
    headers: { "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store" },
  });
}

export function normaliseQuery(text) {
  return (text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9/' -]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// NBN: "Unit 2 12 Smith St, Marrickville, NSW". Google-sourced: "12 Smith Street, Marrickville NSW, Australia"
export function parseSuggestion({ id, formattedAddress }) {
  const match = /,\s*([^,]+?),?\s+(ACT|NSW|NT|QLD|SA|TAS|VIC|WA|OT)(?:\s+\d{4})?(?:,\s*Australia)?$/i.exec(
    formattedAddress ?? "",
  );
  if (!match) {
    return null;
  }
  return {
    id: id?.startsWith("LOC") ? id : null,
    address: formattedAddress.replace(/,\s*Australia$/, ""),
    suburb: match[1],
    state: match[2].toUpperCase(),
  };
}

function overLimit(visitor, now) {
  const recent = (visitors.get(visitor) ?? []).filter((time) => now - time < 60 * 1000);
  recent.push(now);
  if (visitors.size > 5000) {
    visitors.clear();
  }
  visitors.set(visitor, recent);
  return recent.length > MAX_LOOKUPS_PER_MINUTE;
}

export async function onRequestGet({ request, env, waitUntil }) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") {
    return reply(403, { error: "This lookup is only for the map" });
  }
  const url = new URL(request.url);
  const query = normaliseQuery(url.searchParams.get("q"));
  if (query.length < MIN_LENGTH || query.length > MAX_LENGTH) {
    return reply(400, { error: `Enter ${MIN_LENGTH} to ${MAX_LENGTH} characters` });
  }

  const cache = caches.default;
  const cacheKey = new Request(`${url.origin}/api/address?q=${encodeURIComponent(query)}`);
  const cached = await cache.match(cacheKey);
  if (cached) {
    return cached;
  }

  const now = Date.now();
  if (now < pausedUntil) {
    return reply(503, { error: "Address search is busy, try again in a few minutes" });
  }
  // Cloudflare's own counter (SEARCHES) if it is set up, and a rough one here that only sees this instance
  const visitor = visitorOf(request.headers.get("cf-connecting-ip"));
  const allowed = await env?.SEARCHES?.limit({ key: visitor }).catch(() => null);
  if (allowed?.success === false || overLimit(visitor, now)) {
    return reply(429, { error: "Too many searches, try again in a minute" });
  }

  let data, status;
  try {
    const response = await fetch(LOOKUP_URL + encodeURIComponent(query), {
      headers: { referer: "https://www.nbnco.com.au/" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    if (status === 403 || status === 429) {
      pausedUntil = now + BLOCK_PAUSE_MS;
    }
    if (!response.ok) {
      throw new Error(`NBN returned ${status}`);
    }
    data = await response.json();
    if (!Array.isArray(data?.suggestions)) throw new Error("NBN sent something else"); // don't remember it as "no such address"
  } catch {
    // Logs are kept, so only NBN's status goes in: an error's own message can quote the address someone typed
    console.warn("Address lookup failed, NBN's answer:", status ?? "none");
    return reply(502, { error: "Address search isn't working right now" });
  }

  const suggestions = data.suggestions.map(parseSuggestion).filter(Boolean).slice(0, 8);
  const result = reply(200, { suggestions }, CACHE_SECONDS);
  waitUntil(cache.put(cacheKey, result.clone()));
  return result;
}
