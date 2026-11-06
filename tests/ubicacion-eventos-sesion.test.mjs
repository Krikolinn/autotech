/* ============================================
   AUTOTECH PRO — eventos, sesión, direcciones y concurrencia del origen (tarea 3.9)
   Toda coordenada de esta suite es [coordenadas simuladas]: ningún resultado de aquí
   prueba una detección real del navegador.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  crearGestorUltimaSolicitud,
  detalleEventoOrigen,
  direccionElegidaInvalida,
} from '../logistics-core.js';
import { gen, paraTodo } from './helpers/generadores.mjs';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const ETIQUETA = '[coordenadas simuladas]';

// ── NÚCLEO PURO ────────────────────────────

// **Validates: Requirements 2.1, 3.6**
test(`${ETIQUETA} propiedad 3.9: el detalle de autotech:origen nunca lleva coordenadas y solo confirma orígenes válidos`, () => {
  paraTodo(
    `${ETIQUETA} propiedad 3.9: detalle del evento`,
    (prng) => {
      const coordenadas = gen.booleano(prng, 0.3) ? gen.coordenadaInvalida(prng) : gen.coordenada(prng);
      return {
        motivo: gen.elegir(prng, ['gps', 'modo', 'sesion', 'direcciones', 'manual_confirmada']),
        origen: gen.booleano(prng, 0.15) ? null : {
          estado: gen.elegir(prng, ['confirmada', 'pendiente', 'otro']),
          fuente: gen.elegir(prng, ['gps', 'direccion', 'manual', 'referencia', null]),
          ...coordenadas,
          precisionM: gen.entero(prng, 0, 500),
        },
      };
    },
    ({ motivo, origen }) => {
      const detalle = detalleEventoOrigen(motivo, origen);
      assert.deepEqual(Object.keys(detalle).sort(), ['estado', 'fuente', 'motivo']);
      assert.equal(detalle.motivo, motivo);
      const esValido = origen?.estado === 'confirmada'
        && ['gps', 'direccion', 'manual'].includes(origen.fuente)
        && Number.isFinite(origen.lat) && Number.isFinite(origen.lng)
        && Math.abs(origen.lat) <= 90 && Math.abs(origen.lng) <= 180;
      if (esValido) assert.deepEqual(detalle, { motivo, estado: 'confirmada', fuente: origen.fuente });
      else assert.deepEqual(detalle, { motivo, estado: 'pendiente', fuente: null });
    },
  );
});

// **Validates: Requirements 2.3, 3.2**
test(`${ETIQUETA} propiedad 3.9: solo una consulta concluyente sin la fila exacta invalida la dirección elegida`, () => {
  paraTodo(
    `${ETIQUETA} propiedad 3.9: invalidación exacta`,
    (prng) => {
      const direcciones = Array.from({ length: gen.entero(prng, 0, 5) }, () => {
        const fila = gen.direccion(prng);
        return { id: fila.id, lat: fila.latitud, lng: fila.longitud };
      });
      const elegirExistente = direcciones.length > 0 && gen.booleano(prng, 0.6);
      const id = elegirExistente ? gen.elegir(prng, direcciones).id : gen.entero(prng, 10_000, 20_000);
      return {
        modo: gen.booleano(prng, 0.8) ? `dir:${id}` : gen.elegir(prng, ['pendiente', 'gps', 'manual']),
        consulta: { ok: gen.booleano(prng, 0.75), direcciones },
        id,
      };
    },
    ({ modo, consulta, id }) => {
      const invalida = direccionElegidaInvalida(modo, consulta);
      if (!modo.startsWith('dir:') || !consulta.ok) {
        assert.equal(invalida, false, 'un modo sin dirección o un fallo de consulta nunca invalida');
        return;
      }
      const fila = consulta.direcciones.find((d) => d.id === id);
      const sigueValida = Boolean(fila) && fila.lat !== null && fila.lng !== null;
      assert.equal(invalida, !sigueValida);
    },
  );
  assert.equal(direccionElegidaInvalida('dir:3', null), false);
  assert.equal(direccionElegidaInvalida('dir:3', { ok: true, direcciones: [{ id: 4, lat: 25.7, lng: -100.3 }] }), true);
});

// **Validates: Requirements 2.1, 3.6**
test(`${ETIQUETA} propiedad 3.9: con respuestas fuera de orden solo aplica la última solicitud`, () => {
  paraTodo(
    `${ETIQUETA} propiedad 3.9: última solicitud gana`,
    (prng) => {
      const n = gen.entero(prng, 1, 8);
      return {
        valores: Array.from({ length: n }, (_, i) => `eleccion-${i}`),
        ordenRespuestas: gen.barajar(prng, Array.from({ length: n }, (_, i) => i)),
        invalidarAlFinal: gen.booleano(prng, 0.2),
      };
    },
    ({ valores, ordenRespuestas, invalidarAlFinal }) => {
      const gestor = crearGestorUltimaSolicitud();
      const tokens = valores.map(() => gestor.iniciar());
      if (invalidarAlFinal) gestor.invalidar();
      let aplicado = null;
      for (const i of ordenRespuestas) if (gestor.esVigente(tokens[i])) aplicado = valores[i];
      assert.equal(aplicado, invalidarAlFinal ? null : valores.at(-1));
    },
  );
});

// ── ADAPTADOR CON NAVEGADOR SIMULADO ───────

function reemplazarGlobal(nombre, valor) {
  const anterior = Object.getOwnPropertyDescriptor(globalThis, nombre);
  Object.defineProperty(globalThis, nombre, { configurable: true, writable: true, value: valor });
  return () => {
    if (anterior) Object.defineProperty(globalThis, nombre, anterior);
    else delete globalThis[nombre];
  };
}

function elementoGenerico(id) {
  const clases = new Set();
  return {
    id, textContent: '', innerHTML: '', disabled: false, dataset: {}, style: {},
    classList: {
      add: (...n) => n.forEach((c) => clases.add(c)),
      remove: (...n) => n.forEach((c) => clases.delete(c)),
      contains: (c) => clases.has(c),
      toggle: (c, f) => { const a = f === undefined ? !clases.has(c) : Boolean(f); if (a) clases.add(c); else clases.delete(c); return a; },
    },
    setAttribute() {}, getAttribute() { return null; }, querySelector() { return null; },
    querySelectorAll() { return []; }, addEventListener() {}, scrollIntoView() {}, focus() {}, reset() {},
  };
}

/**
 * Carga logistics-ecosystem.js real en una copia temporal con sesión, direcciones y
 * geolocalización controladas por la prueba.
 */
