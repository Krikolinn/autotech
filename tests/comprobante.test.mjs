/* ============================================
   AUTOTECH PRO — tests/comprobante.test.mjs
   Comprobante de pedido (comprobante-core.js) con filas como las guarda checkout_crear_pedido.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { modeloComprobante, htmlComprobante } from '../comprobante-core.js';
import { formatearMXN, argumentoInline, escapeHTML } from '../logistics-core.js';

// Pedido multidestino real de la prueba E2E (#2): express desde sucursal 1 + recoger en sucursal 3.
const PEDIDO = {
  id: 2, created_at: '2026-11-03T07:09:05.646Z', estado: 'Pendiente', metodo_pago: null, metodo_entrega: 'multi_destino',
  notas_cliente: null, subtotal_productos: 1310, subtotal_envios: 200, subtotal_servicios: 0, impuestos: 241.6, total: 1751.6, es_demo: false,
  items: {
    version: 'servidor-v1',
    sub_ordenes: [
      { refaccionaria_id: 1, sucursal_nombre: 'DEMO · AutoTech Central Monterrey' },
      { refaccionaria_id: 3, sucursal_nombre: 'DEMO · Mayorista de Autopartes Oriente' },
    ],
    servicios: [{ establecimiento_id: 6, nombre_proveedor: 'DEMO · Grúas Titán' }],
  },
};
const SUB_ORDENES = [
  { id: 5, pedido_id: 2, tipo_suborden: 'refacciones', refaccionaria_id: 3, modalidad_entrega: 'recoger_tienda', destino_texto: '[recoger] DEMO · Mayorista de Autopartes Oriente', costo_envio: 0, distancia_km: null },
  { id: 4, pedido_id: 2, tipo_suborden: 'refacciones', refaccionaria_id: 1, modalidad_entrega: 'auxilio_vial_express', destino_texto: '[gps] Mi ubicación GPS', costo_envio: 200, distancia_km: 1.8 },
];
const ITEMS = [
  { id: 11, pedido_id: 2, sub_orden_id: 5, nombre_producto: 'Kit 4 Bujías NGK', sku: 'BUJ-NGK-7092', cantidad: 1, precio_unitario: 410, subtotal: 410 },
  { id: 10, pedido_id: 2, sub_orden_id: 4, nombre_producto: 'Kit 4 Bujías NGK', sku: 'BUJ-NGK-7092', cantidad: 2, precio_unitario: 450, subtotal: 900 },
];

test('[comprobante] modelo: folio, fecha, estado, vendedores, modalidades, líneas con IVA y desglose', () => {
  const m = modeloComprobante({ pedido: PEDIDO, subOrdenes: SUB_ORDENES, items: ITEMS });
  assert.equal(m.folio, 2);
  assert.equal(m.fecha.toISOString(), '2026-11-03T07:09:05.646Z');
  assert.equal(m.estado, 'Pendiente');
  assert.equal(m.metodoEntrega, 'Entrega multidestino');
  assert.equal(m.metodoPago, null);
  assert.deepEqual(m.grupos.map((g) => [g.titulo, g.modalidad, g.destino, g.envioConIva]), [
    ['DEMO · AutoTech Central Monterrey', 'Envío Express a tu ubicación', 'Mi ubicación GPS', 232],
    ['DEMO · Mayorista de Autopartes Oriente', 'Recoger en mostrador', 'DEMO · Mayorista de Autopartes Oriente', 0],
  ]);
  assert.deepEqual(m.grupos[0].lineas, [{ nombre: 'Kit 4 Bujías NGK', sku: 'BUJ-NGK-7092', cantidad: 2, unitarioConIva: 522, subtotalConIva: 1044 }]);
  assert.deepEqual(m.resumen, { productosNeto: 1310, enviosNeto: 200, serviciosNeto: 0, iva: 241.6, total: 1751.6 });
});

test('[comprobante] servicios: proveedor de la foto del servidor, sin envío propio', () => {
  const m = modeloComprobante({
    pedido: { ...PEDIDO, metodo_entrega: 'solo_servicios' },
    subOrdenes: [{ id: 9, tipo_suborden: 'servicio', establecimiento_id: 6, modalidad_entrega: 'servicio_grua', destino_texto: '[servicio] grua — DEMO · Grúas Titán', distancia_km: 2.1 }],
    items: [{ id: 1, sub_orden_id: 9, nombre_producto: 'DEMO · Grúas Titán (2.1 km)', cantidad: 1, precio_unitario: 496.2, subtotal: 496.2 }],
  });
  assert.equal(m.grupos[0].rol, 'Proveedor');
  assert.equal(m.grupos[0].titulo, 'DEMO · Grúas Titán');
  assert.equal(m.grupos[0].modalidad, 'Servicio de grúa');
  assert.equal(m.grupos[0].envioConIva, null);
  assert.equal(m.metodoEntrega, 'Solo servicios');
});

test('[comprobante] HTML: no se llama factura, escapa todo y marca la demostración', () => {
  const html = htmlComprobante(modeloComprobante({ pedido: PEDIDO, subOrdenes: SUB_ORDENES, items: ITEMS }));
  assert.match(html, /Comprobante de pedido #2/);
  assert.match(html, /No es una factura ni un comprobante fiscal \(CFDI\)/);
  assert.doesNotMatch(html.replace(/No es una factura[^<]*/, ''), /[Ff]actura/);
  assert.ok(html.includes(formatearMXN(1751.6)));
  // Modelo A: el pago es directo a cada vendedor; el comprobante no lo da por hecho ni lo atribuye a AutoTech.
  assert.ok(html.includes('se paga directamente a cada vendedor; AutoTech no procesa pagos'));
  assert.doesNotMatch(html, /[Pp]agado/);
  const modelo = modeloComprobante({ pedido: PEDIDO, subOrdenes: SUB_ORDENES, items: ITEMS });
  for (const g of modelo.grupos.filter((x) => x.tipo === 'refacciones')) {
    const esperado = Math.round((g.lineas.reduce((t, l) => t + l.subtotalConIva, 0) + g.envioConIva) * 100) / 100;
    assert.equal(g.totalConIva, esperado);
    assert.ok(html.includes(formatearMXN(g.totalConIva)), 'total por vendedor visible');
  }
  assert.match(html, /Total con este vendedor \(IVA incluido\)/);
  assert.doesNotMatch(html, /DEMOSTRACIÓN: datos ficticios/, 'un pedido real no se marca como demo');

  const malicioso = htmlComprobante(modeloComprobante({
    pedido: { ...PEDIDO, es_demo: true, notas_cliente: '<img src=x onerror=alert(1)>' },
    subOrdenes: SUB_ORDENES,
    items: [{ ...ITEMS[1], nombre_producto: '<script>alert(1)</script>' }],
  }));
  assert.doesNotMatch(malicioso, /<script>|<img src=x/);
  assert.match(malicioso, /&lt;script&gt;/);
  assert.match(malicioso, /Pedido de DEMOSTRACIÓN/);
});

