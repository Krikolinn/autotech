import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  normalizarMembresias, elegirNegocioActivo, puedeAdministrar, movimientoPorAjuste,
} from '../erp-negocio-core.js';

const fila = (id, nombre, extras = {}) => ({
  usuario_id: 'yo', activo: true, refaccionaria_id: id, rol_negocio: 'empleado',
  refaccionarias: { nombre_comercial: nombre }, ...extras,
});

test('membresías: descarta inactivas y ajenas (incluidos compañeros del admin), ordena sin mutar', () => {
  const filas = [fila(2, 'Zeta'), fila(3, 'Inactiva', { activo: false }),
    fila(4, 'Compañero', { usuario_id: 'otro', rol_negocio: 'admin' }),
    fila(1, 'Álamo', { rol_negocio: 'admin' })];
  assert.deepEqual(normalizarMembresias(filas, 'yo'), [
    { refaccionariaId: 1, rolNegocio: 'admin', nombre: 'Álamo' },
    { refaccionariaId: 2, rolNegocio: 'empleado', nombre: 'Zeta' },
  ]);
  assert.equal(filas[0].refaccionaria_id, 2);
  assert.deepEqual(normalizarMembresias(null, 'yo'), []);
  assert.deepEqual(normalizarMembresias(filas, null), []);
  assert.deepEqual(normalizarMembresias([fila(5, '', { refaccionarias: null })], 'yo'), [
    { refaccionariaId: 5, rolNegocio: 'empleado', nombre: '' },
  ]);
});

test('negocio activo: conserva guardado, admite ID de localStorage y recupera primero o null', () => {
  const negocios = normalizarMembresias([fila(2, 'Zeta'), fila(1, 'Álamo')], 'yo');
  assert.equal(elegirNegocioActivo(negocios, '2'), negocios[1]);
  assert.equal(elegirNegocioActivo(negocios, 2), negocios[1]);
  assert.equal(elegirNegocioActivo(negocios, 'inválido'), negocios[0]);
  assert.equal(elegirNegocioActivo(negocios, null), negocios[0]);
  assert.equal(elegirNegocioActivo([], '2'), null);
});

test('administración: solo rol de negocio admin', () => {
  assert.equal(puedeAdministrar({ rolNegocio: 'admin' }), true);
  for (const negocio of [null, undefined, {}, { rolNegocio: 'empleado' }, { rolNegocio: 'superadmin' }]) {
    assert.equal(puedeAdministrar(negocio), false);
  }
});

for (const [stockNuevo, tipo, cantidad] of [[15, 'entrada_ajuste', 5], [0, 'salida_ajuste', 10]]) {
  test(`ajuste ${tipo}: diferencia positiva y datos de auditoría`, () => {
    assert.deepEqual(movimientoPorAjuste({
      productoId: 7, stockAnterior: 10, stockNuevo, usuarioId: 'yo', precioUnitario: 120,
    }), {
      producto_id: 7, tipo_movimiento: tipo, cantidad, usuario_id: 'yo',
      precio_unitario: 120, notas: 'Ajuste manual desde ERP',
    });
  });
}

test('ajuste sin cambio: no genera movimiento', () => {
  assert.equal(movimientoPorAjuste({ stockAnterior: 10, stockNuevo: 10 }), null);
  assert.equal(movimientoPorAjuste({ stockAnterior: '10', stockNuevo: 10 }), null);
});

const fuente = readFileSync(new URL('../inventory-excel.js', import.meta.url), 'utf8');
// Cada cadena de Supabase termina en punto y coma; los payloads son objetos en línea.
const cadenas = [...fuente.matchAll(/\.from\('(productos|lotes_importacion_excel)'\)([^;]+);/g)];

test('contrato: todas las altas de productos y lotes incluyen negocio explícito', () => {
  const altas = cadenas.filter(([, , cadena]) => /\.insert\(/.test(cadena));
  assert.equal(altas.filter(([ , tabla]) => tabla === 'productos').length, 1);
  assert.equal(altas.filter(([ , tabla]) => tabla === 'lotes_importacion_excel').length, 0);
  for (const [consulta, tabla] of altas) {
    assert.match(consulta, /\.insert\(\[\{\s*refaccionaria_id:\s*negocioActivo\s*,/, tabla);
  }
});

test('contrato: cada lectura, update y delete de productos filtra por negocio', () => {
  const productos = cadenas.filter(([, tabla, cadena]) => tabla === 'productos' && !/\.insert\(/.test(cadena));
  assert.equal(productos.filter(([, , cadena]) => /^\s*\.select\(/.test(cadena)).length, 2);
  assert.equal(productos.filter(([, , cadena]) => /\.update\(/.test(cadena)).length, 2);
  for (const [consulta] of productos) {
    assert.match(consulta, /\.eq\('refaccionaria_id',\s*negocioActivo\)/);
    if (/\.(?:update|delete)\(/.test(consulta)) assert.match(consulta, /\.eq\('id',/);
  }
});

test('contrato: los costos de las dos vistas se limitan a los productos cargados', () => {
  const costos = [...fuente.matchAll(/\.from\('productos_costos'\)\s*\.select\([^;]+;/g)];
  assert.equal(costos.length, 2);
  for (const [consulta] of costos) assert.match(consulta, /\.in\('producto_id',\s*productIds\)/);
});
