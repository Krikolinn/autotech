/* ============================================
   AUTOTECH PRO — exploración previa al bugfix
   Property 1: Bug Condition
   Toda coordenada de esta suite es [coordenadas simuladas].
   Debe detectar el defecto antes del arreglo y pasar al corregirlo.
   Regresión manual: ejecuta el adaptador y núcleo reales con navegador simulado.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, Script } from 'node:vm';
import * as nucleoReal from '../logistics-core.js';
import * as altaReal from '../alta-comercial-core.js';

import {
  MAX_EDAD_GPS_MS,
  construirCatalogoOfertas,
  describirOrigen,
  resolverModoGuardado,
  resolverOrigen,
} from '../logistics-core.js';
import { gen, paraTodo } from './helpers/generadores.mjs';

const ETIQUETA_SIMULADA = '[coordenadas simuladas]';
const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const AHORA_SIMULADO = Date.UTC(2026, 0, 15, 12, 0, 0);
const MONTERREY_CENTRO_SIMULADO = Object.freeze({ lat: 25.6714, lng: -100.309 });
const DIRECCION_NO_ELEGIDA_SIMULADA = Object.freeze({
  id: 7,
  alias: 'Casa no elegida',
  lat: 25.69,
  lng: -100.27,
});
const SUCURSAL_SIMULADA = Object.freeze({
  id: 1,
  nombre_comercial: 'Sucursal automatizada',
  latitud: 25.7485,
  longitud: -100.3015,
  activa: true,
});
const PRODUCTO_SIMULADO = Object.freeze({
  id: 101,
  refaccionaria_id: 1,
  sku: 'SIM-UBI-001',
  numero_parte: 'SIM-UBI-001',
  nombre: 'Producto automatizado',
  precio: 680,
  precio_venta_publico: 680,
  stock: 5,
  stock_actual: 5,
  activo: true,
});

function aCalculoDependiente(oferta) {
  return {
    distanceKm: oferta?.distanciaKm ?? null,
    billableKm: oferta?.kmFacturable ?? null,
    shippingCost: oferta?.costoEnvio ?? null,
    eta: oferta && (oferta.etaMin !== null || oferta.etaMax !== null)
      ? { min: oferta.etaMin, max: oferta.etaMax }
      : null,
    dependentTotal: oferta?.totalEstimado ?? null,
  };
}

/** Predicado normativo de design.md; no reproduce la implementación actual. */
function expectedBehavior(result) {
  const pendingOriginIsSafe = result.origin?.estado === 'pendiente'
    && result.origin?.etiqueta === 'Ubicación pendiente'
    && !Object.prototype.hasOwnProperty.call(result.origin, 'lat')
    && !Object.prototype.hasOwnProperty.call(result.origin, 'lng');
  const dependentValuesAbsent = result.locationDependentCalculations.every((calculation) =>
    calculation.distanceKm === null
      && calculation.billableKm === null
      && calculation.shippingCost === null
      && calculation.eta === null
      && calculation.dependentTotal === null);
  const preservedIndependentFlows = result.catalog.available === true
    && result.storePickup.available === true
    && result.storePickup.shippingCost === 0;
  return pendingOriginIsSafe
    && dependentValuesAbsent
    && preservedIndependentFlows
    && result.didNotSelectFallback === true;
}

function observarResultadoActual(entradaOrigen) {
  const origin = resolverOrigen(entradaOrigen);
  const filas = [PRODUCTO_SIMULADO];
  const sucursales = [SUCURSAL_SIMULADA];
  const entregaDirecta = construirCatalogoOfertas(filas, sucursales, origin, 'barato');
  const entregaExpress = construirCatalogoOfertas(filas, sucursales, origin, 'rapida');
  const recoger = construirCatalogoOfertas(filas, sucursales, origin, 'recoger');
  return {
    evidencia: ETIQUETA_SIMULADA,
    origin,
    locationDependentCalculations: [
      aCalculoDependiente(entregaDirecta[0]),
      aCalculoDependiente(entregaExpress[0]),
    ],
    didNotSelectFallback: !['direccion', 'referencia'].includes(origin?.fuente),
    catalog: { available: entregaDirecta.length > 0 },
    storePickup: {
      available: recoger.length > 0,
      shippingCost: recoger[0]?.costoEnvio ?? null,
    },
  };
}

