import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as core from '../notificaciones-core.js';
import * as avisosCore from '../avisos-core.js';
import * as negociosCore from '../erp-negocio-core.js';
const leer = nombre => readFileSync(new URL(`../${nombre}`, import.meta.url), 'utf8');
const sinImports = fuente => fuente.replace(/^import\s+\{([\s\S]*?)\}\s+from\s+['"]([^'"]+)['"];\s*$/gm, (_, nombres, ruta) => ruta === './auth.js' ? '' : `const { ${nombres} } = dependencias[${JSON.stringify(ruta)}];\n`).replace(/^export (?=(?:async )?function\b|const\b)/gm, '');
const aviso = (id, extra = {}) => ({ id, evento: 'pedido_nuevo', datos: { pedido: 8 }, entidad: 'sub_orden', entidad_id: '4', tipo_negocio: 'refaccionaria', negocio_id: 5, leida_en: null, ...extra });
function navegador({ responder = () => ({ data: [] }) } = {}) {
  const nodos = new Map(), eventos = new Map(), eventosDOM = new Map(), timers = new Map(), llamadas = [], toasts = [];
  let secuencia = 0;
  const document = { title: 'AutoTech', readyState: 'complete', visibilityState: 'visible', activeElement: null,
    getElementById: id => nodo(id), addEventListener: (k, f) => eventosDOM.set(k, f) };
  class Elemento {
    constructor(id) { this.id = id; this.isConnected = true; this.atributos = {}; this.textContent = ''; this.innerHTML = ''; this.hidden = false; this.disabled = false; this.tabIndex = 0; this.hijos = []; this.eventos = new Map(); const clases = new Set(['hidden']); this.classList = { add: c => clases.add(c), remove: c => clases.delete(c), contains: c => clases.has(c) }; }
    setAttribute(k, v) { this.atributos[k] = v; } hasAttribute(k) { return k in this.atributos; }
    getClientRects() { return [{}]; } getBoundingClientRect() { return { height: 0 }; }
    scrollIntoView() {}
    closest() { return null; } contains(n) { return this.hijos.includes(n); }
    querySelector() { return null; } querySelectorAll() { return this.hijos; }
    focus() { document.activeElement = this; } addEventListener(k, f) { this.eventos.set(k, f); }
    click() { this.eventos.get('click')?.(); }
  }
  function nodo(id) { if (!nodos.has(id)) nodos.set(id, new Elemento(id)); return nodos.get(id); }
  document.body = nodo('body'); document.documentElement = nodo('html');
  nodo('notificaciones-modal').hijos = [nodo('cerrar-local'), nodo('notificaciones-marcar')];
  const window = { location: { href: 'https://app.example.test/', hash: '' }, innerHeight: 900,
    addEventListener: (k, f) => { const lista = eventos.get(k) ?? []; lista.push(f); eventos.set(k, lista); },
    dispatchEvent: e => { for (const fn of eventos.get(e.type) ?? []) fn(e); },
    getComputedStyle: () => ({ visibility: 'visible' }), matchMedia: () => ({ matches: true }),
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const cliente = { rpc: async (nombre, parametros) => { llamadas.push({ nombre, parametros: JSON.parse(JSON.stringify(parametros)) }); return responder(nombre, parametros); },
    from: () => ({ select() { return this; }, eq() { return this; }, then(ok) { return Promise.resolve({ data: [] }).then(ok); } }) };
  const comunes = { document, window, Node: Elemento, HTMLElement: Elemento, HTMLInputElement: class {}, URL, URLSearchParams,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
    requestAnimationFrame: fn => fn(), currentUser: { id: 'u1' },
    setTimeout: (fn, ms) => { const id = ++secuencia; timers.set(id, { fn, ms }); return id; }, clearTimeout: id => timers.delete(id) };
  const movimiento = { ...comunes };
  runInNewContext(leer('ui-motion.js').replace(/^export /gm, '') + '\nglobalThis.motion = { abrirDialogo, cerrarDialogo, registrarCierreConEscape };', movimiento);
  const contexto = { ...comunes, dependencias: { './app.js': { supabaseClient: cliente }, './notificaciones-core.js': core, './ui-motion.js': movimiento.motion } };
  runInNewContext(sinImports(leer('notificaciones.js')) + '\nglobalThis.api = { actualizar, limpiar, abrir, cerrar, marcarLeidas, navegar, actualizarPendientes };', contexto);
  window.NotificacionesModule = contexto.api;
  window.ERPModule = { mostrarPendientesERP: () => true };
  const avisos = { ...comunes, dependencias: { './app.js': { supabaseClient: cliente, showToast: (...v) => toasts.push(v) }, './avisos-core.js': avisosCore, './erp-negocio-core.js': negociosCore } };
  runInNewContext(sinImports(leer('avisos.js')) + '\nglobalThis.api = { crearGestorAvisos, gestorAvisos, lecturaCompartida };', avisos);
  window.AvisosModule = avisos.api;
  window.dispatchEvent({ type: 'autotech:modulos-listos' });
  return { api: contexto.api, gestor: avisos.api.gestorAvisos, window, document, eventosDOM, nodo, timers, llamadas, toasts,
    sesion(id) { contexto.currentUser = avisos.currentUser = id ? { id } : null; window.dispatchEvent({ type: 'autotech:sesion' }); },
    ocultar(valor) { document.visibilityState = valor; eventosDOM.get('visibilitychange')(); } };
}
test('NOTIF-3 UI campana junto a cuenta, dialog y texto honesto sin temporizador propio', () => {
  const auth = leer('auth.js'), html = leer('index.html'), ui = leer('notificaciones.js');
  assert.ok(auth.indexOf('notificaciones-campana') < auth.indexOf('aria-label="Mi cuenta"'));
  assert.match(auth, /fa-bell/); assert.match(auth, /aria-controls="notificaciones-modal"/);
  assert.match(html, /id="notificaciones-modal" role="dialog" aria-modal="true"/);
  assert.ok(html.includes(core.AVISO_CORREO));
  assert.doesNotMatch(ui, /setInterval|setTimeout/);
});
test('NOTIF-3 UI contador, leídas individuales y todas; snapshot viejo no restaura no leídas', async () => {
  const n = navegador(); n.api.actualizar([aviso(1), aviso(2)]);
  assert.equal(n.nodo('notificaciones-contador').textContent, '2'); assert.equal(n.nodo('notificaciones-contador').hidden, false);
  assert.match(n.nodo('notificaciones-lista').innerHTML, /Nuevo pedido/);
  await n.api.marcarLeidas([1]);
  assert.deepEqual(n.llamadas.at(-1), { nombre: 'marcar_notificaciones_leidas', parametros: { p_ids: [1] } });
  assert.equal(n.nodo('notificaciones-contador').textContent, '1');
  n.api.actualizar([aviso(1), aviso(2)]); assert.equal(n.nodo('notificaciones-contador').textContent, '1');
  await n.api.marcarLeidas(); assert.equal(n.nodo('notificaciones-contador').hidden, true);
  assert.equal(n.nodo('notificaciones-marcar').disabled, true);
});
test('NOTIF-3 UI Escape, Tab y foco usan el motor real de diálogos', () => {
  const n = navegador(); n.nodo('notificaciones-campana').focus(); n.api.abrir();
  assert.equal(n.nodo('notificaciones-modal').classList.contains('hidden'), false);
  assert.equal(n.document.activeElement, n.nodo('cerrar-local'));
  n.nodo('notificaciones-marcar').focus();
  let previno = 0;
  n.eventosDOM.get('keydown')({ key: 'Tab', preventDefault() { previno++; } });
  assert.equal(n.document.activeElement, n.nodo('cerrar-local'));
  n.eventosDOM.get('keydown')({ key: 'Escape', preventDefault() { previno++; } });
  assert.equal(previno, 2); assert.equal(n.nodo('notificaciones-modal').classList.contains('hidden'), true);
  assert.equal(n.document.activeElement, n.nodo('notificaciones-campana'));
});
test('NOTIF-3 UI sondeo común, nuevo evento una vez y dedupe contra la fuente anterior', async () => {
  let filas = [];
  const n = navegador({ responder: nombre => ({ data: nombre === 'mis_notificaciones' ? filas : [] }) });
  await n.gestor.ciclo('notificaciones');
  filas = [aviso(1)]; await n.gestor.ciclo('notificaciones'); await n.gestor.ciclo('notificaciones');
  assert.equal(n.toasts.length, 1); assert.equal(n.nodo('notificaciones-contador').textContent, '1');
  const actual = avisosCore.huella('negocio', [{ id: 4, pedido_id: 8, estado: 'Pendiente' }]);
  assert.equal(avisosCore.sinDuplicados(avisosCore.detectarEventos('negocio', {}, actual), ['negocio:4:Pendiente']).length, 0);
  // También si la fuente anterior avisa antes de que aparezca la fila transaccional.
  const nuevos = avisosCore.detectarEventos('notificaciones', {}, avisosCore.huella('notificaciones', [aviso(2)]));
  assert.equal(avisosCore.sinDuplicados(nuevos, ['negocio:4:Pendiente']).length, 0);
  n.ocultar('hidden'); assert.equal(n.timers.size, 0);
  const cantidad = n.llamadas.length; await n.gestor.ciclo('notificaciones'); assert.equal(n.llamadas.length, cantidad);
  n.ocultar('visible'); assert.ok(n.timers.size <= 5);
  n.sesion(null); assert.equal(n.timers.size, 0); assert.equal(n.nodo('notificaciones-contador').hidden, true);
});
test('NOTIF-3 UI RPC ausente degrada bandeja y marcar leídas con calma; error normal retrocede', async () => {
  for (const code of ['PGRST202', '42883']) {
    const n = navegador({ responder: () => ({ error: { code } }) });
    await n.gestor.ciclo('notificaciones'); assert.match(n.nodo('notificaciones-estado').textContent, /todavía no está disponible/);
    assert.equal(n.gestor.estado('notificaciones').errores, 0); assert.equal(n.toasts.length, 0);
    n.api.actualizar([aviso(1)]); await n.api.marcarLeidas();
    assert.equal(n.nodo('notificaciones-marcar').disabled, true);
  }
  const n = navegador({ responder: () => ({ error: { code: 'RED' } }) });
  await n.gestor.ciclo('notificaciones'); assert.equal(n.gestor.estado('notificaciones').errores, 1);
  assert.equal(n.timers.get(n.gestor.estado('notificaciones').timer).ms, 90000);
});
test('NOTIF-3 ERP resumen, plazo, ausencia de RPC y respuesta vieja al cambiar negocio', async () => {
  let resolver;
  const espera = new Promise(r => { resolver = r; });
  const n = navegador({ responder: (nombre, p) => nombre === 'negocio_resumen_pendientes' ? p.p_id === 1 ? espera : { data: { pedidos_pendientes: 3, solicitudes_pendientes: 1, responder_antes: '2026-11-05T20:00:00Z' } } : { data: [] } });
  const vieja = n.api.actualizarPendientes(1); await n.api.actualizarPendientes(2);
  assert.match(n.nodo('erp-pendientes-resumen').textContent, /4 pendientes.*Plazo más próximo/);
  resolver({ data: { pedidos_pendientes: 99 } }); await vieja;
  assert.doesNotMatch(n.nodo('erp-pendientes-resumen').textContent, /99/);
  assert.deepEqual(n.llamadas.at(-1).parametros, { p_tipo: 'refaccionaria', p_id: 2 });
  const ausente = navegador({ responder: () => ({ error: { code: '42883' } }) });
  await ausente.api.actualizarPendientes(2); assert.match(ausente.nodo('erp-pendientes-resumen').textContent, /todavía no está disponible/);
});
test('NOTIF-3 UI navegación a pedidos, ERP, prestador y mi negocio; errores de red no marcan', async () => {
  const n = navegador({ responder: () => ({ error: { code: 'RED' } }) });
  const vistas = [];
  n.window.ERPModule = { registrarAperturaERP() {}, switchERPTab: tab => vistas.push('erp:' + tab) };
  n.window.AuthModule = { loadOrderHistory: () => vistas.push('pedidos') };
  n.window.ServiciosModule = { actualizarMisSolicitudes: () => vistas.push('auxilio') };
  n.window.LogisticsModule = { abrirRegistroNegocio: () => vistas.push('mi-negocio') };
  n.nodo('servicios-panel').eventos.set('click', () => vistas.push('prestador'));
  for (const destino of ['pedidos', 'erp', 'prestador', 'mi-negocio', 'auxilio']) n.api.navegar(destino);
  assert.deepEqual(vistas, ['pedidos', 'erp:pedidos', 'prestador', 'mi-negocio', 'auxilio']);
  n.api.actualizar([aviso(1)]); await n.api.marcarLeidas();
  assert.equal(n.nodo('notificaciones-contador').textContent, '1');
  assert.match(n.nodo('notificaciones-estado').textContent, /No se pudo guardar/);
});

test('NOTIF-3 dedupe real entre fuentes en ambos órdenes y variantes listo/cancelado', async () => {
  const n = navegador();
  for (const orden of [['negocio', 'notificaciones'], ['notificaciones', 'negocio']]) {
    const filas = { negocio: [], notificaciones: [] }, emitidos = [];
    const gestor = n.window.AvisosModule.crearGestorAvisos({ usuario: () => ({ id: 'u1' }), visible: () => 'visible',
      consultar: async f => filas[f] ?? [], presentar: (f, eventos) => emitidos.push(...eventos), programar: () => 0, cancelar() {} });
    gestor.sesion(); await gestor.ciclo('negocio'); await gestor.ciclo('notificaciones');
    filas.negocio = [{ id: 4, pedido_id: 8, estado: 'Pendiente' }]; filas.notificaciones = [aviso(1)];
    for (const fuente of orden) await gestor.ciclo(fuente);
    assert.equal(emitidos.length, 1); gestor.sesion();
  }
  for (const [evento, compartida] of [['pedido_listo', 'pedido:4:En ruta'], ['servicio_cancelado', 'auxilio:4:cancelada_proveedor']]) {
    const eventos = avisosCore.detectarEventos('notificaciones', {}, avisosCore.huella('notificaciones', [aviso(1, { evento, tipo_negocio: null })]));
    assert.equal(avisosCore.sinDuplicados(eventos, [compartida]).length, 0);
  }
});
