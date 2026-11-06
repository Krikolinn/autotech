/* ============================================
   AUTOTECH PRO — integración de origen y mapa (tarea 3.5)
   Toda coordenada de esta suite es [coordenadas simuladas].
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
      setAttribute(nombre, valor) { atributos.set(nombre, String(valor)); },
      getAttribute(nombre) { return atributos.get(nombre) ?? null; },
      querySelector() { return null; },
      scrollIntoView() {},
      focus() {},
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
  return {
    elementos,
    getElementById(id) { return elementos.get(id) ?? null; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
  };
}

function crearLeaflet(observado) {
  const mapa = {
    zoom: 2,
    centro: [0, 0],
    setView(coordenadas, zoom, opciones) {
      this.centro = [...coordenadas];
      this.zoom = zoom;
      observado.vistas.push({ coordenadas: [...coordenadas], zoom, opciones });
      return this;
    },
    getZoom() { return this.zoom; },
    getCenter() { return { lat: this.centro[0], lng: this.centro[1] }; },
    fitBounds(puntos, opciones) { observado.limites.push({ puntos, opciones }); return this; },
    invalidateSize() { observado.invalidaciones += 1; return this; },
    on() { return this; },
  };

  let numeroCapa = 0;
  const L = {
    map() { observado.mapaCreado += 1; return mapa; },
    layerGroup() {
      const capa = {
        tipo: numeroCapa++ === 0 ? 'comercial' : 'ruta',
        addTo() { return capa; },
        clearLayers() { observado.capasLimpiadas.push(capa.tipo); return capa; },
      };
      return capa;
    },
    divIcon(opciones) { return { ...opciones }; },
    marker(coordenadas, opciones) {
      const registro = { coordenadas: [...coordenadas], opciones, popup: '', destino: null, abierto: false, eliminado: false };
      const marcador = {
        bindPopup(html) { registro.popup = html; return marcador; },
        addTo(destino) {
          registro.destino = destino?.tipo ?? (destino === mapa ? 'mapa' : 'otro');
          observado.marcadores.push(registro);
          return marcador;
        },
        openPopup() { registro.abierto = true; return marcador; },
        remove() { registro.eliminado = true; return marcador; },
      };
      return marcador;
    },
    circle(coordenadas, opciones) {
      const registro = { coordenadas: [...coordenadas], opciones, eliminado: false };
      const circulo = {
        addTo() { observado.circulos.push(registro); return circulo; },
        remove() { registro.eliminado = true; return circulo; },
      };
      return circulo;
    },
    tileLayer() {
      observado.capasMapaBase += 1;
      const capa = { on() { return capa; }, addTo() { return capa; } };
      return capa;
    },
    Control: {
      extend(definicion) {
        return class ControlSimulado {
          addTo() {
            observado.logos += 1;
            definicion.onAdd?.call(this);
            return this;
          }
        };
      },
    },
    DomUtil: {
      create() {
        return { setAttribute() {} };
      },
    },
    DomEvent: { disableClickPropagation() {} },
  };
  return L;
}

async function conMapaAislado({ preferencia, direcciones = [], gps, gpsError = null, estadoTeselas = 200 }, verificar) {
  const temporal = await mkdtemp(join(tmpdir(), 'autotech-mapa-origen-'));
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
      'const filas = globalThis.__AUTOTECH_FILAS_SIMULADAS__;',
      'function consulta(tabla) {',
      '  return {',
      '    select() { return this; },',
      '    eq() { return this; },',
      '    order() { return Promise.resolve({ data: filas[tabla] ?? [], error: null }); },',
      '  };',
      '}',
      'export const supabaseClient = { from(tabla) { return consulta(tabla); } };',
      'export function showToast() {}',
    ].join('\n')),
    writeFile(join(temporal, 'auth.mjs'), "export let currentUser = { id: 'sesion-a' };\n"),
    writeFile(join(temporal, 'config-publica.mjs'), [
      'export const CONFIG_MAPAS = {',
      "  proveedor: 'maptiler', claveApi: 'clave-simulada', estilo: 'dataviz-dark',",
      '  tamanoTesela: 512, zoomMinimo: 1, zoomMaximo: 20,',
      '};',
    ].join('\n')),
    writeFile(join(temporal, 'ui-motion.mjs'), [
      "export function abrirDialogo(id) { document.getElementById(id)?.classList.remove('hidden'); }",
      "export function cerrarDialogo(id) { document.getElementById(id)?.classList.add('hidden'); }",
      'export function registrarCierreConEscape() {}',
    ].join('\n')),
  ]);

  const documento = crearDocumento();
  const almacenamiento = new Map([['autotech_origen_v1', JSON.stringify(preferencia)]]);
  const observado = {
    vistas: [], limites: [], marcadores: [], circulos: [], capasLimpiadas: [],
    invalidaciones: 0, mapaCreado: 0, capasMapaBase: 0, logos: 0, intentosGps: 0,
  };
  const L = crearLeaflet(observado);
  const geolocalizacion = gpsError
    ? {
      getCurrentPosition(_exito, error) {
        observado.intentosGps += 1;
        error({ code: gpsError, message: `${ETIQUETA} error GPS simulado ${gpsError}` });
      },
    }
    : gps
    ? {
      getCurrentPosition(exito) {
        observado.intentosGps += 1;
        exito({ coords: { latitude: gps.lat, longitude: gps.lng, accuracy: gps.accuracy } });
      },
    }
    : {
      getCurrentPosition() { throw new Error('Este escenario no debe consultar el GPS'); },
    };
  const windowSimulado = {
    isSecureContext: true,
    addEventListener() {},
    dispatchEvent() {},
    ProfileModule: { async obtenerDireccionesUsuario() { return direcciones.map((fila) => ({ ...fila })); } },
  };
  const filasComerciales = {
    refaccionarias: [{
      id: 1,
      nombre_comercial: `${ETIQUETA} Sucursal comercial`,
      direccion_base: `${ETIQUETA} Dirección comercial`,
      latitud: 25.7,
      longitud: -100.3,
      activa: true,
    }],
    establecimientos_servicio: [],
  };
  const setTimeoutReal = globalThis.setTimeout;
  const restaurar = [
    reemplazarGlobal('__AUTOTECH_FILAS_SIMULADAS__', filasComerciales),
    reemplazarGlobal('window', windowSimulado),
    reemplazarGlobal('document', documento),
    reemplazarGlobal('L', L),
    reemplazarGlobal('localStorage', {
      getItem(clave) { return almacenamiento.get(clave) ?? null; },
      setItem(clave, valor) { almacenamiento.set(clave, String(valor)); },
      removeItem(clave) { almacenamiento.delete(clave); },
    }),
    reemplazarGlobal('navigator', {
      onLine: true,
      permissions: { async query() { return { state: 'granted' }; } },
      geolocation: geolocalizacion,
    }),
    reemplazarGlobal('CustomEvent', class CustomEventSimulado {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    }),
    reemplazarGlobal('fetch', async () => ({ status: estadoTeselas })),
    reemplazarGlobal('requestAnimationFrame', (callback) => { callback(); return 1; }),
    reemplazarGlobal('setTimeout', (callback, demora, ...args) => {
      if (demora === 450) { callback(...args); return 1; }
      return setTimeoutReal(callback, demora, ...args);
    }),
  ];

  try {
    const modulo = await import(`${pathToFileURL(join(temporal, 'logistics-ecosystem.mjs')).href}?caso=${Date.now()}-${Math.random()}`);
    await verificar({ modulo, observado, documento });
  } finally {
    for (const restaurarGlobal of restaurar.reverse()) restaurarGlobal();
    await rm(temporal, { recursive: true, force: true });
  }
}

function marcadoresDeOrigen(observado) {
  return observado.marcadores.filter((marcador) => marcador.destino === 'mapa');
}

function marcadoresComerciales(observado) {
  return observado.marcadores.filter((marcador) => marcador.destino === 'comercial');
}

// **Validates: Requirements 2.4, 3.1, 3.5, 3.8**
test(`${ETIQUETA} integración 3.5: GPS accuracy=34 centra el punto exacto y dibuja su radio sin alterar MapTiler ni comercios`, async () => {
  const gps = { lat: 25.681234, lng: -100.312345, accuracy: 34 };
  await conMapaAislado({ preferencia: { modo: 'gps' }, gps }, async ({ modulo, observado, documento }) => {
    const origen = await modulo.obtenerCoordenadasCliente({
      modo: 'gps',
      solicitarPermiso: true,
      silencioso: true,
      evidencia: ETIQUETA,
    });
    assert.deepEqual({ lat: origen.lat, lng: origen.lng, precisionM: origen.precisionM, fuente: origen.fuente }, {
      lat: gps.lat, lng: gps.lng, precisionM: 34, fuente: 'gps',
    });
    assert.equal(await modulo.comprobarOrigenEnMapa(), true);
    assert.deepEqual(observado.vistas.at(-1).coordenadas, [gps.lat, gps.lng]);

    const marcador = marcadoresDeOrigen(observado).at(-1);
    assert.deepEqual(marcador.coordenadas, [gps.lat, gps.lng]);
    assert.match(marcador.opciones.icon.className, /marcador-origen--gps/);
    assert.match(marcador.popup, /Precisión informada por el navegador: ±34 m/);
    assert.equal(marcador.abierto, true);
    assert.deepEqual(observado.circulos.at(-1), {
      coordenadas: [gps.lat, gps.lng],
      opciones: {
        radius: 34,
        color: '#06b6d4',
        fillColor: '#06b6d4',
        fillOpacity: 0.12,
        weight: 1.5,
        interactive: false,
      },
      eliminado: false,
    });
    assert.match(documento.getElementById('ecosystem-origen-texto').textContent, /Precisión informada por el navegador: ±34 m/);
    assert.equal(marcadoresComerciales(observado).length, 1);
    assert.equal(observado.capasMapaBase, 1);
  });
});

// **Validates: Requirements 2.4, 3.1, 3.5**
test(`${ETIQUETA} integración 3.5: dirección y manual conservan procedencia y manual nunca se reclasifica como GPS`, async () => {
  const casos = [
    {
      nombre: 'dirección',
      preferencia: { modo: 'dir', direccionId: 7 },
      direcciones: [{ id: 7, user_id: 'sesion-a', alias: 'Casa', latitud: 25.69, longitud: -100.29 }],
      coordenadas: [25.69, -100.29],
      clase: 'direccion',
      texto: /Dirección: Casa/,
    },
    {
      nombre: 'manual',
      preferencia: { modo: 'manual', manual: { lat: 25.66, lng: -100.28, confirmadoEn: 1_700_000_000_000 } },
      direcciones: [],
      coordenadas: [25.66, -100.28],
      clase: 'manual',
      texto: /ubicación manual/,
    },
  ];

  for (const caso of casos) {
    await conMapaAislado({ preferencia: caso.preferencia, direcciones: caso.direcciones }, async ({ modulo, observado }) => {
      assert.equal(await modulo.comprobarOrigenEnMapa(), true, caso.nombre);
      assert.deepEqual(observado.vistas.at(-1).coordenadas, caso.coordenadas, caso.nombre);
      const marcador = marcadoresDeOrigen(observado).at(-1);
      assert.deepEqual(marcador.coordenadas, caso.coordenadas, caso.nombre);
      assert.match(marcador.opciones.icon.className, new RegExp(`marcador-origen--${caso.clase}`));
      assert.match(marcador.popup, caso.texto);
      if (caso.nombre === 'manual') {
        assert.doesNotMatch(marcador.popup, /GPS/i);
        assert.equal(observado.intentosGps, 0);
      }
      assert.equal(observado.circulos.length, 0, caso.nombre);
      assert.equal(marcadoresComerciales(observado).length, 1, caso.nombre);
    });
  }
});

// **Validates: Requirements 3.5, 3.8**
test(`${ETIQUETA} integración 3.5: pendiente no crea marcador del cliente y conserva comercios y mapa base`, async () => {
  await conMapaAislado({ preferencia: { modo: 'pendiente' } }, async ({ modulo, observado, documento }) => {
    assert.equal(await modulo.comprobarOrigenEnMapa(), false);
    assert.equal(marcadoresDeOrigen(observado).length, 0);
    assert.equal(observado.circulos.length, 0);
    assert.equal(marcadoresComerciales(observado).length, 1);
    assert.equal(observado.capasMapaBase, 1);
    assert.equal(documento.getElementById('ecosystem-origen-texto').textContent, 'Ubicación pendiente');
  });
});

// **Validates: Requirements 2.4, 3.1**
test(`${ETIQUETA} integración 3.5: accuracy negativa o no finita queda null sin invalidar coordenadas`, async () => {
  const coordenadas = { lat: 25.681234, lng: -100.312345 };
  for (const accuracy of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    await conMapaAislado({ preferencia: { modo: 'gps' }, gps: { ...coordenadas, accuracy } }, async ({ modulo, observado }) => {
      const origen = await modulo.obtenerCoordenadasCliente({
        modo: 'gps',
        solicitarPermiso: true,
        silencioso: true,
        evidencia: ETIQUETA,
      });
      assert.deepEqual({ estado: origen.estado, fuente: origen.fuente, lat: origen.lat, lng: origen.lng, precisionM: origen.precisionM }, {
        estado: 'confirmada', fuente: 'gps', ...coordenadas, precisionM: null,
      }, `accuracy=${String(accuracy)}`);
      assert.equal(await modulo.comprobarOrigenEnMapa(), true);
      assert.deepEqual(observado.vistas.at(-1).coordenadas, [coordenadas.lat, coordenadas.lng]);
      assert.equal(observado.circulos.length, 0);
    });
  }
});
// **Validates: Requirements 2.4, 2.6, 3.5, 3.8**
test(`${ETIQUETA} integración 3.10: GPS éxito/fallo × MapTiler éxito/fallo mantienen independientes origen, mapa base y comercios`, async () => {
  const gps = { lat: 25.681234, lng: -100.312345, accuracy: 34 };
  for (const gpsOk of [true, false]) {
    for (const estadoTeselas of [200, 403]) {
      const caso = `GPS ${gpsOk ? 'éxito' : 'fallo'} / MapTiler HTTP ${estadoTeselas}`;
      await conMapaAislado({
        preferencia: { modo: 'gps' },
        gps: gpsOk ? gps : undefined,
        gpsError: gpsOk ? null : 2,
        estadoTeselas,
      }, async ({ modulo, observado, documento }) => {
        await modulo.abrirMapaEcosistema();
        await new Promise((r) => setImmediate(r));
        const origen = await modulo.obtenerCoordenadasCliente({
          modo: 'gps', solicitarPermiso: true, silencioso: true, evidencia: ETIQUETA,
        });
        if (gpsOk) {
          assert.deepEqual({ estado: origen.estado, fuente: origen.fuente, lat: origen.lat, lng: origen.lng, precisionM: origen.precisionM },
            { estado: 'confirmada', fuente: 'gps', lat: gps.lat, lng: gps.lng, precisionM: 34 }, caso);
        } else {
          assert.equal(origen.estado, 'pendiente', caso);
          assert.equal(origen.etiqueta, 'Ubicación pendiente', caso);
          assert.equal(Object.hasOwn(origen, 'lat') || Object.hasOwn(origen, 'lng'), false, caso);
        }
        const estadoMapa = documento.getElementById('ecosystem-map-estado');
        if (estadoTeselas === 200) assert.equal(estadoMapa.classList.contains('hidden'), true, caso);
        else assert.match(estadoMapa.textContent, /El directorio sigue disponible/, caso);

        assert.equal(observado.capasMapaBase, 1, caso);
        const comerciales = marcadoresComerciales(observado);
        assert.equal(comerciales.length, 1, caso);
        assert.deepEqual(comerciales[0].coordenadas, [25.7, -100.3], caso);
        if (!gpsOk) {
          assert.notDeepEqual([origen.lat, origen.lng], comerciales[0].coordenadas, `${caso}: un comercio nunca es el origen`);
          assert.equal(await modulo.comprobarOrigenEnMapa(), false, caso);
        }
      });
    }
  }
});