function afirmarExpectedBehavior(entradaOrigen, nombreCaso) {
  const result = observarResultadoActual(entradaOrigen);
  assert.equal(
    expectedBehavior(result),
    true,
    `Contraejemplo ${ETIQUETA_SIMULADA} (${nombreCaso}): ${JSON.stringify(result)}`,
  );
}

const CONDICIONES_SIMULADAS = Object.freeze([
  (prng) => ({
    caso: 'GPS ausente',
    entradaOrigen: { modo: 'gps', gps: null, direccionActiva: null, ahora: AHORA_SIMULADO },
    coordenadasFixture: gen.coordenadaMonterrey(prng),
  }),
  (prng) => ({
    caso: 'GPS fallido y dirección válida no elegida',
    entradaOrigen: {
      modo: 'gps',
      gps: { motivo: gen.elegir(prng, ['permiso_denegado', 'gps_no_disponible', 'gps_sin_respuesta']) },
      direccionActiva: { ...DIRECCION_NO_ELEGIDA_SIMULADA },
      ahora: AHORA_SIMULADO,
    },
    coordenadasFixture: gen.coordenadaMonterrey(prng),
  }),
  (prng) => {
    const gps = gen.coordenadaMonterrey(prng);
    return {
      caso: 'GPS vencido',
      entradaOrigen: {
        modo: 'gps',
        gps: { ...gps, timestamp: AHORA_SIMULADO - MAX_EDAD_GPS_MS - 1 },
        direccionActiva: null,
        ahora: AHORA_SIMULADO,
      },
      coordenadasFixture: gps,
    };
  },
  (prng) => ({
    caso: 'GPS inválido',
    entradaOrigen: {
      modo: 'gps',
      gps: { ...gen.coordenadaInvalida(prng), timestamp: AHORA_SIMULADO },
      direccionActiva: null,
      ahora: AHORA_SIMULADO,
    },
    coordenadasFixture: gen.coordenadaMonterrey(prng),
  }),
  (prng) => ({
    caso: 'preferencia heredada ref',
    entradaOrigen: { modo: 'ref', gps: null, direccionActiva: null, ahora: AHORA_SIMULADO },
    coordenadasFixture: gen.coordenadaMonterrey(prng),
  }),
  (prng) => ({
    caso: 'borrador manual no confirmado',
    entradaOrigen: {
      modo: 'manual',
      gps: null,
      direccionActiva: null,
      puntoManual: { ...gen.coordenadaMonterrey(prng), confirmed: false },
      ahora: AHORA_SIMULADO,
    },
    coordenadasFixture: gen.coordenadaMonterrey(prng),
  }),
]);

// **Validates: Requirements 1.1, 1.2, 1.3, 1.5, 1.6**
test(`${ETIQUETA_SIMULADA} Property 1: Bug Condition — sin respaldo automático de ubicación del cliente`, () => {
  paraTodo(
    `${ETIQUETA_SIMULADA} Property 1: Bug Condition — expectedBehavior`,
    (prng, indice) => {
      const generado = CONDICIONES_SIMULADAS[indice % CONDICIONES_SIMULADAS.length](prng);
      return { evidencia: ETIQUETA_SIMULADA, ...generado };
    },
    ({ entradaOrigen, caso }) => afirmarExpectedBehavior(entradaOrigen, caso),
    { casos: 60, semilla: 0x10ca710 },
  );
});

// **Validates: Requirements 1.1, 1.6**
test(`${ETIQUETA_SIMULADA} núcleo: un error GPS no debe activar una dirección válida no elegida`, () => {
  afirmarExpectedBehavior({
    modo: 'gps',
    gps: { motivo: 'gps_no_disponible' },
    direccionActiva: { ...DIRECCION_NO_ELEGIDA_SIMULADA },
    ahora: AHORA_SIMULADO,
  }, 'fuente direccion sin elección explícita');
});

// **Validates: Requirements 1.1, 1.6**
test(`${ETIQUETA_SIMULADA} núcleo: GPS ausente debe dejar ubicación pendiente`, () => {
  afirmarExpectedBehavior({ modo: 'gps', gps: null, direccionActiva: null, ahora: AHORA_SIMULADO }, 'GPS ausente');
});

