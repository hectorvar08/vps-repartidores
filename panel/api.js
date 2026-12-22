// VPS Admin — conexión con la base propia (Supabase). Arma los mismos datos que daba la hoja
// (la misma forma que el viejo cargar()), así las pantallas no cambian.
var SB_URL = 'https://phwdjcwpmzjbbvtguplr.supabase.co';
var SB_KEY = 'sb_publishable_Grtt9GDtvbze35adJmvzUA_2jJo9HJs';
// 14 dic: cada pedido a la base espera máximo 12 s; si no contesta se toma como "sin señal".
function fetchConTiempo(url, op) {
  var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 12000);
  op = Object.assign({}, op || {});
  if (op.signal) op.signal.addEventListener('abort', function () { ctl.abort(); });
  op.signal = ctl.signal;
  return fetch(url, op).finally(function () { clearTimeout(t); });
}
var sb = window.SB_FAKE || supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true }, global: { fetch: fetchConTiempo } });

var API = (function () {
  var DIAS_S = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var MES_C = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var MIXTO = 'Efectivo y transferencia';
  var FIADO = 'Fiado';   // 15 dic
  var CACHE = null;   // última lectura cruda (para calcular cosas en las funciones que escriben)
  // 14 dic: sin señal. RELOJ = hora en que se anotó (al subir algo que se anotó sin señal, se respeta su hora y su día).
  var RELOJ = null, LOCAL_MODO = false, TMP = null, TMP_USAR = null, REALES = null, SIN_CARGAR = false, ESCRIBIO = false, SIN_RED_HASTA = 0;
  function ahora() { return RELOJ || Date.now(); }

  // ---------- utilidades ----------
  function pad(n) { return ('0' + n).slice(-2); }
  function txt(x) { return String(x === null || x === undefined ? '' : x).replace(/\s+/g, ' ').trim(); }
  function mismo(a, b) { return txt(a).toLowerCase() === txt(b).toLowerCase(); }
  function num(x) { var n = Number(x); return x === '' || x === null || x === undefined || isNaN(n) ? null : n; }
  function redondo(x) { return Math.round(Number(x)); }
  // Fecha de hoy en Mexicali (el día cambia a las 5 a.m.)
  function hoyIso() {
    var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Tijuana', year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(ahora() - 5 * 3600000));
    return p;   // yyyy-mm-dd
  }
  function partes(iso) { return { y: +iso.slice(0, 4), m: +iso.slice(5, 7), d: +iso.slice(8, 10) }; }
  function isoDe(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function diaSemana(iso) { var p = partes(iso); return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(); }
  function diasDelMes(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function serial(iso) { var p = partes(iso); return Date.UTC(p.y, p.m - 1, p.d) / 86400000 + 25569; }
  function dinero(x) { return '$' + Math.round(Number(x) || 0).toLocaleString('en-US'); }
  function err(e) { if (e) throw new Error(e.message || String(e)); }
  // Trae todas las filas (de 1000 en 1000)
  async function todo(tabla, armar) {
    var out = [], de = 0;
    while (true) {
      var q = sb.from(tabla).select('*');
      if (armar) q = armar(q);
      var r = await q.range(de, de + 999);
      err(r.error);
      out = out.concat(r.data || []);
      if (!r.data || r.data.length < 1000) break;
      de += 1000;
    }
    return out;
  }
  function mesActual() { var p = partes(hoyIso()); return { y: p.y, m: p.m, hoy: p.d, n: diasDelMes(p.y, p.m), ini: isoDe(p.y, p.m, 1), fin: isoDe(p.y, p.m, diasDelMes(p.y, p.m)) }; }
  function fechaDia(d) { var M = mesActual(); return isoDe(M.y, M.m, Number(d)); }
  function etiqueta(iso, cero) { var p = partes(iso); return DIAS_S[diaSemana(iso)] + ' ' + (cero ? pad(p.d) : p.d); }
  function horaDe(iso) {   // hora para lo que se anota en un día que no es hoy: mediodía de ese día
    return iso === hoyIso() ? new Date(ahora()).toISOString() : new Date(iso + 'T12:00:00-08:00').toISOString();
  }

  // ---------- lectura ----------
  // 14 dic: lo que ya se bajó se queda guardado en el cel. Cada vez solo se pregunta qué tablas cambiaron
  // (tabla "cambios") y se baja solo eso; de ventas, movimientos y maletas solo las filas nuevas o editadas.
  var porHora = function (q) { return q.order('hora').order('id'); };
  var TABLAS = [
    ['modelos', 'modelos', function (q) { return q.order('orden').order('id'); }],
    ['sabores', 'sabores', function (q) { return q.order('orden').order('id'); }],
    ['stock', 'stock', null, 'siempre'],
    ['ventas', 'ventas', porHora, 'nuevas'],
    ['mayoreo', 'mayoreo', porHora],
    ['mayItems', 'mayoreo_items', function (q) { return q.order('id'); }],
    ['reps', 'ventas_repartidor', porHora],
    ['perdidas', 'perdidas', porHora],
    ['movs', 'movimientos', porHora, 'nuevas'],
    ['garantias', 'garantias', porHora],
    ['dias', 'dias', function (q) { return q.order('dia'); }],
    ['ajustes', 'ajustes', null],
    ['repartidores', 'repartidores', function (q) { return q.order('orden').order('id'); }],
    ['clientes', 'clientes', null],
    ['progreso', 'progreso', function (q) { return q.order('fecha').order('id'); }],
    ['malMovs', 'maleta_movs', porHora, 'nuevas'],
    ['cobros', 'fiado_cobros', porHora]   // 15 dic: lo que pagan de los fiados
  ];
  var CLAVE_DE = {}; TABLAS.forEach(function (t) { CLAVE_DE[t[1]] = t[0]; });
  var CON_HORA = { ventas: 1, mayoreo: 1, ventas_repartidor: 1, perdidas: 1, movimientos: 1, garantias: 1, maleta_movs: 1, fiado_cobros: 1 };
  var LOCAL = null;   // { v, t: {clave: filas}, cam: {tabla: n}, hasta: {clave: actualizado}, borr, completo, sinc }
  var IDB = (function () {
    var dbp = null;
    function db() {
      if (!dbp) dbp = new Promise(function (ok, no) {
        var r = indexedDB.open('vps-panel', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
        r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); };
      });
      return dbp;
    }
    return {
      get: function (k) { return db().then(function (d) { return new Promise(function (ok) { var q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = function () { ok(q.result || null); }; q.onerror = function () { ok(null); }; }); }).catch(function () { return null; }); },
      set: function (k, v) { return db().then(function (d) { return new Promise(function (ok) { var t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = function () { ok(); }; t.onerror = function () { ok(); }; }); }).catch(function () {}); }
    };
  })();
  function ordenar(filas) {
    return filas.sort(function (a, b) { var x = String(a.hora || ''), y = String(b.hora || ''); return x < y ? -1 : x > y ? 1 : (Math.abs(a.id) || 0) - (Math.abs(b.id) || 0); });
  }
  function maxAct(filas) { var m = ''; filas.forEach(function (f) { if (f.actualizado && f.actualizado > m) m = f.actualizado; }); return m; }
  async function leerTodo() {
    var L = LOCAL || (LOCAL = await IDB.get('datos'));
    var cam = null;
    var rc = await sb.from('cambios').select('tabla,n');
    if (rc.error) { if (esDeRed(rc.error)) err(rc.error); } else { cam = {}; rc.data.forEach(function (x) { cam[x.tabla] = Number(x.n); }); }
    var completo = !L || L.v !== 2 || L.completo !== hoyIso() || !cam;
    var nuevo = { v: 2, t: {}, cam: cam || {}, hasta: {}, borr: completo ? 0 : L.borr, completo: hoyIso(), sinc: new Date().toISOString() };
    var cambio = completo || TABLAS.some(function (d) { return d[3] !== 'siempre' && cam[d[1]] !== L.cam[d[1]]; });
    var conNuevas = false, pedidos = TABLAS.map(function (d) {
      var k = d[0], tabla = d[1], viejo = !completo && L.t[k];
      if (viejo && (d[3] === 'siempre' ? !cambio : cam[tabla] === L.cam[tabla])) { nuevo.hasta[k] = L.hasta[k]; return Promise.resolve(viejo); }
      if (viejo && d[3] === 'nuevas' && L.hasta[k]) {
        conNuevas = true;
        var desde = new Date(Date.parse(L.hasta[k]) - 120000).toISOString();   // 2 min de colchón
        return todo(tabla, function (q) { return porHora(q.gt('actualizado', desde)); }).then(function (filas) {
          var porId = {}; viejo.forEach(function (f) { porId[f.id] = f; }); filas.forEach(function (f) { porId[f.id] = f; });
          var out = Object.keys(porId).map(function (i) { return porId[i]; });
          nuevo.hasta[k] = maxAct(filas) > L.hasta[k] ? maxAct(filas) : L.hasta[k];
          return ordenar(out);
        });
      }
      var p = todo(tabla, d[2]).then(function (filas) { if (d[3] === 'nuevas') nuevo.hasta[k] = maxAct(filas); return filas; });
      return k === 'cobros' ? p.catch(function (e) { if (esDeRed(e)) throw e; return []; }) : p;
    });
    if (completo) pedidos.push(sb.from('borrados').select('id').order('id', { ascending: false }).limit(1).then(function (r) { nuevo.borr = r.error || !r.data.length ? 0 : r.data[0].id; }));
    else if (conNuevas) pedidos.push(sb.from('borrados').select('id,tabla,fila').gt('id', L.borr || 0).order('id').then(function (r) { err(r.error); return r.data; }));
    var res = await Promise.all(pedidos);
    TABLAS.forEach(function (d, i) { nuevo.t[d[0]] = res[i]; });
    if (!completo && conNuevas) {
      var bs = res[TABLAS.length] || [];
      bs.forEach(function (b) { var k = CLAVE_DE[b.tabla]; if (k && nuevo.t[k]) nuevo.t[k] = nuevo.t[k].filter(function (f) { return f.id !== b.fila; }); });
      if (bs.length) nuevo.borr = bs[bs.length - 1].id;
    }
    LOCAL = nuevo; IDB.set('datos', nuevo);
    return deLocal(nuevo);
  }
  // Arma lo que usan las pantallas a partir de lo guardado (copia, para poder anotar sin señal encima).
  function deLocal(L) {
    var M = mesActual(), t = JSON.parse(JSON.stringify(L.t));
    var enMes = function (f) { return f.dia >= M.ini && f.dia <= M.fin; };
    var aj = {}; t.ajustes.forEach(function (a) { aj[a.clave] = a.valor; });
    return { M: M, modelos: t.modelos, sabores: t.sabores, stock: t.stock, ventas: t.ventas, mayoreo: t.mayoreo, mayItems: t.mayItems,
             reps: t.reps.filter(enMes), repsTodas: t.reps, perdidas: t.perdidas.filter(enMes), movs: t.movs, garantias: t.garantias, dias: t.dias, aj: aj,
             repartidores: t.repartidores, clientes: t.clientes, progreso: t.progreso, malMovs: t.malMovs, cobros: t.cobros || [], sinc: L.sinc };
  }

  // ---------- corte de un repartidor en un día (21 dic) ----------
  // x = { iso, ventas, cobros (fiados que cobró), suyas (sus ventas propias), gasRep, cobrado }
  // cobrado[quien] = { m: lo que dio, h: cuándo } | false (lo desmarcó) | sin dato. Antes de CORTES_DESDE, sin dato = ya pagado (así lo pidió él).
  var CORTES_DESDE = '2026-12-20';
  function corte(x, quien) {
    var r = { n: 0, efe: 0, tra: 0, sinDesglose: 0, com: 0, pendCom: 0, fio: 0, tuyas: 0, nTuyas: 0 };
    x.ventas.forEach(function (v) {
      if (v.quien !== quien) return;
      var monto = Number(v.precio) || 0;
      r.n++;
      if (v.pago === 'Efectivo') r.efe += monto;
      else if (v.pago === 'Transferencia') r.tra += monto;
      else if (v.pago === FIADO) { r.efe += Number(v.efectivo) || 0; r.fio += monto - (Number(v.efectivo) || 0); }
      else if (v.pago === MIXTO && num(v.efectivo) !== null && num(v.transferencia) !== null) { r.efe += Number(v.efectivo); r.tra += Number(v.transferencia); }
      else r.sinDesglose += monto;
      if (num(v.comision) !== null) r.com += Number(v.comision); else r.pendCom++;
    });
    // Fiados que este repartidor cobró ese día
    x.cobros.forEach(function (c) { if (c.quien === quien) { if (c.pago === 'Efectivo') r.efe += c.monto; else r.tra += c.monto; } });
    // Ventas suyas (a sus clientes): te guarda el precio por pieza
    x.suyas.forEach(function (y) { if (y.repartidor === quien) { r.tuyas += Number(y.precio) || 0; r.nTuyas++; } });
    r.total = r.efe + r.tra + r.sinDesglose;
    r.gas = Number((x.gasRep || {})[quien]) || 0;
    r.entrega = r.efe + r.tuyas - r.com - r.gas;
    var c = (x.cobrado || {})[quien];
    r.dio = c ? num(c.m) : null;
    // Si después de cobrarle entra otra venta de ese día, sale lo que falta
    r.debe = c ? (r.dio === null ? 0 : Math.max(0, r.entrega - r.dio)) : c === undefined && x.iso < CORTES_DESDE ? 0 : r.entrega;
    return r;
  }
  // Quiénes tienen corte ese día (tú no)
  function corteQuienes(x) {
    var o = [], pon = function (q) { if (q && q !== 'Héctor' && o.indexOf(q) < 0) o.push(q); };
    x.ventas.forEach(function (v) { pon(v.quien); }); x.cobros.forEach(function (c) { pon(c.quien); }); x.suyas.forEach(function (y) { pon(y.repartidor); });
    return o;
  }

  function armar(R) {
    var M = R.M, A = R.aj, metas = A.metas || {}, neg = A.negocio || {};
    var porVenta = Number(neg.restock_por_venta) || 370, extraMay = Number(neg.extra_mayoreo_pieza) || 20;
    var costoModelo = {}; R.modelos.forEach(function (m) { costoModelo[m.nombre.toLowerCase()] = Number(m.costo) || 0; });

    // Mayoreo por pedido (con sus totales, igual que la hoja)
    var itemsDe = {}; R.mayItems.forEach(function (i) { (itemsDe[i.pedido_id] = itemsDe[i.pedido_id] || []).push(i); });
    var pedidos = R.mayoreo.map(function (p) {
      var it = itemsDe[p.id] || [], pz = 0, tot = 0, cos = 0;
      it.forEach(function (i) { var c = (num(i.costo) !== null ? Number(i.costo) : costoModelo[txt(i.modelo).toLowerCase()] || 0) * i.piezas; pz += i.piezas; tot += Number(i.total) || 0; cos += c; i._costoTot = c; });
      var com = Number(p.comision) || 0;  // 11 dic: comisión del mayoreo (si lo entregó un repartidor)
      return { p: p, items: it, piezas: pz, total: tot, costo: cos, comision: com, ganancia: tot - cos - com, restock: cos + extraMay * pz };
    });

    // ----- Ventas del mes, por día -----
    R.ventas = R.ventas.filter(function (v) { return !v.deshecha; });
    var ventasMes = R.ventas.filter(function (v) { return v.dia >= M.ini && v.dia <= M.fin; });
    var diasInfo = {}; R.dias.forEach(function (x) { diasInfo[x.dia] = x; });
    var ventas = [];
    for (var d = 1; d <= M.n; d++) {
      var iso = isoDe(M.y, M.m, d);
      ventas.push({ etiqueta: etiqueta(iso), fila: d, cerrado: !!(diasInfo[iso] && diasInfo[iso].cerrado), libres: 0,
        ventas: ventasMes.filter(function (v) { return v.dia === iso; }).map(function (v) {
          return { fila: v.id, hora: v.hora || '', modelo: v.modelo, sabor: v.sabor, precio: num(v.precio), costo: num(v.costo), comision: num(v.comision),
                   ganancia: num(v.ganancia), pago: v.pago || '', quien: v.quien || '', origen: v.origen || '', cliente: v.cliente || '',
                   efectivo: num(v.efectivo), transferencia: num(v.transferencia) };
        }) });
    }

    // ----- Stock -----
    var stockDe = {}; R.stock.forEach(function (s) { stockDe[s.sabor_id] = s; });
    var piezasTot = 0, valorTot = 0;
    var modelos = R.modelos.filter(function (m) { return m.activo; }).map(function (m) {
      var sab = R.sabores.filter(function (s) { return s.modelo_id === m.id && s.activo; }).map(function (s) {
        var st = stockDe[s.id] || { piezas: 0 }, p = Number(st.piezas) || 0;
        var casa = st.casa === undefined || st.casa === null ? p : Number(st.casa) || 0, enMal = Number(st.maletas) || 0;
        var desde = s.conteo_en || '0000';
        var vendidas = R.ventas.filter(function (v) { return v.hora > desde && mismo(v.modelo, m.nombre) && mismo(v.sabor, s.nombre); }).length;
        var entradas = R.movs.filter(function (x) { return x.tipo === 'Entrada' && x.hora > desde && mismo(x.modelo, m.nombre) && mismo(x.sabor, s.nombre); })
          .reduce(function (a, x) { return a + x.piezas; }, 0);
        return { sabor: s.nombre, fila: s.id, piezas: p, objetivo: num(s.objetivo), faltan: s.objetivo ? Math.max(s.objetivo - p, 0) : null,
                 conteo: num(s.conteo), vendidas: vendidas, entradas: entradas, casa: casa, maletas: enMal };
      });
      var pz = sab.reduce(function (a, s) { return a + s.piezas; }, 0);
      piezasTot += pz; valorTot += (Number(m.costo) || 0) * pz;
      return { nombre: m.nombre, fila: m.id, piezas: pz, costo: num(m.costo), objetivo: num(m.objetivo), sabores: sab };
    });
    var costoProm = piezasTot ? valorTot / piezasTot : 0;

    // ----- Maletas de los repartidores (6 dic) -----
    var maletas = maletasDe(R);

    // ----- Cierre diario (todos los días con datos, para restock acumulado) -----
    var cierreDe = function (iso) {
      var vs = R.ventas.filter(function (v) { return v.dia === iso; });
      var ps = pedidos.filter(function (x) { return x.p.dia === iso && x.piezas > 0; });
      var rs = R.reps.filter(function (x) { return x.dia === iso; });
      var men = vs.length, myn = ps.length, mypz = ps.reduce(function (a, x) { return a + x.piezas; }, 0);
      var gan = vs.reduce(function (a, v) { return a + (Number(v.ganancia) || 0); }, 0) + ps.reduce(function (a, x) { return a + x.ganancia; }, 0);
      var restock = men * porVenta + ps.reduce(function (a, x) { return a + x.restock; }, 0) + rs.reduce(function (a, x) { return a + (Number(x.restock) || 0); }, 0);
      return { men: men, myn: myn, mypz: mypz, gan: gan, restock: restock, reps: rs.length };
    };
    var dias = [];
    for (var d2 = 1; d2 <= M.n; d2++) {
      var iso2 = isoDe(M.y, M.m, d2), c = cierreDe(iso2), info = diasInfo[iso2] || {};
      var total = c.men + c.myn;
      var perd = R.perdidas.filter(function (x) { return x.dia === iso2; }).length;
      dias.push({ d: d2, etiqueta: etiqueta(iso2, true), ventas: total, ganancia: c.gan, gasolina: num(info.gasolina), gasRep: info.gas_rep || {}, cobrado: info.cobrado || {}, perdidas: perd,
                  repartidores: c.reps, restock: total + c.reps ? c.restock : 0,
                  crecio: c.restock && costoProm ? Math.round((c.restock / costoProm - (c.men + c.mypz) - c.reps) * 10) / 10 : null,
                  desglose: total ? c.men + ' menudeo + ' + c.myn + ' mayoreo = ' + total + (c.mypz ? ' (' + c.mypz + ' piezas de mayoreo)' : '') : '' });
    }

    // ----- Restock disponible (desde el arranque de la base) -----
    var desde = neg.restock_inicial_desde || M.ini;
    var guardado = Number(neg.restock_inicial) || 0, diasVistos = {};
    R.ventas.forEach(function (v) { if (v.dia >= desde) diasVistos[v.dia] = 1; });
    pedidos.forEach(function (x) { if (x.p.dia >= desde) diasVistos[x.p.dia] = 1; });
    R.reps.forEach(function (x) { if (x.dia >= desde) diasVistos[x.dia] = 1; });
    Object.keys(diasVistos).forEach(function (iso) { guardado += cierreDe(iso).restock; });
    var gastado = R.movs.filter(function (x) { return x.tipo === 'Entrada' && (x.dia || '') >= desde; }).reduce(function (a, x) {
      var cu = num(x.costo) !== null ? Number(x.costo) : costoModelo[txt(x.modelo).toLowerCase()] || 0; return a + x.piezas * cu;
    }, 0);
    var restockDisp = guardado - gastado;

    // ----- Actividad -----
    var campos = A.actividad_campos || ['📸 Seguidos en IG', '🛒 Publicaciones Marketplace', '💬 Historias WhatsApp', '📱 Historias Instagram', '🏷️ Apodar clientes y quitar etiquetas'];
    var md = metas.dia || {};
    var actDias = [];
    for (var d3 = 1; d3 <= M.n; d3++) {
      var a = (diasInfo[isoDe(M.y, M.m, d3)] || {}).actividad || {};
      var vals = campos.map(function (k) { return num(a[k]); });
      var cumple = (Number(vals[0]) >= (md.seguidos || 1e9)) + (Number(vals[1]) >= (md.marketplace || 1e9)) + (Number(vals[2]) >= (md.historias || 1e9)) + (Number(vals[3]) >= 2) + (Number(vals[4]) >= 1);
      actDias.push({ vals: vals, estado: vals.some(function (x) { return x !== null; }) || d3 < M.hoy ? cumple + ' de 5' + (cumple === 5 ? ' ✅' : '') : '' });
    }

    // ----- Metas -----
    var hoyC = dias[M.hoy - 1] || { ventas: 0, ganancia: 0 }, actHoy = actDias[M.hoy - 1].vals;
    var dow = diaSemana(isoDe(M.y, M.m, M.hoy)), lunes = M.hoy - ((dow + 6) % 7);
    var sIni = Math.max(1, lunes), sFin = Math.min(M.n, lunes + 6);
    var sumaDias = function (f, a1, b1) { var s = 0; for (var i = a1; i <= b1; i++) s += Number(f(i)) || 0; return s; };
    var actSum = function (k, a1, b1) { return sumaDias(function (i) { return actDias[i - 1].vals[k]; }, a1, b1); };
    var faltan = function (o, l) { return !o ? '' : l >= o ? '¡Listo! 🎉' : o - l; };
    var metaFila = function (fila, nombre, obj, llevo, modo) {
      var av = obj ? llevo / obj : null, estado, porDia = '—';
      if (!obj) estado = 'Por definir';
      else if (av >= 1) estado = '✅ Cumplida';
      else if (modo === 'dia') estado = av >= 0.66 ? '🟡 Ya casi' : '🔴 Échale';
      else if (modo === 'semana') estado = av >= (M.hoy - sIni + 1) / (sFin - sIni + 1) ? '🟢 Vas a buen ritmo' : '🟠 Vas atrasado';
      else estado = av >= M.hoy / M.n ? '🟢 Vas a buen ritmo' : '🟠 Vas atrasado';
      if (obj && av < 1 && modo === 'semana') porDia = Math.ceil((obj - llevo) / (sFin - M.hoy + 1));
      if (obj && av < 1 && modo === 'mes') porDia = Math.ceil((obj - llevo) / (M.n - M.hoy + 1));
      return { fila: fila, meta: nombre, objetivo: obj || null, llevo: llevo, faltan: faltan(obj, llevo), avance: av, estado: estado, porDia: modo === 'dia' ? '' : String(porDia) };
    };
    var ms = metas.semana || {}, mm = metas.mes || {};
    var metaDia = [
      metaFila(7, '💰 Ventas', md.ventas, hoyC.ventas, 'dia'), metaFila(8, '💵 Ganancia', md.ganancia, hoyC.ganancia, 'dia'),
      metaFila(9, '📸 Seguidos en Instagram', md.seguidos, Number(actHoy[0]) || 0, 'dia'), metaFila(10, '🛒 Publicaciones en Marketplace', md.marketplace, Number(actHoy[1]) || 0, 'dia'),
      metaFila(11, '💬 Historias en WhatsApp', md.historias, Number(actHoy[2]) || 0, 'dia')];
    var semV = sumaDias(function (i) { return dias[i - 1].ventas; }, sIni, sFin), semG = sumaDias(function (i) { return dias[i - 1].ganancia; }, sIni, sFin);
    var metaSem = [
      metaFila(15, '💰 Ventas', ms.ventas, semV, 'semana'), metaFila(16, '💵 Ganancia', ms.ganancia, semG, 'semana'),
      metaFila(17, '📸 Seguidos en Instagram', ms.seguidos, actSum(0, sIni, sFin), 'semana'), metaFila(18, '🛒 Publicaciones en Marketplace', ms.marketplace, actSum(1, sIni, sFin), 'semana'),
      metaFila(19, '💬 Historias en WhatsApp', ms.historias, actSum(2, sIni, sFin), 'semana')];
    var mesV = dias.reduce(function (s, x) { return s + x.ventas; }, 0), mesG = dias.reduce(function (s, x) { return s + x.ganancia; }, 0);
    var diasMeta = dias.filter(function (x) { return md.ventas && x.ventas >= md.ventas; }).length;
    var escal = (A.escalones || [200, 250, 300, 400, 500, 600, 700, 800]).map(Number);
    var escObj = escal.filter(function (x) { return x > piezasTot; })[0] || Math.max.apply(null, escal);
    var mDias = metaFila(28, '🔥 Días que llegué a mi meta de ventas', mm.dias_meta, diasMeta, 'mes');
    mDias.estado = mDias.avance >= 1 ? '✅ Cumplida' : diasMeta + (M.n - M.hoy) >= (mm.dias_meta || 0) ? '🟢 Todavía se puede' : '🔴 Ya no alcanza'; mDias.porDia = '—';
    var mStock = metaFila(29, '📦 Piezas en stock (escalón actual)', escObj, piezasTot, 'mes'); mStock.estado = 'Por definir'; mStock.porDia = '—';
    var metaMes = [
      metaFila(23, '💰 Ventas', mm.ventas, mesV, 'mes'), metaFila(24, '💵 Ganancia', mm.ganancia, mesG, 'mes'),
      metaFila(25, '📸 Seguidos en Instagram', mm.seguidos, actSum(0, 1, M.n), 'mes'), metaFila(26, '🛒 Publicaciones en Marketplace', mm.marketplace, actSum(1, 1, M.n), 'mes'),
      metaFila(27, '💬 Historias en WhatsApp', mm.historias, actSum(2, 1, M.n), 'mes'), mDias, mStock];
    var vaAqui = escal.indexOf(escObj);
    var escalones = escal.map(function (o, i) {
      return { fila: 40 + i, meta: 'Escalón ' + (i + 1), objetivo: o, llevo: piezasTot, faltan: Math.max(o - piezasTot, 0), avance: o ? piezasTot / o : 0,
               estado: piezasTot >= o ? '✅ Logrado' : i === vaAqui ? '👉 Vas aquí' : '⏳ Pendiente' };
    });
    var cumplidas = metaDia.filter(function (x) { return x.avance >= 1; }).length;
    var hoyIsoS = isoDe(M.y, M.m, M.hoy);
    var crecioHoy = dias[M.hoy - 1].crecio || 0, crecioMes = dias.reduce(function (s, x) { return s + (x.crecio || 0); }, 0);
    var compraPz = costoProm ? restockDisp / costoProm : 0;
    var metasOut = {
      hoyEs: 'Hoy es ' + DIAS_S[dow].toLowerCase() + ' ' + pad(M.hoy) + ' de ' + MESES[M.m - 1] + '  ·  Semana (del ' + sIni + ' al ' + sFin + ')  ·  Día ' + M.hoy + ' de ' + M.n,
      resumen: 'Hoy llevas ' + cumplidas + ' de 5 metas cumplidas', dia: metaDia, semana: metaSem, semanaTitulo: '📅 METAS DE LA SEMANA', mes: metaMes,
      negocio: [
        { fila: 33, dato: 'Guardado para restock por cada venta', valor: dinero(porVenta), num: porVenta },
        { fila: 34, dato: 'Participación de repartidores (objetivo)', valor: Math.round((Number(neg.participacion_repartidores) || 0) * 100) + '%', num: Number(neg.participacion_repartidores) || 0 },
        { fila: 35, dato: 'Extra de restock por pieza de mayoreo (se suma al costo)', valor: dinero(extraMay), num: extraMay },
        { fila: 36, dato: 'Restock con el que arrancó la app (' + desde + ')', valor: dinero(neg.restock_inicial), num: Number(neg.restock_inicial) || 0 }],
      escalonTxt: 'Hoy tienes ' + piezasTot + ' piezas  ·  Escalón ' + (vaAqui + 1) + ' de ' + escal.length + ': llegar a ' + escObj + '  ·  Te faltan ' + Math.max(escObj - piezasTot, 0),
      escalones: escalones,
      restock: [
        { fila: 51, dato: '💰 Restock guardado', valor: dinero(guardado), num: guardado },
        { fila: 52, dato: '🛒 Ya gastado en resurtir', valor: dinero(gastado), num: gastado },
        { fila: 53, dato: '🏦 Restock disponible (si sale en negativo, es lo que te debes a ti)', valor: dinero(restockDisp), num: restockDisp },
        { fila: 54, dato: '📦 Con ese dinero compras aprox. (piezas)', valor: String(Math.round(compraPz)), num: compraPz },
        { fila: 55, dato: '🎯 Si resurtes hoy, llegarías a (piezas)', valor: String(Math.round(piezasTot + compraPz)), num: piezasTot + compraPz },
        { fila: 56, dato: '🌱 Creciste hoy (piezas)', valor: String(crecioHoy), num: crecioHoy },
        { fila: 57, dato: '🌱 Creciste este mes (piezas)', valor: String(Math.round(crecioMes * 10) / 10), num: crecioMes }]
    };

    // ----- Perdidas -----
    var motivosLista = A.motivos_perdidas || [];
    var perdidas = { dias: [], motivos: [] };
    for (var d4 = 1; d4 <= M.n; d4++) {
      var iso4 = isoDe(M.y, M.m, d4);
      perdidas.dias.push({ etiqueta: etiqueta(iso4, true), fila: d4, items: R.perdidas.filter(function (x) { return x.dia === iso4; }).map(function (x) {
        return { fila: x.id, modelo: x.modelo || '', sabor: x.sabor || '', ganancia: num(x.ganancia), motivo: x.motivo || '', notas: x.notas || '' };
      }) });
    }
    perdidas.motivos = motivosLista.map(function (mo) { return { motivo: mo, veces: R.perdidas.filter(function (x) { return x.motivo === mo; }).length }; });

    // ----- Ventas a repartidores -----
    var repartidores = R.reps.map(function (x) {
      return { fila: x.id, dia: etiqueta(x.dia, true), repartidor: x.repartidor, modelo: x.modelo, sabor: x.sabor, precio: num(x.precio), restock: num(x.restock), pago: x.pago || '' };
    });

    // ----- Mayoreo del mes -----
    var mayoreo = pedidos.filter(function (x) { return x.p.dia >= M.ini && x.p.dia <= M.fin; }).map(function (x) {
      return { fila: x.p.id, fecha: String(serial(x.p.dia)), dia: partes(x.p.dia).d, piezas: x.piezas, total: x.total, costo: x.costo, ganancia: x.ganancia, restock: x.restock, comision: x.comision, quien: x.p.quien || '',
               renglones: x.items.length, notas: x.p.notas || '', pago: x.p.pago || '',
               items: x.items.map(function (i, k) { return { fila: i.id, modelo: i.modelo, sabor: i.sabor, piezas: i.piezas, total: num(i.total), pago: x.p.pago || '', notas: k === 0 ? (x.p.notas || '') : '' }; }) };
    });

    // ----- Clientes -----
    var hoyS = serial(hoyIso()), porCli = {};
    R.ventas.forEach(function (v) {
      var c = txt(v.cliente); if (!c || /^cliente nuevo$/i.test(c)) return;
      var k = c.toLowerCase(), o = porCli[k] || (porCli[k] = { cliente: c, dias: {}, piezas: 0, ganancia: 0, ultimo: '', sab: {}, ori: {} });
      o.dias[v.dia] = 1; o.piezas++; o.ganancia += Number(v.ganancia) || 0; if (v.dia > o.ultimo) o.ultimo = v.dia;
      var s = v.sabor + ' (' + v.modelo + ')'; o.sab[s] = (o.sab[s] || 0) + 1;
      if (v.origen) o.ori[v.origen] = (o.ori[v.origen] || 0) + 1;
    });
    var moda = function (o) { var b = '', n = 0; Object.keys(o).forEach(function (k) { if (o[k] > n) { n = o[k]; b = k; } }); return b; };
    var lista = Object.keys(porCli).map(function (k) {
      var o = porCli[k], hace = hoyS - serial(o.ultimo), p = partes(o.ultimo);
      return { cliente: o.cliente, pedidos: Object.keys(o.dias).length, piezas: o.piezas, ganancia: o.ganancia, ultimo: p.d + ' ' + MES_C[p.m - 1],
               hace: hace <= 0 ? 'Hoy' : hace === 1 ? '1 día' : hace + ' días', dias: Math.max(hace, 0), sabor: moda(o.sab),
               estado: hace > 21 ? '🔴 Se te está yendo' : hace >= 14 ? '🟡 Escríbele' : '🟢 Al día', llego: moda(o.ori) || '–', _pri: hace > 21 ? 2 : hace >= 14 ? 1 : 3 };
    }).sort(function (a, b) { return a._pri - b._pri || b.ganancia - a.ganancia; });
    // 15 dic: tus conocidos y los de mayoreo sin compras no cuentan como clientes (están en el cofre 🔒).
    R.clientes.forEach(function (c) {
      if (porCli[txt(c.apodo).toLowerCase()] || c.grupo === 'Conocidos' || c.grupo === 'Mayoreo' || c.grupo === 'Revisar') return;
      lista.push({ cliente: c.apodo, pedidos: 0, piezas: 0, ganancia: 0, ultimo: '–', hace: '', dias: null, sabor: '', estado: '⚪ Sin compras', llego: '–' });
    });
    // Los números ya no viajan aquí: se guardan revueltos y solo se ven en el cofre con tu código.
    var grupoDe = {}; R.clientes.forEach(function (c) { grupoDe[txt(c.apodo).toLowerCase()] = c.grupo || ''; });
    lista.forEach(function (c) { c.grupo = grupoDe[txt(c.cliente).toLowerCase()] || ''; delete c._pri; });
    var ori = ((A.listas || {}).origenes || ['WhatsApp', 'Marketplace', 'Instagram', 'Grupo']);
    var totO = ventasMes.filter(function (v) { return v.origen; }).length;
    var origen = ori.map(function (o) {
      var vs = ventasMes.filter(function (v) { return v.origen === o; });
      return { origen: o, ventas: vs.length, pct: totO ? Math.round(vs.length / totO * 100) + '%' : '0%', ganancia: dinero(vs.reduce(function (a, v) { return a + (Number(v.ganancia) || 0); }, 0)) };
    });
    var mejor = origen.slice().sort(function (a, b) { return b.ventas - a.ventas; })[0];

    // ----- Configuración -----
    var L = A.listas || {}, precios = {};
    R.modelos.forEach(function (m) { if (Number(m.precio) > 0) precios[m.nombre] = Number(m.precio); });
    var nombresRep = R.repartidores.filter(function (x) { return x.activo; }).map(function (x) { return x.nombre; });
    var config = { precios: precios, repartidores: nombresRep, quien: (L.quien_extra || ['Héctor']).concat(nombresRep),
                   pagos: (L.pagos || ['Efectivo', 'Transferencia', MIXTO]).filter(function (p) { return p !== FIADO; }).concat([FIADO]), mixto: MIXTO, fiado: FIADO, origenes: ori };

    // ----- Fiados (15 dic): quién debe y cuánto. Lo que pagan después entra el día que lo pagan. -----
    var cobrosDe = {}; (R.cobros || []).forEach(function (c) { (cobrosDe[c.venta_id] = cobrosDe[c.venta_id] || []).push(c); });
    var fiados = R.ventas.filter(function (v) { return v.pago === FIADO; }).map(function (v) {
      var cs = (cobrosDe[v.id] || []).map(function (c) { return { id: c.id, dia: c.dia, etiqueta: etiqueta(c.dia), monto: Number(c.monto) || 0, pago: c.pago, quien: c.quien || '' }; });
      var pagado = Number(v.efectivo) || 0, cobrado = cs.reduce(function (a, c) { return a + c.monto; }, 0);
      return { fila: v.id, iso: v.dia, dia: etiqueta(v.dia), dias: Math.round((Date.parse(hoyIso()) - Date.parse(v.dia)) / 86400000), modelo: v.modelo, sabor: v.sabor,
               precio: Number(v.precio) || 0, pagado: pagado, cobrado: cobrado, debe: Math.max(0, (Number(v.precio) || 0) - pagado - cobrado),
               quien: v.quien || '', cliente: v.cliente || '', cobros: cs };
    });
    // Cobros de fiado del mes por día (para el dinero de cada día y el corte)
    var cobrosMes = [];
    fiados.forEach(function (f) { f.cobros.forEach(function (c) { if (c.dia >= M.ini && c.dia <= M.fin)
      cobrosMes.push({ id: c.id, d: partes(c.dia).d, monto: c.monto, pago: c.pago, quien: c.quien, cliente: f.cliente, que: f.modelo + ' · ' + f.sabor }); }); });

    // ----- Cortes de meses pasados que no te han pagado (21 dic): salen en Pendientes -----
    var pasados = {}, cortesPasados = [];
    var enPasado = function (iso) {
      if (iso >= M.ini) return null;
      var info = diasInfo[iso] || {}, cob = info.cobrado || {};
      if (iso < CORTES_DESDE && !Object.keys(cob).some(function (q) { return cob[q] === false; })) return null;
      return pasados[iso] || (pasados[iso] = { iso: iso, etiqueta: etiqueta(iso) + ' de ' + MESES[partes(iso).m - 1], ventas: [], cobros: [], suyas: [], gasRep: info.gas_rep || {}, cobrado: cob });
    };
    R.ventas.forEach(function (v) { var x = enPasado(v.dia); if (x) x.ventas.push({ quien: v.quien || '', precio: num(v.precio), pago: v.pago || '', efectivo: num(v.efectivo), transferencia: num(v.transferencia), comision: num(v.comision) }); });
    (R.cobros || []).forEach(function (c) { var x = enPasado(c.dia); if (x) x.cobros.push({ quien: c.quien || '', monto: Number(c.monto) || 0, pago: c.pago }); });
    (R.repsTodas || []).forEach(function (y) { var x = enPasado(y.dia); if (x) x.suyas.push({ repartidor: y.repartidor, precio: num(y.precio) }); });
    Object.keys(pasados).sort().forEach(function (iso) { var x = pasados[iso]; if (corteQuienes(x).some(function (q) { return corte(x, q).debe; })) cortesPasados.push(x); });

    // ----- Garantías -----
    var garantias = R.garantias.map(function (g) {
      return { fila: g.id, fecha: serial(g.dia || hoyIso()), dia: g.dia ? etiqueta(g.dia) : '', quien: g.quien || '', modelo: g.modelo || '', sabor: g.sabor || '', falla: g.falla || '',
               mEnt: g.m_ent || '', sEnt: g.s_ent || '', estado: g.estado || 'Pendiente', fechaRep: g.fecha_rep ? serial(g.fecha_rep.slice(0, 10)) : null,
               repCon: g.rep_con || '', vFila: g.venta_id || null, firma: '' };
    });

    // ----- Progreso mes con mes -----
    var prog = A.progreso || {}, diasTodos = {};
    R.ventas.forEach(function (v) { diasTodos[v.dia] = 1; }); pedidos.forEach(function (x) { diasTodos[x.p.dia] = 1; });
    var diario = Object.keys(diasTodos).sort().filter(function (iso) { return iso <= hoyIso(); }).map(function (iso) {
      var c = cierreDe(iso);
      return { f: iso, menudeo: c.men, mypz: c.mypz, myn: c.myn, gan: c.gan, cli: iso === hoyIso() ? lista.length : null, st: iso === hoyIso() ? piezasTot : null };
    });
    var progreso = { inicio: prog.inicio || M.ini, tope: Number(prog.tope) || 0, diario: diario, hoy: hoyIso(), mesHoja: M.ini.slice(0, 7),
                     mano: R.progreso.map(function (x) { return { f: x.fecha, seg: num(x.seguidores), vis: num(x.vistas), cli: num(x.clientes), cliApp: num(x.clientes_app) }; }) };

    return {
      hoy: M.hoy, mes: MESES[M.m - 1] + ' ' + M.y, ventas: ventas, dias: dias, metaVentasMes: Number(mm.ventas) || 500,
      actividad: { campos: campos, dias: actDias }, metas: metasOut,
      stock: { modelos: modelos, hayConteo: R.sabores.some(function (s) { return s.conteo !== null; }), metaStock: escObj, restockDisp: restockDisp, piezas: piezasTot, valor: valorTot },
      perdidas: perdidas, repartidores: repartidores, mayoreo: mayoreo,
      clientes: { lista: lista, origen: origen, mejor: mejor && mejor.ventas ? mejor.origen : '' },
      config: config, fiados: fiados, cobrosFiado: cobrosMes, cortesPasados: cortesPasados, garantias: garantias, progreso: progreso, maletas: maletas, hora: R.sinc || new Date().toISOString(),
      cola: { n: COLA.length, fallos: FALLOS.slice(), sinRed: !hayRed() }
    };
  }

  var MALETAS = ['André', 'Alexis'];
  // Cada maleta: lo que trae (por sabor), lo que vendió desde el último surtido y sus movimientos.
  function maletasDe(R) {
    var movs = R.malMovs || [];
    // Solo André y Alexis tienen maleta (6 dic). Si algún otro llegara a tener movimientos, también sale.
    var nombres = MALETAS.slice();
    movs.forEach(function (m) { if (!nombres.some(function (n) { return mismo(n, m.repartidor); })) nombres.push(m.repartidor); });
    var orden = {}; R.modelos.forEach(function (m, i) { orden[m.nombre.toLowerCase()] = i; });
    var porSabor = function (lista) {
      var o = {};
      lista.forEach(function (x) {
        var k = txt(x.modelo).toLowerCase() + '|' + txt(x.sabor).toLowerCase();
        if (!o[k]) o[k] = { modelo: txt(x.modelo), sabor: txt(x.sabor), piezas: 0 };
        o[k].piezas += x.n;
      });
      return Object.keys(o).map(function (k) { return o[k]; }).sort(function (a, b) {
        return (orden[a.modelo.toLowerCase()] || 0) - (orden[b.modelo.toLowerCase()] || 0) || a.modelo.localeCompare(b.modelo) || a.sabor.localeCompare(b.sabor);
      });
    };
    return nombres.map(function (n) {
      var mm = movs.filter(function (m) { return mismo(m.repartidor, n); });
      var vm = R.ventas.filter(function (v) { return mismo(v.maleta, n); });
      // 15 dic: "ventas tuyas" del repartidor que salieron de su maleta (1 renglón por pieza)
      (R.repsTodas || []).forEach(function (r) { if (mismo(r.maleta, n)) for (var k = 0; k < (Number(r.piezas) || 1); k++) vm.push({ modelo: r.modelo, sabor: r.sabor, hora: r.hora }); });
      vm.sort(function (a, b) { return String(a.hora) < String(b.hora) ? -1 : 1; });
      var trae = porSabor(mm.map(function (m) { return { modelo: m.modelo, sabor: m.sabor, n: m.piezas }; })
                   .concat(vm.map(function (v) { return { modelo: v.modelo, sabor: v.sabor, n: -1 }; }))).filter(function (x) { return x.piezas !== 0; });
      var surt = mm.filter(function (m) { return m.tipo === 'Surtir'; }), ult = surt.length ? surt[surt.length - 1].hora : null;
      var desde = ult || (mm.length ? mm[0].hora : null);
      var vendio = desde ? porSabor(vm.filter(function (v) { return v.hora > desde; }).map(function (v) { return { modelo: v.modelo, sabor: v.sabor, n: 1 }; })) : [];
      var deCasa = desde ? porSabor(R.ventas.filter(function (v) { return !v.maleta && mismo(v.quien, n) && v.hora > desde; }).map(function (v) { return { modelo: v.modelo, sabor: v.sabor, n: 1 }; })) : [];
      // Pendiente de reponer (8 dic): lo que vendió de su maleta después del último surtido de ESE sabor.
      var ultSab = {};
      mm.forEach(function (m) { if (m.tipo === 'Surtir' && m.piezas > 0) { var k = txt(m.modelo).toLowerCase() + '|' + txt(m.sabor).toLowerCase(); if (!ultSab[k] || m.hora > ultSab[k]) ultSab[k] = m.hora; } });
      var pend = porSabor(vm.filter(function (v) { var k = txt(v.modelo).toLowerCase() + '|' + txt(v.sabor).toLowerCase(); return !ultSab[k] || v.hora > ultSab[k]; })
                   .map(function (v) { return { modelo: v.modelo, sabor: v.sabor, n: 1 }; }));
      var hist = mm.slice(-40).reverse().map(function (m) { return { fila: m.id, hora: m.hora, dia: m.dia ? etiqueta(m.dia) : '', tipo: m.tipo, modelo: m.modelo, sabor: m.sabor, piezas: m.piezas, notas: m.notas || '' }; });
      return { nombre: n, piezas: trae.reduce(function (a, x) { return a + Math.max(0, x.piezas); }, 0), trae: trae, ultimoSurtido: ult,
               vendio: vendio, deCasa: deCasa, pend: pend, historial: hist, tiene: mm.length > 0 };
    });
  }

  async function cargar() {
    if (LOCAL_MODO || SIN_CARGAR) return armar(CACHE);   // sin señal: se arma con lo guardado + lo anotado
    CACHE = await leerTodo(); await aplicarCola(); return armar(CACHE);
  }

  // ---------- escritura ----------
  // Con señal va a la base. Sin señal (LOCAL_MODO) el mismo cambio se hace en lo guardado en el cel y se sube después.
  function filasDe(t) { var k = CLAVE_DE[t]; return k && CACHE[k] ? CACHE[k] : null; }
  function idTemporal() { return TMP_USAR && TMP_USAR.length ? TMP_USAR.shift() : -(Date.now() * 100 + Math.floor(Math.random() * 100)); }
  function ponerHora(t, o) { if (RELOJ && CON_HORA[t] && !o.hora) o.hora = new Date(RELOJ).toISOString(); return o; }
  async function ins(t, o) {
    var lista = (Array.isArray(o) ? o : [o]).map(function (x) { return ponerHora(t, Object.assign({}, x)); });
    if (LOCAL_MODO) {
      var filas = filasDe(t);
      var hechas = lista.map(function (x) {
        var f = Object.assign({ id: idTemporal(), hora: new Date(ahora()).toISOString(), _sinSubir: true }, x);
        if (t === 'ventas') f.ganancia = (Number(f.precio) || 0) - (Number(f.costo) || 0) - (Number(f.comision) || 0);
        TMP.push(f.id); if (filas) filas.push(f);
        return f;
      });
      return hechas;
    }
    var r = await sb.from(t).insert(Array.isArray(o) ? lista : lista[0]).select(); err(r.error); ESCRIBIO = true;
    if (REALES) (r.data || []).forEach(function (f) { REALES.push(f.id); });
    return r.data;
  }
  async function upd(t, o, campo, val) {
    if (LOCAL_MODO) {
      (filasDe(t) || []).forEach(function (f) {
        if (f[campo] === val) { Object.assign(f, o); if (t === 'ventas') f.ganancia = (Number(f.precio) || 0) - (Number(f.costo) || 0) - (Number(f.comision) || 0); }
      });
      return;
    }
    var r = await sb.from(t).update(o).eq(campo, val); err(r.error); ESCRIBIO = true;
  }
  async function del(t, campo, val) {
    if (LOCAL_MODO) { var k = CLAVE_DE[t]; if (k && CACHE[k]) CACHE[k] = CACHE[k].filter(function (f) { return f[campo] !== val; }); return; }
    var r = await sb.from(t).delete().eq(campo, val); err(r.error); ESCRIBIO = true;
  }
  async function filaDia(iso) {
    if (LOCAL_MODO) return CACHE.dias.filter(function (x) { return x.dia === iso; })[0] || {};
    var r = await sb.from('dias').select('*').eq('dia', iso); err(r.error);
    return (r.data || [])[0] || {};
  }
  async function upsertDia(iso, cambios) {
    var o = Object.assign({ dia: iso }, await filaDia(iso), cambios);
    if (LOCAL_MODO) {
      var f = CACHE.dias.filter(function (x) { return x.dia === iso; })[0];
      if (f) Object.assign(f, o); else { CACHE.dias.push(o); CACHE.dias.sort(function (a, b) { return a.dia < b.dia ? -1 : 1; }); }
      return;
    }
    var w = await sb.from('dias').upsert(o); err(w.error); ESCRIBIO = true;
  }
  function limpiarVenta(v) {
    var o = { modelo: txt(v.modelo), sabor: txt(v.sabor), precio: redondo(v.precio),
              comision: v.comision === '' || v.comision === null || v.comision === undefined ? null : redondo(v.comision),
              pago: String(v.pago || ''), quien: String(v.quien || ''), origen: String(v.origen || '') || null, cliente: txt(v.cliente).slice(0, 80) || null,
              efectivo: null, transferencia: null };
    if (!o.modelo || !o.sabor) throw new Error('Falta el modelo o el sabor.');
    if (!(o.precio > 0)) throw new Error('Falta el precio.');
    if (o.comision !== null && !(o.comision >= 0)) throw new Error('La comisión no está bien.');
    if (['Efectivo', 'Transferencia', MIXTO, FIADO].indexOf(o.pago) < 0) throw new Error('Falta cómo pagó.');
    if (o.pago === FIADO) {
      var pe = redondo(v.efectivo) || 0;
      if (!(pe >= 0 && pe < o.precio)) throw new Error('Lo que pagó debe ser menos de ' + o.precio + '.');
      if (!o.cliente || /^cliente nuevo$/i.test(o.cliente)) throw new Error('Escribe quién quedó a deber.');
      o.efectivo = pe; o.transferencia = 0;
    }
    if (!o.quien) throw new Error('Falta quién entregó.');
    if (o.pago === MIXTO) {
      var e = redondo(v.efectivo), t = redondo(v.transferencia);
      if (!(e >= 0 && t >= 0) || e + t !== o.precio) throw new Error('Efectivo + transferencia debe dar ' + o.precio + '.');
      o.efectivo = e; o.transferencia = t;
    }
    return o;
  }
  function costoActual(modelo) {
    var m = (CACHE ? CACHE.modelos : []).filter(function (x) { return mismo(x.nombre, modelo); })[0];
    return m && num(m.costo) !== null ? Number(m.costo) : null;
  }

  var F = {
    cargar: cargar,
    ventaNueva: async function (d, venta) {
      var o = limpiarVenta(venta), iso = fechaDia(d);
      o.dia = iso; o.hora = horaDe(iso); o.anoto = 'admin'; o.costo = costoActual(o.modelo);
      await ins('ventas', o); return cargar();
    },
    ventaEditar: async function (fila, firma, venta) {
      var o = limpiarVenta(venta), viejo = (CACHE.ventas.filter(function (v) { return v.id === fila; })[0]) || {};
      if (!mismo(viejo.modelo, o.modelo)) o.costo = costoActual(o.modelo);
      await upd('ventas', o, 'id', fila); return cargar();
    },
    ventaComision: async function (fila, firma, comision) {
      var c = comision === '' || comision === null ? null : redondo(comision);
      if (c !== null && !(c >= 0)) throw new Error('La comisión no está bien.');
      await upd('ventas', { comision: c }, 'id', fila); return cargar();
    },
    ventaBorrar: async function (fila) { await del('ventas', 'id', fila); return cargar(); },
    cierreGuiado: async function (d, datos) {
      for (var i = 0; i < (datos.comisiones || []).length; i++) {
        var c = datos.comisiones[i];
        if (c.valor === '' || c.valor === null || c.valor === undefined) continue;
        var x = redondo(c.valor); if (!(x >= 0)) throw new Error('Una comisión no está bien.');
        await upd('ventas', { comision: x }, 'id', c.fila);
      }
      var cambios = { cerrado: true };
      if (datos.gasolina !== undefined) {
        var g = datos.gasolina === '' || datos.gasolina === null ? null : redondo(datos.gasolina);
        if (g !== null && !(g >= 0)) throw new Error('La gasolina no está bien.');
        cambios.gasolina = g;
      }
      if (datos.actividad) cambios.actividad = actividadObj(datos.actividad);
      await upsertDia(fechaDia(d), cambios); return cargar();
    },
    guardarGasolina: async function (d, valor) {
      var x = valor === '' || valor === null ? null : redondo(valor);
      if (x !== null && !(x >= 0)) throw new Error('La gasolina no está bien.');
      await upsertDia(fechaDia(d), { gasolina: x }); return cargar();
    },
    // 11 dic: gasolina de cada repartidor en su corte; también suma o resta en la gasolina del día
    guardarGasRep: async function (d, quien, valor) {   // d = día del mes o la fecha completa (cortes de meses pasados)
      var x = valor === '' || valor === null ? 0 : redondo(valor);
      if (!(x >= 0)) throw new Error('La gasolina no está bien.');
      var iso = /^\d{4}-/.test(d) ? d : fechaDia(d), fila = await filaDia(iso), gr = Object.assign({}, fila.gas_rep || {}), antes = Number(gr[quien]) || 0;
      if (x) gr[quien] = x; else delete gr[quien];
      var total = (Number(fila.gasolina) || 0) - antes + x;
      await upsertDia(iso, { gas_rep: gr, gasolina: total || (fila.gasolina === null || fila.gasolina === undefined ? null : 0) }); return cargar();
    },
    // 21 dic: el repartidor ya te dio su corte de ese día (monto = lo que dio). monto null = deshacer.
    guardarCorte: async function (iso, quien, monto) {
      var fila = await filaDia(iso), cob = Object.assign({}, fila.cobrado || {});
      cob[quien] = monto === null ? false : { m: redondo(monto), h: new Date(ahora()).toISOString() };
      await upsertDia(iso, { cobrado: cob }); return cargar();
    },
    guardarActividad: async function (d, valores) { await upsertDia(fechaDia(d), { actividad: actividadObj(valores) }); return cargar(); },
    guardarMeta: async function (celda, valor) {
      var x = Number(valor); if (!(x >= 0)) throw new Error('El valor no está bien.');
      var f = Number(String(celda).replace(/\D/g, '')), A = CACHE.aj;
      var metas = JSON.parse(JSON.stringify(A.metas || {})), neg = JSON.parse(JSON.stringify(A.negocio || {}));
      var claves = ['ventas', 'ganancia', 'seguidos', 'marketplace', 'historias'];
      if (f >= 7 && f <= 11) { metas.dia = metas.dia || {}; metas.dia[claves[f - 7]] = x; await guardarAjuste('metas', metas); }
      else if (f >= 15 && f <= 19) { metas.semana = metas.semana || {}; metas.semana[claves[f - 15]] = x; await guardarAjuste('metas', metas); }
      else if (f >= 23 && f <= 28) { metas.mes = metas.mes || {}; metas.mes[claves.concat(['dias_meta'])[f - 23]] = x; await guardarAjuste('metas', metas); }
      else if (f >= 33 && f <= 36) { neg[['restock_por_venta', 'participacion_repartidores', 'extra_mayoreo_pieza', 'restock_inicial'][f - 33]] = x; await guardarAjuste('negocio', neg); }
      else if (f >= 40 && f <= 47) { var e = (A.escalones || [200, 250, 300, 400, 500, 600, 700, 800]).slice(); e[f - 40] = x; await guardarAjuste('escalones', e); }
      else throw new Error('Eso no se puede cambiar desde aquí.');
      return cargar();
    },
    perdidaNueva: async function (d, p) {
      if (!p.motivo) throw new Error('Falta el motivo.');
      var iso = fechaDia(d);
      await ins('perdidas', { dia: iso, hora: horaDe(iso), modelo: txt(p.modelo) || null, sabor: txt(p.sabor) || null,
                              ganancia: p.ganancia === '' || p.ganancia === null || p.ganancia === undefined ? null : redondo(p.ganancia), motivo: p.motivo, notas: txt(p.notas) || null });
      return cargar();
    },
    perdidaBorrar: async function (fila) { await del('perdidas', 'id', fila); return cargar(); },
    repartidorNueva: async function (d, r) {
      if (!r.repartidor || !r.modelo || !r.sabor || !(Number(r.precio) > 0)) throw new Error('Faltan datos.');
      var iso = fechaDia(d);
      await ins('ventas_repartidor', { dia: iso, hora: horaDe(iso), repartidor: r.repartidor, modelo: r.modelo, sabor: r.sabor, piezas: 1, precio: redondo(r.precio),
                                       costo: costoActual(r.modelo), restock: Number((CACHE.aj.negocio || {}).restock_por_venta) || 370, pago: r.pago || null });
      return cargar();
    },
    repartidorBorrar: async function (fila) { await del('ventas_repartidor', 'id', fila); return cargar(); },
    mayoreoNuevo: async function (d, p) {
      var items = (p.items || []).filter(function (x) { return x.modelo && x.sabor && Number(x.piezas) > 0; });
      if (!items.length) throw new Error('Agrega al menos un modelo con piezas.');
      var iso = fechaDia(d);
      var ped = await ins('mayoreo', { dia: iso, hora: horaDe(iso), pago: p.pago || null, notas: txt(p.notas) || null });
      await ins('mayoreo_items', items.map(function (x) {
        return { pedido_id: ped[0].id, modelo: x.modelo, sabor: x.sabor, piezas: redondo(x.piezas), total: num(x.total) !== null ? redondo(x.total) : null, costo: costoActual(x.modelo) };
      }));
      return cargar();
    },
    // 15 dic: te pagaron (todo o una parte) un fiado
    fiadoCobrar: async function (fila, monto, pago, quien) {
      var v = CACHE.ventas.filter(function (x) { return x.id === Number(fila); })[0];
      if (!v || v.pago !== FIADO) throw new Error('No encontré ese fiado. Actualiza.');
      var ya = (CACHE.cobros || []).filter(function (c) { return c.venta_id === v.id; }).reduce(function (a, c) { return a + (Number(c.monto) || 0); }, 0);
      var debe = (Number(v.precio) || 0) - (Number(v.efectivo) || 0) - ya, m = redondo(monto);
      if (!(m > 0)) throw new Error('Escribe cuánto pagó.');
      if (m > debe) throw new Error('Solo debe ' + dinero(debe) + '.');
      if (['Efectivo', 'Transferencia'].indexOf(pago) < 0) throw new Error('Escoge cómo pagó.');
      await ins('fiado_cobros', { venta_id: v.id, dia: hoyIso(), monto: m, pago: pago, quien: txt(quien).slice(0, 40) || null });
      return cargar();
    },
    fiadoQuitarCobro: async function (id) { await del('fiado_cobros', 'id', Number(id)); return cargar(); },
    garantiaNueva: async function (g) {
      var t = function (x) { return txt(x).slice(0, 120); };
      if (!t(g.modelo) || !t(g.sabor)) throw new Error('Falta el vape que salió malo.');
      if (!t(g.falla)) throw new Error('Falta la falla.');
      if (!t(g.mEnt) || !t(g.sEnt)) throw new Error('Falta por cuál se lo cambiaste.');
      var hoy = hoyIso();
      await ins('garantias', { dia: hoy, quien: t(g.quien) || null, modelo: t(g.modelo), sabor: t(g.sabor), falla: t(g.falla), m_ent: t(g.mEnt), s_ent: t(g.sEnt), venta_id: Number(g.fila) || null });
      var nota = 'Garantía: cambio de ' + t(g.modelo) + ' ' + t(g.sabor) + ' (' + t(g.falla) + ')' + (t(g.quien) ? ' · ' + t(g.quien) : '');
      // Garantía sin venta (15 dic): si quien la cambió trae ese sabor en su maleta, sale de su maleta; si no, de casa.
      var mal = g.deMaleta && t(g.quien) ? maletasDe(CACHE).filter(function (m) { return mismo(m.nombre, g.quien); })[0] : null;
      var trae = mal ? mal.trae.filter(function (y) { return mismo(y.modelo, g.mEnt) && mismo(y.sabor, g.sEnt) && y.piezas > 0; })[0] : null;
      if (trae) await ins('maleta_movs', { dia: hoy, repartidor: mal.nombre, tipo: 'Garantia', modelo: t(g.mEnt), sabor: t(g.sEnt), piezas: -1, notas: nota });
      else await ins('movimientos', { dia: hoy, tipo: 'Salida', modelo: t(g.mEnt), sabor: t(g.sEnt), piezas: 1, notas: nota });
      return cargar();
    },
    garantiaRepuesta: async function (fila, modelo, sabor, mRep, sRep) {
      var g = pendiente(fila, modelo, sabor);
      if (!mRep || !sRep) throw new Error('Falta qué pieza te dio el proveedor.');
      await upd('garantias', { estado: 'Repuesta', fecha_rep: new Date(ahora()).toISOString(), rep_con: mRep + ' · ' + sRep }, 'id', g.id);
      await ins('movimientos', { dia: hoyIso(), tipo: 'Entrada', modelo: mRep, sabor: sRep, piezas: 1, costo: 0, notas: 'Garantía repuesta por el proveedor (' + modelo + ' ' + sabor + ')' });
      return cargar();
    },
    garantiaBorrar: async function (fila, modelo, sabor) {
      var g = pendiente(fila, modelo, sabor);
      await upd('garantias', { estado: 'Borrada' }, 'id', g.id);
      await ins('movimientos', { dia: hoyIso(), tipo: 'Entrada', modelo: g.m_ent, sabor: g.s_ent, piezas: 1, costo: 0, notas: 'Garantía borrada (se regresa la pieza)' });
      return cargar();
    },
    stockEntrada: async function (e) {
      var cant = redondo(e.cantidad);
      if (!e.modelo || !e.sabor || !(cant > 0)) throw new Error('Faltan modelo, sabor o cantidad.');
      await ins('movimientos', { dia: hoyIso(), tipo: e.tipo === 'Salida' ? 'Salida' : 'Entrada', modelo: e.modelo, sabor: e.sabor, piezas: cant,
                                 costo: e.costo === '' || e.costo === null || e.costo === undefined ? null : Number(e.costo), notas: txt(e.notas) || null });
      return cargar();
    },
    // Conteo físico: "tengo X piezas ahorita". Desde ese momento se suma y resta lo que pase.
    stockConteo: async function (cambios) {
      var ahoraIso = new Date(ahora()).toISOString();
      for (var i = 0; i < (cambios || []).length; i++) {
        var c = cambios[i], x = c.conteo === '' || c.conteo === null ? null : Math.max(0, redondo(c.conteo) || 0);
        await upd('sabores', { conteo: x, conteo_en: x === null ? null : ahoraIso }, 'id', Number(c.fila));
      }
      return cargar();
    },
    stockSaborAgregar: async function (modelo, sabor, piezas) { await agregarSabor(modelo, sabor, piezas); return cargar(); },
    stockSaborQuitar: async function (fila) { await upd('sabores', { activo: false }, 'id', Number(fila)); return cargar(); },
    stockSaborRenombrar: async function (fila, viejo, nuevo) {
      nuevo = txt(nuevo).slice(0, 80); if (!nuevo) throw new Error('Escribe el nombre.');
      var s = CACHE.sabores.filter(function (x) { return x.id === Number(fila); })[0]; if (!s) throw new Error('No encontré ese sabor. Actualiza.');
      var m = CACHE.modelos.filter(function (x) { return x.id === s.modelo_id; })[0];
      if (txt(viejo) === nuevo) return cargar();
      if (CACHE.sabores.some(function (x) { return x.modelo_id === s.modelo_id && x.id !== s.id && x.activo && mismo(x.nombre, nuevo); })) throw new Error('Ya tienes ese sabor en ' + m.nombre + '.');
      await upd('sabores', { nombre: nuevo }, 'id', s.id);
      // Que lo ya vendido siga contando para ese sabor
      var tablas = ['ventas', 'mayoreo_items', 'ventas_repartidor', 'movimientos', 'maleta_movs'];
      for (var i = 0; i < tablas.length; i++) {
        var r = await sb.from(tablas[i]).update({ sabor: nuevo }).ilike('modelo', m.nombre).ilike('sabor', s.nombre); err(r.error);
      }
      return cargar();
    },
    stockModeloGuardar: async function (fila, modelo, costo, precio) {
      var o = {};
      if (costo !== '' && costo !== null && costo !== undefined) { var c = redondo(costo); if (!(c > 0)) throw new Error('Escribe un costo válido.'); o.costo = c; }
      if (precio !== '' && precio !== null && precio !== undefined) { var p = redondo(precio); if (p > 0) o.precio = p; }
      if (Object.keys(o).length) await upd('modelos', o, 'id', Number(fila));
      return cargar();
    },
    stockModeloQuitar: async function (fila) { await upd('modelos', { activo: false }, 'id', Number(fila)); return cargar(); },
    stockModeloAgregar: async function (nombre, costo, precio) {
      nombre = txt(nombre).slice(0, 60); if (!nombre) throw new Error('Escribe el nombre del modelo.');
      var c = redondo(costo); if (!(c > 0)) throw new Error('Escribe el costo por pieza.');
      var ya = CACHE.modelos.filter(function (x) { return mismo(x.nombre, nombre); })[0];
      var p = redondo(precio) > 0 ? redondo(precio) : null;
      if (ya && ya.activo) throw new Error('Ya tienes el modelo ' + nombre + '.');
      if (ya) await upd('modelos', { activo: true, costo: c, precio: p }, 'id', ya.id);
      else await ins('modelos', { nombre: nombre, costo: c, precio: p, orden: CACHE.modelos.length });
      return cargar();
    },
    resurtidoNuevo: async function (r) {
      var items = (r && r.items) || [], pz = 0, costo = 0, filas = [];
      for (var i = 0; i < items.length; i++) {
        var x = items[i], n = redondo(x.piezas);
        if (!x.modelo || !txt(x.sabor) || !(n > 0)) continue;
        var sabor = await agregarSabor(x.modelo, x.sabor, 0, true);
        var cu = x.costo === '' || x.costo === null || x.costo === undefined ? null : Number(x.costo);
        pz += n; costo += n * (Number(cu) || 0);
        filas.push({ dia: hoyIso(), tipo: 'Entrada', modelo: txt(x.modelo), sabor: sabor, piezas: n, costo: cu, notas: 'Resurtido' });
      }
      if (!filas.length) throw new Error('Ponle piezas a al menos un sabor.');
      var pag = r.pagado === '' || r.pagado === null || r.pagado === undefined ? null : Number(r.pagado);
      var nota = 'Resurtido ' + pz + ' pz' + (pag !== null && !isNaN(pag) ? ' · pagaste $' + pag + ' (costo $' + costo + (pag !== costo ? ', diferencia $' + (pag - costo) : '') + ')' : '') + (txt(r.notas) ? ' · ' + txt(r.notas).slice(0, 120) : '');
      var res = await ins('resurtidos', { dia: hoyIso(), piezas: pz, costo: costo, pagado: pag, notas: txt(r.notas) || null });
      filas.forEach(function (f, k) { f.resurtido_id = res[0].id; if (k === 0) f.notas = nota; });
      if (pag !== null && !isNaN(pag) && pag !== costo)
        filas.push({ dia: hoyIso(), tipo: 'Entrada', modelo: '(Ajuste resurtido)', sabor: 'Diferencia vs costo', piezas: 1, costo: pag - costo, notas: 'Resurtido: pagaste $' + pag + ', costo $' + costo, resurtido_id: res[0].id });
      await ins('movimientos', filas);
      return cargar();
    },
    clienteRenombrar: async function (viejo, nuevo) {
      nuevo = txt(nuevo).slice(0, 80); if (!nuevo) throw new Error('Escribe el apodo.');
      if (mismo(viejo, nuevo) && txt(viejo) === nuevo) return cargar();
      var r = await sb.from('ventas').update({ cliente: nuevo }).ilike('cliente', txt(viejo)); err(r.error);
      var c = CACHE.clientes.filter(function (x) { return mismo(x.apodo, viejo); })[0];
      if (c) {
        var ya = CACHE.clientes.filter(function (x) { return mismo(x.apodo, nuevo) && !mismo(x.apodo, viejo); })[0];
        if (ya) { if (!ya.tel_cif && !ya.telefono && (c.tel_cif || c.telefono)) await upd('clientes', { tel_cif: c.tel_cif || null, telefono: c.telefono || null }, 'apodo', ya.apodo); await del('clientes', 'apodo', c.apodo); }
        else await upd('clientes', { apodo: nuevo }, 'apodo', c.apodo);
      }
      return cargar();
    },
    // Maletas: tipo 'Surtir' (de tu casa a su maleta) o 'Regresar' (de su maleta a tu casa).
    maletaMover: async function (rep, tipo, items, notas) {
      rep = txt(rep); if (!rep) throw new Error('Falta el repartidor.');
      if (tipo !== 'Surtir' && tipo !== 'Regresar') throw new Error('Tipo no válido.');
      var mal = maletasDe(CACHE).filter(function (m) { return mismo(m.nombre, rep); })[0] || { trae: [] };
      var filas = [];
      (items || []).forEach(function (x) {
        var n = redondo(x.piezas); if (!x.modelo || !txt(x.sabor) || !(n > 0)) return;
        if (tipo === 'Regresar') {
          var t = mal.trae.filter(function (y) { return mismo(y.modelo, x.modelo) && mismo(y.sabor, x.sabor); })[0];
          if (!t || t.piezas < n) throw new Error(rep + ' solo trae ' + (t ? t.piezas : 0) + ' de ' + x.modelo + ' ' + x.sabor + '.');
        }
        filas.push({ dia: hoyIso(), repartidor: rep, tipo: tipo, modelo: txt(x.modelo), sabor: txt(x.sabor), piezas: tipo === 'Surtir' ? n : -n, notas: txt(notas).slice(0, 120) || null });
      });
      if (!filas.length) throw new Error('Ponle piezas a al menos un sabor.');
      await ins('maleta_movs', filas);
      return cargar();
    },
    // Conteo de la maleta: "trae X". Se guarda la diferencia como ajuste.
    maletaConteo: async function (rep, cambios) {
      rep = txt(rep);
      var mal = maletasDe(CACHE).filter(function (m) { return mismo(m.nombre, rep); })[0] || { trae: [] }, filas = [];
      (cambios || []).forEach(function (c) {
        if (c.conteo === '' || c.conteo === null || c.conteo === undefined) return;
        var x = Math.max(0, redondo(c.conteo) || 0);
        var t = mal.trae.filter(function (y) { return mismo(y.modelo, c.modelo) && mismo(y.sabor, c.sabor); })[0], antes = t ? t.piezas : 0;
        if (x !== antes) filas.push({ dia: hoyIso(), repartidor: rep, tipo: 'Ajuste', modelo: txt(c.modelo), sabor: txt(c.sabor), piezas: x - antes, notas: 'Conteo: traía ' + antes + ', contaste ' + x });
      });
      if (filas.length) await ins('maleta_movs', filas);
      return cargar();
    },
    maletaBorrarMov: async function (fila) { await del('maleta_movs', 'id', Number(fila)); return cargar(); },
    progresoAnotar: async function (seguidores, vistas, clientes) {
      var n = function (x) { var v = Number(String(x === null || x === undefined ? '' : x).replace(/[^\d.]/g, '')); return String(x || '').trim() === '' || isNaN(v) ? null : v; };
      var seg = n(seguidores), vis = n(vistas), cli = n(clientes);
      if (seg === null && vis === null && cli === null) throw new Error('Escribe al menos un número.');
      var D = armar(CACHE);
      await ins('progreso', { fecha: hoyIso(), seguidores: seg, vistas: vis, clientes: cli, clientes_app: cli !== null ? D.clientes.lista.length : null });
      return cargar();
    }
  };

  function actividadObj(valores) {
    var campos = CACHE.aj.actividad_campos || [], o = {};
    (valores || []).slice(0, 5).forEach(function (x, i) { if (x !== '' && x !== null && x !== undefined && campos[i]) o[campos[i]] = Math.max(0, redondo(x) || 0); });
    return o;
  }
  async function guardarAjuste(clave, valor) {
    if (LOCAL_MODO) { CACHE.aj[clave] = valor; return; }
    var r = await sb.from('ajustes').upsert({ clave: clave, valor: valor }); err(r.error); ESCRIBIO = true;
  }
  function pendiente(fila, modelo, sabor) {
    var g = CACHE.garantias.filter(function (x) { return x.id === Number(fila); })[0];
    if (!g || !mismo(g.modelo, modelo) || !mismo(g.sabor, sabor)) throw new Error('No encontré esa garantía. Actualiza.');
    if ((g.estado || 'Pendiente') !== 'Pendiente') throw new Error('Esa garantía ya no está pendiente.');
    return g;
  }
  async function agregarSabor(modelo, sabor, piezas, siYaEsta) {
    sabor = txt(sabor).slice(0, 80); if (!sabor) throw new Error('Escribe el sabor.');
    var m = CACHE.modelos.filter(function (x) { return mismo(x.nombre, modelo); })[0];
    if (!m) throw new Error('No encontré el modelo ' + modelo + '.');
    var ya = CACHE.sabores.filter(function (x) { return x.modelo_id === m.id && mismo(x.nombre, sabor); })[0];
    if (ya && ya.activo) { if (siYaEsta) return ya.nombre; throw new Error('Ese sabor ya está en ' + m.nombre + '.'); }
    var n = Math.max(0, redondo(piezas) || 0), ahoraIso = new Date(ahora()).toISOString();
    if (ya) await upd('sabores', { activo: true, conteo: n, conteo_en: ahoraIso }, 'id', ya.id);
    else { var nu = await ins('sabores', { modelo_id: m.id, nombre: sabor, conteo: n, conteo_en: ahoraIso, orden: CACHE.sabores.length }); CACHE.sabores.push(nu[0]); }
    return ya ? ya.nombre : sabor;
  }

  // ---------- sin señal: fila de cambios por subir (14 dic) ----------
  // Lo que se puede anotar sin señal. Lo demás (conteos, renombrar, modelos, resurtido) pide señal.
  var SIN_SENAL_OK = { ventaNueva: 1, ventaEditar: 1, ventaComision: 1, ventaBorrar: 1, cierreGuiado: 1, guardarGasolina: 1, guardarGasRep: 1, guardarCorte: 1,
    guardarActividad: 1, perdidaNueva: 1, perdidaBorrar: 1, repartidorNueva: 1, repartidorBorrar: 1, mayoreoNuevo: 1, garantiaNueva: 1,
    stockEntrada: 1, maletaMover: 1, maletaBorrarMov: 1, progresoAnotar: 1 };
  function leerLS(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v === null ? d : v; } catch (e) { return d; } }
  function guardarLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  var COLA = leerLS('vps-cola', []), MAPA = leerLS('vps-cola-mapa', {}), FALLOS = leerLS('vps-cola-fallos', []);
  function guardarCola() { guardarLS('vps-cola', COLA); guardarLS('vps-cola-mapa', COLA.length ? MAPA : {}); guardarLS('vps-cola-fallos', FALLOS); if (!COLA.length) MAPA = {}; }
  function esDeRed(e) {
    var m = String((e && (e.message || e.name)) || e || '');
    return /failed to fetch|load failed|networkerror|network request failed|abort|internet|timed? ?out|fetch/i.test(m) && !/permission|policy|violat/i.test(m);
  }
  function hayRed() { return navigator.onLine !== false && Date.now() > SIN_RED_HASTA; }
  function sinRed() { SIN_RED_HASTA = Date.now() + 30000; }
  // Cambia los números temporales (de lo anotado sin señal) por los de verdad ya subidos.
  function conIds(x) {
    if (typeof x === 'number' && x < 0 && MAPA[x] !== undefined) return MAPA[x];
    if (typeof x === 'string' && /^-\d+$/.test(x) && MAPA[x] !== undefined) return String(MAPA[x]);
    if (Array.isArray(x)) return x.map(conIds);
    if (x && typeof x === 'object') { var o = {}; Object.keys(x).forEach(function (k) { o[k] = conIds(x[k]); }); return o; }
    return x;
  }
  // Pone encima de lo bajado de la base lo que sigue sin subir (para verlo igual aunque se cierre la app).
  async function aplicarCola() {
    for (var i = 0; i < COLA.length; i++) {
      var it = COLA[i];
      LOCAL_MODO = true; RELOJ = it.ts; TMP = []; TMP_USAR = (it.tmp || []).slice();
      try { await F[it.fn].apply(null, JSON.parse(JSON.stringify(conIds(it.args)))); } catch (e) {}
      finally { LOCAL_MODO = false; RELOJ = null; TMP_USAR = null; }
    }
  }
  async function aCola(fn, args) {
    var copia = JSON.parse(JSON.stringify(args)), ts = Date.now();
    LOCAL_MODO = true; RELOJ = ts; TMP = [];
    var d;
    try { d = await F[fn].apply(null, args); }
    finally { LOCAL_MODO = false; RELOJ = null; }
    COLA.push({ fn: fn, args: copia, ts: ts, tmp: TMP }); guardarCola();
    d.cola = { n: COLA.length, fallos: FALLOS.slice(), sinRed: !hayRed() };
    return d;
  }
  var SUBIENDO = null;
  function subirCola() {
    if (!SUBIENDO) SUBIENDO = (async function () {
      while (COLA.length) {
        var it = COLA[0];
        RELOJ = it.ts; REALES = []; SIN_CARGAR = true; ESCRIBIO = false;
        try { await F[it.fn].apply(null, conIds(it.args)); }
        catch (e) {
          if (esDeRed(e) && !ESCRIBIO) { sinRed(); throw e; }
          FALLOS.push({ que: it.fn, cuando: it.ts, por: esDeRed(e) ? 'Se fue la señal a la mitad, revísalo' : String(e.message || e) });
        }
        finally { RELOJ = null; SIN_CARGAR = false; }
        (it.tmp || []).forEach(function (t, i) { if (REALES[i] !== undefined) MAPA[t] = REALES[i]; });
        REALES = null; COLA.shift(); guardarCola();
      }
    })().finally(function () { SUBIENDO = null; REALES = null; });
    return SUBIENDO;
  }
  async function sesion() {
    if (window.SB_FAKE) return;
    var ses = await sb.auth.getSession();
    if (ses.data && ses.data.session) return;
    if (ses.error && esDeRed(ses.error)) { sinRed(); throw ses.error; }
    var l = document.getElementById('login'); if (l) l.style.display = 'flex';
    throw new Error('Vuelve a entrar con tu correo.');
  }
  async function inicial() {
    if (CACHE) return;
    if (!LOCAL) LOCAL = await IDB.get('datos');
    if (LOCAL && LOCAL.v === 2) { CACHE = deLocal(LOCAL); await aplicarCola(); }
  }
  function soloLocal() {
    if (!CACHE) throw new Error('Sin señal. La primera vez necesitas internet para abrir la app.');
    var d = armar(CACHE); return d;
  }

  // Igual que google.script.run: llamar(fn, args) → promesa con los datos completos ya actualizados
  // Una cosa a la vez (lo anotado sin señal y lo que se sube no se pueden mezclar).
  var CADENA = Promise.resolve();
  function enOrden(tarea) { var p = CADENA.then(tarea); CADENA = p.catch(function () {}); return p; }
  function llamar(fn, args) { return enOrden(function () { return llamarSolo(fn, args); }); }
  async function llamarSolo(fn, args) {
    if (!F[fn]) throw new Error('Falta la función ' + fn);
    args = args || [];
    await inicial();
    if (fn === 'cargar') {
      if (!hayRed()) return soloLocal();
      try {
        await sesion();
        if (COLA.length) await subirCola();
        return await cargar();
      } catch (e) {
        if (!esDeRed(e)) throw e;
        sinRed(); return soloLocal();
      }
    }
    if (!hayRed() || COLA.length) {
      if (!SIN_SENAL_OK[fn]) throw new Error(hayRed() ? 'Espera a que se suba lo que anotaste sin señal.' : 'esto necesita señal. Hazlo cuando tengas datos.');
      if (!CACHE) throw new Error('Sin señal. La primera vez necesitas internet.');
      var d = await aCola(fn, args);
      if (hayRed()) enOrden(function () { return subirCola(); }).catch(function () {});
      return d;
    }
    try { await sesion(); } catch (e) { if (esDeRed(e) && SIN_SENAL_OK[fn] && CACHE) return aCola(fn, args); throw e; }
    if (!CACHE) CACHE = await leerTodo();
    ESCRIBIO = false;
    try { return await F[fn].apply(null, args); }
    catch (e) {
      if (!esDeRed(e)) throw e;
      sinRed();
      if (!ESCRIBIO && SIN_SENAL_OK[fn]) return aCola(fn, args);   // no llegó nada a la base: se guarda para subirlo después
      if (ESCRIBIO) return soloLocal();                              // ya se guardó; solo no se pudo bajar lo nuevo
      throw e;
    }
  }
  function quitarFallos() { FALLOS = []; guardarCola(); }
  function volvioRed() { SIN_RED_HASTA = 0; }
  function estadoCola() { return { n: COLA.length, fallos: FALLOS.slice(), sinRed: !hayRed() }; }
  return { llamar: llamar, hoyIso: hoyIso, corte: corte, corteQuienes: corteQuienes, _armar: armar, _leer: leerTodo, esDeRed: esDeRed, estadoCola: estadoCola, quitarFallos: quitarFallos, volvioRed: volvioRed, idb: IDB };
})();
