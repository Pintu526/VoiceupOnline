#!/usr/bin/env python3
"""Renders PRINTED synthetic signature sheets (not handwriting) with ground truth, for the real-engine OCR benchmark.
usage: fc-ocr-benchmark-render.py OUT_DIR SHEETS_PER_LANG DEVANAGARI_TTF ODIA_TTF [ROWS_PER_SHEET=10]"""
import json, os, random, sys
from PIL import Image, ImageDraw, ImageFont
out, n, dev, ori = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
ROWS = int(sys.argv[5]) if len(sys.argv) > 5 else 10
os.makedirs(out, exist_ok=True)
random.seed(7)
latin = ["Ramesh Kumar", "Sunita Devi", "Prakash Mohanty", "Anita Sahu", "Bijay Nayak", "Laxmi Patra", "Dilip Behera", "Sarita Panda"]
hindi = ["रमेश कुमार", "सुनीता देवी", "प्रकाश मोहंती", "अनीता साहू", "बिजय नायक", "लक्ष्मी पात्र", "दिलीप बेहेरा", "सरिता पांडा"]
odia = ["ରମେଶ କୁମାର", "ସୁନୀତା ଦେବୀ", "ପ୍ରକାଶ ମୋହନ୍ତି", "ଅନୀତା ସାହୁ", "ବିଜୟ ନାୟକ", "ଲକ୍ଷ୍ମୀ ପାତ୍ର", "ଦିଲୀପ ବେହେରା", "ସରିତା ପଣ୍ଡା"]
fonts = {"eng": ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", latin), "hin": (dev, hindi), "ori": (ori, odia)}
manifest = []
for lang, (fp, names) in fonts.items():
    f = ImageFont.truetype(fp, 34)
    for s in range(n):
        pitch = 85 if ROWS <= 10 else 62
        img = Image.new("L", (1600, 120 + ROWS * pitch), 255)
        d = ImageDraw.Draw(img)
        rows = []
        hdr = {"eng": ("S.No", "Name", "Mobile"), "hin": ("क्र.", "नाम", "मोबाइल"), "ori": ("କ୍ର.", "ନାମ", "ମୋବାଇଲ")}[lang]
        d.text((40, 20), hdr[0], font=f, fill=0); d.text((200, 20), hdr[1], font=f, fill=0); d.text((900, 20), hdr[2], font=f, fill=0)
        for r in range(ROWS):
            y = 100 + r * pitch
            name = random.choice(names)
            mob = random.choice("6789") + "".join(random.choice("0123456789") for _ in range(9))  # valid Indian mobile prefix
            serial = str(r + 1)
            d.text((40, y), serial, font=f, fill=0)
            d.text((200, y), name, font=f, fill=0)
            d.text((900, y), mob, font=f, fill=0)
            d.line((20, y + pitch - 15, 1580, y + pitch - 15), fill=120, width=2)
            rows.append({"serial": serial, "name": name, "mobile": mob})
        p = f"{lang}-{s:03d}.png"
        img.save(os.path.join(out, p))
        manifest.append({"file": p, "lang": lang, "rows": rows})
json.dump(manifest, open(os.path.join(out, "truth.json"), "w"), ensure_ascii=False)
print(len(manifest), "sheets")
