#!/usr/bin/env python3
"""v5 booklet back-cover and sanitizer QA. Local only — does not publish."""
from __future__ import annotations

import json
import os
import re
import subprocess
import threading
import urllib.request
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

from playwright.sync_api import sync_playwright

APP = Path("/workspace/flyer-app")
OUT = Path("/workspace/flyer-app-qa/v5")
PORT = 8801
BASE = f"http://127.0.0.1:{PORT}"
OUT.mkdir(parents=True, exist_ok=True)

SAMPLE = (APP / "samples/fbn-batesville.txt").read_text(encoding="utf-8")
FBN = SAMPLE.split("IMAGE:", 1)[1].split("\n", 1)[1].strip() if "IMAGE:" in SAMPLE else SAMPLE
WORDS = FBN.split()


def n_words(n: int) -> str:
    reps = (n // len(WORDS)) + 1
    return " ".join((WORDS * reps)[:n])


def paras_from_words(n: int, width: int = 90) -> str:
    w = n_words(n).split()
    lines, cur, paras, buf = [], [], [], []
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
            paras.append(" ".join(buf))
            buf = []
    if buf:
        paras.append(" ".join(buf))
    return "\n\n".join(paras)


def http_get(url: str) -> bytes:
    req = urllib.request.Request(
        url, headers={"User-Agent": "Mozilla/5.0", "Origin": "https://redreader49.github.io"}
    )
    with urllib.request.urlopen(req, timeout=45) as r:
        return r.read()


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
    return {"pages": pages, "sizes": [(float(w), float(h)) for w, h in sizes]}


def close_enough(got, expected, tol=0.08):
    return abs(got - expected) <= tol


def letter_ok(sizes):
    notes = []
    for i, (w, h) in enumerate(sizes, 1):
        win, hin = w / 72.0, h / 72.0
        if not (close_enough(win, 11.0) and (close_enough(hin, 8.5) or 8.4 <= hin <= 8.52)):
            notes.append(f"page {i}: {win:.3f}x{hin:.3f}in")
    return not notes, notes


def fail(msg, failures):
    failures.append(msg)
    print("FAIL:", msg)


def expected_impose(n):
    out = []
    for i in range(n // 4):
        out.append(("front", n - 2 * i, 1 + 2 * i))
        out.append(("back", 2 + 2 * i, n - 1 - 2 * i))
    return out


def main():
    failures = []
    start_server()
    page_errors = []

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = browser.new_context(viewport={"width": 1280, "height": 900})
        page = ctx.new_page()
        page.on("pageerror", lambda e: page_errors.append(str(e)))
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
                "showQr": True,
            }
            page.evaluate("d => window.FlyerApp.loadManual(d)", {**base, **data})
            page.wait_for_timeout(400)
            return page.evaluate(
                """() => ({
                  layout: window.FlyerApp.getLayout(),
                  plan: window.FlyerApp.getPrintPlan(),
                  badge: document.getElementById('sides-badge').textContent,
                  back: (() => {
                    const leaf = document.querySelector('#print-root .booklet-leaf.back-cover');
                    if (!leaf) return null;
                    return {
                      text: leaf.innerText,
                      hasBanner: !!leaf.querySelector('.back-a-banner img'),
                      logo: (leaf.querySelector('.back-a-banner img') || {}).getAttribute?.('src') || '',
                      hasQr: !!leaf.querySelector('.back-a-qr-card svg'),
                      callout: (leaf.querySelector('.back-a-callout') || {}).textContent || '',
                      sub: (leaf.querySelector('.back-a-sub') || {}).textContent || '',
                      url: (leaf.querySelector('.back-a-url') || {}).textContent || '',
                      hasRunHead: !!leaf.querySelector('.run-head, .run-title, .back-title'),
                      hasArticleBody: !!leaf.querySelector('.flyer-body') && !!(leaf.querySelector('.flyer-body').textContent || '').trim(),
                    };
                  })(),
                  previewText: document.getElementById('sheet').innerText,
                  printText: document.getElementById('print-root').innerText,
                })"""
            )

        def save_pdf(name):
            pdf = OUT / f"{name}.pdf"
            page.pdf(path=str(pdf), prefer_css_page_size=True, print_background=True)
            info = pdf_info(pdf)
            subprocess.run(["pdftoppm", "-png", "-r", "120", str(pdf), str(OUT / name)], check=True)
            return info

        def check_back(info, brand, failures, label):
            back = info.get("back") or {}
            if not back:
                fail(f"{label}: no Option A back cover in print-root", failures)
                return
            if "read more" not in back.get("callout", "").lower():
                fail(f"{label}: callout should be READ MORE, got {back.get('callout')!r}", failures)
            if "share this story" not in back.get("sub", "").lower():
                fail(f"{label}: sub should be SHARE THIS STORY, got {back.get('sub')!r}", failures)
            if "get involved" in (back.get("text") or "").lower():
                fail(f"{label}: back cover still says GET INVOLVED", failures)
            if back.get("hasRunHead"):
                fail(f"{label}: back cover still has a running article title", failures)
            if back.get("hasArticleBody"):
                fail(f"{label}: article text spilled onto the back cover", failures)
            if not back.get("hasBanner") or not back.get("hasQr"):
                fail(f"{label}: missing banner or QR: {back}", failures)
            logo = back.get("logo") or ""
            if brand == "fbn" and "fbn-header-white" not in logo:
                fail(f"{label}: expected FBN white header, got {logo}", failures)
            if brand == "frso" and "frso-logo-white" not in logo:
                fail(f"{label}: expected FRSO white logo, got {logo}", failures)
            want = "FIGHTBACKNEWS.ORG" if brand == "fbn" else "FRSO.ORG/JOIN"
            if want not in (back.get("url") or "").upper().replace(" ", ""):
                fail(f"{label}: URL should be {want}, got {back.get('url')!r}", failures)
            blob = (info.get("printText") or "") + "\n" + (info.get("previewText") or "")
            if re.search(r"sharingbuttons|div\s+id\s*=", blob, re.I):
                fail(f"{label}: sharingbuttons/raw HTML leaked into booklet text", failures)

        # Short flyer
        info = load({
            "title": "Rally Saturday at the courthouse",
            "bodyText": "Join us this Saturday at 2pm on the courthouse steps. Bring a friend and a sign.\n\nWe will march together.",
            "kicker": "Fight Back! News",
            "brand": "fbn",
        })
        pinfo = save_pdf("short-flyer")
        print("short", info["layout"], "pdf", pinfo["pages"])
        if info["layout"]["mode"] != "flyer" or info["layout"]["sides"] != 1 or pinfo["pages"] != 1:
            fail(f"short flyer should be 1-page flyer, layout={info['layout']} pdf={pinfo['pages']}", failures)
        ok, notes = letter_ok(pinfo["sizes"])
        if not ok:
            fail(f"short PDF size {notes}", failures)

        # Medium 2-sided flyer — probe length
        medium_n = None
        for n in [180, 220, 260, 300, 320, 340, 360]:
            inf = load({
                "title": "Workers win after a week on strike",
                "bodyText": paras_from_words(n),
                "brand": "fbn",
                "kicker": "Fight Back! News",
            })
            lay = inf["layout"]
            print(f"  probe {n}w -> {lay['mode']} sides={lay['sides']}")
            if lay["mode"] == "flyer" and lay["sides"] == 2 and not lay["cutOff"]:
                medium_n = n
                break
        if medium_n is None:
            fail("could not find a 2-sided flyer length at 14pt", failures)
            medium_n = 220
        info = load({
            "title": "Workers win after a week on strike",
            "bodyText": paras_from_words(medium_n),
            "brand": "fbn",
            "kicker": "Fight Back! News",
        })
        pinfo = save_pdf("medium-flyer")
        print("medium", medium_n, info["layout"], "pdf", pinfo["pages"])
        if info["layout"]["mode"] != "flyer" or info["layout"]["sides"] != 2 or pinfo["pages"] != 2:
            fail(f"medium should be 2-page flyer, layout={info['layout']} pdf={pinfo['pages']}", failures)

        def booklet_case(name, brand, title, kicker, words=900):
            info = load({
                "title": title,
                "bodyText": paras_from_words(words),
                "brand": brand,
                "kicker": kicker,
                "bodySize": 14,
            })
            # If not 8 pages, try nearby lengths
            if info["layout"].get("bookletPages") != 8:
                for w in (700, 800, 1000, 1100, 1200, 1400):
                    trial = load({
                        "title": title,
                        "bodyText": paras_from_words(w),
                        "brand": brand,
                        "kicker": kicker,
                        "bodySize": 14,
                    })
                    print(f"  {name} probe {w}w -> pages={trial['layout'].get('bookletPages')}")
                    if trial["layout"].get("bookletPages") == 8:
                        info = trial
                        words = w
                        break
            pinfo = save_pdf(name)
            lay = info["layout"]
            plan = [(s["side"], int(s["left"]), int(s["right"])) for s in info["plan"]]
            print(name, "words", words, lay, "pdf", pinfo["pages"], "plan", plan)
            if lay["mode"] != "booklet":
                fail(f"{name} should be a booklet, got {lay}", failures)
            if lay["bookletPages"] != 8 or pinfo["pages"] != 4:
                fail(f"{name} should be 8-page/4-side booklet, pages={lay.get('bookletPages')} pdf={pinfo['pages']}", failures)
            if plan != expected_impose(8):
                fail(f"{name} imposition {plan} != {expected_impose(8)}", failures)
            ok, notes = letter_ok(pinfo["sizes"])
            if not ok:
                fail(f"{name} PDF size {notes}", failures)
            check_back(info, brand, failures, name)
            # Sheet 1 front is PDF page 1
            src = OUT / f"{name}-1.png"
            dest = OUT / f"{name}-sheet1-front.png"
            if src.exists():
                dest.write_bytes(src.read_bytes())
            else:
                fail(f"{name}: missing pdftoppm page 1 {src}", failures)
            return info

        booklet_case(
            "booklet-fbn",
            "fbn",
            "Batesville workers fight back against layoffs and take the struggle to the whole city",
            "Fight Back! News",
        )
        booklet_case(
            "booklet-frso",
            "frso",
            "FRSO accelerates the pace of building revolutionary organization",
            "FRSO Statement",
        )

        # Sanitizer: real Write.as post with sharingbuttons.io
        was = json.loads(http_get("https://write.as/api/collections/fightbacknews/posts?page=1").decode())
        post = was["data"]["posts"][0]
        raw = post.get("body") or ""
        if "sharingbuttons" not in raw:
            fail("expected first Write.as post to include sharingbuttons.io hook", failures)
        result = page.evaluate(
            """(body) => {
              const html = window.FlyerApp.markdownToHtml(body);
              const sanitized = window.FlyerApp.sanitize(html, true);
              const text = window.FlyerApp.htmlToPlain(sanitized);
              return { html: sanitized, text };
            }""",
            raw,
        )
        print("sanitizer fixture title:", post.get("title"))
        print("  text tail:", repr((result["text"] or "")[-180:]))
        if re.search(r"sharingbuttons|div\s+id\s*=|</div>", (result["text"] or "") + (result["html"] or ""), re.I):
            fail("live Write.as post still leaks sharingbuttons after sanitize", failures)
        else:
            print("  sanitizer OK")

        # Load that cleaned article as a booklet and confirm preview/print stay clean
        page.evaluate(
            """({title, html}) => window.FlyerApp.loadManual({
              brand: 'fbn', title, bodyHtml: html, bodySize: 14, pageSize: 'half', kicker: 'Fight Back! News'
            })""",
            {"title": post.get("title"), "html": result["html"]},
        )
        page.wait_for_timeout(400)
        live_text = page.evaluate("() => document.getElementById('sheet').innerText + '\\n' + document.getElementById('print-root').innerText")
        if re.search(r"sharingbuttons|div\s+id\s*=", live_text or "", re.I):
            fail("sharingbuttons leaked into live FBN booklet preview/print", failures)

        if page_errors:
            fail(f"page errors: {page_errors}", failures)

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
