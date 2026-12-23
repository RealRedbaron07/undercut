// Keeps the whole app, its data and any portraits already seen available when the venue Wi-Fi is not.
const CACHE = "undercut-v1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const portrait = e.request.url.includes("ddragon.leagueoflegends.com/cdn/");
  const own = e.request.url.startsWith(self.registration.scope);
  if (!portrait && !own) return;
  const save = (r) => {
    if (r.ok || r.type === "opaque") caches.open(CACHE).then((c) => c.put(e.request, r));
    return r.clone();
  };
  e.respondWith(
    portrait
      ? caches.match(e.request).then((hit) => hit || fetch(e.request).then(save))
      : fetch(e.request)
          .then(save)
          .catch(() => caches.match(e.request)),
  );
});
