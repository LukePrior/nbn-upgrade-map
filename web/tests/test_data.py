"""The data builder's trickier parts:  python -m pytest web/tests/test_data.py"""

import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../data"))
import checks  # noqa: E402
import colours  # noqa: E402
import past  # noqa: E402
import suburbs  # noqa: E402


def home(pid, name="1 A ST X 2000", tech="FTTN", upgrade="NULL_NA", at=(151.0, -33.0), **more):
    p = dict(name=name, locID="LOC000000000001", tech=tech, upgrade=upgrade, gnaf_pid=pid, **more)
    return dict(type="Feature", geometry=dict(coordinates=list(at)), properties=p)


def file(day, *homes):
    return dict(generated=f"{day}T10:00:00", features=list(homes))


def said(path):
    z = np.load(path)
    rows = json.loads(str(z["rows"]))
    return [str(d) for d in z["days"]], [[rows[v - 1][0] if v else None for v in line] for line in z["said"].tolist()]


def test_a_check_is_added(tmp_path):
    path = str(tmp_path / "NSW" / "x.npz")
    one = file("2026-01-01", home("A", "1 A ST X 2000"), home("B", "2 A ST X 2000"), home("C", "3 A ST X 2000"))
    # B has a new ID but the same address, C has gone, D is new
    two = file(
        "2026-02-01",
        home("A", "1 A ST X 2000", "FTTP"),
        home("B2", "2 A ST X 2000", "HFC"),
        home("D", "4 A ST X 2000"),
    )
    assert checks.add(path, None, one) == 3
    assert checks.add(path, one, two) == 1
    assert said(path) == (["2026-01-01", "2026-02-01"], [["FTTN", "FTTP"], ["FTTN", "HFC"], [None, "FTTN"]])
    # another check the same day replaces it
    three = file("2026-02-01", home("A", "1 A ST X 2000", "HFC"))
    checks.add(path, two, three)
    assert said(path) == (["2026-01-01", "2026-02-01"], [["FTTN", "HFC"]])
    # an older version put back takes the later checks away
    checks.add(path, three, file("2026-01-01", home("A", "1 A ST X 2000")))
    assert said(path) == (["2026-01-01"], [["FTTN"]])


def test_a_repaired_file_replaces_its_check(tmp_path):
    path = str(tmp_path / "x.npz")
    first, wrong = file("2026-01-01", home("A")), file("2026-02-01", home("A", tech="HFC"))
    checks.add(path, None, first)
    checks.add(path, first, wrong)
    repaired = file("2026-02-01", home("A", tech="FTTP"))  # same date, other values
    checks.add(path, wrong, repaired)
    checks.add(path, repaired, repaired)  # the last run stopped after this one
    assert said(path) == (["2026-01-01", "2026-02-01"], [["FTTN", "FTTP"]])


def test_the_wrong_state_is_refused(tmp_path):
    path = str(tmp_path / "x.npz")
    checks.add(path, None, file("2026-01-01", home("A")))
    try:
        checks.add(path, file("2026-01-01", home("Z")), file("2026-01-02", home("A")))
    except SystemExit:
        return
    raise AssertionError("it was accepted")


def test_two_places_with_one_name():
    far = [home("A", "1 A ST X 2130", at=(151.1, -33.9)), home("B", "2 A ST X 2130", at=(151.1, -33.9))]
    far.append(home("C", "1 B ST X 2421", at=(151.5, -32.4)))
    assert suburbs.places(far, [0, 1, 2]) == [("2130", [0, 1]), ("2421", [2])]
    far[2]["properties"]["name"] = "1 B ST X 2130"  # the same postcode: one place with a stray address
    assert suburbs.places(far, [0, 1, 2]) == [("2130", [0, 1, 2])]


def test_spelling_only_changes_capitals():
    for name in (
        "McLaren Vale",
        "Mount McEuen",
        "Port of Brisbane",
        "Eggs and Bacon Bay",
        "Kingston on Murray",
        "Ku-ring-gai Chase",
        "K'gari",
        "MacMasters Beach",
        "Mackay",
        "Macquarie Park",
        "Come By Chance",
        "Brighton-Le-Sands",
        "O'Connor",
    ):
        assert suburbs.spelling(name.title()) == name


def test_buildings_are_not_homes(tmp_path):
    (tmp_path / "NSW").mkdir()
    d = file(
        "2026-01-01",
        home("A", "5 A ST X 2000", match="building-entry"),
        home("B", "UNIT 1, 5 A ST X 2000", match="nearby"),
    )
    (tmp_path / "NSW" / "x.geojson").write_text(json.dumps(d))
    suburbs.start(str(tmp_path), str(tmp_path))
    [(row, _)] = suburbs.one(("NSW", "X", "x"))
    s = json.loads((tmp_path / "s" / "NSW" / "x.json").read_text())
    assert sum(row[7]) == s["n"] == 1
    assert s["from"] == ["NSW/x", [1]]
    assert s["h"] == ["UNIT 1, 5"] and s["r"][0].endswith("\tnearby")


def test_statuses():
    assert colours.kind(dict(tech="FTTN", upgrade="FTTP_SA", tech_change_status="Eligible To Order")) == 1
    assert colours.kind(dict(tech="FTTN", upgrade="FTTP_NA", tech_change_status="In Design")) == 3
    assert colours.kind(dict(tech="SATELLITE", upgrade="WIRELESS_SA", tech_change_status="Eligible to Order")) == 9
    assert colours.kind(dict(tech="NULL", upgrade="NULL_NA")) == 10


def test_a_false_cancellation_is_left_out():
    rows = [
        ["FTTN", "FTTP_NA", "Committed", "Dec 2026", True],
        ["FTTN", "NULL_NA", "Not Planned", None, True],
        ["FTTP", "NULL_NA", "New Tech Connected", None, True],
        ["NULL", "NULL_NA", None, None, True],
    ]
    said = np.array(
        [
            [1, 2, 1, 1],  # gone for one check: a blip
            [1, 2, 0, 3],  # the next check that has this home says fibre
            [1, 2, 2, 1],  # still gone at the next check: a real change
            [1, 1, 1, 2],  # nothing later to tell by
            [2, 2, 1, 1],  # never had one before
            [1, 0, 2, 1],
            [1, 4, 1, 1],  # a blank record
        ]
    )
    use = np.ones(4, bool)
    assert past.hide_blips(said, rows, use).tolist() == [
        [1, 0, 1, 1],
        [1, 0, 0, 3],
        [1, 2, 2, 1],
        [1, 1, 1, 2],
        [2, 2, 1, 1],
        [1, 0, 0, 1],
        [1, 0, 1, 1],
    ]
    # a check that isn't used doesn't count as the next one
    assert past.hide_blips(said, rows, np.array([True, True, False, True]))[2].tolist() == [1, 0, 2, 1]
