// VPS Admin: guarda la app en el cel para que abra rápido. Los datos siempre se piden frescos a la base.
var VERSION = 'vps-panel-17';
var ARCHIVOS = ['./', 'index.html', 'api.js?v=8', 'manifest.json'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(ARCHIVOS); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf('vps-panel') === 0 && k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.indexOf('/panel/') === -1) return;
  // Primero lo nuevo (si hay señal), si no, lo guardado.
  e.respondWith(fetch(e.request).then(function (r) {
    var c = r.clone(); caches.open(VERSION).then(function (k) { k.put(e.request, c); }); return r;
  }).catch(function () { return caches.match(e.request, { ignoreSearch: e.request.mode === 'navigate' }).then(function (r) { return r || caches.match('index.html'); }); }));
});
