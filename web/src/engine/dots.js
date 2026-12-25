import { mercY } from "./format.js";
// The WebGL layers. One draw call per suburb, one GL point per dot (instanced squares were 10 to 30 times slower without a strong GPU).
// MapLibre's own circle layers would re-tile every loaded suburb on each change; here a recolour is one small buffer upload.
// Each dot is one colour. Row colours, sizes and outlines are uniforms, so zooming and switching colours cost nothing per dot. Fading between dates is a separate program, because phones run out of pixel work first.
const VERT = `precision highp float; attribute vec2 p; attribute vec4 k; // k = row, cue, address count (low, high byte)
uniform mat4 M; uniform vec2 px; uniform vec3 C[12], L[12]; uniform float R[12], W[12], G, halo, dpr; varying vec2 off; varying vec3 fill, line; varying float r, w, side, cue;
float size(vec4 k) { float n = k.z + k.w * 256.; return n < .5 ? 0. : R[int(k.x + .5)] * min(2.2, 1. + G * log2(n)); }
#ifdef FADE
attribute vec4 k0; uniform float fade;
#endif
void main() { int i = int(k.x + .5); fill = C[i]; line = L[i]; w = W[i]; cue = k.y; r = size(k);
#ifdef FADE
  int j = int(k0.x + .5); float was = size(k0); if (r == 0.) { fill = C[j]; line = L[j]; w = W[j]; } else if (was > 0.) { fill = mix(C[j], fill, fade); line = mix(L[j], line, fade); w = mix(W[j], w, fade); } r = mix(was, r, fade); if (k != k0) r *= 1. + .35 * sin(fade * 3.1416); cue *= fade;
#endif
  if (r == 0.) { gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 1.; return; }
  float R1 = r + w + halo; side = 2. * R1 + 2. / dpr; gl_PointSize = side * dpr; gl_Position = M * vec4(p, 0., 1.); vec2 c = gl_Position.xy / gl_Position.w, e = clamp(c, -.9999, .9999);
  off = (c - e) / px * vec2(1., -1.); if (max(abs(off.x), abs(off.y)) > R1) { gl_Position = vec4(2., 2., 2., 1.); return; } gl_Position.xy = e * gl_Position.w; } // points vanish once their centre leaves the screen, so big ones are held at the edge and drawn shifted`;
const FRAG = `precision highp float; varying vec2 off; varying vec3 fill, line; varying float r, w, side, cue; uniform vec3 ink, hint; uniform float alpha, solid, halo, dpr, grey;
void main() { float d = length((gl_PointCoord - .5) * side - off), t = r + w; if (d > t + halo + .5 / dpr) discard;
#define IN(q) clamp((q - d) * dpr + .5, 0., 1.)
  if (halo > 0.) { gl_FragColor = mix(vec4(ink, 1.), vec4(1.), IN(t + 1.5)) * IN(t + halo) * (1. - IN(t)) * alpha; return; }
  vec4 c = vec4(fill, 1.) * solid; if (w > 0.) c = mix(vec4(line, 1.), c, IN(r));
  if (cue > 0. && r > 3.2) { float q = max(1.4, r * .34); c = mix(c, vec4(1.), IN(q + .9) * cue); c = mix(c, vec4(hint, 1.), IN(q) * cue); }
  if (grey > 0.) c = vec4(vec3(.72), 1.) * .3;
  gl_FragColor = c * IN(t) * alpha; }`;
