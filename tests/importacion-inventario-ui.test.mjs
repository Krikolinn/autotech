import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as excel from '../inventory-excel-core.js';
import { escapeHTML } from '../logistics-core.js';

const informe = (extras = {}) => ({ ok: true, modo: 'validar', lote_id: null, es_demo: false,
  semantica_stock: 'Cantidad = existencia física total; disponible = físico menos reservas activas.',
  totales: { filas: 1, nuevas: 1, actualizadas: 0, sin_cambios: 0, errores: 0 }, errores: [],
  cambios: [{ fila: 7, sku: 'ABC', accion: 'nueva', stock_antes: 0, stock_despues: 5, precio_antes: null, precio_despues: 100 }], ...extras });
const archivo = () => [{ SKU: ' abc ', Nombre: ' Pieza ', Cantidad: 5, Precio_Compra_Mayorista: 50, Precio_Venta_Publico: 100, __rowNum__: 6 }];
const fuente = readFileSync(new URL('../inventory-excel.js', import.meta.url), 'utf8');
const inicio = fuente.indexOf('function renderPreview()');
const fin = fuente.indexOf('// Product CRUD', inicio);
function navegador() {
  const nodos = new Map(), llamadas = [], avisos = [], descargas = [], urls = [];
  const nodo = id => {
    if (!nodos.has(id)) nodos.set(id, { innerHTML: '', value: '' });
    return nodos.get(id);
  };
  let responder = async (rpc, args) => ({ data: informe({ modo: args.p_modo, lote_id: args.p_modo === 'aplicar' ? 34 : null }), error: null });
  const contexto = {
    ...excel, escapeHTML, console, Blob,
    currentUser: { id: 'empleado' }, currentRole: 'empleado',
    requerirNegocioERP() { return contexto.negocio; }, negocio: 1,
    supabaseClient: { async rpc(rpc, args) { llamadas.push([rpc, structuredClone(args)]); return responder(rpc, args); } },
    showToast: (...args) => avisos.push(args),
    document: { getElementById: nodo, body: { appendChild() {} }, createElement() {
      const enlace = { click() { descargas.push({ href: enlace.href, download: enlace.download }); }, remove() {} }; return enlace;
    } },
    URL: { createObjectURL(blob) { urls.push(blob); return 'blob:informe'; }, revokeObjectURL(url) { urls.push(url); } },
    setTimeout(fn) { fn(); }, window: {},
    async loadDashboard() {}, async loadInventoryTable() {},
  };
  runInNewContext(`let previewData=[], informeImportacion=null, importacionEnCurso=false, consultaImportacion=0, escriturasERP=0;\n` +
    fuente.slice(inicio, fin).replace(/^export /gm, '') +
    '\nglobalThis.api = { processExcelData, confirmarImportacion, cancelarImportacion, descargarInformeImportacion };', contexto);
  return { ...contexto.api, contexto, llamadas, avisos, nodo, urls, descargas, responder(fn) { responder = fn; } };
}

function pendiente() {
  let resolver;
  return { promesa: new Promise(r => { resolver = r; }), resolver: v => resolver(v) };
}

test('EXCEL preview: normaliza sin sumar stock; conserva fila real y ceros; inválidos llegan al servidor', () => {
  const original = archivo(); const f = excel.normalizarFilasExcel(original)[0];
  assert.equal(f.fila, 7); assert.equal(f.sku, 'ABC'); assert.equal(f.nombre, 'Pieza'); assert.equal(f.cantidad, 5);
  assert.equal(f.categoria_id, 1); assert.equal(original[0].SKU, ' abc ');
  for (const v of ['', '  ', undefined, null, true, Infinity, NaN, 'abc']) {
    const r = excel.normalizarFilasExcel([{ Cantidad: v, Precio_Compra_Mayorista: v, Precio_Venta_Publico: v }])[0];
    assert.equal(r.cantidad, null); assert.equal(r.precio_compra, null); assert.equal(r.precio_venta, null);
  }
  for (const v of [0, '0', -1, 1.5]) assert.equal(excel.normalizarFilasExcel([{ Cantidad: v }])[0].cantidad, Number(v));
  assert.equal(excel.normalizarFilasExcel([{ SKU: '', numero_parte: ' ab-2 ' }])[0].sku, 'AB-2');
});

