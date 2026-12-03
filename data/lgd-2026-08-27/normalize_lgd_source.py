import pandas as pd
from pathlib import Path

ROOT = Path(r".\data\lgd-2026-08-27")
MASTER = ROOT / "output" / "LGD-Odisha-2026-08-27-Master.xlsx"
OUT = ROOT / "output" / "odisha-lgd-normalized"

OUT.mkdir(parents=True, exist_ok=True)

checks = {
    "districts": ("Districts", "districts.csv"),
    "blocks": ("Development Blocks", "blocks.csv"),
    "subdistricts": ("Subdistricts", "subdistricts.csv"),
    "pri_local_bodies": ("PRI Local Bodies", "pri_local_bodies.csv"),
    "villages": ("Villages", "villages.csv"),
    "gp_village_mapping": ("GP Village Mapping", "gp_village_mapping.csv"),
    "block_village_mapping": ("Block Village Mapping", "block_village_mapping.csv"),
    "ulbs": ("ULBs", "ulbs.csv"),
    "ulb_wards": ("ULB Wards", "ulb_wards.csv"),
    "ulb_wards_coverage": ("ULB Wards With Coverage", "ulb_wards_coverage.csv"),
    "pri_wards": ("PRI Wards", "pri_wards.csv"),
    "traditional_local_bodies": ("Traditional Local Bodies", "traditional_local_bodies.csv"),
}

print("Creating normalized LGD source files...")
print("Source:", MASTER)

for key, (sheet, filename) in checks.items():
    df = pd.read_excel(MASTER, sheet_name=sheet, dtype=str)
    df = df.fillna("")
    df.to_csv(OUT / filename, index=False, encoding="utf-8-sig")
    print(f"{key}: {len(df)} rows")

print()
print("LGD NORMALIZED SOURCE CREATED")
print("Output:", OUT.resolve())
