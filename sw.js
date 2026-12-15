// Guarda la app en el cel para que abra aunque no haya señal.
// Al cambiar algo de la app, sube el número de VERSION para que los celulares bajen lo nuevo.
var VERSION = 'vps-ventas-20';
var ARCHIVOS = ['./', 'index.html', 'manifest.json', 'icono-180.png', 'icono-192.png', 'icono-512.png', 'menu/menu.js?v=3'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(ARCHIVOS); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf('vps-ventas') === 0 && k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;   // las ventas van directo a la base
  if (url.pathname.indexOf('/admin/') !== -1 || url.pathname.indexOf('/panel/') !== -1 || url.pathname.indexOf('/rep/') !== -1) return;   // la página del ícono de VPS Admin no es parte de esta app
  // La página: primero intenta la nueva (si hay señal rápido), si no, la guardada.
  if (e.request.mode === 'navigate') {
    e.respondWith(
      Promise.race([
        fetch(e.request).then(function (r) {
          var copia = r.clone(); caches.open(VERSION).then(function (c) { c.put('index.html', copia); }); return r;
        }),
        new Promise(function (_, no) { setTimeout(no, 3000); })
      ]).catch(function () { return caches.match('index.html', { ignoreSearch: true }); })
    );
    return;
  }
  // Menús (8 dic): la lista (menu.json) primero lo nuevo si hay señal en 3 s; si no, la guardada.
  // 14 dic: antes esperaba sin límite y con poca señal la app se quedaba en blanco.
  // Las imágenes del menú salen al instante de lo guardado y se revisan por detrás (gasta menos datos).
  if (url.pathname.indexOf('/menu/') !== -1) {
    var red = fetch(e.request).then(function (res) {
      if (res.ok) { var c = res.clone(); caches.open(VERSION).then(function (k) { k.put(e.request, c); }); }
      return res;
    });
    if (/\.(png|jpe?g)$/.test(url.pathname)) {
      e.respondWith(caches.match(e.request).then(function (r) { if (r) { red.catch(function () {}); return r; } return red; }));
      return;
    }
    e.respondWith(
      Promise.race([red, new Promise(function (_, no) { setTimeout(no, 3000); })])
        .catch(function () { return caches.match(e.request, { ignoreSearch: true }).then(function (r) { return r || red; }); })
    );
    return;
  }
  // Fotos de modelos: se guardan la primera vez que se ven, para que salgan aunque no haya señal.
  if (url.pathname.indexOf('/modelos/') !== -1) {
    e.respondWith(caches.match(e.request).then(function (r) {
      return r || fetch(e.request).then(function (res) { var c = res.clone(); caches.open(VERSION).then(function (k) { k.put(e.request, c); }); return res; });
    }));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(function (r) { return r || fetch(e.request); }));
});
