"""Tests for choosing NBN autocomplete suggestions (Dec 2026: lots were matched to other lots, even other suburbs)."""

import pytest
from nbn import (
    CACHE,
    Building,
    NBNApi,
    address_numbers,
    choose_suggestion,
    get_distance,
    lookup_queries,
    match_quality,
    split_unit,
    suggestion_rank,
)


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
        ("6 GARRKKAR STREET LYONS 810", "6 GARRKKAR ST LYONS NT 0810 Australia"),
        ("VILLA 14, 4 WEMBLEY ROAD COOLUM BEACH 4573", "Unit 14 4 Wembley Rd, Coolum Beach, QLD"),
        ("VILLA 15, 18 HEFRON STREET ROCKINGHAM 6168", "Vlla 15 18 Hefron St, Rockingham, WA"),
        ("UNIT 3, 40 HI-TECH DRIVE TOORMINA 2452", "SHOP 3 40 HI-TECH DR TOORMINA NSW 2452 Australia"),
        ("2-4 LOW STREET EUMUNDI 4562", "2 Low St, Eumundi, QLD"),
        ("33 MATTHEWS STREET PUNCHBOWL 2196", "25-33 Matthews St, Punchbowl, NSW"),
        ("UNIT 1308, LEVEL 13, 285 LA TROBE STREET MELBOURNE 3000", "Unit 1308 L 13 285 La Trobe St, Melbourne, VIC"),
        ("47 SAINT AUGUSTINES DRIVE AUGUSTINE HEIGHTS 4300", "47 St Augustines Dr, Augustine Heights, QLD"),
        ("12 THE ESPLANADE COTTESLOE 6011", "12 The Esp, Cottesloe, WA"),
        ("5 O'DEA AVENUE ZETLAND 2017", "5 Odea Av, Zetland, NSW"),
        ("125 EMU BAY ROAD DELORAINE 7304", "TIERVIEW COTTAGE 125 EMU BAY RD DELORAINE TAS 7304 Australia"),
    ],
)
def test_matching_suggestions_accepted(address, suggestion):
    assert match_quality(address, suggestion) == "exact"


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
        ("19 ARTHUR STREET MARRICKVILLE 2204", "UNIT 19 3 ANN ST MARRICKVILLE NSW 2204 Australia"),
        ("4 DARREL AVENUE GOONELLABAH 2480", "Unit 1 4 Darrel Av, Goonellabah, NSW"),  # we have no unit number
        ("UNIT 13, 13 AMOS STREET COOMA 2630", "13 Amos St, Cooma, NSW"),
        ("UNIT 4, 118 THORNTON STREET WELLINGTON 2820", "Unit B 116-118 Thornton St, Wellington, NSW"),
        ("CARSPACE 59, 41 WILLIAM STREET DOUBLE BAY 2028", "Unit 59 41 William St, Double Bay, NSW"),
        ("23 LOW STREET EUMUNDI 4562", "22-24 Low St, Eumundi, QLD"),  # across the street
        ("85 WENTWORTH STREET WENTWORTH 2648", "Lot 1 85 Cadell St, Wentworth, NSW"),
        ("85 WENTWORTH STREET WENTWORTH 2648", "LOT 19 85 BEVERLEY ST WENTWORTH NSW 2648 Australia"),
        ("LEVEL 9, 4-10 MARTIN PLACE SYDNEY 2000", "L 8 4-10 Martin Pl, Sydney, NSW"),
        ("218 YORK STREET ALBANY 6330", "Lot 30 L 1 218 York St, Albany, WA"),
        ("12 THE ESPLANADE COTTESLOE 6011", "12 The Strand, Cottesloe, WA"),
    ],
)
def test_other_properties_rejected(address, suggestion):
    assert match_quality(address, suggestion) != "exact"


def test_exact_unit_ranked_first():
    address = "UNIT 6, 13 KENDAL BEND BERTRAM 6167"
    suggestions = ["Unit 6 13 Kendal Bend, Bertram, WA", "Unit 6 13-15 Kendal Bend, Bertram, WA"]
    assert max(suggestions, key=lambda s: suggestion_rank(address, s)) == suggestions[0]


