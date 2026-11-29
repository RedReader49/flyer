# Flyer Maker

A print flyer maker for FRSO statements and Fight Back! News articles.

Run it on your computer. Nothing is uploaded from the app itself. The only network call is fetching a frso.org article you ask for.

## Open it

```bash
./serve.sh
```

Then open [http://127.0.0.1:8765/](http://127.0.0.1:8765/) in the browser.

Or: `python3 -m http.server 8765 --bind 127.0.0.1`

## Use

1. Choose **FRSO** or **Fight Back! News**.
2. Choose **8.5×11** (landscape Letter, two identical 5.5×8.5 half-sheets) or **11×17** (one portrait poster).
3. For an FRSO statement, paste the frso.org URL and click **Fetch**. For Fight Back! News (or anything else), paste the title and body and optionally upload a photo.
4. Adjust headline and body size, hide photos or link URLs, add a contact/event line, and choose whether the QR code points at the join/site URL or the article.
5. Click **Print / Save as PDF**. In the print dialog, enable background graphics if your browser has that checkbox, and set the paper size to match (Letter landscape, or Tabloid 11×17).

The body type shrinks automatically if the text would overflow. A warning appears if it still doesn’t fit.

Some FRSO featured images already have the headline designed into the artwork. If you see the title twice, uncheck **Print the headline on the photo** — the photo stays, and the headline sits underneath it.

## Tests and previews

```bash
python3 test/print-test.py
```

PDFs and PNG previews are written to `out/`.
