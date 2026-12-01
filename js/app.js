/* Flyer Maker. No analytics. The only optional network
   call is a frso.org WordPress REST fetch the user asks for. */
(() => {
  "use strict";

  const BRANDS = {
    frso: {
      id: "frso",
      name: "FRSO",
      kicker: "FRSO Statement",
      joinUrl: "https://frso.org/join",
      joinLabel: "FRSO.ORG/JOIN",
      logoRed: "assets/frso-logo-red-right.png",
      logoWhite: "assets/frso-logo-white-right.png",
      markRed: "assets/frso-mark-red.png",
    },
    fbn: {
      id: "fbn",
      name: "Fight Back! News",
      kicker: "Fight Back! News",
      joinUrl: "https://fightbacknews.org",
      joinLabel: "FIGHTBACKNEWS.ORG",
      logoRed: "assets/fbn-header-red.png",
      logoWhite: "assets/fbn-header-white.png",
      markRed: "assets/fbn-square-red.png",
    },
  };

  const state = {
    brand: "frso",
    pageSize: "half", // "half" | "poster"
    titleSize: 30,
    bodySize: 14, // pt; the fitter may step down to FONT_FLOOR if two sides still aren't enough
    rotateBack: false,
    hideUrls: true,
    showQr: true,
    qrTarget: "join",
    contact: "",
    kicker: "FRSO Statement",
    title: "",
    bodyText: "",
    bodyHtml: "",
    bodyFromHtml: false,
    articleUrl: "",
    byline: "",
    showByline: false,
    headlineOnPhoto: true,
    images: [], // {id, src, alt, kind, show}
  };

  const FONT_FLOOR = 12; // pt: never auto-shrink Letter half-sheet body text below this
  const POSTER_FLOOR = 13; // pt
  const layout = { sides: 1, bodyPt: 14, cutOff: false, shrunk: false };

  const $ = (id) => document.getElementById(id);
  let renderTimer = null;
  let bodyTouched = false;

  function brand() {
    return BRANDS[state.brand];
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function decodeEntities(s) {
    const t = document.createElement("textarea");
    t.innerHTML = s;
    return t.value;
  }

  /* ---------- Fetch (frso.org only) ---------- */

  function parseArticleUrl(raw) {
    const trimmed = (raw || "").trim();
    if (!trimmed) return { kind: "empty" };
    let url;
    try {
      url = new URL(trimmed);
    } catch {
      // bare slug
      if (/^[\w-]+$/.test(trimmed)) {
        return { kind: "frso-slug", slug: trimmed, href: "https://frso.org/statements/" + trimmed + "/" };
      }
      return { kind: "invalid", message: "That doesn’t look like a URL." };
    }
    const host = url.hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "frso.org") {
      const parts = url.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
      const slug = parts[parts.length - 1];
      if (!slug) return { kind: "invalid", message: "Couldn’t find a slug in that frso.org URL." };
      return { kind: "frso-slug", slug, href: url.href };
    }
    if (host === "fightbacknews.org") {
      return { kind: "fbn", href: url.href };
    }
    return { kind: "other", href: url.href, host };
  }

  async function fetchFrso(slug, href) {
    const api = "https://frso.org/wp-json/wp/v2/posts?slug=" + encodeURIComponent(slug) + "&_embed=1";
    const res = await fetch(api);
    if (!res.ok) throw new Error("frso.org returned " + res.status);
    const posts = await res.json();
    if (!Array.isArray(posts) || !posts.length) {
      throw new Error("No post found for that URL.");
    }
    const post = posts[0];
    const title = decodeEntities((post.title && post.title.rendered) || "");
    const html = (post.content && post.content.rendered) || "";
    const link = post.link || href || "";
    let date = "";
    if (post.date) {
      const d = new Date(post.date);
      if (!isNaN(d)) {
        date = d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
      }
    }
    const images = [];
    const media = post._embedded && post._embedded["wp:featuredmedia"];
    if (media && media[0] && media[0].source_url) {
      images.push({
        id: "featured",
        src: media[0].source_url,
        alt: media[0].alt_text || title,
        kind: "featured",
        show: true,
      });
    }
    extractImages(html).forEach((img, i) => {
      if (images.some((x) => sameSrc(x.src, img.src))) return;
      images.push({
        id: "body-" + i,
        src: img.src,
        alt: img.alt || "",
        kind: "body",
        show: false,
      });
    });
    return { title, html, link, date, images };
  }

  function sameSrc(a, b) {
    try {
      return new URL(a, location.href).pathname === new URL(b, location.href).pathname;
    } catch {
      return a === b;
    }
  }

  function extractImages(html) {
    const doc = new DOMParser().parseFromString("<div>" + html + "</div>", "text/html");
    return [...doc.querySelectorAll("img")]
      .map((img) => ({ src: img.getAttribute("src") || "", alt: img.getAttribute("alt") || "" }))
      .filter((img) => img.src);
  }

  /* ---------- Sanitize / typography ---------- */

  const ALLOWED = new Set(["P", "BR", "STRONG", "B", "EM", "I", "U", "UL", "OL", "LI", "BLOCKQUOTE", "A", "H1", "H2", "H3", "H4", "SPAN"]);

  function sanitize(html, hideUrls) {
    const doc = new DOMParser().parseFromString("<div id='root'>" + html + "</div>", "text/html");
    const root = doc.getElementById("root");
    cleanNode(root, hideUrls);
    // Drop trailing paragraphs that are only hashtags / tags
    [...root.querySelectorAll("p")].forEach((p) => {
      const t = p.textContent.replace(/\s+/g, " ").trim();
      if (/^(#[\w.-]+\s*)+$/.test(t) || /^tags?:/i.test(t)) p.remove();
    });
    return root.innerHTML;
  }

  function cleanNode(node, hideUrls) {
    [...node.childNodes].forEach((child) => {
      if (child.nodeType === 8) {
        child.remove();
        return;
      }
      if (child.nodeType !== 1) return;
      const tag = child.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "IFRAME" || tag === "OBJECT" || tag === "FORM" || tag === "SVG" || tag === "VIDEO" || tag === "NOSCRIPT") {
        child.remove();
        return;
      }
      if (tag === "IMG") {
        child.remove();
        return;
      }
      if (tag === "A") {
        const text = child.textContent;
        if (hideUrls) {
          const span = child.ownerDocument.createElement("span");
          span.textContent = text;
          child.replaceWith(span);
        } else {
          const href = child.getAttribute("href") || "";
          child.removeAttribute("target");
          child.removeAttribute("rel");
          child.removeAttribute("class");
          child.removeAttribute("style");
          // keep the words; don't append the raw URL (print flyers look bad with them)
          if (href && !text.includes(href) && !hideUrls) {
            /* leave as a silent link */
          }
        }
        cleanNode(child, hideUrls);
        return;
      }
      if (!ALLOWED.has(tag)) {
        // unwrap
        const parent = child.parentNode;
        while (child.firstChild) parent.insertBefore(child.firstChild, child);
        child.remove();
        return;
      }
      // strip attributes except href on A
      [...child.attributes].forEach((attr) => {
        if (!(tag === "A" && attr.name === "href")) child.removeAttribute(attr.name);
      });
      if (tag === "H1" || tag === "H2" || tag === "H3" || tag === "H4") {
        const p = child.ownerDocument.createElement("p");
        p.innerHTML = "<strong>" + child.innerHTML + "</strong>";
        child.replaceWith(p);
        cleanNode(p, hideUrls);
        return;
      }
      cleanNode(child, hideUrls);
    });
  }

  function htmlToPlain(html) {
    const doc = new DOMParser().parseFromString("<div>" + html + "</div>", "text/html");
    const blocks = [...doc.body.querySelectorAll("p, li, h1, h2, h3, h4, blockquote")];
    const parts = (blocks.length ? blocks : [doc.body]).map((el) => el.textContent.replace(/\s+/g, " ").trim()).filter(Boolean);
    return parts.join("\n\n");
  }

  function plainToHtml(text) {
    return (text || "")
      .trim()
      .split(/\n\s*\n/)
      .map((para) => "<p>" + escapeHtml(para).replace(/\n/g, "<br>") + "</p>")
      .join("");
  }

  /* ---------- QR ---------- */

  function makeQrSvg(data) {
    if (typeof qrcode !== "function") return "";
    try {
      const qr = qrcode(0, "M");
      qr.addData(data, "Byte");
      qr.make();
      // scalable SVG, tight quiet zone (2 modules) so it fits the footer box
      if (typeof qr.createSvgTag === "function") {
        return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      }
      // fallback table of rects
      const n = qr.getModuleCount();
      const m = 2;
      let rects = "";
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (qr.isDark(r, c)) rects += `<rect x="${c + m}" y="${r + n}" width="1" height="1"/>`.replace("y=\"" + (r + n), "y=\"" + (r + m));
        }
      }
      const dim = n + m * 2;
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="${dim}" height="${dim}" fill="#fff"/><g fill="#000">${rects}</g></svg>`;
    } catch (err) {
      console.warn("QR failed", err);
      return "";
    }
  }

  function qrUrl() {
    if (state.qrTarget === "article" && state.articleUrl) return state.articleUrl;
    return brand().joinUrl;
  }

  /* ---------- Render ---------- */

  function visibleImages() {
    return state.images.filter((im) => im.show && im.src);
  }

  function featuredImage() {
    return visibleImages().find((im) => im.kind === "featured" || im.kind === "upload") || visibleImages()[0] || null;
  }

  function extraImages() {
    const feat = featuredImage();
    return visibleImages().filter((im) => im !== feat);
  }

  function bodyMarkup() {
    let html = state.bodyFromHtml && state.bodyHtml
      ? sanitize(state.bodyHtml, state.hideUrls)
      : sanitize(plainToHtml(state.bodyText), state.hideUrls);
    const extras = extraImages();
    if (extras.length) {
      const imgs = extras
        .map((im) => `<img class="body-photo" src="${escapeHtml(im.src)}" alt="${escapeHtml(im.alt || "")}">`)
        .join("");
      html = imgs + html;
    }
    return html;
  }

  function renderHalf(content) {
    return `<article class="half">${content}</article>`;
  }

  function titleInner() {
    const title = escapeHtml(state.title || "Untitled");
    const kicker = escapeHtml(state.kicker || brand().kicker);
    return `<div class="kicker">${kicker}</div><h1 class="headline">${title}</h1>`;
  }

  function bannerHtml() {
    const feat = featuredImage();
    const hasPhoto = !!feat;
    const onPhoto = state.headlineOnPhoto;
    if (hasPhoto && onPhoto) {
      return `
      <div class="banner has-photo">
        <img class="banner-photo" src="${escapeHtml(feat.src)}" alt="${escapeHtml(feat.alt || "")}">
        <div class="banner-shade"></div>
        <div class="banner-text">${titleInner()}</div>
      </div>`;
    }
    if (hasPhoto && !onPhoto) {
      return `
      <div class="photo-only">
        <img src="${escapeHtml(feat.src)}" alt="${escapeHtml(feat.alt || "")}">
      </div>
      <div class="title-block">${titleInner()}</div>`;
    }
    return `
      <div class="banner no-photo">
        <div class="banner-text">${titleInner()}</div>
      </div>`;
  }

  function bylineHtml() {
    if (!state.showByline || !state.byline) return "";
    return `<p class="byline">${escapeHtml(state.byline)}</p>`;
  }

  function halfFooterHtml() {
    const qr = state.showQr ? `<div class="qr">${makeQrSvg(qrUrl())}</div>` : "";
    const contact = state.contact.trim()
      ? `<div class="contact-line">${escapeHtml(state.contact.trim())}</div>`
      : "";
    const mark = `<img class="join-mark" src="${brand().markRed}" alt="">`;
    return `
      <footer class="half-footer">
        ${contact}
        <div class="join-box ${state.showQr ? "" : "no-qr"}">
          ${mark}
          <div class="join-text">${escapeHtml(brand().joinLabel)}</div>
          ${qr}
        </div>
      </footer>`;
  }

  function posterBarHtml() {
    const qr = state.showQr ? `<div class="qr">${makeQrSvg(qrUrl())}</div>` : "";
    const contact = state.contact.trim()
      ? `<div class="bar-contact">${escapeHtml(state.contact.trim())}</div>`
      : "";
    return `
      <footer class="poster-bar ${state.showQr ? "" : "no-qr"}">
        <div class="bar-left">
          <img class="bar-logo" src="${brand().logoWhite}" alt="${escapeHtml(brand().name)}">
          <div class="bar-join">${escapeHtml(brand().joinLabel)}</div>
          ${contact}
        </div>
        ${qr}
      </footer>`;
  }

  function emptyHint() {
    return `<div class="empty-hint">Paste a frso.org URL and click Fetch, or type a title and body.</div>`;
  }

  function pageWrap(side, label, pageHtml, extraClass) {
    return `<div class="page-wrap" data-side="${side}"><div class="page-label">${label}</div>${pageHtml}</div>`;
  }

  function render() {
    const htmlRoot = document.documentElement;
    htmlRoot.classList.toggle("mode-half", state.pageSize === "half");
    htmlRoot.classList.toggle("mode-poster", state.pageSize === "poster");
    htmlRoot.classList.toggle("brand-fbn", state.brand === "fbn");
    htmlRoot.classList.toggle("brand-frso", state.brand === "frso");

    const pageStyle = $("page-style") || document.head.appendChild(Object.assign(document.createElement("style"), { id: "page-style" }));
    const size = state.pageSize === "poster" ? "11in 17in" : "11in 8.5in";
    pageStyle.textContent = `@page { size: ${size}; margin: 0; }`;

    const sheet = $("sheet");
    sheet.style.setProperty("--title-size", state.titleSize + "pt");
    sheet.style.setProperty("--body-size", state.bodySize + "pt");
    htmlRoot.style.setProperty("--title-size", state.titleSize + "pt");
    htmlRoot.style.setProperty("--body-size", state.bodySize + "pt");

    const hasContent = !!(state.title || state.bodyText || state.bodyHtml);
    const by = hasContent ? bylineHtml() : "";

    if (state.pageSize === "half") {
      // The front body starts empty. autoFit() pours the text in and decides
      // whether it needs a back side.
      const unit = hasContent
        ? `${bannerHtml(false)}${by}<div class="flyer-body"></div>${halfFooterHtml()}`
        : emptyHint();
      const page = `<div class="sheet-page half-sheet brand-${state.brand}" data-side="front">${renderHalf(unit)}${renderHalf(unit)}</div>`;
      sheet.innerHTML = pageWrap("front", "Front", page);
    } else {
      const unit = hasContent
        ? `<article class="poster-page">${bannerHtml(true)}<div class="poster-main">${by}<div class="flyer-body">${bodyMarkup()}</div></div>${posterBarHtml()}</article>`
        : `<article class="poster-page">${emptyHint()}</article>`;
      const page = `<div class="sheet-page poster-sheet brand-${state.brand}" data-side="front">${unit}</div>`;
      sheet.innerHTML = pageWrap("front", "Poster", page);
    }

    $("page-label").textContent =
      state.pageSize === "half"
        ? "8.5×11 landscape — two identical 5.5×8.5 half-sheets"
        : "11×17 portrait — one poster";
    $("rotate-back").closest("section").hidden = state.pageSize !== "half";

    scheduleFit();
  }

  function scheduleFit() {
    if (renderTimer) cancelAnimationFrame(renderTimer);
    renderTimer = requestAnimationFrame(() => {
      waitForAssets().then(() => {
        autoFit();
        sizePreview();
      });
    });
  }

  function waitForAssets() {
    const imgs = [...$("sheet").querySelectorAll("img")].map(
      (img) =>
        new Promise((resolve) => {
          if (img.complete && img.naturalWidth) return resolve();
          img.addEventListener("load", resolve, { once: true });
          img.addEventListener("error", resolve, { once: true });
          setTimeout(resolve, 8000);
        })
    );
    // Load the faces we measure with (the body is empty until fitting, so nothing has asked for them yet).
    const fonts = document.fonts && document.fonts.load
      ? Promise.all([
          document.fonts.load('700 14pt "Lora"'),
          document.fonts.load('italic 700 14pt "Lora"'),
          document.fonts.load('700 14pt "League Spartan"'),
          document.fonts.load('700 14pt "Barlow Condensed"'),
        ]).then(() => document.fonts.ready).catch(() => {})
      : Promise.resolve();
    return Promise.all([fonts, ...imgs]);
  }

  function overflowing(el) {
    return el.scrollHeight - el.clientHeight > 1 || el.scrollWidth - el.clientWidth > 1;
  }

  /* ----- Body text pagination (front -> back) ----- */

  // Sanitized body as a flat list of block elements (loose text gets wrapped in <p>).
  function bodyBlocks() {
    const holder = document.createElement("div");
    holder.innerHTML = bodyMarkup();
    const out = [];
    let loose = null;
    const flush = () => {
      if (loose && loose.textContent.trim()) out.push(loose);
      loose = null;
    };
    [...holder.childNodes].forEach((n) => {
      const isBlock = n.nodeType === 1 && /^(P|UL|OL|BLOCKQUOTE|IMG|DIV)$/.test(n.tagName);
      if (isBlock) {
        flush();
        if (n.tagName === "IMG" || n.textContent.trim()) out.push(n);
      } else if (n.nodeType === 3 || n.nodeType === 1) {
        if (n.tagName === "BR" && !loose) return;
        if (!loose) loose = document.createElement("p");
        loose.appendChild(n);
      }
    });
    flush();
    return out;
  }

  function fits(el) {
    return el.scrollHeight - el.clientHeight <= 1;
  }

  function wordCount(el) {
    return (el.textContent.match(/\S+/g) || []).length;
  }

  // Split a block after its nth word. Inline markup (bold, italic) survives on both sides.
  function splitAtWord(block, n) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let count = 0;
    let node;
    while ((node = walker.nextNode())) {
      const re = /\S+/g;
      let m;
      while ((m = re.exec(node.nodeValue))) {
        count++;
        if (count === n) {
          const off = m.index + m[0].length;
          const r1 = document.createRange();
          r1.setStart(block, 0);
          r1.setEnd(node, off);
          const r2 = document.createRange();
          r2.setStart(node, off);
          r2.setEnd(block, block.childNodes.length);
          const a = block.cloneNode(false);
          a.appendChild(r1.cloneContents());
          const b = block.cloneNode(false);
          b.appendChild(r2.cloneContents());
          return [a, b];
        }
      }
    }
    return null;
  }

  // Pour blocks into a body box until it is full. Returns the blocks that did not fit.
  function fillBody(box, blocks) {
    box.innerHTML = "";
    for (let i = 0; i < blocks.length; i++) {
      const el = blocks[i].cloneNode(true);
      box.appendChild(el);
      if (fits(box)) continue;
      box.removeChild(el);
      const total = wordCount(blocks[i]);
      const MIN = 4; // keep at least a few words on each side of a break
      if (blocks[i].tagName !== "IMG" && total >= MIN * 2) {
        let lo = MIN - 1;
        let hi = total - MIN;
        let best = null;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          const parts = splitAtWord(blocks[i], mid);
          if (!parts) { hi = mid - 1; continue; }
          box.appendChild(parts[0]);
          const ok = fits(box);
          box.removeChild(parts[0]);
          if (ok) { lo = mid; best = parts; } else { hi = mid - 1; }
        }
        if (lo >= MIN) {
          const parts = splitAtWord(blocks[i], lo);
          if (parts) {
            box.appendChild(parts[0]);
            return [parts[1], ...blocks.slice(i + 1)];
          }
        }
      }
      return blocks.slice(i);
    }
    return [];
  }

  function backHeadHtml() {
    const kicker = escapeHtml(state.kicker || brand().kicker);
    const title = escapeHtml(state.title || "Untitled");
    return `<div class="back-head"><div class="kicker">${kicker} · Continued from the front</div><div class="back-title">${title}</div></div>`;
  }

  function backPageHtml() {
    const unit = `${backHeadHtml()}<div class="flyer-body"></div>${halfFooterHtml()}`;
    return `<div class="sheet-page half-sheet brand-${state.brand}" data-side="back">${renderHalf(unit)}${renderHalf(unit)}</div>`;
  }

  function removeBackPage() {
    $("sheet").querySelectorAll('.page-wrap[data-side="back"]').forEach((n) => n.remove());
  }

  // Try to lay the text out at one body size. Returns { ok, sides, lost }.
  function paginate(blocks, size) {
    const sheet = $("sheet");
    removeBackPage();
    const frontPage = sheet.querySelector('.sheet-page[data-side="front"]');
    const front = frontPage.querySelector(".half");
    front.querySelectorAll(".continues").forEach((n) => n.remove());
    const fbody = front.querySelector(".flyer-body");
    fbody.style.fontSize = size + "pt";
    fbody.style.lineHeight = "";

    let rest = fillBody(fbody, blocks);
    if (rest.length) {
      // Reserve a line for "Continued on the back", then refill.
      const note = document.createElement("div");
      note.className = "continues";
      note.textContent = "Continued on the back — turn over";
      fbody.insertAdjacentElement("afterend", note);
      rest = fillBody(fbody, blocks);
    }
    if (!rest.length) return { ok: true, sides: 1, lost: 0 };

    sheet.insertAdjacentHTML("beforeend", pageWrap("back", "Back", backPageHtml()));
    const backPage = sheet.querySelector('.sheet-page[data-side="back"]');
    const bbody = backPage.querySelector(".half .flyer-body");
    bbody.style.fontSize = size + "pt";
    const rest2 = fillBody(bbody, rest);
    return { ok: rest2.length === 0, sides: 2, lost: rest2.length };
  }

  // Both halves of a page are identical copies; fit the first, then copy it across.
  function syncTwins() {
    $("sheet").querySelectorAll(".sheet-page.half-sheet").forEach((pg) => {
      const halves = pg.querySelectorAll(".half");
      if (halves.length === 2) halves[1].innerHTML = halves[0].innerHTML;
    });
  }

  function fitHeadlines() {
    const sheet = $("sheet");
    const headlines = [...sheet.querySelectorAll(".sheet-page[data-side='front'] .headline")];
    const titleFloor = state.pageSize === "poster" ? 16 : 11;
    headlines.forEach((h) => {
      const banner = h.closest(".banner");
      const titleBlock = h.closest(".title-block");
      const box = banner ? banner.querySelector(".banner-text") : (titleBlock || h.parentElement);
      const kicker = box ? box.querySelector(".kicker") : null;
      const prevOverflow = h.style.overflow;
      h.style.overflow = "visible";
      let size = state.titleSize * (state.pageSize === "poster" ? 2.05 : 1);
      h.style.fontSize = size + "pt";
      let guard = 0;
      const clipped = () => {
        if (overflowing(h) || (box && overflowing(box)) || (banner && overflowing(banner))) return true;
        if (kicker && box) {
          const kr = kicker.getBoundingClientRect();
          const br = box.getBoundingClientRect();
          if (kr.top < br.top - 0.5 || kr.bottom > br.bottom + 0.5) return true;
        }
        if (box) {
          const hr = h.getBoundingClientRect();
          const br = box.getBoundingClientRect();
          if (hr.bottom > br.bottom + 0.5 || hr.top < br.top - 0.5) return true;
        }
        return false;
      };
      while (guard++ < 100 && size > titleFloor && clipped()) {
        size -= 0.5;
        h.style.fontSize = size + "pt";
      }
      h.style.overflow = prevOverflow;
    });
  }

  function fitPoster() {
    const sheet = $("sheet");
    const bodies = [...sheet.querySelectorAll(".flyer-body")];
    const units = [...sheet.querySelectorAll(".poster-page")];
    const scale = 1.55;
    const start = state.bodySize * scale;
    const floor = Math.min(POSTER_FLOOR, start);
    let size = start;
    bodies.forEach((b) => { b.style.fontSize = size + "pt"; });
    const stillOverflows = () => units.some((u) => overflowing(u)) || bodies.some((b) => overflowing(b));
    let guard = 0;
    while (guard++ < 80 && size > floor && stillOverflows()) {
      size -= 0.25;
      bodies.forEach((b) => { b.style.fontSize = size + "pt"; });
    }
    layout.sides = 1;
    layout.bodyPt = size / scale;
    layout.cutOff = stillOverflows();
    layout.shrunk = size + 0.05 < start;
  }

  function fitHalf() {
    const blocks = bodyBlocks();
    const floor = Math.min(state.bodySize, FONT_FLOOR);
    let size = state.bodySize;
    let res;
    for (;;) {
      res = paginate(blocks, size);
      if (res.ok || size <= floor) break;
      size = Math.max(floor, size - 0.5);
    }
    layout.sides = res.sides;
    layout.bodyPt = size;
    layout.cutOff = !res.ok;
    layout.shrunk = size + 0.05 < state.bodySize;
  }

  function autoFit() {
    const sheet = $("sheet");
    if (!sheet.querySelector(".half, .poster-page")) return;
    layout.sides = 1;
    layout.cutOff = false;
    layout.shrunk = false;
    const hasContent = !!(state.title || state.bodyText || state.bodyHtml);

    removeBackPage();
    fitHeadlines();
    if (state.pageSize === "poster") {
      if (hasContent) fitPoster();
    } else if (hasContent) {
      fitHalf();
    }
    syncTwins();
    updateSidesUi();
    buildPrintRoot();
  }

  function updateSidesUi() {
    const sheet = $("sheet");
    const warning = $("fit-warning");
    const badge = $("sides-badge");
    const tip = $("print-tip");
    const two = layout.sides === 2;
    const poster = state.pageSize === "poster";

    sheet.querySelectorAll(".page-wrap").forEach((w) => {
      const side = w.getAttribute("data-side");
      const label = w.querySelector(".page-label");
      let main;
      let note = "";
      if (poster) {
        main = "Poster — page 1 of 1";
      } else if (two) {
        main = side === "back" ? "Back — page 2 of 2" : "Front — page 1 of 2";
        if (side === "back" && state.rotateBack) note = "turned 180° for your printer";
      } else {
        main = "Page 1 of 1 — single-sided";
      }
      label.innerHTML = escapeHtml(main) + (note ? ` <span class="page-note">${escapeHtml(note)}</span>` : "");
      const pg = w.querySelector(".sheet-page");
      pg.classList.toggle("rot", side === "back" && state.rotateBack);
    });

    // Preview size: one labelled page, or two stacked.
    const n = sheet.querySelectorAll(".page-wrap").length || 1;
    const one = poster ? 17.4 : 8.9;
    document.documentElement.style.setProperty("--sheet-h", (n * one + (n - 1) * 0.3) + "in");

    badge.textContent = poster ? "1 page · poster" : two ? "2 pages · double-sided" : "1 page · single-sided";
    badge.classList.toggle("two", two);
    if (poster) {
      tip.textContent = "Print on 11×17 (Tabloid) paper. Set the paper size to Tabloid in the print dialog.";
    } else if (two) {
      tip.textContent = "Print 2 pages, double-sided, flip on the SHORT edge (Letter, landscape). Cut on the dashed line: each half-sheet has the front on one side and the back on the other. Backs upside down? Tick “turn the back page 180°” under Two-sided printing.";
    } else {
      tip.textContent = "Prints 1 page, single-sided. Cut on the dashed line to get two flyers.";
    }

    if (layout.cutOff) {
      warning.hidden = false;
      warning.textContent = poster
        ? "Text doesn’t fit at the smallest size. Shorten the body or hide the photo."
        : "Too long for the front and back at " + layout.bodyPt.toFixed(1) + " pt: some text is cut off. Shorten the body, hide the photo, or use 11×17.";
    } else if (layout.shrunk) {
      warning.hidden = false;
      warning.textContent = "Body size reduced to " + layout.bodyPt.toFixed(1) + " pt so it fits" + (poster ? "." : two ? " on the front and back." : " on one side.");
    } else {
      warning.hidden = true;
      warning.textContent = "";
    }
  }

  // Copy the finished pages into the print-only area. Ctrl+P and the button both print this.
  function buildPrintRoot() {
    const root = $("print-root");
    if (!root) return;
    root.innerHTML = "";
    $("sheet").querySelectorAll(".sheet-page").forEach((pg) => {
      const wrap = document.createElement("div");
      wrap.className = "print-page " + (state.pageSize === "poster" ? "poster " : "") + pg.getAttribute("data-side");
      wrap.appendChild(pg.cloneNode(true));
      root.appendChild(wrap);
    });
  }

  function sizePreview() {
    const stage = $("stage");
    const sizer = $("sheet-sizer");
    if (!stage || !sizer) return;
    const w = 11;
    const h = state.pageSize === "poster" ? 17.4 : 8.9; // one labelled page
    const pad = 24;
    const availW = Math.max(200, stage.clientWidth - pad);
    const availH = Math.max(200, stage.clientHeight - pad);
    // 96 css px per inch in a typical browser
    const scale = Math.min(availW / (w * 96), availH / (h * 96), 1);
    document.documentElement.style.setProperty("--preview-scale", String(Math.max(0.2, scale)));
  }

  /* ---------- Image list UI ---------- */

  function renderImageList() {
    const box = $("image-list");
    if (!state.images.length) {
      box.innerHTML = '<p class="hint">No images yet.</p>';
      return;
    }
    box.innerHTML = state.images
      .map((im) => {
        const label = im.kind === "featured" ? "Featured" : im.kind === "upload" ? "Uploaded" : "In article";
        return `<label class="image-item">
          <input type="checkbox" data-image-id="${escapeHtml(im.id)}" ${im.show ? "checked" : ""}>
          <img src="${escapeHtml(im.src)}" alt="">
          <span>${escapeHtml(label)}</span>
        </label>`;
      })
      .join("");
    box.querySelectorAll("input[type=checkbox]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const im = state.images.find((x) => x.id === cb.getAttribute("data-image-id"));
        if (im) im.show = cb.checked;
        render();
      });
    });
  }

  /* ---------- Events ---------- */

  function readForm() {
    state.brand = document.querySelector("input[name=brand]:checked").value;
    state.pageSize = document.querySelector("input[name=pageSize]:checked").value;
    state.titleSize = parseInt($("title-size").value, 10);
    state.bodySize = parseInt($("body-size").value, 10);
    state.hideUrls = $("hide-urls").checked;
    state.showQr = $("show-qr").checked;
    state.qrTarget = document.querySelector("input[name=qrTarget]:checked").value;
    state.contact = $("contact-input").value;
    state.kicker = $("kicker-input").value;
    state.title = $("title-input").value;
    state.byline = $("author-input").value;
    state.showByline = $("show-byline").checked;
    state.headlineOnPhoto = $("headline-on-photo").checked;
    state.rotateBack = $("rotate-back").checked;
    $("qr-target-wrap").hidden = !state.showQr;
    if (bodyTouched) {
      state.bodyText = $("body-input").value;
      state.bodyFromHtml = false;
    }
  }

  function syncFormFromState() {
    document.querySelector(`input[name=brand][value="${state.brand}"]`).checked = true;
    document.querySelector(`input[name=pageSize][value="${state.pageSize}"]`).checked = true;
    $("title-size").value = String(state.titleSize);
    $("body-size").value = String(state.bodySize);
    $("hide-urls").checked = state.hideUrls;
    $("show-qr").checked = state.showQr;
    document.querySelector(`input[name=qrTarget][value="${state.qrTarget}"]`).checked = true;
    $("contact-input").value = state.contact;
    $("kicker-input").value = state.kicker;
    $("title-input").value = state.title;
    $("author-input").value = state.byline;
    $("show-byline").checked = state.showByline;
    $("headline-on-photo").checked = state.headlineOnPhoto;
    $("rotate-back").checked = state.rotateBack;
    if (!bodyTouched) $("body-input").value = state.bodyText;
    $("qr-target-wrap").hidden = !state.showQr;
  }

  function onFormChange() {
    const prevBrand = state.brand;
    readForm();
    if (state.brand !== prevBrand) {
      // Swap default kicker / join if the user hadn't customized the kicker
      const prev = BRANDS[prevBrand];
      if (!state.kicker || state.kicker === prev.kicker) {
        state.kicker = brand().kicker;
        $("kicker-input").value = state.kicker;
      }
    }
    render();
  }

  async function onFetch() {
    const status = $("fetch-status");
    const parsed = parseArticleUrl($("article-url").value);
    status.className = "status";
    if (parsed.kind === "empty") {
      status.textContent = "Paste a frso.org article URL first.";
      status.classList.add("error");
      return;
    }
    if (parsed.kind === "invalid") {
      status.textContent = parsed.message;
      status.classList.add("error");
      return;
    }
    if (parsed.kind === "fbn") {
      state.articleUrl = parsed.href;
      state.brand = "fbn";
      if (!state.kicker || state.kicker === BRANDS.frso.kicker) state.kicker = BRANDS.fbn.kicker;
      syncFormFromState();
      status.textContent = "Fight Back! News can’t be fetched automatically (the site blocks it). Paste the title and body, and optionally upload a photo. The QR can still point at this article.";
      status.classList.add("error");
      render();
      return;
    }
    if (parsed.kind === "other") {
      state.articleUrl = parsed.href;
      status.textContent = "Auto-fetch only works for frso.org. Paste the title and body below. The QR can still point at this URL.";
      status.classList.add("error");
      render();
      return;
    }

    status.textContent = "Fetching…";
    $("btn-fetch").disabled = true;
    try {
      const post = await fetchFrso(parsed.slug, parsed.href);
      bodyTouched = false;
      state.title = post.title;
      state.bodyHtml = post.html;
      state.bodyText = htmlToPlain(post.html);
      state.bodyFromHtml = true;
      state.articleUrl = post.link;
      state.byline = post.date || "";
      state.images = post.images;
      state.kicker = state.kicker && state.kicker !== BRANDS.fbn.kicker ? state.kicker : BRANDS.frso.kicker;
      if (state.brand !== "frso") {
        state.brand = "frso";
      }
      $("article-url").value = post.link;
      syncFormFromState();
      renderImageList();
      render();
      status.textContent = "Loaded: " + post.title;
      status.classList.add("ok");
    } catch (err) {
      console.error(err);
      status.textContent = "Couldn’t fetch that article. " + (err && err.message ? err.message : "") + " You can still paste the title and body.";
      status.classList.add("error");
    } finally {
      $("btn-fetch").disabled = false;
    }
  }

  function onUpload(ev) {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const src = reader.result;
      // replace previous upload, or add
      state.images = state.images.filter((im) => im.kind !== "upload");
      state.images.unshift({
        id: "upload",
        src,
        alt: file.name,
        kind: "upload",
        show: true,
      });
      renderImageList();
      render();
    };
    reader.readAsDataURL(file);
  }

  function fillSizeSelects() {
    const title = $("title-size");
    const body = $("body-size");
    for (let n = 22; n <= 36; n++) {
      const o = document.createElement("option");
      o.value = String(n);
      o.textContent = String(n);
      if (n === 30) o.selected = true;
      title.appendChild(o);
    }
    for (let n = 11; n <= 20; n++) {
      const o = document.createElement("option");
      o.value = String(n);
      o.textContent = String(n);
      if (n === 14) o.selected = true;
      body.appendChild(o);
    }
  }

  function bind() {
    fillSizeSelects();
    $("controls").addEventListener("change", (e) => {
      if (e.target.id === "photo-upload") return;
      if (e.target.id === "article-url") return;
      onFormChange();
    });
    $("title-input").addEventListener("input", onFormChange);
    $("kicker-input").addEventListener("input", onFormChange);
    $("author-input").addEventListener("input", onFormChange);
    $("contact-input").addEventListener("input", onFormChange);
    $("body-input").addEventListener("input", () => {
      bodyTouched = true;
      onFormChange();
    });
    $("btn-fetch").addEventListener("click", onFetch);
    $("article-url").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        onFetch();
      }
    });
    $("photo-upload").addEventListener("change", onUpload);
    const doPrint = () => {
      buildPrintRoot();
      if (layout.cutOff && !window.confirm("Some text is cut off and will not print. Print anyway?")) return;
      window.print();
    };
    $("btn-print").addEventListener("click", doPrint);
    const printControls = $("btn-print-controls");
    if (printControls) printControls.addEventListener("click", doPrint);
    window.addEventListener("resize", sizePreview);
    // Ctrl+P, the menu and the button all print the same print-only pages.
    window.addEventListener("beforeprint", buildPrintRoot);

    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    bind();
    render();
    sizePreview();
  });

  // Expose a small test hook for Playwright
  window.FlyerApp = {
    getState: () => state,
    render,
    autoFit,
    waitForAssets,
    sizePreview,
    getLayout: () => ({ ...layout }),
    loadManual(data) {
      bodyTouched = false;
      if (data.brand) state.brand = data.brand;
      if (data.title) state.title = data.title;
      if (data.bodyText != null) {
        state.bodyText = data.bodyText;
        state.bodyFromHtml = false;
      }
      if (data.kicker) state.kicker = data.kicker;
      if (data.byline) state.byline = data.byline;
      if (data.showByline != null) state.showByline = data.showByline;
      if (data.articleUrl) state.articleUrl = data.articleUrl;
      if (data.pageSize) state.pageSize = data.pageSize;
      if (data.images) state.images = data.images;
      if (data.contact != null) state.contact = data.contact;
      if (data.headlineOnPhoto != null) state.headlineOnPhoto = data.headlineOnPhoto;
      if (data.bodySize) state.bodySize = data.bodySize;
      if (data.rotateBack != null) state.rotateBack = data.rotateBack;
      syncFormFromState();
      renderImageList();
      render();
      return waitForAssets().then(() => {
        autoFit();
        sizePreview();
      });
    },
  };
})();
