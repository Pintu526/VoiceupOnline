from pathlib import Path
import pandas as pd
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter
import xml.etree.ElementTree as ET

ROOT = Path(r".\data\lgd-2026-08-27")
SRC = ROOT / "_extracted"
OUT = ROOT / "output"
OUT.mkdir(parents=True, exist_ok=True)

files = {p.name: p for p in SRC.glob("*.xls")}

def find(prefix):
    matches = [p for n,p in files.items() if n.lower().startswith(prefix.lower())]
    if not matches:
        raise FileNotFoundError(prefix)
    return matches[0]

def read_lgd(path):
    ns = {
        "ss": "urn:schemas-microsoft-com:office:spreadsheet"
    }

    root = ET.parse(path).getroot()
    rows = root.findall(".//ss:Worksheet/ss:Table/ss:Row", ns)

    values = []
    for row in rows:
        row_values = []
        for cell in row.findall("ss:Cell", ns):
            data = cell.find("ss:Data", ns)
            row_values.append("" if data is None else "".join(data.itertext()).strip())
        values.append(row_values)

    df = pd.DataFrame(values)
    df = df.dropna(how="all").reset_index(drop=True)

    header_idx = None
    for i, row in df.iterrows():
        vals = [str(x).strip() for x in row.tolist() if str(x).strip()]
        joined = " | ".join(vals).lower()
        if "code" in joined and "name" in joined:
            header_idx = i
            break

    if header_idx is None:
        raise ValueError(f"Could not find header in {path.name}")

    header = []
    for j, value in enumerate(df.iloc[header_idx].tolist()):
        value = str(value).strip()
        header.append(value if value else f"Column_{j+1}")

    data = df.iloc[header_idx + 1:].copy()
    data.columns = header
    data = data.dropna(how="all").reset_index(drop=True)

    return data

datasets = {
    "Districts": find("districtofSpecificState"),
    "Development Blocks": find("blockofspecificState"),
    "Subdistricts": find("subDistrictofSpecificState"),
    "PRI Local Bodies": find("priLbSpecificState"),
    "Villages": find("villageofSpecificState"),
    "GP Village Mapping": find("villageGramPanchayatMapping"),
    "Block Village Mapping": find("allBlockStateWithCoveredVillage1"),
    "ULBs": find("ulbSpecificState"),
    "ULB Wards": find("uLBWardforState"),
    "ULB Wards With Coverage": find("uLBWardforStateWithCov"),
    "PRI Wards": find("priWards"),
    "Traditional Local Bodies": find("tlbSpecificState"),
}

dfs = {}

for name, path in datasets.items():
    print(f"Reading {name}: {path.name}")
    dfs[name] = read_lgd(path)
    print(f"  rows={len(dfs[name])}, columns={len(dfs[name].columns)}")

xlsx = OUT / "LGD-Odisha-2026-08-27-Master.xlsx"

wb = Workbook()
wb.remove(wb.active)

summary = wb.create_sheet("README")
summary.append(["LGD Odisha Master — 2026-08-27"])
summary.append(["Source", "Ministry of Panchayati Raj / Local Government Directory"])
summary.append(["State", "Odisha"])
summary.append(["Snapshot", "2026-08-27"])
summary.append(["Purpose", "Official LGD baseline for VoiceUp location correction"])
summary.append([])
summary.append(["Dataset", "Extracted Rows", "Source File"])

for name, path in datasets.items():
    summary.append([name, len(dfs[name]), path.name])

summary.append([])
summary.append(["IMPORTANT"])
summary.append(["This workbook is an official LGD baseline, not yet a VoiceUp correction."])
summary.append(["LGD codes are identity keys. Names alone must not be used as identity."])
summary.append(["Development Block and Subdistrict are separate entity types."])
summary.append(["Village→GP and Village→Development Block are separate relationships."])
summary.append(["PIN is not inferred from LGD."])

for name, df in dfs.items():
    ws = wb.create_sheet(name[:31])
    ws.append(list(df.columns))

    for row in df.itertuples(index=False, name=None):
        ws.append([
            None if pd.isna(x) else str(x).strip()
            for x in row
        ])

control = wb.create_sheet("Control Totals")
control.append(["Entity / Mapping", "Extracted Rows", "Official Source File"])

for name, path in datasets.items():
    control.append([name, len(dfs[name]), path.name])

for ws in wb.worksheets:
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions

    for cell in ws[1]:
        cell.font = Font(bold=True)
        cell.fill = PatternFill("solid", fgColor="D9EAF7")
        cell.alignment = Alignment(horizontal="center", vertical="center")

    for col in range(1, ws.max_column + 1):
        letter = get_column_letter(col)
        max_len = 0

        for cell in ws[letter][:500]:
            if cell.value is not None:
                max_len = max(max_len, len(str(cell.value)))

        ws.column_dimensions[letter].width = min(max(max_len + 2, 10), 45)

wb.save(xlsx)

print()
print("==============================================")
print("LGD MASTER CREATED")
print(xlsx.resolve())
print("==============================================")
