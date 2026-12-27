// Menús de las maletas (8 dic 2026). Se ven igual que los de Canva:
// base.jpg = fondo, foto, título, precio e intensidad; cada sabor es su renglón tal cual salió de Canva;
// la barra negra (gruesa, puntas redondas) raya lo que ese repartidor no trae.
// El teléfono dibuja los emojis. En las plantillas con iconos incrustados, el original
// se conserva como respaldo si no hay un emoji nativo a color.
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
  // Emojis: se dibujan una vez en grande para medir dónde cae la tinta, y luego se pegan
  // escalados al alto que tenían en Canva (f.eh), empezando en f.ex y centrados en f.ec.
  var EMO = {}, FUENTE_EMOJI = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
  function emoji(e) {
    if (EMO[e]) return EMO[e];
    var S = 96, c = document.createElement('canvas'), ctx = c.getContext('2d');
    ctx.font = S + 'px ' + FUENTE_EMOJI;
    var w = Math.ceil(ctx.measureText(e).width) + S, h = 2 * S;
    c.width = w; c.height = h;
    ctx = c.getContext('2d'); ctx.font = S + 'px ' + FUENTE_EMOJI; ctx.textBaseline = 'alphabetic';
    ctx.fillText(e, S / 2, 1.4 * S);
    var d = ctx.getImageData(0, 0, w, h).data, x0 = w, y0 = h, x1 = -1, y1 = -1;
    var color = false;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var p = (y * w + x) * 4;
      if (d[p + 3] <= 40) continue;
      if (Math.abs(d[p] - d[p + 1]) > 8 || Math.abs(d[p] - d[p + 2]) > 8) color = true;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    EMO[e] = x1 < 0 ? null : { c: c, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, color: color };
    return EMO[e];
  }
  function centrado(ctx, t, x, y, lado) {
    var k = lado / Math.max(t.w, t.h), w = t.w * k, h = t.h * k;
    ctx.drawImage(t.c, t.x, t.y, t.w, t.h, x - w / 2, y - h / 2, w, h);
  }
  function ponerHumo(ctx, centro) {
    if (!centro) return;
    var t = emoji('💨');
    if (!t || !t.color) return;
    var x = centro[0], y = centro[1];
    // Cubrir únicamente el humo de la etiqueta, sin tocar la palabra ni la escala.
    ctx.save();
    ctx.fillStyle = '#f7f7f7';
    ctx.fillRect(x - 22, y - 20, 44, 40);
    centrado(ctx, t, x, y, 36);
    ctx.restore();
  }
  function ponerRenglon(ctx, m, f, fila, x, y) {
    var izq = Math.round(x + m.imgox), arriba = Math.round(y + m.imgoy);
    if (f.frutas) {
      var iconos = f.frutas.map(emoji);
      if (iconos.every(function (t) { return t && t.color; })) {
        // La parte de la imagen anterior al emoji contiene el punto y todo el texto.
        ctx.drawImage(fila, 0, 0, f.corte, fila.height, izq, arriba, f.corte, fila.height);
        iconos.forEach(function (t, i) {
          centrado(ctx, t, x + f.bx1 - (iconos.length - 1 - i) * 40, y + f.by + 11, 35);
        });
        return f.bx1;
      }
    }
    ctx.drawImage(fila, izq, arriba);
    return ponerEmoji(ctx, f, x, y);
  }
  // Pone el emoji del renglón y regresa dónde termina la barra (a la mitad del último emoji).
  function ponerEmoji(ctx, f, x, y) {
    var t = f.e && emoji(f.e);
    if (!t) return f.bx1;
    var k = f.eh / t.h, dw = t.w * k;
    ctx.drawImage(t.c, t.x, t.y, t.w, t.h, x + f.ex, y + f.ec - f.eh / 2, dw, f.eh);
    return f.ex + dw - f.eh / 2;
  }
  function aBlob(c, tipo, q) { return new Promise(function (ok, no) { c.toBlob(function (b) { b ? ok(b) : no(new Error('No se pudo armar la imagen')); }, tipo, q); }); }
  function nombreArchivo(modelo) { return 'Menu ' + String(modelo).replace(/[^\w ]+/g, '').trim() + '.jpg'; }

  var MenuVPS = {
    base: 'menu/',
    manifiesto: function () {
      if (!MAN) MAN = fetch(MenuVPS.base + 'menu.json?v=5', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('No se pudo cargar el menú'); return r.json(); })
        .catch(function (e) { MAN = null; throw e; });
      return MAN;
    },
    // estados: [{ m: modelo, s: sabor, r: true si va rayado }] (solo sabores que hay en alguna maleta).
    // Regresa [{ modelo, blob (jpg), url, archivo }] en el orden de los menús. Modelos sin sabores, o con todos rayados, no salen.
    armar: function (estados) {
      var B = MenuVPS.base;
      return MenuVPS.manifiesto().then(function (man) {
        var raya = {};
        estados.forEach(function (e) { raya[low(e.m) + '|' + low(e.s)] = !!e.r; });
        return Promise.all(man.models.map(function (m) {
          var vis = m.sabores.filter(function (f) { return (low(m.modelo) + '|' + low(f.sabor)) in raya; });
          // Los sabores nuevos del inventario se muestran aun antes de tener su renglón de Canva.
          estados.forEach(function (e) {
            if (low(e.m) === low(m.modelo) && low(e.s) && !vis.some(function (f) { return low(f.sabor) === low(e.s); }))
              vis.push({ sabor:e.s });
          });
          if (!vis.length) return null;
          // 11 dic: si TODOS sus sabores van rayados (el repartidor no trae nada de ese modelo), el menú no sale.
          if (vis.every(function (f) { return raya[low(m.modelo) + '|' + low(f.sabor)]; })) return null;
          var q = man.v ? '?v=' + man.v : '';
          var srcs = [B + m.dir + '/base.jpg' + q, B + m.dir + '/sabores.png' + q].concat(vis.map(function (f) { return f.img ? B + m.dir + '/' + f.img + q : null; }));
          return Promise.all(srcs.map(function (src) { return src && img(src); })).then(function (ims) {
            var c = document.createElement('canvas'); c.width = man.w; c.height = man.h;
            var ctx = c.getContext('2d');
            ctx.drawImage(ims[0], 0, 0, man.w, man.h);
            ponerHumo(ctx, m.humo);
            // Igual que en Canva: el bloque SABORES + lista queda centrado donde estaba.
            var L = m.L, n0 = m.list.n0, g = m.list.top - m.sab.top, n = vis.length;
            var centro2 = m.sab.top + m.list.top + (n0 - 1) * L + m.c;
            var centro = (centro2 + g - m.c) / 2;
            var espacio = 2 * Math.min(centro - g - 36, man.h - centro - m.c - 36);
            if (n > 1) L = Math.min(L, espacio / (n - 1));
            var top = centro - (n - 1) * L / 2;
            ctx.drawImage(ims[1], Math.round(m.sab.left + m.sabox), Math.round(top - g + m.saboy));
            ctx.fillStyle = '#000';
            ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
            vis.forEach(function (f, k) {
              var x = m.list.left, y = top + k * L;
              if (!f.img) {
                var texto = '• ' + f.sabor.trim().toUpperCase(), ancho = man.w - x - 20;
                ctx.save();
                ctx.font = 'bold ' + Math.round(m.fs) + 'px Georgia, serif';
                ctx.fillStyle = '#39342f'; ctx.textBaseline = 'middle';
                ctx.fillText(texto, x + 4, y + m.c / 2, ancho);
                var fin = Math.min(ancho, ctx.measureText(texto).width);
                ctx.restore();
                if (raya[low(m.modelo) + '|' + low(f.sabor)]) pastilla(ctx, x + 7, y + m.c / 2 - 11, x + fin, 22);
                return;
              }
              var bx1 = ponerRenglon(ctx, m, f, ims[k + 2], x, y);
              if (raya[low(m.modelo) + '|' + low(f.sabor)]) pastilla(ctx, x + f.bx0, y + f.by, x + bx1, 22);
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
      if (!lista.length) { cont.innerHTML = '<div class="mv-vacio">No hay menús disponibles para esta maleta.</div>'; return; }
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
