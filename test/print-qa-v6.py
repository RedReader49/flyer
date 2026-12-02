#!/usr/bin/env python3
"""v6 print-margin spillover QA. Local only — does not publish.

Chromium's page.pdf margin option does not override @page { margin }, so
the honest iOS-margin simulation injects @page { margin: 0 | 0.25in | 0.5in }
and uses preferCSSPageSize=True. Playwright format/margin modes are also
run as requested.
"""
from __future__ import annotations

import os
import re
import subprocess
import threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

APP = Path("/workspace/flyer-app")
OUT = Path("/workspace/flyer-app-qa/v6")
PORT = 8802
BASE = f"http://127.0.0.1:{PORT}"
OUT.mkdir(parents=True, exist_ok=True)

SAMPLE = (APP / "samples/fbn-batesville.txt").read_text(encoding="utf-8")
FBN = SAMPLE.split("IMAGE:", 1)[1].split("\n", 1)[1].strip() if "IMAGE:" in SAMPLE else SAMPLE
WORDS = FBN.split()


def paras(n: int, width: int = 90) -> str:
    reps = (n // len(WORDS)) + 1
    w = (WORDS * reps)[:n]
    lines, cur, paras_, buf = [], [], [], []
    for word in w:
        cur.append(word)
        if len(" ".join(cur)) >= width:
            lines.append(" ".join(cur))
            cur = []
    if cur:
        lines.append(" ".join(cur))
    for i, line in enumerate(lines, 1):
        buf.append(line)
        if i % 4 == 0:
            paras_.append(" ".join(buf))
            buf = []
    if buf:
        paras_.append(" ".join(buf))
    return "\n\n".join(paras_)


def start_server():
    os.chdir(APP)

    class Quiet(SimpleHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

    httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Quiet)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()


def pdf_pages(path: Path) -> tuple[int, list[tuple[float, float]]]:
    r = subprocess.run(["pdfinfo", str(path)], capture_output=True, text=True, check=True)
    pages = int(re.search(r"Pages:\s+(\d+)", r.stdout).group(1))
    sizes = [(float(w), float(h)) for w, h in re.findall(r"Page\s+\d+\s+size:\s+([\d.]+)\s+x\s+([\d.]+)", r.stdout)]
    return pages, sizes


def analyze(png: Path) -> dict:
    im = Image.open(png).convert("RGB")
    arr = np.array(im)
    h, w, _ = arr.shape
    ink = np.any(arr != 255, axis=2)
    if not ink.any():
        return {"blank": True, "dim": (w, h), "ink": 0, "bbox": None, "slice": False, "bottom_ok": False}
    ys, xs = np.where(ink)
    bbox = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))
    bw, bh = bbox[2] - bbox[0] + 1, bbox[3] - bbox[1] + 1
    # A spillover slice is a short strip of ink (under ~1.2in at 110 dpi ≈ 132px)
    slice_page = bh < 140
    # Content should reach near the bottom of its own ink box; also the ink
    # box itself should occupy most of the scaled 7.5in area (7.5in*110=825)
    # when margins are 0, or sit inside 0.5in (55px) when margins are 0.5in.
    bottom_band = arr[max(0, bbox[3] - 40) : bbox[3] + 1, bbox[0] : bbox[2] + 1]
    bottom_ink = bool(np.any(bottom_band != 255))
    return {
        "blank": False,
        "dim": (w, h),
        "ink": int(ink.sum()),
        "bbox": bbox,
        "bh": bh,
        "bw": bw,
        "slice": slice_page,
        "bottom_ok": bottom_ink and not slice_page,
    }


CASES = {
    "short": dict(
        expect=1,
        data=dict(
            title="Rally Saturday at the courthouse",
            bodyText="Join us this Saturday at 2pm on the courthouse steps.\n\nWe will march together.",
            brand="fbn",
            kicker="Fight Back! News",
        ),
    ),
    "medium": dict(
        expect=2,
        data=dict(
            title="Workers win after a week on strike",
            bodyText=paras(180),
            brand="fbn",
            kicker="Fight Back! News",
        ),
    ),
    "booklet4": dict(
        expect=2,
        data=dict(
            title="Rally Saturday at the courthouse",
            bodyText="Join us this Saturday at 2pm on the courthouse steps.\n\nWe will march together.",
            brand="fbn",
            kicker="Fight Back! News",
            forceBooklet=True,
        ),
    ),
    "booklet8": dict(
        expect=4,
        data=dict(
            title="Batesville workers fight back against layoffs and take the struggle to the whole city",
            bodyText=paras(900),
            brand="fbn",
            kicker="Fight Back! News",
        ),
    ),
}

# Honest margin simulation: inject @page margin, preferCSSPageSize true.
PAGE_MARGINS = {
    "css0": "0",
    "m025": "0.25in",
    "m050": "0.5in",
}

