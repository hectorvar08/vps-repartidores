// Menús de las maletas (8 dic 2026). Se ven igual que los de Canva:
// base.jpg = fondo, foto, título, precio e intensidad; cada sabor es su renglón tal cual salió de Canva;
// la barra negra (gruesa, puntas redondas) raya lo que ese repartidor no trae.
// Lo usan VPS Admin (panel/) y la app de repartidores. MenuVPS.base = carpeta de menu/ vista desde la página.
(function () {
  var MAN = null, IMGS = {};
  function low(s) { return String(s || '').trim().toLowerCase(); }
  function img(src) {
    if (!IMGS[src]) IMGS[src] = new Promise(function (ok, no) {
      var i = new Image();
      i.onload = function () { ok(i); };
      i.onerror = function () { delete IMGS[src]; no(new Error('No se pudo cargar el menú (¿sin internet?)')); };
      i.src = src;
    });
    return IMGS[src];
  }
  function pastilla(ctx, x0, y, x1, h) {
    var r = h / 2;
    ctx.beginPath();
    ctx.moveTo(x0 + r, y); ctx.lineTo(x1 - r, y);
    ctx.arc(x1 - r, y + r, r, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(x0 + r, y + h);
    ctx.arc(x0 + r, y + r, r, Math.PI / 2, Math.PI * 1.5);
    ctx.closePath(); ctx.fill();
  }
  function aBlob(c, tipo, q) { return new Promise(function (ok, no) { c.toBlob(function (b) { b ? ok(b) : no(new Error('No se pudo armar la imagen')); }, tipo, q); }); }
  function nombreArchivo(modelo) { return 'Menu ' + String(modelo).replace(/[^\w ]+/g, '').trim() + '.jpg'; }

  var MenuVPS = {
    base: 'menu/',
    manifiesto: function () {
      if (!MAN) MAN = fetch(MenuVPS.base + 'menu.json', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('No se pudo cargar el menú'); return r.json(); })
        .catch(function (e) { MAN = null; throw e; });
      return MAN;
    },
    // estados: [{ m: modelo, s: sabor, r: true si va rayado }] (solo sabores que hay en algún lado).
    // Regresa [{ modelo, blob (jpg), url, archivo }] en el orden de los menús. Modelos sin sabores no salen.
    armar: function (estados) {
      var B = MenuVPS.base;
      return MenuVPS.manifiesto().then(function (man) {
        var raya = {};
        estados.forEach(function (e) { raya[low(e.m) + '|' + low(e.s)] = !!e.r; });
        return Promise.all(man.models.map(function (m) {
          var vis = m.sabores.filter(function (f) { return (low(m.modelo) + '|' + low(f.sabor)) in raya; });
          if (!vis.length) return null;
          var srcs = [B + m.dir + '/base.jpg', B + m.dir + '/sabores.png'].concat(vis.map(function (f) { return B + m.dir + '/' + f.img; }));
          return Promise.all(srcs.map(img)).then(function (ims) {
            var c = document.createElement('canvas'); c.width = man.w; c.height = man.h;
            var ctx = c.getContext('2d');
            ctx.drawImage(ims[0], 0, 0, man.w, man.h);
            // Igual que en Canva: el bloque SABORES + lista queda centrado donde estaba.
            var L = m.L, n0 = m.list.n0, g = m.list.top - m.sab.top, n = vis.length;
            var centro2 = m.sab.top + m.list.top + (n0 - 1) * L + m.c;
            var top = (centro2 + g - (n - 1) * L - m.c) / 2;
            ctx.drawImage(ims[1], Math.round(m.sab.left + m.sabox), Math.round(top - g + m.saboy));
            ctx.fillStyle = '#000';
            vis.forEach(function (f, k) {
              var x = m.list.left, y = top + k * L;
              ctx.drawImage(ims[k + 2], Math.round(x + m.imgox), Math.round(y + m.imgoy));
              if (raya[low(m.modelo) + '|' + low(f.sabor)]) pastilla(ctx, x + f.bx0, y + f.by, x + f.bx1, 22);
            });
            return aBlob(c, 'image/jpeg', 0.92).then(function (b) {
              c.width = c.height = 0;   // suelta la memoria del lienzo
              return { modelo: m.modelo, blob: b, url: URL.createObjectURL(b), archivo: nombreArchivo(m.modelo) };
            });
          });
        })).then(function (a) { return a.filter(Boolean); });
      });
    },
    // Copiar al portapapeles (para pegar en el chat de WhatsApp). Safari solo copia PNG.
    copiar: function (lista) {
      if (!navigator.clipboard || !window.ClipboardItem) return Promise.reject(new Error('Este cel no deja copiar imágenes. Usa Guardar.'));
      var items = lista.map(function (x) {
        var png = img(x.url).then(function (i) {
          var c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight;
          c.getContext('2d').drawImage(i, 0, 0);
          return aBlob(c, 'image/png');
        });
        return new ClipboardItem({ 'image/png': png });
      });
      return navigator.clipboard.write(items);
    },
    // Guardar: abre el menú de compartir del iPhone ("Guardar imágenes", WhatsApp, Copiar…).
    // En compu, si no se puede compartir, las descarga.
    guardar: function (lista) {
      var files = window.File ? lista.map(function (x) { return new File([x.blob], x.archivo, { type: 'image/jpeg' }); }) : [];
      if (navigator.share && navigator.canShare && files.length && navigator.canShare({ files: files })) {
        return navigator.share({ files: files }).catch(function (e) { if (e && e.name === 'AbortError') return; throw e; });
      }
      lista.forEach(function (x) { var a = document.createElement('a'); a.href = x.url; a.download = x.archivo; document.body.appendChild(a); a.click(); a.remove(); });
      return Promise.resolve();
    },
    soltar: function (lista) { (lista || []).forEach(function (x) { try { URL.revokeObjectURL(x.url); } catch (e) {} delete IMGS[x.url]; }); },

    // Pantalla de fotos: tocar para escoger una o varias, y abajo Copiar / Guardar.
    // op: { abajo: CSS de qué tan arriba va la barra de botones, aviso: function (texto, ok) }
    galeria: function (cont, lista, op) {
      op = op || {};
      estilos();
      var sel = {};
      if (!lista.length) { cont.innerHTML = '<div class="mv-vacio">No hay sabores en ningún lado por ahora.</div>'; return; }
      function escogidas() { return lista.filter(function (x, i) { return sel[i]; }); }
      function pintar() {
        var n = escogidas().length, todas = n === lista.length;
        cont.innerHTML = '<div class="mv-cabeza"><span>' + (n ? n + (n === 1 ? ' escogida' : ' escogidas') : 'Toca las que quieras') + '</span>' +
          '<button class="mv-todas">' + (todas ? 'Quitar todas' : 'Escoger todas') + '</button></div>' +
          '<div class="mv-rejilla">' + lista.map(function (x, i) {
            return '<button class="mv-foto' + (sel[i] ? ' sel' : '') + '" data-i="' + i + '"><img src="' + x.url + '" alt="' + String(x.modelo).replace(/"/g, '') + '"><i>✓</i></button>';
          }).join('') + '</div>' +
          '<div class="mv-barra" style="bottom:' + (op.abajo || '0px') + '"><button class="mv-copiar"' + (n ? '' : ' disabled') + '>Copiar' + (n ? ' (' + n + ')' : '') + '</button>' +
          '<button class="mv-guardar"' + (n ? '' : ' disabled') + '>Guardar' + (n ? ' (' + n + ')' : '') + '</button></div>';
        cont.querySelector('.mv-todas').onclick = function () { sel = {}; if (!todas) lista.forEach(function (x, i) { sel[i] = true; }); pintar(); };
        cont.querySelectorAll('.mv-foto').forEach(function (b) { b.onclick = function () { var i = +b.dataset.i; sel[i] = !sel[i]; pintar(); }; });
        cont.querySelector('.mv-copiar').onclick = function () {
          var e = escogidas(); if (!e.length) return;
          MenuVPS.copiar(e).then(function () { avisa(e.length === 1 ? 'Copiada. Pégala en el chat del cliente' : 'Copiadas. Pégalas en el chat del cliente', true); },
            function (err) { avisa(e.length > 1 ? 'No se pudieron copiar varias juntas. Toca Guardar y ahí escoge Copiar o WhatsApp.' : String((err && err.message) || err), false); });
        };
        cont.querySelector('.mv-guardar').onclick = function () {
          var e = escogidas(); if (!e.length) return;
          MenuVPS.guardar(e).catch(function (err) { avisa(String((err && err.message) || err), false); });
        };
      }
      function avisa(t, ok) { if (op.aviso) op.aviso(t, ok); else alert(t); }
      pintar();
    }
  };
  var ESTILOS = false;
  function estilos() {
    if (ESTILOS) return; ESTILOS = true;
    var s = document.createElement('style');
    s.textContent =
      '.mv-cabeza{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:4px 0 10px;color:#50556B;font-size:14px;font-weight:700}' +
      '.mv-todas{background:none;border:none;color:#D93A76;font:inherit;font-weight:800;padding:8px 0;cursor:pointer}' +
      '.mv-rejilla{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding-bottom:84px}' +
      '.mv-foto{position:relative;padding:0;border:3px solid transparent;border-radius:14px;overflow:hidden;background:#fff;box-shadow:0 1px 2px rgba(30,33,50,.05),0 4px 14px rgba(30,33,50,.05);cursor:pointer;line-height:0}' +
      '.mv-foto img{width:100%;aspect-ratio:1080/1680;display:block;object-fit:cover}' +
      '.mv-foto i{position:absolute;bottom:8px;right:8px;width:28px;height:28px;border-radius:50%;background:rgba(255,255,255,.85);border:2px solid #fff;color:transparent;font-style:normal;font-weight:800;font-size:16px;line-height:24px;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.25)}' +
      '.mv-foto.sel{border-color:#D93A76}' +
      '.mv-foto.sel i{background:#D93A76;color:#fff}' +
      '.mv-barra{position:fixed;left:0;right:0;display:grid;grid-template-columns:1fr 1fr;gap:10px;max-width:528px;margin:0 auto;padding:10px 16px;z-index:5}' +
      '.mv-barra button{min-height:52px;border-radius:14px;font:inherit;font-size:16px;font-weight:800;cursor:pointer;border:2px solid #D93A76}' +
      '.mv-copiar{background:#D93A76;color:#fff;box-shadow:0 6px 16px rgba(217,58,118,.25)}' +
      '.mv-guardar{background:#fff;color:#D93A76}' +
      '.mv-barra button:disabled{opacity:.45;box-shadow:none}' +
      '.mv-vacio{color:#50556B;text-align:center;padding:28px 12px}';
    document.head.appendChild(s);
  }
  window.MenuVPS = MenuVPS;
})();
