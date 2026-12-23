"""Build lightweight maps from the publisher's pinned Survey of India reproductions."""
import argparse
import hashlib
import json
import math
from collections import defaultdict
from pathlib import Path

import py7zr
from shapely import make_valid
from shapely.geometry import shape

ARCHIVES = {
    "SOI_States.geojsonl.7z": "210bbb0d95d7e1b2a7ecd358d855c184521ef8f3cb2cdc566420b6384060f5ce",
    "SOI_Districts.geojsonl.7z": "d160bc8cab093d58ba7f400a4ae44bd3d0ff521b7955bedfb0ff5dc5e8cc72ba",
}
def source(directory, filename):
    archive = directory / filename
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if digest != ARCHIVES[filename]:
        raise ValueError(f"Unverified source archive: {filename}")
    target = directory / "verified-raw"
    extract = target / archive.stem
    if not extract.exists():
        with py7zr.SevenZipFile(archive) as stream:
            if stream.getnames() != [archive.stem]:
                raise ValueError("Unexpected archive member")
            stream.extractall(target)
    with extract.open(encoding="utf-8-sig") as rows:
        for row in rows:
            if row.strip():
                yield json.loads(row)

def code(value):
    text = str(value).strip()
    return str(int(text)) if text.isascii() and text.isdigit() and 0 < int(text) < 1_000_000 else None

def property_value(item, field):
    fields = {k.lower(): v for k, v in item["properties"].items()}
    return fields.get(field)

def polygon_parts(geometry):
    if geometry.geom_type == "Polygon":
        yield geometry
    elif hasattr(geometry, "geoms"):
        for piece in geometry.geoms:
            yield from polygon_parts(piece)

projections = {}

def publish(features, labels, dest, tolerance):
    simplified = []
    for key, geometries in sorted(features.items(), key=lambda item: (not item[0].isdigit(), item[0].zfill(6))):
        parts = []
        for geom in geometries:
            valid = geom if geom.is_valid else make_valid(geom)
            for polygon in polygon_parts(valid):
                reduced = polygon.simplify(tolerance, preserve_topology=True)
                if not reduced.is_empty:
                    parts.extend(polygon_parts(reduced))
        if not parts:
            raise ValueError(f"Source feature has no polygon: {key}")
        simplified.append((key, parts))
    boxes = [part.bounds for _, parts in simplified for part in parts]
    west, south = min(b[0] for b in boxes), min(b[1] for b in boxes)
    east, north = max(b[2] for b in boxes), max(b[3] for b in boxes)
    if not (65 < west < east < 100 and 3 < south < north < 39):
        raise ValueError("Unexpected longitude/latitude bounds")
    xscale = math.cos(math.radians((north + south) / 2))
    scale = 960 / max((east - west) * xscale, north - south)
    projections[dest.stem] = [west, north, scale*xscale, scale]
    def ring_path(ring):
        points = [(round(20+(x-west)*scale*xscale, 2), round(20+(north-y)*scale, 2)) for x,y in ring.coords[:-1]]
        if len(set(points)) < 3:
            return ""
        return "M" + "L".join(f"{x:g},{y:g}" for x,y in points) + "Z"
    out = {"viewBox": f"0 0 {40+(east-west)*scale*xscale:.2f} {40+(north-south)*scale:.2f}", "features": []}
    for key, parts in simplified:
        paths = []
        for part in parts:
            outer = ring_path(part.exterior)
            if outer:
                paths.append(outer + "".join(ring_path(hole) for hole in part.interiors))
        if not paths:
            raise ValueError(f"Precision removed source feature: {key}")
        out["features"].append({"code": key, "label": labels.get(key, ""), "path": "".join(paths)})
    dest.write_text(json.dumps(out, separators=(",", ":"))+"\n", encoding="utf-8")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    states = defaultdict(list)
    state_labels = {}
    district_labels = defaultdict(dict)
    districts = defaultdict(lambda: defaultdict(list))
    missing = defaultdict(int)
    codes_to_states = defaultdict(set)
    for index, row in enumerate(source(args.archives, "SOI_States.geojsonl.7z")):
        key = code(property_value(row, "state_lgd"))
        if key:
            states[key].append(shape(row["geometry"]))
            state_labels[key] = str(property_value(row, "state_c") or property_value(row, "state") or key)
        else:
            states["unassigned-"+str(index)].append(shape(row["geometry"]))
    for index, row in enumerate(source(args.archives, "SOI_Districts.geojsonl.7z")):
        state, district = (code(property_value(row, key)) for key in ("state_lgd", "district_l"))
        if state in states and district is not None:
            districts[state][district].append(shape(row["geometry"]))
            district_labels[state][district] = str(property_value(row, "district_c") or property_value(row, "district") or district)
            codes_to_states[district].add(state)
        else:
            if state in states:
                districts[state]["unassigned-"+str(index)].append(shape(row["geometry"]))
            else:
                missing["district without an assigned state"] += 1
    for state, rows in districts.items():
        for district in list(rows):
            if len(codes_to_states[district]) != 1:
                del rows[district]
                missing["district code recorded under multiple states"] += 1
    publish(states, state_labels, args.output / "india.json", .018)
    for state, rows in sorted(districts.items()):
        if rows:
            publish(rows, district_labels[state], args.output / f"state-{state}.json", .005)
    (args.output / "projections.json").write_text(json.dumps(projections, sort_keys=True)+"\n", encoding="utf-8")
    print(json.dumps({"states": len(state_labels), "stateMaps": sum(bool(v) for v in districts.values()), "districts": sum(sum(code.isdigit() for code in rows) for rows in districts.values()), "omitted": missing}))

if __name__ == "__main__":
    main()