async function conAdaptador({ preferencia, direcciones = [], usuario = { id: 'u-1' } }, verificar) {
  const temporal = await mkdtemp(join(tmpdir(), 'autotech-eventos-origen-'));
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
      'function consulta() { return { select() { return this; }, eq() { return this; }, order() { return Promise.resolve({ data: [], error: null }); } }; }',
      'export const supabaseClient = { from() { return consulta(); } };',
      'export function showToast() {}',
    ].join('\n')),
    writeFile(join(temporal, 'auth.mjs'), [
      'export let currentUser = globalThis.__AUTOTECH_USUARIO_INICIAL__;',
      'globalThis.__AUTOTECH_FIJAR_USUARIO__ = (u) => { currentUser = u; };',
    ].join('\n')),
    writeFile(join(temporal, 'config-publica.mjs'), "export const CONFIG_MAPAS = { proveedor: 'maptiler', claveApi: 'simulada', estilo: 'dataviz-dark', tamanoTesela: 512, zoomMinimo: 1, zoomMaximo: 20 };\n"),
    writeFile(join(temporal, 'ui-motion.mjs'), [
      'export function abrirDialogo() {}',
      'export function cerrarDialogo() {}',
      'export function registrarCierreConEscape() {}',
    ].join('\n')),
  ]);

  const almacenamiento = new Map([['autotech_origen_v1', JSON.stringify(preferencia)]]);
  const elementos = new Map();
  const listeners = new Map();
  const observado = { eventos: [], solicitudesGps: [] };
  const perfil = { direcciones: [...direcciones], fallar: false };
  const windowSimulado = {
    isSecureContext: true,
    addEventListener(nombre, manejador) { listeners.set(nombre, [...(listeners.get(nombre) ?? []), manejador]); },
    dispatchEvent(evento) { observado.eventos.push(evento); return true; },
    ProfileModule: {
      async obtenerDireccionesUsuario() {
        if (perfil.fallar) throw new Error(`${ETIQUETA} consulta fallida simulada`);
        return perfil.direcciones.map((d) => ({ ...d }));
      },
    },
  };
  const restaurar = [
    reemplazarGlobal('__AUTOTECH_USUARIO_INICIAL__', usuario),
    reemplazarGlobal('window', windowSimulado),
    reemplazarGlobal('document', {
      getElementById(id) { if (!elementos.has(id)) elementos.set(id, elementoGenerico(id)); return elementos.get(id); },
      querySelectorAll() { return []; },
      querySelector() { return null; },
      addEventListener() {},
    }),
    reemplazarGlobal('localStorage', {
      getItem(clave) { return almacenamiento.get(clave) ?? null; },
      setItem(clave, valor) { almacenamiento.set(clave, String(valor)); },
      removeItem(clave) { almacenamiento.delete(clave); },
    }),
    reemplazarGlobal('navigator', {
      onLine: true,
      permissions: { async query() { return { state: 'granted' }; } },
      geolocation: {
        getCurrentPosition(exito, error) { observado.solicitudesGps.push({ exito, error }); },
      },
    }),
    reemplazarGlobal('CustomEvent', class CustomEventSimulado {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    }),
    reemplazarGlobal('setTimeout', () => 1),
    reemplazarGlobal('clearTimeout', () => {}),
  ];

  const disparar = async (nombre, detail) => {
    for (const manejador of listeners.get(nombre) ?? []) await manejador({ type: nombre, detail });
  };
  const fijarUsuario = (u) => globalThis.__AUTOTECH_FIJAR_USUARIO__(u);
  const eventosOrigen = () => observado.eventos.filter((e) => e.type === 'autotech:origen');

  try {
    const modulo = await import(`${pathToFileURL(join(temporal, 'logistics-ecosystem.mjs')).href}?caso=${Date.now()}-${Math.random()}`);
    await verificar({ modulo, observado, perfil, almacenamiento, disparar, fijarUsuario, eventosOrigen });
  } finally {
    for (const restaurarGlobal of restaurar.reverse()) restaurarGlobal();
    delete globalThis.__AUTOTECH_FIJAR_USUARIO__;
    await rm(temporal, { recursive: true, force: true });
  }
}