test('EXCEL informe: resumen del servidor, errores fila/campo, DEMO y todos los textos escapados', () => {
  const html = excel.htmlInformeImportacion(informe({ es_demo: true, ok: false,
    totales: { filas: 3, nuevas: 1, actualizadas: 2, sin_cambios: 0, errores: 1 },
    errores: [{ fila: 7, campo: '<campo>', mensaje: '<img src=x onerror=alert(1)>' }],
    cambios: [{ fila: 7, sku: '<script>', accion: '<accion>', stock_antes: '<x>', stock_despues: 3 }],
    semantica_stock: '<reservas>',
  }));
  for (const s of ['DEMO', '3 filas', '1 nuevas', '2 actualizadas', 'Fila 7', '&lt;campo&gt;', '&lt;img', '&lt;script&gt;', '&lt;accion&gt;', '&lt;reservas&gt;', 'Descargar informe CSV']) assert.ok(html.includes(s), s);
  assert.doesNotMatch(html, /<script>|<img|<campo>|Confirmar importación/);
  assert.match(excel.htmlInformeImportacion(informe(), true), /disabled>Importando/);
  assert.match(excel.htmlInformeImportacion(informe({ modo: 'aplicar', lote_id: 12 })), /Importación completada · Lote 12/);
  assert.doesNotMatch(excel.htmlInformeImportacion(informe({ modo: 'aplicar' })), /Confirmar importación/);
});

test('EXCEL CSV: incluye errores y cambios; escapa comillas, separadores, saltos y fórmulas', () => {
  const csv = excel.csvInformeImportacion(informe({ errores: [{ fila: 7, campo: 'sku', mensaje: 'Coma, comillas " y\nsalto' }],
    cambios: [ { fila: 8, sku: '=HYPERLINK("x")', accion: 'nueva', stock_antes: 0, stock_despues: 2 },
      ...['+cmd', '-cmd', '@cmd', '  =cmd', '\tcmd', '\ncmd'].map(sku => ({ sku })) ] }));
  assert.ok(csv.startsWith('\uFEFF')); assert.match(csv, /"error","7","sku","Coma, comillas "" y\nsalto"/);
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")"'));
  for (const s of ['+cmd', '-cmd', '@cmd', '  =cmd', '\tcmd', '\ncmd']) assert.ok(csv.includes(`"'${s}"`));
  assert.match(csv, /"stock_antes","stock_despues"/); assert.match(csv, /existencia física/);
});

test('EXCEL integración: valida antes de confirmar, RPC única con el mismo payload, doble envío bloqueado e informe final descargable', async () => {
  const n = navegador(); await n.processExcelData(archivo());
  assert.equal(n.llamadas.length, 1); assert.equal(n.llamadas[0][1].p_modo, 'validar');
  assert.match(n.nodo('excel-preview').innerHTML, /Confirmar importación/);
  const espera = pendiente(); n.responder(() => espera.promesa);
  const envio = n.confirmarImportacion();
  await n.confirmarImportacion(); await n.processExcelData(archivo()); n.cancelarImportacion();
  assert.equal(n.llamadas.length, 2); assert.equal(n.llamadas[1][0], 'negocio_importar_inventario');
  assert.equal(n.llamadas[1][1].p_modo, 'aplicar'); assert.equal(n.llamadas[1][1].p_refaccionaria_id, 1);
  assert.deepEqual(n.llamadas[1][1].p_filas, n.llamadas[0][1].p_filas);
  espera.resolver({ data: informe({ modo: 'aplicar', lote_id: 34 }), error: null }); await envio;
  assert.match(n.nodo('excel-preview').innerHTML, /Importación completada · Lote 34/);
  await n.confirmarImportacion(); assert.equal(n.llamadas.length, 2);
  n.descargarInformeImportacion(); assert.equal(n.descargas[0].download, 'importacion-excel-34.csv');
  assert.equal(n.urls[0].type, 'text/csv;charset=utf-8'); assert.match(await n.urls[0].text(), /"aplicar"/);
  assert.equal(n.urls.at(-1), 'blob:informe');
});

