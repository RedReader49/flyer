/* App-shell cache only. Never intercept write.as, fightbacknews.org, or frso.org
   (or any other off-origin request). Article fetches and remote images go to the network. */
const CACHE = "flyer-maker-v5";
const SHELL = [
  "./",
  "./index.html",
  "./css/app.css",
  "./js/app.js",
  "./js/qrcode.js",
  "./manifest.json",
  "./fonts/LeagueSpartan-Bold.ttf",
  "./fonts/BarlowCondensed-Regular.ttf",
  "./fonts/BarlowCondensed-Bold.ttf",
  "./fonts/BarlowCondensed-Italic.ttf",
  "./fonts/BarlowCondensed-BoldItalic.ttf",
  "./fonts/Lora-Variable.woff2",
  "./fonts/Lora-Italic-Variable.woff2",
  "./assets/frso-logo-red-right.png",
  "./assets/frso-logo-white-right.png",
  "./assets/frso-logo-black-right.png",
  "./assets/frso-mark-red.png",
  "./assets/frso-mark-white.png",
  "./assets/frso-square-red.png",
  "./assets/frso-square-white.png",
  "./assets/fbn-header-red.png",
  "./assets/fbn-header-white.png",
  "./assets/fbn-header-black.png",
  "./assets/fbn-square-red.png",
  "./assets/fbn-square-white.png",
  "./assets/fbn-square-black.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // don't intercept frso.org etc.
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(req, copy));
      }
      return res;
    }))
  );
});
