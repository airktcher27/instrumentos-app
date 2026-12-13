// Instrumentos · funciona sin internet con la última versión que abriste.
const CACHE = "instrumentos-0.2.2";
const BASE = ["./", "index.html", "css/temas.css", "css/base.css", "css/estilos.css", "css/gatitos.css", "js/app.js", "js/datos.js",
  "js/apariencia.js", "js/comun/crypto.js", "js/comun/documento.js", "js/comun/errors.js", "js/comun/github.js", "js/comun/merge.js",
  "js/comun/store.js", "js/comun/sync.js", "img/icono.svg", "datos/catalogo.json", "datos/candidatos.json",
  "js/estilos-app.js", "css/fuentes-sobrio.css", "css/movimiento.css", "js/movimiento.js",
  "fuentes/plus-jakarta-sans-latin-wght-normal.woff2", "fuentes/plus-jakarta-sans-latin-wght-italic.woff2",
  "fuentes/plus-jakarta-sans-latin-ext-wght-normal.woff2", "fuentes/plus-jakarta-sans-latin-ext-wght-italic.woff2"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Red primero (para ver el catálogo al día) y la copia guardada si no hay internet. GitHub (sincronización) no pasa por aquí.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
