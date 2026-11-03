/* ============================================
   AUTOTECH PRO — tests/core-pedidos.test.mjs
   Núcleo logístico, pedidos (tarea 4.2): Properties 22–28 y ejemplos
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  TASA_IVA,
  MODALIDAD_POR_DESTINO,
  ESTRATEGIAS,
  resolverOrigen,
  resolverDestinoPredeterminado,
  restaurarDestinosCarrito,
  aplicarModalidadEntregaCarrito,
  claveDestino,
  agruparEnSubOrdenes,
  calcularResumenPedido,
  construirSolicitudCheckout,
  interpretarErrorCheckout,
  CANTIDAD_MAXIMA_CHECKOUT,
  calcularResumenCotizacion,
  generarTextoCotizacion,
  calcularTarifaEnvio,
  calcularDistanciaKm,
  precioEfectivo,
  stockEfectivo,
  formatearMXN,
} from '../logistics-core.js';
import { paraTodo, gen } from './helpers/generadores.mjs';

const FEATURE = 'Feature: fase4-logistica-ecosistema-ui-v2';
const CASOS = 200;

// ── ORÁCULOS ───────────────────────────────

const aCent = (pesos) => Math.round((Number(pesos) + Number.EPSILON) * 100);
const deCent = (centavos) => Math.round(centavos) / 100;
const redondear2 = (valor) => Math.round((valor + Number.EPSILON) * 100) / 100;

/** Suma exacta al centavo de una lista de importes en pesos. */
function sumaCent(importes) {
  return importes.reduce((acc, importe) => acc + aCent(importe), 0);
}

const claveDestinoEsperada = (destino) => {
  const d = destino && typeof destino === 'object' ? destino : { tipo: 'gps' };
  switch (d.tipo) {
    case 'recoger_tienda': return 'recoger';
    case 'direccion_guardada': return `dir:${d.direccionId ?? ''}`;
    case 'taller': return `taller:${d.establecimientoId ?? ''}`;
    case 'punto_mapa': return `punto:${d.lat ?? ''},${d.lng ?? ''}`;
    default: return 'gps';
  }
};

// ── PROPERTY 22: destino predeterminado ────

// **Validates: Requirements 2.2, 3.2, 3.4, 3.5**
test('[coordenadas simuladas] Pedidos: el destino predeterminado solo usa un origen explícito confirmado', () => {
  const ahora = Date.UTC(2026, 9, 26);
  const pendiente = resolverOrigen({ modo: 'pendiente' });
  const gps = resolverOrigen({
    modo: 'gps',
    gps: { lat: 25.68, lng: -100.31, timestamp: ahora },
    ahora,
  });
  const direccion = resolverOrigen({
    modo: 'dir:7',
    direccionSeleccionada: { id: 7, alias: 'Casa', lat: 25.7, lng: -100.28 },
  });
  const manual = resolverOrigen({
    modo: 'manual',
    puntoManual: { lat: 25.66, lng: -100.3, confirmed: true, confirmadoEn: ahora },
    ahora,
  });

  assert.deepEqual(
    resolverDestinoPredeterminado({ estrategia: ESTRATEGIAS.BARATO, origen: pendiente }),
    { tipo: 'pendiente', etiqueta: 'Ubicación pendiente' },
  );
  assert.deepEqual(
    resolverDestinoPredeterminado({
      estrategia: ESTRATEGIAS.BARATO,
      origen: pendiente,
      direccionActiva: { id: 99, alias: 'No elegida', lat: 1, lng: 1 },
    }),
    { tipo: 'pendiente', etiqueta: 'Ubicación pendiente' },
    'una dirección activa no elegida no debe convertirse en destino',
  );
  assert.deepEqual(
    resolverDestinoPredeterminado({ estrategia: ESTRATEGIAS.RAPIDA, origen: gps }),
    { tipo: 'gps', lat: gps.lat, lng: gps.lng, etiqueta: 'Ubicación GPS' },
  );
  assert.deepEqual(
    resolverDestinoPredeterminado({ estrategia: ESTRATEGIAS.BARATO, origen: direccion }),
    { tipo: 'direccion_guardada', direccionId: 7, lat: direccion.lat, lng: direccion.lng, etiqueta: 'Casa' },
  );
  assert.deepEqual(
    resolverDestinoPredeterminado({ estrategia: ESTRATEGIAS.BARATO, origen: manual }),
    { tipo: 'punto_mapa', lat: manual.lat, lng: manual.lng, etiqueta: 'ubicación manual' },
  );
  assert.deepEqual(
    resolverDestinoPredeterminado({ estrategia: ESTRATEGIAS.RECOGER, origen: pendiente }),
    { tipo: 'recoger_tienda' },
  );
});

