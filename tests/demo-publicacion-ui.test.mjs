import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as core from '../negocio-publicacion-core.js';
import { normalizarSucursal, normalizarEstablecimiento } from '../logistics-core.js';
import { htmlPanelAltas } from '../alta-comercial-core.js';
const leer = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const estado = { tipo: 'refaccionaria', horario: true, productos: false, publicado: false, es_demo: true,
  estado_solicitud: 'aprobada', puede_administrar: true, faltantes: ['productos'], verificaciones: { identidad: 'verificado' } };

test('AUTO-1 checklist honesto por tipo, DEMO prevalece y solo admin publica', () => {
  const html = core.htmlPreparacionNegocio(estado);
  for (const texto of ['Preparación del negocio', 'Mientras no publiques, nadie ve tu negocio ni puede comprarte', 'Horario configurado', 'Producto activo con existencia', 'Sin publicar', 'DEMO · no verificado como negocio real', '>Publicar<']) assert.ok(html.includes(texto), texto);
  assert.doesNotMatch(html, /identidad: verificado|Capacidad activa/);
  const prestador = core.htmlPreparacionNegocio({ ...estado, tipo: 'establecimiento', publicado: true, es_demo: false, capacidades: true, cobertura: false, faltantes: ['cobertura'] });
  assert.match(prestador, /Capacidad activa/); assert.match(prestador, /Cobertura configurada/);
  assert.match(prestador, /Retirar de la publicación/); assert.doesNotMatch(prestador, /Producto activo/);
  assert.doesNotMatch(core.htmlPreparacionNegocio({ ...estado, puede_administrar: false }), /data-publicacion-accion="(?:publicar|retirar)"/);
});
test('AUTO-1 escapa estados, verificaciones y faltantes sin exponer notas', () => {
  const html = core.htmlPreparacionNegocio({ ...estado, es_demo: false, estado_solicitud: '<img onerror="x">',
    verificaciones: { '<script>': '<svg onload=x>' }, faltantes: ['<img>'], notas: 'SECRETO' });
  assert.doesNotMatch(html, /<img|<script|<svg|SECRETO/);
  assert.match(html, /&lt;img/); assert.match(html, /&lt;script&gt;/);
  for (const code of ['PGRST202', '42883']) assert.equal(core.esPublicacionNoDisponible({ code }), true);
  assert.equal(core.esPublicacionNoDisponible({ code: '42501' }), false);
});
test('AUTO-1 mapa excluye privados incluso con sesión de personal, tolera esquema previo', () => {
  for (const normalizar of [normalizarSucursal, normalizarEstablecimiento]) {
    assert.equal(normalizar({ publicado_en: null, activo: true, activa: true, verificado: true }).visible, false);
    assert.equal(normalizar({ publicado_en: '2026-11-17', activo: true, activa: true, verificado: true }).visible, true);
    assert.equal(normalizar({ activo: true, activa: true, verificado: true }).visible, true);
  }
});
test('AUTO-1 casilla DEMO solo antes de resolución y texto persistente tras aprobar', () => {
  for (const estado of ['borrador', 'enviada', 'en_revision']) {
    assert.match(htmlPanelAltas([{ id: 1, estado, es_demo: true }]), /data-alta-demo checked/);
  }
  for (const estado of ['aprobada', 'suspendida', 'revocada', 'rechazada']) {
    const html = htmlPanelAltas([{ id: 1, estado, es_demo: true }]);
    assert.doesNotMatch(html, /data-alta-demo/); assert.match(html, /no verificado como negocio real/);
  }
});

