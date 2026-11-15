// AT-CAT-10 · Lógica de interfaz de las fotos del vendedor y su efecto en el catálogo y el asesor IA (sin red).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validarArchivoFoto, validarProcedenciaFoto, rutaFotoProducto, fotosPrincipales, htmlGestorFotos, moverFoto,
  MAX_FOTOS_PRODUCTO, MAX_BYTES_FOTO, ORIGENES_FOTO,
} from '../catalogo-fotos-core.js';
import { listarCandidatosPorPieza, FUENTES_RESULTADO } from '../ai-agent-core.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (f) => readFileSync(path.join(RAIZ, f), 'utf8');
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0];
const UUID = '0b6b9f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';

test('[fotos] archivo: tipo, firma real y tamaño original', () => {
  assert.deepEqual(validarArchivoFoto({ tipo: 'image/jpeg', tamano: 5_000_000, cabecera: JPEG }), { ok: true });
  assert.match(validarArchivoFoto({ tipo: 'image/gif', tamano: 10, cabecera: JPEG }).mensaje, /JPEG, PNG o WebP/);
  assert.match(validarArchivoFoto({ tipo: 'image/png', tamano: 10, cabecera: JPEG }).mensaje, /no es una imagen válida/);
  assert.match(validarArchivoFoto({ tipo: 'image/jpeg', tamano: 16 * 1024 * 1024, cabecera: JPEG }).mensaje, /15 MB/);
  assert.equal(MAX_BYTES_FOTO, 1024 * 1024);
  assert.equal(MAX_FOTOS_PRODUCTO, 8);
});

test('[fotos] procedencia: sin opción ilustrativa, fuente obligatoria si no es propia y declaración exacta', () => {
  assert.deepEqual(Object.keys(ORIGENES_FOTO), ['propia', 'fabricante_con_permiso', 'distribuidor_autorizado']);
  assert.equal(validarProcedenciaFoto({ origen: 'ilustrativa', declaracionExacta: true }).ok, false);
  assert.match(validarProcedenciaFoto({ origen: 'propia', declaracionExacta: false }).mensaje, /ilustrativas/);
  assert.match(validarProcedenciaFoto({ origen: 'fabricante_con_permiso', fuente: ' ', declaracionExacta: true }).mensaje, /fuente/);
  assert.deepEqual(validarProcedenciaFoto({ origen: 'propia', declaracionExacta: true }), { ok: true, fuente: null });
  assert.deepEqual(validarProcedenciaFoto({ origen: 'distribuidor_autorizado', fuente: ' Kit de prensa ', declaracionExacta: true }), { ok: true, fuente: 'Kit de prensa' });
});

test('[fotos] ruta exacta del bucket y principal por orden', () => {
  assert.equal(rutaFotoProducto(1, 7, UUID, 'image/webp'), `1/7/${UUID}.webp`);
  assert.equal(rutaFotoProducto(1, 7, UUID, 'image/jpeg'), `1/7/${UUID}.jpg`);
  for (const args of [[1, 7, '../x', 'image/webp'], [1, 7, UUID, 'image/gif'], ['1', 7, UUID, 'image/png'], [1, 7.5, UUID, 'image/png']])
    assert.equal(rutaFotoProducto(...args), null, JSON.stringify(args));
  const p = fotosPrincipales([{ producto_id: 1, ruta: 'b', orden: 2 }, { producto_id: 1, ruta: 'a', orden: 0 }, { producto_id: 2, ruta: 'c', orden: 5 }, { producto_id: 'x', ruta: 'z' }]);
  assert.deepEqual([...p.entries()].map(([k, v]) => [k, v.ruta]), [[1, 'a'], [2, 'c']]);
  assert.deepEqual(moverFoto(['a', 'b', 'c'], 'c', -1), ['a', 'c', 'b']);
  assert.deepEqual(moverFoto(['a', 'b'], 'a', -1), ['a', 'b']);
});