const BUBBLE_V = `precision highp float; attribute vec2 p; attribute vec2 a; uniform mat4 M; uniform float z, dpr; varying float s, r; void main() { gl_Position = M * vec4(p, 0., 1.); s = a.y; r = max(1.1, a.x * z); gl_PointSize = (r * 2. + 1.) * dpr; if (a.y < -.015) gl_Position = vec4(2., 2., 2., 1.); }`;
const BUBBLE_F = `precision highp float; varying float s, r; uniform vec3 ramp[5]; uniform float alpha; void main() { float d = length(gl_PointCoord - .5) * (2. * r + 1.); vec3 c = s < 0. ? ramp[4] : s < .25 ? ramp[0] : s < .5 ? ramp[1] : s < .75 ? ramp[2] : ramp[3]; gl_FragColor = vec4(c, 1.) * smoothstep(r + .5, r - .5, d) * alpha; }`;
export const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
function program(gl, v, f) {
  const p = gl.createProgram();
  for (const [t, s] of [
    [gl.VERTEX_SHADER, v],
    [gl.FRAGMENT_SHADER, f],
  ]) {
    const h = gl.createShader(t);
    gl.shaderSource(h, s);
    gl.compileShader(h);
    if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost())
      throw new Error(gl.getShaderInfoLog(h));
    gl.attachShader(p, h);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost())
    throw new Error(gl.getProgramInfoLog(p));
  const u = {},
    a = {};
  for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) {
    const n = gl.getActiveUniform(p, i).name;
    u[n.replace("[0]", "")] = gl.getUniformLocation(p, n);
  }
  for (let i = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i--;) {
    const n = gl.getActiveAttrib(p, i).name;
    a[n] = gl.getAttribLocation(p, n);
  }
  return { p, u, a };
}
const matrixOf = (m) => m.defaultProjectionData?.mainMatrix || m; // MapLibre 5 passes an object
// moves the matrix origin to (x, y) in double precision, so points stay exact at street level
const shifted = (m, x, y) => {
  const o = Float32Array.from(m);
  for (let i = 0; i < 4; i++) o[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i];
  return o;
};