const CASA = Object.freeze({ id: 3, alias: 'Casa', latitud: 25.69, longitud: -100.27 });
const TRABAJO = Object.freeze({ id: 8, alias: 'Trabajo', latitud: 25.65, longitud: -100.38 });

function afirmarSinCoordenadas(eventos) {
  for (const evento of eventos) {
    assert.deepEqual(Object.keys(evento.detail).sort(), ['estado', 'fuente', 'motivo']);
    for (const prohibida of ['lat', 'lng', 'latitud', 'longitud', 'precisionM']) {
      assert.equal(Object.hasOwn(evento.detail, prohibida), false, prohibida);
    }
  }
}

// **Validates: Requirements 2.3, 3.2**
test(`${ETIQUETA} integración 3.9: borrar la dirección elegida la invalida a pendiente sin elegir otra`, async () => {
  await conAdaptador({ preferencia: { modo: 'dir', direccionId: 3 }, direcciones: [CASA, TRABAJO] }, async (ctx) => {
    const { modulo, perfil, almacenamiento, disparar, eventosOrigen } = ctx;
    assert.equal((await modulo.obtenerCoordenadasCliente({ silencioso: true })).fuente, 'direccion');

    perfil.direcciones = [TRABAJO];
    await disparar('autotech:direcciones');

    assert.equal(modulo.obtenerModoOrigen(), 'pendiente');
    assert.deepEqual(JSON.parse(almacenamiento.get('autotech_origen_v1')), { modo: 'pendiente' });
    const origen = await modulo.obtenerCoordenadasCliente({ silencioso: true });
    assert.equal(origen.estado, 'pendiente');
    assert.equal(Object.hasOwn(origen, 'lat'), false);
    assert.equal(eventosOrigen().length, 1, 'un aviso por notificación de direcciones');
    assert.deepEqual(eventosOrigen()[0].detail, { motivo: 'direcciones', estado: 'pendiente', fuente: null });
    assert.equal(typeof modulo.obtenerDireccionActiva, 'undefined', 'no queda API de dirección activa implícita');
  });
});

