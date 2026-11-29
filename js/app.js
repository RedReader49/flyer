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
    bodySize: 10,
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
    document.documentElement.style.setProperty("--title-size", state.titleSize + "pt");
    document.documentElement.style.setProperty("--body-size", state.bodySize + "pt");

    const hasContent = !!(state.title || state.bodyText || state.bodyHtml);
    const innerBody = hasContent ? bodyMarkup() : "";
    const by = hasContent ? bylineHtml() : "";

    if (state.pageSize === "half") {
      sheet.className = "sheet half-sheet brand-" + state.brand;
      const unit = hasContent
        ? `${bannerHtml(false)}${by}<div class="flyer-body">${innerBody}</div>${halfFooterHtml()}`
        : emptyHint();
      sheet.innerHTML = renderHalf(unit) + renderHalf(unit);
    } else {
      sheet.className = "sheet poster-sheet brand-" + state.brand;
      const unit = hasContent
        ? `<article class="poster-page">${bannerHtml(true)}${""}<div class="poster-main">${by}<div class="flyer-body">${innerBody}</div></div>${posterBarHtml()}</article>`
        : `<article class="poster-page">${emptyHint()}</article>`;
      // Banner should sit at the top of the poster, outside poster-main padding — fix structure
      sheet.innerHTML = hasContent
        ? `<article class="poster-page">${bannerHtml(true)}<div class="poster-main">${by}<div class="flyer-body">${innerBody}</div></div>${posterBarHtml()}</article>`
        : `<article class="poster-page">${emptyHint()}</article>`;
    }

    $("page-label").textContent =
      state.pageSize === "half"
        ? "8.5×11 landscape — two 5.5×8.5 half-sheets"
        : "11×17 portrait — one poster";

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
    const fonts = document.fonts && document.fonts.ready ? document.fonts.ready.catch(() => {}) : Promise.resolve();
    return Promise.all([fonts, ...imgs]);
  }

  function overflowing(el) {
    return el.scrollHeight - el.clientHeight > 1 || el.scrollWidth - el.clientWidth > 1;
  }

  function autoFit() {
    const warning = $("fit-warning");
    const units = [...$("sheet").querySelectorAll(".half, .poster-page")];
    if (!units.length) {
      warning.hidden = true;
      return;
    }

    // 1) Shrink headline to fit the banner
    const headlines = [...$("sheet").querySelectorAll(".headline")];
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

    // 2) Shrink body to fit the remaining column
    const bodies = [...$("sheet").querySelectorAll(".flyer-body")];
    const scale = state.pageSize === "poster" ? 1.55 : 1;
    let size = state.bodySize * scale;
    const floor = 7 * scale;
    bodies.forEach((b) => {
      b.style.fontSize = size + "pt";
    });
    let guard = 0;
    const stillOverflows = () =>
      units.some((u) => overflowing(u)) || bodies.some((b) => overflowing(b));
    while (guard++ < 80 && size > floor && stillOverflows()) {
      size -= 0.25;
      bodies.forEach((b) => {
        b.style.fontSize = size + "pt";
        // tighten leading slightly as we shrink
        const t = (size - floor) / (state.bodySize * scale - floor + 0.01);
        b.style.lineHeight = String(1.12 + 0.1 * Math.max(0, t));
      });
    }

    if (stillOverflows()) {
      warning.hidden = false;
      warning.textContent = "Text doesn’t fit at the smallest size. Shorten the body, hide the photo, or use 11×17.";
    } else if (size + 0.05 < state.bodySize * scale) {
      warning.hidden = false;
      warning.textContent = "Body shrunk to " + (size / scale).toFixed(1) + " pt so it fits on the page.";
    } else {
      warning.hidden = true;
      warning.textContent = "";
    }
  }

  function sizePreview() {
    const stage = $("stage");
    const sizer = $("sheet-sizer");
    if (!stage || !sizer) return;
    const w = state.pageSize === "poster" ? 11 : 11;
    const h = state.pageSize === "poster" ? 17 : 8.5;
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
    for (let n = 9; n <= 16; n++) {
      const o = document.createElement("option");
      o.value = String(n);
      o.textContent = String(n);
      if (n === 10) o.selected = true;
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
    const doPrint = () => window.print();
    $("btn-print").addEventListener("click", doPrint);
    const printControls = $("btn-print-controls");
    if (printControls) printControls.addEventListener("click", doPrint);
    window.addEventListener("resize", sizePreview);
    window.addEventListener("beforeprint", () => {
      document.documentElement.style.setProperty("--preview-scale", "1");
    });
    window.addEventListener("afterprint", sizePreview);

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
