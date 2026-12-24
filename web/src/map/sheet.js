// The phone's bottom sheet: three heights and a tucked-away one that leaves only the handle and the name (-1), moved by dragging anywhere on it, tapping the handle or the keyboard. On a desktop it is a plain side panel and this does nothing.
// While a finger is down only transforms change (no layout), so it keeps up with the finger. The contents scroll once the sheet is fully open; pulling down from their top closes it again.
import { $ } from "./util.js";
const panel = $("panel"),
  grab = $("grab"),
  scroll = $("scroll"),
  root = document.documentElement,
  phone = matchMedia("(max-width:799px),(max-height:480px)"),
  names = ["peek", "half", "full"],
  SLOP = 6,
  CAP = 110;
const hush = document.createElement("div");
hush.id = "hush";
panel.append(hush);
const cap = $("cap"); // hush: hides what is under the name when the panel is tucked away. cap: the white behind the search bar when it is fully open.
let at = 0,
  extra = 0,
  drag = null,
  ended = 0;
// All heights are what can be seen above the bottom of the screen, so they include the strip a phone keeps for its home bar.
const px = (name) => {
    probe.style.height = `var(${name})`;
    return probe.offsetHeight;
  },
  probe = document.createElement("i");
probe.style.cssText = "position:absolute;visibility:hidden;width:0;left:0;top:0";
document.body.append(probe);
let safe = 0,
  top = 68;
const measure = () => {
    safe = px("--safe");
    top = px("--top");
  },
  H = () => document.body.clientHeight;
measure();
const base = () => (innerHeight <= 480 ? 120 : innerWidth < 375 ? 320 : 272) + extra,
  peek = () => base() + safe,
  full = () => H() - top,
  heights = () => [peek(), Math.max(peek(), Math.round(H() * 0.56)), full()];
const title = () => {
  const t = [...panel.querySelectorAll("h1")].find((x) => x.offsetParent);
  return t
    ? Math.round(t.getBoundingClientRect().bottom - panel.getBoundingClientRect().top + scroll.scrollTop) + 8
    : 60;
}; // down to the end of the name, however many lines it takes
const tall = (n) => (n < 0 ? Math.max(title(), 52) + safe : heights()[n]),
  stops = () => [tall(-1), ...heights()];
const riders = () => [$("maker"), document.querySelector(".maplibregl-ctrl-bottom-right")].filter(Boolean); // the links and map credit sit on top of the sheet and move with it
export const sheet = {
  get height() {
    return phone.matches ? tall(at) : 0;
  },
  get at() {
    return at;
  },
  phone,
  set,
  room,
};
export function set(n) {
  at = n;
  if (drag?.on) return;
  measure();
  const h = tall(at),
    was = root.classList.contains("tucked"),
    tucked = at < 0 && phone.matches;
  root.style.setProperty("--show", h + "px");
  root.style.setProperty("--ride", Math.min(h, heights()[1]) + "px");
  names.forEach((c, i) => panel.classList.toggle(c, Math.max(at, 0) === i));
  root.classList.toggle("tucked", tucked);
  root.classList.toggle("opened", at === 2 && phone.matches);
  if (tucked) hush.style.top = title() + "px";
  if (was !== tucked) window.engine?.setPadding(nbnPad());
  if (at < 2) scroll.scrollTop = 0;
  grab.setAttribute("aria-expanded", String(at > 0));
  grab.firstElementChild.textContent = at === 2 ? "Show less" : "Show more";
}
export function room(px) {
  if (extra === px) return;
  extra = px;
  root.style.setProperty("--inset", base() + "px");
  set(at);
} // chosen filters need a taller resting height

