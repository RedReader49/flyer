#!/usr/bin/env python3
"""v4 print and picker QA. Local only — does not publish anything."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

from playwright.sync_api import sync_playwright

APP = Path("/workspace/flyer-app")
OUT = Path("/workspace/flyer-app-qa/v4")
PORT = 8797
BASE = f"http://127.0.0.1:{PORT}"

OUT.mkdir(parents=True, exist_ok=True)

SAMPLE = (APP / "samples/fbn-batesville.txt").read_text(encoding="utf-8")
if "IMAGE:" in SAMPLE:
    FBN = SAMPLE.split("IMAGE:", 1)[1].split("\n", 1)[1].strip()
else:
    FBN = SAMPLE
WORDS = FBN.split()


def n_words(n: int) -> str:
    if n <= 0:
        return ""
    reps = (n // len(WORDS)) + 1
    return " ".join((WORDS * reps)[:n])


def paras_from_words(n: int, width: int = 90) -> str:
    w = n_words(n).split()
    lines, cur = [], []
    for word in w:
        cur.append(word)
        if len(" ".join(cur)) >= width:
            lines.append(" ".join(cur))
            cur = []
    if cur:
        lines.append(" ".join(cur))
    # group into ~4-line paragraphs
    paras, buf = [], []
    for i, line in enumerate(lines, 1):
        buf.append(line)
        if i % 4 == 0:
            paras.append(" ".join(buf))
            buf = []
    if buf:
        paras.append(" ".join(buf))
    return "\n\n".join(paras)


def start_server():
    os.chdir(APP)

    class Quiet(SimpleHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

    httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Quiet)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def pdf_info(path: Path) -> dict:
    r = subprocess.run(["pdfinfo", "-f", "1", "-l", "99", str(path)], capture_output=True, text=True, check=True)
    pages = int(re.search(r"Pages:\s+(\d+)", r.stdout).group(1))
    sizes = re.findall(r"Page\s+\d+\s+size:\s+([\d.]+)\s+x\s+([\d.]+)", r.stdout)
    return {"pages": pages, "sizes": [(float(w), float(h)) for w, h in sizes], "raw": r.stdout}


def close_enough(got, expected, tol=0.08):
    return abs(got - expected) <= tol


def rasterize(pdf: Path, prefix: Path):
    subprocess.run(["pdftoppm", "-png", "-r", "110", str(pdf), str(prefix)], check=True)
    return sorted(prefix.parent.glob(prefix.name + "-*.png")) + sorted(prefix.parent.glob(prefix.name + ".png"))


def letter_landscape(sizes):
    # 11 x 8.5 in = 792 x 612 pt; height may be 1px short
    ok = True
    notes = []
    for i, (w, h) in enumerate(sizes, 1):
        win, hin = w / 72.0, h / 72.0
        if not (close_enough(win, 11.0) and (close_enough(hin, 8.5) or (8.4 <= hin <= 8.52))):
            ok = False
            notes.append(f"page {i}: {win:.3f}x{hin:.3f}in")
    return ok, notes


def fail(msg, failures):
    failures.append(msg)
    print("FAIL:", msg)


def main():
    failures = []
    start_server()
    page_errors = []
    console_errors = []

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = browser.new_context(viewport={"width": 1280, "height": 900})
        page = ctx.new_page()
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("console", lambda m: console_errors.append(f"{m.type}: {m.text}") if m.type == "error" else None)
        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_timeout(400)

        def load(data):
            base = {
                "rotateBack": False,
                "forceBooklet": False,
                "pageSize": "half",
                "images": [],
                "bodySize": 14,
                "showByline": False,
            }
            page.evaluate("d => window.FlyerApp.loadManual(d)", {**base, **data})
            page.wait_for_timeout(250)
            # allow fit + fonts
            page.evaluate("() => window.FlyerApp.waitForAssets().then(() => { window.FlyerApp.autoFit(); window.FlyerApp.sizePreview(); })")
            page.wait_for_timeout(200)
            return page.evaluate("() => ({ layout: window.FlyerApp.getLayout(), plan: window.FlyerApp.getPrintPlan(), badge: document.getElementById('sides-badge').textContent, tip: document.getElementById('print-tip').textContent })")

        def save_pdf(name):
            pdf = OUT / f"{name}.pdf"
            page.pdf(path=str(pdf), prefer_css_page_size=True, print_background=True)
            info = pdf_info(pdf)
            pngs = rasterize(pdf, OUT / name)
            return pdf, info, pngs

        def shot(name):
            path = OUT / f"{name}.png"
            page.screenshot(path=str(path), full_page=True)
            return path

        # --- Short flyer ---
        info = load({
            "title": "Rally Saturday at the courthouse",
            "bodyText": "Join us this Saturday at 2pm on the courthouse steps. Bring a friend and a sign.\n\nWe will march together.",
            "kicker": "Fight Back! News",
            "brand": "fbn",
        })
        shot("ui-short-desktop")
        pdf, pinfo, pngs = save_pdf("short-flyer")
        print("short", info["layout"], "pdf pages", pinfo["pages"], "badge", info["badge"])
        if info["layout"]["mode"] != "flyer":
            fail(f"short should be flyer, got {info['layout']}", failures)
        if info["layout"]["sides"] != 1:
            fail(f"short should be 1 side, got {info['layout']}", failures)
        if pinfo["pages"] != 1:
            fail(f"short PDF should be 1 page, got {pinfo['pages']}", failures)
        ok, notes = letter_landscape(pinfo["sizes"])
        if not ok:
            fail(f"short PDF size {notes}", failures)
        if "cut" not in (info["tip"] or "").lower() and "Cut" not in (info["tip"] or ""):
            # tip says cut on the dashed line
            fail(f"short tip should mention cut: {info['tip']!r}", failures)

        # Probe medium length that stays 2-sided at 14pt
        medium_n = None
        for n in [180, 220, 260, 300, 320, 340, 360, 380, 400, 420]:
            inf = load({
                "title": "Workers win after a week on strike",
                "bodyText": paras_from_words(n),
                "kicker": "Fight Back! News",
                "brand": "fbn",
                "bodySize": 14,
            })
            lay = inf["layout"]
            print(f"  probe {n}w -> mode={lay['mode']} sides={lay['sides']} pages={lay.get('bookletPages')} cutoff={lay['cutOff']}")
            if lay["mode"] == "flyer" and lay["sides"] == 2 and not lay["cutOff"]:
                medium_n = n
                break
        if medium_n is None:
            fail("could not find a word count that stays a 2-sided flyer at 14pt", failures)
            medium_n = 260
        info = load({
            "title": "Workers win after a week on strike",
            "bodyText": paras_from_words(medium_n),
            "kicker": "Fight Back! News",
            "brand": "fbn",
        })
        shot("ui-medium-desktop")
        pdf, pinfo, pngs = save_pdf("medium-flyer")
        print("medium", medium_n, "w", info["layout"], "pdf pages", pinfo["pages"])
        if info["layout"]["mode"] != "flyer" or info["layout"]["sides"] != 2:
            fail(f"medium should be 2-side flyer, got {info['layout']}", failures)
        if pinfo["pages"] != 2:
            fail(f"medium PDF should be 2 pages, got {pinfo['pages']}", failures)
        ok, notes = letter_landscape(pinfo["sizes"])
        if not ok:
            fail(f"medium PDF size {notes}", failures)

        # --- Long article ~900 words -> booklet ---
        info = load({
            "title": "Batesville workers fight back against layoffs and take the struggle to the whole city",
            "bodyText": paras_from_words(900),
            "kicker": "Fight Back! News",
            "brand": "fbn",
            "bodySize": 14,
        })
        shot("ui-booklet-reading-order")
        pdf, pinfo, pngs = save_pdf("long-booklet")
        plan = info["plan"]
        lay = info["layout"]
        print("long900", lay, "pdf pages", pinfo["pages"], "plan", plan, "badge", info["badge"])
        if lay["mode"] != "booklet":
            fail(f"900-word article should auto-switch to booklet, got {lay}", failures)
        if lay["bookletPages"] not in (4, 8, 12, 16):
            fail(f"booklet pages not multiple of 4: {lay}", failures)
        expected_pdf = lay["bookletPages"] // 2  # 2 sides per sheet, each side is one PDF page
        if pinfo["pages"] != expected_pdf:
            fail(f"booklet PDF should have {expected_pdf} physical sides, got {pinfo['pages']}", failures)
        ok, notes = letter_landscape(pinfo["sizes"])
        if not ok:
            fail(f"booklet PDF size {notes}", failures)
        # exact imposition
        n = lay["bookletPages"]
        expected = []
        for i in range(n // 4):
            expected.append(("front", n - 2 * i, 1 + 2 * i, False))
            expected.append(("back", 2 + 2 * i, n - 1 - 2 * i, False))
        got = []
        for s in plan:
            left = int(s["left"] or (s["pages"][0] if s["pages"] else 0))
            right = int(s["right"] or (s["pages"][1] if len(s["pages"]) > 1 else 0))
            got.append((s["side"], left, right, bool(s["rotate"])))
        if got != expected:
            fail(f"imposition mismatch for {n}-page booklet.\n  expected {expected}\n  got      {got}", failures)
        else:
            print("imposition OK:", got)
        if "booklet" not in (info["badge"] or "").lower():
            fail(f"badge should say booklet: {info['badge']!r}", failures)
        if "staple" not in (info["tip"] or "").lower() or "fold" not in (info["tip"] or "").lower():
            fail(f"booklet tip should mention fold/staple: {info['tip']!r}", failures)
        # back cover Join/QR: last logical page is n, should appear as left of first sheet front when n=8 ([8|1])
        # Check DOM of print-root: leaf n has join-box
        has_join = page.evaluate(
            """n => {
              const leaf = document.querySelector('#print-root .booklet-leaf[data-booklet-page="'+n+'"]');
              return !!(leaf && leaf.querySelector('.join-box'));
            }""",
            n,
        )
        if not has_join:
            fail("back cover (last booklet page) is missing the Join/QR box in print-root", failures)
        # cover should not have join-box
        cover_join = page.evaluate(
            """() => !!(document.querySelector('#print-root .booklet-leaf[data-booklet-page="1"] .join-box'))"""
        )
        if cover_join:
            fail("cover (page 1) should not have Join/QR", failures)
        # preview is reading order
        preview_order = page.evaluate(
            """() => [...document.querySelectorAll('#sheet .booklet-leaf')].map(el => el.getAttribute('data-booklet-page'))"""
        )
        if preview_order != [str(i) for i in range(1, n + 1)]:
            fail(f"preview not in reading order: {preview_order}", failures)

        # 180° rotation on physical backs only
        info_rot = load({
            "title": "Batesville workers fight back against layoffs and take the struggle to the whole city",
            "bodyText": paras_from_words(900),
            "kicker": "Fight Back! News",
            "brand": "fbn",
            "bodySize": 14,
            "rotateBack": True,
        })
        pdf, pinfo, pngs = save_pdf("long-booklet-rotated")
        shot("ui-booklet-rotated-preview")
        plan = info_rot["plan"]
        rot_ok = True
        for s in plan:
            should = s["side"] == "back"
            if bool(s["rotate"]) != should:
                rot_ok = False
                fail(f"rotate flag wrong on sheet {s}: expected rotate={should}", failures)
        if rot_ok:
            print("rotation OK:", [(s["side"], s["rotate"]) for s in plan])
        # preview pages must not be rotated
        preview_rot = page.evaluate(
            """() => [...document.querySelectorAll('#sheet .sheet-page.rot')].length"""
        )
        if preview_rot:
            fail(f"preview should not rotate booklet pages, found {preview_rot} .rot", failures)

        # Also 1200 words to see 8-page if 900 was 4
        info1200 = load({
            "title": "A long report from the picket line",
            "bodyText": paras_from_words(1200),
            "brand": "fbn",
            "bodySize": 14,
        })
        pdf, pinfo, pngs = save_pdf("long-1200-booklet")
        print("long1200", info1200["layout"], "pdf", pinfo["pages"], "plan", info1200["plan"])
        if info1200["layout"]["mode"] != "booklet":
            fail(f"1200-word should be booklet, got {info1200['layout']}", failures)
        n = info1200["layout"]["bookletPages"]
        expected_pdf = n // 2
        if pinfo["pages"] != expected_pdf:
            fail(f"1200-word PDF pages {pinfo['pages']} != {expected_pdf}", failures)
        got = [(s["side"], int(s["left"]), int(s["right"])) for s in info1200["plan"]]
        expected = []
        for i in range(n // 4):
            expected.append(("front", n - 2 * i, 1 + 2 * i))
            expected.append(("back", 2 + 2 * i, n - 1 - 2 * i))
        if got != expected:
            fail(f"1200-word imposition {got} != {expected}", failures)

        # --- Force booklet on a short article: 4 pages, 2 PDF sides, [4|1] [2|3] ---
        info = load({
            "title": "Rally Saturday at the courthouse",
            "bodyText": "Join us this Saturday at 2pm on the courthouse steps. Bring a friend and a sign.\n\nWe will march together.",
            "kicker": "Fight Back! News",
            "brand": "fbn",
            "forceBooklet": True,
        })
        shot("ui-force-booklet")
        pdf, pinfo, pngs = save_pdf("force-booklet-short")
        print("force short", info["layout"], "pdf", pinfo["pages"], "plan", info["plan"])
        if info["layout"]["mode"] != "booklet" or info["layout"]["bookletPages"] != 4:
            fail(f"force booklet short should be 4-page booklet, got {info['layout']}", failures)
        if pinfo["pages"] != 2:
            fail(f"force booklet short PDF should be 2 pages, got {pinfo['pages']}", failures)
        got = [(s["side"], int(s["left"]), int(s["right"]), bool(s["rotate"])) for s in info["plan"]]
        expected = [("front", 4, 1, False), ("back", 2, 3, False)]
        if got != expected:
            fail(f"force booklet imposition {got} != {expected}", failures)
        else:
            print("force booklet imposition OK")
        has_join = page.evaluate(
            """() => !!(document.querySelector('#print-root .booklet-leaf[data-booklet-page="4"] .join-box'))"""
        )
        if not has_join:
            fail("force-booklet back cover missing Join/QR", failures)

        # Too long -> 16 pages + cutoff warning (optional, don't fail the whole suite if word count is shy)
        info = load({
            "title": "A very long collection of reports",
            "bodyText": paras_from_words(6000),
            "brand": "fbn",
            "bodySize": 14,
        })
        pdf, pinfo, pngs = save_pdf("too-long-booklet")
        print("too-long", info["layout"], "pdf", pinfo["pages"])
        if info["layout"]["mode"] == "booklet" and info["layout"]["bookletPages"] == 16:
            if pinfo["pages"] != 8:
                fail(f"16-page booklet PDF should be 8 sides, got {pinfo['pages']}", failures)
            if not info["layout"]["cutOff"]:
                print("NOTE: 6000 words still fit in 16 pages; cutoff not triggered")
        # confirm-before-print is a window.confirm on the button; we only check layout.cutOff flag here

        # Poster still 1 page (shrink allowed)
        info = load({
            "title": "Batesville workers fight back",
            "bodyText": paras_from_words(900),
            "brand": "fbn",
            "pageSize": "poster",
        })
        pdf, pinfo, pngs = save_pdf("poster")
        print("poster", info["layout"], "pdf", pinfo["pages"], pinfo["sizes"])
        if info["layout"]["mode"] != "poster":
            fail(f"poster mode expected, got {info['layout']}", failures)
        if pinfo["pages"] != 1:
            fail(f"poster should be 1 PDF page, got {pinfo['pages']}", failures)

        # --- Live pickers ---
        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_timeout(500)
        # FRSO is default tab and should auto-load
        try:
            page.wait_for_selector("#picker-list .picker-item", timeout=20000)
        except Exception as e:
            fail(f"FRSO picker did not load items: {e}", failures)
        frso_count = page.locator("#picker-list .picker-item").count()
        print("FRSO picker items:", frso_count)
        if frso_count < 1:
            fail("FRSO picker is empty", failures)
        else:
            first_title = page.locator("#picker-list .picker-item .picker-title").first.inner_text()
            page.locator("#picker-list .picker-item").first.click()
            page.wait_for_timeout(800)
            state = page.evaluate("() => ({ brand: window.FlyerApp.getState().brand, title: window.FlyerApp.getState().title, hasHtml: !!window.FlyerApp.getState().bodyHtml, url: window.FlyerApp.getState().articleUrl, layout: window.FlyerApp.getLayout() })")
            print("FRSO selected:", state)
            if state["brand"] != "frso":
                fail(f"FRSO select should set brand frso, got {state}", failures)
            if not state["title"] or first_title.strip() not in state["title"]:
                # titles should match (allow entity decode differences)
                if not state["title"]:
                    fail(f"FRSO select did not fill title, state={state}, list title={first_title!r}", failures)
            if not state["hasHtml"]:
                fail("FRSO select did not fill body HTML", failures)
            if not (state["url"] or "").startswith("https://frso.org/"):
                fail(f"FRSO URL not set: {state['url']!r}", failures)
            shot("ui-picker-frso-loaded")
        # Filter box
        page.fill("#picker-search", "zzzzzz-no-match-xxx")
        page.wait_for_timeout(200)
        empty_msg = page.locator("#picker-list").inner_text()
        if "match" not in empty_msg.lower() and page.locator("#picker-list .picker-item").count() != 0:
            fail(f"FRSO filter should hide items, got {empty_msg!r}", failures)
        page.fill("#picker-search", "")
        page.wait_for_timeout(200)

        # FBN tab
        page.click("#picker-tab-fbn")
        try:
            page.wait_for_selector("#picker-list .picker-item", timeout=20000)
        except Exception as e:
            fail(f"FBN picker did not load items: {e}", failures)
        fbn_count = page.locator("#picker-list .picker-item").count()
        print("FBN picker items (page 1):", fbn_count)
        if fbn_count < 10:
            fail(f"FBN picker expected ~20 items, got {fbn_count}", failures)
        more_visible = page.locator("#picker-more").is_visible()
        print("Load more visible:", more_visible)
        if more_visible:
            page.click("#picker-more")
            page.wait_for_timeout(4000)
            fbn_count2 = page.locator("#picker-list .picker-item").count()
            print("FBN picker after load more:", fbn_count2)
            if fbn_count2 <= fbn_count:
                fail(f"Load more did not add items ({fbn_count} -> {fbn_count2})", failures)
        fbn_title = page.locator("#picker-list .picker-item .picker-title").first.inner_text()
        page.locator("#picker-list .picker-item").first.click()
        page.wait_for_timeout(800)
        state = page.evaluate("() => ({ brand: window.FlyerApp.getState().brand, title: window.FlyerApp.getState().title, hasHtml: !!window.FlyerApp.getState().bodyHtml, url: window.FlyerApp.getState().articleUrl, images: window.FlyerApp.getState().images.length, layout: window.FlyerApp.getLayout() })")
        print("FBN selected:", state)
        if state["brand"] != "fbn":
            fail(f"FBN select should set brand fbn, got {state}", failures)
        if not state["title"]:
            fail(f"FBN select did not fill title, list={fbn_title!r}", failures)
        if not state["hasHtml"]:
            fail("FBN select did not fill body HTML", failures)
        if not (state["url"] or "").startswith("https://fightbacknews.org"):
            fail(f"FBN URL not set: {state['url']!r}", failures)
        shot("ui-picker-fbn-loaded")

        # Body should not contain the WP username charlie anywhere in the preview
        charlie = page.evaluate("() => document.getElementById('sheet').innerText.includes('charlie')")
        if charlie:
            fail("preview contains 'charlie' (internal author must never print)", failures)

        # Desktop overflow
        overflow_desktop = page.evaluate("() => document.documentElement.scrollWidth > window.innerWidth + 2")
        if overflow_desktop:
            sw, iw = page.evaluate("() => [document.documentElement.scrollWidth, window.innerWidth]")
            fail(f"desktop horizontal overflow: scrollWidth={sw} innerWidth={iw}", failures)
        shot("ui-desktop-smoke")

        # Mobile viewport
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(400)
        page.evaluate("() => window.FlyerApp.sizePreview()")
        page.wait_for_timeout(200)
        overflow_mobile = page.evaluate("() => document.documentElement.scrollWidth > window.innerWidth + 2")
        sw, iw = page.evaluate("() => [document.documentElement.scrollWidth, window.innerWidth]")
        print("mobile overflow check", sw, iw)
        if overflow_mobile:
            fail(f"mobile horizontal overflow: scrollWidth={sw} innerWidth={iw}", failures)
        shot("ui-mobile-smoke")

        # Page errors
        print("page errors:", page_errors)
        print("console errors:", console_errors)
        if page_errors:
            fail(f"page errors: {page_errors}", failures)

        browser.close()

    # Write a short results file
    result = {"failures": failures}
    (OUT / "RESULTS.txt").write_text(
        ("PASS\n" if not failures else "FAIL\n") + "\n".join(failures) + "\n"
    )
    print("==== RESULTS ====")
    if failures:
        print("FAILED", len(failures), "checks")
        for f in failures:
            print(" -", f)
        return 1
    print("All checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