// **Validates: Requirements 2.2, 3.2, 3.4**
test('Pedidos: restaurar el carrito completa solo destinos ausentes y preserva snapshots explícitos', () => {
  const destinoActivo = { tipo: 'direccion_guardada', direccionId: 7, lat: 25.68, lng: -100.25, etiqueta: 'Casa elegida' };
  const gps = { tipo: 'gps', lat: 25.7, lng: -100.3, etiqueta: 'Ubicación GPS' };
  const direccion = { tipo: 'direccion_guardada', direccionId: 3, lat: 25.6, lng: -100.2, etiqueta: 'Trabajo' };
  const manual = { tipo: 'punto_mapa', lat: 25.65, lng: -100.28, etiqueta: 'ubicación manual' };
  const recoger = { tipo: 'recoger_tienda' };
  const originales = [
    { id: 1, nombre: 'Sin destino' },
    { id: 2, nombre: 'GPS', destino: gps },
    { id: 3, nombre: 'Dirección', destino: direccion },
    { id: 4, nombre: 'Manual', destino: manual },
    { id: 5, nombre: 'Recoger', destino: recoger },
  ];
  const copiaOriginal = structuredClone(originales);

  const restaurados = restaurarDestinosCarrito(originales, destinoActivo);
  assert.deepEqual(originales, copiaOriginal, 'la restauración mutó el carrito leído');
  assert.deepEqual(restaurados.map((item) => item.destino), [destinoActivo, gps, direccion, manual, recoger]);
  assert.notEqual(restaurados[0].destino, destinoActivo, 'el snapshot nuevo debe ser una copia');
  assert.notEqual(restaurados[1].destino, gps, 'el snapshot GPS preservado no debe compartir referencia mutable');

  const pendientes = restaurarDestinosCarrito([{ id: 9 }], null);
  assert.deepEqual(pendientes[0].destino, { tipo: 'pendiente', etiqueta: 'Ubicación pendiente' });
});

// **Validates: Requirements 2.2, 3.2, 3.4**
test('Pedidos: cambiar todo a recoger da envío cero pagable y volver restaura cada procedencia', () => {
  const iniciales = [
    { id: 1, precio: 100, cantidad: 1, refaccionariaId: 1, destino: { tipo: 'pendiente', etiqueta: 'Ubicación pendiente' } },
    { id: 2, precio: 200, cantidad: 1, refaccionariaId: 1, destino: { tipo: 'gps', lat: 25.7, lng: -100.3, etiqueta: 'Ubicación GPS' } },
    { id: 3, precio: 300, cantidad: 1, refaccionariaId: 1, destino: { tipo: 'punto_mapa', lat: 25.65, lng: -100.28, etiqueta: 'ubicación manual' } },
    { id: 4, precio: 400, cantidad: 1, refaccionariaId: 1, destino: { tipo: 'recoger_tienda' } },
  ];
  const copiaInicial = structuredClone(iniciales);
  const enTienda = aplicarModalidadEntregaCarrito(iniciales, 'tienda');
  assert.deepEqual(iniciales, copiaInicial, 'el cambio de modalidad mutó los destinos originales');
  assert.ok(enTienda.every((item) => item.destino.tipo === 'recoger_tienda'));

  const sucursales = [{ id: 1, nombre_comercial: 'Sucursal 1', latitud: 25.67, longitud: -100.31, activa: true }];
  const ordenesRecoger = agruparEnSubOrdenes(enTienda, { sucursales, coordenadasGps: null });
  const resumenRecoger = calcularResumenPedido(ordenesRecoger, []);
  assert.ok(ordenesRecoger.every((orden) => orden.distanciaKm === null && orden.costoEnvio === 0));
  assert.equal(resumenRecoger.subtotalEnvios, 0);
  assert.equal(resumenRecoger.listoParaPagar, true);

  const restaurados = aplicarModalidadEntregaCarrito(enTienda, 'domicilio');
  assert.deepEqual(restaurados.map((item) => item.destino), copiaInicial.map((item) => item.destino));
  assert.equal(restaurados[0].destino.tipo, 'pendiente');
  assert.equal(restaurados[1].destino.tipo, 'gps');
  assert.equal(restaurados[2].destino.etiqueta, 'ubicación manual');
  assert.equal(restaurados[3].destino.tipo, 'recoger_tienda', 'la recogida explícita no debe convertirse');
  assert.throws(() => aplicarModalidadEntregaCarrito(iniciales, 'otro'), /método inválido/);
});

// ── PROPERTY 23: partición en sub-órdenes ──

