/* ============================================
   AUTOTECH PRO — tests/core-ecosistema.test.mjs
   Núcleo logístico, ecosistema (tarea 4.1): Properties 17–21 y ejemplos
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  TIPOS_ESTABLECIMIENTO,
  normalizarSucursal,
  normalizarEstablecimiento,
  textoReputacion,
  clasificarGiro,
  filtrarDirectorio,
  normalizarEstrellas,
  calcularPromedioOptimista,
  cotizarServicio,
  calcularRutaRecta,
  validarRegistroNegocio,
  telefonoParaEnlace,
  calcularDistanciaKm,
  kmFacturable,
  formatearMXN,
} from '../logistics-core.js';
import { paraTodo, gen } from './helpers/generadores.mjs';

const FEATURE = 'Feature: fase4-logistica-ecosistema-ui-v2';
const CASOS = 200;
const PUNTO_EJEMPLO_MONTERREY = Object.freeze({ lat: 25.6714, lng: -100.309 });

// ── ORÁCULOS (definiciones de requirements.md y design.md, independientes del núcleo) ─

/** Tipos de establecimientos_servicio de design.md. */
const TIPOS_ESPERADOS = Object.freeze(['taller_mecanico', 'electrico_automotriz', 'vulcanizadora', 'grua']);

/** Giro del glosario: taller = taller_mecanico o electrico_automotriz; cualquier otro tipo → 'otro'. */
const GIRO_DEL_TIPO = Object.freeze({ taller_mecanico: 'taller', electrico_automotriz: 'taller', vulcanizadora: 'vulcanizadora', grua: 'grua' });
function giroEsperado(tipo) {
  const clave = typeof tipo === 'string' ? tipo.trim().toLowerCase() : '';
  return Object.hasOwn(GIRO_DEL_TIPO, clave) ? GIRO_DEL_TIPO[clave] : 'otro';
}

/** redondear2 de design.md: Math.round((valor + Number.EPSILON) × 100) / 100. */
const redondear2 = (valor) => Math.round((valor + Number.EPSILON) * 100) / 100;

/** A lo sumo 2 decimales. */
const tieneCentavos = (importe) => Math.round(importe * 100) / 100 === importe;

/** Misma secuencia de objetos (por identidad) y en el mismo orden. */
const mismosObjetos = (a, b) => a.length === b.length && a.every((objeto, k) => objeto === b[k]);

/** Columnas de establecimientos_servicio que lleva el payload del registro de negocios. */
const COLUMNAS_PAYLOAD_NEGOCIO = Object.freeze([
  'tipo', 'nombre', 'especialidades', 'direccion', 'latitud', 'longitud', 'telefono', 'horario_atencion',
  'abierto_24h', 'servicio_a_domicilio_auxilio', 'recibe_piezas_autotech', 'tarifa_base_servicio', 'costo_por_km',
  'calificacion_promedio', 'total_resenas',
]);

/** Campos del formulario que pueden fallar (llaves de `errores`). */
const CAMPOS_REGISTRO = Object.freeze([
  'nombre', 'tipo', 'direccion', 'telefono', 'ubicacion', 'tarifaBase', 'costoPorKm', 'especialidades', 'horario',
]);

/**
 * telefonoParaEnlace (Req. 20.6): para textos y números, sus dígitos ASCII con un + inicial solo si el
 * teléfono empieza con + (tras espacios); null si no hay dígitos o si el valor es de otro tipo.
 */
function verificarTelefonoParaEnlace(valor) {
  const resultado = telefonoParaEnlace(valor);
  const texto = ['string', 'number', 'bigint'].includes(typeof valor) ? String(valor) : '';
  const digitos = texto.replace(/[^0-9]/g, '');
  if (digitos === '') {
    assert.equal(resultado, null, 'sin dígitos no hay enlace tel:');
    return;
  }
  assert.match(resultado, /^\+?[0-9]+$/, 'el enlace tel: solo admite dígitos y un + inicial');
  assert.equal(resultado.replace(/^\+/, ''), digitos);
  assert.equal(resultado.startsWith('+'), /^\s*\+/.test(texto), 'el + solo se conserva al inicio');
}

// ── GENERADORES PROPIOS ────────────────────

/**
 * Entrada de normalizarEstrellas con su resultado esperado según cómo se construyó:
 * enteros 1–5 como número o como cadena de dígitos → ese entero; todo lo demás → null.
 */
function generarEstrellas(prng) {
  const entero = gen.entero(prng, 1, 5);
  switch (gen.entero(prng, 0, 7)) {
    case 0:
    case 1:
      return { valor: entero, esperado: entero };
    case 2:
      return { valor: gen.elegir(prng, [String(entero), ` ${entero} `, `0${entero}`, `${entero}\n`]), esperado: entero };
    case 3: // decimales, como número o como texto
      return {
        valor: gen.elegir(prng, [entero - 0.5, entero + 0.25, entero + 1e-9, 4.99, `${entero}.5`, `${entero}.0`, `${entero},5`]),
        esperado: null,
      };
    case 4: { // fuera de rango, como número o como texto
      const fuera = gen.elegir(prng, [0, -0, 6, 7, 10, 100, -1, -5, gen.entero(prng, 6, 1000000), -gen.entero(prng, 1, 1000000)]);
      return { valor: gen.booleano(prng) ? fuera : String(fuera), esperado: null };
    }
    case 5:
      return { valor: gen.elegir(prng, [NaN, Infinity, -Infinity, null, undefined]), esperado: null };
    case 6: // texto arbitrario que termina en un carácter que no es dígito ni espacio
      return { valor: gen.texto(prng, { max: 12 }) + gen.elegir(prng, ['a', 'ñ', '⭐', '&', '<', '.', '"']), esperado: null };
    default:
      return {
        valor: gen.elegir(prng, [true, false, [entero], { estrellas: entero }, `+${entero}`, `${entero}e0`, '★★★★★', 'cinco', '', '   ']),
        esperado: null,
      };
  }
}

/** Promedio en [0, 5]: con 2 decimales (NUMERIC(3,2)), decimal arbitrario o un extremo. */
function generarPromedio(prng) {
  switch (gen.entero(prng, 0, 2)) {
    case 0: return gen.entero(prng, 0, 500) / 100;
    case 1: return gen.decimal(prng, 0, 5);
    default: return gen.elegir(prng, [0, 5, 1, 4.95, 4.99, 0.01]);
  }
}

/** Total de reseñas: 0, pocos, cientos o muchos. */
function generarTotal(prng) {
  switch (gen.entero(prng, 0, 3)) {
    case 0: return 0;
    case 1: return gen.entero(prng, 1, 10);
    case 2: return gen.entero(prng, 11, 1000);
    default: return gen.entero(prng, 1001, 1000000);
  }
}

/**
 * Ubicaciones_Ecosistema normalizadas junto con su fila original y una combinación de filtros.
 * ~20% de las Sucursales inactivas; los Establecimientos traen tipo 'otro', inactivos, `verificado`
 * true/false/ausente y columnas ausentes (gen.establecimiento).
 */