// **Validates: Requirements 1.1, 1.7**
test(`${ETIQUETA_SIMULADA} núcleo: GPS fallido debe dejar ubicación pendiente`, () => {
  afirmarExpectedBehavior({
    modo: 'gps',
    gps: { motivo: 'gps_no_disponible' },
    direccionActiva: null,
    ahora: AHORA_SIMULADO,
  }, 'GPS fallido');
});

// **Validates: Requirements 1.1**
test(`${ETIQUETA_SIMULADA} núcleo: GPS vencido debe dejar ubicación pendiente`, () => {
  afirmarExpectedBehavior({
    modo: 'gps',
    gps: { lat: 25.68, lng: -100.31, timestamp: AHORA_SIMULADO - MAX_EDAD_GPS_MS - 1 },
    direccionActiva: null,
    ahora: AHORA_SIMULADO,
  }, 'GPS vencido por 1 ms');
});

// **Validates: Requirements 1.1**
test(`${ETIQUETA_SIMULADA} núcleo: GPS inválido debe dejar ubicación pendiente`, () => {
  afirmarExpectedBehavior({
    modo: 'gps',
    gps: { lat: 91, lng: -100.31, timestamp: AHORA_SIMULADO },
    direccionActiva: null,
    ahora: AHORA_SIMULADO,
  }, 'GPS con latitud fuera de rango');
});

// **Validates: Requirements 1.3, 1.6**
test(`${ETIQUETA_SIMULADA} persistencia: la preferencia heredada ref debe restaurarse como pendiente`, () => {
  const actual = resolverModoGuardado('ref', [{ ...DIRECCION_NO_ELEGIDA_SIMULADA }]);
  assert.deepEqual(
    actual,
    { modo: 'pendiente', recuperado: false, migrado: true, motivo: 'ref_retirada' },
    `Contraejemplo ${ETIQUETA_SIMULADA}: ref fue aceptado/restaurado: ${JSON.stringify(actual)}`,
  );
});

// **Validates: Requirements 1.4, 1.6**
test(`${ETIQUETA_SIMULADA} núcleo: un Fix_GPS con accuracy 34 conserva y presenta precisionM`, () => {
  const fixGpsSimulado = {
    lat: 25.68,
    lng: -100.31,
    timestamp: AHORA_SIMULADO,
    precisionM: 34,
    accuracy: 34,
  };
  const origin = resolverOrigen({ modo: 'gps', gps: fixGpsSimulado, ahora: AHORA_SIMULADO });
  const presentation = describirOrigen(origin);
  assert.equal(origin.precisionM, 34, `Contraejemplo ${ETIQUETA_SIMULADA}: precisionM perdida: ${JSON.stringify({ fixGpsSimulado, origin, presentation })}`);
  assert.match(presentation.detalle, /±34 m/, `Contraejemplo ${ETIQUETA_SIMULADA}: precisión no presentada: ${JSON.stringify(presentation)}`);
});

// Integración del adaptador con DOM, Leaflet, almacenamiento y base de datos simulados.
// Se ejecutan el módulo real y el núcleo real; no se duplica la máquina de estados.
// Esto no sustituye una prueba visual en Chrome/Firefox ni usa la ubicación física.
const CLAVE_ORIGEN_SIMULADA = 'autotech_origen_v1';
const MANUAL_PREVIO_SIMULADO = Object.freeze({
  modo: 'manual',
  manual: { lat: 25.68, lng: -100.31, confirmadoEn: AHORA_SIMULADO - 1000 },
});
const PUNTO_MANUAL_SIMULADO = Object.freeze({ lat: 19.4326, lng: -99.1332 });
const OTRO_PUNTO_SIMULADO = Object.freeze({ lat: 20.6736, lng: -103.344 });
const comoJSON = (valor) => JSON.parse(JSON.stringify(valor)); // Objetos entre contextos VM.

