/* ============================================
   AUTOTECH PRO — tests/core-motor.test.mjs
   Núcleo logístico, motor (tarea 3.1): Properties 7–16 y ejemplos
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as logisticsCore from '../logistics-core.js';

import {
  RADIO_TIERRA_KM,
  MODALIDADES,
  ESTRATEGIAS,
  MODALIDAD_POR_ESTRATEGIA,
  MAX_EDAD_GPS_MS,
  coordenadaValida,
  calcularDistanciaKm,
  kmFacturable,
  calcularTarifaEnvio,
  resolverOrigen,
  describirOrigen,
  cruzarProductosConSucursales,
  resolverOfertaEnCascada,
  construirCatalogoOfertas,
  ordenarOfertas,
  redondearMoneda,
  formatearMXN,
} from '../logistics-core.js';
import { paraTodo, gen, crearPRNG } from './helpers/generadores.mjs';

const FEATURE = 'Feature: fase4-logistica-ecosistema-ui-v2';
const CASOS = 200;
const MEDIA_VUELTA_KM = Math.PI * 6371;
const LISTA_ESTRATEGIAS = Object.values(ESTRATEGIAS);
const LISTA_MODALIDADES = Object.values(MODALIDADES);

// ── ORÁCULOS (definiciones de requirements.md, independientes del núcleo) ─

const esCoordenada = (lat, lng) =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** Coordenadas de un objeto con lat/lng o latitud/longitud; null si no son válidas. */
function coordenadasDe(objeto) {
  if (!objeto || typeof objeto !== 'object') return null;
  const lat = objeto.lat ?? objeto.latitud;
  const lng = objeto.lng ?? objeto.longitud;
  return esCoordenada(lat, lng) ? { lat, lng } : null;
}

const normalizarCodigo = (valor) => (valor === null || valor === undefined ? '' : String(valor).trim().toUpperCase());
/** Clave_Parte del glosario. */
const claveEsperada = (fila) => normalizarCodigo(fila.numero_parte) || normalizarCodigo(fila.sku);
/** Stock_Efectivo del glosario. */
const stockEsperado = (fila) =>
  (Number.isFinite(fila.stock_actual) ? fila.stock_actual : Number.isFinite(fila.stock) ? fila.stock : 0);
/** Precio_Efectivo del glosario. */
function precioEsperado(fila) {
  for (const valor of [fila.precio_venta_publico, fila.precio]) {
    if (Number.isFinite(valor) && valor > 0) return valor;
  }
  return 0;
}

const comparar = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
function compararTuplas(x, y) {
  for (let k = 0; k < x.length; k++) {
    const resultado = comparar(x[k], y[k]);
    if (resultado !== 0) return resultado;
  }
  return 0;
}

/** Filas que el motor debe considerar: activas y de una Sucursal de la lista. */
function filasElegibles(filas, sucursales) {
  const porId = new Map(sucursales.map((sucursal) => [sucursal.id, sucursal]));
  return filas
    .filter((fila) => fila.activo !== false && porId.has(fila.refaccionaria_id))
    .map((fila) => ({
      fila,
      sucursal: porId.get(fila.refaccionaria_id),
      clave: claveEsperada(fila),
      stock: stockEsperado(fila),
      precio: precioEsperado(fila),
    }));
}

/** Km_Facturable de la Sucursal al origen; Infinity si falta alguna coordenada. */
function kmEsperado(sucursal, origen) {
  const desde = coordenadasDe(origen);
  const hasta = coordenadasDe(sucursal);
  if (!desde || !hasta) return Infinity;
  return Math.round(calcularDistanciaKm(desde.lat, desde.lng, hasta.lat, hasta.lng) * 10) / 10;
}

/** Clave principal de cada Estrategia: km (rapida), precio + envío directo (barato) o precio (recoger). */
function clavePrincipal(elegible, origen, estrategia) {
  const km = kmEsperado(elegible.sucursal, origen);
  if (estrategia === 'rapida') return km;
  if (estrategia === 'recoger') return elegible.precio;
  if (!Number.isFinite(km)) return Infinity;
  return redondearMoneda(elegible.precio + redondearMoneda(80 + 8 * Math.max(0, km - 5)));
}

/** Tupla de orden de cada Estrategia sobre los campos de la Oferta (lo desconocido cuenta como Infinity). */
const kmDeOferta = (oferta) => (Number.isFinite(oferta.kmFacturable) ? oferta.kmFacturable : Infinity);
const totalDeOferta = (oferta) => (Number.isFinite(oferta.totalEstimado) ? oferta.totalEstimado : Infinity);
const TUPLA_DE_ORDEN = {
  rapida: (oferta) => [kmDeOferta(oferta), totalDeOferta(oferta), oferta.precio, oferta.productoId],
  barato: (oferta) => [totalDeOferta(oferta), oferta.precio, kmDeOferta(oferta), oferta.productoId],
  recoger: (oferta) => [oferta.precio, kmDeOferta(oferta), oferta.productoId],
};

// ── GENERADORES PROPIOS ────────────────────

/** Catálogo aleatorio con Origen_Cliente confirmado o pendiente y Estrategia. */
function generarCatalogo(prng) {
  const sucursales = gen.sucursales(prng);
  const ahora = Date.UTC(2026, 9, 26);
  const punto = gen.coordenadaMonterrey(prng);
  const origen = gen.booleano(prng, 0.1)
    ? resolverOrigen({ modo: 'pendiente' })
    : resolverOrigen({ modo: 'gps', gps: { ...punto, timestamp: ahora }, ahora });
  return {
    sucursales,
    filas: gen.filasProducto(prng, sucursales),
    origen,
    estrategia: gen.elegir(prng, LISTA_ESTRATEGIAS),
  };
}

const MODALIDADES_INVALIDAS = [
  '', 'AUXILIO_VIAL_EXPRESS', 'envio directo', 'recoger', 'toString', '__proto__', 'constructor', 'hasOwnProperty',
  null, undefined, 42, true,
];
const KM_INVALIDOS = [NaN, Infinity, -Infinity, -1, -0.04, -Number.MIN_VALUE, '5', '', null, undefined, true, {}, []];

// ── PROPIEDADES ────────────────────────────

