// Where the map opens and which street tiles that needs. first.js uses this before MapLibre has arrived and engine.js afterwards, so both get the same answer.
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const dotsZoomFor = (w, h) => 12.4 + clamp(Math.log2(Math.sqrt(w * h) / 574), -0.3, 1) * 0.75; // bigger windows show more suburbs, so they zoom in a little further before dots load
// The view that fits a suburb (from readMap) in a w x h window -> {x, y (web mercator, 0-1), zoom}, or null if there's no room inside the padding
export function cameraFor(s, w, h, padding = 0) {
  const p =
      typeof padding === "number"
        ? { top: padding, bottom: padding, left: padding, right: padding }
        : { top: 0, bottom: 0, left: 0, right: 0, ...padding },
    W = w - p.left - p.right,
    H = h - p.top - p.bottom;
  if (W <= 0 || H <= 0) return null;
  const xs = Float32Array.from(s.x).sort(),
    ys = Float32Array.from(s.y).sort(),
    frame = (cut) => {
      const t = Math.floor(s.points * cut),
        e = s.points - 1 - t,
        zoom = Math.min(16.5, Math.log2(W / (xs[e] - xs[t]) / 512), Math.log2(H / (ys[e] - ys[t]) / 512)),
        px = 512 * 2 ** zoom;
      return {
        x: s.mx + (xs[t] + xs[e]) / 2 + (p.right - p.left) / 2 / px,
        y: s.my + (ys[t] + ys[e]) / 2 + (p.bottom - p.top) / 2 / px,
        zoom,
      };
    };
  const all = frame(0.004),
    dz = dotsZoomFor(w, h);
  if (all.zoom >= dz) return all;
  const near = frame(0.04);
  if (near.zoom < 9.7) {
    const m = s.points >> 1,
      px = 512 * 2 ** 9.7;
    return {
      x: s.mx + xs[m] + (p.right - p.left) / 2 / px,
      y: s.my + ys[m] + (p.bottom - p.top) / 2 / px,
      zoom: 9.7,
    };
  }
  /* scattered over hundreds of kilometres: open in the middle of its addresses, close enough for dots */ return near.zoom >
    dz
    ? { ...near, zoom: Math.max(all.zoom, dz) }
    : near; // ignore the odd stray address, and in a town with farms around it, frame the town
}
// Street tiles a view needs -> ["14/15071/9832", ...]
export function tilesIn({ x, y, zoom }, w, h, maxzoom) {
  const z = clamp(Math.floor(zoom), 0, maxzoom),
    n = 2 ** z,
    dx = w / 1024 / 2 ** zoom,
    dy = h / 1024 / 2 ** zoom,
    at = (v) => clamp(Math.floor(v * n), 0, n - 1),
    out = [];
  for (let i = at(x - dx); i <= at(x + dx); i++)
    for (let j = at(y - dy); j <= at(y + dy); j++) out.push(`${z}/${i}/${j}`);
  return out;
}
