const PREFIX =
  "koshirae-shell-" + new URL(self.registration.scope).pathname + "-";
const CACHE = PREFIX + "BUILD_VERSION";
const FILES = [
  "./",
  "./index.html",
  "./print.html",
  "./styles.css",
  "./recipe-print.css",
  "./manifest.webmanifest",
  "./public/icon-notebook-32.png",
  "./public/icon-notebook-180.png",
  "./public/icon-notebook-192.png",
  "./public/icon-notebook-512.png",
  "./src/app.js",
  "./src/ai.js",
  "./src/video.js",
  "./src/recipe-print.js",
  "./src/recipe-pdf.js",
  "./src/print-page.js",
  "./src/domain.js",
  "./src/store.js",
  "./src/sync.js",
  "./src/sync-core.js",
];
self.addEventListener("install", (e) =>
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(FILES.map(path => new Request(new URL(path, self.registration.scope), {cache: "reload"}))))
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(PREFIX) && k !== CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const scope = new URL(self.registration.scope);
  if (
    e.request.method !== "GET" ||
    url.origin !== scope.origin ||
    !url.pathname.startsWith(scope.pathname)
  )
    return;
  // API traffic and photos are never put in a public-response cache.
  const allowed = FILES.some(
    (f) => new URL(f, self.registration.scope).pathname === url.pathname,
  );
  if (!allowed) return;
  e.respondWith(
    caches
      .open(CACHE)
      .then(
        async (cache) =>
          (await cache.match(e.request, { ignoreSearch: true })) ||
          fetch(e.request),
      ),
  );
});
