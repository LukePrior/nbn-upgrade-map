"""Step 4. Turns the saved checks into the map's history files, <data>/v3/past/<pack>.bin:  python3 past.py <state
folder> <data folder> [workers]
Layout (see readPast in src/engine/format.js): numbers are varints, "z" signed.
  "N", 5, suburbs; then per suburb: key (length, UTF-8), map date (days since 2020), addresses, dates (count, first,
  steps), rows (count, 3 bytes each: status, technology, Classic colour),
  quarters ("\\n" joined, first one empty), stories, runs.   A story = every change one address went through: count,
  then (dates since the last change, value) with value = row * 2, or quarter * 2 + 1.
  The first entry is the oldest record. Most addresses share a few stories, so the addresses themselves are just runs
  of the same story, in the map file's order: story * 2, or story * 2 + 1 and (length - 2).
"""

import collections
import json
import os
import sys
import time
from multiprocessing import Pool

import numpy as np
import orjson
from colours import KINDS, TECHS, classic, kind

USES = [0, 5, 6, 7, 10, 8, 11, 9]
DAY0 = np.datetime64("2020-01-01")


def row(r, generated):
    """Status, technology, and the old map's colour as the engine draws it (`combine` in modes.js), so that it doesn't
    "change" when only the calendar did."""
    tech, up, st, q, had = r
    # Until 20 May 2024 a home that had ordered fibre was filed the wrong way round: tech FTTP, upgrade "FTTN_CT"
    # (code/adhoc_tools.py, fix_ct_upgrades)
    swapped = up in CT
    if swapped:
        tech, up = CT[up], tech
    p = dict(tech=tech, upgrade=up, tech_change_status=st)
    if had:
        p["target_eligibility_quarter"] = q
    k = 1 if swapped and up == "FTTP" and st is None else kind(p)
    t = TECHS.index(tech) if tech in TECHS else 7
    c = 1 if swapped and k == 1 else classic(tech, up, st, q, generated)
    c = (
        (4 if c == 4 else 2)
        if k in (2, 3)
        else USES[t] if k == 4 and c == 2 else 10 if c == 7 and t == 4 else 11 if c == 8 and t == 6 else c
    )
    return k << 16 | t << 8 | c


CT = dict(FTTN_CT="FTTN", SAT_CT="SATELLITE", FTTC_CT="FTTC", FW_CT="WIRELESS", FTTB_CT="FTTB", HFC_CT="HFC")
FIELD_CHANGE = ("2023-10-22", "2023-11-05")  # NBN's field names were changing: the files of these days mix old and new


def choose(days, have):
    """Which versions to use. Leaves out the field change, and versions that miss over half of the addresses that both
    an
    earlier and a later one had. A smaller hole is harmless: what is there is as reliable as in full versions, and the
    rest is carried."""
    ok = np.array([not FIELD_CHANGE[0] <= d <= FIELD_CHANGE[1] for d in days])
    ok[-1] = True
    h = np.where(ok, have, 0)
    before = np.maximum.accumulate(h)
    after = np.maximum.accumulate(h[::-1])[::-1]
    dip = h < 0.5 * np.minimum(before, after)
    dip[-1] = False
    return ok & ~dip, ok & dip


def hide_blips(said, rows, use):
    """Leaves out (as 0) what NBN said about a home in a check without a fibre upgrade, if the check before and the
    next one both had it. NBN's records do this to whole suburbs at a time, as "Not Planned" or blank: Avalon Beach went
    from 4,128 upgrades to 0 and back to 4,128 in March 2024. An upgrade still gone at the next check stays gone."""
    kinds = np.array([-1] + [row(r, "2020-01-01") >> 16 for r in rows])
    none = kinds >= KINDS.index("hfc")  # this and those after it: no upgrade listed
    fibre = (kinds >= 0) & (kinds <= KINDS.index("planned"))
    at = np.flatnonzero(use)
    s = said[:, at]
    gone, has, seen = none[s], fibre[s], s > 0
    before = np.zeros_like(seen)  # did the last check that had this home say fibre?
    after = np.zeros_like(seen)
    for a, b, order in ((before, -1, range(1, len(at))), (after, 1, range(len(at) - 2, -1, -1))):
        for j in order:
            a[:, j] = np.where(seen[:, j + b], has[:, j + b], a[:, j + b])
    out = said.copy()
    out[:, at] = np.where(gone & before & after, 0, s)
    return out


def u(o, v):
    while v > 127:
        o.append(v & 127 | 128)
        v >>= 7
    o.append(v)


