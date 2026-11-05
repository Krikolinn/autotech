/* ============================================
   AUTOTECH PRO — tests/checkout-servidor.test.mjs
   Checkout autoritativo en PostgreSQL real (RPC checkout_cotizar / checkout_crear_pedido).
   ============================================
   Levanta un Postgres efímero con el esquema de la base en vivo
   (tests/sql/esquema-base.sql), aplica las migraciones de supabase/migrations/
   y ejecuta las RPC como lo haría PostgREST: rol `authenticated` + claim `sub`.
   Cubre totales (contra logistics-core.js), stock, precios, autorización,
   concurrencia, idempotencia y rollback. Sin binarios de PostgreSQL las
   pruebas quedan OMITIDAS, no aprobadas.
   ============================================ */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';
import { calcularDistanciaKm, calcularTarifaEnvio, cotizarServicio, TASA_IVA } from '../logistics-core.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARCHIVOS = [
  'tests/sql/supabase-shim.sql',
  'tests/sql/esquema-base.sql',
  'supabase/migrations/20261102_endurecimiento_rls.sql',
  'supabase/migrations/20261103_checkout_servidor.sql',
  'supabase/migrations/20261103_rls_rendimiento.sql',
  'supabase/migrations/20261103_modo_demo.sql',
  'supabase/migrations/20261104_personal_por_refaccionaria.sql',
  'supabase/migrations/20261105_administracion_personal.sql',
  'supabase/migrations/20261105_bandeja_pedidos_negocio.sql',
  'supabase/migrations/20261106_comisiones.sql',
  'supabase/migrations/20261106_reservas_y_estados.sql',
  'supabase/migrations/20261107_vencimientos_y_limites.sql',
].map((relativa) => path.join(RAIZ, relativa));
const DATOS = path.join(RAIZ, 'tests/sql/datos-checkout.sql');

const USUARIO_A = '00000000-0000-0000-0000-00000000000a';
const USUARIO_B = '00000000-0000-0000-0000-00000000000b';
const SUCURSAL_1 = { lat: 25.6714, lng: -100.309 };
const SUCURSAL_2 = { lat: 25.7485, lng: -100.3015 };
const CASA_A = { lat: 25.6866, lng: -100.3161 };
const TALLER_1 = { lat: 25.68, lng: -100.32 };
const GRUA_6 = { tarifa_base_servicio: 450, costo_por_km: 22 };

const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL (initdb/pg_ctl/psql); define AUTOTECH_PG_BIN para ejecutarlas.';
let pg = null;

before(async () => {
  if (omitir) return;
  pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS });
});

after(() => { pg?.detener(); });

beforeEach(async () => {
  if (omitir) return;
  const { readFileSync } = await import('node:fs');
  const r = pg.ejecutar(`
    TRUNCATE public.pedido_items, public.sub_ordenes_envio, public.pedidos, public.movimientos_inventario,
             public.direcciones_clientes, public.productos, public.establecimientos_servicio, public.refaccionarias,
             public.categorias, public.profiles, auth.users RESTART IDENTITY CASCADE;
    ${readFileSync(DATOS, 'utf8')}`);
  assert.ok(r.ok, r.mensaje);
});

// ── Helpers ──
const comoA = { rol: 'authenticated', usuario: USUARIO_A };
const comoB = { rol: 'authenticated', usuario: USUARIO_B };

/** Llama una RPC con la solicitud dada; devuelve { ok, datos } o { ok: false, codigo, detalle }. */
function rpc(funcion, solicitud, sesion = comoA) {
  const r = pg.ejecutar(`SELECT public.${funcion}($sol$${JSON.stringify(solicitud)}$sol$::jsonb);`, sesion);
  return r.ok ? { ok: true, datos: JSON.parse(r.salida) } : r;
}

function rpcAsync(funcion, solicitud, sesion, { esperaSegundos = 0 } = {}) {
  const espera = esperaSegundos > 0 ? `SELECT pg_sleep(${esperaSegundos});` : '';
  return pg.ejecutarAsync(`SELECT public.${funcion}($sol$${JSON.stringify(solicitud)}$sol$::jsonb);\n${espera}`, sesion)
    .then((r) => (r.ok ? { ok: true, datos: JSON.parse(r.salida.split('\n')[0]) } : r));
}