// **Validates: Requirements 7.1**
test(`${FEATURE}, Property 7: Haversine es una métrica acotada`, () => {
  paraTodo(
    'Property 7: Haversine es una métrica acotada',
    (prng) => {
      const punto = () => (gen.booleano(prng, 0.3) ? gen.coordenadaMonterrey(prng) : gen.coordenada(prng));
      return { a: punto(), b: punto(), c: punto() };
    },
    ({ a, b, c }) => {
      const d = (p, q) => calcularDistanciaKm(p.lat, p.lng, q.lat, q.lng);
      assert.equal(d(a, a), 0);
      const ab = d(a, b);
      assert.ok(Math.abs(ab - d(b, a)) < 1e-9, 'd(a, b) y d(b, a) difieren');
      assert.ok(ab >= 0 && ab <= MEDIA_VUELTA_KM, `d(a, b) = ${ab} fuera de [0, π × 6371]`);
      assert.ok(d(a, c) <= ab + d(b, c) + 1e-6, 'no se cumple la desigualdad triangular');
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 7.2, 7.7**
test(`${FEATURE}, Property 8: Entradas inválidas se rechazan`, () => {
  paraTodo(
    'Property 8: Entradas inválidas se rechazan',
    (prng) => {
      const texto = gen.texto(prng, { max: 14 });
      return {
        invalida: gen.coordenadaInvalida(prng),
        valida: gen.coordenada(prng),
        invalidaPrimero: gen.booleano(prng),
        modalidad: gen.booleano(prng, 0.3) && !LISTA_MODALIDADES.includes(texto) ? texto : gen.elegir(prng, MODALIDADES_INVALIDAS),
        km: gen.booleano(prng, 0.4) ? -gen.decimal(prng, 1e-6, 5000) : gen.elegir(prng, KM_INVALIDOS),
        kmValido: gen.km(prng),
      };
    },
    ({ invalida, valida, invalidaPrimero, modalidad, km, kmValido }) => {
      assert.equal(coordenadaValida(invalida.lat, invalida.lng), false);
      const [p, q] = invalidaPrimero ? [invalida, valida] : [valida, invalida];
      assert.throws(() => calcularDistanciaKm(p.lat, p.lng, q.lat, q.lng), RangeError);
      assert.throws(() => calcularTarifaEnvio(modalidad, kmValido), RangeError);
      for (const modalidadValida of LISTA_MODALIDADES) {
        assert.throws(() => calcularTarifaEnvio(modalidadValida, km), RangeError);
      }
      assert.throws(() => kmFacturable(km), RangeError);
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 7.3, 7.4, 7.5, 7.6**
test(`${FEATURE}, Property 9: Tarifas por modalidad`, () => {
  paraTodo(
    'Property 9: Tarifas por modalidad',
    (prng) => {
      const km1 = gen.km(prng);
      return { km1, km2: gen.booleano(prng) ? km1 + gen.km(prng) : gen.km(prng) };
    },
    ({ km1, km2 }) => {
      for (const km of [km1, km2]) {
        const kf = Math.round(km * 10) / 10;
        const express = calcularTarifaEnvio('auxilio_vial_express', km);
        const directo = calcularTarifaEnvio('envio_directo', km);
        const recoger = calcularTarifaEnvio('recoger_tienda', km);
        assert.equal(express.kmFacturable, kf);
        assert.equal(express.costo, redondearMoneda(Math.max(200, 150 + 15 * kf)));
        assert.deepEqual([express.etaMin, express.etaMax], [null, null], 'sin operación que lo respalde no se promete tiempo de llegada');
        assert.equal(directo.costo, redondearMoneda(80 + 8 * Math.max(0, kf - 5)));
        assert.equal(recoger.costo, 0);
        for (const { costo } of [express, directo, recoger]) {
          assert.equal(Math.round(costo * 100) / 100, costo, `${costo} tiene más de 2 decimales`);
        }
      }
      const [menor, mayor] = km1 <= km2 ? [km1, km2] : [km2, km1];
      for (const modalidad of LISTA_MODALIDADES) {
        assert.ok(
          calcularTarifaEnvio(modalidad, menor).costo <= calcularTarifaEnvio(modalidad, mayor).costo,
          `${modalidad} decrece entre ${menor} y ${mayor} km`,
        );
      }
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 2.1, 2.3, 3.5**
function afirmarPendiente(origen, motivo = undefined) {
  assert.deepEqual(
    Object.keys(origen).sort(),
    ['estado', 'etiqueta', 'fuente', 'motivo'].sort(),
    'pendiente solo debe exponer el discriminante, la etiqueta y el motivo',
  );
  assert.equal(origen.estado, 'pendiente');
  assert.equal(origen.fuente, null);
  assert.equal(origen.etiqueta, 'Ubicación pendiente');
  assert.equal(Object.prototype.hasOwnProperty.call(origen, 'lat'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(origen, 'lng'), false);
  if (motivo !== undefined) assert.equal(origen.motivo, motivo);
}

test('Motor logístico: pendiente es estructuralmente seguro y ref queda fuera del contrato público', () => {
  assert.equal('COORDENADAS_REFERENCIA' in logisticsCore, false);
  assert.equal('origenDeReferencia' in logisticsCore, false);

  const ahora = Date.UTC(2026, 9, 26);
  const direccionNoElegida = { id: 7, alias: 'Casa', lat: 25.69, lng: -100.27 };
  const casosPendientes = [
    [resolverOrigen(), 'modo_ausente'],
    [resolverOrigen({ modo: 'pendiente' }), 'ubicacion_pendiente'],
    [resolverOrigen({ modo: 'ref' }), 'modo_invalido'],
    [resolverOrigen({ modo: 'referencia' }), 'modo_invalido'],
    [resolverOrigen({ modo: 'gps', gps: null, direccionActiva: direccionNoElegida, ahora }), 'gps_no_disponible'],
    [resolverOrigen({ modo: 'gps', gps: { motivo: 'permiso_denegado' }, direccionActiva: direccionNoElegida, ahora }), 'permiso_denegado'],
    [resolverOrigen({ modo: 'gps', gps: { lat: 25.68, lng: -100.31, timestamp: ahora - MAX_EDAD_GPS_MS - 1 }, ahora }), 'gps_vencido'],
    [resolverOrigen({ modo: 'gps', gps: { lat: 90.000001, lng: 0, timestamp: ahora }, ahora }), 'gps_no_disponible'],
    [resolverOrigen({ modo: 'gps', gps: { lat: 0, lng: 180.000001, timestamp: ahora }, ahora }), 'gps_no_disponible'],
    [resolverOrigen({ modo: 'dir', direccionSeleccionada: null, direccionActiva: direccionNoElegida }), 'direccion_sin_coordenadas'],
    [resolverOrigen({ modo: 'dir:7', direccionSeleccionada: { ...direccionNoElegida, id: 8 } }), 'direccion_no_elegida'],
    [resolverOrigen({ modo: 'dir:7', direccionSeleccionada: { ...direccionNoElegida, lat: -90.000001 } }), 'direccion_sin_coordenadas'],
    [resolverOrigen({ modo: 'manual', puntoManual: { lat: 25.68, lng: -100.31, confirmed: false }, ahora }), 'ubicacion_manual_no_confirmada'],
    [resolverOrigen({ modo: 'manual', puntoManual: { lat: -90.000001, lng: -100.31, confirmed: true }, ahora }), 'ubicacion_manual_invalida'],
  ];

  for (const [origen, motivo] of casosPendientes) afirmarPendiente(origen, motivo);
});

// **Validates: Requirements 3.1, 3.5**
test('[coordenadas simuladas] Motor logístico: GPS válido conserva límites, vigencia y procedencia', () => {
  const ahora = Date.UTC(2026, 9, 26);
  const puntos = [
    { lat: -90, lng: -180 },
    { lat: 0, lng: 0 },
    { lat: 90, lng: 180 },
  ];

  for (const [indice, punto] of puntos.entries()) {
    const timestamp = ahora - (indice === 0 ? MAX_EDAD_GPS_MS : indice);
    assert.deepEqual(
      resolverOrigen({
        modo: 'gps',
        gps: { ...punto, timestamp, precisionM: indice === 1 ? 34 : -1 },
        direccionActiva: { id: 99, alias: 'No elegida', lat: 1, lng: 1 },
        ahora,
      }),
      {
        estado: 'confirmada',
        fuente: 'gps',
        etiqueta: 'Ubicación GPS',
        ...punto,
        precisionM: indice === 1 ? 34 : null,
        aproximada: false,
        timestamp,
        motivo: null,
      },
    );
  }
  // Más de 1 km de margen (ubicación por red de una laptop): confirmada pero aproximada.
  assert.equal(resolverOrigen({ modo: 'gps', gps: { lat: 25.68, lng: -100.31, timestamp: ahora, precisionM: 10_928.7 }, ahora }).aproximada, true);
  assert.equal(resolverOrigen({ modo: 'gps', gps: { lat: 25.68, lng: -100.31, timestamp: ahora, precisionM: 1000 }, ahora }).aproximada, false);
});

// **Validates: Requirements 2.4, 3.1**
test('[coordenadas simuladas] unidad 3.5: GPS conserva accuracy 34 y sanea solo precisiones inválidas', () => {
  const ahora = Date.UTC(2026, 9, 26);
  const coordenadas = { lat: 25.68, lng: -100.31, timestamp: ahora };
  const gps = resolverOrigen({ modo: 'gps', gps: { ...coordenadas, precisionM: 34 }, ahora });
  const descripcion = describirOrigen(gps);

  assert.deepEqual({ lat: gps.lat, lng: gps.lng, fuente: gps.fuente, precisionM: gps.precisionM }, {
    lat: coordenadas.lat,
    lng: coordenadas.lng,
    fuente: 'gps',
    precisionM: 34,
  });
  assert.equal(descripcion.precisionTexto, 'Precisión informada por el navegador: ±34 m');
  assert.match(descripcion.detalle, /Precisión informada por el navegador: ±34 m/);

  for (const precisionM of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const origen = resolverOrigen({ modo: 'gps', gps: { ...coordenadas, precisionM }, ahora });
    assert.equal(origen.estado, 'confirmada', `precisionM=${String(precisionM)}`);
    assert.deepEqual({ lat: origen.lat, lng: origen.lng, fuente: origen.fuente }, {
      lat: coordenadas.lat,
      lng: coordenadas.lng,
      fuente: 'gps',
    });
    assert.equal(origen.precisionM, null);
    assert.equal(describirOrigen(origen).precisionTexto, null);
  }
});

// **Validates: Requirements 3.2, 3.5**
test('[coordenadas simuladas] Motor logístico: solo la dirección elegida explícitamente se confirma', () => {
  const elegida = { id: '7', alias: 'Casa', latitud: 25.68, longitud: -100.31 };
  const esperada = {
    estado: 'confirmada',
    fuente: 'direccion',
    etiqueta: 'Casa',
    direccionId: 7,
    lat: 25.68,
    lng: -100.31,
    precisionM: null,
    motivo: null,
  };

  assert.deepEqual(resolverOrigen({ modo: 'dir:7', direccionSeleccionada: elegida }), esperada);
  assert.deepEqual(resolverOrigen({ modo: 'dir', direccionSeleccionada: elegida }), esperada);
  afirmarPendiente(resolverOrigen({
    modo: 'dir:7',
    direccionSeleccionada: { ...elegida, id: 8 },
    direccionActiva: elegida,
  }), 'direccion_no_elegida');
});

// **Validates: Requirements 2.1, 3.5**
test('[coordenadas simuladas] Motor logístico: manual exige confirmación explícita y coordenadas válidas', () => {
  const ahora = Date.UTC(2026, 9, 26);
  assert.deepEqual(
    resolverOrigen({
      modo: 'manual',
      puntoManual: { lat: 25.68, lng: -100.31, confirmed: true },
      ahora,
    }),
    {
      estado: 'confirmada',
      fuente: 'manual',
      etiqueta: 'ubicación manual',
      lat: 25.68,
      lng: -100.31,
      precisionM: null,
      confirmadoEn: ahora,
      motivo: null,
    },
  );
  afirmarPendiente(resolverOrigen({
    modo: 'manual',
    puntoManual: { lat: 25.68, lng: -100.31, confirmed: false },
    ahora,
  }), 'ubicacion_manual_no_confirmada');
});

// **Validates: Requirements 9.1, 9.3, 9.6**
test(`${FEATURE}, Property 11: Una oferta por pieza`, () => {
  paraTodo(
    'Property 11: Una oferta por pieza',
    generarCatalogo,
    ({ sucursales, filas, origen, estrategia }) => {
      const ofertas = construirCatalogoOfertas(filas, sucursales, origen, estrategia);
      const elegibles = filasElegibles(filas, sucursales);
      const claves = ofertas.map((oferta) => oferta.claveParte);
      assert.equal(new Set(claves).size, claves.length, 'hay más de una Oferta por Clave_Parte');
      assert.deepEqual(new Set(claves), new Set(elegibles.map((elegible) => elegible.clave)));
      for (const oferta of ofertas) {
        const elegible = elegibles.find((candidata) => candidata.fila.id === oferta.productoId);
        assert.ok(elegible, `productoId ${oferta.productoId} no es una fila activa de una Sucursal de la lista`);
        assert.equal(elegible.clave, oferta.claveParte);
      }
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 9.2, 9.4, 9.5**
test(`${FEATURE}, Property 12: La cascada respeta el stock`, () => {
  paraTodo(
    'Property 12: La cascada respeta el stock',
    generarCatalogo,
    ({ sucursales, filas, origen, estrategia }) => {
      const elegibles = filasElegibles(filas, sucursales);
      for (const oferta of construirCatalogoOfertas(filas, sucursales, origen, estrategia)) {
        const dePieza = elegibles.filter((elegible) => elegible.clave === oferta.claveParte);
        const elegida = dePieza.find((elegible) => elegible.fila.id === oferta.productoId);
        assert.equal(oferta.stock, elegida.stock);
        if (!oferta.agotada) assert.ok(elegida.stock > 0, `Oferta ${oferta.productoId} sin stock y no agotada`);
        assert.equal(oferta.agotada, !dePieza.some((elegible) => elegible.stock > 0));
        // Sin distancia cotizable (pendiente o recoger), el desempate es stock e id y no cercanía.
        const distanciaOrden = (elegible) => estrategia === ESTRATEGIAS.RECOGER
          ? Infinity
          : kmEsperado(elegible.sucursal, origen);
        const [masCercana] = [...dePieza].sort((a, b) =>
          comparar(distanciaOrden(a), distanciaOrden(b))
          || Number(b.stock > 0) - Number(a.stock > 0)
          || a.fila.id - b.fila.id);
        assert.equal(
          oferta.cascada,
          masCercana.stock <= 0 && masCercana.sucursal.id !== oferta.refaccionariaId,
          `cascada incorrecta para ${oferta.claveParte}`,
        );
      }
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 10.2, 10.3, 10.4**
test(`${FEATURE}, Property 13: Optimalidad según la estrategia`, () => {
  paraTodo(
    'Property 13: Optimalidad según la estrategia',
    generarCatalogo,
    ({ sucursales, filas, origen, estrategia }) => {
      const elegibles = filasElegibles(filas, sucursales);
      for (const oferta of construirCatalogoOfertas(filas, sucursales, origen, estrategia)) {
        if (oferta.agotada) continue;
        const elegida = elegibles.find((elegible) => elegible.fila.id === oferta.productoId);
        const claveElegida = clavePrincipal(elegida, origen, estrategia);
        for (const rival of elegibles) {
          if (rival.clave !== oferta.claveParte || rival.stock <= 0) continue;
          assert.ok(
            claveElegida <= clavePrincipal(rival, origen, estrategia),
            `la fila ${rival.fila.id} supera a la Oferta ${oferta.productoId} en ${estrategia}`,
          );
        }
      }
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 9.4, 10.6**
test(`${FEATURE}, Property 14: Orden determinista del catálogo`, () => {
  paraTodo(
    'Property 14: Orden determinista del catálogo',
    (prng) => {
      const catalogo = generarCatalogo(prng);
      const sucursales = gen.booleano(prng, 0.2) ? [] : catalogo.sucursales;
      return {
        ...catalogo,
        sucursales,
        filasBarajadas: gen.barajar(prng, catalogo.filas),
        sucursalesBarajadas: gen.barajar(prng, sucursales),
        semillaBarajado: gen.entero(prng, 1, 2 ** 31 - 1),
      };
    },
    ({ sucursales, filas, origen, estrategia, filasBarajadas, sucursalesBarajadas, semillaBarajado }) => {
      const ofertas = construirCatalogoOfertas(filas, sucursales, origen, estrategia);
      const tupla = TUPLA_DE_ORDEN[estrategia];
      for (let k = 1; k < ofertas.length; k++) {
        const [anterior, actual] = [ofertas[k - 1], ofertas[k]];
        assert.ok(!(anterior.agotada && !actual.agotada), `posición ${k}: una Oferta con stock después de una agotada`);
        if (!anterior.agotada && !actual.agotada) {
          assert.ok(compararTuplas(tupla(anterior), tupla(actual)) <= 0, `posición ${k}: orden de ${estrategia} roto`);
        } else if (anterior.agotada && actual.agotada) {
          assert.ok(
            compararTuplas([kmDeOferta(anterior), anterior.productoId], [kmDeOferta(actual), actual.productoId]) <= 0,
            `posición ${k}: agotadas fuera de orden`,
          );
        }
      }
      const ids = ofertas.map((oferta) => oferta.productoId);
      const idsBarajadas = construirCatalogoOfertas(filasBarajadas, sucursalesBarajadas, origen, estrategia).map((oferta) => oferta.productoId);
      assert.deepEqual(idsBarajadas, ids, 'barajar la entrada cambió el orden');
      const desordenadas = gen.barajar(crearPRNG(semillaBarajado), ofertas);
      const antes = [...desordenadas];
      assert.deepEqual(ordenarOfertas(desordenadas, estrategia).map((oferta) => oferta.productoId), ids);
      assert.ok(desordenadas.every((oferta, k) => oferta === antes[k]), 'ordenarOfertas mutó la entrada');
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 9.8**
test(`${FEATURE}, Property 15: Filtro por sucursal`, () => {
  paraTodo(
    'Property 15: Filtro por sucursal',
    (prng) => {
      const catalogo = generarCatalogo(prng);
      // Los ids 90–99 son de Sucursales fuera de la lista (los usa gen.filasProducto).
      const refaccionariaId = gen.booleano(prng, 0.8) ? gen.elegir(prng, catalogo.sucursales).id : gen.entero(prng, 90, 99);
      return { ...catalogo, refaccionariaId };
    },
    ({ sucursales, filas, origen, estrategia, refaccionariaId }) => {
      const ofertas = construirCatalogoOfertas(filas, sucursales, origen, estrategia, { refaccionariaId });
      for (const oferta of ofertas) assert.equal(oferta.refaccionariaId, refaccionariaId);
      const clavesEsperadas = new Set(
        filasElegibles(filas, sucursales)
          .filter((elegible) => elegible.sucursal.id === refaccionariaId)
          .map((elegible) => elegible.clave),
      );
      assert.equal(ofertas.length, clavesEsperadas.size);
      assert.deepEqual(new Set(ofertas.map((oferta) => oferta.claveParte)), clavesEsperadas);
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 9.7**
test(`${FEATURE}, Property 16: Modo degradado sin sucursales`, () => {
  paraTodo(
    'Property 16: Modo degradado sin sucursales',
    (prng) => ({
      filas: gen.filasProducto(prng, gen.sucursales(prng)),
      sucursales: gen.elegir(prng, [[], null, undefined]),
      origen: gen.booleano(prng, 0.2) ? null : gen.coordenadaMonterrey(prng),
      estrategia: gen.elegir(prng, LISTA_ESTRATEGIAS),
    }),
    ({ filas, sucursales, origen, estrategia }) => {
      const ofertas = construirCatalogoOfertas(filas, sucursales, origen, estrategia);
      const activas = filas.filter((fila) => fila.activo !== false);
      const claves = new Set(activas.map(claveEsperada));
      assert.equal(ofertas.length, claves.size);
      assert.deepEqual(new Set(ofertas.map((oferta) => oferta.claveParte)), claves);
      for (const oferta of ofertas) {
        assert.equal(oferta.degradado, true);
        assert.equal(oferta.distanciaKm, null);
        assert.equal(oferta.kmFacturable, null);
        assert.equal(oferta.costoEnvio, estrategia === ESTRATEGIAS.RECOGER ? 0 : null);
        assert.equal(oferta.totalEstimado, estrategia === ESTRATEGIAS.RECOGER ? oferta.precio : null);
        const dePieza = activas.filter((fila) => claveEsperada(fila) === oferta.claveParte);
        const conStock = dePieza.filter((fila) => stockEsperado(fila) > 0);
        const elegida = dePieza.find((fila) => fila.id === oferta.productoId);
        assert.ok(elegida, `productoId ${oferta.productoId} no es una fila activa de ${oferta.claveParte}`);
        assert.equal(oferta.precio, precioEsperado(elegida));
        if (conStock.length === 0) {
          assert.equal(oferta.agotada, true);
        } else {
          assert.equal(oferta.agotada, false);
          assert.ok(stockEsperado(elegida) > 0);
          assert.equal(oferta.precio, Math.min(...conStock.map(precioEsperado)));
        }
      }
    },
    { casos: CASOS },
  );
});

// ── EJEMPLO DE REFERENCIA (design.md: datos en vivo, origen Monterrey Centro) ─

const SUCURSALES_REFERENCIA = [
  { id: 1, nombre_comercial: 'AutoTech Central Monterrey', latitud: 25.6714, longitud: -100.309, activa: true },
  { id: 2, nombre_comercial: 'Refaccionaria Express del Norte', latitud: 25.7485, longitud: -100.3015, activa: true },
  { id: 3, nombre_comercial: 'Mayorista de Autopartes Oriente', latitud: 25.654, longitud: -100.185, activa: true },
];
const NOMBRE_SUCURSAL = Object.fromEntries(SUCURSALES_REFERENCIA.map((s) => [s.id, s.nombre_comercial]));

/** Fila de productos con stock y precio sincronizados, como en vivo. */
const filaProducto = (id, refaccionariaId, sku, numeroParte, precio, stock) => ({
  id,
  refaccionaria_id: refaccionariaId,
  sku,
  numero_parte: numeroParte,
  nombre: `Pieza ${numeroParte}`,
  precio,
  precio_venta_publico: precio,
  stock,
  stock_actual: stock,
  activo: true,
});

const ID = Object.freeze({ BAL_S1: 1, BAT_S1: 2, BUJ_S1: 3, BAL_S2: 11, BAT_S3: 12, BUJ_S3: 13 });
const FILAS_REFERENCIA = [
  filaProducto(ID.BAL_S1, 1, 'BAL-001-CER', 'BAL-001-CER', 720, 25),
  filaProducto(ID.BAL_S2, 2, 'BAL-001-CER-N', 'BAL-001-CER', 680, 15),
  filaProducto(ID.BAT_S1, 1, 'BAT-LTH-500', 'BAT-LTH-500', 2350, 18),
  filaProducto(ID.BAT_S3, 3, 'BAT-LTH-500-O', 'BAT-LTH-500', 2190, 10),
  filaProducto(ID.BUJ_S1, 1, 'BUJ-NGK-7092', 'BUJ-NGK-7092', 450, 40),
  filaProducto(ID.BUJ_S3, 3, 'BUJ-NGK-7092-O', 'BUJ-NGK-7092', 410, 30),
];

/** Tabla de design.md por Estrategia: [Sucursal, precio, Km_Facturable, envío, total]. */
const ESPERADO_REFERENCIA = {
  barato: {
    orden: ['BUJ-NGK-7092', 'BAL-001-CER', 'BAT-LTH-500'],
    ofertas: {
      'BAL-001-CER': [2, 680, 8.6, 108.8, 788.8],
      'BAT-LTH-500': [3, 2190, 12.6, 140.8, 2330.8],
      'BUJ-NGK-7092': [1, 450, 0, 80, 530],
    },
  },
  rapida: {
    orden: ['BUJ-NGK-7092', 'BAL-001-CER', 'BAT-LTH-500'],
    ofertas: {
      'BAL-001-CER': [1, 720, 0, 200, 920],
      'BAT-LTH-500': [1, 2350, 0, 200, 2550],
      'BUJ-NGK-7092': [1, 450, 0, 200, 650],
    },
  },
  recoger: {
    orden: ['BUJ-NGK-7092', 'BAL-001-CER', 'BAT-LTH-500'],
    ofertas: {
      'BAL-001-CER': [2, 680, null, 0, 680],
      'BAT-LTH-500': [3, 2190, null, 0, 2190],
      'BUJ-NGK-7092': [3, 410, null, 0, 410],
    },
  },
};

const sinStock = (filas, id) => filas.map((fila) => (fila.id === id ? { ...fila, stock: 0, stock_actual: 0 } : fila));
const AHORA_EJEMPLO = Date.UTC(2026, 9, 26);
const origenGpsEjemplo = () => resolverOrigen({
  modo: 'gps',
  gps: { lat: 25.6714, lng: -100.309, timestamp: AHORA_EJEMPLO },
  ahora: AHORA_EJEMPLO,
});

// ── EJEMPLOS ───────────────────────────────

test('[UX-3] sin origen, barato y rapida eligen BAL-001-CER por precio antes que por id', () => {
  const filas = FILAS_REFERENCIA.filter((fila) => fila.numero_parte === 'BAL-001-CER');
  for (const origen of [null, resolverOrigen({ modo: 'pendiente' })]) {
    for (const estrategia of ['barato', 'rapida']) {
      for (const entrada of [filas, [...filas].reverse()]) {
        const [oferta] = construirCatalogoOfertas(entrada, SUCURSALES_REFERENCIA, origen, estrategia);
        assert.equal(oferta.productoId, ID.BAL_S2);
        assert.equal(oferta.precio, 680);
        assert.equal(oferta.totalEstimado, null);
        assert.equal(oferta.kmFacturable, null);
        assert.equal(oferta.otrasSucursalesConStock, 1);
        assert.equal(oferta.precioMinimoOtras, 720);
      }
    }
  }
});

test('[UX-3] con totales conocidos, barato conserva el total como prioridad y rapida conserva los km', () => {
  const filas = FILAS_REFERENCIA.filter((fila) => fila.numero_parte === 'BAL-001-CER')
    .map((fila) => fila.refaccionaria_id === 1 ? { ...fila, precio: 700, precio_venta_publico: 700 } : fila);
  const origen = origenGpsEjemplo();
  const [barato] = construirCatalogoOfertas(filas, SUCURSALES_REFERENCIA, origen, 'barato');
  assert.equal(barato.productoId, ID.BAL_S1);
  assert.equal(barato.totalEstimado, 780);
  assert.equal(barato.precioMinimoOtras, 680);
  const [rapida] = construirCatalogoOfertas(FILAS_REFERENCIA, SUCURSALES_REFERENCIA, origen, 'rapida');
  assert.equal(rapida.refaccionariaId, 1);
  assert.equal(rapida.kmFacturable, 0);
  const [recoger] = construirCatalogoOfertas(filas, SUCURSALES_REFERENCIA, origen, 'recoger');
  assert.equal(recoger.productoId, ID.BAL_S2);
  assert.equal(recoger.totalEstimado, 680);
});

test('[UX-3] otras sucursales cuentan negocios distintos con stock, también en modo degradado', () => {
  const sucursales = [1, 2, 3, 4].map((id) => ({ id, nombre: `Refaccionaria ${id}` }));
  const fila = (id, refaccionaria_id, precio, stock, extra = {}) => ({
    id, refaccionaria_id, numero_parte: 'BAL-001-CER', precio, stock, ...extra,
  });
  const filas = [
    fila(1, 1, 680, 5),
    fila(2, '1', 690, 2), // Otro producto en la elegida: no cuenta como otra refaccionaria.
    fila(3, 2, 750, 3),
    fila(4, '2', 720, 4), // La misma refaccionaria cuenta una sola vez, con su menor precio.
    fila(5, 3, 700, 1),
    fila(6, 4, 50, 0),
    fila(7, 4, 40, -1),
    fila(8, 4, 30, 10, { activo: false }),
    fila(9, 4, 20, 10, { numero_parte: 'OTRA-PIEZA' }),
  ];
  for (const lista of [sucursales, []]) {
    for (const estrategia of LISTA_ESTRATEGIAS) {
      const ofertas = construirCatalogoOfertas(filas, lista, null, estrategia);
      const oferta = ofertas.find((entrada) => entrada.claveParte === 'BAL-001-CER');
      assert.equal(oferta.productoId, 1);
      assert.equal(oferta.degradado, lista.length === 0);
      assert.equal(oferta.otrasSucursalesConStock, 2);
      assert.equal(oferta.precioMinimoOtras, 700);
      const otra = ofertas.find((entrada) => entrada.claveParte === 'OTRA-PIEZA');
      assert.equal(otra.otrasSucursalesConStock, 0);
      assert.equal(otra.precioMinimoOtras, null);

      for (const entrada of [filas.filter((fila) => fila.id === 1 || fila.stock <= 0),
        filas.map((fila) => ({ ...fila, stock: 0 }))]) {
        for (const unica of construirCatalogoOfertas(entrada, lista, null, estrategia)) {
          assert.equal(unica.otrasSucursalesConStock, 0);
          assert.equal(unica.precioMinimoOtras, null);
        }
      }
    }
  }
});

test('Motor logístico: ejemplo de design.md por Estrategia con GPS explícito', () => {
  const origen = origenGpsEjemplo();
  assert.equal(origen.estado, 'confirmada');
  assert.equal(origen.fuente, 'gps');

  // Distancias Haversine y tarifas desde el origen GPS explícito.
  const tabla = SUCURSALES_REFERENCIA.map((sucursal) => {
    const km = calcularDistanciaKm(origen.lat, origen.lng, sucursal.latitud, sucursal.longitud);
    return {
      id: sucursal.id,
      km: kmFacturable(km),
      directo: formatearMXN(calcularTarifaEnvio('envio_directo', km).costo),
      express: formatearMXN(calcularTarifaEnvio('auxilio_vial_express', km).costo),
      recoger: calcularTarifaEnvio('recoger_tienda', km).costo,
    };
  });
  assert.deepEqual(tabla, [
    { id: 1, km: 0, directo: '$80.00', express: '$200.00', recoger: 0 },
    { id: 2, km: 8.6, directo: '$108.80', express: '$279.00', recoger: 0 },
    { id: 3, km: 12.6, directo: '$140.80', express: '$339.00', recoger: 0 },
  ]);
  assert.deepEqual(calcularTarifaEnvio('auxilio_vial_express', 0), {
    modalidad: 'auxilio_vial_express', kmFacturable: 0, costo: 200, etaMin: null, etaMax: null,
    desglose: { base: 150, porKm: 15, kmCobrados: 0, minimoAplicado: true },
  });
  assert.deepEqual(calcularTarifaEnvio('envio_directo', 8.6), {
    modalidad: 'envio_directo', kmFacturable: 8.6, costo: 108.8, etaMin: null, etaMax: null,
    desglose: { base: 80, porKm: 8, kmCobrados: 3.6, minimoAplicado: false },
  });

  for (const estrategia of LISTA_ESTRATEGIAS) {
    const ofertas = construirCatalogoOfertas(FILAS_REFERENCIA, SUCURSALES_REFERENCIA, origen, estrategia);
    const { orden, ofertas: esperadas } = ESPERADO_REFERENCIA[estrategia];
    assert.deepEqual(ofertas.map((oferta) => oferta.claveParte), orden, `orden de ${estrategia}`);
    for (const oferta of ofertas) {
      const [refaccionariaId, precio, km, costoEnvio, totalEstimado] = esperadas[oferta.claveParte];
      assert.deepEqual(
        {
          refaccionariaId: oferta.refaccionariaId, sucursalNombre: oferta.sucursalNombre, precio: oferta.precio,
          kmFacturable: oferta.kmFacturable, modalidad: oferta.modalidad, costoEnvio: oferta.costoEnvio,
          totalEstimado: oferta.totalEstimado, agotada: oferta.agotada, cascada: oferta.cascada,
          sucursalesSinStock: oferta.sucursalesSinStock, degradado: oferta.degradado,
        },
        {
          refaccionariaId, sucursalNombre: NOMBRE_SUCURSAL[refaccionariaId], precio,
          kmFacturable: km, modalidad: MODALIDAD_POR_ESTRATEGIA[estrategia], costoEnvio,
          totalEstimado, agotada: false, cascada: false, sucursalesSinStock: [], degradado: false,
        },
        `${estrategia} / ${oferta.claveParte}`,
      );
      if (estrategia === 'rapida') assert.deepEqual([oferta.etaMin, oferta.etaMax], [null, null]);
    }
  }

  const barato = construirCatalogoOfertas(FILAS_REFERENCIA, SUCURSALES_REFERENCIA, origen, 'barato');
  const totalDe = (clave) => formatearMXN(barato.find((oferta) => oferta.claveParte === clave).totalEstimado);
  assert.equal(totalDe('BAL-001-CER'), '$788.80');
  assert.equal(totalDe('BUJ-NGK-7092'), '$530.00');
  assert.equal(totalDe('BAT-LTH-500'), '$2,330.80');
  // Totales "barato" de las filas que pierden: S1 $800.00, S1 $2,430.00 y S3 $550.80.
  const cruzadas = cruzarProductosConSucursales(FILAS_REFERENCIA, SUCURSALES_REFERENCIA);
  const totalDeFila = (id) => formatearMXN(
    resolverOfertaEnCascada(cruzadas.filter((cruzada) => cruzada.productoId === id), origen, 'barato').totalEstimado,
  );
  assert.deepEqual([ID.BAL_S1, ID.BAT_S1, ID.BUJ_S3].map(totalDeFila), ['$800.00', '$2,430.00', '$550.80']);

  // Las Sucursales normalizadas ({ id, nombre, lat, lng }) producen las mismas Ofertas.
  const normalizadas = SUCURSALES_REFERENCIA.map((s) => ({ id: s.id, nombre: s.nombre_comercial, lat: s.latitud, lng: s.longitud }));
  const quitarFila = ({ fila, ...resto }) => resto;
  assert.deepEqual(
    construirCatalogoOfertas(FILAS_REFERENCIA, normalizadas, origen, 'barato').map(quitarFila),
    barato.map(quitarFila),
  );
  assert.throws(() => construirCatalogoOfertas(FILAS_REFERENCIA, SUCURSALES_REFERENCIA, origen, 'turbo'), RangeError);
});

test('Motor logístico: cascada con la Sucursal 1 sin stock de BAL-001-CER', () => {
  const origen = origenGpsEjemplo();
  const filas = sinStock(FILAS_REFERENCIA, ID.BAL_S1);

  const rapida = construirCatalogoOfertas(filas, SUCURSALES_REFERENCIA, origen, 'rapida');
  assert.deepEqual(rapida.map((oferta) => oferta.claveParte), ['BUJ-NGK-7092', 'BAT-LTH-500', 'BAL-001-CER']);
  const balatas = rapida.find((oferta) => oferta.claveParte === 'BAL-001-CER');
  assert.equal(balatas.productoId, ID.BAL_S2);
  assert.equal(balatas.sucursalNombre, 'Refaccionaria Express del Norte');
  assert.equal(balatas.kmFacturable, 8.6);
  assert.equal(balatas.modalidad, 'auxilio_vial_express');
  assert.equal(formatearMXN(balatas.costoEnvio), '$279.00');
  assert.deepEqual([balatas.etaMin, balatas.etaMax], [null, null]);
  assert.equal(balatas.agotada, false);
  assert.equal(balatas.cascada, true);
  assert.deepEqual(balatas.sucursalesSinStock, [{ id: 1, nombre: 'AutoTech Central Monterrey' }]);
  for (const oferta of rapida.filter((o) => o.claveParte !== 'BAL-001-CER')) {
    assert.equal(oferta.refaccionariaId, 1);
    assert.equal(oferta.cascada, false);
  }

  // Sin stock tampoco en la Sucursal 2: "Agotado" desde la más cercana y al final del catálogo.
  const agotadas = sinStock(filas, ID.BAL_S2);
  for (const estrategia of LISTA_ESTRATEGIAS) {
    const ofertas = construirCatalogoOfertas(agotadas, SUCURSALES_REFERENCIA, origen, estrategia);
    const ultima = ofertas.at(-1);
    assert.equal(ofertas.length, 3);
    assert.deepEqual(
      { claveParte: ultima.claveParte, productoId: ultima.productoId, agotada: ultima.agotada, cascada: ultima.cascada },
      { claveParte: 'BAL-001-CER', productoId: ID.BAL_S1, agotada: true, cascada: false },
      estrategia,
    );
    assert.ok(ofertas.slice(0, -1).every((oferta) => !oferta.agotada));
  }
});

test('Motor logístico: CDMX Zócalo ↔ Monterrey ≈ 704.1 km y antípodas = π × 6371', () => {
  assert.equal(RADIO_TIERRA_KM, 6371);
  const zocaloMonterrey = calcularDistanciaKm(19.4326, -99.1332, 25.6714, -100.309);
  assert.ok(Math.abs(zocaloMonterrey - 704.1) <= 0.5, `CDMX ↔ Monterrey = ${zocaloMonterrey} km`);
  assert.equal(kmFacturable(zocaloMonterrey), 704.1);
  assert.equal(calcularDistanciaKm(0, 0, 0, 180), Math.PI * 6371);
  assert.equal(calcularDistanciaKm(90, 0, -90, 0), Math.PI * 6371);
  const antipodaMonterrey = calcularDistanciaKm(25.6714, -100.309, -25.6714, 79.691);
  assert.ok(Math.abs(antipodaMonterrey - Math.PI * 6371) < 1e-6, `antípoda de Monterrey = ${antipodaMonterrey} km`);
});

// **Validates: Requirements 2.2, 3.3, 3.4, 3.5**
test('[coordenadas simuladas] Property 1: ofertas pendientes conservan catálogo sin cálculos ni orden geográfico', () => {
  paraTodo(
    '[coordenadas simuladas] Property 1: ofertas pendientes conservan catálogo sin cálculos ni orden geográfico',
    (prng) => {
      const sucursales = gen.sucursales(prng);
      const filas = gen.filasProducto(prng, sucursales);
      return {
        sucursales,
        filas,
        filasBarajadas: gen.barajar(prng, filas),
        sucursalesBarajadas: gen.barajar(prng, sucursales),
        estrategia: gen.elegir(prng, [ESTRATEGIAS.BARATO, ESTRATEGIAS.RAPIDA]),
      };
    },
    ({ sucursales, filas, filasBarajadas, sucursalesBarajadas, estrategia }) => {
      const origen = resolverOrigen({ modo: 'pendiente' });
      const ofertas = construirCatalogoOfertas(filas, sucursales, origen, estrategia);
      const repetidas = construirCatalogoOfertas(filasBarajadas, sucursalesBarajadas, origen, estrategia);
      assert.deepEqual(
        repetidas.map((oferta) => oferta.productoId),
        ofertas.map((oferta) => oferta.productoId),
        'el orden de entrada cambió la oferta determinista',
      );

      for (const oferta of ofertas) {
        assert.deepEqual(
          {
            distanciaKm: oferta.distanciaKm,
            kmFacturable: oferta.kmFacturable,
            costoEnvio: oferta.costoEnvio,
            etaMin: oferta.etaMin,
            etaMax: oferta.etaMax,
            totalEstimado: oferta.totalEstimado,
          },
          { distanciaKm: null, kmFacturable: null, costoEnvio: null, etaMin: null, etaMax: null, totalEstimado: null },
        );
        assert.ok(!Object.values(oferta).includes(Infinity), 'una Oferta pública expuso Infinity');
        const original = filas.find((fila) => fila.id === oferta.productoId);
        assert.ok(original, `no existe la fila elegida ${oferta.productoId}`);
        assert.equal(oferta.precio, precioEsperado(original));
        assert.equal(oferta.stock, stockEsperado(original));
        if (!oferta.agotada) assert.ok(oferta.stock > 0);
      }
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 2.2, 3.3, 3.4, 3.5**
test('[coordenadas simuladas] Motor logístico: entrega directa, auxilio y recoger propagan el origen pendiente', () => {
  const sucursales = [
    { id: 1, nombre_comercial: 'Sucursal A', latitud: 25.67, longitud: -100.31, activa: true },
    { id: 2, nombre_comercial: 'Sucursal B', latitud: 25.75, longitud: -100.30, activa: true },
    { id: 3, nombre_comercial: 'Sucursal C', latitud: 25.65, longitud: -100.18, activa: true },
  ];
  const filas = [
    filaProducto(10, 1, 'PEND-001-A', 'PEND-001', 700, 0),
    filaProducto(30, 2, 'PEND-001-B', 'PEND-001', 600, 5),
    filaProducto(20, 3, 'PEND-001-C', 'PEND-001', 900, 2),
  ];
  const cruzadas = cruzarProductosConSucursales(filas, sucursales);
  const pendiente = resolverOrigen({ modo: 'pendiente' });

  for (const estrategia of [ESTRATEGIAS.BARATO, ESTRATEGIAS.RAPIDA]) {
    const oferta = resolverOfertaEnCascada(cruzadas, pendiente, estrategia);
    assert.equal(oferta.productoId, 30, 'sin distancia ni total debe ganar el menor precio con stock');
    assert.equal(oferta.stock, 5);
    assert.equal(oferta.precio, 600, 'el precio de la pieza no implica un total entregado conocido');
    assert.deepEqual(
      [oferta.distanciaKm, oferta.kmFacturable, oferta.costoEnvio, oferta.etaMin, oferta.etaMax, oferta.totalEstimado],
      [null, null, null, null, null, null],
    );
    assert.equal(oferta.cascada, false);
    assert.deepEqual(oferta.sucursalesSinStock, []);
  }

  const recoger = resolverOfertaEnCascada(cruzadas, pendiente, ESTRATEGIAS.RECOGER);
  assert.equal(recoger.productoId, 30);
  assert.deepEqual(
    [recoger.distanciaKm, recoger.kmFacturable, recoger.costoEnvio, recoger.etaMin, recoger.etaMax, recoger.totalEstimado],
    [null, null, 0, null, null, 600],
  );
});
