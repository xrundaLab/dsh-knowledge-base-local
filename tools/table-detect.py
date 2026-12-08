#!/usr/bin/env python3
"""Detect table regions and grid lines in page images with OpenCV.

Usage:
  python3 tools/table-detect.py <image_dir> <out.json> [--pages 21,45,71]

Output: { "<page>": [ {x,y,w,h, xs:[...], ys:[...]} ] }
Coordinates are in the original image's pixels.
"""
import cv2
import json
import sys
import os
import numpy as np
from multiprocessing import Pool


def group_positions(values, gap=8):
    if not values:
        return []
    values = sorted(values)
    groups = [[values[0]]]
    for v in values[1:]:
        if v - groups[-1][-1] <= gap:
            groups[-1].append(v)
        else:
            groups.append([v])
    return [int(round(sum(g) / len(g))) for g in groups]


def detect_tables(gray):
    h, w = gray.shape
    _, bw = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)

    hk = cv2.getStructuringElement(cv2.MORPH_RECT, (max(20, w // 20), 1))
    vk = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(12, h // 100)))
    horiz = cv2.morphologyEx(bw, cv2.MORPH_OPEN, hk, iterations=1)
    vert = cv2.morphologyEx(bw, cv2.MORPH_OPEN, vk, iterations=1)
    mask = cv2.add(horiz, vert)
    mask = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_RECT, (9, 9)), iterations=1)

    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    tables = []
    for c in contours:
        x, y, tw, th = cv2.boundingRect(c)
        if tw < w * 0.30 or th < h * 0.04:
            continue
        # Ignore page-edge artifacts.
        if tw > w * 0.98 and th < h * 0.02:
            continue
        roi_h = horiz[y:y + th, x:x + tw]
        roi_v = vert[y:y + th, x:x + tw]
        ys = [y + i for i, row in enumerate(roi_h) if row.sum() / 255 > tw * 0.35]
        xs = [x + i for i, col in enumerate(cv2.transpose(roi_v)) if col.sum() / 255 > th * 0.25]
        ys = group_positions(ys)
        xs = group_positions(xs)
        if len(ys) < 2 or len(xs) < 2:
            continue
        tables.append({"x": int(x), "y": int(y), "w": int(tw), "h": int(th), "xs": xs, "ys": ys})
    tables.sort(key=lambda t: (t["y"], t["x"]))
    return tables


def process_file(payload):
    name, image_dir, only = payload
    try:
        page = int(name.split("-")[1].split(".")[0]) + 1
    except (IndexError, ValueError):
        return None
    if only is not None and page not in only:
        return None
    gray = cv2.imread(os.path.join(image_dir, name), cv2.IMREAD_GRAYSCALE)
    if gray is None:
        return None
    return page, detect_tables(gray)


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    image_dir, out_path = sys.argv[1], sys.argv[2]
    only = None
    if "--pages" in sys.argv:
        only = {int(p) for p in sys.argv[sys.argv.index("--pages") + 1].split(",") if p}
    result = {}
    files = sorted(f for f in os.listdir(image_dir) if f.lower().endswith((".jpg", ".jpeg", ".png")))
    workers = int(sys.argv[sys.argv.index("--workers") + 1]) if "--workers" in sys.argv else 4
    payload = [(name, image_dir, only) for name in files]
    with Pool(workers) as pool:
        for item in pool.map(process_file, payload, chunksize=8):
            if item is not None:
                result[str(item[0])] = item[1]
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(result, fh, ensure_ascii=False)
    total = sum(len(v) for v in result.values())
    pages = sum(1 for v in result.values() if v)
    print(f"pages with tables: {pages} / {len(result)}; tables: {total}")


if __name__ == "__main__":
    main()