const stock = (id) => Number(pg.valor(`SELECT stock_actual FROM public.productos WHERE id = ${id}`));
const contar = (tabla) => Number(pg.valor(`SELECT count(*) FROM public.${tabla}`));
const centavos = (pesos) => Math.round(pesos * 100);

const PARTIDA_SIMPLE = { producto_id: 1, cantidad: 2, destino: { tipo: 'direccion_guardada', direccion_id: 1 } };

// ── Checkout normal ──

test('[checkout servidor] pedido multidestino: totales iguales a logistics-core, stock reservado sin venta', { skip: omitir }, () => {
  const solicitud = {
    partidas: [
      PARTIDA_SIMPLE,
      { producto_id: 2, cantidad: 1, destino: { tipo: 'gps', ...CASA_A } },
      { producto_id: 1, cantidad: 1, destino: { tipo: 'recoger_tienda' } },
    ],
    servicios: [{ tipo: 'grua', establecimiento_id: 6, origen: CASA_A, destino: { tipo: 'taller', establecimiento_id: 1 } }],
    referencias: 'Portón negro',
  };

  const envioDirecto = calcularTarifaEnvio('envio_directo', calcularDistanciaKm(SUCURSAL_1.lat, SUCURSAL_1.lng, CASA_A.lat, CASA_A.lng)).costo;
  const envioExpress = calcularTarifaEnvio('auxilio_vial_express', calcularDistanciaKm(SUCURSAL_2.lat, SUCURSAL_2.lng, CASA_A.lat, CASA_A.lng)).costo;
  const grua = cotizarServicio(GRUA_6, calcularDistanciaKm(CASA_A.lat, CASA_A.lng, TALLER_1.lat, TALLER_1.lng)).total;
  const productos = 450 * 3 + 950;
  const baseC = centavos(productos) + centavos(envioDirecto) + centavos(envioExpress) + centavos(grua);
  const ivaC = Math.round(baseC * TASA_IVA);

  const cotizacion = rpc('checkout_cotizar', solicitud);
  assert.ok(cotizacion.ok, cotizacion.mensaje);
  const { resumen } = cotizacion.datos;
  assert.equal(centavos(resumen.subtotal_productos), centavos(productos));
  assert.equal(centavos(resumen.subtotal_envios), centavos(envioDirecto) + centavos(envioExpress));
  assert.equal(centavos(resumen.subtotal_servicios), centavos(grua));
  assert.equal(centavos(resumen.iva), ivaC);
  assert.equal(centavos(resumen.total), baseC + ivaC);
  assert.equal(stock(1), 5, 'cotizar no toca el stock');
  assert.equal(contar('pedidos'), 0, 'cotizar no crea pedidos');

  const creado = rpc('checkout_crear_pedido', { ...solicitud, total_esperado: resumen.total });
  assert.ok(creado.ok, creado.mensaje);
  const pedidoId = creado.datos.pedido_id;
  assert.equal(creado.datos.repetido, false);

  const pedido = JSON.parse(pg.valor(`SELECT row_to_json(p) FROM public.pedidos p WHERE id = ${pedidoId}`));
  assert.equal(pedido.user_id, USUARIO_A);
  assert.equal(pedido.estado, 'Pendiente');
  assert.equal(pedido.metodo_pago, null, 'no se afirma un método de pago que no se capturó');
  assert.equal(pedido.metodo_entrega, 'multi_destino');
  assert.equal(pedido.notas_cliente, 'Portón negro');
  assert.equal(centavos(Number(pedido.total)), baseC + ivaC);

  // 3 sub-órdenes de refacciones (dir:1|1, gps|2, recoger|1) + 1 de servicio.
  assert.equal(Number(pg.valor(`SELECT count(*) FROM public.sub_ordenes_envio WHERE pedido_id = ${pedidoId} AND tipo_suborden = 'refacciones'`)), 3);
  assert.equal(Number(pg.valor(`SELECT count(*) FROM public.sub_ordenes_envio WHERE pedido_id = ${pedidoId} AND tipo_suborden = 'servicio'`)), 1);
  assert.equal(pg.valor(`SELECT string_agg(tipo_item, ',' ORDER BY id) FROM public.pedido_items WHERE pedido_id = ${pedidoId}`),
    'refaccion,refaccion,refaccion,servicio_grua');
  assert.equal(Number(pg.valor(`SELECT count(*) FROM public.pedido_items WHERE pedido_id = ${pedidoId} AND sub_orden_id IS NULL`)), 0);

  assert.equal(stock(1), 2, '5 − (2 + 1)');
  assert.equal(stock(2), 1, '2 − 1');
  assert.equal(Number(pg.valor('SELECT stock FROM public.productos WHERE id = 1')), 2, 'la columna gemela stock se sincroniza');
  assert.equal(Number(pg.valor(`SELECT count(*) FROM public.movimientos_inventario WHERE pedido_id = ${pedidoId}`)), 0);
  assert.equal(pg.valor(`SELECT string_agg(producto_id || ':' || cantidad, ',' ORDER BY producto_id, cantidad) FROM public.reservas_stock WHERE pedido_id = ${pedidoId}`),
    '1:1,1:2,2:1');
});

