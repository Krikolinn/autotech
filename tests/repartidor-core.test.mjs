import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as core from '../repartidor-core.js';
const leer = archivo => readFileSync(new URL('../' + archivo, import.meta.url), 'utf8');
test('estados del panel: registro, preparación, interruptor, oferta y entrega', () => {
  assert.equal(core.estadoPanel({}), 'registro');
  const p = { perfil: { estado: 'pendiente' } }; assert.equal(core.estadoPanel(p), 'preparacion');
  p.perfil.estado = 'aprobado'; assert.equal(core.estadoPanel(p), 'inactivo');
  p.habilitado = true; assert.equal(core.estadoPanel(p), 'disponible');
  p.oferta = { estado: 'ofrecida', expira_en: '2026-11-23T12:01:00Z' }; assert.equal(core.estadoPanel(p, Date.parse('2026-11-23T12:00:00Z')), 'oferta');
  p.entrega = { estado: 'asignada' }; assert.equal(core.estadoPanel(p), 'asignada');
  p.entrega.estado = 'recogida'; assert.equal(core.estadoPanel(p), 'en_camino');
});
test('cuenta regresiva, precisión y navegación sin destinos inválidos', () => {
  const ahora = Date.parse('2026-11-23T12:00:00Z');
  assert.equal(core.segundosOferta('2026-11-23T12:01:30Z', ahora), 90);
  assert.equal(core.segundosOferta('2026-11-23T11:00:00Z', ahora), 0);
  assert.equal(core.segundosOferta('inválida', ahora), 0);
  assert.ok(core.posicionAceptable({ latitude: 0, longitude: 0, accuracy: 1000 }));
  for (const c of [{ latitude: null, longitude: 1, accuracy: 1 }, { latitude: 91, longitude: 1, accuracy: 1 }, { latitude: 1, longitude: NaN, accuracy: 1 }, { latitude: 1, longitude: 1, accuracy: 1001 }, { latitude: 1, longitude: 1, accuracy: -1 }]) assert.equal(core.posicionAceptable(c), false);
  assert.equal(core.urlNavegacion(25, -100), 'https://www.google.com/maps/dir/?api=1&destination=25,-100');
  assert.equal(core.urlNavegacion(null, -100), null);
  assert.equal(core.mensajeDelivery({ message: 'delivery_deshabilitado' }), core.AVISO_DELIVERY);
});
test('resumen ERP: acción solo domicilio confirmado, datos escapados', () => {
  const p = { sub_orden_id: 1, estado_sub_orden: 'Confirmada', modalidad_entrega: 'envio_directo' };
  assert.match(core.htmlResumenDelivery(p), /Solicitar repartidor/);
  assert.doesNotMatch(core.htmlResumenDelivery({ ...p, modalidad_entrega: 'recoger_tienda' }), /Solicitar repartidor/);
  assert.doesNotMatch(core.htmlResumenDelivery({ ...p, estado_sub_orden: 'Pendiente' }), /Solicitar repartidor/);
  const h = core.htmlResumenDelivery({ ...p, entrega: { estado: 'recogida', nombre_publico: '<script>privado</script>' } });
  assert.doesNotMatch(h, /<script>|Solicitar repartidor/); assert.match(h, /&lt;script&gt;/);
});
class Elemento {
  constructor(tipo = 'div') { this.tipo = tipo; this.children = []; this.listeners = {}; this.dataset = {}; this.open = false; this.value = ''; this.textContent = ''; }
  append(...n) { this.children.push(...n); } prepend(...n) { this.children.unshift(...n); } replaceChildren(...n) { this.children = n; }
  addEventListener(n, f) { this.listeners[n] = f; } showModal() { this.open = true; } close() { this.open = false; } focus() {} reportValidity() { return true; }
  querySelector(tipo) { return todos(this).find(n => n.tipo === tipo); }
}
const todos = n => [n, ...n.children.flatMap(todos)];
function navegador(datos) {
  const nodos = Object.fromEntries(['repartidor-panel', 'repartidor-contenido', 'repartidor-estado', 'repartidor-abrir', 'repartidor-cerrar'].map(id => [id, new Elemento()]));
  const eventos = {}, llamadas = [], detenidos = [], intervalos = new Map(); let proximoIntervalo = 0;
  const contexto = { ...core, currentUser: { id: 'propio' }, console, Date, CONFIG_MAPAS: {}, construirConfigTeselas: () => ({}),
    document: { addEventListener: (n, f) => { eventos[n] = f; }, readyState: 'complete', activeElement: new Elemento(), getElementById: id => nodos[id], createElement: tipo => new Elemento(tipo) },
    window: { addEventListener: (n, f) => { eventos[n] = f; } }, setInterval: (f, ms) => { const id = ++proximoIntervalo; intervalos.set(id, { f, ms }); return id; }, clearInterval(id) { intervalos.delete(id); },
    navigator: { geolocation: { watchPosition(f) { contexto.enviar = f; return 7; }, clearWatch(n) { detenidos.push(n); } } },
    supabaseClient: { rpc: async (n, p) => { llamadas.push([n, p]); return { data: n === 'repartidor_mi_panel' ? datos : true }; } },
    conDisparador: async (k, f) => f(), solicitarTexto: async () => null, confirmar: async () => false };
  const fuente = leer('repartidor.js').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  runInNewContext(fuente + '\nglobalThis.api={abrirRepartidor,cerrarRepartidor};', contexto);
  return { contexto, nodos, llamadas, detenidos, eventos, intervalos, api: contexto.api };
}
test('UI sin navegador: registro con etiquetas, aviso apagado y texto seguro', async () => {
  const n = navegador({ habilitado: false, perfil: null }); await n.api.abrirRepartidor();
  assert.equal(n.nodos['repartidor-estado'].textContent, core.AVISO_DELIVERY);
  assert.equal(todos(n.nodos['repartidor-contenido']).filter(n => n.tipo === 'label').length, 3);
  n.api.cerrarRepartidor(); assert.equal(n.nodos['repartidor-panel'].open, false);
  const html = leer('index.html'); assert.match(html, /<dialog id="repartidor-panel"/); assert.match(html, /id="repartidor-estado" role="status" aria-live="polite"/);
});
test('UI: GPS rechaza mala precisión, limita envíos y se limpia al cambiar sesión', async () => {
  const n = navegador({ habilitado: true, intervalo_ubicacion_segundos: 15, perfil: { estado: 'aprobado', nombre_publico: '<img onerror=alert(1)>' }, vehiculos: [], documentos: [], vinculos: [], historial: [], ganancias: 0, entrega: { id: 1, estado: 'recogida', destino_lat: 25, destino_lng: -100 } });
  await n.api.abrirRepartidor();
  const elementos = todos(n.nodos['repartidor-contenido']);
  assert.ok(elementos.some(e => e.textContent.includes('<img')));
  await elementos.find(e => e.textContent === 'Compartir ubicación durante esta entrega').listeners.click();
  await n.contexto.enviar({ coords: { latitude: 25, longitude: -100, accuracy: 1001 } });
  assert.equal(n.llamadas.filter(([x]) => x === 'repartidor_reportar_ubicacion').length, 0);
  await n.contexto.enviar({ coords: { latitude: 25, longitude: -100, accuracy: 10 } });
  await n.contexto.enviar({ coords: { latitude: 25, longitude: -100, accuracy: 10 } });
  assert.equal(n.llamadas.filter(([x]) => x === 'repartidor_reportar_ubicacion').length, 1);
  n.eventos['autotech:sesion'](); assert.deepEqual(n.detenidos, [7]);
  assert.doesNotMatch(leer('repartidor.js'), /localStorage|sessionStorage|innerHTML/);
});

