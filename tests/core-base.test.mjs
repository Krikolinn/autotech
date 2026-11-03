/* ============================================
   AUTOTECH PRO — tests/core-base.test.mjs
   Núcleo logístico, base (tarea 2.1): Properties 1–6, ejemplos y pureza
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  escapeHTML,
  argumentoInline,
  formatearMXN,
  redondearMoneda,
  claveParte,
  stockEfectivo,
  precioEfectivo,
  STOCK_REFERENCIA_BARRA,
  nivelStock,
  calcularEstadisticasCatalogo,
} from '../logistics-core.js';
import { paraTodo, gen, decodificar, analizarFuenteJS } from './helpers/generadores.mjs';

const FEATURE = 'Feature: fase4-logistica-ecosistema-ui-v2';
const CASOS = 200;

// ── GENERADORES PROPIOS DE ESTAS PROPIEDADES ─

/**
 * Valor de una columna numérica junto con el número finito que representa
 * (null si no representa ninguno): números, cadenas numéricas, vacíos y basura.
 */
function valorNumerico(prng) {
  switch (gen.entero(prng, 0, 9)) {
    case 0:
    case 1:
    case 2: {
      const numero = gen.entero(prng, -20, 500);
      return { valor: numero, numero };
    }
    case 3: {
      const numero = gen.entero(prng, 0, 999999) / 100;
      return { valor: numero, numero };
    }
    case 4: {
      const numero = gen.entero(prng, -500, 500000) / 100;
      return { valor: gen.elegir(prng, [String(numero), ` ${numero} `]), numero };
    }
    case 5:
      return { valor: gen.elegir(prng, [null, undefined]), numero: null };
    case 6:
      return { valor: gen.elegir(prng, [NaN, Infinity, -Infinity]), numero: null };
    case 7:
      return { valor: gen.elegir(prng, ['', '   ', 'abc', '12abc', 'NaN', 'Infinity']), numero: null };
    case 8:
      return { valor: gen.elegir(prng, [true, false, {}, []]), numero: null };
    default:
      return { valor: 0, numero: 0 };
  }
}

/**
 * Valor de numero_parte o sku junto con su forma normalizada esperada
 * (sin espacios en los extremos y en mayúsculas; '' si está vacío).
 */
function valorCodigo(prng) {
  const relleno = () => gen.elegir(prng, ['', ' ', '  ', '\t', '\n ', '\u00a0']);
  switch (gen.entero(prng, 0, 6)) {
    case 0:
      return { valor: gen.elegir(prng, [null, undefined]), normalizado: '' };
    case 1:
      return { valor: gen.elegir(prng, ['', '   ', '\t\n ']), normalizado: '' };
    case 2: {
      const numero = gen.entero(prng, 1, 99999);
      return { valor: numero, normalizado: String(numero) };
    }
    case 3:
    case 4: {
      const codigo = gen.elegir(prng, ['bal-001-cer', 'BAT-LTH-500', 'Buj-Ngk-7092', 'bal-001-cer-n']);
      return { valor: relleno() + codigo + relleno(), normalizado: codigo.toUpperCase() };
    }
    default: {
      const nucleo = gen.texto(prng, { max: 16 }).trim();
      return { valor: relleno() + nucleo + relleno(), normalizado: nucleo.toUpperCase() };
    }
  }
}

/** Clave_Parte calculada de forma independiente a partir de la definición del glosario. */
function claveEsperada(fila) {
  const normalizar = (valor) => (valor === null || valor === undefined ? '' : String(valor).trim().toUpperCase());
  return normalizar(fila.numero_parte) || normalizar(fila.sku);
}

// ── PROPIEDADES ────────────────────────────