test('[checkout servidor] solo servicios: servicio móvil sale de la base del proveedor', { skip: omitir }, () => {
  const solicitud = { servicios: [{ tipo: 'vulcanizadora_movil', establecimiento_id: 4, destino: { tipo: 'gps', ...CASA_A } }] };
  const esperado = cotizarServicio({ tarifa_base_servicio: 180, costo_por_km: 10 }, calcularDistanciaKm(25.66, -100.29, CASA_A.lat, CASA_A.lng)).total;
  const r = rpc('checkout_crear_pedido', solicitud);
  assert.ok(r.ok, r.mensaje);
  assert.equal(centavos(r.datos.resumen.subtotal_servicios), centavos(esperado));
  assert.equal(pg.valor(`SELECT metodo_entrega FROM public.pedidos WHERE id = ${r.datos.pedido_id}`), 'solo_servicios');
});

// ── Stock ──

test('[checkout servidor] stock insuficiente: error controlado, sin pedido y sin tocar stock', { skip: omitir }, () => {
  const r = rpc('checkout_crear_pedido', { partidas: [{ ...PARTIDA_SIMPLE, cantidad: 6 }] });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'stock_insuficiente');
  assert.deepEqual(r.detalle.productos, [{ producto_id: 1, nombre: 'Balatas', solicitado: 6, disponible: 5 }]);
  assert.equal(stock(1), 5);
  assert.equal(contar('pedidos'), 0);
});

test('[checkout servidor] partidas repetidas del mismo producto suman contra el stock', { skip: omitir }, () => {
  const r = rpc('checkout_crear_pedido', {
    partidas: [{ ...PARTIDA_SIMPLE, cantidad: 3 }, { producto_id: 1, cantidad: 3, destino: { tipo: 'recoger_tienda' } }],
  });
  assert.equal(r.codigo, 'stock_insuficiente');
  assert.equal(r.detalle.productos[0].solicitado, 6);
  assert.equal(stock(1), 5);
});

// ── Precio ──

test('[checkout servidor] precio cambiado entre la cotización y la confirmación', { skip: omitir }, () => {
  const cotizacion = rpc('checkout_cotizar', { partidas: [PARTIDA_SIMPLE] });
  assert.ok(cotizacion.ok);
  pg.valor('UPDATE public.productos SET precio_venta_publico = 500 WHERE id = 1');

  const r = rpc('checkout_crear_pedido', { partidas: [PARTIDA_SIMPLE], total_esperado: cotizacion.datos.resumen.total });
  assert.equal(r.codigo, 'precio_cambiado');
  assert.equal(r.detalle.resumen.subtotal_productos, 1000);
  assert.equal(r.detalle.partidas[0].precio_unitario, 500);
  assert.equal(contar('pedidos'), 0);
  assert.equal(stock(1), 5);

  const reintento = rpc('checkout_crear_pedido', { partidas: [PARTIDA_SIMPLE], total_esperado: r.detalle.resumen.total });
  assert.ok(reintento.ok, reintento.mensaje);
  assert.equal(Number(pg.valor(`SELECT precio_unitario FROM public.pedido_items WHERE pedido_id = ${reintento.datos.pedido_id}`)), 500);
});