// **Validates: Requirements 16.4**
test(`${FEATURE}, Property 23: Partición en sub-órdenes`, () => {
  paraTodo(
    'Property 23: Partición en sub-órdenes',
    (prng) => {
      const sucursales = gen.sucursales(prng);
      return { items: gen.itemsCarrito(prng, sucursales), sucursales, gps: gen.booleano(prng, 0.6) ? gen.coordenadaMonterrey(prng) : null };
    },
    ({ items, sucursales, gps }) => {
      const subOrdenes = agruparEnSubOrdenes(items, { sucursales, coordenadasGps: gps });
      // Cada ítem aparece en exactamente una sub-orden.
      const idsEnSubOrdenes = subOrdenes.flatMap((orden) => orden.items.map((item) => item.id));
      assert.equal(idsEnSubOrdenes.length, items.length, 'se perdieron o duplicaron ítems');
      assert.deepEqual([...idsEnSubOrdenes].sort(), [...items.map((item) => item.id)].sort());
      // Número de sub-órdenes = pares distintos (claveDestino, refaccionariaId).
      const pares = new Set(items.map((item) => `${claveDestinoEsperada(item.destino)}|${item.refaccionariaId ?? ''}`));
      assert.equal(subOrdenes.length, pares.size);
      // Subtotal de productos exacto y modalidad correcta.
      for (const orden of subOrdenes) {
        const esperado = deCent(sumaCent(orden.items.map((item) => deCent(aCent(item.precio > 0 ? item.precio : 0) * Math.max(1, Math.floor(item.cantidad))))));
        assert.equal(orden.subtotalProductos, esperado);
        assert.equal(orden.modalidad, MODALIDAD_POR_DESTINO[orden.destino.tipo]);
      }
      // Suma global = suma de precio × cantidad.
      const totalGlobal = sumaCent(subOrdenes.map((orden) => orden.subtotalProductos));
      const esperadoGlobal = sumaCent(items.map((item) => deCent(aCent(item.precio > 0 ? item.precio : 0) * Math.max(1, Math.floor(item.cantidad)))));
      assert.equal(totalGlobal, esperadoGlobal);
    },
    { casos: CASOS },
  );
});

// ── PROPERTY 24: envío por sub-orden ───────

// **Validates: Requirements 16.4, 16.6**
test(`${FEATURE}, Property 24: Envío por sub-orden y envío compartido`, () => {
  paraTodo(
    'Property 24: Envío por sub-orden y envío compartido',
    (prng) => {
      const sucursales = gen.sucursales(prng);
      return { items: gen.itemsCarrito(prng, sucursales), sucursales, gps: gen.booleano(prng, 0.6) ? gen.coordenadaMonterrey(prng) : null };
    },
    ({ items, sucursales, gps }) => {
      const subOrdenes = agruparEnSubOrdenes(items, { sucursales, coordenadasGps: gps });
      for (const orden of subOrdenes) {
        if (orden.destino.tipo === 'recoger_tienda') {
          assert.equal(orden.distanciaKm, null, 'recoger_tienda no debe fabricar una distancia');
          assert.equal(orden.kmFacturable, null, 'recoger_tienda no debe facturar kilómetros');
          assert.equal(orden.costoEnvio, 0, 'recoger_tienda debe costar 0');
        } else if (orden.destino.tipo === 'gps' && !gps) {
          assert.equal(orden.requiereGps, true);
          assert.equal(orden.costoEnvio, null);
        } else if (orden.origen && orden.destinoCoord) {
          const dist = calcularDistanciaKm(orden.origen.lat, orden.origen.lng, orden.destinoCoord.lat, orden.destinoCoord.lng);
          const esperado = calcularTarifaEnvio(orden.modalidad, dist).costo;
          assert.equal(orden.costoEnvio, esperado, 'costoEnvio ≠ tarifa(origen→destino)');
        } else {
          assert.equal(orden.costoEnvio, null, 'sin coordenadas el envío queda nulo');
        }
      }
      // Agregar un ítem más a un par existente no cambia el subtotal de envíos.
      if (items.length > 0) {
        const base = items[0];
        const extra = { ...base, id: base.id + 100000 };
        const subOrdenes2 = agruparEnSubOrdenes([...items, extra], { sucursales, coordenadasGps: gps });
        const enviosAntes = sumaCent(subOrdenes.map((o) => (Number.isFinite(o.costoEnvio) ? o.costoEnvio : 0)));
        const enviosDespues = sumaCent(subOrdenes2.map((o) => (Number.isFinite(o.costoEnvio) ? o.costoEnvio : 0)));
        assert.equal(enviosDespues, enviosAntes, 'agregar un ítem al mismo par cambió el envío');
      }
    },
    { casos: CASOS },
  );
});

// ── PROPERTY 25: resumen, IVA y gran total ─

