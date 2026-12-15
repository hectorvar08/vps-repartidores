// Cofre de clientes (15 dic): los números de tus clientes se guardan revueltos (AES-GCM) con una llave
// que sale de TU código. El código no se guarda en ningún lado: ni en la base, ni en el cel, ni en el repo.
// En la base solo queda clientes.tel_cif (letras sin sentido) y ajustes 'candado' (sal + una prueba para saber si el código es correcto).
var COFRE = (function () {
  var ITER = 310000;               // PBKDF2-SHA256
  var PRUEBA = 'vps-cofre-ok';
  var KEY = null, LISTA = null, CERRADO_EN = 0, FALLOS = 0, ESPERA_HASTA = 0;
  var enc = new TextEncoder(), dec = new TextDecoder();

  function b64(buf) { var s = '', a = new Uint8Array(buf); for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); }
  function deB64(t) { var s = atob(t), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  function err(r) { if (r && r.error) throw new Error(r.error.message || String(r.error)); return r; }

  async function derivar(codigo, sal, iter) {
    var base = await crypto.subtle.importKey('raw', enc.encode(String(codigo)), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: sal, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function cifrar(key, texto) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, enc.encode(texto)));
    var o = new Uint8Array(12 + ct.length); o.set(iv); o.set(ct, 12);
    return b64(o);
  }
  async function descifrar(key, t) {
    var a = deB64(t);
    return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: a.slice(0, 12) }, key, a.slice(12)));
  }

  async function candado() {
    var r = err(await sb.from('ajustes').select('valor').eq('clave', 'candado'));
    return r.data && r.data[0] ? r.data[0].valor : null;
  }
  async function todos(campos) {
    var out = [], de = 0;
    while (true) {
      var r = err(await sb.from('clientes').select(campos).order('apodo').range(de, de + 999));
      out = out.concat(r.data || []); if (!r.data || r.data.length < 1000) break; de += 1000;
    }
    return out;
  }
  // Todo número que siga sin revolver se revuelve y se borra el original.
  async function cifrarPendientes() {
    var filas = (await todos('apodo,telefono')).filter(function (f) { return f.telefono; });
    for (var i = 0; i < filas.length; i += 200) {
      var lote = await Promise.all(filas.slice(i, i + 200).map(async function (f) { return { apodo: f.apodo, tel_cif: await cifrar(KEY, String(f.telefono)), telefono: null }; }));
      err(await sb.from('clientes').upsert(lote, { onConflict: 'apodo' }));
    }
    return filas.length;
  }
  async function cargarLista() {
    var filas = await todos('apodo,grupo,tel_cif,telefono');
    LISTA = await Promise.all(filas.map(async function (f) {
      var tel = f.telefono || '';
      if (!tel && f.tel_cif) { try { tel = await descifrar(KEY, f.tel_cif); } catch (e) { tel = ''; } }
      return { apodo: f.apodo, grupo: f.grupo || 'Revisar', tel: tel };
    }));
    return LISTA;
  }

  return {
    abierto: function () { return !!KEY; },
    lista: function () { return LISTA || []; },
    hayCandado: async function () { return !!(await candado()); },
    crear: async function (codigo) {
      if (!/^\d{6,}$/.test(String(codigo))) throw new Error('Usa al menos 6 números.');
      if (await candado()) throw new Error('Ya tienes un código. Ábrelo con ese.');
      var sal = crypto.getRandomValues(new Uint8Array(16));
      KEY = await derivar(codigo, sal, ITER);
      err(await sb.from('ajustes').upsert({ clave: 'candado', valor: { v: 1, sal: b64(sal), iter: ITER, prueba: await cifrar(KEY, PRUEBA), creado: new Date().toISOString() } }));
      await cifrarPendientes();
      return cargarLista();
    },
    abrir: async function (codigo) {
      if (Date.now() < ESPERA_HASTA) throw new Error('Espera ' + Math.ceil((ESPERA_HASTA - Date.now()) / 1000) + ' s para intentar otra vez.');
      var c = await candado(); if (!c) throw new Error('Todavía no tienes código.');
      var k = await derivar(codigo, deB64(c.sal), c.iter || ITER), ok = false;
      try { ok = (await descifrar(k, c.prueba)) === PRUEBA; } catch (e) { ok = false; }
      if (!ok) { FALLOS++; if (FALLOS >= 5) { ESPERA_HASTA = Date.now() + 30000; FALLOS = 0; } throw new Error('Código incorrecto.'); }
      FALLOS = 0; KEY = k;
      await cifrarPendientes();
      return cargarLista();
    },
    cerrar: function () { KEY = null; LISTA = null; },
    // Se cierra solo si la app se queda en segundo plano más de 2 minutos.
    oculto: function () { CERRADO_EN = Date.now(); },
    visible: function () { if (KEY && CERRADO_EN && Date.now() - CERRADO_EN > 120000) { KEY = null; LISTA = null; return true; } CERRADO_EN = 0; return false; },
    grupo: async function (apodo, grupo) {
      err(await sb.from('clientes').update({ grupo: grupo }).eq('apodo', apodo));
      (LISTA || []).forEach(function (x) { if (x.apodo === apodo) x.grupo = grupo; });
    },
    guardar: async function (apodo, tel, grupo, nuevo) {
      if (!KEY) throw new Error('Abre el candado primero.');
      apodo = String(apodo || '').replace(/\s+/g, ' ').trim(); if (!apodo) throw new Error('Escribe el apodo.');
      var t = String(tel || '').replace(/[^\d+]/g, '');
      if (t && t[0] !== '+') t = (t.length === 10 ? '+52' : '+') + t;
      var fila = { apodo: apodo, grupo: grupo || 'Cli', tel_cif: t ? await cifrar(KEY, t) : null, telefono: null };
      if (nuevo) {
        if ((LISTA || []).some(function (x) { return x.apodo.toLowerCase() === apodo.toLowerCase(); })) throw new Error('Ya tienes un cliente con ese apodo.');
        err(await sb.from('clientes').insert(fila));
        (LISTA || []).push({ apodo: apodo, grupo: fila.grupo, tel: t });
      } else {
        err(await sb.from('clientes').update({ tel_cif: fila.tel_cif, telefono: null, grupo: fila.grupo }).eq('apodo', apodo));
        (LISTA || []).forEach(function (x) { if (x.apodo === apodo) { x.tel = t; x.grupo = fila.grupo; } });
      }
    }
  };
})();