// **Validates: Requirements 2.3, 3.2**
test(`${ETIQUETA} integración 3.9: un fallo de consulta no se toma como dirección borrada`, async () => {
  await conAdaptador({ preferencia: { modo: 'dir', direccionId: 3 }, direcciones: [CASA] }, async ({ modulo, perfil, disparar, eventosOrigen }) => {
    perfil.fallar = true;
    await disparar('autotech:direcciones');
    assert.equal(modulo.obtenerModoOrigen(), 'dir:3');
    assert.equal(eventosOrigen().length, 1);
    afirmarSinCoordenadas(eventosOrigen());

    perfil.fallar = false;
    await disparar('autotech:direcciones');
    assert.equal(modulo.obtenerModoOrigen(), 'dir:3');
    assert.deepEqual(eventosOrigen()[1].detail, { motivo: 'direcciones', estado: 'confirmada', fuente: 'direccion' });
  });
});

// **Validates: Requirements 2.3, 3.2, 3.6**
test(`${ETIQUETA} integración 3.9: cerrar sesión e iniciar otra cuenta invalidan la dirección privada`, async () => {
  await conAdaptador({ preferencia: { modo: 'dir', direccionId: 3 }, direcciones: [CASA] }, async (ctx) => {
    const { modulo, perfil, disparar, fijarUsuario, eventosOrigen } = ctx;
    fijarUsuario(null);
    await disparar('autotech:sesion', { autenticado: false, rol: null });
    assert.equal(modulo.obtenerModoOrigen(), 'pendiente');
    assert.equal(eventosOrigen().length, 1);
    assert.deepEqual(eventosOrigen()[0].detail, { motivo: 'sesion', estado: 'pendiente', fuente: null });
  });

  await conAdaptador({ preferencia: { modo: 'dir', direccionId: 3 }, direcciones: [CASA] }, async (ctx) => {
    const { modulo, perfil, disparar, fijarUsuario, eventosOrigen } = ctx;
    fijarUsuario({ id: 'otra-cuenta' });
    perfil.direcciones = [TRABAJO];
    await disparar('autotech:sesion', { autenticado: true, rol: 'cliente' });
    assert.equal(modulo.obtenerModoOrigen(), 'pendiente', 'la dirección 3 no pertenece a la cuenta nueva');
    assert.equal(eventosOrigen().length, 1);
    afirmarSinCoordenadas(eventosOrigen());
  });
});

// **Validates: Requirements 2.1, 3.6**
test(`${ETIQUETA} integración 3.9: un callback GPS tardío no reemplaza una elección posterior`, async () => {
  for (const eleccionPosterior of ['pendiente', 'dir:3']) {
    await conAdaptador({ preferencia: { modo: 'gps' }, direcciones: [CASA] }, async ({ modulo, observado, eventosOrigen }) => {
      const pendienteGps = modulo.obtenerCoordenadasCliente({ solicitarPermiso: true, silencioso: true, evidencia: ETIQUETA });
      await new Promise((r) => setImmediate(r));
      assert.equal(observado.solicitudesGps.length, 1, eleccionPosterior);

      modulo.establecerModoOrigen(eleccionPosterior);
      const eventosAntes = eventosOrigen().length;
      observado.solicitudesGps[0].exito({ coords: { latitude: 25.7, longitude: -100.3, accuracy: 20 } });
      await pendienteGps;

      assert.equal(modulo.obtenerModoOrigen(), eleccionPosterior);
      assert.equal(eventosOrigen().length, eventosAntes, `${eleccionPosterior}: sin aviso 'gps' tardío`);
      const origen = await modulo.obtenerCoordenadasCliente({ silencioso: true });
      assert.notEqual(origen.fuente, 'gps', eleccionPosterior);
      afirmarSinCoordenadas(eventosOrigen());
    });
  }
});