# As requested in the brief, also exercise Playwright's margin API.
PW_MODES = {
    "pw0": dict(prefer_css_page_size=True, print_background=True),
    "pw025": dict(
        prefer_css_page_size=False,
        format="Letter",
        landscape=True,
        margin={"top": "0.25in", "right": "0.25in", "bottom": "0.25in", "left": "0.25in"},
        print_background=True,
    ),
    "pw050": dict(
        prefer_css_page_size=False,
        format="Letter",
        landscape=True,
        margin={"top": "0.5in", "right": "0.5in", "bottom": "0.5in", "left": "0.5in"},
        print_background=True,
    ),
}

VIEWPORTS = {
    "desktop": {"width": 1280, "height": 800},
    "mobile": {"width": 390, "height": 844},
}


def fail(msg, failures):
    failures.append(msg)
    print("FAIL:", msg)


def main():
    # clear previous blank renders
    for p in OUT.glob("*"):
        if p.suffix in {".png", ".pdf", ".txt"}:
            p.unlink()

    failures = []
    start_server()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        for vp_name, vp in VIEWPORTS.items():
            ctx = browser.new_context(viewport=vp)
            page = ctx.new_page()
            errs = []
            page.on("pageerror", lambda e: errs.append(str(e)))
            page.goto(BASE + "/", wait_until="networkidle")
            page.wait_for_timeout(300)

            for case_name, case in CASES.items():
                page.evaluate(
                    "d => window.FlyerApp.loadManual(d)",
                    {
                        "rotateBack": False,
                        "forceBooklet": False,
                        "pageSize": "half",
                        "images": [],
                        "bodySize": 14,
                        **case["data"],
                    },
                )
                page.wait_for_timeout(400)
                lay = page.evaluate("() => window.FlyerApp.getLayout()")
                print(f"  layout {vp_name}/{case_name}:", lay)

                for mode_name, margin in PAGE_MARGINS.items():
                    page.evaluate(
                        """m => {
                          const el = document.getElementById('page-style');
                          el.textContent = `@page { size: 11in 8.5in; margin: ${m}; }`;
                        }""",
                        margin,
                    )
                    slug = f"{vp_name}-{case_name}-{mode_name}"
                    pdf = OUT / f"{slug}.pdf"
                    page.pdf(path=str(pdf), prefer_css_page_size=True, print_background=True)
                    n, sizes = pdf_pages(pdf)
                    subprocess.run(["pdftoppm", "-png", "-r", "110", str(pdf), str(OUT / slug)], check=True)
                    pngs = sorted(OUT.glob(f"{slug}-*.png"))
                    notes = []
                    for i, png in enumerate(pngs, 1):
                        a = analyze(png)
                        notes.append(a)
                        if a["blank"]:
                            fail(f"{slug} page {i} is blank", failures)
                        elif a["slice"]:
                            fail(f"{slug} page {i} looks like a spillover slice (ink height {a['bh']}px)", failures)
                        elif not a["bottom_ok"]:
                            fail(f"{slug} page {i} missing ink at bottom of content bbox {a['bbox']}", failures)
                    print(f"{slug}: {n} pages (expect {case['expect']}) sizes={sizes} "
                          f"bboxes={[x.get('bbox') for x in notes]}")
                    if n != case["expect"]:
                        fail(f"{slug}: got {n} PDF pages, expected {case['expect']}", failures)
                    if errs:
                        fail(f"{slug}: page errors {errs}", failures)
                        errs.clear()

                # Restore the app's shipped @page rule, then run Playwright modes.
                page.evaluate(
                    """() => {
                      const el = document.getElementById('page-style');
                      el.textContent = '@page { size: 11in 8.5in; margin: 0.5in; }';
                    }"""
                )
                for mode_name, pdf_opts in PW_MODES.items():
                    slug = f"{vp_name}-{case_name}-{mode_name}"
                    pdf = OUT / f"{slug}.pdf"
                    page.pdf(path=str(pdf), **pdf_opts)
                    n, sizes = pdf_pages(pdf)
                    subprocess.run(["pdftoppm", "-png", "-r", "110", str(pdf), str(OUT / slug)], check=True)
                    pngs = sorted(OUT.glob(f"{slug}-*.png"))
                    for i, png in enumerate(pngs, 1):
                        a = analyze(png)
                        if a["blank"]:
                            fail(f"{slug} page {i} is blank", failures)
                        elif a["slice"]:
                            fail(f"{slug} page {i} looks like a spillover slice (ink height {a['bh']}px)", failures)
                    print(f"{slug}: {n} pages (expect {case['expect']}) sizes={sizes}")
                    if n != case["expect"]:
                        fail(f"{slug}: got {n} PDF pages, expected {case['expect']}", failures)

            overflow = page.evaluate("() => document.documentElement.scrollWidth > window.innerWidth + 2")
            if overflow:
                sw, iw = page.evaluate("() => [document.documentElement.scrollWidth, window.innerWidth]")
                fail(f"{vp_name} horizontal overflow {sw}>{iw}", failures)
            ctx.close()
        browser.close()

    (OUT / "RESULTS.txt").write_text(("PASS\n" if not failures else "FAIL\n") + "\n".join(failures) + "\n")
    print("==== RESULTS ====")
    if failures:
        print("FAILED", len(failures))
        for f in failures:
            print(" -", f)
        return 1
    print("All checks passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
