import * as sistemaDiseno from '../ui-sistema-diseno.js';
import { simularDialogos } from './helpers/dialogos-simulados.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as core from '../alta-comercial-core.js';
import * as excel from '../inventory-excel-core.js';
import * as logistica from '../logistics-core.js';
import * as negocios from '../erp-negocio-core.js';
import * as horarios from '../erp-horario-core.js';
import * as administracion from '../erp-administracion-core.js';

const catalogo = [
  { clave: 'refacciones', nombre: 'Refacciones', destino: 'refaccionaria', activa: true },
  { clave: 'grua', nombre: 'Grúa', destino: 'establecimiento', activa: true, regulada: true, requisitos: 'Permisos aplicables' },
  { clave: 'otro', nombre: 'Otro', destino: 'ninguno', activa: true },
];
const datos = { nombre_comercial: 'Mi negocio', actividades: ['refacciones'], relacion_negocio: 'propietario', telefono_contacto: '8112345678', direccion: 'Avenida 1', latitud: 0, longitud: -99, descripcion: '' };
const leer = archivo => readFileSync(new URL('../' + archivo, import.meta.url), 'utf8');

test('ALTA: actividades requeridas, vigentes y sin duplicados', () => {
  assert.equal(core.validarSolicitudAlta(datos, catalogo).valido, true);
  for (const actividades of [[], ['inexistente'], ['otro', 'otro']]) assert.ok(core.validarSolicitudAlta({ ...datos, actividades }, catalogo).errores.actividades);
  assert.equal(core.validarSolicitudAlta({ ...datos, actividades: ['otro'] }, catalogo).valido, true);
  assert.ok(core.validarSolicitudAlta(datos, [{ ...catalogo[0], activa: false }]).errores.actividades);
});
test('ALTA: cobertura entre 1 y 100 solo para establecimientos, aun combinados', () => {
  for (const actividades of [['refacciones'], ['otro']]) {
    assert.equal(core.requiereCoberturaAlta(actividades, catalogo), false);
    assert.equal(core.validarSolicitudAlta({ ...datos, actividades, radio_cobertura_km: '999' }, catalogo).payload.radio_cobertura_km, null);
  }
  for (const radio of [null, '', 0, 101, Infinity, 'abc', true]) assert.ok(core.validarSolicitudAlta({ ...datos, actividades: ['grua', 'refacciones'], radio_cobertura_km: radio }, catalogo).errores.radio_cobertura_km, String(radio));
  for (const radio of [1, '100', 25.5]) assert.equal(core.validarSolicitudAlta({ ...datos, actividades: ['grua'], radio_cobertura_km: radio }, catalogo).valido, true);
});
test('ALTA: teléfono, relación, límites de texto y ubicación', () => {
  assert.equal(core.validarSolicitudAlta({ ...datos, telefono_contacto: '(81) 1234-5678' }, catalogo).payload.telefono_contacto, '8112345678');
  for (const telefono of ['', '123456789', '12345678901', '+52 8112345678', '811234567x', '８１１２３４５６７８']) assert.ok(core.validarSolicitudAlta({ ...datos, telefono_contacto: telefono }, catalogo).errores.telefono_contacto);
  for (const relacion of ['propietario', 'representante_legal', 'encargado_autorizado']) assert.equal(core.validarSolicitudAlta({ ...datos, relacion_negocio: relacion }, catalogo).valido, true);
  assert.ok(core.validarSolicitudAlta({ ...datos, relacion_negocio: '__proto__' }, catalogo).errores.relacion_negocio);
  for (const [campo, max] of [['nombre_comercial', 120], ['direccion', 300], ['descripcion', 1000]]) {
    assert.equal(core.validarSolicitudAlta({ ...datos, [campo]: 'x'.repeat(max) }, catalogo).valido, true);
    assert.ok(core.validarSolicitudAlta({ ...datos, [campo]: 'x'.repeat(max + 1) }, catalogo).errores[campo]);
  }
  for (const punto of [{ latitud: null }, { longitud: '' }, { latitud: 91 }, { longitud: -181 }, { latitud: true }]) assert.ok(core.validarSolicitudAlta({ ...datos, ...punto }, catalogo).errores.ubicacion);
});
test('ALTA: borrador incompleto permitido, valores presentes inválidos rechazados', () => {
  assert.equal(core.validarSolicitudAlta({}, catalogo, { borrador: true }).valido, true);
  assert.equal(core.validarSolicitudAlta({ actividades: ['grua'] }, catalogo, { borrador: true }).valido, true);
  for (const invalido of [{ telefono_contacto: '123' }, { radio_cobertura_km: 0, actividades: ['grua'] }, { latitud: 100, longitud: 1 }, { relacion_negocio: 'otro' }]) assert.equal(core.validarSolicitudAlta(invalido, catalogo, { borrador: true }).valido, false);
});
test('ALTA: estados legibles y acciones por estado, rol y terminales', () => {
  assert.deepEqual(Object.values(core.ESTADOS_ALTA), ['Borrador', 'Enviada', 'En revisión', 'Aprobada', 'Rechazada', 'Suspendida', 'Revocada']);
  const usuario = { borrador: ['editar', 'enviar'], enviada: ['retirar'] };
  const admin = { enviada: ['tomar'], en_revision: ['verificar', 'aprobar', 'rechazar'], aprobada: ['suspender'], suspendida: ['reactivar', 'revocar'] };
  for (const estado of [...Object.keys(core.ESTADOS_ALTA), '__proto__', 'desconocido']) {
    assert.deepEqual(core.accionesAlta(estado), Object.hasOwn(usuario, estado) ? usuario[estado] : []);
    assert.deepEqual(core.accionesAlta(estado, true), Object.hasOwn(admin, estado) ? admin[estado] : []);
  }
  assert.equal(core.etiquetaEstadoAlta('__proto__'), 'Estado desconocido');
});
test('ALTA: detección exacta de módulo ausente, sin confundir permisos o red', () => {
  for (const code of ['PGRST202', 'PGRST205', '42883', '42P01']) assert.equal(core.esModuloAltaNoDisponible({ code }), true);
  for (const error of [null, undefined, {}, { code: '42501' }, { code: 'PGRST204' }, new Error('red')]) assert.equal(core.esModuloAltaNoDisponible(error), false);
});
test('ALTA: HTML escapa datos hostiles y no presenta actores ni reputación inventada', () => {
  const hostil = '\"><img src=x onerror=alert(1)><script>ataque</script>';
  const s = { ...datos, id: hostil, estado: 'en_revision', nombre_comercial: hostil, correo_solicitante: hostil, direccion: hostil, descripcion: hostil, telefono_contacto: hostil,
    actividades: [hostil], actividades_aprobadas: [hostil], motivo_resolucion: hostil,
    verificaciones: [{ aspecto: hostil, estado: 'pendiente', nota: hostil }], historial: [{ estado_nuevo: 'enviada', motivo: hostil, ocurrido_en: hostil, actor_id: 'ACTOR-SECRETO' }] };
  const cat = [{ clave: hostil, nombre: hostil, destino: 'ninguno', requisitos: hostil }];
  for (const html of [core.htmlMisSolicitudesAltas([s], cat), core.htmlPanelAltas([s], cat), core.htmlActividadesAlta(cat)]) {
    assert.doesNotMatch(html, /<img|<script|ACTOR-SECRETO|Negocio verificado/);
    assert.match(html, /&lt;img/);
  }
});
test('ALTA: actividades declaradas, aprobadas, checklist de la RPC y mapa por enlace', () => {
  const s = { ...datos, id: 4, estado: 'en_revision', actividades: ['grua', 'otro'], actividades_aprobadas: ['refacciones'], verificaciones: [{ aspecto: 'documentacion', estado: 'no_aplica', nota: 'Sin adjuntos' }], historial: [{ estado_nuevo: 'en_revision', ocurrido_en: '2026-11-01T12:00:00Z' }] };
  const html = core.htmlPanelAltas([s], catalogo);
  for (const texto of ['Grúa (declarada)', 'Refacciones (aprobada)', 'Sin adjuntos', 'No aplica', 'Pendiente', 'Verificado', 'Rechazado', 'maxlength="500"', 'Sin datos personales sensibles', 'disabled data-no-operativa', 'En revisión', 'Historial']) assert.ok(html.includes(texto), texto);
  assert.match(html, /<a href="https:\/\/www.openstreetmap.org\/\?mlat=0&amp;mlon=-99/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /<iframe|<img|<script/);
  assert.doesNotMatch(core.htmlPanelAltas([{ ...s, latitud: null }], catalogo), /openstreetmap/);
  assert.doesNotMatch(core.htmlPanelAltas([{ ...s, verificaciones: [] }], catalogo), /data-alta-aspecto/);
  const ayuda = core.htmlActividadesAlta(catalogo);
  assert.match(ayuda, /requiere permisos específicos/);
  assert.match(ayuda, /se registra; aún no se activa en AutoTech/);
  assert.match(ayuda, /Permisos aplicables/);
  assert.match(core.resumenAprobacionAlta(['refacciones', 'grua'], catalogo), /una refaccionaria.*un establecimiento.*capacidades y cobertura/);
});

// Ejecuta los adaptadores reales con DOM y Supabase simulados; sin red ni PostgreSQL.
function navegador(modulo = 'logistics-ecosystem.js') {
  const elementos = new Map();
  let marcadas = [];
  const toasts = [], llamadas = [], consolas = [], eventos = new Map(), dialogos = [];
  let permisosRespuesta = false;
  let responder = (tipo, nombre) => ({ data: tipo === 'tabla' && nombre === 'actividades_comerciales' ? catalogo : [], error: null });
  const clase = () => { const valores = new Set(['hidden']); return { add: c => valores.add(c), remove: c => valores.delete(c), contains: c => valores.has(c), toggle(c, si) { if (si ?? !valores.has(c)) valores.add(c); else valores.delete(c); } }; };
  function elemento(id) {
    if (!elementos.has(id)) {
      let html = '';
      const atributos = {};
      elementos.set(id, { id, value: '', textContent: '', disabled: false, hidden: false, required: false, classList: clase(), dataset: {},
        setAttribute: (k, v) => { atributos[k] = v; }, getAttribute: k => atributos[k], focus() {},
        reset() { for (const el of elementos.values()) el.value = ''; marcadas = []; },
        get innerHTML() { return html; }, set innerHTML(v) { html = v; if (id === 'alta-actividades-lista') marcadas = [...v.matchAll(/value="([^"]+)" checked/g)].map(m => m[1]); },
      });
    }
    return elementos.get(id);
  }
  const cliente = {
    from(tabla) {
      const llamada = { tipo: 'tabla', nombre: tabla }; llamadas.push(llamada);
      const consulta = { select(columnas) { llamada.columnas = columnas; return this; }, eq(c, v) { (llamada.filtros ??= []).push([c, v]); return this; }, order() { return this; }, in(c, v) { llamada.in = [c, v]; return this; },
        then(ok, mal) { return Promise.resolve().then(() => responder('tabla', tabla, llamada)).then(ok, mal); } };
      return consulta;
    },
    rpc(nombre, parametros) {
      llamadas.push({ tipo: 'rpc', nombre, parametros });
      return Promise.resolve().then(() => {
        if (nombre === 'mis_permisos_internos' && !permisosRespuesta) return { data: { permisos: contexto.currentRole === 'superadmin' ? ['revisar_negocios', 'revisar_prestadores', 'supervisor_operaciones'] : [] } };
        return responder('rpc', nombre, parametros);
      });
    },
  };
  const contexto = { currentUser: { id: 'u1' }, currentRole: modulo === 'inventory-excel.js' ? 'superadmin' : 'cliente',
    setTimeout, clearTimeout, URL, AbortController,
    console: { log() {}, warn: (...args) => consolas.push(args), error: (...args) => consolas.push(args) },
    document: { readyState: 'loading', getElementById: elemento, querySelectorAll(selector) { return selector.includes('input:checked') ? marcadas.map(value => ({ value })) : []; }, addEventListener() {} },
    window: { addEventListener(nombre, fn) { eventos.set(nombre, fn); }, dispatchEvent() {} },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    dependencias: { './ui-sistema-diseno.js': sistemaDiseno,
      './dialogos.js': simularDialogos(mensaje => { dialogos.push(['confirm', mensaje]); return true; }, mensaje => { dialogos.push(['prompt', mensaje]); return 'Motivo operativo'; }),
      './app.js': { supabaseClient: cliente, showToast: (...args) => toasts.push(args) }, './alta-comercial-core.js': core, './inventory-excel-core.js': excel,
      './logistics-core.js': logistica, './erp-negocio-core.js': negocios, './erp-horario-core.js': horarios, './erp-administracion-core.js': administracion,
      './config-publica.js': { CONFIG_MAPAS: {} }, './ui-motion.js': { abrirDialogo() {}, cerrarDialogo() {}, registrarCierreConEscape() {} },
    },
  };
  const fuente = leer(modulo).replace(/^import\s+\{([\s\S]*?)\}\s+from\s+['"]([^'"]+)['"];\s*$/gm, (_, nombres, ruta) => ruta === './auth.js' ? '' : `const { ${nombres} } = dependencias[${JSON.stringify(ruta)}];\n`)
    .replace(/^export \* from .*;\s*$/gm, '').replace(/^export (?=(?:async )?function\b|const\b)/gm, '');
  const api = modulo === 'inventory-excel.js' ? 'cargarAltasERP,manejarAccionAltaERP,cargarPermisosInternosERP,cargarOperadoresERP,guardarPermisoInternoERP,guardarReglaERP' : 'abrirRegistroNegocio,cargarSolicitudesAlta,registrarNegocio,nuevaSolicitudAlta,actualizarCoberturaAlta,manejarAccionAltaUsuario,limpiarSesionAlta';
  runInNewContext(fuente + `\nglobalThis.api = { ${api} };`, contexto);
  elemento('erp-altas-estado').value = 'pendientes';
  return { ...contexto.api, contexto, elemento, llamadas, toasts, consolas, dialogos, eventos,
    responder(fn, permisos = false) { responder = fn; permisosRespuesta = permisos; },
    llenar(cambios = {}) {
      const d = { ...datos, ...cambios };
      for (const [campo, id] of Object.entries({ nombre_comercial: 'nombre', relacion_negocio: 'relacion', telefono_contacto: 'telefono', direccion: 'direccion', descripcion: 'descripcion', radio_cobertura_km: 'radio' })) elemento('reg-neg-' + id).value = d[campo] ?? '';
      marcadas = d.actividades;
      // Coordenadas del editor fijadas mediante un borrador real, sin solicitar GPS.
    },
  };
}
const tablaBase = (tipo, nombre) => ({ data: tipo === 'tabla' && nombre === 'actividades_comerciales' ? catalogo : [], error: null });
const pendiente = () => { let resolver; return { promesa: new Promise(r => { resolver = r; }), resolver: valor => resolver(valor) }; };
const tick = () => new Promise(r => setImmediate(r));
function accion(nombre, id, extras = {}) {
  const tarjeta = { dataset: { altaId: String(id) }, querySelectorAll: () => extras.actividades ?? [], querySelector: () => ({ checked: extras.demo === true }) };
  const boton = { dataset: { altaAccion: nombre }, closest: selector => selector === '[data-alta-id]' ? tarjeta : extras.fila };
  return { preventDefault() {}, target: { closest: () => boton } };
}

test('ALTA navegador: módulo ausente en catálogo, solicitudes, historial y RPC, aviso tranquilo', async () => {
  for (const [origen, code] of [['actividades_comerciales', 'PGRST205'], ['solicitudes_alta_comercial', '42P01'], ['historial_alta_comercial', '42P01'], ['alta_guardar_borrador', 'PGRST202']]) {
    const n = navegador();
    n.responder((tipo, nombre) => nombre === origen ? { error: { code, message: 'interno' } } : nombre === 'solicitudes_alta_comercial' ? { data: [{ ...datos, id: 1, estado: 'borrador' }] } : tablaBase(tipo, nombre));
    await n.abrirRegistroNegocio();
    if (origen === 'alta_guardar_borrador') await n.registrarNegocio(null, true);
    assert.equal(n.elemento('alta-modulo-aviso').textContent, core.AVISO_ALTA_NO_DISPONIBLE);
    assert.equal(n.elemento('alta-form-campos').disabled, true);
    assert.deepEqual(n.toasts, []);
    assert.deepEqual(n.consolas, []);
  }
});
test('ALTA navegador: lecturas con columnas concedidas, propietario y sin actor_id', async () => {
  const n = navegador();
  n.responder((tipo, nombre) => nombre === 'solicitudes_alta_comercial' ? { data: [{ ...datos, id: 3, estado: 'borrador' }] } : tablaBase(tipo, nombre));
  await n.abrirRegistroNegocio();
  const solicitud = n.llamadas.find(c => c.nombre === 'solicitudes_alta_comercial');
  assert.ok(solicitud.columnas.includes('actividades_aprobadas'));
  assert.doesNotMatch(solicitud.columnas, /\*|revisor_id/);
  assert.equal(JSON.stringify(solicitud.filtros), JSON.stringify([['solicitante_id', 'u1']]));
  const historial = n.llamadas.find(c => c.nombre === 'historial_alta_comercial');
  assert.doesNotMatch(historial.columnas, /actor_id|\*/);
  assert.equal(JSON.stringify(historial.in), JSON.stringify(['solicitud_id', [3]]));
});
test('ALTA navegador: doble guardado bloqueado y respuesta antigua de otra sesión descartada', async () => {
  const n = navegador();
  await n.abrirRegistroNegocio();
  const espera = pendiente();
  n.responder((tipo, nombre) => nombre === 'alta_guardar_borrador' ? espera.promesa : tablaBase(tipo, nombre));
  const guardado = n.registrarNegocio(null, true);
  await tick();
  await n.registrarNegocio(null, true);
  assert.equal(n.llamadas.filter(c => c.nombre === 'alta_guardar_borrador').length, 1);
  n.contexto.currentUser = { id: 'u2' };
  n.limpiarSesionAlta();
  espera.resolver({ data: 88 });
  await guardado;
  assert.deepEqual(n.toasts, []);
  assert.equal(n.elemento('alta-editor-titulo').textContent, 'Nueva solicitud');
});
test('ALTA navegador: guardar + enviar, error del servidor y reintento conserva el ID', async () => {
  const n = navegador();
  const s = { ...datos, id: 12, estado: 'borrador' };
  let envios = 0;
  n.responder((tipo, nombre) => {
    if (nombre === 'solicitudes_alta_comercial') return { data: [s] };
    if (nombre === 'alta_guardar_borrador') return { data: 12 };
    if (nombre === 'alta_enviar') return ++envios === 1 ? { error: { message: 'Borrador incompleto o no enviable', code: '22023' } } : { data: null };
    return tablaBase(tipo, nombre);
  });
  await n.abrirRegistroNegocio();
  await n.manejarAccionAltaUsuario(accion('enviar', 12));
  assert.equal(n.toasts[0][0], 'Borrador incompleto o no enviable');
  assert.equal(n.toasts[0][1], 'warning');
  await n.registrarNegocio();
  const escrituras = n.llamadas.filter(c => c.tipo === 'rpc');
  assert.deepEqual(escrituras.map(c => c.nombre), ['alta_guardar_borrador', 'alta_enviar', 'alta_guardar_borrador', 'alta_enviar']);
  assert.equal(escrituras[2].parametros.p_id, 12);
  assert.equal(escrituras[0].parametros.p_datos.telefono_contacto, datos.telefono_contacto);
  assert.equal(escrituras[0].parametros.p_datos.latitud, 0);
});
test('ALTA navegador: retirar enviada usa RPC y terminal no permite acciones', async () => {
  const n = navegador();
  n.responder((tipo, nombre) => nombre === 'solicitudes_alta_comercial' ? { data: [{ ...datos, id: 7, estado: 'enviada' }, { ...datos, id: 8, estado: 'revocada' }] } : tablaBase(tipo, nombre));
  await n.abrirRegistroNegocio();
  await n.manejarAccionAltaUsuario(accion('retirar', 8));
  assert.equal(n.llamadas.filter(c => c.tipo === 'rpc').length, 0);
  await n.manejarAccionAltaUsuario(accion('retirar', 7));
  assert.equal(n.llamadas.find(c => c.tipo === 'rpc').nombre, 'alta_retirar');
});
test('ALTA ERP: pendientes usa bandeja del servidor; Todas envía null', async () => {
  const n = navegador('inventory-excel.js');
  await n.cargarAltasERP();
  assert.ok(n.llamadas.some(c => c.nombre === 'mis_permisos_internos'));
  assert.equal(n.llamadas.filter(c => c.nombre === 'revisor_bandeja_altas').length, 1);
  n.elemento('erp-altas-estado').value = 'todas';
  await n.cargarAltasERP();
  assert.equal(n.llamadas.at(-1).parametros.p_estado, null);
});
test('ALTA ERP: RPC ausente sin toast ni consola; perfil sin permisos no consulta altas', async () => {
  for (const code of ['PGRST202', 'PGRST205', '42883', '42P01']) {
    const n = navegador('inventory-excel.js');
    n.responder(() => ({ error: { code, message: 'no existe' } }));
    await n.cargarAltasERP();
    assert.equal(n.elemento('erp-altas-lista').textContent, core.AVISO_ALTA_NO_DISPONIBLE);
    assert.deepEqual(n.toasts, []);
    assert.deepEqual(n.consolas, []);
    n.contexto.currentRole = 'empleado';
    const antes = n.llamadas.length;
    await n.cargarAltasERP();
    assert.deepEqual(n.llamadas.slice(antes).map(c => c.nombre), ['mis_permisos_internos']);
  }
});
test('ALTA ERP: diálogo propio resume destinos y error de aprobación se conserva', async () => {
  const n = navegador('inventory-excel.js');
  n.responder((tipo, nombre) => nombre === 'revisor_bandeja_altas' ? { data: [{ ...datos, actividades: ['grua', 'refacciones'], id: 9, estado: 'en_revision' }] }
    : nombre === 'admin_resolver_alta' ? { error: { code: '22023', message: 'Faltan verificaciones requeridas' } } : tablaBase(tipo, nombre));
  await n.cargarAltasERP();
  await n.manejarAccionAltaERP(accion('aprobar', 9, { actividades: [{ value: 'grua' }, { value: 'refacciones' }] }));
  assert.equal(n.dialogos[0][0], 'confirm');
  assert.match(n.dialogos[0][1], /una refaccionaria.*un establecimiento/);
  assert.deepEqual(n.toasts.at(-1), ['Faltan verificaciones requeridas', 'warning']);
  const r = n.llamadas.find(c => c.nombre === 'admin_resolver_alta');
  assert.equal(r.parametros.p_decision, 'aprobada');
  assert.equal(JSON.stringify(r.parametros.p_actividades_aprobadas), JSON.stringify(['grua', 'refacciones']));
});
test('ALTA ERP: checklist solo devuelto por servidor, RPC y parámetros exactos', async () => {
  const n = navegador('inventory-excel.js');
  n.responder((tipo, nombre) => nombre === 'revisor_bandeja_altas' ? { data: [{ ...datos, id: 9, estado: 'en_revision', verificaciones: [{ aspecto: 'identidad', estado: 'pendiente' }] }] } : tablaBase(tipo, nombre));
  await n.cargarAltasERP();
  const fila = { dataset: { altaAspecto: 'identidad' }, querySelector: selector => ({ value: selector.includes('estado') ? 'verificado' : 'Comprobación presencial' }) };
  await n.manejarAccionAltaERP(accion('verificar', 9, { fila }));
  const rpc = n.llamadas.find(c => c.nombre === 'admin_registrar_verificacion');
  assert.equal(JSON.stringify(rpc.parametros), JSON.stringify({ p_id: 9, p_aspecto: 'identidad', p_estado: 'verificado', p_nota: 'Comprobación presencial' }));
  assert.match(n.elemento('erp-altas-lista').innerHTML, /value="pendiente" selected/);
});
test('ALTA ERP: rechazo, suspensión, reactivación y revocación conservan motivo y confirmación', async () => {
  for (const [estado, accionNombre, rpc] of [['en_revision', 'rechazar', 'admin_resolver_alta'], ['aprobada', 'suspender', 'admin_suspender_alta'], ['suspendida', 'reactivar', 'admin_reactivar_alta'], ['suspendida', 'revocar', 'admin_revocar_alta']]) {
    const n = navegador('inventory-excel.js');
    n.responder((tipo, nombre) => nombre === 'revisor_bandeja_altas' ? { data: [{ ...datos, id: 9, estado }] } : tablaBase(tipo, nombre));
    await n.cargarAltasERP();
    await n.manejarAccionAltaERP(accion(accionNombre, 9));
    assert.equal(n.llamadas.find(c => c.nombre === rpc).parametros.p_motivo, 'Motivo operativo');
    assert.equal(n.dialogos.at(-1)[0], 'prompt');
    if (accionNombre === 'revocar') assert.equal(n.dialogos[0][0], 'confirm');
  }
});
test('ALTA ERP: cambio de usuario o pérdida de rol descarta respuestas pendientes', async () => {
  const n = navegador('inventory-excel.js');
  const espera = pendiente();
  n.responder((tipo, nombre) => nombre === 'revisor_bandeja_altas' ? espera.promesa : tablaBase(tipo, nombre));
  const carga = n.cargarAltasERP();
  await tick();
  n.contexto.currentRole = 'cliente';
  n.eventos.get('autotech:sesion')();
  espera.resolver({ data: [{ ...datos, id: 99, estado: 'enviada' }] });
  await carga;
  assert.equal(n.elemento('erp-altas-lista').textContent, '');
  assert.equal(n.elemento('erp-tab-btn-altas').classList.contains('hidden'), true);
  assert.deepEqual(n.toasts, []);
});

test('ALTA navegador: validación por campo, aria-invalid y cobertura condicional', async () => {
  const n = navegador();
  await n.abrirRegistroNegocio();
  await n.registrarNegocio();
  assert.equal(n.elemento('reg-neg-nombre').getAttribute('aria-invalid'), 'true');
  assert.equal(n.elemento('reg-neg-actividades').getAttribute('aria-invalid'), 'true');
  assert.equal(n.elemento('alta-error-actividades').textContent, 'Selecciona al menos una actividad.');
  assert.equal(n.llamadas.filter(c => c.tipo === 'rpc').length, 0);
  n.llenar({ actividades: ['grua'] }); n.actualizarCoberturaAlta();
  assert.equal(n.elemento('alta-radio-contenedor').hidden, false);
  assert.equal(n.elemento('reg-neg-radio').required, true);
  n.llenar({ actividades: ['refacciones'] }); n.actualizarCoberturaAlta();
  assert.equal(n.elemento('alta-radio-contenedor').hidden, true);
  assert.equal(n.elemento('reg-neg-radio').required, false);
});
test('ALTA navegador: Nueva solicitud limpia selección del borrador y permite varios IDs', async () => {
  const n = navegador();
  n.responder((tipo, nombre) => nombre === 'solicitudes_alta_comercial' ? { data: [{ ...datos, actividades: ['grua'], id: 3, estado: 'borrador' }] }
    : nombre === 'alta_guardar_borrador' ? { data: 4 } : tablaBase(tipo, nombre));
  await n.abrirRegistroNegocio();
  await n.manejarAccionAltaUsuario(accion('editar', 3));
  assert.match(n.elemento('alta-actividades-lista').innerHTML, /value="grua" checked/);
  n.nuevaSolicitudAlta();
  assert.doesNotMatch(n.elemento('alta-actividades-lista').innerHTML, /checked/);
  assert.equal(n.elemento('alta-editor-titulo').textContent, 'Nueva solicitud');
  await n.registrarNegocio(null, true);
  const rpc = n.llamadas.find(c => c.nombre === 'alta_guardar_borrador');
  assert.equal(rpc.parametros.p_id, null);
  assert.equal(JSON.stringify(rpc.parametros.p_datos.actividades), '[]');
});
test('ALTA navegador: consulta posterior prevalece aunque la anterior regrese tarde', async () => {
  const n = navegador();
  const espera = pendiente();
  let consultas = 0;
  n.responder((tipo, nombre) => nombre === 'solicitudes_alta_comercial'
    ? ++consultas === 1 ? espera.promesa : { data: [{ ...datos, id: 2, estado: 'enviada', nombre_comercial: 'Reciente' }] }
    : tablaBase(tipo, nombre));
  const vieja = n.abrirRegistroNegocio();
  await tick();
  await n.cargarSolicitudesAlta();
  espera.resolver({ data: [{ ...datos, id: 1, estado: 'enviada', nombre_comercial: 'Antigua' }] });
  await vieja;
  assert.match(n.elemento('alta-solicitudes-lista').innerHTML, /Reciente/);
  assert.doesNotMatch(n.elemento('alta-solicitudes-lista').innerHTML, /Antigua/);
});
test('ALTA ERP: mutación ausente usa aviso tranquilo y bloquea doble operación', async () => {
  const n = navegador('inventory-excel.js');
  const espera = pendiente();
  n.responder((tipo, nombre) => nombre === 'revisor_bandeja_altas' ? { data: [{ ...datos, id: 6, estado: 'enviada' }] }
    : nombre === 'admin_tomar_alta' ? espera.promesa : tablaBase(tipo, nombre));
  await n.cargarAltasERP();
  const accionEnCurso = n.manejarAccionAltaERP(accion('tomar', 6));
  await tick();
  await n.manejarAccionAltaERP(accion('tomar', 6));
  assert.equal(n.llamadas.filter(c => c.nombre === 'admin_tomar_alta').length, 1);
  espera.resolver({ error: { code: '42883', message: 'no existe' } });
  await accionEnCurso;
  assert.equal(n.elemento('erp-altas-lista').textContent, core.AVISO_ALTA_NO_DISPONIBLE);
  assert.deepEqual(n.toasts, []);
  assert.deepEqual(n.consolas, []);
});
test('ALTA contrato: sin alta directa, RPC exactas y módulo puro sin E/S', () => {
  const usuario = leer('logistics-ecosystem.js');
  const admin = leer('inventory-excel.js');
  const migracion = leer('supabase/migrations/20261115_alta_comercial.sql');
  assert.doesNotMatch(usuario, /from\('establecimientos_servicio'\)\s*\.insert|validarRegistroNegocio|¡Negocio registrado!/);
  for (const rpc of ['alta_guardar_borrador', 'alta_enviar', 'alta_retirar', 'admin_altas_comerciales', 'admin_tomar_alta', 'admin_registrar_verificacion', 'admin_resolver_alta', 'admin_suspender_alta', 'admin_reactivar_alta', 'admin_revocar_alta']) {
    assert.ok(migracion.includes(`FUNCTION public.${rpc}(`), rpc);
    assert.ok((usuario + admin).includes(`'${rpc}'`), rpc);
  }
  assert.doesNotMatch(leer('alta-comercial-core.js'), /\b(?:document|window|supabaseClient|fetch|localStorage)\s*[.(]/);
});

// AUTO-1: se guarda únicamente la marca autorizada; los demás campos no se reenvían.
test('AUTO-1 ERP: marca DEMO antes de resolver y rechaza cambios tras aprobar', async () => {
  const n = navegador('inventory-excel.js');
  let estado = 'en_revision';
  n.responder((tipo, nombre) => nombre === 'revisor_bandeja_altas'
    ? { data: [{ ...datos, id: 44, estado, es_demo: false }] } : tablaBase(tipo, nombre));
  await n.cargarAltasERP();
  await n.manejarAccionAltaERP(accion('demo', 44, { demo: true }));
  assert.equal(JSON.stringify(n.llamadas.find(c => c.nombre === 'admin_marcar_alta_demo').parametros), JSON.stringify({ p_id: 44, p_es_demo: true }));
  estado = 'aprobada'; await n.cargarAltasERP();
  const antes = n.llamadas.length;
  await n.manejarAccionAltaERP(accion('demo', 44));
  assert.equal(n.llamadas.length, antes);
});

test('AUTO-3: hechos con nivel explícito, reglas versionadas y aprobación pendiente; escape completo', () => {
  const hostil = '<img src=x onerror=alert(1)>';
  const s = { ...datos, estado: 'en_revision', riesgo: 'alto', motor: { resultado: 'revisar' },
    hechos: { correo_confirmado: { valor: true, nivel: 'verificacion_independiente' }, telefono_formato_valido: { valor: true, nivel: 'formato' },
      campos_completos: { valor: true, nivel: 'declaracion' }, [hostil]: { valor: [hostil], nivel: hostil } },
    decisiones: [{ regla_clave: hostil, regla_version: hostil, resultado: hostil }, { regla_clave: 'regulada', regla_version: 2, resultado: 'revisar' }],
    aprobaciones: [{ actividades: [hostil], creada_en: '2026-11-19' }] };
  const html = core.htmlPanelAltas([s]);
  for (const texto of ['La autoaprobación está desactivada', 'Teléfono con formato válido (no verificado)', 'formato', 'declarado', 'verificado independiente', 'Falta segunda aprobación', 'regulada · v2', 'Nivel desconocido']) assert.ok(html.includes(texto), texto);
  assert.doesNotMatch(html, /<img|onerror="|<script/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(core.htmlPanelAltas([{ ...s, estado: 'aprobada' }]), /Falta segunda aprobación/);
  assert.doesNotMatch(core.htmlPanelAltas([{ ...s, puede_revisar: false, puede_cambiar_vigencia: false }]), /data-alta-accion/);
  const operadores = core.htmlOperadoresInternos([{ correo: hostil, permiso: hostil }], [{ clave: hostil, version: hostil, descripcion: hostil, condicion: { valor: hostil } }]);
  assert.doesNotMatch(operadores, /<img/); assert.match(operadores, /&lt;img/);
});

test('AUTO-3: operador con perfil cliente ve bandeja por permisos del servidor y pierde acceso al revocar', async () => {
  const n = navegador('inventory-excel.js'); n.contexto.currentRole = 'cliente';
  let permisos = ['revisar_negocios'];
  n.responder((tipo, nombre) => nombre === 'mis_permisos_internos' ? { data: { permisos } }
    : nombre === 'revisor_bandeja_altas' ? { data: [{ ...datos, id: 20, estado: 'enviada', hechos: {} }] } : tablaBase(tipo, nombre), true);
  await n.cargarAltasERP();
  assert.equal(n.elemento('operaciones-acceso').classList.contains('hidden'), false);
  assert.equal(n.elemento('erp-tab-btn-altas').classList.contains('hidden'), false);
  assert.match(n.elemento('erp-altas-lista').innerHTML, /Mi negocio/);
  assert.equal(n.llamadas.find(c => c.nombre === 'revisor_bandeja_altas').parametros.p_limite, 500);
  permisos = []; await n.cargarAltasERP();
  assert.equal(n.elemento('erp-tab-btn-altas').classList.contains('hidden'), true);
  assert.equal(n.elemento('erp-altas-lista').textContent, '');
});

test('AUTO-3: motor manual usa RPC sin permitir suplantar ejecutor', async () => {
  const n = navegador('inventory-excel.js');
  n.responder((tipo, nombre) => nombre === 'revisor_bandeja_altas' ? { data: [{ ...datos, id: 8, estado: 'enviada' }] } : tablaBase(tipo, nombre));
  await n.cargarAltasERP(); await n.manejarAccionAltaERP(accion('evaluar', 8));
  assert.equal(JSON.stringify(n.llamadas.find(c => c.nombre === 'motor_evaluar_alta').parametros), '{"p_id":8}');
});

test('AUTO-3: otorgar/revocar busca por correo; formulario crea versión sin editar tabla', async () => {
  const n = navegador('inventory-excel.js');
  n.elemento('erp-operador-correo').value = 'operador@auto.test'; n.elemento('erp-operador-permiso').value = 'revisar_negocios';
  n.responder((tipo, nombre) => nombre === 'admin_buscar_usuario' ? { data: [{ usuario_id: 'operador' }] } : tablaBase(tipo, nombre));
  await n.guardarPermisoInternoERP(); await n.guardarPermisoInternoERP(true);
  for (const rpc of ['admin_otorgar_permiso_interno', 'admin_revocar_permiso_interno'])
    assert.equal(JSON.stringify(n.llamadas.find(c => c.nombre === rpc).parametros), '{"p_usuario_id":"operador","p_permiso":"revisar_negocios"}');
  for (const [id, value] of Object.entries({ clave: 'nueva', descripcion: 'Regla local', hecho: 'correo_confirmado', operador: '=', valor: 'true', resultado: 'revisar', prioridad: '10', actividades: 'grua, refacciones' })) n.elemento('erp-regla-' + id).value = value;
  n.elemento('erp-regla-activa').checked = true; n.elemento('erp-regla-riesgo').checked = true;
  await n.guardarReglaERP();
  const regla = n.llamadas.find(c => c.nombre === 'admin_guardar_regla').parametros;
  assert.equal(regla.p_es_riesgo, true);
  assert.equal(JSON.stringify(regla.p_condicion), '{"hecho":"correo_confirmado","op":"=","valor":true}');
  assert.equal(JSON.stringify(regla.p_aplica_a), '{"actividades":["grua","refacciones"]}');
  n.contexto.currentRole = 'cliente';const antes = n.llamadas.length;
  await n.guardarPermisoInternoERP();await n.guardarReglaERP();await n.cargarOperadoresERP();assert.equal(n.llamadas.length, antes);
});

test('AUTO-3: búsqueda de operador pendiente no escribe después de cambiar sesión', async () => {
  const n = navegador('inventory-excel.js'), espera = pendiente();
  n.elemento('erp-operador-correo').value = 'operador@auto.test';
  n.responder((tipo, nombre) => nombre === 'admin_buscar_usuario' ? espera.promesa : tablaBase(tipo, nombre));
  const guardado = n.guardarPermisoInternoERP(); await tick();
  n.contexto.currentUser = { id: 'otra' }; n.eventos.get('autotech:sesion')();
  espera.resolver({ data: [{ usuario_id: 'operador' }] }); await guardado;
  assert.ok(!n.llamadas.some(c => c.nombre === 'admin_otorgar_permiso_interno'));
});