def test_same_locality_ranked_first():
    address = "69450 WARREGO HIGHWAY SOMMARIVA 4470"
    suggestions = ["69450 Warrego Hwy, Charleville, QLD", "Lesdale, 69450 Warrego Hwy, Sommariva, QLD"]
    assert max(suggestions, key=lambda s: suggestion_rank(address, s)) == suggestions[1]


@pytest.mark.parametrize(
    "address,nbn_address,expected",
    [
        ("UNIT 5, 154 FERN STREET GERRINGONG 2534", "UNIT 3 154 FERN ST GERRINGONG NSW 2534 Australia", "building"),
        ("UNIT 13, 13 AMOS STREET COOMA 2630", "13 AMOS ST COOMA NSW 2630 Australia", "building"),
        (
            "UNIT 4802, LEVEL 48, 260 CITY ROAD SOUTHBANK 3006",
            "UNIT 260 173 CITY RD SOUTHBANK VIC 3006 Australia",
            "other",
        ),
        ("LOT 2 ROSEHILL ROAD TINANA 4650", "LOT 1 29 ROSEHILL RD TINANA QLD 4650 Australia", "other"),
        ("LOT 5 CLEMENTS ROAD WOODSTOCK 2793", "249 CLEMENTS RD WOODSTOCK NSW 2793 Australia", "other"),
    ],
)
def test_match_quality(address, nbn_address, expected):
    assert match_quality(address, nbn_address) == expected


def test_same_unit_type_and_street_type_ranked_first():
    address = "SHOP 3, 40 HILL STREET ORANGE 2800"
    suggestions = ["Shop 3 40 Hill St, Orange, NSW", "Unit 3 40 Hill St, Orange, NSW", "Shop 3 40 Hill Rd, Orange, NSW"]
    assert max(suggestions, key=lambda s: suggestion_rank(address, s)) == suggestions[0]


@pytest.mark.parametrize(
    "address,queries",
    [
        ("6 GARRKKAR STREET LYONS 810", ["6 GARRKKAR STREET LYONS 0810"]),
        (
            "APARTMENT 35, FLOOR 2, 4 DELHI STREET WEST PERTH 6005",
            [
                "UNIT 35, 4 DELHI STREET WEST PERTH 6005",
                "APARTMENT 35, 4 DELHI STREET WEST PERTH 6005",
                "UNIT 35 4 DELHI STREET WEST PERTH",
            ],
        ),
    ],
)
def test_lookup_queries(address, queries):
    assert lookup_queries(address) == queries


def test_later_queries_are_only_sent_if_needed(monkeypatch):
    sent = []

    def _get(self, url):
        sent.append(url)
        found = [{"id": "LOC000000000001", "formattedAddress": "Unit 35 4 Delhi St, West Perth, WA"}]
        return {"suggestions": found if "APARTMENT" in url else []}

    monkeypatch.setattr("nbn.NBNApi.get_nbn_data_json", _get)
    CACHE.clear()
    assert NBNApi().get_nbn_loc_id("X", "APARTMENT 35, FLOOR 2, 4 DELHI STREET WEST PERTH 6005") == "LOC000000000001"
    assert len(sent) == 2
    CACHE.clear()


@pytest.mark.parametrize(
    "address,nbn_address,distance,quality",
    [
        ("1210 DAPPO ROAD NARROMINE 2821", "Lagoona, Lot 234 1210 Dappo Rd, Narromine, NSW", 2026, "exact"),  # a farm
        ("10 HIGH STREET MOONTA 5558", "10 High St, Moonta, SA", 20000, "other"),
        ("10 HIGH STREET MOONTA 5558", "10 High St, Kadina, SA", 100, "exact"),  # on the suburb boundary
        ("10 HIGH STREET MOONTA 5558", "10 High St, Kadina, SA", 2000, "other"),
        ("LOT 3 GREENVIEW ROAD WONDAI 4606", "Lot 3 203 Greenview Rd, Wondai, QLD", 1926, "other"),
        ("LOT 3 GREENVIEW ROAD WONDAI 4606", "Lot 3 203 Greenview Rd, Wondai, QLD", 40, "exact"),
        ("LOT 502 STEGGLES ROAD UCOLTA 5422", "135 Steggles Rd, Terowie, SA", 40, "other"),
        # a road rarely has two lots with the same high number
        ("LOT 86 WARRIGAL ROAD HELIDON 4344", "LOT 86 WARRIGAL RD HELIDON QLD 4344 Australia", 346, "exact"),
        ("LOT 86 WARRIGAL ROAD HELIDON 4344", "LOT 86 WARRIGAL RD HELIDON QLD 4344 Australia", 1100, "other"),
        # another suburb, but the same postcode
        ("155 FLAGSTONE ROAD HELIDON 4344", "LOT 5 155 FLAGSTONE RD CARPENDALE QLD 4344 Australia", 817, "exact"),
        ("155 FLAGSTONE ROAD HELIDON 4344", "LOT 5 155 FLAGSTONE RD CARPENDALE QLD 4350 Australia", 817, "other"),
    ],
)
def test_distance(address, nbn_address, distance, quality):
    assert match_quality(address, nbn_address, distance) == quality