function generarDirectorio(prng) {
  const sucursales = gen.sucursales(prng).map((fila) => (gen.booleano(prng, 0.2) ? { ...fila, activa: false } : fila));
  const establecimientos = Array.from({ length: gen.entero(prng, 0, 12) }, (_, k) => gen.establecimiento(prng, { id: k + 1 }));
  const entradas = gen.barajar(prng, [
    ...sucursales.map((fila) => ({ entidad: 'refaccionaria', fila, ubicacion: normalizarSucursal(fila) })),
    ...establecimientos.map((fila) => ({ entidad: 'establecimiento', fila, ubicacion: normalizarEstablecimiento(fila) })),
  ]);
  const filtros = gen.booleano(prng, 0.15)
    ? undefined
    : {
      giro: gen.elegir(prng, ['todos', 'todos', 'refaccionaria', 'taller', 'vulcanizadora', 'grua', 'otro']),
      solo24h: gen.booleano(prng, 0.4),
      soloMovil: gen.booleano(prng, 0.4),
    };
  return { entradas, filtros };
}

/** Oráculo de filtrarDirectorio sobre la fila original (no sobre la ubicación normalizada). */
function cumpleFiltros({ entidad, fila }, { giro = 'todos', solo24h = false, soloMovil = false } = {}) {
  const esSucursal = entidad === 'refaccionaria';
  const visible = esSucursal ? fila.activa !== false : fila.activo !== false && fila.verificado !== false;
  const giroFila = esSucursal ? 'refaccionaria' : giroEsperado(fila.tipo);
  return visible
    && (giro === 'todos' || giroFila === giro)
    && (!solo24h || fila.abierto_24h === true)
    && (!soloMovil || (!esSucursal && fila.servicio_a_domicilio_auxilio === true));
}

