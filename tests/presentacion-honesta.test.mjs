/* ============================================
   AUTOTECH PRO — tests/presentacion-honesta.test.mjs
   Precio final con IVA, «Sin foto» y sin promesas de entrega no respaldadas.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { precioConIva, imagenDeProducto, IMAGEN_SIN_FOTO, TARIFAS, TASA_IVA } from '../logistics-core.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (relativa) => fs.readFileSync(path.join(RAIZ, relativa), 'utf8');

test('[precio] precioConIva redondea al centavo y coincide con el total del checkout de una pieza', () => {
  assert.equal(precioConIva(450), 522);
  assert.equal(precioConIva(890), 1032.4);
  assert.equal(precioConIva(0.07), 0.08);
  for (const invalido of [null, undefined, '', 'abc', -5, NaN]) assert.equal(precioConIva(invalido), 0, String(invalido));
  // Una pieza recogida en tienda: total del servidor = round(base × 1.16) al centavo = precio anunciado.
  for (const neto of [410, 680, 1250, 2190.5]) {
    const totalServidor = Math.round(Math.round(neto * 100) * (1 + TASA_IVA)) / 100;
    assert.equal(precioConIva(neto), totalServidor, `neto ${neto}`);
  }
});

test('[imagen] sin URL real se muestra «Sin foto», nunca una foto de stock', () => {
  assert.deepEqual(imagenDeProducto('https://cdn.ejemplo.mx/pieza.jpg'), { src: 'https://cdn.ejemplo.mx/pieza.jpg', tieneFoto: true });
  for (const url of [null, undefined, '', '   ', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'pieza.jpg']) {
    assert.deepEqual(imagenDeProducto(url), { src: IMAGEN_SIN_FOTO, tieneFoto: false }, String(url));
  }
  assert.match(decodeURIComponent(IMAGEN_SIN_FOTO), /Sin foto/);
});

test('[entrega] ninguna tarifa promete tiempo de llegada', () => {
  for (const [modalidad, tarifa] of Object.entries(TARIFAS)) {
    assert.deepEqual([tarifa.etaMin, tarifa.etaMax], [null, null], modalidad);
  }
});

test('[fuentes] sin fotos de stock, sin «Llegada estimada» y precio de catálogo con IVA', () => {
  for (const archivo of ['app.js', 'cart.js', 'index.html', 'logistics-ecosystem.js', 'inventory-excel.js']) {
    const fuente = leer(archivo);
    assert.doesNotMatch(fuente, /images\.unsplash\.com|via\.placeholder\.com/, archivo);
    assert.doesNotMatch(fuente, /Llegada estimada|Envío express 24h|en 25 min/, archivo);
  }
  const app = leer('app.js');
  assert.match(app, /getPrecioFormateado\(\) \{\s*return formatearMXN\(precioConIva\(this\.precio\)\);/);
  assert.match(app, /Precio final · IVA incluido/);
});
