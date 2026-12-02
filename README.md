# Flyer Maker

A print flyer maker for FRSO statements and Fight Back! News articles.

**Open it in your browser:** [https://redreader49.github.io/flyer/](https://redreader49.github.io/flyer/)

Nothing is uploaded from the app. Network calls happen only when you pull an article from Fight Back! News or frso.org, or load a photo from one of those articles.

## How to use it

1. Choose **FRSO** or **Fight Back! News**.
2. Choose **8.5×11** (landscape Letter: a half-sheet flyer, or a folded booklet if the text is long) or **11×17** (one portrait poster).
3. Under **Pull an article**, open **Fight Back! News** or **FRSO.org** and pick a story. Fight Back! News loads the latest 20 right away and can load more, up to 100. FRSO shows recent posts in English and Spanish; you can filter the list by title. You can also paste an frso.org or fightbacknews.org URL and click **Fetch**, or paste the title and body and optionally upload a photo.
4. Adjust **Headline size** and **Body size** if you want. Body text is Lora Bold, 14 pt by default, for easy reading. Under **Images**, uncheck a photo to hide it. Under **Footer**, you can hide link URLs, show or hide the QR code, choose whether the QR points at the **Join / site URL** or **This article**, and add an optional **Contact or event line**.
5. Click **Print / Save as PDF** (or press Ctrl/Cmd+P; it prints the same pages). In the print dialog, turn on background graphics if you see that checkbox, and set the paper size to match (Letter landscape for 8.5×11, or Tabloid 11×17). A computer is the more reliable way to get a correctly sized PDF. On a phone, choose **Letter** paper and **landscape**, and turn off headers and footers if you see them; the flyer shrinks to fit the printer’s margins so it stays on the right number of pages.

**Half-sheet flyers.** If the text fits on one or two sides at the body size you picked, you get a flyer: two identical 5.5×8.5 copies on each Letter landscape sheet, with a dashed cut line. A short flyer prints as exactly one page. A two-sided flyer prints as exactly two pages. Print two-sided flyers double-sided and **flip on the short edge**, then cut on the dashed line. If your printer puts the backs upside down, tick **turn the back page 180°**.

**Folded booklet.** If the text does not fit on the front and back of a half-sheet at the body size you picked, the app switches to a saddle-stitch booklet (or tick **Force booklet** to do this even for short text). Booklet pages are 5.5×8.5, grouped into 4, 8, 12, or 16 pages. The preview shows them in reading order. Print double-sided, **flip on the short edge**, fold in half, and staple at the spine — that printout is one booklet, not two copies. The back cover is a dedicated share panel (red brand banner, “Read more / Share this story,” a QR code, and the site URL) — leftover article text stays on interior pages, not on the back cover. The body size is not quietly shrunk to stay a flyer; it stays at the size you chose (14 pt by default). If the text still does not fit in 16 pages, a warning appears before you print.

Some FRSO featured images already have the headline designed into the artwork. If you see the title twice, uncheck **Print the headline on the photo** — the photo stays, and the headline sits underneath it.

FRSO’s public site does not include authors, so a pulled article will not add a personal byline. You can type an author or date in **Author / date** and check **Show author / date on the flyer** if you want one to appear.

## Run it on your computer

You can also run a local copy:

```bash
./serve.sh
```

Then open [http://127.0.0.1:8765/](http://127.0.0.1:8765/) in the browser.