const LETRAS_REGISTRO = Object.freeze([...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789áéíóúñÁÉÍÓÚÑ&<>"\'/.,#-']);
const RELLENOS = Object.freeze(['', '', ' ', '  ', '\t', '\n ', '\u00a0']);

/** Texto de exactamente `longitud` caracteres sin espacios en los extremos (puede tenerlos dentro). */
function textoDeLongitud(prng, longitud) {
  let texto = '';
  for (let k = 0; k < longitud; k++) {
    const interior = k > 0 && k < longitud - 1;
    texto += interior && gen.booleano(prng, 0.15) ? ' ' : gen.elegir(prng, LETRAS_REGISTRO);
  }
  return texto;
}

/** Campo de texto con relleno a los lados: su longitud recortada (o su ausencia) decide si es válido. */
function campoTexto(prng, valido, { maximo, obligatorio }) {
  const relleno = () => gen.elegir(prng, RELLENOS);
  if (valido) {
    if (!obligatorio && gen.booleano(prng, 0.3)) return gen.elegir(prng, [null, undefined, '', '   ']);
    const longitud = gen.booleano(prng, 0.2) ? gen.elegir(prng, [1, maximo]) : gen.entero(prng, 1, Math.min(maximo, 60));
    return relleno() + textoDeLongitud(prng, longitud) + relleno();
  }
  if (obligatorio && gen.booleano(prng, 0.5)) return gen.elegir(prng, [null, undefined, '', '   ', '\t\n', '\u00a0']);
  return relleno() + textoDeLongitud(prng, gen.entero(prng, maximo + 1, maximo + 40)) + relleno();
}

function campoTipo(prng, valido) {
  if (valido) {
    const tipo = gen.elegir(prng, TIPOS_ESPERADOS);
    return gen.elegir(prng, [tipo, tipo, ` ${tipo} `, tipo.toUpperCase()]);
  }
  return gen.elegir(prng, [
    '', '   ', 'otro', 'taller', 'refaccionaria', 'grúa', 'vulcanizadora_movil', 'taller mecanico',
    'constructor', '__proto__', 'toString', null, undefined, 42, true,
  ]);
}

/** Teléfono con sus 10 dígitos esperados (válido) o un valor que no deja 10 dígitos ASCII (inválido). */
function campoTelefono(prng, valido) {
  const digitos = Array.from({ length: 10 }, () => gen.entero(prng, 0, 9)).join('');
  const [lada, medio, final] = [digitos.slice(0, 2), digitos.slice(2, 6), digitos.slice(6)];
  if (valido) {
    const formatos = [
      digitos, `${lada} ${medio} ${final}`, `(${lada}) ${medio}-${final}`,
      `${digitos.slice(0, 3)}-${digitos.slice(3, 6)}-${digitos.slice(6)}`, ` ${lada}\u00a0${medio}\t${final} `,
    ];
    if (digitos[0] !== '0') formatos.push(Number(digitos));
    return { valor: gen.elegir(prng, formatos), digitos };
  }
  return {
    valor: gen.elegir(prng, [
      digitos.slice(0, 9), `${digitos}${gen.entero(prng, 0, 9)}`, `+52 ${lada} ${medio} ${final}`, `${lada}.${medio}.${final}`,
      `${lada}/${medio}${final}`, `${digitos.slice(0, 8)}OI`, '８１１５５５０１０１', `ext ${digitos}`, '', '   ', null, undefined,
    ]),
    digitos: null,
  };
}

/** Ubicación con su punto numérico esperado (válida) o con coordenadas inválidas o ausentes. */
function campoUbicacion(prng, valido) {
  if (valido) {
    const punto = gen.booleano(prng) ? gen.coordenadaMonterrey(prng) : gen.coordenada(prng);
    const comoTexto = gen.booleano(prng, 0.3);
    return { lat: comoTexto ? String(punto.lat) : punto.lat, lng: comoTexto ? String(punto.lng) : punto.lng, punto };
  }
  if (gen.booleano(prng, 0.6)) {
    const { lat, lng } = gen.coordenadaInvalida(prng);
    return { lat, lng, punto: null };
  }
  return {
    lat: gen.elegir(prng, [null, undefined, '', '   ', 'abc', '25,67', true]),
    lng: gen.elegir(prng, [-100.309, '-100.309', null]),
    punto: null,
  };
}

/** Tarifa con su número esperado (válida: finita ≥ 0, también como texto) o un valor negativo o no numérico. */
function campoTarifa(prng, valido) {
  if (valido) {
    if (gen.booleano(prng, 0.05)) return { valor: gen.elegir(prng, [-0, '-0']), numero: 0 };
    const numero = gen.booleano(prng, 0.15) ? 0 : gen.entero(prng, 0, 100000) / 100;
    return { valor: gen.elegir(prng, [numero, numero, String(numero), ` ${numero} `]), numero };
  }
  return {
    valor: gen.elegir(prng, [
      -0.01, -1, -250.5, '-5', '-0.5', NaN, Infinity, -Infinity, 'Infinity', '', '   ', 'abc', '12abc', '$200', '1,500',
      null, undefined, true, false, {}, [],
    ]),
    numero: null,
  };
}

/** Bandera del formulario: solo true debe contar como verdadero. */
const bandera = (prng) => gen.elegir(prng, [true, false, true, false, 'true', 1, 'on', null, undefined]);

/** Valor arbitrario para telefonoParaEnlace: textos con símbolos, + en varias posiciones, números y otros tipos. */
function generarTelefonoLibre(prng) {
  switch (gen.entero(prng, 0, 4)) {
    case 0:
      return gen.texto(prng, { max: 30 });
    case 1:
      return gen.elegir(prng, ['', ' ', '+', ' +', '++', '(+52) ', 'tel:', '81+']) + gen.texto(prng, { max: 20, especiales: false });
    case 2:
      return gen.elegir(prng, [gen.entero(prng, 0, 10000000000), -gen.entero(prng, 1, 1000000), 81.5, NaN, Infinity, 10n ** 12n]);
    case 3:
      return gen.elegir(prng, [null, undefined, true, false, {}, [81, 15], { telefono: '8115550101' }]);
    default:
      return `"><a href="javascript:alert(${gen.entero(prng, 0, 99)})">+${gen.entero(prng, 1000000, 9999999)}</a>`;
  }
}

// ── PROPIEDADES ────────────────────────────

// **Validates: Requirements 13.3, 13.4**
test(`${FEATURE}, Property 17: Normalización de estrellas`, () => {
  paraTodo(
    'Property 17: Normalización de estrellas',
    generarEstrellas,
    ({ valor, esperado }) => {
      const resultado = normalizarEstrellas(valor);
      assert.equal(resultado, esperado);
      assert.ok(
        resultado === null || (Number.isInteger(resultado) && resultado >= 1 && resultado <= 5),
        `resultado fuera de {null, 1..5}: ${resultado}`,
      );
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 13.6**
test(`${FEATURE}, Property 18: Promedio optimista acotado`, () => {
  paraTodo(
    'Property 18: Promedio optimista acotado',
    (prng) => {
      const estrellas = gen.entero(prng, 1, 5);
      return {
        promedio: generarPromedio(prng),
        total: generarTotal(prng),
        estrellas: gen.booleano(prng, 0.2) ? String(estrellas) : estrellas,
      };
    },
    ({ promedio, total, estrellas }) => {
      const e = Number(estrellas);
      const resultado = calcularPromedioOptimista(promedio, total, estrellas);
      assert.equal(resultado.total, total + 1);
      assert.equal(resultado.promedio, redondear2((promedio * total + e) / (total + 1)));
      const tolerancia = 0.005 + 1e-9;
      assert.ok(
        resultado.promedio >= Math.min(promedio, e) - tolerancia && resultado.promedio <= Math.max(promedio, e) + tolerancia,
        `promedio ${resultado.promedio} fuera de [min(p, e) − 0.005, max(p, e) + 0.005]`,
      );
      assert.ok(tieneCentavos(resultado.promedio), `${resultado.promedio} tiene más de 2 decimales`);
      if (total === 0) assert.equal(resultado.promedio, e);
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 4.3, 11.6, 12.7, 12.8, 12.9**
test(`${FEATURE}, Property 19: Filtros del directorio exactos`, () => {
  paraTodo(
    'Property 19: Filtros del directorio exactos',
    generarDirectorio,
    ({ entradas, filtros }) => {
      const ubicaciones = entradas.map((entrada) => entrada.ubicacion);
      const esperadas = entradas.filter((entrada) => cumpleFiltros(entrada, filtros)).map((entrada) => entrada.ubicacion);
      const resultado = filtrarDirectorio(ubicaciones, filtros);
      assert.ok(mismosObjetos(resultado, esperadas), 'no son exactamente las ubicaciones que cumplen los filtros, en el orden de entrada');
      assert.ok(mismosObjetos(filtrarDirectorio(resultado, filtros), resultado), 'aplicarlo dos veces no equivale a aplicarlo una vez');
      const visibles = entradas.filter((entrada) => cumpleFiltros(entrada)).map((entrada) => entrada.ubicacion);
      assert.ok(mismosObjetos(filtrarDirectorio(ubicaciones), visibles), 'con los filtros por defecto no devuelve todas las visibles');
      for (const { entidad, fila, ubicacion } of entradas) {
        assert.equal(ubicacion.giro, entidad === 'refaccionaria' ? 'refaccionaria' : giroEsperado(fila.tipo));
        if (entidad === 'refaccionaria') assert.equal(ubicacion.movil, false, 'una Sucursal no puede ser servicio móvil');
      }
      assert.equal(clasificarGiro('taller_mecanico'), 'taller');
      assert.equal(clasificarGiro('electrico_automotriz'), 'taller');
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 7.8, 15.2, 15.4, 15.6, 15.7**
test(`${FEATURE}, Property 20: Cotización de servicios y ruta recta`, () => {
  paraTodo(
    'Property 20: Cotización de servicios y ruta recta',
    (prng) => {
      const punto = () => (gen.booleano(prng) ? gen.coordenadaMonterrey(prng) : gen.coordenada(prng));
      return {
        fila: gen.establecimiento(prng),
        usarNormalizado: gen.booleano(prng, 0.4),
        km: gen.km(prng),
        origen: punto(),
        destino: punto(),
        destinoComoFila: gen.booleano(prng, 0.3),
        proveedores: Array.from({ length: gen.entero(prng, 1, 6) }, () => ({ fila: gen.establecimiento(prng), km: gen.km(prng) })),
      };
    },
    ({ fila, usarNormalizado, km, origen, destino, destinoComoFila, proveedores }) => {
      const establecimiento = usarNormalizado ? normalizarEstablecimiento(fila) : fila;
      const cotizacion = cotizarServicio(establecimiento, km);
      const kf = Math.round(km * 10) / 10;
      assert.equal(cotizacion.kmFacturable, kf);
      assert.equal(cotizacion.banderazo, fila.tarifa_base_servicio);
      assert.equal(cotizacion.costoPorKm, fila.costo_por_km);
      // Valor exacto en milésimas de peso (tarifas en centavos, km en décimas), redondeado al centavo con la mitad hacia arriba.
      const milesimas = Math.round(fila.tarifa_base_servicio * 100) * 10 + Math.round(fila.costo_por_km * 100) * Math.round(kf * 10);
      const totalCentavos = Math.floor((milesimas + 5) / 10);
      assert.equal(cotizacion.total, totalCentavos / 100, 'total ≠ redondear2(tarifa_base_servicio + kmFacturable × costo_por_km)');
      assert.ok(
        Math.abs(cotizacion.total - (fila.tarifa_base_servicio + kf * fila.costo_por_km)) <= 0.005 + 1e-9,
        'total a más de medio centavo de la fórmula',
      );
      assert.equal(
        Math.round(cotizacion.banderazo * 100) + Math.round(cotizacion.costoKm * 100),
        Math.round(cotizacion.total * 100),
        'banderazo + costoKm ≠ total al centavo',
      );
      assert.equal(redondear2(cotizacion.banderazo + cotizacion.costoKm), cotizacion.total);
      for (const importe of [cotizacion.banderazo, cotizacion.costoPorKm, cotizacion.costoKm, cotizacion.total]) {
        assert.ok(importe >= 0 && tieneCentavos(importe), `importe inválido: ${importe}`);
      }

      const ruta = calcularRutaRecta(origen, destinoComoFila ? { latitud: destino.lat, longitud: destino.lng } : destino);
      assert.deepEqual(ruta.puntos, [[origen.lat, origen.lng], [destino.lat, destino.lng]]);
      assert.equal(ruta.km, calcularDistanciaKm(origen.lat, origen.lng, destino.lat, destino.lng));
      assert.equal(ruta.kmFacturable, kmFacturable(ruta.km));

      // Distancia del Establecimiento al vehículo (Camino 1); sin coordenadas no hay ruta.
      if (Number.isFinite(fila.latitud) && Number.isFinite(fila.longitud)) {
        const rutaProveedor = calcularRutaRecta(establecimiento, origen);
        assert.deepEqual(rutaProveedor.puntos[0], [fila.latitud, fila.longitud]);
        assert.equal(cotizarServicio(establecimiento, rutaProveedor.km).kmFacturable, rutaProveedor.kmFacturable);
      } else {
        assert.throws(() => calcularRutaRecta(establecimiento, origen), RangeError);
      }

      const ordenadas = proveedores
        .map((proveedor) => cotizarServicio(proveedor.fila, proveedor.km))
        .sort((a, b) => a.total - b.total || a.kmFacturable - b.kmFacturable);
      for (let k = 1; k < ordenadas.length; k++) {
        const [anterior, actual] = [ordenadas[k - 1], ordenadas[k]];
        assert.ok(anterior.total <= actual.total, `posición ${k}: el total decrece`);
        if (anterior.total === actual.total) assert.ok(anterior.kmFacturable <= actual.kmFacturable, `posición ${k}: empate fuera de orden por km`);
      }
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 14.4, 14.5, 20.6**
test(`${FEATURE}, Property 21: Validación del registro de negocio`, () => {
  paraTodo(
    'Property 21: Validación del registro de negocio',
    (prng) => {
      // ~40% de los casos tienen todos los campos válidos, para verificar el payload a menudo.
      const todoValido = gen.booleano(prng, 0.4);
      const validez = Object.fromEntries(CAMPOS_REGISTRO.map((campo) => [campo, todoValido || gen.booleano(prng, 0.7)]));
      const telefono = campoTelefono(prng, validez.telefono);
      const ubicacion = campoUbicacion(prng, validez.ubicacion);
      const tarifaBase = campoTarifa(prng, validez.tarifaBase);
      const costoPorKm = campoTarifa(prng, validez.costoPorKm);
      return {
        datos: {
          nombre: campoTexto(prng, validez.nombre, { maximo: 120, obligatorio: true }),
          tipo: campoTipo(prng, validez.tipo),
          especialidades: campoTexto(prng, validez.especialidades, { maximo: 300, obligatorio: false }),
          direccion: campoTexto(prng, validez.direccion, { maximo: 250, obligatorio: true }),
          telefono: telefono.valor,
          horario: campoTexto(prng, validez.horario, { maximo: 120, obligatorio: false }),
          abierto24h: bandera(prng),
          movil: bandera(prng),
          recibePiezas: bandera(prng),
          tarifaBase: tarifaBase.valor,
          costoPorKm: costoPorKm.valor,
          lat: ubicacion.lat,
          lng: ubicacion.lng,
        },
        validez,
        esperado: { digitos: telefono.digitos, punto: ubicacion.punto, tarifaBase: tarifaBase.numero, costoPorKm: costoPorKm.numero },
        otroTelefono: generarTelefonoLibre(prng),
      };
    },
    ({ datos, validez, esperado, otroTelefono }) => {
      const resultado = validarRegistroNegocio(datos);
      const fallan = CAMPOS_REGISTRO.filter((campo) => !validez[campo]);
      assert.deepEqual(Object.keys(resultado.errores).sort(), [...fallan].sort(), 'las llaves de errores no son los campos que fallan');
      assert.equal(resultado.valido, fallan.length === 0);
      for (const mensaje of Object.values(resultado.errores)) assert.ok(typeof mensaje === 'string' && mensaje.trim() !== '');
      if (!resultado.valido) {
        assert.equal(resultado.payload, null);
      } else {
        const { payload } = resultado;
        assert.deepEqual(Object.keys(payload).sort(), [...COLUMNAS_PAYLOAD_NEGOCIO].sort());
        for (const columna of ['latitud', 'longitud', 'tarifa_base_servicio', 'costo_por_km']) {
          assert.ok(typeof payload[columna] === 'number' && Number.isFinite(payload[columna]), `${columna} no es numérica`);
        }
        assert.ok(payload.latitud === esperado.punto.lat && payload.longitud === esperado.punto.lng, 'coordenadas distintas de las capturadas');
        assert.equal(payload.tarifa_base_servicio, esperado.tarifaBase);
        assert.equal(payload.costo_por_km, esperado.costoPorKm);
        assert.match(payload.telefono, /^[0-9]{10}$/);
        assert.equal(payload.telefono, esperado.digitos);
        assert.equal(payload.nombre, datos.nombre.trim());
        assert.equal(payload.direccion, datos.direccion.trim());
        assert.equal(payload.tipo, String(datos.tipo).trim().toLowerCase());
        assert.ok(TIPOS_ESPERADOS.includes(payload.tipo));
        assert.equal(payload.especialidades, (datos.especialidades ?? '').trim() || null);
        assert.equal(payload.horario_atencion, (datos.horario ?? '').trim() || null);
        assert.equal(payload.abierto_24h, datos.abierto24h === true);
        assert.equal(payload.servicio_a_domicilio_auxilio, datos.movil === true);
        assert.equal(payload.recibe_piezas_autotech, datos.recibePiezas === true);
        assert.equal(payload.calificacion_promedio, 0);
        assert.equal(payload.total_resenas, 0);
      }
      verificarTelefonoParaEnlace(datos.telefono);
      verificarTelefonoParaEnlace(otroTelefono);
    },
    { casos: CASOS },
  );
});

// ── DATOS DEL DESCUBRIMIENTO (design.md, "Esquema descubierto en vivo"; sin consultar la base) ─

/**
 * Las 3 Sucursales en vivo con los valores de design.md: id, nombre, coordenadas, horario (tal como
 * lo resume design.md) y calificación con total. abierto_24h se deduce del horario. design.md no
 * publica teléfono ni direccion_base: quedan ausentes, como columnas que la normalización tolera.
 */
const SUCURSALES_EN_VIVO = Object.freeze([
  { id: 1, nombre_comercial: 'AutoTech Central Monterrey', latitud: 25.6714, longitud: -100.309, horario_atencion: 'Lun-Sáb 8–20', abierto_24h: false, calificacion_promedio: 4.8, total_resenas: 12, activa: true },
  { id: 2, nombre_comercial: 'Refaccionaria Express del Norte', latitud: 25.7485, longitud: -100.3015, horario_atencion: '24 h', abierto_24h: true, calificacion_promedio: 4.9, total_resenas: 38, activa: true },
  { id: 3, nombre_comercial: 'Mayorista de Autopartes Oriente', latitud: 25.654, longitud: -100.185, horario_atencion: 'Lun-Dom 7–22', abierto_24h: false, calificacion_promedio: 4.65, total_resenas: 24, activa: true },
]);

/** Columnas comunes de las filas sembradas de establecimientos_servicio. */
const filaEstablecimiento = (columnas) => ({ propietario_id: null, activo: true, created_at: '2026-10-26T03:21:14Z', ...columnas });

/**
 * Las 7 filas de establecimientos_servicio del descubrimiento con las columnas en vivo (select=*):
 * 2 taller_mecanico, 1 electrico_automotriz, 2 vulcanizadora y 2 grua, todas activas y todavía sin la
 * columna `verificado` (42703).
 * De design.md: la fila 1 completa ("El Maestro"; design.md muestra sus especialidades truncadas), el
 * tipo de cada fila, el nombre y las tarifas de las dos grúas (Grúas Económicas del Norte $380 + $20/km
 * y Titán 24/7 $450 + $22/km) con su Km_Facturable desde Coordenadas_Referencia (4.2 y 10.5 km), y que
 * las reseñas sembradas apuntan a los establecimientos 1, 4 y 6 (taller_mecanico, grua y vulcanizadora).
 * design.md no publica el resto de las filas 2 a 7 (nombres de las filas 2, 3, 6 y 7, direcciones,
 * teléfonos, horarios, banderas, calificaciones, coordenadas ni qué id tiene cada grúa): esos valores
 * son representativos, y las coordenadas de las grúas se eligieron para reproducir sus km documentados.
 */
const ESTABLECIMIENTOS_EN_VIVO = Object.freeze([
  filaEstablecimiento({
    id: 1, tipo: 'taller_mecanico', nombre: 'Taller y Auxilio Mecánico "El Maestro"',
    especialidades: 'Diagnóstico con Escáner a Domicilio, Motor', direccion: 'Av. Eloy Cavazos 1820, Guadalupe / Juárez, NL',
    latitud: 25.6495, longitud: -100.212, telefono: '8115550101', horario_atencion: 'Abierto 24 Horas',
    abierto_24h: true, servicio_a_domicilio_auxilio: true, recibe_piezas_autotech: true,
    tarifa_base_servicio: 200, costo_por_km: 12, calificacion_promedio: 4.95, total_resenas: 42,
  }),
  filaEstablecimiento({
    id: 2, tipo: 'taller_mecanico', nombre: 'Taller Mecánico Centro', especialidades: 'Frenos, Suspensión, Afinación',
    direccion: 'Monterrey, NL', latitud: 25.6182, longitud: -100.2875, telefono: '8115550102', horario_atencion: 'Lun-Sáb 9:00-19:00',
    abierto_24h: false, servicio_a_domicilio_auxilio: false, recibe_piezas_autotech: true,
    tarifa_base_servicio: 250, costo_por_km: 0, calificacion_promedio: 4.7, total_resenas: 18,
  }),
  filaEstablecimiento({
    id: 3, tipo: 'electrico_automotriz', nombre: 'Eléctrico Automotriz Norte', especialidades: 'Alternadores, Marchas, Baterías',
    direccion: 'San Nicolás de los Garza, NL', latitud: 25.6809, longitud: -100.2799, telefono: '8115550103', horario_atencion: 'Lun-Vie 8:00-18:00',
    abierto_24h: false, servicio_a_domicilio_auxilio: true, recibe_piezas_autotech: false,
    tarifa_base_servicio: 180, costo_por_km: 10, calificacion_promedio: 4.6, total_resenas: 15,
  }),
  filaEstablecimiento({
    id: 4, tipo: 'grua', nombre: 'Grúas Económicas del Norte', especialidades: 'Arrastre',
    direccion: 'San Nicolás de los Garza, NL', latitud: 25.7069, longitud: -100.2947, telefono: '8115550104', horario_atencion: 'Abierto 24 Horas',
    abierto_24h: true, servicio_a_domicilio_auxilio: true, recibe_piezas_autotech: false,
    tarifa_base_servicio: 380, costo_por_km: 20, calificacion_promedio: 4.5, total_resenas: 27,
  }),
  filaEstablecimiento({
    id: 5, tipo: 'grua', nombre: 'Titán 24/7', especialidades: 'Plataforma',
    direccion: 'Monterrey, NL', latitud: 25.7382, longitud: -100.3831, telefono: '8115550105', horario_atencion: 'Abierto 24 Horas',
    abierto_24h: true, servicio_a_domicilio_auxilio: true, recibe_piezas_autotech: false,
    tarifa_base_servicio: 450, costo_por_km: 22, calificacion_promedio: 4.85, total_resenas: 33,
  }),
  filaEstablecimiento({
    id: 6, tipo: 'vulcanizadora', nombre: 'Vulcanizadora Móvil 24 h', especialidades: 'Desponchado, Balanceo',
    direccion: 'Monterrey, NL', latitud: 25.6486, longitud: -100.3784, telefono: '8115550106', horario_atencion: 'Abierto 24 Horas',
    abierto_24h: true, servicio_a_domicilio_auxilio: true, recibe_piezas_autotech: false,
    tarifa_base_servicio: 150, costo_por_km: 8, calificacion_promedio: 4.8, total_resenas: 21,
  }),
  filaEstablecimiento({
    id: 7, tipo: 'vulcanizadora', nombre: 'Vulcanizadora en Local', especialidades: 'Reparación de llantas, Rotación',
    direccion: 'Guadalupe, NL', latitud: 25.6535, longitud: -100.2546, telefono: '8115550107', horario_atencion: 'Lun-Sáb 8:00-20:00',
    abierto_24h: false, servicio_a_domicilio_auxilio: false, recibe_piezas_autotech: false,
    tarifa_base_servicio: 90, costo_por_km: 0, calificacion_promedio: 4.4, total_resenas: 9,
  }),
]);

const filaPorId = (id) => ESTABLECIMIENTOS_EN_VIVO.find((fila) => fila.id === id);
const MAESTRO = filaPorId(1);
const GRUAS_ECONOMICAS = filaPorId(4);
const TITAN = filaPorId(5);

const CLAVES_SUCURSAL = Object.freeze([
  'entidad', 'giro', 'id', 'nombre', 'lat', 'lng', 'horario', 'abierto24h', 'movil', 'calificacion', 'totalResenas',
  'telefono', 'direccion', 'esDemo', 'visible',
].sort());
const CLAVES_ESTABLECIMIENTO = Object.freeze([
  'entidad', 'giro', 'tipo', 'id', 'nombre', 'especialidades', 'lat', 'lng', 'horario', 'abierto24h', 'movil', 'recibePiezas',
  'tarifaBase', 'costoPorKm', 'calificacion', 'totalResenas', 'telefono', 'direccion', 'esDemo', 'visible',
].sort());

const claveUbicacion = (ubicacion) => `${ubicacion.entidad}:${ubicacion.id}`;

// ── EJEMPLOS ───────────────────────────────

test('Ecosistema: cotizaciones del ejemplo de referencia (Titán 24/7 $681.00, Grúas Económicas $464.00, "El Maestro" $320.00)', () => {
  const desdeReferencia = (fila) => cotizarServicio(fila, calcularRutaRecta(PUNTO_EJEMPLO_MONTERREY, fila).km);

  // Titán 24/7: $450 + 10.5 km × $22 = $681.00 (Km_Facturable documentado desde Monterrey Centro).
  const titan = { banderazo: 450, kmFacturable: 10.5, costoPorKm: 22, costoKm: 231, total: 681 };
  assert.deepEqual(cotizarServicio(TITAN, 10.5), titan);
  assert.equal(calcularRutaRecta(PUNTO_EJEMPLO_MONTERREY, TITAN).kmFacturable, 10.5);
  assert.deepEqual(desdeReferencia(TITAN), titan);
  assert.equal(formatearMXN(desdeReferencia(TITAN).total), '$681.00');
  assert.deepEqual(cotizarServicio(normalizarEstablecimiento(TITAN), 10.5), titan, 'el Establecimiento normalizado cotiza igual');
  assert.deepEqual(cotizarServicio(TITAN, 10.46), titan, '10.46 km se cobran como 10.5');
  assert.equal(cotizarServicio(TITAN, 10.44).total, 678.8);

  // Grúas Económicas del Norte: $380 + 4.2 km × $20 = $464.00.
  const economicas = { banderazo: 380, kmFacturable: 4.2, costoPorKm: 20, costoKm: 84, total: 464 };
  assert.deepEqual(cotizarServicio(GRUAS_ECONOMICAS, 4.2), economicas);
  assert.deepEqual(desdeReferencia(GRUAS_ECONOMICAS), economicas);
  assert.equal(formatearMXN(economicas.total), '$464.00');

  // Diagnóstico "El Maestro" con sus coordenadas de design.md: $200 + 10.0 km × $12 = $320.00.
  const rutaMaestro = calcularRutaRecta(PUNTO_EJEMPLO_MONTERREY, MAESTRO);
  assert.deepEqual(rutaMaestro.puntos, [[25.6714, -100.309], [25.6495, -100.212]]);
  assert.equal(rutaMaestro.km, calcularDistanciaKm(25.6714, -100.309, 25.6495, -100.212));
  assert.equal(rutaMaestro.kmFacturable, 10);
  const maestro = cotizarServicio(MAESTRO, rutaMaestro.km);
  assert.deepEqual(maestro, { banderazo: 200, kmFacturable: 10, costoPorKm: 12, costoKm: 120, total: 320 });
  assert.equal(formatearMXN(maestro.total), '$320.00');

  // Req. 15.6: por total ascendente (y km en empate), Grúas Económicas va antes que Titán 24/7.
  const ordenadas = [{ nombre: TITAN.nombre, ...desdeReferencia(TITAN) }, { nombre: GRUAS_ECONOMICAS.nombre, ...desdeReferencia(GRUAS_ECONOMICAS) }]
    .sort((a, b) => a.total - b.total || a.kmFacturable - b.kmFacturable);
  assert.deepEqual(ordenadas.map((cotizacion) => cotizacion.nombre), ['Grúas Económicas del Norte', 'Titán 24/7']);

  // Entradas inválidas: RangeError.
  assert.deepEqual(cotizarServicio({}, 3), { banderazo: 0, kmFacturable: 3, costoPorKm: 0, costoKm: 0, total: 0 });
  for (const km of [-1, -0.01, NaN, Infinity, '10', null, undefined]) {
    assert.throws(() => cotizarServicio(TITAN, km), RangeError, `km ${String(km)}`);
  }
  for (const establecimiento of [null, undefined, 'Titán 24/7', { tarifa_base_servicio: -5, costo_por_km: 1 }, { tarifa_base_servicio: 'abc' }, { costo_por_km: NaN }]) {
    assert.throws(() => cotizarServicio(establecimiento, 1), RangeError);
  }
  for (const [origen, destino] of [[PUNTO_EJEMPLO_MONTERREY, { lat: null, lng: null }], [{ lat: 91, lng: 0 }, PUNTO_EJEMPLO_MONTERREY], [null, MAESTRO], [MAESTRO, undefined]]) {
    assert.throws(() => calcularRutaRecta(origen, destino), RangeError);
  }
});

test('Ecosistema: normalización de las 7 filas reales de establecimientos_servicio y de las 3 sucursales', () => {
  assert.deepEqual([...TIPOS_ESTABLECIMIENTO], TIPOS_ESPERADOS);
  assert.ok(Object.isFrozen(TIPOS_ESTABLECIMIENTO));

  const establecimientos = ESTABLECIMIENTOS_EN_VIVO.map(normalizarEstablecimiento);
  assert.deepEqual(establecimientos[0], {
    entidad: 'establecimiento', giro: 'taller', tipo: 'taller_mecanico', id: 1,
    nombre: 'Taller y Auxilio Mecánico "El Maestro"', especialidades: 'Diagnóstico con Escáner a Domicilio, Motor',
    lat: 25.6495, lng: -100.212, horario: 'Abierto 24 Horas', abierto24h: true, movil: true, recibePiezas: true,
    tarifaBase: 200, costoPorKm: 12, calificacion: 4.95, totalResenas: 42, telefono: '8115550101',
    direccion: 'Av. Eloy Cavazos 1820, Guadalupe / Juárez, NL', esDemo: false, visible: true,
  });
  assert.deepEqual(establecimientos.map((e) => [e.id, e.tipo, e.giro]), [
    [1, 'taller_mecanico', 'taller'], [2, 'taller_mecanico', 'taller'], [3, 'electrico_automotriz', 'taller'],
    [4, 'grua', 'grua'], [5, 'grua', 'grua'], [6, 'vulcanizadora', 'vulcanizadora'], [7, 'vulcanizadora', 'vulcanizadora'],
  ]);
  for (const [k, establecimiento] of establecimientos.entries()) {
    const fila = ESTABLECIMIENTOS_EN_VIVO[k];
    assert.deepEqual(Object.keys(establecimiento).sort(), CLAVES_ESTABLECIMIENTO);
    assert.equal(establecimiento.visible, true, 'sin la columna verificado, una fila activa es visible');
    assert.deepEqual(
      [establecimiento.nombre, establecimiento.lat, establecimiento.lng, establecimiento.movil, establecimiento.recibePiezas, establecimiento.tarifaBase, establecimiento.costoPorKm],
      [fila.nombre, fila.latitud, fila.longitud, fila.servicio_a_domicilio_auxilio, fila.recibe_piezas_autotech, fila.tarifa_base_servicio, fila.costo_por_km],
    );
    assert.deepEqual(normalizarEstablecimiento(establecimiento), establecimiento, 'normalizar dos veces no cambia el resultado');
  }
  assert.deepEqual(
    establecimientos.filter((e) => e.giro === 'grua').map((e) => [e.nombre, e.tarifaBase, e.costoPorKm]),
    [['Grúas Económicas del Norte', 380, 20], ['Titán 24/7', 450, 22]],
  );

  // Con la Migracion_Fase4: pendiente de verificación (verificado = false) o inactivo → no visible.
  assert.equal(normalizarEstablecimiento({ ...MAESTRO, verificado: false }).visible, false);
  assert.equal(normalizarEstablecimiento({ ...MAESTRO, verificado: true }).visible, true);
  assert.equal(normalizarEstablecimiento({ ...MAESTRO, activo: false }).visible, false);
  assert.equal(normalizarEstablecimiento({ ...MAESTRO, activo: false, verificado: true }).visible, false);

  const sucursales = SUCURSALES_EN_VIVO.map(normalizarSucursal);
  assert.deepEqual(sucursales[1], {
    entidad: 'refaccionaria', giro: 'refaccionaria', id: 2, nombre: 'Refaccionaria Express del Norte',
    lat: 25.7485, lng: -100.3015, horario: '24 h', abierto24h: true, movil: false,
    calificacion: 4.9, totalResenas: 38, telefono: null, direccion: null, esDemo: false, visible: true,
  });
  assert.deepEqual(
    sucursales.map((s) => [s.id, s.nombre, s.lat, s.lng, s.horario, s.abierto24h, s.calificacion, s.totalResenas]),
    [
      [1, 'AutoTech Central Monterrey', 25.6714, -100.309, 'Lun-Sáb 8–20', false, 4.8, 12],
      [2, 'Refaccionaria Express del Norte', 25.7485, -100.3015, '24 h', true, 4.9, 38],
      [3, 'Mayorista de Autopartes Oriente', 25.654, -100.185, 'Lun-Dom 7–22', false, 4.65, 24],
    ],
  );
  for (const sucursal of sucursales) {
    assert.deepEqual(Object.keys(sucursal).sort(), CLAVES_SUCURSAL);
    assert.deepEqual(normalizarSucursal(sucursal), sucursal, 'normalizar dos veces no cambia el resultado');
  }
  assert.equal(normalizarSucursal({ ...SUCURSALES_EN_VIVO[0], activa: false }).visible, false);

  // Directorio: N del Hero = 3 Sucursales + 7 Establecimientos_Visibles = 10 (Req. 4.3).
  const ubicaciones = [...sucursales, ...establecimientos];
  const claves = (filtros) => filtrarDirectorio(ubicaciones, filtros).map(claveUbicacion);
  assert.equal(filtrarDirectorio(ubicaciones).length, 10);
  assert.equal(filtrarDirectorio(ubicaciones, null).length, 10);
  assert.equal(filtrarDirectorio(ubicaciones, { giro: null }).length, 10);
  assert.deepEqual(claves({ giro: 'refaccionaria' }), ['refaccionaria:1', 'refaccionaria:2', 'refaccionaria:3']);
  assert.deepEqual(claves({ giro: 'taller' }), ['establecimiento:1', 'establecimiento:2', 'establecimiento:3']);
  assert.deepEqual(claves({ giro: 'grua' }), ['establecimiento:4', 'establecimiento:5']);
  assert.deepEqual(claves({ giro: 'vulcanizadora' }), ['establecimiento:6', 'establecimiento:7']);
  assert.deepEqual(claves({ giro: 'taller_mecanico' }), [], 'el filtro es por Giro, no por tipo');
  assert.deepEqual(claves({ solo24h: true }), ['refaccionaria:2', 'establecimiento:1', 'establecimiento:4', 'establecimiento:5', 'establecimiento:6']);
  assert.deepEqual(claves({ soloMovil: true }), ['establecimiento:1', 'establecimiento:3', 'establecimiento:4', 'establecimiento:5', 'establecimiento:6']);
  assert.deepEqual(claves({ giro: 'taller', soloMovil: true }), ['establecimiento:1', 'establecimiento:3']);
  assert.deepEqual(claves({ giro: 'vulcanizadora', solo24h: true, soloMovil: true }), ['establecimiento:6']);
  // Una Sucursal nunca cuenta como servicio móvil, aunque llegue marcada como móvil.
  assert.deepEqual(filtrarDirectorio([{ ...sucursales[1], movil: true }], { soloMovil: true }), []);
  // Un Establecimiento pendiente de verificación o inactivo sale del Directorio y del conteo.
  const conPendientes = [
    ...sucursales,
    ...ESTABLECIMIENTOS_EN_VIVO.map((fila) => normalizarEstablecimiento(fila.id === 4 ? { ...fila, verificado: false } : fila.id === 7 ? { ...fila, activo: false } : fila)),
  ];
  assert.equal(filtrarDirectorio(conPendientes).length, 8);
  assert.deepEqual(filtrarDirectorio(conPendientes, { giro: 'grua' }).map(claveUbicacion), ['establecimiento:5']);
  assert.deepEqual(filtrarDirectorio(null), []);
});

test('Ecosistema: columnas ausentes, giros, estrellas, promedio optimista y teléfono para enlace (ejemplos)', () => {
  assert.deepEqual(normalizarEstablecimiento(undefined), {
    entidad: 'establecimiento', giro: 'otro', tipo: '', id: null, nombre: '', especialidades: null, lat: null, lng: null,
    horario: null, abierto24h: false, movil: false, recibePiezas: false, tarifaBase: 0, costoPorKm: 0, calificacion: 0,
    totalResenas: 0, telefono: null, direccion: null, esDemo: false, visible: true,
  });
  assert.deepEqual(normalizarSucursal(null), {
    entidad: 'refaccionaria', giro: 'refaccionaria', id: null, nombre: '', lat: null, lng: null, horario: null, abierto24h: false,
    movil: false, calificacion: 0, totalResenas: 0, telefono: null, direccion: null, esDemo: false, visible: true,
  });
  const conTextos = normalizarEstablecimiento({
    tipo: ' GRUA ', nombre: '  Titán 24/7 ', latitud: '25.7382', longitud: '-100.3831', tarifa_base_servicio: '450.00',
    costo_por_km: '22', calificacion_promedio: '7', total_resenas: '12.9', horario_atencion: '   ', especialidades: '',
  });
  assert.deepEqual(
    [conTextos.tipo, conTextos.giro, conTextos.nombre, conTextos.lat, conTextos.lng, conTextos.tarifaBase, conTextos.costoPorKm, conTextos.calificacion, conTextos.totalResenas, conTextos.horario, conTextos.especialidades],
    ['grua', 'grua', 'Titán 24/7', 25.7382, -100.3831, 450, 22, 5, 12, null, null],
  );
  const negativos = normalizarEstablecimiento({ tipo: 'vulcanizadora', latitud: 91, longitud: 0, tarifa_base_servicio: -10, costo_por_km: 'abc', calificacion_promedio: -1, total_resenas: -3 });
  assert.deepEqual(
    [negativos.lat, negativos.lng, negativos.tarifaBase, negativos.costoPorKm, negativos.calificacion, negativos.totalResenas],
    [null, null, 0, 0, 0, 0],
  );

  for (const [tipo, giro] of [
    ['taller_mecanico', 'taller'], ['electrico_automotriz', 'taller'], ['vulcanizadora', 'vulcanizadora'], ['grua', 'grua'],
    [' GRUA ', 'grua'], ['refaccionaria', 'otro'], ['grúa', 'otro'], ['', 'otro'], [null, 'otro'], [42, 'otro'],
    ['constructor', 'otro'], ['__proto__', 'otro'], ['toString', 'otro'],
  ]) {
    assert.equal(clasificarGiro(tipo), giro, `clasificarGiro(${String(tipo)})`);
  }

  assert.deepEqual([1, 2, 3, 4, 5].map(normalizarEstrellas), [1, 2, 3, 4, 5]);
  assert.deepEqual(['1', '5', ' 4 ', '03'].map(normalizarEstrellas), [1, 5, 4, 3]);
  for (const valor of [0, 6, -1, 4.5, 2.0000001, '4.5', '4.0', '0', '6', '+3', '3e0', '', ' ', 'cinco', '★★★', NaN, Infinity, null, undefined, true, [4], { valor: 4 }]) {
    assert.equal(normalizarEstrellas(valor), null, `normalizarEstrellas(${String(valor)})`);
  }

  assert.deepEqual(calcularPromedioOptimista(4.95, 42, 5), { promedio: 4.95, total: 43 });
  assert.deepEqual(calcularPromedioOptimista(4.8, 12, 1), { promedio: 4.51, total: 13 });
  assert.deepEqual(calcularPromedioOptimista('4.65', '24', '5'), { promedio: 4.66, total: 25 });
  assert.deepEqual(calcularPromedioOptimista(0, 0, 4), { promedio: 4, total: 1 });
  assert.deepEqual(calcularPromedioOptimista(4.5, 0, 3), { promedio: 3, total: 1 }, 'sin reseñas previas el promedio previo no pesa');
  assert.deepEqual(calcularPromedioOptimista(null, undefined, 2), { promedio: 2, total: 1 });
  for (const estrellas of [0, 6, 4.5, 'x', null, undefined]) {
    assert.throws(() => calcularPromedioOptimista(4.5, 10, estrellas), RangeError);
  }

  assert.equal(telefonoParaEnlace('8115550101'), '8115550101');
  assert.equal(telefonoParaEnlace('(81) 1555-0101'), '8115550101');
  assert.equal(telefonoParaEnlace(8115550101), '8115550101');
  assert.equal(telefonoParaEnlace('+52 81 1555 0101'), '+528115550101');
  assert.equal(telefonoParaEnlace('  +1 (555) 010-0199'), '+15550100199');
  assert.equal(telefonoParaEnlace('81+1555'), '811555', 'el + que no va al inicio se descarta');
  assert.equal(telefonoParaEnlace('"><img src=x onerror=alert(81)>'), '81');
  for (const valor of ['sin teléfono', '', '   ', '+', null, undefined, {}, true, NaN]) {
    assert.equal(telefonoParaEnlace(valor), null);
  }
});

test('Ecosistema: validación del registro de negocio (payload, errores por campo y límites)', () => {
  const datosValidos = {
    nombre: '  Grúas del Valle  ', tipo: 'grua', especialidades: 'Plataforma y arrastre', direccion: 'Av. Juárez 100, Monterrey, NL',
    telefono: '(81) 1555-0199', horario: 'Abierto 24 Horas', abierto24h: true, movil: true, recibePiezas: false,
    tarifaBase: '380', costoPorKm: '20.50', lat: '25.6866', lng: '-100.3161',
  };
  assert.deepEqual(validarRegistroNegocio(datosValidos), {
    valido: true,
    errores: {},
    payload: {
      tipo: 'grua', nombre: 'Grúas del Valle', especialidades: 'Plataforma y arrastre', direccion: 'Av. Juárez 100, Monterrey, NL',
      latitud: 25.6866, longitud: -100.3161, telefono: '8115550199', horario_atencion: 'Abierto 24 Horas',
      abierto_24h: true, servicio_a_domicilio_auxilio: true, recibe_piezas_autotech: false,
      tarifa_base_servicio: 380, costo_por_km: 20.5, calificacion_promedio: 0, total_resenas: 0,
    },
  });

  const obligatorios = ['nombre', 'tipo', 'direccion', 'telefono', 'ubicacion', 'tarifaBase', 'costoPorKm'];
  for (const vacio of [{}, null, undefined]) {
    const resultado = validarRegistroNegocio(vacio);
    assert.deepEqual(Object.keys(resultado.errores).sort(), [...obligatorios].sort());
    assert.equal(resultado.valido, false);
    assert.equal(resultado.payload, null);
  }

  const errores = (cambios) => Object.keys(validarRegistroNegocio({ ...datosValidos, ...cambios }).errores);
  assert.deepEqual(errores({ nombre: 'n'.repeat(120) }), []);
  assert.deepEqual(errores({ nombre: 'n'.repeat(121) }), ['nombre']);
  assert.deepEqual(errores({ nombre: '   ' }), ['nombre']);
  assert.deepEqual(errores({ direccion: 'd'.repeat(250) }), []);
  assert.deepEqual(errores({ direccion: 'd'.repeat(251) }), ['direccion']);
  assert.deepEqual(errores({ especialidades: 'e'.repeat(300), horario: 'h'.repeat(120) }), []);
  assert.deepEqual(errores({ especialidades: 'e'.repeat(301), horario: 'h'.repeat(121) }), ['especialidades', 'horario']);
  assert.deepEqual(errores({ especialidades: '', horario: null }), []);
  assert.deepEqual(errores({ tipo: 'TALLER_MECANICO' }), []);
  assert.deepEqual(errores({ tipo: 'Grúa' }), ['tipo']);
  assert.deepEqual(errores({ tipo: 'refaccionaria' }), ['tipo']);
  for (const telefono of ['+52 81 1555 0199', '81.1555.0199', '811555019', '81155501999', '81-1555-019O']) {
    assert.deepEqual(errores({ telefono }), ['telefono'], `teléfono ${telefono}`);
  }
  assert.deepEqual(errores({ telefono: ' 81 1555 0199 ' }), []);
  assert.deepEqual(errores({ lat: '91' }), ['ubicacion']);
  assert.deepEqual(errores({ lng: '' }), ['ubicacion']);
  assert.deepEqual(errores({ tarifaBase: '-1', costoPorKm: 'abc' }), ['tarifaBase', 'costoPorKm']);
  assert.deepEqual(errores({ tarifaBase: 0, costoPorKm: '0' }), []);
  assert.deepEqual(errores({ tarifaBase: Infinity }), ['tarifaBase']);

  const sinTextosOpcionales = validarRegistroNegocio({ ...datosValidos, especialidades: '  ', horario: undefined, abierto24h: 'true' }).payload;
  assert.deepEqual(
    [sinTextosOpcionales.especialidades, sinTextosOpcionales.horario_atencion, sinTextosOpcionales.abierto_24h],
    [null, null, false],
  );
  assert.ok(Object.is(validarRegistroNegocio({ ...datosValidos, tarifaBase: '-0' }).payload.tarifa_base_servicio, 0));
});

test('Ecosistema: demostración y reputación sin inflar (es_demo, «Sin reseñas», etiqueta DEMO)', () => {
  const demo = normalizarEstablecimiento({ id: 9, tipo: 'grua', nombre: 'DEMO · Grúa', activo: true, verificado: false, es_demo: true, total_resenas: 1, calificacion_promedio: 5 });
  assert.equal(demo.visible, true, 'un demo no verificado se muestra (el servidor solo lo envía en modo demo)');
  assert.equal(demo.esDemo, true);
  assert.equal(normalizarEstablecimiento({ id: 8, tipo: 'grua', activo: true, verificado: false }).visible, false, 'real sin verificar sigue oculto');
  assert.equal(normalizarSucursal({ id: 1, es_demo: true }).esDemo, true);
  assert.equal(textoReputacion(demo), '⭐ 5.00 (1 reseña) · DEMO');
  assert.equal(textoReputacion({ calificacion: 0, totalResenas: 0 }), 'Sin reseñas');
  assert.equal(textoReputacion({ calificacion: 4.333, totalResenas: 3 }), '⭐ 4.33 (3 reseñas)');
});
