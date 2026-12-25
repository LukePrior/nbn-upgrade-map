"""Step 2. Reads every suburb's results and writes what the next steps need: <data>/s/<STATE>/<suburb>.json,
suburbs.json and plans.json.
    python3 suburbs.py <results folder> <data folder> [workers]

One results file can hold two real places: NSW has two Summer Hills, 160 km apart. They get a file each: the biggest
keeps the name's key
("NSW/summer-hill"), the others have their postcode added ("NSW/summer-hill-2421"). Parts of a name are one place
unless they are 30 km or
more apart AND have different postcodes."""

import collections
import json
import math
import os
import re
import shutil
import sys
from multiprocessing import Pool

import orjson
from colours import KINDS, TECHS, classic, kind

APART, CELL = 30, 4  # km
NOT_A_HOME = "building-entry"  # code/nbn.py: a building whose units are listed separately
# The updater writes names as Mclaren Vale and Port Of Brisbane. Rules cover those; these don't follow one (Mackay is right).
ODD_NAMES = [
    "K'gari",
    "Kingston on Murray",
    "Ku-ring-gai Chase",
    "MacDonald Park",
    "MacMasters Beach",
    "Mount Coot-tha",
    "Mount Kuring-gai",
    "Port MacDonnell",
]
ODD_NAMES = {n.lower(): n for n in ODD_NAMES}


def spelling(name):
    """Only ever changes capitals: files, keys and links use the name in lower case"""
    name = re.sub(r"\bMc([a-z])", lambda m: "Mc" + m[1].upper(), name)
    name = re.sub(r" (Of|And) ", lambda m: m[0].lower(), name)
    return ODD_NAMES.get(name.lower(), name)


def postcode(features, rows):
    codes = collections.Counter(features[i]["properties"]["name"].split()[-1] for i in rows)
    return codes.most_common(1)[0][0].zfill(4)


