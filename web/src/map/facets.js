// Filters that stack in any order. Knows nothing about the page or the map: give it addresses, ask it what's left.
// Choices of the same kind add up (HFC or FTTN); different kinds narrow (FTTN and April to June 2029).
// Each kind's counts obey every OTHER kind's choices, so a list always shows what choosing another row would give, and never leads to nothing without saying so.
export function createFacets(addresses, kinds) {
  // kinds: {name: (address) => value or null}
  const names = Object.keys(kinds),
    size = addresses.length,
    tables = {},
    codes = {},
    on = Object.fromEntries(names.map((k) => [k, new Set()]));
  for (const k of names) {
    const at = new Map(),
      code = (codes[k] = new Int32Array(size));
    addresses.forEach((a, i) => {
      const v = kinds[k](a);
      if (v === null || v === undefined) return void (code[i] = -1);
      if (!at.has(v)) at.set(v, at.size);
      code[i] = at.get(v);
    });
    tables[k] = [...at.keys()];
  }
  let memo = null;
  function run() {
    // one pass: a home that fails no kind counts everywhere; one that fails a single kind still counts in that kind's own list
    if (memo) return memo;
    const pass = names.map((k) => (on[k].size ? tables[k].map((v) => on[k].has(v)) : null)),
      counts = names.map((k) => new Array(tables[k].length).fill(0)),
      list = [];
    for (let i = 0; i < size; i++) {
      let miss = -1,
        misses = 0;
      for (let f = 0; f < names.length && misses < 2; f++)
        if (pass[f] && !pass[f][codes[names[f]][i]]) {
          misses++;
          miss = f;
        }
      if (misses > 1) continue;
      if (!misses) list.push(addresses[i]);
      for (let f = 0; f < names.length; f++)
        if ((!misses || f === miss) && codes[names[f]][i] >= 0) counts[f][codes[names[f]][i]]++;
    }
    return (memo = {
      list,
      counts: Object.fromEntries(
        names.map((k, f) => [k, new Map(tables[k].map((v, i) => [v, counts[f][i]]))]),
      ),
    });
  }
  const need = (k) => {
    if (!on[k]) throw new Error("No such filter: " + k);
    return on[k];
  };
  return {
    toggle(k, v) {
      const s = need(k);
      s.has(v) ? s.delete(v) : s.add(v);
      memo = null;
    },
    only(k, v) {
      const s = need(k),
        same = s.size === 1 && s.has(v);
      s.clear();
      if (!same) s.add(v);
      memo = null;
    }, // choose one, or let go of it
    clear(k) {
      for (const n of k ? [k] : names) need(n).clear();
      memo = null;
    },
    has: (k, v) => need(k).has(v),
    get any() {
      return names.some((k) => on[k].size);
    },
    get chosen() {
      return names.flatMap((k) => [...on[k]].map((value) => ({ kind: k, value })));
    },
    get list() {
      return run().list;
    },
    total: size,
    counts(k, ...also) {
      const skip = also.filter((n) => need(n).size);
      if (!skip.length) return run().counts[k];
      const kept = skip.map((n) => [n, [...on[n]]]);
      for (const n of skip) on[n].clear();
      const was = memo;
      memo = null;
      const c = run().counts[k];
      for (const [n, v] of kept) for (const x of v) on[n].add(x);
      memo = was;
      return c;
    }, // `also`: other kinds to leave out of the count, such as dates when counting statuses
    set(values) {
      for (const k of names) {
        on[k].clear();
        for (const v of values[k] || []) if (tables[k].includes(v)) on[k].add(v);
      }
      memo = null;
    }, // from a link: values this suburb doesn't have are left out
  };
}
