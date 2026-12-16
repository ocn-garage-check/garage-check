// Service worker: app instalável e consultas já feitas disponíveis offline.
const VERSION = "gc-v10";
const SHELL = ["./", "index.html", "style.css", "app.js", "engine.js", "normalize.js", "iptu.js", "dado-check.js", "dado-engine.js", "dado-demo.js", "acesso.js", "acesso-config.js", "admin.js", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png", "icons/ocn.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== "tg-data").map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/data/")) {
    // meta.json: rede primeiro (detecta base nova); demais arquivos: cache primeiro.
    const networkFirst = url.pathname.endsWith("meta.json");
    e.respondWith(caches.open("tg-data").then(async (c) => {
      const hit = await c.match(e.request);
      if (hit && !networkFirst) return hit;
      try {
        const r = await fetch(e.request);
        if (r.ok) {
          if (networkFirst && hit) {
            const [a, b] = await Promise.all([hit.clone().json(), r.clone().json()]).catch(() => [{}, {}]);
            if (a.gerado_em !== b.gerado_em) { await caches.delete("tg-data"); c = await caches.open("tg-data"); }
          }
          c.put(e.request, r.clone());
        }
        return r;
      } catch { return hit || Response.error(); }
    }));
    return;
  }
  // Configuração do login: rede primeiro, para que uma mudança valha já no próximo acesso.
  if (url.pathname.endsWith("acesso-config.js")) {
    e.respondWith(fetch(e.request).then((r) => { if (r.ok) caches.open(VERSION).then((c) => c.put(e.request, r.clone())); return r; }).catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request).then((hit) => {
    const net = fetch(e.request).then((r) => { if (r.ok) caches.open(VERSION).then((c) => c.put(e.request, r.clone())); return r; }).catch(() => hit);
    return hit || net;
  }));
});
