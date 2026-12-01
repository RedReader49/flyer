# Flyer Maker

A print flyer maker for FRSO statements and Fight Back! News articles.

**Open it in your browser:** [https://redreader49.github.io/flyer/](https://redreader49.github.io/flyer/)

Nothing is uploaded from the app. The only network call is fetching a frso.org article you ask for, along with photos on that article.

## How to use it

1. Choose **FRSO** or **Fight Back! News**.
2. Choose **8.5×11** (landscape Letter, two identical 5.5×8.5 half-sheets) or **11×17** (one portrait poster).
3. For an FRSO statement, paste the frso.org URL and click **Fetch**. Fight Back! News can’t be fetched automatically — paste the title and body, and optionally upload a photo.
4. Adjust **Headline size** and **Body size** if you want. Body text is Lora Bold, 14 pt by default, for easy reading. Under **Images**, uncheck a photo to hide it. Under **Footer**, you can hide link URLs, show or hide the QR code, choose whether the QR points at the **Join / site URL** or **This article**, and add an optional **Contact or event line**.
5. Click **Print / Save as PDF** (or press Ctrl/Cmd+P; it prints the same pages). In the print dialog, turn on background graphics if you see that checkbox, and set the paper size to match (Letter landscape for 8.5×11, or Tabloid 11×17). A computer is the more reliable way to get a correctly sized PDF; a phone’s print or share sheet varies by browser.

**Front and back.** If the text doesn’t fit on the front half-sheet, the rest flows onto a **Back** side automatically. The preview shows both sides and a badge says whether it is **1 page · single-sided** or **2 pages · double-sided**. Short flyers print as exactly one page. For two pages, print double-sided and **flip on the short edge** (Letter, landscape), then cut on the dashed line: each half-sheet has the front on one side and the back on the other. If your printer puts the backs upside down, tick **turn the back page 180°**.

If the text is still too long, the body shrinks (never below 12 pt) to fit the front and back. A warning appears if it was shrunk, or if text is still cut off (about 550 words fit at 12 pt).

Some FRSO featured images already have the headline designed into the artwork. If you see the title twice, uncheck **Print the headline on the photo** — the photo stays, and the headline sits underneath it.

FRSO’s public site does not include authors, so **Fetch** will not add a byline. You can type an author or date in **Author / date** and check **Show author / date on the flyer** if you want one to appear.

## Run it on your computer

You can also run a local copy:

```bash
./serve.sh
```

Then open [http://127.0.0.1:8765/](http://127.0.0.1:8765/) in the browser.
