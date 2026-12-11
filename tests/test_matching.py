"""Tests for choosing NBN autocomplete suggestions (Dec 2026: lots were matched to other lots, even other suburbs)."""

import pytest
from nbn import numbers_match, suggestion_rank


@pytest.mark.parametrize(
    "address,suggestion",
    [
        ("12 BONDI WALK BERWICK 3806", "12 Bondi Walk, Berwick VIC 3806, Australia"),
        ("UNIT 10, 483 DORSET ROAD BAYSWATER 3153", "unit 10/483 Dorset Road, Bayswater VIC 3153, Australia"),
        ("24 DRUMMOND DRIVE GLANMIRE 4570", "Lot 394 24 Drummond Dr, Glanmire, QLD"),
        ("LOT 22 LEYBURN - CUNNINGHAM ROAD PRATTEN 4370", "Lot 22 2759 Leyburn Cunningham Rd, Pratten, QLD"),
        ("22 MUDDY LANE NORTH MOONTA 5558", "22-24 Muddy Lane, North Moonta, SA"),
        ("463 CANOBOLAS ROAD CANOBOLAS 2800", "Canobolas Cottage, 463 Canobolas Rd, Canobolas, NSW"),
        ("UNIT 9, 36 DURINGAN STREET CURRUMBIN 4223", "Little Cove, Unit 9 L 2 36 Duringan St, Currumbin, QLD"),
        ("59 JENSENS ROAD SLADEVALE 4370", "59 Jensen Rd, Sladevale, QLD"),
    ],
)
def test_matching_suggestions_accepted(address, suggestion):
    assert numbers_match(address, suggestion)


@pytest.mark.parametrize(
    "address,suggestion",
    [
        ("LOT 41 WIDE BAY HIGHWAY KINBOMBI 4601", "Lot 893 4150 Wide Bay Hwy, Cinnabar, QLD"),
        ("8 BARRACK ROAD TAMMIN 6409", "81 Barrack Rd, South Tammin, WA"),
        ("6 COUNCEL CLOSE HERRON 6211", "3 Councel Cl, Herron, WA"),
        ("UNIT 6, 13 KENDAL BEND BERTRAM 6167", "Unit 1 13 Kendal Bend, Bertram, WA"),
        ("23 LEAWARRA AVENUE BARRACK HEIGHTS 2528", "Lot 23 85 Leawarra Av, Barrack Heights, NSW"),
        ("160 COMMISSIONERS FLAT ROAD COMMISSIONERS FLAT 4514", "Hse 1 160 Storrs Rd, Peachester, QLD"),
        ("49 RED ROAD GEMBROOK 3783", "49a Red Rd, Gembrook, VIC"),
    ],
)
def test_other_properties_rejected(address, suggestion):
    assert not numbers_match(address, suggestion)


def test_exact_unit_ranked_first():
    address = "UNIT 6, 13 KENDAL BEND BERTRAM 6167"
    suggestions = ["Unit 6 13 Kendal Bend, Bertram, WA", "Unit 6 13-15 Kendal Bend, Bertram, WA"]
    assert max(suggestions, key=lambda s: suggestion_rank(address, s)) == suggestions[0]


def test_same_locality_ranked_first():
    address = "69450 WARREGO HIGHWAY SOMMARIVA 4470"
    suggestions = ["69450 Warrego Hwy, Charleville, QLD", "Lesdale, 69450 Warrego Hwy, Sommariva, QLD"]
    assert max(suggestions, key=lambda s: suggestion_rank(address, s)) == suggestions[1]