// **Validates: Requirements 16.5, 16.6**
test(`${FEATURE}, Property 25: Resumen, IVA y Gran Total exactos`, () => {
  paraTodo(
    'Property 25: Resumen, IVA y Gran Total exactos',
    (prng) => {
      const sucursales = gen.sucursales(prng);
      const items = gen.itemsCarrito(prng, sucursales);
      const servicios = Array.from({ length: gen.entero(prng, 0, 3) }, () => gen.servicio(prng));
      return { items, sucursales, servicios, gps: gen.booleano(prng, 0.6) ? gen.coordenadaMonterrey(prng) : null };
    },
    ({ items, sucursales, servicios, gps }) => {
      const subOrdenes = agruparEnSubOrdenes(items, { sucursales, coordenadasGps: gps });
      const resumen = calcularResumenPedido(subOrdenes, servicios);
      const centProd = sumaCent(subOrdenes.map((o) => o.subtotalProductos));
      const envioPendiente = subOrdenes.some((o) => !Number.isFinite(o.costoEnvio));
      const centServ = sumaCent(servicios.map((s) => (s.total > 0 ? s.total : 0)));
      assert.equal(aCent(resumen.subtotalProductos), centProd);
      assert.equal(aCent(resumen.subtotalServicios), centServ);
      if (envioPendiente) {
        assert.equal(resumen.subtotalEnvios, null);
        assert.equal(resumen.baseGravable, null);
        assert.equal(resumen.iva, null);
        assert.equal(resumen.granTotal, null);
      } else {
        const centEnv = sumaCent(subOrdenes.map((o) => o.costoEnvio));
        assert.equal(aCent(resumen.subtotalEnvios), centEnv);
        const base = centProd + centEnv + centServ;
        assert.equal(aCent(resumen.baseGravable), base);
        assert.equal(aCent(resumen.iva), Math.round(base * TASA_IVA));
        assert.equal(aCent(resumen.granTotal), base + Math.round(base * TASA_IVA));
        for (const importe of [resumen.subtotalProductos, resumen.subtotalEnvios, resumen.subtotalServicios, resumen.iva, resumen.granTotal]) {
          assert.ok(importe >= 0, `importe negativo: ${importe}`);
        }
      }
      const vacio = !subOrdenes.some((o) => o.items.length > 0) && servicios.length === 0;
      assert.equal(resumen.listoParaPagar, !(envioPendiente || vacio));
    },
    { casos: CASOS },
  );
});

// ── PROPERTY 27: solicitud de checkout sin importes ──
// Desde la migración 20261103_checkout_servidor el navegador ya no construye filas de pedido: envía
// la intención y el servidor recalcula. Estas propiedades fijan que la intención nunca lleve importes.

const CAMPOS_IMPORTE = /precio|subtotal|total|envio|costo|iva|impuesto|resumen|user_id/i;

function clavesProfundas(valor, acumulado = []) {
  if (Array.isArray(valor)) { for (const v of valor) clavesProfundas(v, acumulado); return acumulado; }
  if (valor && typeof valor === 'object') {
    for (const [clave, v] of Object.entries(valor)) { acumulado.push(clave); clavesProfundas(v, acumulado); }
  }
  return acumulado;
}

function generarCasoPayloadPedido(prng) {
  const sucursales = gen.sucursales(prng);
  const items = gen.itemsCarrito(prng, sucursales);
  const servicios = Array.from({ length: gen.entero(prng, 0, 3) }, () => gen.servicio(prng));
  const gps = gen.coordenadaMonterrey(prng);
  return { items, sucursales, servicios, gps };
}

// **Validates: Requirements 2.2, 3.3, 3.4, 3.5, 17.3, 17.4**
test(`${FEATURE}, Property 27: la solicitud de checkout lleva ids, cantidades y destinos, nunca importes`, () => {
  let construidas = 0;
  let rechazadas = 0;
  paraTodo(
    'Property 27: solicitud de checkout sin importes',
    generarCasoPayloadPedido,
    ({ items, servicios, gps }) => {
      const pagables = items
        .filter((item) => item.destino && item.destino.tipo !== 'pendiente' && item.destino.invalido !== true)
        .map((item, i) => ({ ...item, id: i + 1, cantidad: Math.min(Math.max(1, Math.floor(item.cantidad || 1)), CANTIDAD_MAXIMA_CHECKOUT) }));
      let solicitud;
      try {
        solicitud = construirSolicitudCheckout({ items: pagables, servicios: [], coordenadasGps: gps });
      } catch (err) {
        rechazadas++;
        assert.ok(err instanceof RangeError);
        return;
      }
      construidas++;
      assert.deepEqual(clavesProfundas(solicitud).filter((clave) => CAMPOS_IMPORTE.test(clave)), []);
      assert.equal(solicitud.partidas.length, pagables.length);
      solicitud.partidas.forEach((partida, i) => {
        assert.equal(partida.producto_id, pagables[i].id);
        assert.equal(partida.cantidad, pagables[i].cantidad);
        assert.equal(partida.destino.tipo, pagables[i].destino.tipo);
        if (partida.destino.tipo === 'gps') assert.deepEqual([partida.destino.lat, partida.destino.lng], [gps.lat, gps.lng]);
      });
      // Los servicios generados sin destino/origen completos nunca producen una solicitud a medias.
      for (const servicio of servicios) {
        try { construirSolicitudCheckout({ servicios: [servicio] }); } catch (err) { assert.ok(err instanceof RangeError); }
      }
    },
    { casos: CASOS },
  );
  assert.ok(construidas > 0, 'debe cubrir carritos pagables');
});

