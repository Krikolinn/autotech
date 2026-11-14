/* ============================================
   AUTOTECH PRO — tests/presentacion-honesta.test.mjs
   Precio final con IVA, «Sin foto» y sin promesas de entrega no respaldadas.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { precioConIva, imagenDeProducto, vehiculoIndicadoPorVendedor, IMAGEN_SIN_FOTO, TARIFAS, TASA_IVA } from '../logistics-core.js';
import { analizarFuenteJS } from './helpers/generadores.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (relativa) => fs.readFileSync(path.join(RAIZ, relativa), 'utf8');

test('[presentación] sin promesas de disponibilidad, inmediatez, notificaciones o autonomía', () => {
  for (const archivo of ['index.html', 'cart.js', 'app.js']) {
    const fuente = leer(archivo);
    const contenido = archivo.endsWith('.html') ? fuente.replace(/<!--[\s\S]*?-->/g, '')
      : analizarFuenteJS(fuente).codigo;
    assert.doesNotMatch(contenido, /tiempo real|24\/7|al instante|Te avisaremos|Autónomo/i, archivo);
  }
});

test('[presentación] catálogo, auxilio y pedido describen lo disponible', () => {
  const html = leer('index.html');
  for (const texto of ['Catálogo de refacciones', 'Precios y existencias publicados por cada refaccionaria.',
    'Encuentra refacciones, compara precios entre refaccionarias y contacta talleres y servicios de auxilio vial.', 'Auxilio Vial', 'Inventario publicado',
    'Existencias publicadas por cada refaccionaria', 'Negocios en el mapa', 'Puntos en el mapa',
    'Pide cotizaciones a prestadores cercanos: cada uno declara su precio, alcance y tiempo estimado.']) {
    assert.ok(html.includes(texto), texto);
  }
  assert.match(leer('cart.js'), /Pedido #\$\{data\.pedido_id\} registrado por \$\{formatearMXN\(Number\(data\.resumen\.total\)\)\}\. Consulta su estado en Mi cuenta → Pedidos\./);
});

test('[presentación] insignia usa el conteo sin prometer actividad y tiene respaldo sin número', async () => {
  const fuente = leer('app.js').match(/async function actualizarInsigniaRed\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(fuente);
  for (const n of [0, 7, null, undefined, NaN, -1]) {
    const texto = { textContent: '' };
    const animados = [];
    const ejecutar = new Function('window', 'document', 'animarContador', `${fuente}; return actualizarInsigniaRed();`);
    await ejecutar({ LogisticsModule: { contarRedEnVivo: async () => n } }, {
      getElementById: id => id === 'hero-badge-red' ? { querySelector: () => texto } : {},
    }, (_elemento, valor) => animados.push(valor));
    const valido = Number.isInteger(n) && n >= 0;
    assert.equal(texto.textContent, valido ? `Ver ${n} negocios en el mapa` : 'Ver negocios en el mapa');
    assert.deepEqual(animados, valido ? [n] : []);
  }
  const texto = { textContent: '' };
  await new Function('window', 'document', `${fuente}; return actualizarInsigniaRed();`)({
    LogisticsModule: { contarRedEnVivo: async () => { throw new Error('sin conteo'); } },
  }, { getElementById: () => ({ querySelector: () => texto }) });
  assert.equal(texto.textContent, 'Ver negocios en el mapa');
});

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
  // Bancos de fotos genéricas (el seed base usaba Unsplash): nunca se presentan como la pieza exacta.
  for (const url of ['https://images.unsplash.com/photo-1.jpg', 'https://www.pexels.com/x.jpg', 'https://cdn.pixabay.com/y.png',
    'https://picsum.photos/400', 'https://via.placeholder.com/300'])
    assert.deepEqual(imagenDeProducto(url), { src: IMAGEN_SIN_FOTO, tieneFoto: false }, url);
  assert.equal(imagenDeProducto('https://unsplash.com.tienda.mx/pieza.jpg').tieneFoto, true, 'solo el host exacto o sus subdominios');
});

test('[compatibilidad] los valores por defecto de la base no se presentan como vehículo indicado', () => {
  assert.equal(vehiculoIndicadoPorVendedor({ marca_vehiculo: 'Universal', anos_compatible: '2015-2025' }), '');
  assert.equal(vehiculoIndicadoPorVendedor({ marca_vehiculo: 'universal ', modelo_ano: '2015-2025' }), '');
  assert.equal(vehiculoIndicadoPorVendedor({ marca_vehiculo: 'Nissan', modelo_ano: '2015-2025' }), 'Nissan');
  assert.equal(vehiculoIndicadoPorVendedor({ marca_vehiculo: 'Nissan', modelo_vehiculo: 'Versa', modelo_ano: '2015-2020' }), 'Nissan · Versa · 2015-2020');
  assert.equal(vehiculoIndicadoPorVendedor({}), '');
  assert.equal(vehiculoIndicadoPorVendedor({ marca_vehiculo: 42 }), '');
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

test('[presentación] solicitar alta no promete publicación ni permisos y desaconseja datos sensibles', () => {
  const html = leer('index.html');
  for (const texto of ['¿Vendes refacciones u ofreces servicios? Solicita el alta de tu negocio', 'Mi negocio en AutoTech',
    'Enviar la solicitud no publica tu negocio ni te da permisos.', 'No adjuntes documentos ni datos personales sensibles por aquí; te contactaremos.',
    'Sigues pudiendo comprar y pedir auxilio.', 'Guardar borrador', 'Enviar a revisión', 'Mis solicitudes', 'Nueva solicitud']) assert.ok(html.includes(texto), texto);
  assert.doesNotMatch(html + leer('logistics-ecosystem.js'), /¡Negocio registrado!|Aparecerás en el mapa al verificarte/);
  const core = leer('alta-comercial-core.js');
  assert.ok(core.includes('El alta comercial estará disponible cuando AutoTech habilite este módulo.'));
  assert.doesNotMatch(core, /Negocio verificado|Negocio certificado/);
});
