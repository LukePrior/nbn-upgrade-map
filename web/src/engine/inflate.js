// Unpacks raw deflate data. Only downloaded by browsers without DecompressionStream (Safari before 16.4).
const LEN = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195,
    227, 258,
  ],
  LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073,
    4097, 6145, 8193, 12289, 16385, 24577,
  ],
  ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
function tree(lengths) {
  const count = new Uint16Array(16),
    at = new Uint16Array(16),
    symbols = new Uint16Array(lengths.length);
  for (const l of lengths) count[l]++;
  count[0] = 0;
  for (let i = 1; i < 16; i++) at[i] = at[i - 1] + count[i - 1];
  lengths.forEach((l, s) => {
    if (l) symbols[at[l]++] = s;
  });
  return { count, symbols };
}
export function inflate(b) {
  let out = new Uint8Array(b.length * 4 + 1024),
    n = 0,
    i = 0,
    hold = 0,
    have = 0,
    last;
  const bits = (k) => {
    while (have < k) {
      if (i >= b.length) throw new Error("Data ends early");
      hold |= b[i++] << have;
      have += 8;
    }
    const v = hold & ((1 << k) - 1);
    hold >>>= k;
    have -= k;
    return v;
  };
  const symbol = ({ count, symbols }) => {
    let code = 0,
      first = 0,
      index = 0;
    for (let l = 1; l < 16; l++) {
      code |= bits(1);
      const c = count[l];
      if (code - c < first) return symbols[index + code - first];
      index += c;
      first = (first + c) << 1;
      code <<= 1;
    }
    throw new Error("Bad data");
  };
  const put = (v) => {
    if (n === out.length) {
      const o = new Uint8Array(n * 2);
      o.set(out);
      out = o;
    }
    out[n++] = v;
  };
  do {
    last = bits(1);
    const type = bits(2);
    let lit, dist;
    if (type === 3) throw new Error("Bad data");
    if (!type) {
      hold = have = 0;
      const l = b[i] | (b[i + 1] << 8);
      i += 4;
      for (let j = 0; j < l; j++) put(b[i++]);
      continue;
    }
    if (type === 1) {
      lit = tree(Array.from({ length: 288 }, (_, s) => (s < 144 ? 8 : s < 256 ? 9 : s < 280 ? 7 : 8)));
      dist = tree(new Array(30).fill(5));
    } else {
      const nl = bits(5) + 257,
        nd = bits(5) + 1,
        nc = bits(4) + 4,
        c = new Array(19).fill(0);
      for (let j = 0; j < nc; j++) c[ORDER[j]] = bits(3);
      const t = tree(c),
        l = [];
      while (l.length < nl + nd) {
        const s = symbol(t);
        if (s < 16) l.push(s);
        else {
          const v = s === 16 ? l.at(-1) : 0;
          for (let r = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); r--;) l.push(v);
        }
      }
      lit = tree(l.slice(0, nl));
      dist = tree(l.slice(nl));
    }
    for (;;) {
      const s = symbol(lit);
      if (s < 256) put(s);
      else if (s === 256) break;
      else {
        const l = LEN[s - 257] + bits(LX[s - 257]),
          d = symbol(dist),
          back = DIST[d] + bits(d < 2 ? 0 : (d >> 1) - 1);
        for (let j = 0; j < l; j++) put(out[n - back]);
      }
    }
  } while (!last);
  return out.slice(0, n).buffer;
}