function navegador() {
  const llamadas = [], eventos = new Map();
  const resultado = { textContent: '' };
  const botones = [{ disabled: false }, { disabled: false }];
  const nodo = { textContent: '', innerHTML: '', onclick: null, querySelectorAll: () => botones, querySelector: () => resultado };
  let responder = () => ({ data: estado });
  const contexto = { currentUser: { id: 'u1' }, currentRole: 'empleado',
    document: { getElementById: () => nodo }, CustomEvent: class { constructor(type) { this.type = type; } },
    window: { addEventListener: (n, f) => eventos.set(n, f), dispatchEvent: e => eventos.get(e.type)?.() },
    deps: { './app.js': { supabaseClient: { rpc(n, p) { llamadas.push({ n, p }); return Promise.resolve().then(() => responder(n, p)); } } }, './negocio-publicacion-core.js': core },
  };
  const fuente = leer('negocio-publicacion.js').replace(/^import\s+\{([\s\S]*?)\}\s+from\s+['"]([^'"]+)['"];\s*$/gm,
    (_, nombres, ruta) => ruta === './auth.js' ? '' : `const { ${nombres} } = deps[${JSON.stringify(ruta)}];\n`).replace(/^export /gm, '');
  runInNewContext(fuente + '\nglobalThis.api = { cargarPreparacionNegocio };', contexto);
  return { contexto, nodo, resultado, botones, llamadas, eventos, cargar: (...args) => contexto.api.cargarPreparacionNegocio('tarjeta', ...args),
    responder: fn => { responder = fn; }, accion: accion => nodo.onclick({ target: { closest: () => ({ dataset: { publicacionAccion: accion } }) } }) };
}
test('AUTO-1 RPC ausente en lectura y escritura degrada sin consola ni toast', async () => {
  for (const code of ['PGRST202', '42883']) {
    const n = navegador(); n.responder(() => ({ error: { code } }));
    await n.cargar('refaccionaria', 1);
    assert.equal(n.nodo.textContent, core.AVISO_PUBLICACION_NO_DISPONIBLE);
    n.responder(nombre => nombre === 'negocio_estado_preparacion' ? { data: estado } : { error: { code } });
    await n.cargar('refaccionaria', 1); await n.accion('publicar');
    assert.equal(n.nodo.textContent, core.AVISO_PUBLICACION_NO_DISPONIBLE);
  }
});
test('AUTO-1 publicación informa faltantes, permite reintento y llama retirar con tipo/ID', async () => {
  const n = navegador();
  n.responder(nombre => nombre === 'negocio_estado_preparacion' ? { data: estado } : { data: { ok: false, faltantes: ['productos'] } });
  await n.cargar('refaccionaria', 7); await n.accion('publicar');
  assert.match(n.resultado.textContent, /Producto activo/);
  assert.equal(JSON.stringify(n.llamadas.at(-1)), JSON.stringify({ n: 'negocio_publicar', p: { p_tipo: 'refaccionaria', p_id: 7 } }));
  assert.ok(n.botones.every(b => !b.disabled));
  n.responder(nombre => nombre === 'negocio_estado_preparacion' ? { data: { ...estado, publicado: true } } : { data: { ok: true } });
  await n.cargar('establecimiento', 8); await n.accion('retirar');
  assert.ok(n.llamadas.some(c => c.n === 'negocio_despublicar' && c.p.p_id === 8 && c.p.p_tipo === 'establecimiento'));
});
test('AUTO-1 descarta consultas de otra sesión/negocio y bloquea doble publicación', async () => {
  const n = navegador(); let resolver;
  n.responder(() => new Promise(r => { resolver = r; }));
  const vieja = n.cargar('refaccionaria', 1); await new Promise(r => setImmediate(r));
  n.contexto.currentUser = { id: 'u2' }; n.eventos.get('autotech:sesion')();
  resolver({ data: estado }); await vieja; assert.equal(n.nodo.innerHTML, '');
  n.responder(() => ({ data: estado })); await n.cargar('refaccionaria', 2);
  n.responder(() => new Promise(r => { resolver = r; }));
  const guardado = n.accion('publicar'); await new Promise(r => setImmediate(r)); await n.accion('publicar');
  assert.equal(n.llamadas.filter(c => c.n === 'negocio_publicar').length, 1);
  resolver({ data: { ok: false, faltantes: ['horario'] } }); await guardado;
});
