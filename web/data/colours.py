"""What each NBN record means on the map. The site's order of statuses is KINDS in src/core.js, and of technologies
TECH in src/engine/format.js."""

KINDS = [
    "fibre",
    "ready",
    "building",
    "planned",
    "apartment",
    "hfc",
    "fttc",
    "fttn",
    "wireless",
    "satellite",
    "unknown",
]
TECHS = ["FTTP", "HFC", "FTTC", "FTTN", "FTTB", "WIRELESS", "SATELLITE", "NULL"]
BASE = {"HFC": 5, "FTTC": 6, "FTTN": 7, "FTTB": 7, "WIRELESS": 8, "SATELLITE": 9}
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def kind(p):
    """The status of one address (a row of KINDS), from its NBN fields."""
    tech, up, st = p.get("tech"), p.get("upgrade") or "", p.get("tech_change_status")
    fibre = up.startswith("FTTP")
    if tech == "FTTP" or (st == "New Tech Connected" and fibre):
        return 0
    if fibre and st in ("Eligible to Order", "Eligible To Order"):
        return 1
    if fibre and st in ("Build Finalised", "MDU Complex Premises In Build"):
        return 2
    if fibre and st in ("In Design", "Committed", "Planned"):
        return 3
    if fibre and st == "MDU Complex Eligible To Apply":
        return 4
    if st is None and "target_eligibility_quarter" not in p:  # before Nov 2023 there was no status
        if up == "FTTP_SA":
            return 1
        if up == "FTTP_NA":
            return 3
    return BASE.get(tech, 10)


def classic(tech, up, st, quarter, generated):
    """The colour the old map gave it (getDotType in its main.js). The files still carry it, so old history can be
    read the same way."""
    base = dict(FTTC=6, FTTB=7, FTTN=7, HFC=5, WIRELESS=8, SATELLITE=8)
    if tech == "FTTP":
        return 0
    fibre = (up or "").split("_")[0] == "FTTP"
    if st == "New Tech Connected" and fibre:
        return 0
    if st in ("Eligible To Order", "Eligible to Order"):
        return 1 if fibre else 3
    if st in ("Build Finalised", "MDU Complex Eligible To Apply", "MDU Complex Premises In Build"):
        return 2 if fibre else 4
    if quarter is not None:
        month, _, year = quarter.partition(" ")
        if month in MONTHS and year.isdigit():
            away = (int(generated[:4]) - int(year)) * 12 + int(generated[5:7]) - 1 - MONTHS.index(month)
            if abs(away) < 3:
                return 2 if fibre else 4
    elif up == "FTTP_SA":
        return 1
    elif up == "FTTP_NA":
        return 2
    return base.get(tech, 9)