test('[comprobante] sin pedido no se construye nada', () => {
  assert.throws(() => modeloComprobante({ pedido: null }), RangeError);
  const vacio = modeloComprobante({ pedido: { id: 7, items: null } });
  assert.deepEqual(vacio.grupos, []);
  assert.equal(vacio.resumen.total, 0);
});


test('[comprobante] acciones por estado y datos de cada grupo de refacciones', () => {
  for (const estado of ['Pendiente', 'Confirmada', 'Lista para recoger', 'En ruta', 'Entregada', 'Cancelada', 'Rechazada', 'Expirada', 'desconocido']) {
    const sub = { ...SUB_ORDENES[0], estado, expira_en: '2026-11-06T12:00:00Z', entregada_en: null };
    const m = modeloComprobante({ pedido: PEDIDO, subOrdenes: [sub] });
    const g = m.grupos[0];
    const codigo = ['Confirmada', 'Lista para recoger', 'En ruta'].includes(estado);
    const cancelar = ['Pendiente', 'Confirmada'].includes(estado);
    assert.equal(g.subOrdenId, sub.id);
    assert.equal(g.estado, estado);
    assert.equal(g.expiraEn, sub.expira_en);
    assert.equal(g.entregadaEn, null);
    assert.deepEqual(g.acciones, { puedeVerCodigo: codigo, puedeCancelar: cancelar });
    const html = htmlComprobante(m);
    assert.ok(html.includes(`<span>${estado}</span>`));
    assert.equal(html.includes('>Ver código de entrega</button>'), codigo);
    assert.equal(html.includes('>Cancelar esta parte del pedido</button>'), cancelar);
    assert.equal(html.includes('Muestra este código al recibir o recoger tu pedido. Pagas directamente al negocio.'), codigo);
    assert.ok(html.includes(`id="codigo-entrega-${sub.id}"`));
  }
});