// **Validates: Requirements 2.1, 3.6**
test(`${ETIQUETA} integración 3.9: un GPS recibido en modo GPS emite un aviso confirmado sin coordenadas`, async () => {
  await conAdaptador({ preferencia: { modo: 'gps' } }, async ({ modulo, observado, eventosOrigen }) => {
    const pendienteGps = modulo.obtenerCoordenadasCliente({ solicitarPermiso: true, silencioso: true, evidencia: ETIQUETA });
    await new Promise((r) => setImmediate(r));
    observado.solicitudesGps[0].exito({ coords: { latitude: 25.7, longitude: -100.3, accuracy: 34 } });
    const origen = await pendienteGps;
    assert.equal(origen.fuente, 'gps');
    assert.equal(origen.precisionM, 34);
    assert.equal(eventosOrigen().length, 1);
    assert.deepEqual(eventosOrigen()[0].detail, { motivo: 'gps', estado: 'confirmada', fuente: 'gps' });
  });
});

// **Validates: Requirements 2.3, 3.2, 3.6**
test(`${ETIQUETA} propiedad 3.9: secuencias de eventos terminan en la elección explícita o en pendiente, nunca en otra dirección`, async () => {
  const casos = [];
  paraTodo(`${ETIQUETA} propiedad 3.9: secuencias`, (prng) => ({
    pasos: Array.from({ length: gen.entero(prng, 1, 6) }, () => gen.elegir(prng, [
      'borrar_elegida', 'borrar_otra', 'fallo_consulta', 'cerrar_sesion', 'elegir_trabajo', 'elegir_casa', 'pendiente',
    ])),
  }), (entrada) => { casos.push(entrada); }, { casos: 25 });

  for (const { pasos } of casos) {
    await conAdaptador({ preferencia: { modo: 'dir', direccionId: 3 }, direcciones: [CASA, TRABAJO] }, async (ctx) => {
      const { modulo, perfil, disparar, fijarUsuario, eventosOrigen } = ctx;
      let esperado = 'dir:3';
      let sesion = true;
      const existe = (id) => perfil.direcciones.some((d) => d.id === id);
      for (const paso of pasos) {
        perfil.fallar = paso === 'fallo_consulta';
        if (paso === 'borrar_elegida' && esperado.startsWith('dir:')) {
          perfil.direcciones = perfil.direcciones.filter((d) => `dir:${d.id}` !== esperado);
          await disparar('autotech:direcciones');
          esperado = 'pendiente';
        } else if (paso === 'borrar_otra') {
          perfil.direcciones = perfil.direcciones.filter((d) => `dir:${d.id}` === esperado);
          await disparar('autotech:direcciones');
        } else if (paso === 'fallo_consulta') {
          await disparar('autotech:direcciones');
        } else if (paso === 'cerrar_sesion' && sesion) {
          sesion = false;
          fijarUsuario(null);
          await disparar('autotech:sesion', { autenticado: false, rol: null });
          if (esperado.startsWith('dir:')) esperado = 'pendiente';
        } else if (paso === 'elegir_trabajo' && sesion && existe(8)) {
          esperado = modulo.establecerModoOrigen('dir:8');
        } else if (paso === 'elegir_casa' && sesion && existe(3)) {
          esperado = modulo.establecerModoOrigen('dir:3');
        } else if (paso === 'pendiente') {
          esperado = modulo.establecerModoOrigen('pendiente');
        }
        perfil.fallar = false;
        assert.equal(modulo.obtenerModoOrigen(), esperado, JSON.stringify(pasos));
      }
      afirmarSinCoordenadas(eventosOrigen());
    });
  }
});