def test_nearer_suggestion_is_chosen():
    near = {"id": "LOC1", "formattedAddress": "Lot 3 203 Greenview Rd, Wondai, QLD", "latitude": -26, "longitude": 151}
    far = {**near, "id": "LOC2", "latitude": -26.002}
    assert round(get_distance((-26, 151), far)) == 222
    assert choose_suggestion("LOT 3 GREENVIEW ROAD WONDAI 4606", (-26, 151), [far, near]) == near


def test_named_building_without_number():
    assert address_numbers("Rose Cottage Smith Rd")["street"] == set()
    assert address_numbers("Unit B Smith Rd")["sub"] == {"b"}


def test_split_unit():
    assert split_unit("UNIT 4, LEVEL 2, 31 SMITH STREET") == ("UNIT 4, LEVEL 2", "31 SMITH STREET")
    assert split_unit("31 SMITH STREET") == (None, "31 SMITH STREET")


class FakeSearch:
    """Answers searches from a dict of query -> addresses, and records them."""

    def __init__(self, monkeypatch, answers: dict[str, list[str]]):
        self.sent = []

        def _search(api, query):
            self.sent.append(query)
            return [{"id": f"LOC-{a}", "formattedAddress": f"{a} Rd, Coburg, VIC"} for a in answers.get(query, [])]

        monkeypatch.setattr("nbn.NBNApi.search", _search)


def test_one_search_answers_a_small_building(monkeypatch):
    fake = FakeSearch(monkeypatch, {"4 LOW ROAD COBURG 3058": ["Unit 1 4 Low", "Unit 2 4 Low"]})
    building = Building("4 LOW ROAD COBURG 3058", (-37, 144), units=3)
    found = [
        NBNApi().find_suggestion(f"UNIT {n}, 4 LOW ROAD COBURG 3058", (-37, 144), building) for n in ("1", "2", "3")
    ]
    assert [f and f["id"] for f in found] == ["LOC-Unit 1 4 Low", "LOC-Unit 2 4 Low", None]
    assert fake.sent == ["4 LOW ROAD COBURG 3058"]


@pytest.mark.parametrize("ours,nbns", [("446", "444-446"), ("18-22", "18")])
def test_unit_is_searched_with_nbns_street_number(monkeypatch, ours, nbns):
    units = [f"Unit {n} {nbns} Low" for n in range(10, 15)]
    fake = FakeSearch(
        monkeypatch,
        {f"{ours} LOW ROAD COBURG 3058": units, f"UNIT 7, {nbns} LOW ROAD COBURG 3058": [f"Unit 7 {nbns} Low"]},
    )
    building = Building(f"{ours} LOW ROAD COBURG 3058", (-37, 144), units=20)
    found = NBNApi().find_suggestion(f"UNIT 7, {ours} LOW ROAD COBURG 3058", (-37, 144), building)
    assert found["id"] == f"LOC-Unit 7 {nbns} Low"
    assert len(fake.sent) == 3


def test_fewer_searches_when_nbn_lacks_the_units(monkeypatch):
    fake = FakeSearch(monkeypatch, {"4 LOW ROAD COBURG 3058": ["4 Low"] + [f"Unit {n} 4 Low" for n in "ABCD"]})
    building = Building("4 LOW ROAD COBURG 3058", (-37, 144), units=100)
    for n in range(100):
        assert NBNApi().find_suggestion(f"UNIT {n}, 4 LOW ROAD COBURG 3058", (-37, 144), building) is None
    assert len(fake.sent) == 1 + 5 * 2 + 95