test('[comprobante] servicios sin acciones y argumentos/atributos escapados', () => {
  for (const estado of ['Pendiente', 'Confirmada', 'En ruta']) {
    const m = modeloComprobante({ pedido: PEDIDO, subOrdenes: [{ ...SUB_ORDENES[0], tipo_suborden: 'servicio', estado }] });
    assert.equal(m.grupos[0].acciones, undefined);
    assert.doesNotMatch(htmlComprobante(m), /<button|codigo-entrega-|Muestra este código/);
  }
  const id = `x'"<img>`;
  const html = htmlComprobante(modeloComprobante({ pedido: PEDIDO, subOrdenes: [{ ...SUB_ORDENES[0], id, estado: 'Confirmada', expira_en: null }] }));
  assert.ok(html.includes(`verCodigoEntrega(${argumentoInline(id)})`));
  assert.ok(html.includes(`cancelarSubordenCliente(${argumentoInline(id)})`));
  assert.ok(html.includes(`id="codigo-entrega-${escapeHTML(id)}"`));
  assert.doesNotMatch(html, /<img>/);
});

test('[comprobante] sin la fase B (fila sin expira_en) no se ofrecen código ni cancelación', () => {
  // Con solo la Fase A aplicada, las RPC cliente_codigo_entrega y cliente_cancelar_suborden no existen.
  for (const estado of ['Pendiente', 'Confirmada', 'En ruta']) {
    const m = modeloComprobante({ pedido: PEDIDO, subOrdenes: [{ ...SUB_ORDENES[0], estado }] });
    assert.deepEqual(m.grupos[0].acciones, { puedeVerCodigo: false, puedeCancelar: false });
    assert.doesNotMatch(htmlComprobante(m), /Ver código de entrega|Cancelar esta parte del pedido/);
  }
});

test('[UX-4 comprobante] plazo por sub-orden según estado, con fecha legible', () => {
  const expira_en = '2026-11-07T12:00:00Z';
  const fecha = new Date(expira_en).toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' });
  for (const estado of ['Pendiente', 'Confirmada', 'Lista para recoger', 'En ruta', 'Entregada', 'Cancelada', 'Rechazada', 'Expirada']) {
    const html = htmlComprobante(modeloComprobante({ pedido: PEDIDO, subOrdenes: [{ ...SUB_ORDENES[0], estado, expira_en }] }));
    assert.equal(html.includes(`La refaccionaria debe confirmar antes de ${fecha}.`), estado === 'Pendiente');
    assert.equal(html.includes(`Recoge antes de ${fecha}; después la reserva vence.`), ['Confirmada', 'Lista para recoger'].includes(estado));
  }
  const otra = '2026-11-08T19:00:00Z';
  const html = htmlComprobante(modeloComprobante({ pedido: PEDIDO, subOrdenes: [
    { ...SUB_ORDENES[0], estado: 'Pendiente', expira_en },
    { ...SUB_ORDENES[1], estado: 'Confirmada', expira_en: otra },
  ] }));
  assert.ok(html.includes(`Recoge antes de ${new Date(otra).toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' })};`));
  assert.ok(html.includes(`La refaccionaria debe confirmar antes de ${fecha}.`));
});

test('[UX-4 comprobante] sin plazo no muestra aviso, fecha maliciosa no se inserta en HTML', () => {
  for (const estado of ['Pendiente', 'Confirmada', 'Lista para recoger']) {
    for (const expira_en of [null, undefined, '']) {
      const html = htmlComprobante(modeloComprobante({ pedido: PEDIDO, subOrdenes: [{ ...SUB_ORDENES[0], estado, expira_en }] }));
      assert.doesNotMatch(html, /debe confirmar antes de|Recoge antes de|después la reserva vence/);
    }
    const html = htmlComprobante(modeloComprobante({ pedido: PEDIDO, subOrdenes: [{ ...SUB_ORDENES[0], estado, expira_en: '<img src=x onerror=alert(1)>' }] }));
    assert.doesNotMatch(html, /<img|onerror/);
    assert.match(html, /antes de —/);
  }
});
