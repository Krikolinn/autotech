import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as core from '../avisos-core.js';
import * as negocios from '../erp-negocio-core.js';
import * as logistica from '../logistics-core.js';
import * as servicios from '../servicios-core.js';
import { htmlBandejaPedidos } from '../erp-administracion-core.js';
import { direccionPedidoVisible } from '../auth-core.js';
const tick = () => new Promise(resolve => setImmediate(resolve));
const diferida = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function navegador({ fallaStorage = false } = {}) {
  const elementos = new Map(), eventos = new Map(), eventosDOM = new Map(), timers = new Map(), almacen = new Map();
  const llamadas = [], toasts = [], refrescos = [], observadores = [];
  let secuencia = 0;
  let responder;
  function elemento(id) {
    if (!elementos.has(id)) {
      const clases = new Set(['hidden']);
      elementos.set(id, { textContent: '', hidden: false, atributos: {},
        classList: { contains: c => clases.has(c), add: c => clases.add(c), remove: c => clases.delete(c) },
        setAttribute(k, v) { this.atributos[k] = v; },
        getBoundingClientRect: () => ({ height: 0, top: 0, bottom: 0 }),
      });
    }
    return elementos.get(id);
  }
  const cliente = {
    from(nombre) {
      const llamada = { nombre, filtros: [] };
      const q = { select(columnas) { llamada.columnas = columnas; return this; }, eq(c, v) { llamada.filtros.push([c, v]); return this; },
        order() { return this; }, limit(v) { llamada.limite = v; return this; }, in(c, v) { llamada.dentro = [c, v]; return this; },
        then(ok, mal) { llamadas.push(llamada); return Promise.resolve().then(() => responder(llamada)).then(ok, mal); } };
      return q;
    },
    rpc(nombre, parametros) { const llamada = { nombre, parametros }; llamadas.push(llamada); return Promise.resolve().then(() => responder(llamada)); },
  };
  const base = llamada => ({ data: llamada.nombre === 'personal_refaccionaria'
    ? [{ usuario_id: contexto.currentUser?.id, activo: true, refaccionaria_id: 5 }]
    : llamada.nombre === 'proveedor_bandeja_solicitudes' ? { abiertas: [], asignadas: [] } : [] });
  const contexto = {
    currentUser: { id: 'u1' }, setTimeout(fn, ms) { const id = ++secuencia; timers.set(id, { fn, ms }); return id; }, clearTimeout: id => timers.delete(id),
    document: { title: 'AutoTech', visibilityState: 'visible', getElementById: elemento, addEventListener: (k, f) => eventosDOM.set(k, f) },
    window: { innerHeight: 800, addEventListener: (k, f) => eventos.set(k, f),
      ERPModule: { negocioParaAvisosERP: () => null, cargarBandejaPedidosERP: f => refrescos.push(['negocio', f]) },
      AuthModule: { loadOrderHistory: f => refrescos.push(['pedidos', f]) },
      ServiciosModule: { actualizarBandeja: f => refrescos.push(['prestador', f]), actualizarMisSolicitudes: f => refrescos.push(['auxilio', f]) },
      sessionStorage: { getItem(k) { if (fallaStorage) throw Error(); return almacen.get(k) ?? null; }, setItem(k, v) { if (fallaStorage) throw Error(); almacen.set(k, v); }, removeItem(k) { if (fallaStorage) throw Error(); almacen.delete(k); } },
    },
    MutationObserver: class { constructor(fn) { observadores.push(fn); } observe() {} },
    dependencias: { './app.js': { supabaseClient: cliente, showToast: (...args) => toasts.push(args) }, './avisos-core.js': core, './erp-negocio-core.js': negocios },
  };
  responder = base;
  const fuente = readFileSync(new URL('../avisos.js', import.meta.url), 'utf8')
    .replace(/^import\s+\{([\s\S]*?)\}\s+from\s+['"]([^'"]+)['"];\s*$/gm, (_, nombres, ruta) => ruta === './auth.js' ? '' : `const { ${nombres} } = dependencias[${JSON.stringify(ruta)}];\n`)
    .replace(/^export (?=(?:async )?function\b|const\b)/gm, '');
  runInNewContext(fuente + '\nglobalThis.api = { gestorAvisos, lecturaCompartida };', contexto);
  contexto.window.AvisosModule = contexto.api;
  const gestor = contexto.api.gestorAvisos;
  return { contexto, gestor, elemento, llamadas, toasts, refrescos, timers, almacen, eventos, observadores,
    responder(fn) { responder = c => fn(c) ?? base(c); },
    iniciar() { eventos.get('autotech:modulos-listos')(); },
    sesion(id) { contexto.currentUser = id ? { id } : null; eventos.get('autotech:sesion')(); },
    visibilidad(valor) { contexto.document.visibilityState = valor; eventosDOM.get('visibilitychange')(); },
    abrir(fuente) { for (const id of { negocio: ['erp-modal', 'erp-tab-pedidos'], prestador: ['servicios-proveedor-modal'], pedidos: ['account-modal', 'tab-content-pedidos'] }[fuente] ?? []) elemento(id).classList.remove('hidden'); },
  };
}
const pedido = (id, estado = 'Pendiente') => ({ sub_orden_id: id, pedido_id: 10, refaccionaria_id: 5, estado_sub_orden: estado, expira_en: '2026-11-06T02:30:00Z' });