test('[checkout servidor] manipular precio: campos de precio rechazados y total menor no se acepta', { skip: omitir }, () => {
  for (const partida of [{ ...PARTIDA_SIMPLE, precio: 1 }, { ...PARTIDA_SIMPLE, precio_unitario: 1 }, { ...PARTIDA_SIMPLE, subtotal: 1 }]) {
    const r = rpc('checkout_crear_pedido', { partidas: [partida] });
    assert.equal(r.codigo, 'solicitud_invalida');
    assert.equal(r.detalle.motivo, 'campo_no_permitido');
  }
  for (const extra of [{ total: 1 }, { resumen: { total: 1 } }, { subtotal_envios: 0 }]) {
    const r = rpc('checkout_crear_pedido', { partidas: [PARTIDA_SIMPLE], ...extra });
    assert.equal(r.codigo, 'solicitud_invalida');
  }
  const barato = rpc('checkout_crear_pedido', { partidas: [PARTIDA_SIMPLE], total_esperado: 1 });
  assert.equal(barato.codigo, 'precio_cambiado');
  assert.equal(contar('pedidos'), 0);
  assert.equal(stock(1), 5);
});

// ── Producto y cantidades ──

test('[checkout servidor] producto inexistente, inactivo, sin precio o de sucursal cerrada', { skip: omitir }, () => {
  for (const productoId of [9999, 3, 4, 5]) {
    const r = rpc('checkout_crear_pedido', { partidas: [{ producto_id: productoId, cantidad: 1, destino: { tipo: 'recoger_tienda' } }] });
    assert.equal(r.codigo, 'producto_no_disponible', `producto ${productoId}`);
    assert.deepEqual(r.detalle.productos, [{ producto_id: productoId }]);
  }
  assert.equal(contar('pedidos'), 0);
});

test('[checkout servidor] cantidades inválidas', { skip: omitir }, () => {
  for (const cantidad of [0, -1, 1.5, '2', null]) {
    const r = rpc('checkout_crear_pedido', { partidas: [{ ...PARTIDA_SIMPLE, cantidad }] });
    assert.equal(r.codigo, 'cantidad_invalida', `cantidad ${JSON.stringify(cantidad)}`);
  }
  // 100 supera el tope duro (99) y antes el límite anti-abuso provisional de 10 unidades (20261107).
  assert.equal(rpc('checkout_crear_pedido', { partidas: [{ ...PARTIDA_SIMPLE, cantidad: 100 }] }).codigo, 'limite_pedidos');
  const sinCantidad = rpc('checkout_crear_pedido', { partidas: [{ producto_id: 1, destino: { tipo: 'recoger_tienda' } }] });
  assert.equal(sinCantidad.codigo, 'cantidad_invalida');
  for (const productoId of ['1', 1.5, 0, null]) {
    const r = rpc('checkout_crear_pedido', { partidas: [{ ...PARTIDA_SIMPLE, producto_id: productoId }] });
    assert.equal(r.codigo, 'solicitud_invalida', `producto_id ${JSON.stringify(productoId)}`);
  }
  assert.equal(rpc('checkout_crear_pedido', { partidas: [] }).codigo, 'solicitud_invalida');
  assert.equal(rpc('checkout_crear_pedido', []).codigo, 'solicitud_invalida');
  assert.equal(stock(1), 5);
});

