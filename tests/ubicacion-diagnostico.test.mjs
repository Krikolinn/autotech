/* ============================================
   AUTOTECH PRO — diagnóstico de geolocalización (tarea 3.7)
   Todo intento de esta suite usa [coordenadas simuladas].
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const ETIQUETA = '[coordenadas simuladas]';
const ORIGEN_PAGINA = 'https://pruebas.local';

function reemplazarGlobal(nombre, valor) {
  const anterior = Object.getOwnPropertyDescriptor(globalThis, nombre);
  Object.defineProperty(globalThis, nombre, { configurable: true, writable: true, value: valor });
  return () => {
    if (anterior) Object.defineProperty(globalThis, nombre, anterior);
    else delete globalThis[nombre];
  };
}

async function conDiagnosticoAislado({
  contextoSeguro = true,
  navigatorOnLine = true,
  estadosPermiso = ['granted'],
  permissionsDisponible = true,
  apiDisponible = true,
  acelerarSinRespuesta = false,
  ejecutarGeolocalizacion = () => {},
}, verificar) {
  const temporal = await mkdtemp(join(tmpdir(), 'autotech-diagnostico-geolocalizacion-'));
  const [fuenteAdaptador, fuenteNucleo] = await Promise.all([
    readFile(join(RAIZ, 'logistics-ecosystem.js'), 'utf8'),
    readFile(join(RAIZ, 'logistics-core.js'), 'utf8'),
  ]);
  const adaptadorMjs = fuenteAdaptador.replace(
    /\.\/(app|auth|logistics-core|alta-comercial-core|config-publica|ui-motion)\.js/g,
    './$1.mjs',
  );
  await Promise.all([
    writeFile(join(temporal, 'logistics-ecosystem.mjs'), adaptadorMjs),
    writeFile(join(temporal, 'dialogos.js'), await readFile(join(RAIZ, 'dialogos.js'), 'utf8')),
    writeFile(join(temporal, 'ui-sistema-diseno.js'), await readFile(join(RAIZ, 'ui-sistema-diseno.js'), 'utf8')),
    writeFile(join(temporal, 'logistics-core.mjs'), fuenteNucleo),
    writeFile(join(temporal, 'alta-comercial-core.mjs'), await readFile(join(RAIZ, 'alta-comercial-core.js'), 'utf8')),
    writeFile(join(temporal, 'app.mjs'), [
      "export const supabaseClient = { from() { throw new Error('El diagnóstico no debe consultar Supabase'); } };",
      'export function showToast() {}',
    ].join('\n')),
    writeFile(join(temporal, 'auth.mjs'), 'export let currentUser = null;\n'),
    writeFile(join(temporal, 'config-publica.mjs'), [
      'export const CONFIG_MAPAS = Object.freeze({',
      "  proveedor: 'maptiler', claveApi: 'clave-mapa-que-no-debe-aparecer',",
      '});',
    ].join('\n')),
    writeFile(join(temporal, 'ui-motion.mjs'), [
      'export function abrirDialogo() {}',
      'export function cerrarDialogo() {}',
      'export function registrarCierreConEscape() {}',
    ].join('\n')),
  ]);

  const almacenamiento = new Map();
  const observado = { consultasPermiso: 0, llamadasGps: 0, opciones: [] };
  const navigatorSimulado = { onLine: navigatorOnLine };
  if (permissionsDisponible) {
    navigatorSimulado.permissions = {
      async query(consulta) {
        assert.deepEqual(consulta, { name: 'geolocation' });
        const indice = Math.min(observado.consultasPermiso, estadosPermiso.length - 1);
        observado.consultasPermiso += 1;
        return { state: estadosPermiso[indice] };
      },
    };
  }
  if (apiDisponible) {
    navigatorSimulado.geolocation = {
      getCurrentPosition(exito, error, opciones) {
        observado.llamadasGps += 1;
        observado.opciones.push({ ...opciones });
        ejecutarGeolocalizacion({ exito, error, opciones, observado });
      },
    };
  }

  const setTimeoutReal = globalThis.setTimeout;
  const clearTimeoutReal = globalThis.clearTimeout;
  const restaurar = [
    reemplazarGlobal('window', {
      isSecureContext: contextoSeguro,
      location: { origin: ORIGEN_PAGINA },
      addEventListener() {},
      dispatchEvent() {},
    }),
    reemplazarGlobal('document', undefined),
    reemplazarGlobal('navigator', navigatorSimulado),
    reemplazarGlobal('localStorage', {
      getItem(clave) { return almacenamiento.get(clave) ?? null; },
      setItem(clave, valor) { almacenamiento.set(clave, String(valor)); },
      removeItem(clave) { almacenamiento.delete(clave); },
    }),
    reemplazarGlobal('CustomEvent', class CustomEventSimulado {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    }),
  ];
  if (acelerarSinRespuesta) {
    restaurar.push(
      reemplazarGlobal('setTimeout', (callback, demora, ...args) => {
        if (demora === 30_000) {
          queueMicrotask(() => callback(...args));
          return 1;
        }
        return setTimeoutReal(callback, demora, ...args);
      }),
      reemplazarGlobal('clearTimeout', (id) => {
        if (id !== 1) clearTimeoutReal(id);
      }),
    );
  }

  try {
    const modulo = await import(`${pathToFileURL(join(temporal, 'logistics-ecosystem.mjs')).href}?caso=${Date.now()}-${Math.random()}`);
    const solicitar = () => modulo.obtenerCoordenadasCliente({
      modo: 'gps',
      solicitarPermiso: true,
      silencioso: true,
      evidencia: ETIQUETA,
    });
    await verificar({ modulo, observado, solicitar });
  } finally {
    for (const restaurarGlobal of restaurar.reverse()) restaurarGlobal();
    await rm(temporal, { recursive: true, force: true });
  }
}

function afirmarCamposFactuales(diagnostico, { apiDisponible = true, contextoSeguro = true } = {}) {
  assert.equal(diagnostico.evidencia, ETIQUETA);
  assert.notEqual(diagnostico.evidencia, 'detección real');
  assert.match(diagnostico.intentoId, /^geo-\d+-\d+$/);
  assert.equal(Number.isFinite(diagnostico.iniciadoEn), true);
  assert.equal(Number.isFinite(diagnostico.terminadoEn), true);
  assert.ok(diagnostico.terminadoEn >= diagnostico.iniciadoEn);
  assert.equal(diagnostico.origenPagina, ORIGEN_PAGINA);
  assert.equal(diagnostico.contextoSeguro, contextoSeguro);
  assert.equal(diagnostico.apiGeolocalizacionDisponible, apiDisponible);
  assert.deepEqual(diagnostico.opcionesEfectivas, {
    enableHighAccuracy: true,
    timeout: 10_000,
    maximumAge: 300_000,
  });
  assert.equal(diagnostico.conectividadObservada.alcance, 'indicador del navegador; no prueba el proveedor');
  assert.deepEqual(diagnostico.proveedor, { estado: 'no expuesto por la Web Geolocation API' });
  for (const campo of ['lat', 'lng', 'latitude', 'longitude', 'coordenadas']) {
    assert.equal(Object.hasOwn(diagnostico, campo), false, `el diagnóstico expuso ${campo}`);
  }
  const serializado = JSON.stringify(diagnostico);
  assert.equal(serializado.includes('clave-mapa-que-no-debe-aparecer'), false);
  assert.equal(serializado.includes('MapTiler'), false);
}

// **Validates: Requirements 2.6, 2.7, 3.8**
test(`${ETIQUETA} diagnóstico 3.7: códigos 1, 2 y 3 conservan error factual y causa pendiente`, async () => {
  const errores = [
    { code: 1, message: 'permiso simulado denegado' },
    { code: 2, message: 'posición simulada no disponible' },
    { code: 3, message: 'tiempo simulado agotado' },
  ];
  let indice = 0;
  await conDiagnosticoAislado({
    ejecutarGeolocalizacion({ error }) { error(errores[indice++]); },
  }, async ({ modulo, solicitar }) => {
    for (const esperado of errores) await solicitar();
    const diagnosticos = modulo.obtenerDiagnosticosGeolocalizacion();
    assert.equal(diagnosticos.length, 3);
    assert.equal(new Set(diagnosticos.map((item) => item.intentoId)).size, 3);
    diagnosticos.forEach((diagnostico, posicion) => {
      afirmarCamposFactuales(diagnostico);
      assert.equal(diagnostico.permisoAntes, 'granted');
      assert.equal(diagnostico.permisoDespues, 'granted');
      assert.equal(diagnostico.resultado, 'error');
      assert.deepEqual(diagnostico.error, errores[posicion]);
      assert.equal(diagnostico.coordenadasValidas, false);
      assert.equal(diagnostico.precisionM, null);
      assert.equal(diagnostico.causa, 'pendiente');
    });
  });
});

// **Validates: Requirements 2.6, 2.7, 3.8**
test(`${ETIQUETA} diagnóstico 3.7: API ausente registra el límite sin invocar proveedor ni Supabase`, async () => {
  await conDiagnosticoAislado({ apiDisponible: false }, async ({ modulo, observado, solicitar }) => {
    await solicitar();
    assert.equal(observado.llamadasGps, 0);
    const [diagnostico] = modulo.obtenerDiagnosticosGeolocalizacion();
    afirmarCamposFactuales(diagnostico, { apiDisponible: false });
    assert.equal(diagnostico.resultado, 'error');
    assert.equal(diagnostico.error.code, null);
    assert.match(diagnostico.error.message, /Geolocation API no está disponible/);
    assert.equal(diagnostico.causa, 'pendiente');
  });
});

// **Validates: Requirements 2.6, 2.7, 3.8**
test(`${ETIQUETA} diagnóstico 3.7: contexto inseguro se observa sin llamar getCurrentPosition`, async () => {
  await conDiagnosticoAislado({ contextoSeguro: false }, async ({ modulo, observado, solicitar }) => {
    await solicitar();
    assert.equal(observado.llamadasGps, 0);
    const [diagnostico] = modulo.obtenerDiagnosticosGeolocalizacion();
    afirmarCamposFactuales(diagnostico, { contextoSeguro: false });
    assert.equal(diagnostico.resultado, 'error');
    assert.match(diagnostico.error.message, /contexto seguro/);
    assert.equal(diagnostico.causa, 'pendiente');
  });
});

// **Validates: Requirements 2.6, 2.7, 3.8**
test(`${ETIQUETA} diagnóstico 3.7: excepción de getCurrentPosition queda separada y no causal`, async () => {
  await conDiagnosticoAislado({
    ejecutarGeolocalizacion() { throw new Error('excepción simulada del navegador'); },
  }, async ({ modulo, solicitar }) => {
    await solicitar();
    const [diagnostico] = modulo.obtenerDiagnosticosGeolocalizacion();
    afirmarCamposFactuales(diagnostico);
    assert.equal(diagnostico.resultado, 'excepcion');
    assert.deepEqual(diagnostico.error, { code: null, message: 'excepción simulada del navegador' });
    assert.equal(diagnostico.causa, 'pendiente');
  });
});

// **Validates: Requirements 2.6, 2.7, 3.8**
test(`${ETIQUETA} diagnóstico 3.7: falta de callback termina como sin_respuesta y causa pendiente`, async () => {
  await conDiagnosticoAislado({
    acelerarSinRespuesta: true,
    ejecutarGeolocalizacion() {},
  }, async ({ modulo, solicitar }) => {
    await solicitar();
    const [diagnostico] = modulo.obtenerDiagnosticosGeolocalizacion();
    afirmarCamposFactuales(diagnostico);
    assert.equal(diagnostico.resultado, 'sin_respuesta');
    assert.deepEqual(diagnostico.error, {
      code: null,
      message: 'El navegador no invocó callbacks dentro del tiempo máximo.',
    });
    assert.equal(diagnostico.coordenadasValidas, false);
    assert.equal(diagnostico.causa, 'pendiente');
  });
});

// **Validates: Requirements 2.6, 2.7, 3.8**
test(`${ETIQUETA} diagnóstico 3.7: Permissions API ausente se informa como no_disponible antes y después`, async () => {
  await conDiagnosticoAislado({
    permissionsDisponible: false,
    ejecutarGeolocalizacion({ exito }) {
      exito({ coords: { latitude: 25.68, longitude: -100.31, accuracy: 21 } });
    },
  }, async ({ modulo, solicitar }) => {
    await solicitar();
    const [diagnostico] = modulo.obtenerDiagnosticosGeolocalizacion();
    afirmarCamposFactuales(diagnostico);
    assert.equal(diagnostico.permisoAntes, 'no_disponible');
    assert.equal(diagnostico.permisoDespues, 'no_disponible');
    assert.equal(diagnostico.resultado, 'exito');
  });
});

// **Validates: Requirements 2.6, 2.7, 3.8**
test(`${ETIQUETA} diagnóstico 3.7: navigator.onLine=false es solo una observación y no decide la causa`, async () => {
  await conDiagnosticoAislado({
    navigatorOnLine: false,
    ejecutarGeolocalizacion({ error }) { error({ code: 2, message: 'sin posición simulada' }); },
  }, async ({ modulo, solicitar }) => {
    await solicitar();
    const [diagnostico] = modulo.obtenerDiagnosticosGeolocalizacion();
    afirmarCamposFactuales(diagnostico);
    assert.equal(diagnostico.conectividadObservada.navigatorOnLine, false);
    assert.equal(diagnostico.causa, 'pendiente');
  });
});

// **Validates: Requirements 2.6, 2.7, 3.8**
test(`${ETIQUETA} diagnóstico 3.7: éxito válido registra precisión, cambio de permiso y nunca coordenadas exactas`, async () => {
  await conDiagnosticoAislado({
    estadosPermiso: ['prompt', 'granted'],
    ejecutarGeolocalizacion({ exito }) {
      exito({ coords: { latitude: 25.681234, longitude: -100.312345, accuracy: 34 } });
    },
  }, async ({ modulo, observado, solicitar }) => {
    const origen = await solicitar();
    assert.equal(origen.estado, 'confirmada');
    assert.equal(origen.precisionM, 34);
    assert.deepEqual(observado.opciones, [{ enableHighAccuracy: true, timeout: 10_000, maximumAge: 300_000 }]);

    const [diagnostico] = modulo.obtenerDiagnosticosGeolocalizacion();
    afirmarCamposFactuales(diagnostico);
    assert.equal(diagnostico.permisoAntes, 'prompt');
    assert.equal(diagnostico.permisoDespues, 'granted');
    assert.equal(diagnostico.conectividadObservada.navigatorOnLine, true);
    assert.equal(diagnostico.resultado, 'exito');
    assert.equal(diagnostico.error, null);
    assert.equal(diagnostico.coordenadasValidas, true);
    assert.equal(diagnostico.precisionM, 34);
    assert.equal(diagnostico.causa, null);

    diagnostico.proveedor.estado = 'alterado por consumidor';
    assert.equal(
      modulo.obtenerDiagnosticosGeolocalizacion()[0].proveedor.estado,
      'no expuesto por la Web Geolocation API',
      'el historial interno no debe poder mutarse desde una copia pública',
    );
  });
});

// GPS por red de una laptop (±10.9 km): sirve para distancias, no para despachar servicios.
test(`${ETIQUETA} ubicación aproximada: más de 1 km de margen no es apta para despachar; Android preciso sí`, async () => {
  await conDiagnosticoAislado({
    ejecutarGeolocalizacion({ exito }) {
      exito({ coords: { latitude: 25.68, longitude: -100.31, accuracy: 10_928.7 } });
    },
  }, async ({ modulo, solicitar }) => {
    const origen = await solicitar();
    assert.equal(origen.estado, 'confirmada');
    assert.equal(origen.aproximada, true);
    assert.equal(modulo.origenAptoParaDespacho(origen), false);
    assert.match(modulo.textoUbicacionAproximada(origen), /±10\.9 km/);
    const descripcion = modulo.describirOrigen(origen);
    assert.equal(descripcion.titulo, 'Ubicación aproximada (GPS)');
    assert.equal(descripcion.expressConfirmable, false);
    assert.equal(descripcion.distanciasEstimadas, true);
    const { validarSolicitud } = await import('../servicios-core.js');
    const solicitud = validarSolicitud({ categoria: { clave: 'grua', activa: true, requiere_remolque: true }, descripcion: 'No arranca',
      enViaRapida: false, hayPeligro: false, consentimientoUbicacion: true, origen });
    assert.equal(solicitud.ok, false);
    assert.match(solicitud.errores.join(' '), /aproximada/);
  });
  await conDiagnosticoAislado({
    ejecutarGeolocalizacion({ exito }) {
      exito({ coords: { latitude: 25.79, longitude: -100.04, accuracy: 12 } });
    },
  }, async ({ modulo, solicitar }) => {
    const origen = await solicitar();
    assert.equal(origen.aproximada, false);
    assert.equal(modulo.origenAptoParaDespacho(origen), true);
    assert.equal(modulo.textoUbicacionAproximada(origen), null);
    assert.equal(modulo.describirOrigen(origen).titulo, 'Tu ubicación GPS');
  });
});

test(`${ETIQUETA} una respuesta GPS tardía no sustituye el origen que la persona eligió mientras tanto`, async () => {
  let responder = null;
  await conDiagnosticoAislado({
    ejecutarGeolocalizacion({ exito }) { responder = () => exito({ coords: { latitude: 25.68, longitude: -100.31, accuracy: 20 } }); },
  }, async ({ modulo, solicitar }) => {
    modulo.establecerModoOrigen('gps');
    const pendiente = solicitar();
    await new Promise((r) => setTimeout(r, 0));
    modulo.establecerModoOrigen('pendiente'); // la persona cambió de opinión antes de que llegara el GPS
    responder();
    const origen = await pendiente;
    assert.equal(origen.estado, 'pendiente');
    assert.equal(modulo.obtenerModoOrigen(), 'pendiente');
  });
});