test('Pedidos: construirSolicitudCheckout rechaza destinos pendientes, ids y cantidades inválidas', () => {
  const base = { id: 1, cantidad: 1, destino: { tipo: 'recoger_tienda' } };
  assert.deepEqual(construirSolicitudCheckout({ items: [base] }).partidas, [{ producto_id: 1, cantidad: 1, destino: { tipo: 'recoger_tienda' } }]);
  for (const destino of [{ tipo: 'pendiente' }, { tipo: 'gps' }, { tipo: 'gps', lat: null, lng: null }, { tipo: 'punto_mapa', lat: '', lng: '' },
    { tipo: 'direccion_guardada', direccionId: 7, invalido: true }, { tipo: 'direccion_guardada' }, { tipo: 'taller' }, undefined]) {
    assert.throws(() => construirSolicitudCheckout({ items: [{ ...base, destino }] }), RangeError, JSON.stringify(destino));
  }
  for (const cantidad of [0, -1, 1.5, CANTIDAD_MAXIMA_CHECKOUT + 1, null]) {
    assert.throws(() => construirSolicitudCheckout({ items: [{ ...base, cantidad }] }), RangeError, String(cantidad));
  }
  for (const id of [null, 'abc', 0, 2.5]) {
    assert.throws(() => construirSolicitudCheckout({ items: [{ ...base, id }] }), RangeError, String(id));
  }
  // Un precio manipulado en el carrito no viaja al servidor.
  const solicitud = construirSolicitudCheckout({ items: [{ ...base, precio: 0.01, total: 0.01 }], referencias: '  Portón negro  ' });
  assert.deepEqual(solicitud, { partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'recoger_tienda' } }], servicios: [], referencias: 'Portón negro' });
});

test('Pedidos: interpretarErrorCheckout traduce los códigos del servidor sin mostrar texto técnico', () => {
  const stock = interpretarErrorCheckout({
    code: 'P0001', message: 'stock_insuficiente',
    details: JSON.stringify({ productos: [{ producto_id: 1, nombre: 'Balatas', solicitado: 6, disponible: 5 }] }),
  });
  assert.equal(stock.codigo, 'stock_insuficiente');
  assert.match(stock.mensaje, /Balatas: pediste 6, hay 5/);
  const precio = interpretarErrorCheckout({ code: 'P0001', message: 'precio_cambiado', details: JSON.stringify({ resumen: { total: 1160 } }) });
  assert.equal(precio.codigo, 'precio_cambiado');
  assert.ok(precio.mensaje.includes(formatearMXN(1160)));
  assert.equal(interpretarErrorCheckout({ code: '42501', message: 'permission denied for function checkout_crear_pedido' }).codigo, 'permiso');
  assert.equal(interpretarErrorCheckout(new TypeError('Failed to fetch')).codigo, 'red');
  const raro = interpretarErrorCheckout({ code: 'XX000', message: 'relation "pedidos" does not exist' });
  assert.equal(raro.codigo, 'inesperado');
  assert.doesNotMatch(raro.mensaje, /relation|pedidos/);
  assert.equal(interpretarErrorCheckout({ message: 'destino_invalido', details: 'no es json' }).detalle, null);
});

// **Validates: Requirements 2.2, 3.3, 3.4, 3.5**
test('[coordenadas simuladas] Property 27 regresión: semilla 0x5eed, caso 4, semilla de caso 0x59a5e615', () => {
  let entradaCaso4 = null;
  paraTodo(
    'Property 27: reproducción del caso 4',
    generarCasoPayloadPedido,
    (entrada, indice) => {
      if (indice === 4) entradaCaso4 = entrada;
    },
    { casos: 5, semilla: 0x5eed },
  );

  assert.ok(entradaCaso4, 'debe reproducirse el caso 4 de la semilla 0x5eed');
  const subOrdenes = agruparEnSubOrdenes(entradaCaso4.items, {
    sucursales: entradaCaso4.sucursales,
    coordenadasGps: entradaCaso4.gps,
  });
  const resumen = calcularResumenPedido(subOrdenes, entradaCaso4.servicios);
  assert.ok(subOrdenes.some((orden) => orden.costoEnvio === null), 'el contraejemplo debe conservar un envío pendiente');
  assert.equal(resumen.listoParaPagar, false);
  assert.deepEqual(
    [resumen.subtotalEnvios, resumen.baseGravable, resumen.iva, resumen.granTotal],
    [null, null, null, null],
  );
});

// ── PROPERTY 28: texto de cotización ───────

// **Validates: Requirements 18.2, 18.7**
test(`${FEATURE}, Property 28: Texto de cotización completo`, () => {
  paraTodo(
    'Property 28: Texto de cotización completo',
    (prng) => {
      const sucursales = gen.sucursales(prng);
      const items = gen.itemsCarrito(prng, sucursales);
      const servicios = Array.from({ length: gen.entero(prng, 0, 2) }, () => gen.servicio(prng));
      const manoObra = gen.booleano(prng, 0.5) ? gen.entero(prng, 0, 300000) / 100 : 0;
      return {
        items, sucursales, servicios, manoObra,
        ivaSobreManoObra: gen.booleano(prng),
        gps: gen.coordenadaMonterrey(prng),
        manoObraInvalida: gen.elegir(prng, [-1, -0.5, NaN, Infinity, -Infinity]),
      };
    },
    ({ items, sucursales, servicios, manoObra, ivaSobreManoObra, gps, manoObraInvalida }) => {
      const subOrdenes = agruparEnSubOrdenes(items, { sucursales, coordenadasGps: gps });
      const texto = generarTextoCotizacion({ subOrdenes, servicios, manoObra, ivaSobreManoObra });
      // Nombre de cada refacción y de cada proveedor de servicio.
      for (const orden of subOrdenes) for (const item of orden.items) assert.ok(texto.includes(item.nombre), `falta la refacción ${item.nombre}`);
      for (const servicio of servicios) assert.ok(texto.includes(servicio.nombreProveedor), `falta el proveedor ${servicio.nombreProveedor}`);
      // Sección de mano de obra si y solo si > 0.
      assert.equal(texto.includes('*MANO DE OBRA*'), manoObra > 0);
      // Línea de IVA con o sin mano de obra.
      assert.ok(texto.includes('IVA (16%) aplicado a:'));
      if (!ivaSobreManoObra) assert.ok(texto.includes('mano de obra sin IVA'));
      // Total = formatearMXN del total calculado.
      const resumen = calcularResumenCotizacion({ subOrdenes, servicios, manoObra, ivaSobreManoObra });
      assert.ok(texto.includes(`*TOTAL: ${formatearMXN(resumen.total)} MXN*`));
      // Mano de obra inválida lanza RangeError.
      assert.throws(() => generarTextoCotizacion({ subOrdenes, servicios, manoObra: manoObraInvalida }), RangeError);
    },
    { casos: CASOS },
  );
});

