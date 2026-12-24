"""Step 1. Adds the latest check of each suburb that changed to the saved history:  python3 checks.py <repo> <state
folder>

<state>/raw/<STATE>/<suburb>.npz holds everything each of today's addresses has said:
    ids        hash of the file's address IDs, in its order
    days       the date of every check
    generated  the same, with the time
    sizes      how many addresses were in it
    said       addresses x checks: 0 = not in that check, otherwise 1 + a row of `rows`
    rows       [technology, upgrade, status, target quarter, whether it had a target quarter field]
<state>/commit is the commit all of this is up to date with. What a changed file looked like then comes from git, so
its addresses can be
matched with the new ones; a shallow clone fetches just those files. If several checks of a suburb were missed, only
the newest is added.
"""

import collections
import hashlib
import json
import os
import re
import subprocess
import sys
import time

import numpy as np
import orjson

FILE = re.compile(r"results/([A-Z]+/[^/]+)\.geojson")


def git(repo, *args, **options):
    return subprocess.run(["git", "-C", repo, *args], capture_output=True, check=True, **options).stdout


def fingerprint(ids):
    return hashlib.sha1("\n".join(map(str, ids)).encode()).hexdigest()


def says(p):
    fields = ("tech", "upgrade", "tech_change_status", "target_eligibility_quarter")
    return (*(p.get(f) for f in fields), "target_eligibility_quarter" in p)


def add(path, old, new):
    """old and new are the parsed files (old may be None); path is the suburb's .npz. Returns how many addresses are
    new."""
    F = new["features"]
    if not F:
        if os.path.exists(path):
            os.unlink(path)
        return 0
    ids = [f["properties"].get("gnaf_pid") for f in F]
    past = dict(np.load(path)) if old and old["features"] and os.path.exists(path) else None
    if past:
        features = old["features"]
        before = [f["properties"].get("gnaf_pid") for f in features]
        if str(past["ids"]) != fingerprint(before):
            raise SystemExit(f"{path} doesn't belong to the commit in <state>/commit")
        by_id = {g: i for i, g in enumerate(before) if g}
        # today's address may have had another ID
        names = collections.Counter(f["properties"]["name"] for f in features)
        by_name = {f["properties"]["name"]: i for i, f in enumerate(features) if names[f["properties"]["name"]] == 1}
        now = set(ids)
        twice = {n for n, c in collections.Counter(f["properties"]["name"] for f in F).items() if c > 1}
        by_name = {n: i for n, i in by_name.items() if n not in twice}
        said = past["said"]
        rows = [tuple(r) for r in json.loads(str(past["rows"]))]
        days, generated, sizes = (
            [str(x) for x in past["days"]],
            [str(x) for x in past["generated"]],
            past["sizes"].tolist(),
        )
    else:
        by_id, by_name, now, before = {}, {}, set(), []
        said, rows, days, generated, sizes = np.zeros((0, 0), np.uint16), [], [], [], []
    number = {r: i + 1 for i, r in enumerate(rows)}
    out = np.zeros((len(F), said.shape[1] + 1), np.uint16)
    fresh = 0
    for i, f in enumerate(F):
        p = f["properties"]
        j = by_id.get(ids[i])
        if j is None:
            j = by_name.get(p["name"])
            if j is not None and before[j] in now:
                j = None  # that ID is still in use by another address
        if j is None:
            fresh += 1
        else:
            out[i, :-1] = said[j]
        r = says(p)
        if r not in number:
            rows.append(r)
            number[r] = len(rows)
        out[i, -1] = number[r]
    day = new["generated"][:10]
    while days and days[-1] > day:  # an older version was put back
        out = np.delete(out, -2, 1)
        days.pop(), generated.pop(), sizes.pop()
    if days and days[-1] == day:  # checked twice that day: this one counts
        out = np.delete(out, -2, 1)
        days.pop(), generated.pop(), sizes.pop()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    np.savez_compressed(
        path[:-4] + ".tmp.npz",
        ids=fingerprint(ids),
        days=np.array(days + [day]),
        generated=np.array(generated + [new["generated"]]),
        sizes=np.array(sizes + [len(F)]),
        said=out,
        rows=json.dumps(rows),
    )
    os.replace(path[:-4] + ".tmp.npz", path)
    return fresh


def main(repo, state):
    began = time.time()
    with open(f"{state}/commit", encoding="utf-8") as f:
        was = f.read().strip()
    now = git(repo, "rev-parse", "HEAD", text=True).strip()
    if was == now:
        return print("Nothing new since", was[:9])
    if subprocess.run(["git", "-C", repo, "cat-file", "-e", was], capture_output=True, check=False).returncode:
        git(repo, "fetch", "--quiet", "--no-tags", "--depth=1", "--filter=blob:none", "origin", was)
    changed = {}
    for line in git(
        repo, "diff-tree", "-r", "--raw", "--no-renames", "--no-abbrev", was, now, "--", "results", text=True
    ).splitlines():
        meta, path = line.split("\t")
        if m := FILE.fullmatch(path):
            blobs = meta.split()[2:4]
            changed[m[1]] = [None if set(b) == {"0"} else b for b in blobs]
    want = [old for old, _ in changed.values() if old]
    known = git(
        repo, "cat-file", "--batch-check", input="\n".join(want).encode(), env=os.environ | {"GIT_NO_LAZY_FETCH": "1"}
    ).decode()
    missing = [line.split()[0] for line in known.splitlines() if line.endswith("missing")]
    if missing:
        fetch = ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--filter=blob:none", "--stdin", "origin"]
        git(repo, "-c", "fetch.negotiationAlgorithm=noop", *fetch, input="\n".join(missing).encode())
    fresh = 0
    for key, (old, new) in sorted(changed.items()):
        path = f"{state}/raw/{key}.npz"
        if not new:
            if os.path.exists(path):
                os.unlink(path)
            continue
        with open(f"{repo}/results/{key}.geojson", "rb") as f:
            latest = orjson.loads(f.read())
        ids = fingerprint([f["properties"].get("gnaf_pid") for f in latest["features"]])
        if os.path.exists(path) and str(np.load(path)["ids"]) == ids:
            before = latest  # the same addresses, or the last run stopped after this one: nothing to look up
        else:
            before = old and orjson.loads(git(repo, "cat-file", "blob", old))
        fresh += add(path, before, latest)
    with open(f"{state}/commit", "w", encoding="utf-8") as f:
        f.write(now + "\n")
    print(f"{len(changed)} suburbs since {was[:9]}, {fresh} new addresses, {time.time() - began:.0f} s")


if __name__ == "__main__":
    main(*sys.argv[1:3])