test('[checkout servidor] destinos inválidos: coordenadas nulas, dirección sin coordenadas, taller sin verificar', { skip: omitir }, () => {
  const casos = [
    { tipo: 'gps', lat: null, lng: null },
    { tipo: 'gps', lat: '', lng: '' },
    { tipo: 'gps', lat: 91, lng: 0 },
    { tipo: 'pendiente' },
    { tipo: 'direccion_guardada', direccion_id: 3 },
    { tipo: 'taller', establecimiento_id: 2 },
    { tipo: 'taller', establecimiento_id: 6 },
  ];
  for (const destino of casos) {
    const r = rpc('checkout_crear_pedido', { partidas: [{ producto_id: 1, cantidad: 1, destino }] });
    assert.equal(r.codigo, 'destino_invalido', JSON.stringify(destino));
  }
  assert.equal(contar('pedidos'), 0);
});

// ── Autenticación y autorización ──

test('[checkout servidor] sin sesión: anon no puede ejecutar y authenticated sin sub recibe no_autenticado', { skip: omitir }, () => {
  const anon = rpc('checkout_crear_pedido', { partidas: [PARTIDA_SIMPLE] }, { rol: 'anon' });
  assert.equal(anon.ok, false);
  assert.match(anon.codigo, /permission denied for function checkout_crear_pedido/);
  assert.equal(rpc('checkout_cotizar', { partidas: [PARTIDA_SIMPLE] }, { rol: 'anon' }).ok, false);

  const sinSub = rpc('checkout_crear_pedido', { partidas: [PARTIDA_SIMPLE] }, { rol: 'authenticated' });
  assert.equal(sinSub.codigo, 'no_autenticado');
  assert.equal(contar('pedidos'), 0);
});

test('[checkout servidor] comprar para otro usuario: user_id rechazado y dirección ajena rechazada', { skip: omitir }, () => {
  const conUsuario = rpc('checkout_crear_pedido', { partidas: [PARTIDA_SIMPLE], user_id: USUARIO_B });
  assert.equal(conUsuario.codigo, 'solicitud_invalida');
  assert.equal(conUsuario.detalle.campo, 'user_id');

  const direccionAjena = rpc('checkout_crear_pedido', {
    partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'direccion_guardada', direccion_id: 2 } }],
  });
  assert.equal(direccionAjena.codigo, 'destino_invalido');

  const propio = rpc('checkout_crear_pedido', { partidas: [PARTIDA_SIMPLE] }, comoB);
  assert.equal(propio.codigo, 'destino_invalido', 'B no puede usar la dirección 1 de A');

  const valido = rpc('checkout_crear_pedido', { partidas: [PARTIDA_SIMPLE] });
  assert.ok(valido.ok);
  assert.equal(pg.valor(`SELECT user_id FROM public.pedidos WHERE id = ${valido.datos.pedido_id}`), USUARIO_A);
});

test('[checkout servidor] el cliente no puede escribir pedidos, stock, costos ni ver pedidos ajenos', { skip: omitir }, () => {
  const deB = rpc('checkout_crear_pedido', { partidas: [{ producto_id: 2, cantidad: 1, destino: { tipo: 'recoger_tienda' } }] }, comoB);
  assert.ok(deB.ok);

  const insertar = pg.ejecutar(`INSERT INTO public.pedidos (user_id, total) VALUES ('${USUARIO_A}', 1);`, comoA);
  assert.match(insertar.codigo, /permission denied for table pedidos/);
  const insertarAjeno = pg.ejecutar(`INSERT INTO public.pedidos (user_id, total) VALUES ('${USUARIO_B}', 1);`, comoA);
  assert.match(insertarAjeno.codigo, /permission denied/);
  assert.match(pg.ejecutar('UPDATE public.pedidos SET total = 0;', comoA).codigo, /permission denied/);
  assert.match(pg.ejecutar('DELETE FROM public.pedido_items;', comoA).codigo, /permission denied/);
  assert.match(pg.ejecutar("INSERT INTO public.sub_ordenes_envio (pedido_id) VALUES (1);", comoA).codigo, /permission denied/);

  assert.equal(pg.ejecutar('SELECT count(*) FROM public.pedidos;', comoA).salida, '0', 'A no ve el pedido de B');
  assert.equal(pg.ejecutar('SELECT count(*) FROM public.pedidos;', comoB).salida, '1');

  const stockAntes = stock(1);
  assert.equal(pg.ejecutar('UPDATE public.productos SET stock_actual = 999, precio_venta_publico = 1 WHERE id = 1 RETURNING id;', comoA).salida, '');
  assert.equal(stock(1), stockAntes, 'RLS: la actualización no afecta filas');
  assert.match(pg.ejecutar('SELECT public.reducir_stock_producto(1, 5);', comoA).codigo, /permission denied/);
  assert.equal(pg.ejecutar('SELECT count(*) FROM public.productos_costos;', comoA).salida, '0');
  assert.match(pg.ejecutar('SELECT privado.checkout_calcular(\'{}\'::jsonb, null, true);', comoA).codigo, /permission denied/);
});

