#!/usr/bin/env python3
"""Hybrid table extraction: img2table grid + macOS Vision cell OCR.

Usage:
  /tmp/hz-kb/venv/bin/python tools/extract-tables-hybrid.py \
    --img-dir <dir> --detect <tables-detect-all.json> \
    --captions <tables-index-verified.json> --out <tables.jsonl> [--workers 6]

For every page with a detected table (or a verified caption), img2table finds
the cell grid, then each cell image is OCR'd with Vision (better Chinese than
Tesseract). Output is JSONL, resumable by page.
"""
import argparse
import glob
import json
import os
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

import cv2
from img2table.document import Image
from img2table.ocr import TesseractOCR

OCR_BIN = os.environ.get("OCR_VISION_BIN", "/tmp/hz-kb/ocr-vision")
CORRECTIONS = json.load(open(os.path.join(os.path.dirname(__file__), "ocr-corrections.json"), encoding="utf-8"))


def correct(text):
    for src, dst in CORRECTIONS:
        text = text.replace(src, dst)
    return text


def clean_cell(text):
    text = " ".join(text.split())
    # Tesseract/Vision often put spaces between CJK glyphs.
    import re
    text = re.sub(r"(?<=[一-鿿]) (?=[一-鿿])", "", text)
    return correct(text).strip()


def ocr_cell(img, bbox):
    x1, y1, x2, y2 = max(0, bbox.x1), max(0, bbox.y1), bbox.x2, bbox.y2
    if x2 - x1 < 8 or y2 - y1 < 8:
        return ""
    crop = img[y1:y2, x1:x2]
    path = tempfile.mktemp(suffix=".png")
    cv2.imwrite(path, crop)
    try:
        result = subprocess.run([OCR_BIN, path], capture_output=True, text=True)
        lines = json.loads(result.stdout)
        return clean_cell(" ".join(line["text"] for line in lines))
    except Exception:
        return ""
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def table_to_markdown(table, img, pool):
    rows = sorted(table.content.items(), key=lambda item: item[0])
    ncols = max((len(cells) for _, cells in rows), default=0)
    if ncols == 0:
        return None
    grid = [["" for _ in range(ncols)] for _ in rows]
    tasks = []
    for ri, (_, cells) in enumerate(rows):
        for ci, cell in enumerate(cells):
            tasks.append((ri, ci, cell.bbox))
    texts = list(pool.map(lambda task: ocr_cell(img, task[2]), tasks))
    for (ri, ci, _), text in zip(tasks, texts):
        grid[ri][ci] = text
    filled = sum(1 for row in grid for cell in row if cell)
    total = len(grid) * ncols
    lines = ["| " + " | ".join(grid[0]) + " |", "| " + " | ".join(["---"] * ncols) + " |"]
    for row in grid[1:]:
        lines.append("| " + " | ".join(row) + " |")
    return {
        "markdown": "\n".join(lines),
        "rows": len(grid),
        "columns": ncols,
        "fill": round(filled / max(total, 1), 2),
        "cells": grid,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--img-dir", required=True)
    parser.add_argument("--detect", required=True)
    parser.add_argument("--captions", default="")
    parser.add_argument("--out", required=True)
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--limit", type=int, default=0)
    args = parser.parse_args()

    detect = json.load(open(args.detect, encoding="utf-8"))
    captions = {}
    if args.captions and os.path.exists(args.captions):
        for row in json.load(open(args.captions, encoding="utf-8")):
            captions.setdefault(int(row["page"]), []).append(row.get("caption", ""))

    pages = set(int(page) for page, tables in detect.items() if tables)
    pages |= set(captions)
    pages = sorted(pages)
    if args.limit:
        pages = pages[: args.limit]

    done = set()
    if os.path.exists(args.out):
        for line in open(args.out, encoding="utf-8"):
            if line.strip():
                try:
                    done.add(json.loads(line)["page"])
                except Exception:
                    pass
    print(f"pages with tables: {len(pages)} (done {len(done)})")
    ocr = TesseractOCR(n_threads=4, lang="chi_sim")
    with ThreadPoolExecutor(max_workers=args.workers) as pool, open(args.out, "a", encoding="utf-8") as out:
        for index, page in enumerate(pages):
            if page in done:
                continue
            candidates = [
                os.path.join(args.img_dir, f"img-{page - 1:03d}.jpg"),
                os.path.join(args.img_dir, f"page-{page - 1:03d}.png"),
                os.path.join(args.img_dir, f"page-{page - 1:03d}.jpg"),
            ]
            candidates += sorted(glob.glob(os.path.join(args.img_dir, f"*{page - 1:03d}.*")))
            path = next((candidate for candidate in candidates if os.path.exists(candidate)), None)
            if path is None:
                continue
            try:
                doc = Image(path)
                tables = doc.extract_tables(ocr=ocr, implicit_rows=True, borderless_tables=False, min_confidence=40)
                if not tables:
                    # Scanned textbooks often have borderless tables.
                    tables = doc.extract_tables(ocr=ocr, implicit_rows=True, borderless_tables=True, min_confidence=30)
                img = cv2.imread(path)
                records = []
                for table_index, table in enumerate(tables):
                    result = table_to_markdown(table, img, pool)
                    if result is None:
                        continue
                    result["page"] = page
                    result["tableIndex"] = table_index
                    result["caption"] = (captions.get(page) or [""])[min(table_index, len(captions.get(page) or [""]) - 1)]
                    records.append(result)
                out.write(json.dumps({"page": page, "tables": records}, ensure_ascii=False) + "\n")
                out.flush()
                print(f"p{page}: {len(records)} table(s)")
            except Exception as error:
                out.write(json.dumps({"page": page, "error": str(error)}, ensure_ascii=False) + "\n")
                out.flush()
                print(f"p{page} ERR {error}")


if __name__ == "__main__":
    main()