// ── EJEMPLOS CONCRETOS ─────────────────────

test('Pedidos: cotización con mano de obra con y sin IVA (ejemplo)', () => {
  // 2 balatas a $680 (sub-orden recoger, envío 0) + grúa $464.00; mano de obra $500.
  const subOrdenes = [{
    clave: 'recoger|1', destino: { tipo: 'recoger_tienda' }, refaccionariaId: 1, sucursalNombre: 'Sucursal 1',
    origen: { lat: 25.6714, lng: -100.309 }, destinoCoord: { lat: 25.6714, lng: -100.309 },
    modalidad: 'recoger_tienda', distanciaKm: 0, kmFacturable: 0, costoEnvio: 0, etaMin: null, etaMax: null,
    items: [{ id: 1, nombre: 'Balatas Cerámicas', precio: 680, cantidad: 2, sku: 'BAL-001-CER' }],
    subtotalProductos: 1360, requiereGps: false, motivoBloqueo: null,
  }];
  const servicios = [{ tipo: 'grua', establecimientoId: 4, nombreProveedor: 'Grúas Económicas del Norte', kmFacturable: 4.2, total: 464 }];

  // base = 1360 + 0 + 464 = 1824; con mano de obra $500 gravada: base' = 2324, IVA = 371.84, total = 2695.84.
  const conIva = calcularResumenCotizacion({ subOrdenes, servicios, manoObra: 500, ivaSobreManoObra: true });
  assert.equal(conIva.subtotalProductos, 1360);
  assert.equal(conIva.subtotalServicios, 464);
  assert.equal(conIva.manoObra, 500);
  assert.equal(conIva.baseGravable, 2324);
  assert.equal(conIva.iva, 371.84);
  assert.equal(conIva.total, 2695.84);

  // Sin IVA sobre la mano de obra: IVA = 16% de 1824 = 291.84; total = 1824 + 291.84 + 500 = 2615.84.
  const sinIva = calcularResumenCotizacion({ subOrdenes, servicios, manoObra: 500, ivaSobreManoObra: false });
  assert.equal(sinIva.iva, 291.84);
  assert.equal(sinIva.total, 2615.84);

  const texto = generarTextoCotizacion({ fecha: new Date('2026-10-26T12:00:00'), subOrdenes, servicios, manoObra: 500, ivaSobreManoObra: false });
  assert.ok(texto.includes('Balatas Cerámicas'));
  assert.ok(texto.includes('Grúas Económicas del Norte'));
  assert.ok(texto.includes('mano de obra sin IVA'));
  assert.ok(texto.includes('26/10/2026'));
  assert.ok(texto.includes(`*TOTAL: ${formatearMXN(2615.84)} MXN*`));
});