def places(features, rows):
    """[(postcode, rows)] for each real place, biggest first."""
    at = {}
    cells = collections.defaultdict(list)
    for i in rows:
        x, y = features[i]["geometry"]["coordinates"]
        at[i] = (x * math.cos(math.radians(y)) * 111.2, y * 111.2)
        cells[int(at[i][0] // CELL), int(at[i][1] // CELL)].append(i)
    seen, clumps = set(), []
    for start in cells:
        if start in seen:
            continue
        seen.add(start)
        todo, mine = [start], []
        while todo:
            a = todo.pop()
            mine += cells[a]
            for i in range(-3, 4):
                for j in range(-3, 4):
                    b = (a[0] + i, a[1] + j)
                    if b in cells and b not in seen:
                        seen.add(b)
                        todo.append(b)
        clumps.append(mine)
    found = []
    for mine in sorted(clumps, key=lambda m: (-len(m), m[0])):
        x, y = (sum(at[i][k] for i in mine) / len(mine) for k in (0, 1))
        code = postcode(features, mine)
        near = next((o for o in found if o["code"] == code or math.hypot(o["x"] - x, o["y"] - y) < APART), None)
        if near:
            near["rows"] += mine
        else:
            found.append(dict(code=code, x=x, y=y, rows=mine))
    return [(postcode(features, r), r) for r in sorted((sorted(o["rows"]) for o in found), key=lambda r: -len(r))]


def split_name(name, suburb):
    """'12/5 SMITH STREET NEWTOWN 2042' -> ('12/5', 'SMITH STREET', '2042')"""
    m = re.match(r"(.*?)\s+(\d{3,4})$", name)
    body, code = (m[1], m[2].zfill(4)) if m else (name, "")
    if body.endswith(" " + suburb.upper()):
        body = body[: -len(suburb) - 1]
    m = re.match(r"^((?:.*,\s*)?(?:LOT\s+)?[\dA-Z]*\d[\dA-Z]*(?:-\d+[A-Z]?)?)\s+(.*)$", body)
    return (m[1], m[2], code) if m else ("", body, code)


def write(key, name, date, features, rows, whole):
    F = [features[i] for i in rows]
    generated, streets, codes, quarters = date, {}, {}, {}
    out = {k: [] for k in "xyhskptqlrc"}
    counts, planned = [0] * len(KINDS), collections.Counter()
    X = [round(f["geometry"]["coordinates"][0] * 1e5) for f in F]
    Y = [round(f["geometry"]["coordinates"][1] * 1e5) for f in F]
    x0, y0 = min(X), min(Y)
    for i, f in enumerate(F):
        p = f["properties"]
        house, street, code = split_name(p["name"], name)
        k = kind(p)
        counts[k] += 1
        quarter = p.get("target_eligibility_quarter")
        q = "" if quarter in (None, "NA") else quarter
        if k == 3 and q:
            planned[q] += 1
        colour = classic(p.get("tech"), p.get("upgrade"), p.get("tech_change_status"), quarter, generated)
        raw = [p.get("tech_change_status") or "", p.get("program_type") or "", p.get("upgrade") or "", str(colour)]
        if p.get("match") not in (None, "exact"):
            raw.append(p["match"])
        for column, value in (
            ("x", X[i] - x0),
            ("y", Y[i] - y0),
            ("h", house),
            ("k", k),
            ("s", streets.setdefault(street, len(streets))),
            ("p", codes.setdefault(code, len(codes))),
            ("q", quarters.setdefault(q, len(quarters))),
            ("t", TECHS.index(p["tech"]) if p["tech"] in TECHS else 7),
            ("l", p.get("locID") or ""),
            ("r", "\t".join(raw)),
            ("c", colour),
        ):
            out[column].append(value)
    st, slug = key.split("/")
    record = dict(name=name, state=st, slug=slug, date=date[:10], n=len(F), o=[x0, y0])
    record |= dict(streets=list(streets), postcodes=list(codes), quarters=list(quarters), **out)
    if whole:  # which file its history is in, and which of its rows
        record["from"] = [whole, rows]
    os.makedirs(f"{DATA}/s/{st}", exist_ok=True)
    with open(f"{DATA}/s/{key}.json", "wb") as f:
        f.write(orjson.dumps(record))
    X.sort()
    Y.sort()
    middle, main = len(X) // 2, collections.Counter(out["p"]).most_common(1)[0][0]
    box = [X[0] / 1e5, Y[0] / 1e5, X[-1] / 1e5, Y[-1] / 1e5]
    row = [name, st, slug, list(codes)[main], X[middle] / 1e5, Y[middle] / 1e5, box, counts, date[:10], len(codes)]
    return row, planned.most_common(1)[0] if planned else None


def one(job):
    st, name, slug = job
    file = f"{RESULTS}/{st}/{slug}.geojson"
    if not os.path.exists(file):
        return []
    with open(file, "rb") as f:
        d = orjson.loads(f.read())
    F = d["features"]
    rows = [i for i, f in enumerate(F) if f["properties"].get("match") != NOT_A_HOME]
    if not rows:
        return []
    parts, done = places(F, rows), []
    for n, (code, mine) in enumerate(parts):
        key = f"{st}/{slug}-{code}" if n else f"{st}/{slug}"
        done.append(write(key, name, d["generated"], F, mine, f"{st}/{slug}" if len(mine) < len(F) else None))
    return done


def start(results, data):
    global RESULTS, DATA
    RESULTS, DATA = results, data


if __name__ == "__main__":
    results, data = sys.argv[1:3]
    shutil.rmtree(f"{data}/s", ignore_errors=True)
    with open(f"{results}/combined-suburbs.json", encoding="utf-8") as f:
        named = json.load(f)
    jobs = [(st, spelling(s["name"]), s["name"].lower().replace(" ", "-")) for st, l in named.items() for s in l]
    with Pool(int(sys.argv[3]) if len(sys.argv) > 3 else 4, start, (results, data)) as pool:
        found = [x for some in pool.imap(one, jobs, 20) for x in some]
    keys = [f"{r[1]}/{r[2]}" for r, _ in found]
    twice = [k for k, n in collections.Counter(keys).items() if n > 1]
    if twice:
        raise SystemExit(f"Two places would share a file: {twice[:5]}")
    with open(f"{data}/suburbs.json", "w", encoding="utf-8") as f:
        json.dump([r for r, _ in found], f, separators=(",", ":"))
    with open(
        f"{data}/plans.json", "w", encoding="utf-8"
    ) as f:  # the commonest target date of the homes with fibre coming
        json.dump({k: p for k, (_, p) in zip(keys, found) if p}, f, separators=(",", ":"))
    print(len(keys), "suburbs,", sum(sum(r[7]) for r, _ in found), "addresses")