/** Contexto nuevo por caso; nunca importa app.js ni abre conexiones reales. */
function crearAdaptadorManualSimulado(guardado = MANUAL_PREVIO_SIMULADO) {
  const almacen = new Map([[CLAVE_ORIGEN_SIMULADA, JSON.stringify(guardado)]]);
  const escrituras = [];
  const eventos = [];
  const operacionesRed = [];
  const listeners = new Map();
  const pendientes = [];
  const marcadores = new Set();
  const elementos = new Map();
  for (const id of [
    'ecosystem-map-modal', 'ecosystem-map', 'ecosystem-map-estado',
    'ecosystem-directory', 'ecosystem-conteo', 'ecosystem-origen-texto',
    'manual-location-review', 'manual-location-coordinates',
    'btn-confirmar-ubicacion-manual', 'btn-reubicar-ubicacion-manual',
    'map-seleccion-banner', 'map-seleccion-texto',
  ]) {
    const clases = new Set(['hidden']);
    const atributos = new Map();
    elementos.set(id, {
      id, textContent: '', innerHTML: '', disabled: true,
      classList: {
        add: (...nombres) => nombres.forEach((n) => clases.add(n)),
        remove: (...nombres) => nombres.forEach((n) => clases.delete(n)),
        contains: (nombre) => clases.has(nombre),
        toggle(nombre, forzar) {
          const agregar = forzar ?? !clases.has(nombre);
          if (agregar) clases.add(nombre); else clases.delete(nombre);
          return agregar;
        },
      },
      setAttribute: (nombre, valor) => atributos.set(nombre, String(valor)),
      getAttribute: (nombre) => atributos.get(nombre) ?? null,
      focus() {},
    });
  }
  const elemento = (id) => elementos.get(id) ?? null;
  const manejadoresMapa = new Map();
  let centro = { lat: 0, lng: 0 };
  let zoom = 2;
  const mapa = {
    setView(punto, nuevoZoom) {
      centro = { lat: punto[0], lng: punto[1] };
      zoom = nuevoZoom;
      return this;
    },
    getCenter: () => ({ ...centro }), getZoom: () => zoom,
    fitBounds() { return this; }, invalidateSize() {},
    on(tipo, callback) { manejadoresMapa.set(tipo, callback); return this; },
  };
  function crearMarcador(punto, opciones = {}) {
    const marcador = {
      punto: [...punto], clase: opciones.icon?.className ?? '',
      bindPopup() { return this; }, openPopup() { return this; },
      addTo(capa) { marcadores.add(this); capa.miembros?.add(this); return this; },
      remove() { marcadores.delete(this); },
    };
    return marcador;
  }
  const L = {
    map: () => mapa, divIcon: (opciones) => opciones, marker: crearMarcador,
    circle: crearMarcador,
    layerGroup() {
      return {
        miembros: new Set(), addTo() { return this; },
        clearLayers() { this.miembros.forEach((m) => m.remove()); this.miembros.clear(); },
      };
    },
  };
  // Solo SELECT de fixtures vacíos. Cualquier escritura o petición HTTP es un error.
  const rechazarOperacion = (...args) => {
    operacionesRed.push(args);
    throw new Error('La prueba no permite peticiones HTTP ni escrituras en Supabase');
  };
  const supabaseClient = {
    from() {
      return {
        select() { return this; }, eq() { return this; },
        order: async () => ({ data: [], error: null }),
        insert: rechazarOperacion, update: rechazarOperacion,
        upsert: rechazarOperacion, delete: rechazarOperacion,
      };
    },
    rpc: rechazarOperacion,
  };
  const dependencias = {
    './logistics-core.js': nucleoReal,
    './alta-comercial-core.js': altaReal,
    './app.js': { supabaseClient, showToast() {} },
    './auth.js': { currentUser: null },
    './dialogos.js': { confirmar: async () => true, solicitarTexto: async () => null, conDisparador: async (_clave, tarea) => tarea() },
    './config-publica.js': { CONFIG_MAPAS: { claveApi: '' } },
    './ui-motion.js': {
      abrirDialogo: (id) => elemento(id).classList.remove('hidden'),
      cerrarDialogo: (id) => elemento(id).classList.add('hidden'),
      registrarCierreConEscape() {},
    },
  };
  const contexto = {
    __dependencias: dependencias,
    document: {
      readyState: 'loading', getElementById: elemento,
      querySelectorAll: () => [], addEventListener() {},
    },
    localStorage: {
      getItem: (clave) => almacen.get(clave) ?? null,
      setItem(clave, valor) { escrituras.push({ clave, valor }); almacen.set(clave, valor); },
      removeItem(clave) { escrituras.push({ clave, valor: null }); almacen.delete(clave); },
    },
    navigator: { onLine: true }, isSecureContext: true, L,
    location: { origin: 'http://localhost:5501' },
    Date: class extends Date { static now() { return AHORA_SIMULADO; } },
    CustomEvent: class { constructor(type, { detail }) { this.type = type; this.detail = detail; } },
    console: { log() {}, info() {}, warn() {}, error() {} },
    fetch: rechazarOperacion,
    requestAnimationFrame(callback) { callback(); return 1; },
    // Las animaciones diferidas quedan fuera de esta prueba de estado.
    setTimeout() { return 1; }, clearTimeout() {},
    addEventListener(tipo, callback) {
      if (!listeners.has(tipo)) listeners.set(tipo, []);
      listeners.get(tipo).push(callback);
    },
    dispatchEvent(evento) {
      eventos.push(comoJSON({ type: evento.type, detail: evento.detail }));
      for (const callback of listeners.get(evento.type) ?? []) {
        const resultado = callback(evento);
        if (resultado?.then) pendientes.push(resultado);
      }
      return true;
    },
  };
  contexto.window = contexto;

  // Node VM sin flags experimentales: solo se enlazan imports nombrados y exports.
  // Los cuerpos de las funciones de producción permanecen intactos.
  const fuente = readFileSync(join(RAIZ, 'logistics-ecosystem.js'), 'utf8');
  let importsEnlazados = 0;
  const ejecutable = fuente
    .replace(/^import\s+\{([\s\S]*?)\}\s+from\s+(['"])([^'"]+)\2;\s*$/gm,
      (_declaracion, nombres, _comilla, ruta) => {
        assert.ok(Object.hasOwn(dependencias, ruta), `Import no simulado: ${ruta}`);
        importsEnlazados += 1;
        return `const { ${nombres.replace(/\bas\b/g, ':')} } = __dependencias[${JSON.stringify(ruta)}];`;
      })
    .replace(/^export \* from ['"]\.\/logistics-core\.js['"];\s*$/gm, '')
    .replace(/^export (?=(?:async )?function\b|const\b)/gm, '');
  assert.equal(importsEnlazados, Object.keys(dependencias).length, 'Revisar imports del adaptador');
  const apiPublica = [
    'abrirMapaEcosistema', 'iniciarUbicacionManual', 'colocarBorradorUbicacionManual',
    'usarCentroParaUbicacionManual', 'usarCentroDelMapa', 'reubicarUbicacionManual',
    'confirmarUbicacionManual', 'cancelarUbicacionManual', 'cerrarMapaEcosistema',
    'obtenerBorradorUbicacionManual', 'obtenerModoOrigen', 'obtenerCoordenadasCliente',
    'establecerModoOrigen', 'seleccionarPuntoEnMapa', 'cancelarSeleccionMapa',
  ];
  new Script(`${ejecutable}\nglobalThis.__api = { ${apiPublica.join(', ')} };`, {
    filename: 'logistics-ecosystem.js',
  }).runInContext(createContext(contexto), { timeout: 3000 });
  const api = contexto.__api;
  const consultarOrigen = async () => comoJSON(await api.obtenerCoordenadasCliente({
    silencioso: true, evidencia: ETIQUETA_SIMULADA,
  }));
  return {
    api, elemento, escrituras, eventos, operacionesRed, consultarOrigen,
    almacenado: () => almacen.get(CLAVE_ORIGEN_SIMULADA),
    borrador: () => comoJSON(api.obtenerBorradorUbicacionManual()),
    marcadoresProvisionales: () => [...marcadores].filter((m) => m.clase.includes('marcador-borrador-manual')),
    centrar(punto) { centro = { ...punto }; },
    clic(punto) {
      const callback = manejadoresMapa.get('click');
      assert.equal(typeof callback, 'function', 'Debe estar cableado el clic real del mapa');
      callback({ latlng: { ...punto } });
    },
    async estabilizar() {
      while (pendientes.length) await Promise.all(pendientes.splice(0));
      assert.equal(operacionesRed.length, 0, 'No debe haber red ni escrituras reales');
    },
  };
}

async function verificarOrigenConservado(entorno, anterior) {
  await entorno.estabilizar();
  assert.equal(entorno.almacenado(), anterior.almacenado, 'No guardar el borrador antes de confirmar');
  assert.deepEqual(await entorno.consultarOrigen(), anterior.origen, 'Conservar el origen activo');
  assert.equal(entorno.escrituras.length, anterior.escrituras, 'No realizar escrituras prematuras');
  assert.equal(entorno.eventos.length, anterior.eventos, 'No emitir un cambio prematuro');
}

async function tomarEstadoPrevio(entorno) {
  return {
    almacenado: entorno.almacenado(), origen: await entorno.consultarOrigen(),
    escrituras: entorno.escrituras.length, eventos: entorno.eventos.length,
  };
}

// **Validates: Requirements 1.5, 1.6 — acciones reales con coordenadas simuladas**
test(`${ETIQUETA_SIMULADA} adaptador manual: clic y ambos controles de centro solo actualizan el borrador`, async () => {
  const e = crearAdaptadorManualSimulado();
  const previo = await tomarEstadoPrevio(e);
  assert.equal(await e.api.iniciarUbicacionManual(), true);
  assert.deepEqual(e.borrador(), { activo: true, punto: null });
  assert.equal(e.elemento('manual-location-review').getAttribute('aria-hidden'), 'false');
  assert.equal(e.elemento('btn-confirmar-ubicacion-manual').disabled, true);
  await verificarOrigenConservado(e, previo);

  e.centrar(PUNTO_MANUAL_SIMULADO);
  assert.equal(e.api.usarCentroParaUbicacionManual(), true);
  assert.deepEqual(e.borrador(), { activo: true, punto: PUNTO_MANUAL_SIMULADO });
  assert.equal(e.elemento('btn-confirmar-ubicacion-manual').disabled, false);
  assert.match(e.elemento('manual-location-coordinates').textContent, /19\.432600, -99\.133200/);
  await verificarOrigenConservado(e, previo);

  e.clic(OTRO_PUNTO_SIMULADO);
  assert.deepEqual(e.borrador(), { activo: true, punto: OTRO_PUNTO_SIMULADO });
  assert.deepEqual(e.marcadoresProvisionales().map((m) => m.punto), [[20.6736, -103.344]]);
  await verificarOrigenConservado(e, previo);

  e.centrar(MONTERREY_CENTRO_SIMULADO);
  e.api.usarCentroDelMapa(); // Protección del control genérico cuando el manual está activo.
  assert.deepEqual(e.borrador(), { activo: true, punto: MONTERREY_CENTRO_SIMULADO });
  await verificarOrigenConservado(e, previo);
});

test(`${ETIQUETA_SIMULADA} adaptador manual: cancelar o cerrar descarta el punto y conserva el origen`, async () => {
  for (const accion of ['cancelarUbicacionManual', 'cerrarMapaEcosistema']) {
    const e = crearAdaptadorManualSimulado();
    const previo = await tomarEstadoPrevio(e);
    await e.api.iniciarUbicacionManual();
    assert.equal(e.api.colocarBorradorUbicacionManual(PUNTO_MANUAL_SIMULADO), true);
    e.api[accion]();
    assert.deepEqual(e.borrador(), { activo: false, punto: null }, accion);
    assert.equal(e.marcadoresProvisionales().length, 0, accion);
    assert.equal(e.elemento('manual-location-review').getAttribute('aria-hidden'), 'true', accion);
    assert.equal(e.elemento('ecosystem-map-modal').classList.contains('hidden'), true, accion);
    assert.equal(e.api.confirmarUbicacionManual(), false, 'No confirmar un borrador descartado');
    await verificarOrigenConservado(e, previo);
  }
});

test(`${ETIQUETA_SIMULADA} adaptador manual: confirmar guarda y emite una sola vez, sin reclasificar como GPS`, async () => {
  const e = crearAdaptadorManualSimulado();
  await e.api.iniciarUbicacionManual();
  const previo = await tomarEstadoPrevio(e);
  e.clic(PUNTO_MANUAL_SIMULADO);
  await verificarOrigenConservado(e, previo);
  assert.equal(e.api.confirmarUbicacionManual(), true);
  await e.estabilizar();
  assert.deepEqual(JSON.parse(e.almacenado()), {
    modo: 'manual', manual: { ...PUNTO_MANUAL_SIMULADO, confirmadoEn: AHORA_SIMULADO },
  });
  const origen = await e.consultarOrigen();
  assert.equal(origen.estado, 'confirmada');
  assert.equal(origen.fuente, 'manual');
  assert.equal(origen.precisionM, null);
  assert.deepEqual({ lat: origen.lat, lng: origen.lng }, PUNTO_MANUAL_SIMULADO);
  assert.equal(e.escrituras.length, previo.escrituras + 1);
  assert.deepEqual(e.eventos.slice(previo.eventos), [{
    type: 'autotech:origen',
    detail: { motivo: 'manual_confirmada', estado: 'confirmada', fuente: 'manual' },
  }]); // El evento no divulga lat/lng.
  assert.deepEqual(e.borrador(), { activo: false, punto: null });
  assert.equal(e.marcadoresProvisionales().length, 0);
  assert.equal(e.elemento('ecosystem-map-modal').classList.contains('hidden'), true);
  const confirmado = await tomarEstadoPrevio(e);
  assert.equal(e.api.confirmarUbicacionManual(), false);
  await verificarOrigenConservado(e, confirmado);

  const recarga = crearAdaptadorManualSimulado(JSON.parse(e.almacenado()));
  assert.deepEqual(await recarga.consultarOrigen(), origen, 'Restaurar solo el punto confirmado');
  assert.deepEqual(recarga.borrador(), { activo: false, punto: null });
});

test(`${ETIQUETA_SIMULADA} adaptador manual: inválidos, reubicar y cambiar de modo impiden confirmar un punto obsoleto`, async () => {
  const e = crearAdaptadorManualSimulado();
  const previo = await tomarEstadoPrevio(e);
  await e.api.iniciarUbicacionManual();
  assert.equal(e.api.confirmarUbicacionManual(), false);
  for (const invalido of [null, {}, { lat: 91, lng: 0 }, { lat: 0, lng: NaN }]) {
    assert.equal(e.api.colocarBorradorUbicacionManual(invalido), false);
    assert.deepEqual(e.borrador(), { activo: true, punto: null });
  }
  e.clic(PUNTO_MANUAL_SIMULADO);
  assert.equal(e.api.reubicarUbicacionManual(), true);
  assert.deepEqual(e.borrador(), { activo: true, punto: null });
  assert.equal(e.marcadoresProvisionales().length, 0);
  assert.equal(e.elemento('btn-confirmar-ubicacion-manual').disabled, true);
  assert.equal(e.api.confirmarUbicacionManual(), false);
  await verificarOrigenConservado(e, previo);

  e.clic(OTRO_PUNTO_SIMULADO);
  assert.equal(e.api.establecerModoOrigen('pendiente'), 'pendiente');
  await e.estabilizar();
  const cambiado = await tomarEstadoPrevio(e);
  assert.equal(cambiado.origen.estado, 'pendiente');
  assert.equal(Object.hasOwn(cambiado.origen, 'lat'), false);
  assert.equal(Object.hasOwn(cambiado.origen, 'lng'), false);
  assert.deepEqual(e.borrador(), { activo: false, punto: null });
  assert.equal(e.marcadoresProvisionales().length, 0);
  assert.equal(e.api.confirmarUbicacionManual(), false);
  await verificarOrigenConservado(e, cambiado);
});

/** Observa una promesa sin colgar la suite si una regresión deja de resolverla. */
function observarSeleccion(promesa) {
  let resultado = 'sin_resolver';
  promesa.then((punto) => { resultado = punto === null ? null : comoJSON(punto); });
  return async () => { await Promise.resolve(); return resultado; };
}

test(`${ETIQUETA_SIMULADA} selector genérico: centro, clic y cancelar conservan su resolución inmediata`, async () => {
  const e = crearAdaptadorManualSimulado();
  await e.api.abrirMapaEcosistema();
  const previo = await tomarEstadoPrevio(e);
  const porCentro = observarSeleccion(e.api.seleccionarPuntoEnMapa());
  e.centrar(PUNTO_MANUAL_SIMULADO);
  e.api.usarCentroDelMapa();
  assert.deepEqual(await porCentro(), PUNTO_MANUAL_SIMULADO);
  const porClic = observarSeleccion(e.api.seleccionarPuntoEnMapa());
  e.clic(OTRO_PUNTO_SIMULADO);
  assert.deepEqual(await porClic(), OTRO_PUNTO_SIMULADO);
  const cancelada = observarSeleccion(e.api.seleccionarPuntoEnMapa());
  e.api.cancelarSeleccionMapa();
  assert.equal(await cancelada(), null);
  assert.equal(e.elemento('map-seleccion-banner').classList.contains('hidden'), true);
  assert.deepEqual(e.borrador(), { activo: false, punto: null });
  await verificarOrigenConservado(e, previo);
});

test(`${ETIQUETA_SIMULADA} selector genérico: abrir manual cancela su promesa y una nueva selección descarta el borrador`, async () => {
  const e = crearAdaptadorManualSimulado();
  await e.api.abrirMapaEcosistema();
  const previo = await tomarEstadoPrevio(e);
  const genericaAnterior = observarSeleccion(e.api.seleccionarPuntoEnMapa());
  await e.api.iniciarUbicacionManual();
  assert.equal(await genericaAnterior(), null);
  e.clic(PUNTO_MANUAL_SIMULADO);
  assert.deepEqual(e.borrador(), { activo: true, punto: PUNTO_MANUAL_SIMULADO });
  const genericaNueva = observarSeleccion(e.api.seleccionarPuntoEnMapa());
  assert.deepEqual(e.borrador(), { activo: false, punto: null });
  assert.equal(e.marcadoresProvisionales().length, 0);
  assert.equal(e.api.confirmarUbicacionManual(), false);
  e.clic(OTRO_PUNTO_SIMULADO);
  assert.deepEqual(await genericaNueva(), OTRO_PUNTO_SIMULADO);
  await verificarOrigenConservado(e, previo);
});

test(`${ETIQUETA_SIMULADA} adaptador manual: con origen pendiente el primer punto también requiere confirmación`, async () => {
  const e = crearAdaptadorManualSimulado({ modo: 'pendiente' });
  const previo = await tomarEstadoPrevio(e);
  await e.api.iniciarUbicacionManual();
  e.clic(PUNTO_MANUAL_SIMULADO);
  await verificarOrigenConservado(e, previo);
  assert.equal(previo.origen.estado, 'pendiente');
  e.api.cancelarUbicacionManual();
  await verificarOrigenConservado(e, previo);
});


// **Validates: Requirements 1.3, 1.6**
test(`${ETIQUETA_SIMULADA} DOM: el selector omite ref y Monterrey Centro como origen del cliente`, () => {
  const html = readFileSync(join(RAIZ, 'index.html'), 'utf8');
  const app = readFileSync(join(RAIZ, 'app.js'), 'utf8');
  const actual = {
    evidencia: ETIQUETA_SIMULADA,
    staticRefOption: /<option\s+value=["']ref["'][^>]*>[^<]*Monterrey Centro/i.test(html),
    dynamicRefOption: /<option\s+value=\\?["']ref\\?["'][^>]*>[^<]*Monterrey Centro/i.test(app),
  };
  assert.deepEqual(
    actual,
    { evidencia: ETIQUETA_SIMULADA, staticRefOption: false, dynamicRefOption: false },
    `Contraejemplo ${ETIQUETA_SIMULADA}: ref permanece en el DOM: ${JSON.stringify(actual)}`,
  );
});

// **Validates: Requirements 1.2, 1.6**
test(`${ETIQUETA_SIMULADA} núcleo: la referencia no debe producir distancia, envío, ETA ni total dependiente`, () => {
  const result = observarResultadoActual({ modo: 'ref', ahora: AHORA_SIMULADO });
  assert.equal(
    expectedBehavior(result),
    true,
    `Contraejemplo ${ETIQUETA_SIMULADA}: la referencia habilitó cálculos: ${JSON.stringify(result)}`,
  );
});