test('Pedidos: pedido con 2 destinos, 2 sucursales y una grúa genera 3+ sub-órdenes (ejemplo)', () => {
  const sucursales = [
    { id: 1, nombre_comercial: 'Sucursal 1', latitud: 25.6714, longitud: -100.309, activa: true },
    { id: 2, nombre_comercial: 'Sucursal 2', latitud: 25.7485, longitud: -100.3015, activa: true },
  ];
  const gps = { lat: 25.66, lng: -100.30 };
  const dir = { tipo: 'direccion_guardada', direccionId: 7, lat: 25.68, lng: -100.25, etiqueta: 'Casa' };
  const items = [
    { id: 11, nombre: 'Balatas', precio: 680, cantidad: 1, refaccionariaId: 1, sku: 'BAL', destino: { tipo: 'gps' } },
    { id: 12, nombre: 'Bujías', precio: 450, cantidad: 2, refaccionariaId: 1, sku: 'BUJ', destino: dir },
    { id: 13, nombre: 'Batería', precio: 2190, cantidad: 1, refaccionariaId: 2, sku: 'BAT', destino: dir },
  ];
  const servicios = [{
    tipo: 'grua', establecimientoId: 4, nombreProveedor: 'Titán 24/7', kmFacturable: 10.5, total: 681,
    origen: { lat: 25.66, lng: -100.30 }, destino: { tipo: 'taller', establecimientoId: 2, lat: 25.68, lng: -100.32 },
  }];

  const subOrdenes = agruparEnSubOrdenes(items, { sucursales, coordenadasGps: gps });
  assert.equal(subOrdenes.length, 3, 'tres pares (destino, sucursal) distintos');
  const resumen = calcularResumenPedido(subOrdenes, servicios);
  assert.equal(resumen.subtotalProductos, 680 + 900 + 2190);
  assert.equal(resumen.subtotalServicios, 681);
  assert.ok(resumen.listoParaPagar, 'con GPS no debe haber bloqueo');

  // Al servidor viaja la intención: el GPS vigente, el id de la dirección y la ruta de la grúa, sin importes.
  const solicitud = construirSolicitudCheckout({ items, servicios, coordenadasGps: gps });
  assert.deepEqual(solicitud.partidas.map((p) => p.destino), [
    { tipo: 'gps', lat: 25.66, lng: -100.30 },
    { tipo: 'direccion_guardada', direccion_id: 7 },
    { tipo: 'direccion_guardada', direccion_id: 7 },
  ]);
  assert.deepEqual(solicitud.servicios, [{
    tipo: 'grua', establecimiento_id: 4, origen: { lat: 25.66, lng: -100.30 }, destino: { tipo: 'taller', establecimiento_id: 2 },
  }]);
});