test('EXCEL servidor rechaza validación o aplicación: informe visible, CSV disponible y sin reenvío', async () => {
  for (const modo of ['validar', 'aplicar']) {
    const n = navegador();
    n.responder(async (_, a) => ({ data: informe(a.p_modo === modo ? { modo, ok: false, errores: [{ fila: 7, campo: 'cantidad', mensaje: 'Menor que reservas' }] } : {}), error: null }));
    await n.processExcelData(archivo()); await n.confirmarImportacion(); await n.confirmarImportacion();
    assert.equal(n.llamadas.length, modo === 'validar' ? 1 : 2);
    assert.match(n.nodo('excel-preview').innerHTML, /Fila 7 · cantidad: Menor que reservas/);
    assert.match(n.nodo('excel-preview').innerHTML, /Descargar informe CSV/);
    assert.doesNotMatch(n.nodo('excel-preview').innerHTML, /Confirmar importación/);
  }
});

test('EXCEL RPC ausente en validar o aplicar: aviso sereno, ningún camino de escritura viejo', async () => {
  for (const code of ['PGRST202', '42883']) for (const modo of ['validar', 'aplicar']) {
    const n = navegador();
    n.responder(async (_, a) => a.p_modo === modo ? { error: { code, message: 'Detalle interno' } } : { data: informe(), error: null });
    await n.processExcelData(archivo()); await n.confirmarImportacion(); await n.confirmarImportacion();
    assert.equal(n.llamadas.length, modo === 'validar' ? 1 : 2);
    assert.ok(n.nodo('excel-preview').innerHTML.includes(excel.AVISO_IMPORTACION_NO_DISPONIBLE));
    assert.doesNotMatch(n.nodo('excel-preview').innerHTML, /Detalle interno/);
  }
  assert.doesNotMatch(fuente.slice(inicio, fin), /\.from\(|\.insert\(|\.upsert\(|\.update\(/);
});

test('EXCEL respuestas tardías: cancelar, nuevo archivo, cambio de usuario o negocio invalidan informe', async () => {
  for (const cambio of ['cancelar', 'usuario', 'negocio', 'archivo']) {
    const n = navegador(), espera = pendiente(); n.responder(() => espera.promesa);
    const primera = n.processExcelData(archivo());
    if (cambio === 'cancelar') n.cancelarImportacion();
    if (cambio === 'usuario') n.contexto.currentUser = { id: 'otro' };
    if (cambio === 'negocio') n.contexto.negocio = 2;
    if (cambio === 'archivo') {
      n.responder(async () => ({ data: informe({ cambios: [], totales: { nuevas: 99 } }), error: null }));
      await n.processExcelData(archivo());
    }
    espera.resolver({ data: informe(), error: null }); await primera;
    if (cambio === 'archivo') assert.match(n.nodo('excel-preview').innerHTML, /99 nuevas/);
    else assert.doesNotMatch(n.nodo('excel-preview').innerHTML, /Confirmar importación/);
  }
});

test('EXCEL conserva el informe aplicado si falla el refresco; no permite confirmar sin validación ni permiso', async () => {
  const n = navegador(); await n.confirmarImportacion(); assert.equal(n.llamadas.length, 0);
  await n.processExcelData(archivo()); n.contexto.currentRole = 'cliente';
  await n.confirmarImportacion(); assert.equal(n.llamadas.length, 1);
  n.contexto.currentRole = 'empleado'; n.contexto.loadDashboard = async () => { throw new Error('Sin conexión'); };
  await n.confirmarImportacion(); assert.match(n.nodo('excel-preview').innerHTML, /Importación completada/);
  assert.match(n.avisos.at(-1)[0], /Importación aplicada/);
});
