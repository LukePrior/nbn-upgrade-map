import json
import logging
import os
from datetime import datetime

from data import Address, AddressList
from utils import read_json_file, write_json_file


def format_addresses(
    addresses: AddressList, suburb: str, generated: datetime = None, matches_rechecked: str = None
) -> dict:
    """Convert the list of addresses (with upgrade+tech fields) into a GeoJSON FeatureCollection.

    matches_rechecked is the date of the suburb's one-off recheck of doubtful matches, if it has had one."""

    def make_feature(address: Address) -> dict:
        """Given an Address, return a GeoJSON Feature."""
        feature = {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [address.longitude, address.latitude]},
            "properties": {
                "name": address.name,
                "locID": address.loc_id,
                "tech": address.tech,
                "upgrade": address.upgrade,
                "gnaf_pid": address.gnaf_pid,
            },
        }
        if address.tech_change_status:
            feature["properties"]["tech_change_status"] = address.tech_change_status
        if address.program_type:
            feature["properties"]["program_type"] = address.program_type
        if address.target_eligibility_quarter:
            feature["properties"]["target_eligibility_quarter"] = address.target_eligibility_quarter
        if address.match:
            feature["properties"]["match"] = address.match
        return feature

    features = [
        make_feature(address)
        for address in addresses
        if address.upgrade and address.tech  # don't include addresses with no tech or upgrade
    ]

    if generated is None:
        generated = datetime.now()
    return {
        "type": "FeatureCollection",
        "generated": generated.isoformat(),
        "suburb": suburb,
        **({"matches_rechecked": matches_rechecked} if matches_rechecked else {}),
        "features": sorted(features, key=lambda x: x["properties"]["gnaf_pid"]),
    }


def get_geojson_filename(suburb: str, state: str) -> str:
    """Get the filename for the GeoJSON file."""
    return f"results/{state.upper()}/{suburb.lower().replace(' ', '-')}.geojson"


def write_geojson_file(
    suburb: str, state: str, addresses: AddressList, generated: datetime = None, matches_rechecked: str = None
):
    """Write the GeoJSON FeatureCollection to a file."""
    filename = get_geojson_filename(suburb, state)
    os.makedirs(os.path.dirname(filename), exist_ok=True)
    logging.info("Writing results to %s", filename)
    write_json_file(
        filename, format_addresses(addresses, suburb, generated, matches_rechecked), indent=1
    )  # indent=1 is to minimise size increase


def read_geojson_file(suburb: str, state: str) -> dict:
    """Read the GeoJSON FeatureCollection from a file, or return None"""
    filename = get_geojson_filename(suburb, state)
    if os.path.exists(filename):
        return read_json_file(filename)


def feature_to_address(f: dict) -> Address:
    """Return an Address from a GeoJSON Feature"""
    return Address(
        name=f["properties"]["name"],
        gnaf_pid=f["properties"].get("gnaf_pid"),
        longitude=f["geometry"]["coordinates"][0],
        latitude=f["geometry"]["coordinates"][1],
        loc_id=f["properties"]["locID"],
        tech=f["properties"]["tech"],
        upgrade=f["properties"]["upgrade"],
        tech_change_status=f["properties"].get("tech_change_status"),
        program_type=f["properties"].get("program_type"),
        target_eligibility_quarter=f["properties"].get("target_eligibility_quarter"),
        match=f["properties"].get("match"),
    )


def read_geojson_file_addresses(suburb: str, state: str) -> (AddressList, datetime):
    """Read the Addresses (and generated datetime) from a GeoJSON FeatureCollection"""
    info = read_geojson_file(suburb, state)
    return list(map(feature_to_address, info["features"])), datetime.fromisoformat(info["generated"])


def get_geojson_file_generated_from_name(suburb: str, state: str) -> datetime:
    """Given a suburb and state, get the generated date from the GeoJSON file (faster than reading whole file)."""
    return get_geojson_file_generated(get_geojson_filename(suburb, state))


def get_geojson_file_generated(filename) -> datetime:
    """Get the generated date from the GeoJSON file (faster than reading whole file)."""
    if os.path.exists(filename):
        # attempt to load just the first few lines of the file
        try:
            with open(filename, encoding="utf-8") as file:
                first_bit = file.readline() + file.readline() + file.readline().replace(",", "") + "}"
                result = json.loads(first_bit)
                if "generated" not in result:
                    result = read_json_file(filename)
        except json.JSONDecodeError:
            # sometimes generated is not at the top of the file, fall back to loading the entire thing
            result = read_json_file(filename)
        return datetime.fromisoformat(result["generated"])
