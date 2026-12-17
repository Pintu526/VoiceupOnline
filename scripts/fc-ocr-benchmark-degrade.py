#!/usr/bin/env python3
"""Scan-like degradation of rendered benchmark sheets (small rotation, blur, noise, JPEG). usage: ... SRC_DIR OUT_DIR [ROTATE_DEG=0.5]"""
import json, os, random, shutil, sys
from PIL import Image, ImageFilter
src, out = sys.argv[1], sys.argv[2]; deg = float(sys.argv[3]) if len(sys.argv) > 3 else 0.5
os.makedirs(out, exist_ok=True); random.seed(3)
t = json.load(open(os.path.join(src, "truth.json")))
for s in t:
    im = Image.open(os.path.join(src, s["file"])).convert("L")
    im = im.rotate(random.choice([-deg, deg]), resample=Image.BICUBIC, fillcolor=255).filter(ImageFilter.GaussianBlur(0.8))
    px = im.load()
    for _ in range(im.width * im.height // 60):
        x, y = random.randrange(im.width), random.randrange(im.height); px[x, y] = max(0, px[x, y] - random.randrange(80))
    f = s["file"].replace(".png", ".jpg"); im.save(os.path.join(out, f), quality=70); s["file"] = f
json.dump(t, open(os.path.join(out, "truth.json"), "w"), ensure_ascii=False)