const shift = (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42; // where it is right now, even halfway through settling
function start(x, y) {
  drag = { x, y, on: false, trail: [[performance.now(), y]] };
}
function lift(y) {
  // the finger has clearly moved up or down: from here the sheet follows it
  measure();
  const edge = panel.getBoundingClientRect().top;
  hush.style.top = title() + "px";
  Object.assign(drag, {
    on: true,
    y,
    from: shift(panel),
    h: H() - edge,
    stops: stops(),
    ride: riders().map((el) => [el, shift(el)]),
  });
  root.classList.add("dragging");
}
function paint() {
  if (!drag?.on) return;
  drag.frame = 0;
  const [low, , half, high] = drag.stops;
  let h = drag.h + drag.y - drag.now;
  if (h > high) h = high;
  if (h < low) h = low - (low - h) * 0.3;
  drag.shown = h;
  const d = drag.h - h;
  hush.style.opacity = Math.max(0, Math.min(1, 1 - (h - low) / 60));
  cap.style.opacity = Math.max(0, Math.min(1, 1 - (high - h) / CAP));
  panel.style.transform = `translate3d(0,${drag.from + d}px,0)`;
  for (const [el, y] of drag.ride)
    el.style.transform = `translate3d(0,${y + Math.min(drag.h, half) - Math.min(h, half)}px,0)`;
}
function follow(y) {
  const t = performance.now();
  drag.now = y;
  drag.trail.push([t, y]);
  while (drag.trail.length > 2 && t - drag.trail[0][0] > 90) drag.trail.shift();
  drag.frame ||= requestAnimationFrame(paint);
}
function finish(cancelled) {
  const d = drag;
  if (!d) return;
  if (!d.on) {
    drag = null;
    return;
  }
  cancelAnimationFrame(d.frame);
  if (d.now !== undefined) paint();
  drag = null;
  ended = performance.now();
  const hs = d.stops,
    h = d.shown ?? d.h,
    [t, y] = d.trail[0],
    quiet = performance.now() - d.trail.at(-1)[0] > 80,
    v = cancelled || quiet ? 0 : (y - d.trail.at(-1)[1]) / Math.max(16, d.trail.at(-1)[0] - t); // pixels a millisecond, over the last moment only
  let to = hs.reduce((b, x, i) => (Math.abs(x - h) < Math.abs(hs[b] - h) ? i : b), 0);
  if (v > 0.35)
    to = Math.max(
      0,
      hs.findIndex((x) => x > h + 1),
    );
  if (v > 0.35 && h >= hs[3]) to = 3;
  if (v < -0.35)
    to = Math.max(
      0,
      hs.findLastIndex((x) => x < h - 1),
    );
  if (v < -1.6) to = h > hs[1] + 40 ? 1 : 0;
  if (v > 1.6) to = 3;
  if (v < -0.35 && d.h > hs[1] + 20) to = Math.max(to, 1); // a hard flick goes all the way, but closing stops at the usual height first
  root.classList.remove("dragging");
  panel.getBoundingClientRect();
  panel.style.transform = hush.style.opacity = cap.style.opacity = "";
  for (const [el] of d.ride) el.style.transform = "";
  set(to - 1);
}
// Touch: decided on the first clear movement. Sideways belongs to the chart; up or down belongs to the sheet unless it is fully open and its contents can scroll.
panel.addEventListener(
  "touchstart",
  (e) => {
    if (!phone.matches) return;
    if (e.touches.length > 1) return finish(true);
    start(e.touches[0].clientX, e.touches[0].clientY);
    drag.top = !!e.target.closest?.("#grab,.top");
  },
  { passive: true },
);
panel.addEventListener(
  "touchmove",
  (e) => {
    if (!drag || e.touches.length > 1) return;
    const { clientX: x, clientY: y } = e.touches[0];
    if (!drag.on) {
      const dx = Math.abs(x - drag.x),
        dy = y - drag.y,
        mine = at < 2 || drag.top || (scroll.scrollTop <= 0 && dy > 0);
      if (!mine) {
        if (Math.abs(dy) >= SLOP) drag = null;
        return;
      }
      if (dx >= SLOP && dx > Math.abs(dy)) return void (drag = null);
      if (at === 2 && e.cancelable && dy > dx) e.preventDefault();
      if (Math.abs(dy) < SLOP) return;
      lift(drag.y + Math.sign(dy) * SLOP);
    }
    if (e.cancelable) e.preventDefault();
    follow(y);
  },
  { passive: false },
);
panel.addEventListener("touchend", () => finish(false));
panel.addEventListener("touchcancel", () => finish(true));
// Mouse, for a narrow window on a computer
panel.addEventListener("pointerdown", (e) => {
  if (
    e.pointerType === "mouse" &&
    phone.matches &&
    !e.button &&
    e.target.type !== "range" &&
    (at < 2 || e.target.closest?.("#grab,.top"))
  )
    start(e.clientX, e.clientY);
});
addEventListener("pointermove", (e) => {
  if (e.pointerType !== "mouse" || !drag) return;
  if (!drag.on) {
    if (Math.abs(e.clientY - drag.y) < SLOP) return;
    lift(e.clientY);
  }
  follow(e.clientY);
});
addEventListener("pointerup", (e) => e.pointerType === "mouse" && finish(false));
panel.addEventListener(
  "wheel",
  (e) => {
    if (phone.matches && at < 2 && e.deltaY > 0) set(2);
  },
  { passive: true },
);
panel.addEventListener(
  "click",
  (e) => {
    if (performance.now() - ended < 60 && e.detail) {
      e.stopPropagation();
      e.preventDefault();
    }
  },
  true,
); // the end of a drag isn't a tap
panel.addEventListener(
  "click",
  (e) => {
    if (phone.matches && at < 0 && e.target !== grab) {
      e.stopPropagation();
      e.preventDefault();
      set(0);
    }
  },
  true,
); // tucked away: a tap anywhere on it brings it back
grab.onclick = () => set(at === 2 ? 0 : at + 1);
addEventListener("resize", () => {
  finish(true);
  measure();
  set(at);
});
phone.addEventListener("change", () => set(at));
scroll.addEventListener("focusin", (e) => {
  if (
    phone.matches &&
    at < 2 &&
    e.target.matches(":focus-visible") &&
    e.target.getBoundingClientRect().bottom > H()
  )
    set(2);
});
set(0);