test('archivos privados: nombre aleatorio, MIME, límite y rutas propias', () => {
 const usuario = '00000000-0000-0000-0000-000000000001', uuid = '00000000-0000-0000-0000-000000000002';
 const archivo = { name: '../../identidad secreta.pdf', type: 'application/pdf', size: 5242880 };
 assert.equal(core.rutaDocumento('identificacion', archivo, usuario, uuid), `${usuario}/identificacion-${uuid}.pdf`);
 for (const datos of [{...archivo, size: 5242881}, {...archivo, size: 0}, {...archivo, type: 'text/html'}]) assert.throws(() => core.rutaDocumento('identificacion', datos, usuario, uuid));
 assert.throws(() => core.rutaDocumento('../seguro', archivo, usuario, uuid));
 assert.throws(() => core.rutaDocumento('seguro', archivo, '../otro', uuid));
});
test('CSV contable limita columnas y neutraliza fórmulas y comillas', () => {
 const csv = core.csvLiquidaciones([{ id: 1, repartidor: 'persona', referencia_pago: '=HYPERLINK("mal")', clabe: 'secreto' }]);
 assert.ok(csv.startsWith('\uFEFF')); assert.match(csv, /'=/); assert.match(csv, /""mal""/); assert.doesNotMatch(csv, /clabe|secreto/);
});

test('ofertas: sondeo de 15 s, regreso a pestaña y limpieza sin intervalos acumulados', async () => {
 const datos = { habilitado: true, perfil: { estado: 'aprobado', disponible: true, nombre_publico: 'Persona' }, vehiculos: [], documentos: [], vinculos: [], historial: [], ganancias: 0 };
 const n = navegador(datos);
 await n.api.abrirRepartidor(); await n.api.abrirRepartidor();
 assert.equal(n.intervalos.size, 1);
 const [timer] = [...n.intervalos.values()]; assert.equal(timer.ms, 15000);
 let cuenta = n.llamadas.length; n.contexto.document.hidden = true; timer.f(); assert.equal(n.llamadas.length, cuenta);
 n.contexto.document.hidden = false; n.eventos.visibilitychange(); await new Promise(setImmediate);
 assert.equal(n.llamadas.length, cuenta + 1);
 datos.perfil.disponible = false; cuenta = n.llamadas.length; timer.f(); assert.equal(n.llamadas.length, cuenta);
 n.api.cerrarRepartidor(); assert.equal(n.intervalos.size, 0);
});