test('NOTIF integración: nuevo pedido da 1 toast, insignia y title; segundo ciclo no repite; abrir limpia', async () => {
  const n = navegador(); let filas = [];
  n.responder(c => c.nombre === 'negocio_bandeja_pedidos' ? { data: filas } : undefined);
  n.iniciar(); await n.gestor.ciclo('negocio');
  filas = [pedido(14)]; await n.gestor.ciclo('negocio');
  assert.equal(n.toasts.length, 1);
  assert.match(n.toasts[0][0], /^Nuevo pedido #10/);
  assert.equal(n.elemento('avisos-badge-erp').textContent, '1');
  assert.equal(n.elemento('avisos-badge-erp').hidden, false);
  assert.equal(n.contexto.document.title, '(1) AutoTech');
  assert.equal(n.elemento('avisos-live').textContent, n.toasts[0][0]);
  await n.gestor.ciclo('negocio'); assert.equal(n.toasts.length, 1);
  n.eventos.get('autotech:avisos-vista')({ detail: { fuente: 'negocio' } });
  assert.equal(n.elemento('avisos-badge-erp').hidden, true);
  assert.equal(n.contexto.document.title, 'AutoTech');
});
test('NOTIF integración: primera lectura solo resume pendientes; almacenamiento bloqueado conserva deduplicación', async () => {
  const n = navegador({ fallaStorage: true });
  n.responder(c => c.nombre === 'negocio_bandeja_pedidos' ? { data: [pedido(14), pedido(15)] } : undefined);
  n.iniciar(); await n.gestor.ciclo('negocio'); await n.gestor.ciclo('negocio');
  assert.equal(n.toasts.length, 1);
  assert.equal(n.toasts[0][0], 'Tienes 2 pedidos pendientes de respuesta');
  assert.equal(n.elemento('avisos-badge-erp').textContent, '2');
});
test('NOTIF integración: oculta no consulta ni conserva timers; visible reanuda inmediatamente', async () => {
  const n = navegador(); n.iniciar(); n.visibilidad('hidden');
  assert.equal(n.timers.size, 0);
  await n.gestor.ciclo('negocio'); assert.equal(n.llamadas.length, 0);
  n.visibilidad('visible');
  assert.equal(n.timers.size, 5);
  assert.ok([...n.timers.values()].every(t => t.ms === 0));
  await n.gestor.ciclo('negocio'); assert.ok(n.llamadas.length > 0);
});
test('NOTIF integración: sesión descarta respuesta vieja, borra claves anteriores y no mezcla usuarios', async () => {
  const n = navegador(); const espera = diferida();
  n.responder(c => c.nombre === 'negocio_bandeja_pedidos' ? espera.promise : undefined);
  n.iniciar(); const vieja = n.gestor.ciclo('negocio'); await tick();
  n.almacen.set('autotech:avisos:u1', '["anterior"]'); n.sesion('u2');
  assert.equal(n.almacen.has('autotech:avisos:u1'), false);
  await n.gestor.ciclo('negocio');
  assert.equal(n.llamadas.filter(c => c.nombre === 'negocio_bandeja_pedidos').length, 1);
  espera.resolve({ data: [pedido(14)] }); await vieja;
  assert.equal(n.toasts.length, 0); assert.equal(n.gestor.estado('negocio').mapa, null);
  n.responder(c => c.nombre === 'negocio_bandeja_pedidos' ? { data: [] } : undefined);
  await n.gestor.ciclo('negocio');
  assert.ok(n.llamadas.filter(c => c.nombre === 'personal_refaccionaria').at(-1).filtros.some(([k, v]) => k === 'usuario_id' && v === 'u2'));
  n.sesion(null); assert.equal(n.timers.size, 0);
  await n.gestor.ciclo('auxilio'); assert.equal(n.elemento('avisos-badge-erp').hidden, true);
});
test('NOTIF integración: error retrocede hasta 5 minutos; éxito vuelve a 30 segundos', async () => {
  const n = navegador(); n.iniciar();
  n.responder(c => c.nombre === 'negocio_bandeja_pedidos' ? { error: { message: 'Sin red' } } : undefined);
  await n.gestor.ciclo('negocio'); assert.equal(n.gestor.estado('negocio').errores, 1);
  assert.equal(n.timers.get(n.gestor.estado('negocio').timer).ms, 60000);
  for (let i = 0; i < 6; i++) await n.gestor.ciclo('negocio');
  assert.equal(n.timers.get(n.gestor.estado('negocio').timer).ms, 300000);
  n.responder(() => undefined); await n.gestor.ciclo('negocio');
  assert.equal(n.gestor.estado('negocio').errores, 0);
  assert.equal(n.timers.get(n.gestor.estado('negocio').timer).ms, 30000);
  assert.ok(n.timers.size <= 5);
});
test('NOTIF integración: dos ciclos, visibilidad y carga manual comparten la lectura en vuelo', async () => {
  const n = navegador(); const espera = diferida(); n.iniciar();
  n.responder(c => c.nombre === 'negocio_bandeja_pedidos' ? espera.promise : undefined);
  const primera = n.gestor.ciclo('negocio'); await tick();
  const manual = n.contexto.api.lecturaCompartida('negocio:5', () => { throw Error('No debe consultar otra vez'); });
  await n.gestor.ciclo('negocio'); n.visibilidad('hidden'); n.visibilidad('visible'); await n.gestor.ciclo('negocio');
  assert.equal(n.llamadas.filter(c => c.nombre === 'negocio_bandeja_pedidos').length, 1);
  espera.resolve({ data: [] }); await Promise.all([primera, manual]);
  assert.equal(n.gestor.estado('negocio').vuelo, false);
  assert.ok(n.timers.size <= 5);
});
test('NOTIF integración: solo membresías activas propias; ERP activo reduce ámbito; jamás null', async () => {
  const n = navegador(); n.iniciar();
  n.responder(c => c.nombre === 'personal_refaccionaria' ? { data: [
    { usuario_id: 'u1', activo: true, refaccionaria_id: 5 }, { usuario_id: 'u1', activo: true, refaccionaria_id: 6 },
    { usuario_id: 'u2', activo: true, refaccionaria_id: 7 }, { usuario_id: 'u1', activo: false, refaccionaria_id: 8 },
  ] } : c.nombre === 'negocio_bandeja_pedidos' ? { data: [pedido(14), { ...pedido(15), refaccionaria_id: 7 }] } : undefined);
  await n.gestor.ciclo('negocio');
  assert.deepEqual(n.llamadas.filter(c => c.nombre === 'negocio_bandeja_pedidos').map(c => c.parametros.p_refaccionaria_id).sort(), ['5', '6']);
  assert.equal(Object.keys(n.gestor.estado('negocio').mapa).length, 1);
  n.contexto.window.ERPModule.negocioParaAvisosERP = () => 6; n.llamadas.length = 0;
  await n.gestor.ciclo('negocio');
  assert.deepEqual(n.llamadas.filter(c => c.nombre === 'negocio_bandeja_pedidos').map(c => c.parametros.p_refaccionaria_id), ['6']);
});
test('NOTIF integración: cliente sin activos se detiene; actividad nueva reactiva sin tocar checkout', async () => {
  const n = navegador(); n.iniciar(); await n.gestor.ciclo('pedidos'); await n.gestor.ciclo('auxilio');
  assert.equal(n.gestor.estado('pedidos').timer, null); assert.equal(n.gestor.estado('auxilio').timer, null);
  const numero = n.llamadas.length;
  n.visibilidad('hidden'); n.visibilidad('visible'); await n.gestor.ciclo('pedidos');
  assert.equal(n.llamadas.length, numero);
  n.observadores[0]([{ addedNodes: [{ textContent: 'Pedido #20 registrado por $300. Consulta su estado en Mi cuenta → Pedidos.' }] }]);
  assert.equal(n.timers.get(n.gestor.estado('pedidos').timer).ms, 0);
  n.responder(c => c.nombre === 'pedidos' ? { data: [{ id: 20 }] } : c.nombre === 'sub_ordenes_envio' ? { data: [{ id: 21, pedido_id: 20, estado: 'Pendiente' }] } : undefined);
  await n.gestor.ciclo('pedidos'); assert.equal(n.timers.get(n.gestor.estado('pedidos').timer).ms, 45000);
  assert.equal(n.llamadas.at(-1).nombre, 'sub_ordenes_envio');
  assert.deepEqual(Array.from(n.llamadas.at(-1).dentro[1]), [20]);
  assert.ok(n.llamadas.at(-1).filtros.some(([k, v]) => k === 'tipo_suborden' && v === 'refacciones'));
  assert.ok(n.llamadas.find(c => c.nombre === 'pedidos').filtros.some(([k, v]) => k === 'user_id' && v === 'u1'));
});
test('NOTIF integración: cambios de cliente, vista abierta refresca con los datos consultados', async () => {
  const n = navegador(); let estado = 'Pendiente'; n.iniciar();
  n.responder(c => c.nombre === 'pedidos' ? { data: [{ id: 10 }] } : c.nombre === 'sub_ordenes_envio' ? { data: [{ id: 14, pedido_id: 10, estado }] } : undefined);
  await n.gestor.ciclo('pedidos'); estado = 'Confirmada'; await n.gestor.ciclo('pedidos');
  assert.equal(n.elemento('avisos-badge-cuenta').textContent, '1');
  n.abrir('pedidos'); estado = 'En ruta'; n.llamadas.length = 0; await n.gestor.ciclo('pedidos');
  assert.equal(n.refrescos.at(-1)[0], 'pedidos'); assert.equal(n.refrescos.at(-1)[1][0].id, 10);
  assert.equal(n.llamadas.filter(c => c.nombre === 'pedidos').length, 1);
  assert.equal(n.elemento('avisos-badge-cuenta').hidden, true);
});
test('NOTIF integración: prestador por cada membresía, oferta aceptada; auxilio nueva oferta y cancelación', async () => {
  const n = navegador(); let aceptada = false, ofertas = [], estado = 'abierta'; n.iniciar();
  n.responder(c => c.nombre === 'personal_establecimiento' ? { data: [{ establecimiento_id: 3 }, { establecimiento_id: 4 }] }
    : c.nombre === 'proveedor_bandeja_solicitudes' ? { data: { abiertas: aceptada ? [] : [{ id: 8, oferta: { id: 9, estado: 'enviada' } }], asignadas: aceptada ? [{ id: 8, estado: 'aceptada', oferta: { id: 9, estado: 'aceptada' } }] : [] } }
    : c.nombre === 'cliente_mis_solicitudes' ? { data: [{ id: 8, estado, ofertas }] } : undefined);
  await n.gestor.ciclo('prestador'); await n.gestor.ciclo('auxilio'); assert.equal(n.toasts.length, 0);
  aceptada = true; await n.gestor.ciclo('prestador'); assert.equal(n.toasts.length, 2);
  assert.equal(n.elemento('avisos-badge-prestador').textContent, '2');
  ofertas = [{ id: 7 }]; await n.gestor.ciclo('auxilio'); assert.match(n.toasts.at(-1)[0], /Nueva oferta/);
  estado = 'cancelada_cliente'; await n.gestor.ciclo('auxilio'); assert.match(n.toasts.at(-1)[0], /Cancelada por el cliente/);
  assert.equal(n.gestor.estado('auxilio').timer, null);
});
test('NOTIF integración: máximo 3 toasts incluyendo resumen; claves persisten al recargar y se borran al salir', async () => {
  const n = navegador(); let filas = []; n.iniciar();
  n.responder(c => c.nombre === 'negocio_bandeja_pedidos' ? { data: filas } : undefined);
  await n.gestor.ciclo('negocio'); filas = [1, 2, 3, 4, 5].map(id => pedido(id)); await n.gestor.ciclo('negocio');
  assert.equal(n.toasts.length, 3); assert.match(n.toasts[2][0], /3 cambios más/);
  assert.ok(n.almacen.get('autotech:avisos:u1').includes('negocio:1:Pendiente'));
  n.sesion('u1'); await n.gestor.ciclo('negocio'); assert.equal(n.toasts.length, 3);
  n.sesion(null); assert.equal(n.almacen.has('autotech:avisos:u1'), false);
});

test('NOTIF integración: oculta durante la membresía no inicia la RPC siguiente', async () => {
  const n = navegador(); const espera = diferida(); n.iniciar();
  n.responder(c => c.nombre === 'personal_refaccionaria' ? espera.promise : undefined);
  const carga = n.gestor.ciclo('negocio'); await tick(); n.visibilidad('hidden');
  espera.resolve({ data: [{ usuario_id: 'u1', activo: true, refaccionaria_id: 5 }] }); await carga;
  assert.equal(n.llamadas.length, 1); assert.equal(n.timers.size, 0); assert.equal(n.toasts.length, 0);
});
test('NOTIF integración: carga inicial recupera claves guardadas; nueva cuenta no las hereda', async () => {
  const n = navegador();
  n.almacen.set('autotech:avisos:u1', '["negocio:14:Pendiente"]');
  n.responder(c => c.nombre === 'negocio_bandeja_pedidos' ? { data: [pedido(14)] } : undefined);
  n.iniciar(); await n.gestor.ciclo('negocio'); assert.equal(n.toasts.length, 0);
  n.sesion('u2'); await n.gestor.ciclo('negocio'); assert.equal(n.toasts.length, 1);
});
test('NOTIF integración: vistas ERP, prestador y auxilio abiertas reciben el resultado ya leído', async () => {
  const n = navegador(); n.abrir('negocio'); n.abrir('prestador');
  n.elemento('servicios-mis-solicitudes').getBoundingClientRect = () => ({ height: 100, top: 20, bottom: 120 });
  n.iniciar(); await n.gestor.ciclo('negocio'); await n.gestor.ciclo('auxilio');
  n.responder(c => c.nombre === 'personal_establecimiento' ? { data: [{ establecimiento_id: 3 }] } : undefined);
  await n.gestor.ciclo('prestador');
  assert.deepEqual(n.refrescos.map(r => r[0]).sort(), ['auxilio', 'negocio', 'prestador']);
  assert.ok(n.refrescos.every(r => Array.isArray(r[1])));
});

// Ejecutar los cargadores reales además de comprobar que el coordinador los invoca.
const fragmento = (archivo, inicio, fin) => {
  const fuente = readFileSync(new URL('../' + archivo, import.meta.url), 'utf8');
  return fuente.slice(fuente.indexOf(inicio), fuente.indexOf(fin, fuente.indexOf(inicio))).replace(/^export /gm, '');
};
test('NOTIF integración: los cuatro cargadores reales aceptan snapshots sin otra consulta', async () => {
  const nodos = new Map();
  const el = id => { if (!nodos.has(id)) nodos.set(id, { innerHTML: '', textContent: '', checked: false }); return nodos.get(id); };
  const sinRed = () => { throw Error('El snapshot no debe consultar'); };
  const contexto = { currentUser: { id: 'u1' }, currentRole: 'empleado', usuario: { id: 'u1' },
    document: { getElementById: el }, window: { addEventListener() {} },
    supabaseClient: { from: sinRed, rpc: sinRed }, leerAvisos: sinRed, rpcCompartida: sinRed,
    showToast: sinRed, ...logistica, direccionPedidoVisible, htmlBandejaPedidos,
    // La decoración de Delivery (acciones por clic) se prueba aparte; aquí solo cuenta que la bandeja no consulte.
    decorarDeliveryERP: () => {},
    requerirNegocioERP: () => 5, consultaPedidosERP: 0,
    usuarioNegocios: 'u1', negocioActivo: 5,
    noActivado: false, versionSesion: 0, consultaCliente: 0, consultaBandeja: 0,
    cargarContactosCliente: async () => {},
    solicitudes: [], codigos: {}, el, nombresCategoria: () => ({}),
    establecimientos: [{ id: 3 }], establecimientoId: () => '3',
    htmlMisSolicitudes: servicios.htmlMisSolicitudes, htmlBandejaProveedor: servicios.htmlBandejaProveedor,
  };
  runInNewContext(fragmento('auth.js', 'function etiquetaMetodoEntrega', '// ── COMPROBANTE') +
    fragmento('inventory-excel.js', 'export async function cargarBandejaPedidosERP', 'export async function cargarVentasComisionesERP') +
    fragmento('servicios-solicitud.js', 'function pintarSolicitudes', 'async function cargarPersonal') +
    fragmento('servicios-solicitud.js', 'export async function actualizarBandeja', 'async function cambiarSesion') +
    '\nglobalThis.api = { loadOrderHistory, cargarBandejaPedidosERP, actualizarMisSolicitudes, actualizarBandeja };', contexto);
  await contexto.api.loadOrderHistory([{ id: 10, created_at: '2026-11-05', estado: 'En proceso', total: 100, metodo_entrega: 'tienda' }]);
  assert.match(el('order-history-list').innerHTML, /#10/);
  await contexto.api.cargarBandejaPedidosERP([pedido(14), { ...pedido(99), refaccionaria_id: 6, pedido_id: 999 }]);
  assert.match(el('erp-pedidos-lista').innerHTML, /parte 14/);
  assert.doesNotMatch(el('erp-pedidos-lista').innerHTML, /Pedido #999/);
  await contexto.api.actualizarMisSolicitudes([{ id: 8, estado: 'en_camino', descripcion: 'Solicitud propia' }]);
  assert.match(el('servicios-mis-solicitudes').innerHTML, /Solicitud propia/);
  await contexto.api.actualizarBandeja([
    { establecimiento_id: 4, abiertas: [{ id: 9, descripcion: 'Otro establecimiento' }] },
    { establecimiento_id: 3, abiertas: [{ id: 8, descripcion: 'Establecimiento elegido' }] },
  ]);
  assert.match(el('servicios-bandeja').innerHTML, /Establecimiento elegido/);
  assert.doesNotMatch(el('servicios-bandeja').innerHTML, /Otro establecimiento/);
});

test('NOTIF integración: un sondeo sin cambios no reconstruye el formulario del prestador', async () => {
  const n = navegador(); n.abrir('prestador'); n.iniciar();
  await n.gestor.ciclo('prestador');
  const renders = n.refrescos.length;
  await n.gestor.ciclo('prestador'); assert.equal(n.refrescos.length, renders);
});
