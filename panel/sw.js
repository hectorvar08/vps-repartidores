// VPS Admin: guarda la app en el cel para que abra aunque no haya señal (14 dic).
// Los datos los guarda la app aparte (IndexedDB) y solo baja lo que cambió.
// Al cambiar algo de la app, sube el número de VERSION para que los celulares bajen lo nuevo.
var VERSION = 'vps-panel-31';
var SUPA = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js';
var ARCHIVOS = ['./', 'index.html', 'redes.html?v=3', 'perfil-redes.webp', 'api.js?v=14', 'cofre.js?v=1', 'manifest.json', '../menu/menu.js?v=5', SUPA];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) {
    return Promise.all(ARCHIVOS.map(function (a) { return c.add(a).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf('vps-panel') === 0 && k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
function guardar(req, res) { if (res && (res.ok || res.type === 'opaque')) { var c = res.clone(); caches.open(VERSION).then(function (k) { k.put(req, c); }); } return res; }
function conLimite(p, ms) { return Promise.race([p, new Promise(function (_, no) { setTimeout(no, ms); })]); }

self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  var mismo = url.origin === self.location.origin;
  // Letras y la librería de la base: no cambian, se bajan una vez y ya.
  if (!mismo) {
    if (/^(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(url.hostname)) {
      e.respondWith(caches.match(req).then(function (r) { return r || fetch(req).then(function (res) { return guardar(req, res); }); }));
    }
    return;   // la base (Supabase) va directo
  }
  // La página: lo nuevo si hay señal en 3 s; si no, la guardada.
  if (req.mode === 'navigate' && !url.pathname.endsWith('/redes.html')) {
    var red = fetch(req).then(function (r) { if (r.ok) { var c = r.clone(); caches.open(VERSION).then(function (k) { k.put('index.html', c); }); } return r; });
    e.respondWith(conLimite(red, 3000).catch(function () {
      return caches.match('index.html', { ignoreSearch: true }).then(function (r) { return r || red; });
    }));
    return;
  }
  // Lista de menús: lo nuevo si hay señal en 3 s; si no, la guardada.
  if (/\/menu\/menu\.json$/.test(url.pathname)) {
    var rm = fetch(req).then(function (res) { return guardar(req, res); });
    e.respondWith(conLimite(rm, 3000).catch(function () { return caches.match(req, { ignoreSearch: true }).then(function (r) { return r || rm; }); }));
    return;
  }
  // Imágenes de menús y fotos de modelos: salen al instante de lo guardado y se revisan por detrás.
  if (url.pathname.indexOf('/menu/') !== -1 || url.pathname.indexOf('/modelos/') !== -1) {
    e.respondWith(caches.match(req).then(function (r) {
      var nueva = fetch(req).then(function (res) { return guardar(req, res); });
      if (r) { nueva.catch(function () {}); return r; }
      return nueva;
    }));
    return;
  }
  // Lo demás del panel (api.js, iconos): lleva número de versión, así que lo guardado sirve.
  if (url.pathname.indexOf('/panel/') !== -1) {
    e.respondWith(caches.match(req).then(function (r) { return r || fetch(req).then(function (res) { return guardar(req, res); }); }));
  }
});