// ── Concurrencia ──

test('[checkout servidor] dos compras concurrentes sobre el mismo stock: una gana, la otra falla, stock nunca negativo', { skip: omitir }, async () => {
  pg.valor('UPDATE public.productos SET stock_actual = 1 WHERE id = 2');
  const solicitud = { partidas: [{ producto_id: 2, cantidad: 1, destino: { tipo: 'recoger_tienda' } }] };
  // A toma el bloqueo y lo retiene 1 s; B llega mientras tanto y debe esperar y luego ver stock 0.
  const primera = rpcAsync('checkout_crear_pedido', solicitud, comoA, { esperaSegundos: 1 });
  await new Promise((r) => setTimeout(r, 300));
  const segunda = rpcAsync('checkout_crear_pedido', solicitud, comoB);
  const resultados = await Promise.all([primera, segunda]);

  assert.equal(resultados.filter((r) => r.ok).length, 1);
  const fallida = resultados.find((r) => !r.ok);
  assert.equal(fallida.codigo, 'stock_insuficiente');
  assert.equal(stock(2), 0);
  assert.equal(contar('pedidos'), 1);
});

test('[checkout servidor] diez compradores simultáneos por 5 piezas: exactamente 5 pedidos', { skip: omitir }, async () => {
  const solicitud = { partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'recoger_tienda' } }] };
  // Esta prueba mide la concurrencia sobre el stock, no los límites por usuario de 20261107.
  assert.ok(pg.ejecutar("UPDATE public.configuracion_publica SET valor = '100' WHERE clave IN ('max_pedidos_abiertos_usuario', 'max_pedidos_por_hora_usuario');").ok);
  const resultados = await Promise.all(Array.from({ length: 10 }, (_, i) => rpcAsync('checkout_crear_pedido', solicitud, i % 2 ? comoA : comoB)));
  assert.equal(resultados.filter((r) => r.ok).length, 5);
  assert.ok(resultados.filter((r) => !r.ok).every((r) => r.codigo === 'stock_insuficiente'));
  assert.equal(stock(1), 0);
  assert.equal(Number(pg.valor("SELECT coalesce(sum(cantidad), 0) FROM public.reservas_stock WHERE estado = 'activa'")), 5);
  assert.equal(contar('movimientos_inventario'), 0);
});

test('[checkout servidor] compras cruzadas de dos productos en orden inverso no se interbloquean', { skip: omitir }, async () => {
  const ab = { partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'recoger_tienda' } }, { producto_id: 2, cantidad: 1, destino: { tipo: 'recoger_tienda' } }] };
  const ba = { partidas: [...ab.partidas].reverse() };
  const resultados = await Promise.all([
    rpcAsync('checkout_crear_pedido', ab, comoA, { esperaSegundos: 0.5 }),
    rpcAsync('checkout_crear_pedido', ba, comoB, { esperaSegundos: 0.5 }),
  ]);
  assert.ok(resultados.every((r) => r.ok), JSON.stringify(resultados));
  assert.equal(stock(1), 3);
  assert.equal(stock(2), 0);
});

// ── Idempotencia y rollback ──

