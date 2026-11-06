/* ============================================
   AUTOTECH PRO — flujo manual de ubicación (tarea 3.6)
   Toda coordenada de esta suite es [coordenadas simuladas].
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { crearFlujoBorradorManual } from '../logistics-core.js';
import { gen, paraTodo } from './helpers/generadores.mjs';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const ETIQUETA = '[coordenadas simuladas]';

function reemplazarGlobal(nombre, valor) {
  const anterior = Object.getOwnPropertyDescriptor(globalThis, nombre);
  Object.defineProperty(globalThis, nombre, { configurable: true, writable: true, value: valor });
  return () => {
    if (anterior) Object.defineProperty(globalThis, nombre, anterior);
    else delete globalThis[nombre];
  };
}

function crearClassList(iniciales = []) {
  const clases = new Set(iniciales);
  return {
    add(...nombres) { nombres.forEach((nombre) => clases.add(nombre)); },
    remove(...nombres) { nombres.forEach((nombre) => clases.delete(nombre)); },
    contains(nombre) { return clases.has(nombre); },
    toggle(nombre, forzar) {
      const activo = forzar === undefined ? !clases.has(nombre) : Boolean(forzar);
      if (activo) clases.add(nombre); else clases.delete(nombre);
      return activo;
    },
  };
}

function crearDocumento() {
  const elementos = new Map();
  const agregar = (id, oculto = false) => {
    const atributos = new Map();
    const elemento = {
      id,
      classList: crearClassList(oculto ? ['hidden'] : []),
      textContent: '',
      innerHTML: '',
      disabled: false,
      dataset: {},
      enfoques: 0,
      setAttribute(nombre, valor) { atributos.set(nombre, String(valor)); },
      getAttribute(nombre) { return atributos.get(nombre) ?? null; },
      querySelector() { return null; },
      scrollIntoView() {},
      focus() { this.enfoques += 1; },
    };
    elementos.set(id, elemento);
    return elemento;
  };
  agregar('ecosystem-map-modal', true);
  agregar('ecosystem-origen-texto');
  agregar('ecosystem-map-estado', true);
  agregar('ecosystem-map');
  agregar('ecosystem-directory');
  agregar('ecosystem-conteo');
  agregar('manual-location-review', true);
  agregar('manual-location-coordinates');
  agregar('btn-confirmar-ubicacion-manual').disabled = true;
  agregar('btn-reubicar-ubicacion-manual').disabled = true;
  agregar('map-seleccion-banner', true);
  agregar('map-seleccion-texto');
  return {
    elementos,
    getElementById(id) { return elementos.get(id) ?? null; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
  };
}

function crearLeaflet(observado) {
  const mapa = {
    zoom: 12,
    centro: [25.67, -100.31],
    setView(coordenadas, zoom) { this.centro = [...coordenadas]; this.zoom = zoom; return this; },
    getZoom() { return this.zoom; },
    getCenter() { return { lat: this.centro[0], lng: this.centro[1] }; },
    fitBounds() { return this; },
    invalidateSize() { return this; },
    on(nombre, manejador) { observado.manejadores.set(nombre, manejador); return this; },
  };
  let numeroCapa = 0;
  return {
    map() { return mapa; },
    layerGroup() {
      const capa = {
        tipo: numeroCapa++ === 0 ? 'comercial' : 'ruta',
        addTo() { return capa; },
        clearLayers() { return capa; },
      };
      return capa;
    },
    divIcon(opciones) { return { ...opciones }; },
    marker(coordenadas, opciones) {
      const registro = { coordenadas: [...coordenadas], opciones, destino: null, popup: '', eliminado: false };
      const marcador = {
        bindPopup(html) { registro.popup = html; return marcador; },
        addTo(destino) {
          registro.destino = destino?.tipo ?? (destino === mapa ? 'mapa' : 'otro');
          observado.marcadores.push(registro);
          return marcador;
        },
        openPopup() { return marcador; },
        remove() { registro.eliminado = true; return marcador; },
      };
      return marcador;
    },
    circle() { return { addTo() { return this; }, remove() {} }; },
    tileLayer() { const capa = { on() { return capa; }, addTo() { return capa; } }; return capa; },
    Control: { extend() { return class { addTo() { return this; } }; } },
    DomUtil: { create() { return { setAttribute() {} }; } },
    DomEvent: { disableClickPropagation() {} },
  };
}

async function conMapaAislado({ preferencia }, verificar) {
  const temporal = await mkdtemp(join(tmpdir(), 'autotech-ubicacion-manual-'));
  const [fuenteAdaptador, fuenteNucleo] = await Promise.all([
    readFile(join(RAIZ, 'logistics-ecosystem.js'), 'utf8'),
    readFile(join(RAIZ, 'logistics-core.js'), 'utf8'),
  ]);
  await Promise.all([
    writeFile(join(temporal, 'logistics-ecosystem.mjs'), fuenteAdaptador.replace(/\.\/(app|auth|logistics-core|alta-comercial-core|config-publica|ui-motion)\.js/g, './$1.mjs')),
    writeFile(join(temporal, 'dialogos.js'), await readFile(join(RAIZ, 'dialogos.js'), 'utf8')),
    writeFile(join(temporal, 'ui-sistema-diseno.js'), await readFile(join(RAIZ, 'ui-sistema-diseno.js'), 'utf8')),
    writeFile(join(temporal, 'logistics-core.mjs'), fuenteNucleo),
    writeFile(join(temporal, 'alta-comercial-core.mjs'), await readFile(join(RAIZ, 'alta-comercial-core.js'), 'utf8')),
    writeFile(join(temporal, 'app.mjs'), [
      'const filas = globalThis.__AUTOTECH_FILAS_MANUALES__;',
      'function consulta(tabla) { return { select() { return this; }, eq() { return this; }, order() { return Promise.resolve({ data: filas[tabla] ?? [], error: null }); } }; }',
      'export const supabaseClient = { from(tabla) { return consulta(tabla); } };',
      'export function showToast() {}',
    ].join('\n')),
    writeFile(join(temporal, 'auth.mjs'), "export let currentUser = { id: 'sesion-manual' };\n"),
    writeFile(join(temporal, 'config-publica.mjs'), "export const CONFIG_MAPAS = { proveedor: 'maptiler', claveApi: 'simulada', estilo: 'dataviz-dark', tamanoTesela: 512, zoomMinimo: 1, zoomMaximo: 20 };\n"),
    writeFile(join(temporal, 'ui-motion.mjs'), [
      "export function abrirDialogo(id) { document.getElementById(id)?.classList.remove('hidden'); }",
      "export function cerrarDialogo(id) { document.getElementById(id)?.classList.add('hidden'); }",
      'export function registrarCierreConEscape() {}',
    ].join('\n')),
  ]);

  const documento = crearDocumento();
  const almacenamiento = new Map([['autotech_origen_v1', JSON.stringify(preferencia)]]);
  const observado = { eventos: [], marcadores: [], manejadores: new Map() };
  const listeners = new Map();
  const windowSimulado = {
    isSecureContext: true,
    addEventListener(nombre, manejador) { listeners.set(nombre, [...(listeners.get(nombre) ?? []), manejador]); },
    dispatchEvent(evento) {
      observado.eventos.push(evento);
      return true;
    },
    ProfileModule: { async obtenerDireccionesUsuario() { return []; } },
  };
  const restaurar = [
    reemplazarGlobal('__AUTOTECH_FILAS_MANUALES__', {
      refaccionarias: [{
        id: 1, nombre_comercial: `${ETIQUETA} Comercio`, direccion_base: 'Dirección comercial',
        latitud: 25.7, longitud: -100.3, activa: true,
      }],
      establecimientos_servicio: [],
    }),
    reemplazarGlobal('window', windowSimulado),
    reemplazarGlobal('document', documento),
    reemplazarGlobal('L', crearLeaflet(observado)),
    reemplazarGlobal('localStorage', {
      getItem(clave) { return almacenamiento.get(clave) ?? null; },
      setItem(clave, valor) { almacenamiento.set(clave, String(valor)); },
      removeItem(clave) { almacenamiento.delete(clave); },
    }),
    reemplazarGlobal('navigator', {
      onLine: true,
      permissions: { async query() { return { state: 'prompt' }; } },
      geolocation: { getCurrentPosition() { throw new Error('El flujo manual no debe consultar GPS'); } },
    }),
    reemplazarGlobal('CustomEvent', class CustomEventSimulado {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    }),
    reemplazarGlobal('fetch', async () => ({ status: 200 })),
    reemplazarGlobal('requestAnimationFrame', (callback) => { callback(); return 1; }),
    reemplazarGlobal('setTimeout', (callback, demora, ...args) => {
      if (demora === 450) callback(...args);
      return 1;
    }),
  ];

  try {
    const modulo = await import(`${pathToFileURL(join(temporal, 'logistics-ecosystem.mjs')).href}?caso=${Date.now()}-${Math.random()}`);
    await verificar({ modulo, observado, documento, almacenamiento });
  } finally {
    for (const restaurarGlobal of restaurar.reverse()) restaurarGlobal();
    await rm(temporal, { recursive: true, force: true });
  }
}

const preferenciaManual = (lat = 25.65, lng = -100.29) => ({
  modo: 'manual',
  manual: { lat, lng, confirmadoEn: 1_700_000_000_000 },
});

function eventoClic(observado, punto) {
  const manejarClic = observado.manejadores.get('click');
  assert.equal(typeof manejarClic, 'function', 'el mapa no registró su manejador de clic');
  manejarClic({ latlng: { ...punto } });
}

// **Validates: Requirements 2.5, 3.6**
test(`${ETIQUETA} unidad 3.6: start/place/relocate/confirm/cancel/close mantienen una frontera explícita`, () => {
  const flujo = crearFlujoBorradorManual();
  const primero = { lat: 25.681, lng: -100.312 };
  const segundo = { lat: 25.694, lng: -100.301 };

  assert.deepEqual(flujo.estado(), { activo: false, punto: null });
  flujo.iniciar();
  assert.equal(flujo.colocar({ lat: 91, lng: 0 }), false);
  assert.deepEqual(flujo.estado(), { activo: true, punto: null });
  assert.equal(flujo.colocar(primero), true);
  assert.deepEqual(flujo.estado(), { activo: true, punto: primero });
  assert.equal(flujo.reubicar(), true);
  assert.deepEqual(flujo.estado(), { activo: true, punto: null });
  assert.equal(flujo.colocar(segundo), true);
  assert.deepEqual(flujo.confirmar(), segundo);
  assert.deepEqual(flujo.estado(), { activo: false, punto: null });
  assert.equal(flujo.confirmar(), null);

  flujo.iniciar();
  flujo.colocar(primero);
  assert.equal(flujo.cancelar(), true);
  assert.equal(flujo.confirmar(), null);
  flujo.iniciar();
  flujo.colocar(segundo);
  assert.equal(flujo.cerrar(), true);
  assert.equal(flujo.confirmar(), null);
});

// **Validates: Requirements 2.5, 3.6**
test(`${ETIQUETA} propiedad 3.6: solo confirmar devuelve el último punto válido colocado`, () => {
  paraTodo(
    `${ETIQUETA} propiedad 3.6: secuencias manuales`,
    (prng) => ({
      primero: gen.coordenada(prng),
      segundo: gen.coordenada(prng),
      salida: gen.elegir(prng, ['confirmar', 'cancelar', 'cerrar']),
    }),
    ({ primero, segundo, salida }) => {
      const flujo = crearFlujoBorradorManual();
      flujo.iniciar();
      assert.equal(flujo.colocar(primero), true);
      assert.equal(flujo.reubicar(), true);
      assert.equal(flujo.colocar(segundo), true);
      const resultado = flujo[salida]();
      if (salida === 'confirmar') assert.deepEqual(resultado, segundo);
      else {
        assert.equal(resultado, true);
        assert.equal(flujo.confirmar(), null);
      }
      assert.deepEqual(flujo.estado(), { activo: false, punto: null });
    },
    { casos: 150, semilla: 0x36a11 },
  );
});

// **Validates: Requirements 2.5, 3.6**
test(`${ETIQUETA} DOM 3.6: revisión y acciones manuales son distintas y accesibles`, () => {
  const html = readFileSync(join(RAIZ, 'index.html'), 'utf8');
  const app = readFileSync(join(RAIZ, 'app.js'), 'utf8');
  const panel = html.match(/<section\b[^>]*id="manual-location-review"[\s\S]*?<\/section>/i)?.[0];
  assert.ok(panel, 'falta el panel de revisión manual');
  assert.match(panel, /role="region"/i);
  assert.match(panel, /aria-labelledby="manual-location-title"/i);
  assert.match(panel, /aria-live="polite"/i);
  assert.match(panel, /Origen provisional:\s*<b>ubicación manual<\/b>/i);
  assert.match(panel, /id="btn-confirmar-ubicacion-manual"[\s\S]*?disabled[\s\S]*?>Confirmar ubicación manual<\/button>/i);
  assert.match(panel, /id="btn-reubicar-ubicacion-manual"[\s\S]*?>Reubicar<\/button>/i);
  assert.match(panel, /id="btn-cancelar-ubicacion-manual"[\s\S]*?>Cancelar<\/button>/i);
  assert.match(html, /id="btn-colocar-ubicacion-manual"[\s\S]*?aria-controls="ecosystem-map-modal"/i);
  assert.match(html, /onclick="window\.LogisticsModule\.cerrarMapaEcosistema\(\)"[^>]*aria-label="Cerrar mapa"/i);
  assert.match(app, /motivo === 'manual_confirmada'[\s\S]*?poblarSelectorOrigen\(\)/);
});

// **Validates: Requirements 2.5, 3.6**
test(`${ETIQUETA} integración 3.6: colocar y recolocar solo cambian revisión y marcador; confirmar persiste y emite`, async () => {
  const anterior = preferenciaManual();
  const primero = { lat: 25.681234, lng: -100.312345 };
  const segundo = { lat: 25.694321, lng: -100.298765 };
  await conMapaAislado({ preferencia: anterior }, async ({ modulo, observado, documento, almacenamiento }) => {
    const serialAnterior = JSON.stringify(anterior);
    assert.equal(await modulo.iniciarUbicacionManual(), true);
    assert.equal(almacenamiento.get('autotech_origen_v1'), serialAnterior);
    assert.equal(observado.eventos.length, 0);
    assert.equal(documento.getElementById('manual-location-review').classList.contains('hidden'), false);
    assert.equal(documento.getElementById('btn-confirmar-ubicacion-manual').disabled, true);

    eventoClic(observado, primero);
    assert.equal(almacenamiento.get('autotech_origen_v1'), serialAnterior);
    assert.equal(observado.eventos.length, 0);
    assert.equal(documento.getElementById('btn-confirmar-ubicacion-manual').disabled, false);
    assert.match(documento.getElementById('manual-location-coordinates').textContent, /25\.681234, -100\.312345/);
    const marcadorPrimero = observado.marcadores.find((m) => /marcador-borrador-manual/.test(m.opciones.icon?.className));
    assert.deepEqual(marcadorPrimero.coordenadas, [primero.lat, primero.lng]);

    assert.equal(modulo.reubicarUbicacionManual(), true);
    assert.equal(marcadorPrimero.eliminado, true);
    assert.equal(documento.getElementById('btn-confirmar-ubicacion-manual').disabled, true);
    assert.equal(observado.eventos.length, 0);
    eventoClic(observado, segundo);
    assert.equal(almacenamiento.get('autotech_origen_v1'), serialAnterior);

    assert.equal(modulo.confirmarUbicacionManual(), true);
    const persistido = JSON.parse(almacenamiento.get('autotech_origen_v1'));
    assert.equal(persistido.modo, 'manual');
    assert.deepEqual({ lat: persistido.manual.lat, lng: persistido.manual.lng }, segundo);
    assert.equal(Number.isFinite(persistido.manual.confirmadoEn), true);
    assert.equal(observado.eventos.length, 1);
    assert.deepEqual(observado.eventos[0].detail, {
      motivo: 'manual_confirmada', estado: 'confirmada', fuente: 'manual',
    });
    assert.equal(Object.hasOwn(observado.eventos[0].detail, 'lat'), false);
    assert.equal(documento.getElementById('manual-location-review').classList.contains('hidden'), true);
    assert.equal(documento.getElementById('ecosystem-map-modal').classList.contains('hidden'), true);

    const origen = await modulo.obtenerCoordenadasCliente({ modo: 'manual', silencioso: true });
    assert.deepEqual({ fuente: origen.fuente, etiqueta: origen.etiqueta, lat: origen.lat, lng: origen.lng }, {
      fuente: 'manual', etiqueta: 'ubicación manual', ...segundo,
    });
  });
});

// **Validates: Requirements 2.5, 3.6**
test(`${ETIQUETA} integración 3.6: cancelar y cerrar descartan el borrador y conservan el origen previo`, async () => {
  for (const salida of ['cancelar', 'cerrar']) {
    const anterior = preferenciaManual(25.61, -100.22);
    await conMapaAislado({ preferencia: anterior }, async ({ modulo, observado, almacenamiento }) => {
      assert.equal(await modulo.iniciarUbicacionManual(), true);
      eventoClic(observado, { lat: 25.7, lng: -100.4 });
      if (salida === 'cancelar') assert.equal(modulo.cancelarUbicacionManual(), true);
      else modulo.cerrarMapaEcosistema();
      assert.equal(almacenamiento.get('autotech_origen_v1'), JSON.stringify(anterior), salida);
      assert.equal(observado.eventos.length, 0, salida);
      assert.deepEqual(modulo.obtenerBorradorUbicacionManual(), { activo: false, punto: null }, salida);
      assert.equal(modulo.confirmarUbicacionManual(), false, salida);
      const origen = await modulo.obtenerCoordenadasCliente({ modo: 'manual', silencioso: true });
      assert.deepEqual({ lat: origen.lat, lng: origen.lng, fuente: origen.fuente }, {
        lat: anterior.manual.lat, lng: anterior.manual.lng, fuente: 'manual',
      }, salida);
    });
  }
});

// **Validates: Requirements 2.5, 3.6**
test(`${ETIQUETA} integración 3.6: recarga restaura solo manual confirmado y cambiar de modo invalida el borrador`, async () => {
  const confirmada = preferenciaManual(25.72, -100.35);
  await conMapaAislado({ preferencia: confirmada }, async ({ modulo, observado, documento, almacenamiento }) => {
    const restaurado = await modulo.obtenerCoordenadasCliente({ modo: 'manual', silencioso: true });
    assert.deepEqual({ fuente: restaurado.fuente, etiqueta: restaurado.etiqueta, lat: restaurado.lat, lng: restaurado.lng }, {
      fuente: 'manual', etiqueta: 'ubicación manual', lat: confirmada.manual.lat, lng: confirmada.manual.lng,
    });
    assert.deepEqual(modulo.obtenerBorradorUbicacionManual(), { activo: false, punto: null });
    assert.equal(documento.getElementById('manual-location-review').classList.contains('hidden'), true);
    assert.equal(observado.eventos.length, 0);

    await modulo.iniciarUbicacionManual();
    eventoClic(observado, { lat: 25.75, lng: -100.38 });
    assert.equal(modulo.establecerModoOrigen('pendiente'), 'pendiente');
    assert.deepEqual(JSON.parse(almacenamiento.get('autotech_origen_v1')), { modo: 'pendiente' });
    assert.deepEqual(modulo.obtenerBorradorUbicacionManual(), { activo: false, punto: null });
    assert.equal(modulo.confirmarUbicacionManual(), false);
    assert.equal(observado.eventos.length, 1);
    assert.deepEqual(observado.eventos[0].detail, { motivo: 'modo', estado: 'pendiente', fuente: null });
  });
});

// **Validates: Requirements 3.6**
test(`${ETIQUETA} preservación 3.6: negocios/grúa conservan selección inmediata por clic, centro y cancelación`, async () => {
  await conMapaAislado({ preferencia: { modo: 'pendiente' } }, async ({ modulo, observado, documento, almacenamiento }) => {
    await modulo.abrirMapaEcosistema();
    const original = almacenamiento.get('autotech_origen_v1');

    const porClic = modulo.seleccionarPuntoEnMapa({ titulo: 'Toca la ubicación del negocio' });
    const punto = { lat: 25.62, lng: -100.24 };
    eventoClic(observado, punto);
    assert.deepEqual(await porClic, punto);

    const porCentro = modulo.seleccionarPuntoEnMapa({ titulo: 'Toca el destino de la grúa' });
    modulo.usarCentroDelMapa();
    assert.deepEqual(await porCentro, { lat: 25.7, lng: -100.3 });

    const cancelada = modulo.seleccionarPuntoEnMapa();
    modulo.cancelarSeleccionMapa();
    assert.equal(await cancelada, null);
    assert.equal(documento.getElementById('manual-location-review').classList.contains('hidden'), true);
    assert.deepEqual(modulo.obtenerBorradorUbicacionManual(), { activo: false, punto: null });
    assert.equal(almacenamiento.get('autotech_origen_v1'), original);
    assert.equal(observado.eventos.length, 0);
  });
});