// host: {map, theme, suburbs(): iterable, fresh(suburb): bring s.look and s.order up to date, look(zoom): {fills, lines, radii, widths, growth, solid}, hint, alphaOf(suburb, zoom), fade(): 0-1, selected(): {suburb, point} | null}
export function dotsLayer(host) {
  let gl, still, fading;
  return {
    id: "dots",
    type: "custom",
    renderingMode: "2d",
    onAdd(map, g) {
      gl = g;
      still = program(gl, VERT, FRAG);
      fading = null;
      for (const s of host.suburbs()) delete s.gpu;
    },
    onRemove() {
      for (const s of host.suburbs()) this.free(s);
    },
    free(s) {
      if (s.gpu) {
        for (const b of [s.gpu.pos, s.gpu.now, s.gpu.order, s.gpu.was]) if (b) gl.deleteBuffer(b);
        s.gpu = null;
      }
    },
    render(_, m) {
      if (host.veiled()) return host.onDraw(0);
      const map = host.map,
        z = map.getZoom(),
        M = matrixOf(m),
        cv = map.getCanvas(),
        dpr = cv.width / cv.clientWidth,
        t = host.theme,
        fade = host.fade(),
        b = map.getBounds(),
        vx0 = (180 + b.getWest()) / 360,
        vx1 = (180 + b.getEast()) / 360,
        vy0 = mercY(b.getNorth()),
        vy1 = mercY(b.getSouth()),
        mixing = fade < 1,
        P = mixing ? (fading ??= program(gl, "#define FADE\n" + VERT, FRAG)) : still,
        { u, a } = P,
        names = mixing ? ["p", "k", "k0"] : ["p", "k"],
        l = host.look(z);
      gl.useProgram(P.p);
      gl.bindVertexArray?.(null);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(u.px, 2 / cv.clientWidth, 2 / cv.clientHeight);
      gl.uniform1f(u.G, l.growth);
      gl.uniform1f(u.dpr, dpr);
      gl.uniform1f(u.solid, l.solid);
      gl.uniform3fv(u.C, l.fills);
      gl.uniform3fv(u.L, l.lines);
      gl.uniform1fv(u.R, l.radii);
      gl.uniform1fv(u.W, l.widths);
      gl.uniform3fv(u.hint, host.hint);
      gl.uniform3fv(u.ink, t.ink);
      if (mixing) gl.uniform1f(u.fade, fade);
      for (const n of names) gl.enableVertexAttribArray(a[n]);
      const draw = (s, one) => {
        const g = s.gpu,
          at = (buffer, n, size, type, stride) => {
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.vertexAttribPointer(a[n], size, type, false, stride, 0);
          };
        at(g.pos, "p", 2, gl.FLOAT, 8);
        at(g.now, "k", 4, gl.UNSIGNED_BYTE, 4);
        if (mixing) at(g.was && s.was ? g.was : g.now, "k0", 4, gl.UNSIGNED_BYTE, 4);
        if (one !== undefined) gl.drawArrays(gl.POINTS, one, 1);
        else {
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.order);
          gl.drawElements(gl.POINTS, s.points, gl.UNSIGNED_SHORT, 0);
        }
      };
      gl.uniform1f(u.halo, 0);
      let drawn = 0;
      for (const s of host.suburbs()) {
        const al = host.alphaOf(s, z);
        if (
          al <= 0 ||
          s.bounds[2] < vx0 ||
          s.bounds[0] > vx1 ||
          s.bounds[3] < vy0 ||
          s.bounds[1] > vy1 ||
          !s.points
        )
          continue;
        host.fresh(s);
        if (!s.gpu) {
          s.gpu = { pos: gl.createBuffer(), now: gl.createBuffer(), order: gl.createBuffer(), was: null };
          gl.bindBuffer(gl.ARRAY_BUFFER, s.gpu.pos);
          gl.bufferData(gl.ARRAY_BUFFER, s.xy, gl.STATIC_DRAW);
          s.dirty = true;
        }
        if (s.dirty) {
          if (s.was) {
            s.gpu.was ??= gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, s.gpu.was);
            gl.bufferData(gl.ARRAY_BUFFER, s.was, gl.DYNAMIC_DRAW);
          }
          gl.bindBuffer(gl.ARRAY_BUFFER, s.gpu.now);
          gl.bufferData(gl.ARRAY_BUFFER, s.look, gl.DYNAMIC_DRAW);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.gpu.order);
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, s.order, gl.DYNAMIC_DRAW);
          s.dirty = false;
        }
        gl.uniformMatrix4fv(u.M, false, shifted(M, s.mx, s.my));
        gl.uniform1f(u.alpha, al);
        gl.uniform1f(u.grey, host.isGrey(s) ? 1 : 0);
        draw(s);
        drawn += s.points;
      }
      const sel = host.selected(),
        sa = sel?.suburb.gpu ? host.alphaOf(sel.suburb, z) : 0;
      if (sa > 0) {
        gl.uniformMatrix4fv(u.M, false, shifted(M, sel.suburb.mx, sel.suburb.my));
        gl.uniform1f(u.alpha, sa);
        gl.uniform1f(u.grey, host.isGrey(sel.suburb) ? 1 : 0);
        draw(sel.suburb, sel.point);
        gl.uniform1f(u.halo, 4);
        draw(sel.suburb, sel.point);
      }
      for (const n of names) gl.disableVertexAttribArray(a[n]);
      host.onDraw(drawn);
      if (fade < 1) map.triggerRepaint();
    },
  };
}
// Every suburb as one small circle, for the zoomed out map. host: {map, ramp, bubbles(): {xy, look, count, dirty} | null, bubbleAlpha(zoom)}
export function bubblesLayer(host) {
  let gl, P, xy, look, had;
  return {
    id: "bubbles",
    type: "custom",
    renderingMode: "2d",
    onAdd(_, g) {
      gl = g;
      P = program(gl, BUBBLE_V, BUBBLE_F);
      xy = gl.createBuffer();
      look = gl.createBuffer();
      had = null;
    },
    render(_, m) {
      const b = host.bubbles(),
        z = host.map.getZoom(),
        al = host.bubbleAlpha(z);
      if (!b || al <= 0 || host.veiled()) return;
      const { u, a } = P,
        cv = host.map.getCanvas();
      gl.useProgram(P.p);
      gl.bindVertexArray?.(null);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindBuffer(gl.ARRAY_BUFFER, xy);
      if (had !== b) gl.bufferData(gl.ARRAY_BUFFER, b.xy, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(a.p);
      gl.vertexAttribPointer(a.p, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, look);
      if (had !== b || b.dirty) gl.bufferData(gl.ARRAY_BUFFER, b.look, gl.DYNAMIC_DRAW);
      b.dirty = false;
      had = b;
      gl.enableVertexAttribArray(a.a);
      gl.vertexAttribPointer(a.a, 2, gl.FLOAT, false, 0, 0);
      gl.uniformMatrix4fv(u.M, false, Float32Array.from(matrixOf(m)));
      gl.uniform1f(u.z, 2 ** ((z - 4) * 0.5));
      gl.uniform1f(u.dpr, cv.width / cv.clientWidth);
      gl.uniform1f(u.alpha, al);
      gl.uniform3fv(u.ramp, host.ramp);
      gl.drawArrays(gl.POINTS, 0, b.count);
      gl.disableVertexAttribArray(a.p);
      gl.disableVertexAttribArray(a.a);
    },
  };
}