test('[checkout servidor] misma clave de idempotencia: un solo pedido y un solo descuento', { skip: omitir }, async () => {
  const solicitud = { partidas: [PARTIDA_SIMPLE], clave_idempotencia: '7b1c1a2e-5f4b-4c1e-9d55-0a9a5d3b0c11' };
  const [uno, dos] = await Promise.all([
    rpcAsync('checkout_crear_pedido', solicitud, comoA),
    rpcAsync('checkout_crear_pedido', solicitud, comoA),
  ]);
  assert.ok(uno.ok && dos.ok);
  assert.equal(uno.datos.pedido_id, dos.datos.pedido_id);
  assert.equal([uno.datos.repetido, dos.datos.repetido].filter(Boolean).length, 1);
  assert.equal(contar('pedidos'), 1);
  assert.equal(stock(1), 3);

  const otraPersona = rpc('checkout_crear_pedido', { ...solicitud, partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'recoger_tienda' } }] }, comoB);
  assert.ok(otraPersona.ok);
  assert.notEqual(otraPersona.datos.pedido_id, uno.datos.pedido_id, 'la clave es por usuario');
  assert.equal(rpc('checkout_crear_pedido', { ...solicitud, clave_idempotencia: 'no-es-uuid' }).codigo, 'solicitud_invalida');
});

test('[checkout servidor] rollback: si falla una escritura intermedia no queda pedido parcial ni stock descontado', { skip: omitir }, () => {
  pg.valor(`CREATE OR REPLACE FUNCTION public.falla_prueba() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.producto_id = 2 THEN RAISE EXCEPTION 'falla_simulada'; END IF; RETURN NEW; END; $$;
    CREATE TRIGGER falla_prueba BEFORE INSERT ON public.reservas_stock FOR EACH ROW EXECUTE FUNCTION public.falla_prueba();`);
  try {
    const r = rpc('checkout_crear_pedido', {
      partidas: [PARTIDA_SIMPLE, { producto_id: 2, cantidad: 1, destino: { tipo: 'recoger_tienda' } }],
    });
    assert.equal(r.codigo, 'falla_simulada');
    assert.equal(contar('pedidos'), 0);
    assert.equal(contar('sub_ordenes_envio'), 0);
    assert.equal(contar('pedido_items'), 0);
    assert.equal(contar('movimientos_inventario'), 0);
    assert.equal(stock(1), 5, 'el descuento del producto 1 (anterior al fallo) se revierte');
    assert.equal(stock(2), 2);
  } finally {
    pg.valor('DROP TRIGGER falla_prueba ON public.reservas_stock; DROP FUNCTION public.falla_prueba();');
  }
});

// ── Fase A: un empleado sin refaccionaria asignada conserva el acceso normal ──

test('[checkout servidor] Fase A: empleado sin membresía compra, ve su perfil, sus pedidos y el catálogo, pero no escribe inventario', { skip: omitir }, () => {
  // Así queda la segunda cuenta en producción tras la Fase A: rol 'empleado' y ninguna membresía.
  assert.ok(pg.ejecutar(`INSERT INTO public.profiles (id, rol) VALUES ('${USUARIO_A}', 'empleado')
    ON CONFLICT (id) DO UPDATE SET rol = 'empleado';`).ok);
  assert.equal(pg.valor('SELECT count(*) FROM public.personal_refaccionaria;'), '0');

  assert.ok(rpc('checkout_cotizar', { partidas: [PARTIDA_SIMPLE] }).ok);
  const pedido = rpc('checkout_crear_pedido', { partidas: [PARTIDA_SIMPLE] });
  assert.ok(pedido.ok, pedido.mensaje);

  const ver = (sql) => { const r = pg.ejecutar(sql, comoA); assert.ok(r.ok, r.mensaje); return r.salida; };
  assert.equal(ver(`SELECT rol FROM public.profiles WHERE id = '${USUARIO_A}';`), 'empleado');
  assert.equal(ver('SELECT count(*) FROM public.pedidos;'), '1');
  assert.ok(Number(ver('SELECT count(*) FROM public.productos WHERE activo;')) > 0);

  const escritura = pg.ejecutar("INSERT INTO public.productos (refaccionaria_id, nombre) VALUES (1, 'Sin membresía');", comoA);
  assert.equal(escritura.ok, false, 'sin membresía no debe escribir inventario');
});