// **Validates: Requirements 2.2, 3.3, 3.4, 3.5**
test('[coordenadas simuladas] Property 1: entrega directa, auxilio y pedidos mixtos propagan importes pendientes', () => {
  paraTodo(
    '[coordenadas simuladas] Property 1: entrega directa, auxilio y pedidos mixtos propagan importes pendientes',
    (prng) => ({
      tipoEntrega: gen.elegir(prng, ['gps', 'direccion_guardada']),
      incluirRecogida: gen.booleano(prng),
      precioEntrega: gen.entero(prng, 1, 200000) / 100,
      cantidadEntrega: gen.entero(prng, 1, 5),
      precioRecogida: gen.entero(prng, 1, 200000) / 100,
      cantidadRecogida: gen.entero(prng, 1, 5),
    }),
    ({ tipoEntrega, incluirRecogida, precioEntrega, cantidadEntrega, precioRecogida, cantidadRecogida }) => {
      const sucursales = [{ id: 1, nombre_comercial: 'Sucursal simulada', latitud: 25.67, longitud: -100.31, activa: true }];
      const destinoEntrega = tipoEntrega === 'gps'
        ? { tipo: 'gps' }
        : { tipo: 'direccion_guardada', direccionId: 7, etiqueta: 'Dirección pendiente' };
      const items = [{
        id: 1,
        nombre: 'Entrega simulada',
        precio: precioEntrega,
        cantidad: cantidadEntrega,
        refaccionariaId: 1,
        destino: destinoEntrega,
      }];
      if (incluirRecogida) {
        items.push({
          id: 2,
          nombre: 'Recogida simulada',
          precio: precioRecogida,
          cantidad: cantidadRecogida,
          refaccionariaId: 1,
          destino: { tipo: 'recoger_tienda' },
        });
      }

      const subOrdenes = agruparEnSubOrdenes(items, { sucursales, coordenadasGps: null });
      const entrega = subOrdenes.find((orden) => orden.destino.tipo !== 'recoger_tienda');
      assert.deepEqual(
        [entrega.distanciaKm, entrega.kmFacturable, entrega.costoEnvio, entrega.etaMin, entrega.etaMax],
        [null, null, null, null, null],
      );
      assert.equal(entrega.modalidad, tipoEntrega === 'gps' ? 'auxilio_vial_express' : 'envio_directo');
      assert.ok(entrega.motivoBloqueo);
      assert.ok(!Object.values(entrega).includes(Infinity));

      const recogida = subOrdenes.find((orden) => orden.destino.tipo === 'recoger_tienda');
      if (incluirRecogida) {
        assert.deepEqual(
          [recogida.distanciaKm, recogida.kmFacturable, recogida.costoEnvio, recogida.etaMin, recogida.etaMax],
          [null, null, 0, null, null],
        );
      }

      const resumen = calcularResumenPedido(subOrdenes, []);
      const subtotalEsperado = deCent(
        aCent(precioEntrega) * cantidadEntrega
          + (incluirRecogida ? aCent(precioRecogida) * cantidadRecogida : 0),
      );
      assert.equal(resumen.subtotalProductos, subtotalEsperado);
      assert.equal(resumen.subtotalServicios, 0);
      assert.deepEqual(
        [resumen.subtotalEnvios, resumen.baseGravable, resumen.iva, resumen.granTotal],
        [null, null, null, null],
      );
      assert.equal(resumen.listoParaPagar, false);
      assert.ok(resumen.motivos.length > 0);
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 3.3, 3.4, 3.5**
test('[coordenadas simuladas] Property 2: pedidos solo de recogida conservan envío cero y total calculable', () => {
  paraTodo(
    '[coordenadas simuladas] Property 2: pedidos solo de recogida conservan envío cero y total calculable',
    (prng) => ({
      lineas: Array.from({ length: gen.entero(prng, 1, 5) }, (_, indice) => ({
        id: indice + 1,
        precio: gen.entero(prng, 1, 200000) / 100,
        cantidad: gen.entero(prng, 1, 5),
      })),
    }),
    ({ lineas }) => {
      const sucursales = [{ id: 1, nombre_comercial: 'Sucursal simulada', latitud: 25.67, longitud: -100.31, activa: true }];
      const items = lineas.map((linea) => ({
        ...linea,
        nombre: `Recogida ${linea.id}`,
        refaccionariaId: 1,
        destino: { tipo: 'recoger_tienda' },
      }));
      const subOrdenes = agruparEnSubOrdenes(items, { sucursales, coordenadasGps: null });
      assert.ok(subOrdenes.every((orden) => orden.distanciaKm === null));
      assert.ok(subOrdenes.every((orden) => orden.kmFacturable === null));
      assert.ok(subOrdenes.every((orden) => orden.costoEnvio === 0));
      assert.ok(subOrdenes.every((orden) => orden.etaMin === null && orden.etaMax === null));

      const resumen = calcularResumenPedido(subOrdenes, []);
      const subtotal = deCent(lineas.reduce((centavos, linea) => centavos + aCent(linea.precio) * linea.cantidad, 0));
      const iva = deCent(Math.round(aCent(subtotal) * TASA_IVA));
      assert.equal(resumen.subtotalProductos, subtotal);
      assert.equal(resumen.subtotalEnvios, 0);
      assert.equal(resumen.baseGravable, subtotal);
      assert.equal(resumen.iva, iva);
      assert.equal(resumen.granTotal, deCent(aCent(subtotal) + aCent(iva)));
      assert.equal(resumen.listoParaPagar, true);
      assert.deepEqual(resumen.motivos, []);
    },
    { casos: CASOS },
  );
});

// **Validates: Requirements 2.2, 3.3, 3.4**
test('Pedidos: entrega directa, auxilio, mixto y solo recogida distinguen pendiente de $0', () => {
  const sucursales = [{ id: 1, nombre_comercial: 'Sucursal 1', latitud: 25.67, longitud: -100.31, activa: true }];
  const base = { precio: 100, cantidad: 1, refaccionariaId: 1 };
  const directa = { ...base, id: 1, destino: { tipo: 'direccion_guardada', direccionId: 7, etiqueta: 'Casa pendiente' } };
  const auxilio = { ...base, id: 2, destino: { tipo: 'gps' } };
  const recoger = { ...base, id: 3, destino: { tipo: 'recoger_tienda' } };

  for (const item of [directa, auxilio]) {
    const [orden] = agruparEnSubOrdenes([item], { sucursales, coordenadasGps: null });
    assert.deepEqual(
      [orden.distanciaKm, orden.kmFacturable, orden.costoEnvio, orden.etaMin, orden.etaMax],
      [null, null, null, null, null],
    );
    const resumenPendiente = calcularResumenPedido([orden], []);
    assert.deepEqual(
      resumenPendiente,
      {
        subtotalProductos: 100,
        subtotalEnvios: null,
        subtotalServicios: 0,
        baseGravable: null,
        iva: null,
        granTotal: null,
        listoParaPagar: false,
        motivos: [orden.motivoBloqueo],
      },
    );
  }

  const mixtas = agruparEnSubOrdenes([directa, recoger], { sucursales, coordenadasGps: null });
  const resumenMixto = calcularResumenPedido(mixtas, []);
  assert.equal(resumenMixto.subtotalProductos, 200);
  assert.deepEqual(
    [resumenMixto.subtotalEnvios, resumenMixto.baseGravable, resumenMixto.iva, resumenMixto.granTotal],
    [null, null, null, null],
  );

  const [ordenRecoger] = agruparEnSubOrdenes([recoger], { sucursales, coordenadasGps: null });
  assert.deepEqual(
    [ordenRecoger.distanciaKm, ordenRecoger.kmFacturable, ordenRecoger.costoEnvio],
    [null, null, 0],
  );
  const resumenRecoger = calcularResumenPedido([ordenRecoger], []);
  assert.deepEqual(
    resumenRecoger,
    {
      subtotalProductos: 100,
      subtotalEnvios: 0,
      subtotalServicios: 0,
      baseGravable: 100,
      iva: 16,
      granTotal: 116,
      listoParaPagar: true,
      motivos: [],
    },
  );
  assert.deepEqual(construirSolicitudCheckout({ items: [recoger] }).partidas, [{ producto_id: 3, cantidad: 1, destino: { tipo: 'recoger_tienda' } }]);
  // El auxilio sin GPS no puede formar una solicitud: nunca se envía un destino sin coordenadas.
  assert.throws(() => construirSolicitudCheckout({ items: [auxilio], coordenadasGps: null }), RangeError);
});