test('[fotos] gestor: estados, principal, motivo de rechazo y escape de HTML', () => {
  const html = htmlGestorFotos({ nombre: '<b>x</b>', urls: new Map([['r1', 'https://s.example/r1']]), fotos: [
    { id: '1', ruta: 'r1', estado: 'aprobada', orden: 0, origen: 'propia' },
    { id: '2', ruta: 'r2', estado: 'pendiente', orden: 1, origen: 'fabricante_con_permiso', fuente: 'Kit <script>' },
    { id: '3', ruta: 'r3', estado: 'rechazada', orden: 0, origen: 'propia', motivo_rechazo: 'Borrosa' }] });
  assert.match(html, /Principal/);
  assert.match(html, /Pendiente de revisión/);
  assert.match(html, /Aprobada · visible en el catálogo/);
  assert.match(html, /Motivo: Borrosa/);
  assert.match(html, /Puedes agregar 6 más/);
  assert.doesNotMatch(html, /<script>|<b>x<\/b>/);
  assert.match(htmlGestorFotos({ fotos: [] }), /El catálogo muestra «Sin foto»/);
});

test('[fotos] catálogo: tarjeta con foto aprobada lleva sello; sin foto conserva «Sin foto»', () => {
  const app = leer('app.js');
  assert.match(app, /imagenDeProducto\(data\.foto_vendedor_url \|\| data\.imagen_url\)/);
  assert.match(app, /foto-vendedor-sello">Foto del vendedor/);
  assert.match(app, /adjuntarFotosAprobadas\(filas\)/);
  const modulo = leer('catalogo-fotos.js');
  // El catálogo solo consulta filas públicas (aprobadas por RLS) y URL firmadas; nunca URL públicas del bucket.
  assert.doesNotMatch(modulo, /getPublicUrl/);
  assert.match(modulo, /from\('producto_fotos'\)\.select\('producto_id,ruta,orden'\)/);
  assert.match(modulo, /if \(error\) \{ await almacen\(\)\.remove\(\[ruta\]\); throw error; \}/, 'registro rechazado no deja huérfano');
});

test('[fotos] índice: pestaña de revisión oculta por defecto y permiso revisar_catalogo otorgable', () => {
  const html = leer('index.html');
  assert.match(html, /id="erp-tab-btn-fotos" aria-pressed="false" class="erp-tab hidden"/);
  assert.match(html, /<option value="revisar_catalogo">Revisar fotos del catálogo<\/option>/);
  assert.match(html, /Nadie puede aprobar una foto que subió/);
});

test('[IA] distingue la foto aprobada del vendedor y no describe piezas sin foto', () => {
  const fila = (id, extra = {}) => ({ id, nombre: `Balatas ${id}`, numero_parte: `B-${id}`, sku: `B-${id}`, precio: 500, precio_venta_publico: 500,
    stock: 3, stock_actual: 3, refaccionaria_id: 1, marca_vehiculo: 'Nissan Versa', modelo_ano: '2015-2023', categoria_id: 1, activo: true, ...extra });
  const piezas = listarCandidatosPorPieza({ filas: [fila(1, { foto_vendedor_url: 'https://s.example/firmada' }), fila(2)],
    sucursales: [{ id: 1, nombre_comercial: 'S1', latitud: 25.6, longitud: -100.3, activa: true }], destino: null, modalidad: 'recoger_tienda', filtros: { query: 'balatas' } });
  const porNombre = Object.fromEntries(piezas.map((p) => [p.nombre, p.fotoVendedorAprobada]));
  assert.deepEqual(porNombre, { 'Balatas 1': true, 'Balatas 2': false });
  assert.doesNotMatch(JSON.stringify(piezas), /s\.example/, 'la URL firmada no se manda al modelo');
  assert.match(FUENTES_RESULTADO.foto, /revisada por AutoTech; sin ella no describas cómo luce la pieza/);
});
