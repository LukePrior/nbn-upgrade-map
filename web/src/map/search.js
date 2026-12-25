// One box for suburbs (instant, from the index) and addresses (NBN's own lookup, asked only once there's a street number).
import { $, h } from "./util.js";
// NBN writes "Se 2 324 Marrickville Rd"
export const tidy = (t) =>
  t
    .replace(/^[a-z]/, (c) => c.toUpperCase())
    .replace(/^Se (?=\S+ \d)/, "Suite ")
    .replace(/^([A-Za-z]+ \S*\d\S*) (?=\d)/, "$1, ");
// The suburb a misspelt name most likely means: at most two letters wrong (one in a short name), biggest first
export function closest(all, text, limit = 3) {
  const m = /^(.*?)(?:\s+(act|nsw|nt|qld|sa|tas|vic|wa))?(?:\s+(\d{4}))?$/.exec(
      text
        .trim()
        .toLowerCase()
        .replace(/[\s,-]+/g, " "),
    ),
    a = m[1],
    max = a.length < 5 ? 1 : 2,
    out = [];
  if (a.length < 4) return [];
  for (const s of all) {
    const b = s.name.toLowerCase();
    if (
      (m[2] && s.state.toLowerCase() !== m[2]) ||
      (m[3] && s.postcode !== m[3]) ||
      Math.abs(a.length - b.length) > max
    )
      continue;
    let p2 = null,
      p = Array.from({ length: b.length + 1 }, (_, i) => i),
      low = 0;
    for (let i = 1; i <= a.length && low <= max; i++) {
      const r = [i];
      low = i;
      for (let j = 1; j <= b.length; j++) {
        const same = a[i - 1] === b[j - 1];
        let v = Math.min(p[j] + 1, r[j - 1] + 1, p[j - 1] + (same ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
        r.push(v);
        if (v < low) low = v;
      }
      p2 = p;
      p = r;
    }
    if (p[b.length] <= max) out.push([p[b.length], s]);
  }
  return out
    .sort((x, y) => x[0] - y[0] || y[1].total - x[1].total)
    .slice(0, limit)
    .map((x) => x[1]);
}
export function setupSearch({ engine: e, areas, area, go, street, address, building, here }) {
  const q = $("q"),
    list = $("results"),
    clear = $("clear");
  let items = [],
    on = -1,
    run = 0,
    wait = 0,
    ask = null;
  const close = () => {
    list.hidden = true;
    q.setAttribute("aria-expanded", "false");
    q.removeAttribute("aria-activedescendant");
    on = -1;
  };
  const mark = (i) => {
    on = i;
    [...list.querySelectorAll("[role=option]")].forEach((x, j) => {
      x.setAttribute("aria-selected", String(j === i));
      if (j === i) x.scrollIntoView({ block: "nearest" });
    });
    i >= 0 ? q.setAttribute("aria-activedescendant", "o" + i) : q.removeAttribute("aria-activedescendant");
  };
  const pick = (i) => {
    const it = items[i];
    if (!it) return;
    run++;
    ask?.abort();
    clearTimeout(wait);
    q.value = "";
    clear.hidden = true;
    close();
    q.blur();
    it.run();
  };
  const show = (found, note, lead) => {
    items = found;
    on = -1;
    list.replaceChildren(
      lead ? h("p", { cls: "soft small lead-in", role: "status" }, lead) : "",
      ...found.map((it, i) =>
        h(
          "div",
          {
            role: "option",
            id: "o" + i,
            "aria-selected": "false",
            onpointerdown: (ev) => ev.preventDefault(),
            onclick: () => pick(i),
          },
          h("span", {}, it.text),
          h("span", { cls: "soft small" }, it.side),
        ),
      ),
      note ? h("p", { cls: "soft small", role: "status" }, note) : "",
    );
    list.hidden = false;
    q.setAttribute("aria-expanded", "true");
  };
  const inside = async (text) => {
    const [, start, end] = /^(.*?)((?:\s+(?:nsw|vic|qld|sa|wa|tas|nt|act))?(?:\s+\d{4})?)$/.exec(
        text.toLowerCase().replace(/,/g, " ").trim(),
      ),
      w = start.split(/\s+/);
    // the right Richmond if they said which, or else any
    for (const which of new Set([end, ""]))
      for (let i = 1; i < w.length; i++) {
        const name = w.slice(i).join(" "),
          hit = (await e.searchSuburbs(name + which, 3)).filter((s) => s.name.toLowerCase() === name);
        if (hit.length) return hit;
      }
    return [];
  }; // the suburb at the end of an address we couldn't find
  async function look() {
    const me = ++run,
      text = q.value.trim();
    clearTimeout(wait);
    ask?.abort();
    clear.hidden = !q.value;
    if (text.length < 2) return close();
    let subs = [];
    try {
      subs = await e.searchSuburbs(text, 6);
    } catch {
      if (me === run) show([], "Search needs a connection. Check yours and try again.");
      return;
    }
    if (me !== run) return;
    const wide = areas(text, 3).map((a) => ({
        text: a.name,
        side: a.side,
        exact: a.exact,
        run: () => area(a),
      })),
      option = (s) => ({ text: s.name, side: `${s.state} ${s.postcode}`, run: () => go(s.key) }),
      suburbs = subs.map(option),
      // "Summer Hill 2421" is a place, not an address
      place = /^[a-z][a-z' .,-]*\s\d{4}$/i.test(text),
      wants = !place && /\d/.test(text) && /[a-z]{2}/i.test(text) && text.length >= 6;
    if (!wants) {
      if (suburbs.length || wide.length || (/\d/.test(text) && !place)) {
        const same = subs.findIndex((s) => s.name.toLowerCase() === text.toLowerCase()),
          first = same >= 0 ? 1 : wide.some((x) => x.exact) ? 0 : Math.min(3, suburbs.length);
        return show(
          [...suburbs.slice(0, first), ...wide, ...suburbs.slice(first, 6)],
          suburbs.length || wide.length ? "" : "Keep typing the street name",
        );
      }
      const at = (await inside(text))[0];
      if (at) {
        // "buckley st marrickville": the street, lit up
        const typed = text
            .toLowerCase()
            .split(at.name.toLowerCase())[0]
            .replace(/[\s,]+$/, ""),
          bare = typed.replace(
            /\s+(street|st|road|rd|avenue|ave|av|lane|ln|place|pl|drive|dr|court|ct|crescent|cres|parade|pde|close|cl|way|highway|hwy|terrace|tce)$/,
            "",
          ),
          d = await e.details(at.key).catch(() => null);
        if (me !== run) return;
        const l = (d?.streets || [])
          .filter((x) => x.name.toLowerCase().startsWith(bare))
          .sort((a, b) => b.total - a.total)
          .slice(0, 4);
        return show(
          [
            ...l.map((x) => ({
              text: `${x.name}, ${at.name}`,
              side: "street",
              run: () => street(at.key, x.name),
            })),
            option(at),
          ],
          "For one home, start with its street number.",
        );
      }
      const near = closest(await e.national().catch(() => []), text);
      if (me !== run) return;
      return show(
        near.map(option),
        near.length ? "" : "No suburb by that name. For an address, start with the street number.",
        near.length ? "Did you mean" : "",
      );
    }
    show(suburbs, "Looking up addresses");
    wait = setTimeout(async () => {
      ask = new AbortController();
      try {
        const l = await e.searchAddresses(text, ask.signal);
        if (me !== run) return;
        const at = l.length ? [] : await inside(text);
        if (me !== run) return;
        const FLAT = /^(unit|apartment|apt|flat|shop|suite|se|villa|townhouse|level)\s+\S+\s+(?=\d)/i,
          whole =
            /^\d+[a-z]?(-\d+[a-z]?)?\s+[a-z]/i.test(text) &&
            l.filter((a) => FLAT.test(a.address)).length > 1 &&
            l.find((a) => FLAT.test(a.address)),
          block = whole && whole.address.replace(FLAT, "");
        show(
          [
            ...(block && parseInt(block) === parseInt(text)
              ? [
                  {
                    text: tidy(block),
                    side: "whole building",
                    run: () => building({ ...whole, id: null, address: block }),
                  },
                ]
              : []),
            ...l.slice(0, 7).map((a) => ({ text: tidy(a.address), side: "", run: () => address(a) })),
            ...suburbs,
            ...at.map(option),
          ],
          l.length
            ? ""
            : at.length
              ? "NBN has no address matching that. You can open the suburb and look on the map."
              : "NBN has no address matching that. Try the number and street name.",
        );
      } catch (x) {
        if (me !== run || x.name === "AbortError") return;
        const at = await inside(text).catch(() => []);
        if (me !== run) return;
        show(
          [...suburbs, ...at.map(option)],
          at.length
            ? "Address search isn't working right now. You can open the suburb and tap the address on the map."
            : "Address search isn't working right now. You can still search for the suburb and tap the address on the map.",
        );
      }
    }, 350);
  }
  q.oninput = look;
  q.onfocus = () => {
    e.searchSuburbs("australia").catch(() => {});
    if (q.value.trim().length > 1) look();
  };
  q.onblur = () =>
    setTimeout(() => {
      if (!$("search").contains(document.activeElement)) close();
    }, 120);
  clear.onclick = () => {
    q.value = "";
    look();
    q.focus();
  };
  q.onkeydown = (ev) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      if (items.length)
        mark((on + (ev.key === "ArrowDown" ? 1 : on < 0 ? 0 : -1) + items.length) % items.length);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      pick(Math.max(0, on));
    } else if (ev.key === "Escape") {
      if (list.hidden) q.blur();
      else close();
      ev.stopPropagation();
    }
  };
  $("locate").onclick = here;
  addEventListener("keydown", (ev) => {
    if (
      ev.key === "/" &&
      !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) &&
      !document.querySelector("dialog[open]")
    ) {
      ev.preventDefault();
      q.focus();
    }
  });
}
