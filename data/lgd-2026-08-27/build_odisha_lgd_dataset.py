from pathlib import Path
import csv
import json

ROOT = Path(r"./data/lgd-2026-08-27/output/odisha-lgd-normalized")
OUT = Path(r"./src/businessOs/geography/OdishaLgdGenerated.ts")


def read(name):
    with open(ROOT / name, encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))


def val(row, *keys):
    for key in keys:
        value = (row.get(key) or "").strip()
        if value:
            return value
    return ""


def is_official_code(value):
    return value.isdigit()


def official_rows(name, *code_keys):
    """Exclude LGD's non-record label rows from normalized CSV files."""
    return [
        row for row in read(name)
        if all(is_official_code(val(row, key)) for key in code_keys)
    ]


def js(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


districts = official_rows("districts.csv", "District Code")
blocks = official_rows("blocks.csv", "Block Code")
pri = official_rows("pri_local_bodies.csv", "Localbody Code")
villages = official_rows("villages.csv", "Village Code")
gp_map = official_rows("gp_village_mapping.csv", "Local Body Code", "Village Code")
block_map = official_rows("block_village_mapping.csv", "Block Code", "Village Code")
ulbs = official_rows("ulbs.csv", "Localbody Code")
ulb_wards = official_rows("ulb_wards.csv", "Local Body Code", "Ward Code")
ulb_coverage = official_rows("ulb_wards_coverage.csv", "Local Body Code", "District Code")

# Build unique LGD-backed nodes. Identity is always an LGD code.
nodes = []
nodes_by_id = {}


def add(node):
    if node["id"] not in nodes_by_id:
        nodes_by_id[node["id"]] = node
        nodes.append(node)


def ancestry_for(parent_id):
    parent = nodes_by_id[parent_id]
    return parent["ancestorIds"] + [parent_id]


add({
    "id": "in",
    "code": "IN",
    "sourceId": "india-lgd",
    "countryCode": "IN",
    "ancestorIds": [],
    "level": "country",
    "kind": "country",
    "name": "India",
    "active": True,
})

state_id = "in-state-odisha"
add({
    "id": state_id,
    "code": "21",
    "sourceId": "india-lgd",
    "countryCode": "IN",
    "parentId": "in",
    "ancestorIds": ["in"],
    "level": "state",
    "kind": "state",
    "name": "Odisha",
    "active": True,
})

district_ids = {}
for row in districts:
    code = val(row, "District Code")
    name = val(row, "District Name")
    if not name:
        continue
    district_id = f"{state_id}-district-{code}"
    district_ids[code] = district_id
    add({
        "id": district_id,
        "code": code,
        "sourceId": "india-lgd",
        "countryCode": "IN",
        "parentId": state_id,
        "ancestorIds": ["in", state_id],
        "level": "district",
        "kind": "district",
        "name": name,
        "active": True,
    })

block_ids = {}
block_ancestor_ids = {}
for row in blocks:
    district_code = val(row, "District Code")
    code = val(row, "Block Code")
    name = val(row, "Block Name")
    parent = district_ids.get(district_code)
    if not name or not parent:
        continue
    block_id = f"{parent}-block-{code}"
    block_ids[code] = block_id
    block_ancestor_ids[block_id] = ["in", state_id, parent]
    add({
        "id": block_id,
        "code": code,
        "sourceId": "india-lgd",
        "countryCode": "IN",
        "parentId": parent,
        "ancestorIds": block_ancestor_ids[block_id],
        "level": "block",
        "kind": "development_block",
        "name": name,
        "active": True,
    })

# Deterministic GP -> development-block candidates are calculated only from
# official GP/village and block/village mappings. A GP gets a block tree edge
# only when one and only one candidate exists.
block_codes_by_village = {}
for row in block_map:
    village_code = val(row, "Village Code")
    block_code = val(row, "Block Code")
    if block_code in block_ids:
        block_codes_by_village.setdefault(village_code, set()).add(block_code)

gp_block_codes = {}
for row in gp_map:
    gp_code = val(row, "Local Body Code")
    village_code = val(row, "Village Code")
    gp_block_codes.setdefault(gp_code, set()).update(
        block_codes_by_village.get(village_code, set())
    )

# PRI source types: 1 = Zilla Parishad, 2 = Panchayat Samiti,
# 3 = Gram Panchayat. Parent Localbody Code is used only when it points to
# the explicitly supported source type.
pri_ids = {
    val(row, "Localbody Code"): f"{state_id}-local-{val(row, 'Localbody Code')}"
    for row in pri
}
pri_by_code = {val(row, "Localbody Code"): row for row in pri}

for type_code, kind in (
    ("1", "zilla_parishad"),
    ("2", "panchayat_samiti"),
    ("3", "gram_panchayat"),
):
    for row in pri:
        if val(row, "Localbody Type Code") != type_code:
            continue
        code = val(row, "Localbody Code")
        name = val(row, "Localbody Name")
        if not name:
            continue
        node = {
            "id": pri_ids[code],
            "code": code,
            "sourceId": "india-lgd",
            "countryCode": "IN",
            "ancestorIds": ["in", state_id],
            "level": "local_body",
            "kind": kind,
            "name": name,
            "active": True,
            "metadata": {"localBodyTypeCode": type_code},
        }
        official_parent_code = val(row, "Parent Localbody Code")

        if type_code == "2":
            parent_row = pri_by_code.get(official_parent_code)
            if parent_row and val(parent_row, "Localbody Type Code") == "1":
                parent = pri_ids[official_parent_code]
                node["parentId"] = parent
                node["ancestorIds"] = ancestry_for(parent)
                node["metadata"]["officialZillaParishadCode"] = official_parent_code

        if type_code == "3":
            # Retain the explicit PRI parent as official relationship metadata.
            # The existing GeographyNode has one tree parent, reserved here for
            # a uniquely supported direct GP -> Block relationship.
            parent_row = pri_by_code.get(official_parent_code)
            if parent_row and val(parent_row, "Localbody Type Code") == "2":
                node["metadata"]["officialPanchayatSamitiCode"] = official_parent_code

            candidates = sorted(gp_block_codes.get(code, set()))
            if len(candidates) == 1:
                parent = block_ids[candidates[0]]
                node["parentId"] = parent
                node["ancestorIds"] = block_ancestor_ids[parent] + [parent]
                node["metadata"]["blockRelationshipStatus"] = "supported"
            elif len(candidates) > 1:
                node["metadata"]["blockRelationshipStatus"] = "ambiguous"
                node["metadata"]["supportedBlockCodes"] = ",".join(candidates)
            else:
                node["metadata"]["blockRelationshipStatus"] = "unresolved"
        add(node)

# All ULB district links come from the official ULB ward coverage source.
district_codes_by_ulb = {}
for row in ulb_coverage:
    ulb_code = val(row, "Local Body Code")
    district_code = val(row, "District Code")
    if district_code in district_ids:
        district_codes_by_ulb.setdefault(ulb_code, set()).add(district_code)

ulb_ids = {}
for row in ulbs:
    code = val(row, "Localbody Code")
    name = val(row, "Local Body Name")
    if not name:
        continue
    type_code = val(row, "Localbody Type Code")
    kind = {
        "4": "municipal_corporation",
        "5": "municipality",
        "6": "nagar_panchayat",
    }.get(type_code, "other_local_body")
    ulb_id = f"{state_id}-ulb-{code}"
    ulb_ids[code] = ulb_id
    node = {
        "id": ulb_id,
        "code": code,
        "sourceId": "india-lgd",
        "countryCode": "IN",
        "ancestorIds": ["in", state_id],
        "level": "local_body",
        "kind": kind,
        "name": name,
        "active": True,
        "metadata": {"localBodyTypeCode": type_code},
    }
    district_candidates = sorted(district_codes_by_ulb.get(code, set()))
    if len(district_candidates) == 1:
        parent = district_ids[district_candidates[0]]
        node["parentId"] = parent
        node["ancestorIds"] = ancestry_for(parent)
    add(node)

# Every village is represented. Prefer one official block mapping; otherwise
# use the District Code explicitly present in the village source. No synthetic
# block relationship is created.
village_block_codes = {}
for row in block_map:
    village_code = val(row, "Village Code")
    block_code = val(row, "Block Code")
    if block_code in block_ids:
        village_block_codes.setdefault(village_code, set()).add(block_code)

village_ids = {}
for row in villages:
    code = val(row, "Village Code")
    name = val(row, "Village Name")
    district_code = val(row, "District Code")
    if not name:
        continue
    village_id = f"{state_id}-village-{code}"
    village_ids[code] = village_id
    block_candidates = sorted(village_block_codes.get(code, set()))
    district_parent = district_ids.get(district_code)
    parent = block_ids[block_candidates[0]] if len(block_candidates) == 1 else district_parent
    node = {
        "id": village_id,
        "code": code,
        "sourceId": "india-lgd",
        "countryCode": "IN",
        "ancestorIds": ["in", state_id],
        "level": "village",
        "kind": "village",
        "name": name,
        "active": True,
    }
    if parent:
        node["parentId"] = parent
        node["ancestorIds"] = ancestry_for(parent)
    if len(block_candidates) > 1:
        node["metadata"] = {
            "blockRelationshipStatus": "ambiguous",
            "supportedBlockCodes": ",".join(block_candidates),
        }
    elif not block_candidates and district_parent:
        node["metadata"] = {
            "blockRelationshipStatus": "district_containment",
            "officialDistrictCode": district_code,
        }
    add(node)

# Preserve official GP relationships on village metadata without replacing a
# village's independently sourced official parent relationship.
gp_by_village = {}
for row in gp_map:
    village_code = val(row, "Village Code")
    gp_code = val(row, "Local Body Code")
    if gp_code in pri_ids and val(pri_by_code[gp_code], "Localbody Type Code") == "3":
        gp_by_village.setdefault(village_code, []).append(gp_code)

# Every official ward has one ULB source parent. If source data were ever to
# violate that rule, retain the ward but do not assign a fabricated parent.
ward_seen = set()
for row in ulb_wards:
    code = val(row, "Ward Code")
    ulb_code = val(row, "Local Body Code")
    name = val(row, "Ward Name")
    if not name or code in ward_seen:
        continue
    ward_seen.add(code)
    parent = ulb_ids.get(ulb_code)
    node = {
        "id": f"{state_id}-ward-{code}",
        "code": code,
        "sourceId": "india-lgd",
        "countryCode": "IN",
        "ancestorIds": ["in", state_id],
        "level": "ward",
        "kind": "ward",
        "name": name,
        "active": True,
        "metadata": {"wardNumber": val(row, "Ward Number")},
    }
    if parent:
        node["parentId"] = parent
        node["ancestorIds"] = ancestry_for(parent)
    add(node)

for node in nodes:
    if node["level"] == "village" and node.get("code") in gp_by_village:
        metadata = node.setdefault("metadata", {})
        metadata["gramPanchayatCodes"] = ",".join(sorted(set(gp_by_village[node["code"]])))

counts = {}
for node in nodes:
    counts[node["level"]] = counts.get(node["level"], 0) + 1

coverage = [
    ("country", "complete", 1),
    ("state", "complete", 1),
    ("district", "complete", counts.get("district", 0)),
    ("block", "complete", counts.get("block", 0)),
    ("local_body", "complete", counts.get("local_body", 0)),
    ("village", "complete", counts.get("village", 0)),
    ("ward", "complete", counts.get("ward", 0)),
]

lines = [
    "// GENERATED FILE - DO NOT EDIT MANUALLY.",
    "// Source: official LGD Odisha snapshot 2026-08-27.",
    'import type { GeographyDataset } from "./types.ts";',
    'import { INDIA_LGD_SOURCE } from "./IndiaAdministrativeHierarchy.ts";',
    "",
    "export const odishaLgdDataset: GeographyDataset = {",
    "  schemaVersion: 1,",
    '  datasetVersion: "lgd-2026-08-27",',
    '  generatedAt: "2026-08-27",',
    '  countryCode: "IN",',
    "  source: INDIA_LGD_SOURCE,",
    "  coverage: " + js([
        {"level": level, "status": status, "recordCount": count}
        for level, status, count in coverage
    ]) + ",",
    "  nodes: " + js(nodes),
    "};",
    "",
]

output = "\n".join(lines)
print("ODISHA LGD DATASET WRITING", flush=True)
with open(OUT, "w", encoding="utf-8") as generated:
    for offset in range(0, len(output), 1024 * 1024):
        generated.write(output[offset:offset + 1024 * 1024])
        print(f"Wrote {min(offset + 1024 * 1024, len(output)):,}/{len(output):,} characters", flush=True)
print("ODISHA LGD DATASET GENERATED")
print(f"Nodes: {len(nodes):,}")
for level, count in counts.items():
    print(f"{level}: {count:,}")
print(f"Output: {OUT.resolve()}")
