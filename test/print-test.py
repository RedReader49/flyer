#!/usr/bin/env python3
"""Fetch a live FRSO statement, render half-sheet and poster, print PDFs, rasterize PNGs.
Also test Fight Back! paste mode. Local only — does not publish anything.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread

APP = Path(__file__).resolve().parent.parent
OUT = APP / "out"
PORT = 8765
BASE = f"http://127.0.0.1:{PORT}"
FRSO_URL = "https://frso.org/statements/fight-like-a-trans-girl/"
FBN_TEXT = (APP / "samples/fbn-batesville.txt").read_text(encoding="utf-8")
FBN_IMAGE = APP / "samples/fbn-batesville.jpg"

# Letter landscape = 11 x 8.5 in = 792 x 612 pt
# Tabloid portrait = 11 x 17 in = 792 x 1224 pt
HALF_SIZE = (11.0, 8.5)
POSTER_SIZE = (11.0, 17.0)


def start_server():
    os.chdir(APP)

    class Quiet(SimpleHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

    httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Quiet)
    t = Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd


def pdf_info(path: Path) -> dict:
    r = subprocess.run(["pdfinfo", str(path)], capture_output=True, text=True, check=True)
    info = {}
    for line in r.stdout.splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            info[k.strip()] = v.strip()
    # Page size: 792 x 612 pts (letter)
    size = info.get("Page size", "")
    pages = int(info.get("Pages", "0"))
    w = h = None
    if "x" in size:
        # "792 x 612 pts" or "792 x 612 pts (letter)"
        import re
        m = re.search(r"([\d.]+)\s*x\s*([\d.]+)\s*pts", size)
        if m:
            w, h = float(m.group(1)) / 72.0, float(m.group(2)) / 72.0
    return {"pages": pages, "width_in": w, "height_in": h, "raw": size, "path": str(path)}


def close_enough(got, expected, tol=0.06):
    return got is not None and abs(got - expected) <= tol


def rasterize(pdf: Path, png: Path, height_px: int):
    # pdftoppm writes <prefix>.png when -singlefile
    prefix = png.with_suffix("")
    subprocess.run(
        ["pdftoppm", "-png", "-singlefile", "-r", "120", str(pdf), str(prefix)],
        check=True,
    )
    produced = prefix.with_suffix(".png")
    if produced != png and produced.exists():
        produced.replace(png)
    return png


def wait_ready(page):
    page.wait_for_function("() => window.FlyerApp && document.getElementById('sheet')")
    page.wait_for_function("() => document.fonts && document.fonts.status === 'loaded' || document.fonts.status === 'loading' || true")
    page.evaluate("() => document.fonts && document.fonts.ready")


def fetch_frso(page, url):
    page.fill("#article-url", url)
    page.click("#btn-fetch")
    page.wait_for_function(
        """() => {
          const s = document.getElementById('fetch-status');
          return s && s.classList.contains('ok');
        }""",
        timeout=30000,
    )
    # wait for images + autofit
    page.evaluate("() => window.FlyerApp.waitForAssets().then(() => { window.FlyerApp.autoFit(); window.FlyerApp.sizePreview(); })")
    page.wait_for_timeout(400)


def overflow_report(page):
    return page.evaluate(
        """() => {
          const units = [...document.querySelectorAll('.half, .poster-page')];
          return units.map((el, i) => ({
            i,
            className: el.className,
            clientHeight: el.clientHeight,
            scrollHeight: el.scrollHeight,
            overflowY: el.scrollHeight - el.clientHeight,
            overflowX: el.scrollWidth - el.clientWidth,
            overflow: (el.scrollHeight - el.clientHeight > 1) || (el.scrollWidth - el.clientWidth > 1),
          }));
        }"""
    )


def set_size(page, size):
    page.check(f"input[name=pageSize][value='{size}']")
    page.wait_for_timeout(200)
    page.evaluate("() => window.FlyerApp.waitForAssets().then(() => { window.FlyerApp.autoFit(); window.FlyerApp.sizePreview(); })")
    page.wait_for_timeout(400)


def print_pdf(page, dest: Path, width_in: float, height_in: float):
    dest.parent.mkdir(parents=True, exist_ok=True)
    page.emulate_media(media="print")
    page.pdf(
        path=str(dest),
        width=f"{width_in}in",
        height=f"{height_in}in",
        print_background=True,
        prefer_css_page_size=True,
        margin={"top": "0", "right": "0", "bottom": "0", "left": "0"},
    )
    page.emulate_media(media="screen")


def parse_fbn_sample():
    lines = FBN_TEXT.splitlines()
    meta = {}
    body_lines = []
    in_body = False
    for line in lines:
        if not in_body and ":" in line and line.split(":", 1)[0] in {"TITLE", "AUTHOR", "DATE", "URL", "IMAGE"}:
            k, v = line.split(":", 1)
            meta[k.strip()] = v.strip()
            continue
        if not in_body and line.strip() == "":
            in_body = True
            continue
        if in_body:
            body_lines.append(line)
    return meta, "\n".join(body_lines).strip()


def load_fbn(page):
    meta, body = parse_fbn_sample()
    # Use the test hook so we can attach a local image as a data URL
    import base64
    img = FBN_IMAGE.read_bytes()
    b64 = base64.b64encode(img).decode("ascii")
    data_url = "data:image/jpeg;base64," + b64
    page.evaluate(
        """async ({title, body, url, author, date, dataUrl}) => {
          return window.FlyerApp.loadManual({
            brand: 'fbn',
            pageSize: 'half',
            title,
            bodyText: body,
            kicker: 'Fight Back! News',
            byline: 'By ' + author + ' — ' + date,
            showByline: true,
            articleUrl: url,
            images: [{id: 'upload', src: dataUrl, alt: title, kind: 'upload', show: true}],
          });
        }""",
        {
            "title": meta["TITLE"],
            "body": body,
            "url": meta["URL"],
            "author": meta.get("AUTHOR", "staff"),
            "date": meta.get("DATE", ""),
            "dataUrl": data_url,
        },
    )
    page.wait_for_timeout(400)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    # clean previous run's pdf/png in out (keep dir)
    for p in OUT.glob("*"):
        if p.suffix.lower() in {".pdf", ".png", ".txt"}:
            p.unlink()

    httpd = start_server()
    results = {"ok": True, "checks": [], "files": [], "errors": []}

    def record(name, passed, detail=""):
        results["checks"].append({"name": name, "pass": bool(passed), "detail": detail})
        if not passed:
            results["ok"] = False
        print(("PASS" if passed else "FAIL") + f"  {name}" + (f" — {detail}" if detail else ""))

    from playwright.sync_api import sync_playwright

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=["--font-render-hinting=none"],
            )
            context = browser.new_context(viewport={"width": 1600, "height": 1100})
            page = context.new_page()
            page.goto(BASE + "/", wait_until="networkidle")
            wait_ready(page)
            record("app loads", page.title() == "Flyer Maker" or "Flyer" in page.title(), page.title())

            # --- FRSO fetch ---
            fetch_frso(page, FRSO_URL)
            title = page.evaluate("() => window.FlyerApp.getState().title")
            record("fetched FRSO statement", bool(title), title)

            # Half-sheet
            set_size(page, "half")
            ov = overflow_report(page)
            record(
                "FRSO half-sheet no overflow",
                not any(x["overflow"] for x in ov),
                json.dumps(ov),
            )
            half_pdf = OUT / "frso-half.pdf"
            print_pdf(page, half_pdf, *HALF_SIZE)
            info = pdf_info(half_pdf)
            record(
                "FRSO half PDF is 1 page, 11×8.5 in",
                info["pages"] == 1
                and close_enough(info["width_in"], 11)
                and close_enough(info["height_in"], 8.5),
                f"pages={info['pages']} size={info['width_in']:.3f}x{info['height_in']:.3f}in ({info['raw']})",
            )
            half_png = OUT / "frso-half.png"
            rasterize(half_pdf, half_png, 1000)
            record("FRSO half PNG written", half_png.exists(), str(half_png))

            # Poster
            set_size(page, "poster")
            ov = overflow_report(page)
            record(
                "FRSO poster no overflow",
                not any(x["overflow"] for x in ov),
                json.dumps(ov),
            )
            poster_pdf = OUT / "frso-poster.pdf"
            print_pdf(page, poster_pdf, *POSTER_SIZE)
            info = pdf_info(poster_pdf)
            record(
                "FRSO poster PDF is 1 page, 11×17 in",
                info["pages"] == 1
                and close_enough(info["width_in"], 11)
                and close_enough(info["height_in"], 17),
                f"pages={info['pages']} size={info['width_in']:.3f}x{info['height_in']:.3f}in ({info['raw']})",
            )
            poster_png = OUT / "frso-poster.png"
            rasterize(poster_pdf, poster_png, 1400)
            record("FRSO poster PNG written", poster_png.exists(), str(poster_png))

            # --- Fight Back! paste mode ---
            load_fbn(page)
            set_size(page, "half")
            fbn_title = page.evaluate("() => window.FlyerApp.getState().title")
            record("FBN paste loaded", "Batesville" in (fbn_title or ""), fbn_title)
            ov = overflow_report(page)
            record(
                "FBN half-sheet no overflow",
                not any(x["overflow"] for x in ov),
                json.dumps(ov),
            )
            fbn_pdf = OUT / "fbn-half.pdf"
            print_pdf(page, fbn_pdf, *HALF_SIZE)
            info = pdf_info(fbn_pdf)
            record(
                "FBN half PDF is 1 page, 11×8.5 in",
                info["pages"] == 1
                and close_enough(info["width_in"], 11)
                and close_enough(info["height_in"], 8.5),
                f"pages={info['pages']} size={info['width_in']:.3f}x{info['height_in']:.3f}in ({info['raw']})",
            )
            fbn_png = OUT / "fbn-half.png"
            rasterize(fbn_pdf, fbn_png, 1000)
            record("FBN half PNG written", fbn_png.exists(), str(fbn_png))

            # also a poster for FBN so we can visually compare if needed
            set_size(page, "poster")
            ov = overflow_report(page)
            record(
                "FBN poster no overflow",
                not any(x["overflow"] for x in ov),
                json.dumps(ov),
            )
            fbn_poster_pdf = OUT / "fbn-poster.pdf"
            print_pdf(page, fbn_poster_pdf, *POSTER_SIZE)
            info = pdf_info(fbn_poster_pdf)
            record(
                "FBN poster PDF is 1 page, 11×17 in",
                info["pages"] == 1
                and close_enough(info["width_in"], 11)
                and close_enough(info["height_in"], 17),
                f"pages={info['pages']} size={info['width_in']:.3f}x{info['height_in']:.3f}in ({info['raw']})",
            )
            fbn_poster_png = OUT / "fbn-poster.png"
            rasterize(fbn_poster_pdf, fbn_poster_png, 1400)

            browser.close()
    except Exception as e:
        results["ok"] = False
        results["errors"].append(repr(e))
        print("ERROR", repr(e), file=sys.stderr)
        import traceback
        traceback.print_exc()
    finally:
        httpd.shutdown()

    results["files"] = sorted(str(p) for p in OUT.iterdir() if p.is_file())
    (OUT / "test-results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    print("\nFiles:")
    for f in results["files"]:
        print(" ", f)
    if not results["ok"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