// **Validates: Requirements 9.1**
test(`${FEATURE}, Property 1: Normalización de filas`, () => {
  paraTodo(
    'Property 1: Normalización de filas',
    (prng) => ({
      numeroParte: valorCodigo(prng),
      sku: valorCodigo(prng),
      stockActual: valorNumerico(prng),
      stock: valorNumerico(prng),
      precioVentaPublico: valorNumerico(prng),
      precio: valorNumerico(prng),
    }),
    ({ numeroParte, sku, stockActual, stock, precioVentaPublico, precio }) => {
      const fila = {
        numero_parte: numeroParte.valor,
        sku: sku.valor,
        stock_actual: stockActual.valor,
        stock: stock.valor,
        precio_venta_publico: precioVentaPublico.valor,
        precio: precio.valor,
      };
      const clave = numeroParte.normalizado || sku.normalizado;
      assert.equal(claveParte(fila), clave);
      assert.equal(claveParte({ numero_parte: clave }), clave, 'claveParte debe ser idempotente');
      assert.equal(stockEfectivo(fila), stockActual.numero ?? stock.numero ?? 0);
      const precioEsperado = precioVentaPublico.numero > 0
        ? precioVentaPublico.numero
        : precio.numero > 0 ? precio.numero : 0;
      assert.equal(precioEfectivo(fila), precioEsperado);
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 20.1, 20.2**
test(`${FEATURE}, Property 2: escapeHTML neutraliza y es reversible`, () => {
  paraTodo(
    'Property 2: escapeHTML neutraliza y es reversible',
    (prng) => (gen.booleano(prng, 0.05) ? gen.elegir(prng, [null, undefined]) : gen.texto(prng, { max: 60 })),
    (texto) => {
      const escapado = escapeHTML(texto);
      if (texto === null || texto === undefined) {
        assert.equal(escapado, '');
        return;
      }
      assert.doesNotMatch(escapado, /[<>"']/);
      assert.doesNotMatch(escapado, /&(?!(?:amp|lt|gt|quot|#39);)/, 'cada & debe iniciar una de las 5 entidades');
      assert.equal(decodificar(escapado), texto);
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 20.3**
test(`${FEATURE}, Property 3: argumentoInline es reversible`, () => {
  paraTodo(
    'Property 3: argumentoInline es reversible',
    (prng) => {
      switch (gen.entero(prng, 0, 5)) {
        case 0: return gen.entero(prng, -1000000, 1000000);
        case 1: return gen.decimal(prng, -1e6, 1e6);
        case 2: return gen.elegir(prng, [0, 1.005, 1e21, -1e-7, Number.MAX_SAFE_INTEGER, Number.MIN_VALUE, -Number.MAX_VALUE]);
        default: return gen.texto(prng, { max: 50 });
      }
    },
    (valor) => {
      const argumento = argumentoInline(valor);
      assert.doesNotMatch(argumento, /["'<>]/);
      assert.ok(JSON.parse(decodificar(argumento)) === valor, `JSON.parse(decodificar(${argumento})) difiere del valor`);
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 5.9**
test(`${FEATURE}, Property 4: Formato MXN reversible`, () => {
  paraTodo(
    'Property 4: Formato MXN reversible',
    (prng) => {
      switch (gen.entero(prng, 0, 4)) {
        case 0: return gen.entero(prng, 0, 10000000);
        case 1: return gen.entero(prng, 0, 1000000000) / 100;
        case 2: return gen.decimal(prng, 0, 10000000);
        case 3: return gen.entero(prng, 0, 9999999) / 1000 + gen.elegir(prng, [0, 0.0005]);
        default: return gen.elegir(prng, [0, 0.005, 0.015, 1.005, 2.675, 999.995, 1234.5, 9999999.995, 10000000]);
      }
    },
    (importe) => {
      const texto = formatearMXN(importe);
      assert.match(texto, /^\$\d{1,3}(?:,\d{3})*\.\d{2}$/);
      assert.equal(Number(texto.slice(1).replaceAll(',', '')), redondearMoneda(importe));
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 4.5**
test(`${FEATURE}, Property 5: Estadísticas del catálogo`, () => {
  paraTodo(
    'Property 5: Estadísticas del catálogo',
    (prng) => {
      const filas = gen.filasProducto(prng, gen.sucursales(prng));
      const duplicadas = Array.from({ length: gen.entero(prng, 0, 10) }, () => gen.elegir(prng, filas));
      return { filas, permutadas: gen.barajar(prng, [...filas, ...duplicadas]) };
    },
    ({ filas, permutadas }) => {
      const claves = new Set(filas.map(claveEsperada).filter(Boolean));
      const marcas = new Set(
        filas
          .map((fila) => (fila.marca_vehiculo == null ? '' : String(fila.marca_vehiculo).trim().split(/\s+/)[0].toLowerCase()))
          .filter(Boolean),
      );
      const esperado = { totalProductos: claves.size, totalMarcas: marcas.size };
      assert.deepEqual(calcularEstadisticasCatalogo(filas), esperado);
      assert.deepEqual(calcularEstadisticasCatalogo(permutadas), esperado, 'permutar o duplicar filas no cambia las cifras');
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 5.4, 5.5**
test(`${FEATURE}, Property 6: Nivel de stock`, () => {
  paraTodo(
    'Property 6: Nivel de stock',
    (prng) => {
      const stock = gen.booleano(prng) ? gen.entero(prng, -5, 12) : gen.entero(prng, -1000, 1000);
      return { stock, mayor: stock + gen.entero(prng, 0, 30) };
    },
    ({ stock, mayor }) => {
      const { nivel, fraccion } = nivelStock(stock);
      const nivelEsperado = stock <= 0 ? 'agotado' : stock <= 3 ? 'bajo' : stock <= 8 ? 'medio' : 'alto';
      assert.equal(nivel, nivelEsperado);
      assert.ok(fraccion >= 0 && fraccion <= 1, `fraccion fuera de [0, 1]: ${fraccion}`);
      assert.equal(fraccion === 0, stock <= 0, 'fraccion es 0 solo cuando stock ≤ 0');
      assert.ok(nivelStock(mayor).fraccion >= fraccion, 'fraccion no decrece cuando el stock crece');
    },
    { casos: CASOS },
  );
});

// ── EJEMPLOS ───────────────────────────────

test('Núcleo logístico (base): ejemplos concretos', () => {
  assert.equal(
    escapeHTML(`<a href="x">O'Reilly & Hijos</a>`),
    '&lt;a href=&quot;x&quot;&gt;O&#39;Reilly &amp; Hijos&lt;/a&gt;',
  );
  assert.equal(escapeHTML(null), '');
  assert.equal(escapeHTML(undefined), '');
  assert.equal(escapeHTML(0), '0');

  assert.equal(argumentoInline("Balatas 'Pro' <ABC>"), '&quot;Balatas &#39;Pro&#39; &lt;ABC&gt;&quot;');
  assert.equal(argumentoInline(42), '42');
  assert.equal(argumentoInline(undefined), 'null');

  assert.equal(formatearMXN(1234.5), '$1,234.50');
  assert.equal(formatearMXN(0), '$0.00');
  assert.equal(formatearMXN(788.8), '$788.80');
  assert.equal(formatearMXN(10000000), '$10,000,000.00');
  assert.equal(formatearMXN(1.005), '$1.01');
  assert.equal(formatearMXN(-0), '$0.00');
  assert.equal(formatearMXN(NaN), '$0.00');

  assert.equal(redondearMoneda(1.005), 1.01);
  assert.equal(redondearMoneda(0.1 + 0.2), 0.3);
  assert.equal(redondearMoneda(680 + 108.8), 788.8);
  assert.ok(Object.is(redondearMoneda(-0.001), 0));

  assert.equal(claveParte({ numero_parte: '  bal-001-cer ', sku: 'BAL-001-CER-N' }), 'BAL-001-CER');
  assert.equal(claveParte({ numero_parte: '   ', sku: ' buj-ngk-7092-o ' }), 'BUJ-NGK-7092-O');
  assert.equal(claveParte({}), '');
  assert.equal(claveParte(null), '');

  assert.equal(stockEfectivo({ stock_actual: 0, stock: 7 }), 0);
  assert.equal(stockEfectivo({ stock_actual: null, stock: 7 }), 7);
  assert.equal(stockEfectivo({}), 0);
  assert.equal(precioEfectivo({ precio_venta_publico: 680, precio: 720 }), 680);
  assert.equal(precioEfectivo({ precio_venta_publico: 0, precio: 450 }), 450);
  assert.equal(precioEfectivo({ precio_venta_publico: null, precio: -5 }), 0);

  assert.equal(STOCK_REFERENCIA_BARRA, 20);
  assert.deepEqual(nivelStock(0), { nivel: 'agotado', fraccion: 0 });
  assert.deepEqual(nivelStock(1), { nivel: 'bajo', fraccion: 0.08 });
  assert.deepEqual(nivelStock(3), { nivel: 'bajo', fraccion: 0.15 });
  assert.deepEqual(nivelStock(4), { nivel: 'medio', fraccion: 0.2 });
  assert.deepEqual(nivelStock(8), { nivel: 'medio', fraccion: 0.4 });
  assert.deepEqual(nivelStock(9), { nivel: 'alto', fraccion: 0.45 });
  assert.deepEqual(nivelStock(40), { nivel: 'alto', fraccion: 1 });

  // Las tres piezas que en vivo existen en dos sucursales cuentan una vez cada una.
  const filas = [
    { numero_parte: 'BAL-001-CER', sku: 'BAL-001-CER', marca_vehiculo: 'Nissan Versa' },
    { numero_parte: 'BAL-001-CER', sku: 'BAL-001-CER-N', marca_vehiculo: 'Nissan Versa' },
    { numero_parte: 'BAT-LTH-500', sku: 'BAT-LTH-500', marca_vehiculo: 'Universal' },
    { numero_parte: 'bat-lth-500 ', sku: 'BAT-LTH-500-O', marca_vehiculo: 'universal' },
    { numero_parte: 'BUJ-NGK-7092', sku: 'BUJ-NGK-7092-O', marca_vehiculo: 'nissan Sentra' },
    { numero_parte: '', sku: '', marca_vehiculo: '' },
  ];
  assert.deepEqual(calcularEstadisticasCatalogo(filas), { totalProductos: 3, totalMarcas: 2 });
  assert.deepEqual(calcularEstadisticasCatalogo([]), { totalProductos: 0, totalMarcas: 0 });
  assert.deepEqual(calcularEstadisticasCatalogo(null), { totalProductos: 0, totalMarcas: 0 });
});

// ── PUREZA DEL NÚCLEO ──────────────────────

test('Núcleo logístico: logistics-core.js es puro (sin import, window, document ni supabase)', () => {
  const fuente = readFileSync(new URL('../logistics-core.js', import.meta.url), 'utf8');
  // Se analiza el código sin comentarios: la documentación puede mencionar estas palabras.
  const { codigo } = analizarFuenteJS(fuente);
  const prohibidos = [
    ['import', /\bimport\b/],
    ['window', /\bwindow\b/],
    ['document', /\bdocument\b/],
    ['supabase', /supabase/i],
  ];
  const encontrados = prohibidos.filter(([, patron]) => patron.test(codigo)).map(([nombre]) => nombre);
  assert.deepEqual(encontrados, [], `logistics-core.js usa: ${encontrados.join(', ')}`);
  assert.match(codigo, /\bexport\s+function\s+escapeHTML\b/, 'el análisis no encontró los exports del núcleo');
});