def work(key):
    with open(f"{DATA}/s/{key}.json", "rb") as f:
        d = orjson.loads(f.read())
    file, part = d.get("from") or (key, None)
    z = np.load(f"{STATE}/raw/{file}.npz")
    days = [str(x) for x in z["days"]]
    said = z["said"]
    rows = json.loads(str(z["rows"]))
    gen = [str(x) for x in z["generated"]]
    if part:
        said = said[part]
    if days[-1] != d["date"] or len(said) != d["n"]:
        raise RuntimeError(f"{key}: the saved history and the map are from different checks")
    said = said[np.fromfile(f"{DATA}/order/{key}.bin", np.uint32)]
    have = (said > 0).sum(0)
    use, partial = choose(days, have)
    said = hide_blips(said, rows, use)
    at = np.flatnonzero(use)
    n = len(said)
    table, quarters = {}, {"": 0}
    now = np.full(n, -1, np.int32)
    q = np.zeros(n, np.int32)
    U, A, V = [], [], []
    for j, d in enumerate(at):
        v = said[:, d]
        seen = v > 0
        codes = np.unique(v[seen])
        m = np.full(len(rows) + 1, -1, np.int32)
        mq = np.zeros(len(rows) + 1, np.int32)
        for c in codes:
            r = rows[c - 1]
            m[c] = table.setdefault(row(r, gen[d]), len(table))
            t = r[3]
            if t and t != "NA":
                mq[c] = quarters.setdefault(t, len(quarters))
        new = m[v]
        ch = np.flatnonzero(seen & (new != now))
        now[ch] = new[ch]
        U.append(ch)
        A.append(np.full(len(ch), j))
        V.append(new[ch] * 2)
        nq = mq[v]
        ch = np.flatnonzero(seen & (nq > 0) & (nq != q))
        q[ch] = nq[ch]
        U.append(ch)
        A.append(np.full(len(ch), j))
        V.append(nq[ch] * 2 + 1)
    return key, days, at, partial, have, n, table, quarters, np.concatenate(U), np.concatenate(A), np.concatenate(V)


def write(o, key, days, at, n, table, quarters, U, A, V):
    k = key.encode()
    u(o, len(k))
    o += k
    D = [int((np.datetime64(days[i]) - DAY0).astype(int)) for i in at]
    u(o, D[-1])
    u(o, n)
    u(o, len(D))
    p = 0
    for d in D:
        u(o, d - p)
        p = d
    u(o, len(table))
    assert len(table) < 255, key
    for v in table:
        o += bytes((v >> 16, v >> 8 & 255, v & 255))
    t = "\n".join(quarters).encode()
    u(o, len(t))
    o += t
    by = np.lexsort((A, U))
    U, pair = U[by], (A[by] * 65536 + V[by]).astype(np.uint32)
    start = np.searchsorted(U, np.arange(n + 1))
    B = pair.tobytes()
    L = [B[a * 4 : b * 4] for a, b in zip(start.tolist(), start[1:].tolist())]
    c = collections.Counter(L)
    order = sorted(c, key=lambda s: (-c[s], s))
    u(o, len(order))
    for s in order:
        s = np.frombuffer(s, np.uint32)
        u(o, len(s))
        p = 0
        for x in s.tolist():
            a, v = x >> 16, x & 65535
            u(o, a - p)
            u(o, v)
            p = a
    ids = {s: i for i, s in enumerate(order)}
    S = np.array([ids[s] for s in L])
    a = np.r_[0, np.flatnonzero(np.diff(S)) + 1, n].tolist()
    S = S.tolist()
    for s, e in zip(a, a[1:]):
        if e - s == 1:
            u(o, S[s] * 2)
        else:
            u(o, S[s] * 2 + 1)
            u(o, e - s - 2)
    return len(order)


def pack(job):
    name, keys = job
    o = bytearray((78, 5))
    u(o, len(keys))
    for key in keys:
        key, days, at, _, _, n, table, quarters, U, A, V = work(key)
        write(o, key, days, at, n, table, quarters, U, A, V)
    f = f"{DATA}/v3/past/{name}.bin"
    os.makedirs(os.path.dirname(f), exist_ok=True)
    open(f, "wb").write(o)
    return len(o)


def start(state, data):
    global STATE, DATA
    STATE, DATA = state, data


if __name__ == "__main__":
    state, data = sys.argv[1:3]
    t = time.time()
    packs = json.load(open(f"{data}/packs.json"))
    with Pool(int(sys.argv[3]) if len(sys.argv) > 3 else 4, start, (state, data)) as p:
        sizes = list(p.imap_unordered(pack, packs.items(), 8))
    print(
        f"history of {sum(map(len, packs.values()))} suburbs in {len(sizes)} files, {sum(sizes) / 1e6:.1f} MB,",
        f"{time.time() - t:.0f} s",
    )
