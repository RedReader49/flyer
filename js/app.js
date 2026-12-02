/* Flyer Maker. No analytics. Network calls happen only when the user
   pulls an article from Fight Back! News or frso.org, or loads a photo
   from one of those articles. */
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
      tagline: "Freedom Road Socialist Organization",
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
      tagline: "News and views from the people’s struggle",
    },
  };

  const FBN_API = "https://write.as/api/collections/fightbacknews/posts";
  const FBN_FEED = "https://fightbacknews.org/feed/";
  const FBN_SITE = "https://fightbacknews.org/";
  const FRSO_API = "https://frso.org/wp-json/wp/v2/posts";
  const FBN_MAX_PAGES = 5; // 20 per page → up to 100
  const BOOKLET_SIZES = [4, 8, 12, 16];
  const MAX_BOOKLET_PAGES = 16;

  const state = {
    brand: "frso",
    pageSize: "half", // "half" | "poster"
    titleSize: 30,
    bodySize: 14,
    rotateBack: false,
    forceBooklet: false,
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

  const POSTER_FLOOR = 13; // pt; poster mode may still shrink to fit one page
  const layout = {
    mode: "flyer", // "flyer" | "booklet" | "poster"
    sides: 1,
    bodyPt: 14,
    cutOff: false,
    shrunk: false,
    bookletPages: 0,
    sheetCount: 0,
  };

  const picker = {
    source: "frso",
    query: "",
    fbnPosts: [],
    fbnPage: 0,
    fbnDone: false,
    fbnFromRss: false,
    frsoPosts: [],
    frsoLoaded: false,
    loading: false,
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

  function formatDate(raw) {
    if (!raw) return "";
    const d = new Date(raw);
    if (isNaN(d)) return "";
    return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  }

  /* ---------- Fetch (FRSO WP REST + Fight Back! Write.as / RSS) ---------- */

  function parseArticleUrl(raw) {
    const trimmed = (raw || "").trim();
    if (!trimmed) return { kind: "empty" };
    let url;
    try {
      url = new URL(trimmed);
    } catch {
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
      const parts = url.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
      const slug = parts[parts.length - 1] || "";
      return { kind: "fbn", slug, href: url.href };
    }
    return { kind: "other", href: url.href, host };
  }

  async function fetchFrso(slug, href) {
    const api = FRSO_API + "?slug=" + encodeURIComponent(slug) + "&_embed=1";
    const res = await fetch(api);
    if (!res.ok) throw new Error("frso.org returned " + res.status);
    const posts = await res.json();
    if (!Array.isArray(posts) || !posts.length) {
      throw new Error("No post found for that URL.");
    }
    return normalizeFrsoPost(posts[0], href);
  }

  function normalizeFrsoPost(post, href) {
    const title = decodeEntities((post.title && post.title.rendered) || "");
    const html = stripBoilerplate((post.content && post.content.rendered) || "");
    const link = post.link || href || "";
    const date = formatDate(post.date);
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
    return { brand: "frso", title, html, link, date, images };
  }

  async function fetchFbn(slug, href) {
    if (slug) {
      try {
        const res = await fetch(FBN_API + "/" + encodeURIComponent(slug));
        if (res.ok) {
          const json = await res.json();
          if (json && json.code === 200 && json.data) return normalizeWriteAsPost(json.data);
        }
      } catch (err) {
        console.warn("Write.as slug fetch failed", err);
      }
    }
    const items = await fetchFbnRss();
    const hit = items.find((it) => {
      if (slug && (it.slug === slug || (it.link && it.link.indexOf("/" + slug) !== -1))) return true;
      if (href && it.link && stripQuery(it.link) === stripQuery(href)) return true;
      return false;
    });
    if (hit) return hit;
    throw new Error("That article isn’t in the latest Fight Back! News posts. Use Pull an article, or paste the title and body.");
  }

  function stripQuery(u) {
    try {
      const x = new URL(u);
      x.search = "";
      x.hash = "";
      return x.href;
    } catch {
      return u;
    }
  }

  function normalizeWriteAsPost(post) {
    const title = post.title || "";
    const md = post.body || "";
    const html = markdownToHtml(md);
    const slug = post.slug || "";
    const link = (post.full_post_url && String(post.full_post_url).trim()) || (slug ? FBN_SITE + slug : "");
    const date = formatDate(post.created || post.updated);
    const images = [];
    const fromApi = Array.isArray(post.images) ? post.images : [];
    fromApi.forEach((src, i) => {
      if (!src) return;
      images.push({
        id: i === 0 ? "featured" : "body-" + i,
        src,
        alt: title,
        kind: i === 0 ? "featured" : "body",
        show: i === 0,
      });
    });
    extractMarkdownImages(md).concat(extractImages(html)).forEach((img, i) => {
      if (!img.src || images.some((x) => sameSrc(x.src, img.src))) return;
      images.push({
        id: "md-" + i,
        src: img.src,
        alt: img.alt || title,
        kind: images.length ? "body" : "featured",
        show: images.length === 0,
      });
    });
    return { brand: "fbn", title, html, link, date, images, slug };
  }

  async function fetchFbnRss() {
    const res = await fetch(FBN_FEED);
    if (!res.ok) throw new Error("fightbacknews.org returned " + res.status);
    const text = await res.text();
    const doc = new DOMParser().parseFromString(text, "text/xml");
    if (doc.querySelector("parsererror")) throw new Error("Couldn’t read the Fight Back! News feed.");
    return [...doc.querySelectorAll("channel > item")].map((item, idx) => {
      const title = textContent(item, "title");
      const link = textContent(item, "link") || textContent(item, "guid");
      const html = stripBoilerplate(encodedHtml(item) || textContent(item, "description") || "");
      const date = formatDate(textContent(item, "pubDate"));
      let slug = "";
      try {
        const parts = new URL(link).pathname.replace(/\/+$/, "").split("/").filter(Boolean);
        slug = parts[parts.length - 1] || "";
      } catch { /* ignore */ }
      const images = [];
      extractImages(html).forEach((img, i) => {
        images.push({
          id: i === 0 ? "featured" : "body-" + i,
          src: img.src,
          alt: img.alt || title,
          kind: i === 0 ? "featured" : "body",
          show: i === 0,
        });
      });
      return { brand: "fbn", title, html, link, date, images, slug, _rssIndex: idx };
    });
  }

  function textContent(el, tag) {
    const n = el.getElementsByTagName(tag)[0];
    return n && n.textContent ? n.textContent.trim() : "";
  }

  function encodedHtml(item) {
    const nodes = item.getElementsByTagName("encoded");
    for (const n of nodes) {
      if ((n.namespaceURI || "").indexOf("content") !== -1 || n.tagName.toLowerCase().indexOf("encoded") !== -1) {
        return n.textContent || "";
      }
    }
    return "";
  }

  async function fetchFbnApiPage(page) {
    const res = await fetch(FBN_API + "?page=" + page);
    if (!res.ok) throw new Error("Write.as returned " + res.status);
    const json = await res.json();
    if (!json || json.code !== 200 || !json.data || !Array.isArray(json.data.posts)) {
      throw new Error("Couldn’t read the Fight Back! News list.");
    }
    return json.data.posts.map(normalizeWriteAsPost);
  }

  async function fetchFrsoList() {
    const res = await fetch(FRSO_API + "?per_page=30&_embed=1");
    if (!res.ok) throw new Error("frso.org returned " + res.status);
    const posts = await res.json();
    if (!Array.isArray(posts)) throw new Error("Couldn’t read the FRSO list.");
    return posts.map((p) => normalizeFrsoPost(p));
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

  function extractMarkdownImages(md) {
    const out = [];
    const re = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g;
    let m;
    while ((m = re.exec(md || ""))) {
      out.push({ src: m[2], alt: m[1] || m[3] || "" });
    }
    return out;
  }

  /* ---------- Source cleanup (share widgets, comments, raw HTML) ---------- */

  // Fight Back! News Markdown often ends with a share-widget hook:
  //   <div id="sharingbuttons.io"></div>
  // If that HTML is escaped instead of removed, it prints as visible
  // text such as:  div id="sharingbuttons.io"></div>
  function stripBoilerplate(text) {
    let s = String(text || "");
    s = s.replace(/<!--[\s\S]*?-->/g, "");
    s = s.replace(/<script[\s\S]*?<\/script>/gi, "");
    s = s.replace(/<style[\s\S]*?<\/style>/gi, "");
    s = s.replace(/<iframe[\s\S]*?<\/iframe>/gi, "");
    s = s.replace(/<noscript[\s\S]*?<\/noscript>/gi, "");
    s = s.replace(/<(div|span|aside|section)[^>]*sharingbuttons[^>]*>\s*<\/\1>/gi, "");
    s = s.replace(/<(div|span|aside|section)[^>]*(id|class)=["'][^"']*(sharingbuttons|share-buttons|sharedaddy|jp-sharing|social-share|share-this)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi, "");
    s = s.replace(/<div[^>]*id=["']sharingbuttons[^"']*["'][^>]*><\/div>/gi, "");
    return s;
  }

  // Remove genuine HTML tags from Markdown, but keep autolinks like <https://example.com>.
  function stripRawHtmlFromMarkdown(md) {
    let s = stripBoilerplate(md);
    const held = [];
    s = s.replace(/<(https?:\/\/[^>\s]+)>/gi, (_, url) => {
      held.push(url);
      return "%%AUTOLINK" + (held.length - 1) + "%%";
    });
    s = s.replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*\b[^>]*>/g, "");
    s = s.replace(/%%AUTOLINK(\d+)%%/g, (_, n) => "<" + held[Number(n)] + ">");
    return s;
  }

  function looksLikeRawHtml(text) {
    const val = (text || "").replace(/\s+/g, " ").trim();
    if (!val) return false;
    if (/sharingbuttons/i.test(val)) return true;
    if (/^<\/?[a-zA-Z][a-zA-Z0-9-]*\b[^>]*>$/i.test(val)) return true;
    if (/^(div|span|iframe|script)\s+[\w-]+="[^"]*"\s*>?/i.test(val)) return true;
    return false;
  }

  /* ---------- Markdown (Fight Back! Write.as bodies) ---------- */

  function markdownToHtml(md) {
    let src = stripRawHtmlFromMarkdown(String(md || "").replace(/\r\n/g, "\n"));
    const chunks = src.split(/\n{2,}/);
    const html = chunks.map((chunk) => {
      const trimmed = chunk.trim();
      if (!trimmed) return "";
      if (/^!\[[^\]]*\]\([^)]+\)$/.test(trimmed.replace(/\n/g, ""))) return "";
      if (looksLikeRawHtml(trimmed)) return "";
      let line = escapeHtml(trimmed);
      line = line.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, "");
      line = line.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, txt, u) => `<a href="${u}">${txt}</a>`);
      line = line.replace(/&lt;(https?:\/\/[^&]+)&gt;/gi, (_, u) => `<a href="${u}">${u}</a>`);
      line = line.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      line = line.replace(/__([^_]+)__/g, "<strong>$1</strong>");
      line = line.replace(/\*(?!\s)([^*]+?)\*/g, "<em>$1</em>");
      line = line.replace(/\n/g, "<br>");
      return "<p>" + line + "</p>";
    }).filter(Boolean).join("");
    return html;
  }

  /* ---------- Sanitize / typography ---------- */

  const ALLOWED = new Set(["P", "BR", "STRONG", "B", "EM", "I", "U", "UL", "OL", "LI", "BLOCKQUOTE", "A", "H1", "H2", "H3", "H4", "SPAN"]);

  function sanitize(html, hideUrls) {
    const doc = new DOMParser().parseFromString("<div id='root'>" + stripBoilerplate(html) + "</div>", "text/html");
    const root = doc.getElementById("root");
    [...root.querySelectorAll("[id], [class]")].forEach((el) => {
      const hook = ((el.id || "") + " " + (el.getAttribute("class") || "")).toLowerCase();
      if (/sharingbuttons|share-buttons|sharedaddy|jp-sharing|social-share|share-this/.test(hook)) el.remove();
    });
    cleanNode(root, hideUrls);
    [...root.querySelectorAll("p")].forEach((p) => {
      const txt = p.textContent.replace(/\s+/g, " ").trim();
      if (/^(#[\w.-]+\s*)+$/.test(txt) || /^tags?:/i.test(txt) || looksLikeRawHtml(txt)) p.remove();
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
          child.removeAttribute("target");
          child.removeAttribute("rel");
          child.removeAttribute("class");
          child.removeAttribute("style");
        }
        cleanNode(child, hideUrls);
        return;
      }
      if (!ALLOWED.has(tag)) {
        const parent = child.parentNode;
        while (child.firstChild) parent.insertBefore(child.firstChild, child);
        child.remove();
        return;
      }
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
      if (typeof qr.createSvgTag === "function") {
        return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      }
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
    return `<div class="empty-hint">Pull an article from Fight Back! News or frso.org, paste a URL and click Fetch, or type a title and body.</div>`;
  }

  function pageWrap(side, label, pageHtml) {
    return `<div class="page-wrap" data-side="${side}"><div class="page-label">${label}</div>${pageHtml}</div>`;
  }

  function runHeadHtml() {
    const kicker = escapeHtml(state.kicker || brand().kicker);
    const title = escapeHtml(state.title || "Untitled");
    return `<header class="run-head"><div class="run-kicker">${kicker}</div><div class="run-title">${title}</div></header>`;
  }

  function coverLeafHtml() {
    const by = bylineHtml();
    return `<article class="half booklet-leaf" data-booklet-page="1">${bannerHtml()}${by}<div class="flyer-body"></div></article>`;
  }

  function interiorLeafHtml(num) {
    return `<article class="half booklet-leaf" data-booklet-page="${num}">${runHeadHtml()}<div class="flyer-body"></div><div class="page-num">${num}</div></article>`;
  }

  function backLeafHtml(num) {
    const b = brand();
    const qr = state.showQr
      ? `<div class="back-a-qr-card">${makeQrSvg(qrUrl())}</div>`
      : "";
    const foot = (state.contact || "").trim() || b.tagline || "";
    const footHtml = foot ? `<p class="back-a-foot">${escapeHtml(foot)}</p>` : "";
    return `<article class="half booklet-leaf back-cover" data-booklet-page="${num}">
      <div class="back-a-banner">
        <img src="${escapeHtml(b.logoWhite)}" alt="${escapeHtml(b.name)}">
      </div>
      <div class="back-a-body">
        <h1 class="back-a-callout">Read more</h1>
        <h2 class="back-a-sub">Share this story</h2>
        ${qr}
        <p class="back-a-scan">${state.showQr ? "Scan to read and share" : ""}</p>
        <p class="back-a-url">${escapeHtml(b.joinLabel)}</p>
        ${footHtml}
      </div>
    </article>`;
  }

  function flyerFrontHtml(hasContent) {
    const unit = hasContent
      ? `${bannerHtml()}${bylineHtml()}<div class="flyer-body"></div>${halfFooterHtml()}`
      : emptyHint();
    return `<div class="sheet-page half-sheet brand-${state.brand}" data-side="front">${renderHalf(unit)}${renderHalf(unit)}</div>`;
  }

  function bookletLabel(num, n) {
    if (num === 1) return `Page 1 of ${n} — Cover`;
    if (num === n) return `Page ${n} of ${n} — Back cover`;
    return `Page ${num} of ${n}`;
  }

  function render() {
    const htmlRoot = document.documentElement;
    htmlRoot.classList.toggle("mode-half", state.pageSize === "half");
    htmlRoot.classList.toggle("mode-poster", state.pageSize === "poster");
    htmlRoot.classList.toggle("brand-fbn", state.brand === "fbn");
    htmlRoot.classList.toggle("brand-frso", state.brand === "frso");

    const pageStyle = $("page-style") || document.head.appendChild(Object.assign(document.createElement("style"), { id: "page-style" }));
    const size = state.pageSize === "poster" ? "11in 17in" : "11in 8.5in";
    pageStyle.textContent = `@page { size: ${size}; margin: 0.25in; }`;

    const sheet = $("sheet");
    sheet.style.setProperty("--title-size", state.titleSize + "pt");
    sheet.style.setProperty("--body-size", state.bodySize + "pt");
    htmlRoot.style.setProperty("--title-size", state.titleSize + "pt");
    htmlRoot.style.setProperty("--body-size", state.bodySize + "pt");

    const hasContent = !!(state.title || state.bodyText || state.bodyHtml);
    const layoutSection = $("rotate-back") && $("rotate-back").closest("section");
    if (layoutSection) layoutSection.hidden = state.pageSize !== "half";

    if (state.pageSize === "half") {
      sheet.innerHTML = pageWrap("front", "Front", flyerFrontHtml(hasContent));
    } else {
      const unit = hasContent
        ? `<article class="poster-page">${bannerHtml()}<div class="poster-main">${bylineHtml()}<div class="flyer-body">${bodyMarkup()}</div></div>${posterBarHtml()}</article>`
        : `<article class="poster-page">${emptyHint()}</article>`;
      const page = `<div class="sheet-page poster-sheet brand-${state.brand}" data-side="front">${unit}</div>`;
      sheet.innerHTML = pageWrap("front", "Poster", page);
    }

    $("page-label").textContent =
      state.pageSize === "half"
        ? "8.5×11 landscape — two identical 5.5×8.5 half-sheets"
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
    const root = $("sheet") || document.body;
    const imgs = [...root.querySelectorAll("img")].map(
      (img) =>
        new Promise((resolve) => {
          if (img.complete && img.naturalWidth) return resolve();
          img.addEventListener("load", resolve, { once: true });
          img.addEventListener("error", resolve, { once: true });
          setTimeout(resolve, 8000);
        })
    );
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

  /* ----- Body text pagination ----- */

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

  function fillBody(box, blocks) {
    box.innerHTML = "";
    for (let i = 0; i < blocks.length; i++) {
      const el = blocks[i].cloneNode(true);
      box.appendChild(el);
      if (fits(box)) continue;
      box.removeChild(el);
      const total = wordCount(blocks[i]);
      const MIN = 4;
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

  function setBodySize(el, size) {
    el.style.fontSize = size + "pt";
    el.style.lineHeight = "";
  }

  // Try to lay the text out as a 1- or 2-side flyer at one body size.
  function paginateFlyer(blocks, size) {
    const sheet = $("sheet");
    const hasContent = !!(state.title || state.bodyText || state.bodyHtml);
    sheet.innerHTML = pageWrap("front", "Front", flyerFrontHtml(hasContent));
    fitHeadlines();
    const frontPage = sheet.querySelector('.sheet-page[data-side="front"]');
    const front = frontPage.querySelector(".half");
    front.querySelectorAll(".continues").forEach((n) => n.remove());
    const fbody = front.querySelector(".flyer-body");
    if (!fbody) return { ok: true, sides: 1, lost: 0 };
    setBodySize(fbody, size);

    let rest = fillBody(fbody, blocks);
    if (rest.length) {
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
    setBodySize(bbody, size);
    const rest2 = fillBody(bbody, rest);
    return { ok: rest2.length === 0, sides: 2, lost: rest2.length };
  }

  function imposeSheets(n) {
    const sheets = [];
    const count = n / 4;
    for (let i = 0; i < count; i++) {
      sheets.push({ index: i, side: "front", left: n - 2 * i, right: 1 + 2 * i });
      sheets.push({ index: i, side: "back", left: 2 + 2 * i, right: n - 1 - 2 * i });
    }
    return sheets;
  }

  function mountBookletLeaves(n, size) {
    const sheet = $("sheet");
    const parts = [];
    parts.push(pageWrap("p1", bookletLabel(1, n), `<div class="sheet-page booklet-preview-page brand-${state.brand}">${coverLeafHtml()}</div>`));
    for (let p = 2; p < n; p++) {
      parts.push(pageWrap("p" + p, bookletLabel(p, n), `<div class="sheet-page booklet-preview-page brand-${state.brand}">${interiorLeafHtml(p)}</div>`));
    }
    parts.push(pageWrap("p" + n, bookletLabel(n, n), `<div class="sheet-page booklet-preview-page brand-${state.brand}">${backLeafHtml(n)}</div>`));
    sheet.innerHTML = parts.join("");
    sheet.querySelectorAll(".flyer-body").forEach((b) => setBodySize(b, size));
    fitHeadlines();
  }

  function tryBookletN(blocks, size, n) {
    mountBookletLeaves(n, size);
    const leaves = [...$("sheet").querySelectorAll(".booklet-leaf")];
    const byNum = {};
    leaves.forEach((el) => { byNum[+el.getAttribute("data-booklet-page")] = el; });
    let rest = fillBody(byNum[1].querySelector(".flyer-body"), blocks);
    for (let p = 2; p < n; p++) {
      rest = fillBody(byNum[p].querySelector(".flyer-body"), rest);
    }
    // The back cover (page n) stays a dedicated Option A join/share panel.
    // Leftover text goes on a larger booklet, not onto the back cover.
    if (rest.length) return { ok: false, lost: rest.length };
    return { ok: true, lost: 0 };
  }

  function paginateBooklet(blocks, size) {
    let chosen = null;
    let last = null;
    for (const n of BOOKLET_SIZES) {
      last = tryBookletN(blocks, size, n);
      last.pages = n;
      if (last.ok) {
        chosen = last;
        break;
      }
    }
    if (!chosen) {
      chosen = last || tryBookletN(blocks, size, MAX_BOOKLET_PAGES);
      chosen.pages = MAX_BOOKLET_PAGES;
      chosen.ok = false;
      // Lay out what will fit on pages 1–15; keep page 16 as the Option A back cover.
      mountBookletLeaves(MAX_BOOKLET_PAGES, size);
      const leaves = [...$("sheet").querySelectorAll(".booklet-leaf")];
      const byNum = {};
      leaves.forEach((el) => { byNum[+el.getAttribute("data-booklet-page")] = el; });
      let rest = fillBody(byNum[1].querySelector(".flyer-body"), blocks);
      for (let p = 2; p < MAX_BOOKLET_PAGES; p++) {
        rest = fillBody(byNum[p].querySelector(".flyer-body"), rest);
      }
      chosen.lost = rest.length;
    }
    layout.mode = "booklet";
    layout.sides = chosen.pages;
    layout.bookletPages = chosen.pages;
    layout.sheetCount = chosen.pages / 4;
    layout.cutOff = !chosen.ok;
    layout.bodyPt = size;
    layout.shrunk = false;
  }

  function syncTwins() {
    $("sheet").querySelectorAll(".sheet-page.half-sheet").forEach((pg) => {
      const halves = pg.querySelectorAll(".half");
      if (halves.length === 2) halves[1].innerHTML = halves[0].innerHTML;
    });
  }

  function fitHeadlines() {
    const sheet = $("sheet");
    const headlines = [...sheet.querySelectorAll(".headline")];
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
    layout.mode = "poster";
    layout.sides = 1;
    layout.bodyPt = size / scale;
    layout.cutOff = stillOverflows();
    layout.shrunk = size + 0.05 < start;
    layout.bookletPages = 0;
    layout.sheetCount = 1;
  }

  function fitHalf() {
    const blocks = bodyBlocks();
    const size = state.bodySize;
    layout.bodyPt = size;
    layout.shrunk = false;
    layout.cutOff = false;
    layout.bookletPages = 0;
    layout.sheetCount = 0;

    if (!state.forceBooklet) {
      const res = paginateFlyer(blocks, size);
      if (res.ok) {
        layout.mode = "flyer";
        layout.sides = res.sides;
        layout.sheetCount = res.sides;
        return;
      }
    }
    paginateBooklet(blocks, size);
  }

  function autoFit() {
    const sheet = $("sheet");
    layout.sides = 1;
    layout.cutOff = false;
    layout.shrunk = false;
    layout.mode = state.pageSize === "poster" ? "poster" : "flyer";
    layout.bookletPages = 0;
    const hasContent = !!(state.title || state.bodyText || state.bodyHtml);

    if (state.pageSize === "poster") {
      fitHeadlines();
      if (hasContent) fitPoster();
    } else if (hasContent) {
      fitHalf();
    } else {
      layout.mode = "flyer";
      layout.sides = 1;
    }
    if (layout.mode === "flyer") syncTwins();
    document.documentElement.classList.toggle("mode-booklet", layout.mode === "booklet");
    updateSidesUi();
    buildPrintRoot();
  }

  function updateSidesUi() {
    const sheet = $("sheet");
    const warning = $("fit-warning");
    const badge = $("sides-badge");
    const tip = $("print-tip");
    const booklet = layout.mode === "booklet";
    const two = layout.mode === "flyer" && layout.sides === 2;
    const poster = layout.mode === "poster" || state.pageSize === "poster";

    sheet.querySelectorAll(".page-wrap").forEach((w) => {
      const side = w.getAttribute("data-side");
      const label = w.querySelector(".page-label");
      let main = label ? label.textContent : "";
      let note = "";
      if (booklet) {
        // Labels were set when the leaves were mounted (reading order).
        main = label ? label.textContent : "";
      } else if (poster) {
        main = "Poster — page 1 of 1";
      } else if (two) {
        main = side === "back" ? "Back — page 2 of 2" : "Front — page 1 of 2";
        if (side === "back" && state.rotateBack) note = "turned 180° for your printer";
      } else {
        main = "Page 1 of 1 — single-sided";
      }
      if (label && !booklet) {
        label.innerHTML = escapeHtml(main) + (note ? ` <span class="page-note">${escapeHtml(note)}</span>` : "");
      }
      const pg = w.querySelector(".sheet-page");
      if (pg) {
        // Preview stays in reading order; rotation applies only in #print-root.
        pg.classList.toggle("rot", !booklet && side === "back" && state.rotateBack);
      }
    });

    const n = sheet.querySelectorAll(".page-wrap").length || 1;
    const one = poster ? 17.4 : booklet ? 8.9 : 8.9;
    document.documentElement.style.setProperty("--sheet-h", (n * one + (n - 1) * 0.3) + "in");
    document.documentElement.style.setProperty("--sheet-w", booklet ? "5.5in" : "11in");

    badge.classList.toggle("two", two || booklet);
    badge.classList.toggle("booklet", booklet);
    if (poster) {
      badge.textContent = "1 page · poster";
      tip.textContent = "Print on 11×17 (Tabloid) paper. Set the paper size to Tabloid in the print dialog.";
      $("page-label").textContent = "11×17 portrait — one poster";
    } else if (booklet) {
      const pages = layout.bookletPages;
      const sheets = layout.sheetCount;
      badge.textContent = pages + " pages (" + sheets + " sheet" + (sheets === 1 ? "" : "s") + ") · booklet";
      tip.textContent = "1 booklet — print double-sided, flip on the SHORT edge, fold in half, staple at the spine. Backs upside down? Tick “turn the back page 180°” under Print layout.";
      $("page-label").textContent = "8.5×11 landscape — folded booklet (5.5×8.5 pages), shown in reading order";
    } else if (two) {
      badge.textContent = "2 pages · double-sided";
      tip.textContent = "Print 2 pages, double-sided, flip on the SHORT edge (Letter, landscape). Cut on the dashed line: each half-sheet has the front on one side and the back on the other. Backs upside down? Tick “turn the back page 180°” under Print layout.";
      $("page-label").textContent = "8.5×11 landscape — two identical 5.5×8.5 half-sheets";
    } else {
      badge.textContent = "1 page · single-sided";
      tip.textContent = "Prints 1 page, single-sided. Cut on the dashed line to get two identical flyers.";
      $("page-label").textContent = "8.5×11 landscape — two identical 5.5×8.5 half-sheets";
    }

    if (layout.cutOff) {
      warning.hidden = false;
      warning.textContent = poster
        ? "Text doesn’t fit at the smallest size. Shorten the body or hide the photo."
        : booklet
          ? "Too long for a 16-page booklet at " + layout.bodyPt.toFixed(1) + " pt: some text is cut off. Shorten the body, hide the photo, or lower the body size."
          : "Too long for the front and back at " + layout.bodyPt.toFixed(1) + " pt: some text is cut off.";
    } else if (layout.shrunk) {
      warning.hidden = false;
      warning.textContent = "Body size reduced to " + layout.bodyPt.toFixed(1) + " pt so it fits" + (poster ? "." : ".");
    } else {
      warning.hidden = true;
      warning.textContent = "";
    }
  }

  function buildPrintRoot() {
    const root = $("print-root");
    if (!root) return;
    root.innerHTML = "";
    if (layout.mode === "booklet") {
      const leaves = [...$("sheet").querySelectorAll(".booklet-leaf")];
      const byNum = {};
      leaves.forEach((el) => { byNum[+el.getAttribute("data-booklet-page")] = el; });
      const n = layout.bookletPages;
      imposeSheets(n).forEach((s) => {
        const wrap = document.createElement("div");
        wrap.className = "print-page " + s.side;
        wrap.setAttribute("data-sheet", String(s.index + 1));
        wrap.setAttribute("data-side", s.side);
        wrap.setAttribute("data-left", String(s.left));
        wrap.setAttribute("data-right", String(s.right));
        const page = document.createElement("div");
        page.className = "sheet-page half-sheet booklet-sheet brand-" + state.brand;
        page.setAttribute("data-side", s.side);
        if (s.side === "back" && state.rotateBack) page.classList.add("rot");
        const left = byNum[s.left] ? byNum[s.left].cloneNode(true) : document.createElement("article");
        const right = byNum[s.right] ? byNum[s.right].cloneNode(true) : document.createElement("article");
        left.classList.add("half", "booklet-leaf");
        right.classList.add("half", "booklet-leaf");
        page.appendChild(left);
        page.appendChild(right);
        wrap.appendChild(page);
        root.appendChild(wrap);
      });
      return;
    }
    $("sheet").querySelectorAll(".sheet-page").forEach((pg) => {
      const wrap = document.createElement("div");
      wrap.className = "print-page " + (state.pageSize === "poster" ? "poster " : "") + (pg.getAttribute("data-side") || "");
      wrap.appendChild(pg.cloneNode(true));
      root.appendChild(wrap);
    });
  }

  function getPrintPlan() {
    return [...document.querySelectorAll("#print-root .print-page")].map((w) => ({
      side: w.getAttribute("data-side") || w.className,
      left: w.getAttribute("data-left"),
      right: w.getAttribute("data-right"),
      sheet: w.getAttribute("data-sheet"),
      rotate: !!(w.querySelector(".sheet-page.rot")),
      pages: [...w.querySelectorAll(".booklet-leaf")].map((el) => el.getAttribute("data-booklet-page")),
    }));
  }

  function sizePreview() {
    const stage = $("stage");
    const sizer = $("sheet-sizer");
    if (!stage || !sizer) return;
    const w = layout.mode === "booklet" ? 5.5 : 11;
    const h = state.pageSize === "poster" ? 17.4 : 8.9;
    const pad = 24;
    const availW = Math.max(200, stage.clientWidth - pad);
    const availH = Math.max(200, stage.clientHeight - pad);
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
    box.querySelectorAll("input[data-image-id]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const im = state.images.find((x) => x.id === inp.getAttribute("data-image-id"));
        if (im) im.show = inp.checked;
        render();
      });
    });
  }

  /* ---------- Article picker ---------- */

  function setPickerTab(source) {
    picker.source = source;
    const fbn = $("picker-tab-fbn");
    const frso = $("picker-tab-frso");
    if (fbn) fbn.setAttribute("aria-selected", source === "fbn" ? "true" : "false");
    if (frso) frso.setAttribute("aria-selected", source === "frso" ? "true" : "false");
    renderPickerList();
    loadPicker(source);
  }

  function pickerStatus(msg, kind) {
    const el = $("picker-status");
    if (!el) return;
    el.className = "status" + (kind ? " " + kind : "");
    el.textContent = msg || "";
  }

  function matchesQuery(post) {
    const q = (picker.query || "").trim().toLowerCase();
    if (!q) return true;
    return (post.title || "").toLowerCase().indexOf(q) !== -1;
  }

  function renderPickerList() {
    const list = $("picker-list");
    const more = $("picker-more");
    if (!list) return;
    const posts = picker.source === "fbn" ? picker.fbnPosts : picker.frsoPosts;
    const shown = posts.filter(matchesQuery);
    if (!posts.length && picker.loading) {
      list.innerHTML = '<p class="hint">Loading…</p>';
    } else if (!posts.length) {
      list.innerHTML = '<p class="hint">No articles loaded yet.</p>';
    } else if (!shown.length) {
      list.innerHTML = '<p class="hint">No titles match that filter.</p>';
    } else {
      list.innerHTML = shown.map((post, i) => {
        const id = picker.source + "-" + (post.slug || post.link || i);
        return `<button type="button" class="picker-item" data-picker-index="${posts.indexOf(post)}" data-id="${escapeHtml(id)}">
          <span class="picker-title">${escapeHtml(post.title || "Untitled")}</span>
          <span class="picker-meta">${escapeHtml(post.date || "")}</span>
        </button>`;
      }).join("");
      list.querySelectorAll(".picker-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = parseInt(btn.getAttribute("data-picker-index"), 10);
          const post = posts[idx];
          if (post) applyArticle(post);
        });
      });
    }
    if (more) {
      const showMore = picker.source === "fbn" && !picker.fbnFromRss && !picker.fbnDone && picker.fbnPage < FBN_MAX_PAGES;
      more.hidden = !showMore;
      more.disabled = picker.loading;
      more.textContent = picker.loading ? "Loading…" : "Load more";
    }
  }

  async function loadPicker(source, more) {
    if (source === "frso") {
      if (picker.frsoLoaded || picker.loading) {
        renderPickerList();
        return;
      }
      picker.loading = true;
      pickerStatus("Loading FRSO posts…");
      renderPickerList();
      try {
        picker.frsoPosts = await fetchFrsoList();
        picker.frsoLoaded = true;
        pickerStatus(picker.frsoPosts.length + " recent FRSO posts.");
      } catch (err) {
        console.error(err);
        pickerStatus("Couldn’t load FRSO posts. " + (err && err.message ? err.message : "") + " You can still paste a URL or the text.", "error");
      } finally {
        picker.loading = false;
        renderPickerList();
      }
      return;
    }

    // Fight Back! News
    if (!more && picker.fbnPosts.length) {
      renderPickerList();
      return;
    }
    if (picker.loading || picker.fbnDone) {
      renderPickerList();
      return;
    }
    picker.loading = true;
    pickerStatus(picker.fbnPage ? "Loading more articles…" : "Loading Fight Back! News…");
    renderPickerList();
    try {
      if (picker.fbnFromRss) {
        picker.fbnDone = true;
      } else {
        const page = picker.fbnPage + 1;
        const posts = await fetchFbnApiPage(page);
        const seen = new Set(picker.fbnPosts.map((p) => p.slug || p.link));
        posts.forEach((p) => {
          const key = p.slug || p.link;
          if (key && seen.has(key)) return;
          if (key) seen.add(key);
          picker.fbnPosts.push(p);
        });
        picker.fbnPage = page;
        if (posts.length < 20 || page >= FBN_MAX_PAGES) picker.fbnDone = true;
        pickerStatus(
          picker.fbnPosts.length + " Fight Back! News articles" +
          (picker.fbnDone || picker.fbnPosts.length >= 100 ? "." : ". Load more for up to 100.")
        );
      }
    } catch (err) {
      console.warn("Write.as list failed, trying RSS", err);
      if (!picker.fbnPosts.length) {
        try {
          picker.fbnPosts = await fetchFbnRss();
          picker.fbnFromRss = true;
          picker.fbnDone = true;
          picker.fbnPage = 1;
          pickerStatus("Loaded the latest 20 Fight Back! News articles from the RSS feed.");
        } catch (err2) {
          console.error(err2);
          pickerStatus("Couldn’t load Fight Back! News. You can still paste the title and body.", "error");
        }
      } else {
        picker.fbnDone = true;
        pickerStatus(picker.fbnPosts.length + " Fight Back! News articles.");
      }
    } finally {
      picker.loading = false;
      renderPickerList();
    }
  }

  function applyArticle(post) {
    bodyTouched = false;
    const nextBrand = post.brand || "frso";
    if (state.brand !== nextBrand) {
      const prev = BRANDS[state.brand];
      if (!state.kicker || state.kicker === prev.kicker) {
        state.kicker = BRANDS[nextBrand].kicker;
      }
    }
    state.brand = nextBrand;
    state.title = post.title || "";
    state.bodyHtml = post.html || "";
    state.bodyText = htmlToPlain(state.bodyHtml);
    state.bodyFromHtml = true;
    state.articleUrl = post.link || "";
    state.byline = post.date || "";
    state.images = (post.images || []).map((im) => ({ ...im }));
    if ($("article-url")) $("article-url").value = state.articleUrl;
    syncFormFromState();
    renderImageList();
    render();
    const status = $("fetch-status");
    if (status) {
      status.className = "status ok";
      status.textContent = "Loaded: " + state.title;
    }
    pickerStatus("Loaded: " + state.title, "ok");
  }

  /* ---------- Form ---------- */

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
    state.forceBooklet = $("force-booklet") ? $("force-booklet").checked : false;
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
    if ($("force-booklet")) $("force-booklet").checked = state.forceBooklet;
    if (!bodyTouched) $("body-input").value = state.bodyText;
    $("qr-target-wrap").hidden = !state.showQr;
  }

  function onFormChange() {
    const prevBrand = state.brand;
    readForm();
    if (state.brand !== prevBrand) {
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
      status.textContent = "Paste an frso.org or fightbacknews.org URL first, or pick an article above.";
      status.classList.add("error");
      return;
    }
    if (parsed.kind === "invalid") {
      status.textContent = parsed.message;
      status.classList.add("error");
      return;
    }
    if (parsed.kind === "other") {
      state.articleUrl = parsed.href;
      status.textContent = "Auto-fetch only works for frso.org and fightbacknews.org. Paste the title and body below. The QR can still point at this URL.";
      status.classList.add("error");
      render();
      return;
    }

    status.textContent = "Fetching…";
    $("btn-fetch").disabled = true;
    try {
      const post = parsed.kind === "fbn"
        ? await fetchFbn(parsed.slug, parsed.href)
        : await fetchFrso(parsed.slug, parsed.href);
      applyArticle(post);
    } catch (err) {
      console.error(err);
      status.className = "status error";
      status.textContent = "Couldn’t fetch that article. " + (err && err.message ? err.message : "") + " You can still paste the title and body.";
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
      if (e.target.id === "picker-search") return;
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
    window.addEventListener("beforeprint", buildPrintRoot);

    if ($("picker-tab-fbn")) $("picker-tab-fbn").addEventListener("click", () => setPickerTab("fbn"));
    if ($("picker-tab-frso")) $("picker-tab-frso").addEventListener("click", () => setPickerTab("frso"));
    if ($("picker-more")) $("picker-more").addEventListener("click", () => loadPicker("fbn", true));
    if ($("picker-search")) {
      $("picker-search").addEventListener("input", () => {
        picker.query = $("picker-search").value;
        renderPickerList();
      });
    }

    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    bind();
    render();
    sizePreview();
    setPickerTab(picker.source);
  });

  window.FlyerApp = {
    getState: () => state,
    render,
    autoFit,
    waitForAssets,
    sizePreview,
    getLayout: () => ({ ...layout }),
    getPrintPlan,
    imposeSheets,
    markdownToHtml,
    sanitize,
    htmlToPlain,
    stripBoilerplate,
    loadManual(data) {
      bodyTouched = false;
      if (data.brand) state.brand = data.brand;
      if (data.title) state.title = data.title;
      if (data.bodyText != null) {
        state.bodyText = data.bodyText;
        state.bodyFromHtml = false;
      }
      if (data.bodyHtml != null) {
        state.bodyHtml = data.bodyHtml;
        state.bodyFromHtml = true;
        if (data.bodyText == null) state.bodyText = htmlToPlain(data.bodyHtml);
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
      if (data.forceBooklet != null) state.forceBooklet = data.forceBooklet;
      if (data.showQr != null) state.showQr = data.showQr;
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
