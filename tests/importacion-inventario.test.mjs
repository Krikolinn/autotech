// EXCEL-1: pruebas de PostgreSQL real, ejecutar donde se permitan puertos locales.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARCHIVOS = [
  'tests/sql/supabase-shim.sql',
  'tests/sql/esquema-base.sql',
  'tests/sql/inventario-excel-schema.sql',
  'supabase/migrations/20261102_endurecimiento_rls.sql',
  'supabase/migrations/20261103_checkout_servidor.sql',
  'supabase/migrations/20261103_pg_trgm_fuera_de_public.sql',
  'supabase/migrations/20261103_rls_rendimiento.sql',
  'supabase/migrations/20261103_modo_demo.sql',
  'supabase/migrations/20261104_personal_por_refaccionaria.sql',
  'supabase/migrations/20261105_administracion_personal.sql',
  'supabase/migrations/20261105_bandeja_pedidos_negocio.sql',
  'supabase/migrations/20261106_comisiones.sql',
  'supabase/migrations/20261106_reservas_y_estados.sql',
  'tests/sql/pg-cron-shim.sql',
  'supabase/migrations/20261107_vencimientos_y_limites.sql',
  'supabase/migrations/20261108_datos_fiscales_y_conciliacion.sql',
  'supabase/migrations/20261109_horarios_negocio.sql',
  'supabase/migrations/20261110_proveedores_auxilio.sql',
  'supabase/migrations/20261111_solicitudes_servicio.sql',
  'supabase/migrations/20261112_srv_mantenimiento_cron.sql',
  'supabase/migrations/20261113_srv_privacidad_columnas.sql',
  'supabase/migrations/20261114_proteccion_negocios.sql',
  'supabase/migrations/20261115_alta_comercial.sql',
  'supabase/migrations/20261116_importacion_inventario.sql',
  'supabase/migrations/20261117_demo_y_publicacion.sql',
].map(p => path.join(RAIZ, p));
const leer = p => readFileSync(path.join(RAIZ, p), 'utf8');
const MIGRACION = leer('supabase/migrations/20261116_importacion_inventario.sql');
const REVERSION = leer('supabase/operaciones/reversion_importacion_20261116.sql');
const usuarios = Object.fromEntries(['empleado', 'ajeno', 'cliente', 'superadmin'].map((n, i) =>
  [n, `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`]));
const como = n => n === 'anon' ? { rol: 'anon' } : { rol: 'authenticated', usuario: usuarios[n] };
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios PostgreSQL; define AUTOTECH_PG_BIN.';
const prueba = (n, fn) => test(`[EXCEL-1] ${n}`, { skip: omitir }, fn);
const literal = v => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
const fila = (extras = {}) => ({ fila: 2, sku: ' pieza-1 ', nombre: 'Pieza', cantidad: 10,
  precio_venta: 100, precio_compra: 50, categoria_id: 1, ...extras });
const consulta = (filas, modo = 'aplicar', negocio = 1) =>
  `SELECT public.negocio_importar_inventario(${negocio},${literal(filas)},'${modo}');`;
let pg;
function sql(q, n) { const r = pg.ejecutar(q, n ? como(n) : undefined); assert.ok(r.ok, r.mensaje); return r.salida; }
const json = (q, n) => JSON.parse(sql(q, n));
const importar = (filas, modo = 'aplicar', n = 'empleado', negocio = 1) => json(consulta(filas, modo, negocio), n);
function rechaza(q, n = 'empleado', codigo = '42501') {
  sql(`DO $prueba$ BEGIN
    BEGIN EXECUTE $consulta$${q}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN RETURN; END;
    RAISE EXCEPTION 'La consulta debió fallar con SQLSTATE ${codigo}';
  END $prueba$;`, n);
}
const snapshot = () => json(`SELECT jsonb_build_object(
  'productos',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY id),'[]') FROM public.productos p),
  'costos',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY producto_id),'[]') FROM public.productos_costos c),
  'lotes',(SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY id),'[]') FROM public.lotes_importacion_excel l),
  'movimientos',(SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id),'[]') FROM public.movimientos_inventario m),
  'auditoria',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY id),'[]') FROM public.auditoria_administrativa a));`);

before(async () => { if (!omitir) pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS }); });
after(() => pg?.detener());
beforeEach(() => {
  if (omitir) return;
  sql(`TRUNCATE public.refaccionarias,public.establecimientos_servicio,public.categorias,
    public.profiles,auth.users RESTART IDENTITY CASCADE;
    INSERT INTO auth.users(id,email) VALUES ${Object.entries(usuarios).map(([n,id]) => `('${id}','${n}@excel.test')`).join(',')};
    INSERT INTO public.profiles(id,rol) VALUES ${Object.entries(usuarios).map(([n,id]) => `('${id}','${n === 'ajeno' ? 'empleado' : n}')`).join(',')};
    INSERT INTO public.categorias(id,nombre) VALUES(1,'Prueba');
    INSERT INTO public.refaccionarias(id,nombre_comercial,direccion_base,abierto_24h)
      VALUES(1,'Negocio 1','Calle 1',true),(2,'Negocio 2','Calle 2',true);
    INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio)
      VALUES('${usuarios.empleado}',1,'empleado'),('${usuarios.ajeno}',2,'empleado');
    UPDATE public.configuracion_publica SET valor='false' WHERE clave='modo_demo';`);
  // Negocios legados del fixture: continúan publicados y vendibles.
  sql('UPDATE public.refaccionarias SET publicado_en=now();');
});

prueba('validar no escribe; informa SKU normalizado y existencia disponible', () => {
  const antes = snapshot();
  const r = importar([fila()], 'validar');
  assert.equal(r.ok, true); assert.equal(r.lote_id, null); assert.equal(r.modo, 'validar');
  assert.deepEqual(r.totales, { filas: 1, nuevas: 1, actualizadas: 0, sin_cambios: 0, errores: 0 });
  assert.deepEqual(r.cambios[0], { fila: 2, sku: 'PIEZA-1', accion: 'nueva', stock_antes: 0, stock_despues: 10, precio_antes: null, precio_despues: 100 });
  assert.match(r.semantica_stock, /física total/); assert.deepEqual(snapshot(), antes);
});

prueba('una fila mala impide altas, updates, costos, lote y auditoría; informa fila/campo', () => {
  importar([fila()]); const antes = snapshot();
  const r = importar([fila({ cantidad: 4 }), fila({ fila: 17, sku: 'NUEVA' }), fila({ fila: 29, sku: 'MALA', precio_venta: 0 })]);
  assert.equal(r.ok, false); assert.equal(r.lote_id, null);
  assert.deepEqual(r.errores.map(e => [e.fila, e.campo]), [[29, 'precio_venta']]);
  assert.deepEqual(snapshot(), antes);
});

prueba('duplica SKU normalizado en archivo, incluyendo numero_parte', () => {
  const antes = snapshot();
  const r = importar([fila(), fila({ fila: 8, sku: '', numero_parte: 'PIEZA-1' })]);
  assert.equal(r.ok, false); assert.equal(r.totales.errores, 2);
  assert.deepEqual(r.errores.map(e => [e.fila, e.campo]), [[2, 'sku'], [8, 'sku']]);
  assert.deepEqual(snapshot(), antes);
});

prueba('alta, actualización, reducción a cero, costos, sin cambios, movimientos, lote y auditoría coherentes', () => {
  const alta = importar([fila(), fila({ fila: 3, sku: 'CERO', cantidad: 0 })]);
  assert.ok(alta.lote_id);
  const antes = snapshot();
  assert.equal(antes.movimientos.length, 1); assert.equal(antes.movimientos[0].tipo_movimiento, 'entrada_compra');
  const r = importar([fila({ cantidad: 15, precio_venta: 120, precio_compra: 60 })]);
  assert.equal(r.totales.actualizadas, 1);
  const s = snapshot(), p = s.productos.find(p => p.sku === 'PIEZA-1');
  assert.equal(p.stock, 15); assert.equal(p.stock_actual, 15);
  assert.equal(p.precio, 120); assert.equal(p.precio_venta_publico, 120);
  assert.equal(s.costos.find(c => c.producto_id === p.id).precio_compra_mayorista, 60);
  const m = s.movimientos.at(-1);
  assert.equal(m.tipo_movimiento, 'entrada_ajuste'); assert.equal(m.cantidad, 5); assert.equal(m.lote_id, r.lote_id);
  assert.equal(m.usuario_id, usuarios.empleado); assert.equal(m.notas, `Importación Excel lote ${r.lote_id}`);
  assert.equal(s.lotes.at(-1).inversion_total, 300); assert.equal(s.lotes.at(-1).piezas_actualizadas, 1);
  assert.equal(s.auditoria.at(-1).accion, 'importar_inventario');
  assert.deepEqual(s.auditoria.at(-1).detalle, { lote_id: r.lote_id, totales: r.totales, es_demo: false });
  const validacion = importar([fila({ cantidad: 3, precio_venta: 110, precio_compra: 40 })], 'validar');
  assert.equal(validacion.totales.actualizadas, 1); assert.deepEqual(snapshot(), s);
  const quieto = importar([fila({ cantidad: 15, precio_venta: 120, precio_compra: 60 })]);
  assert.equal(quieto.totales.sin_cambios, 1); assert.equal(snapshot().movimientos.length, s.movimientos.length);
  assert.deepEqual(snapshot().productos, s.productos); assert.deepEqual(snapshot().costos, s.costos);
  const cero = importar([fila({ cantidad: 0 })]);
  assert.equal(cero.cambios[0].stock_despues, 0);
  assert.equal(snapshot().movimientos.at(-1).tipo_movimiento, 'salida_ajuste');
  assert.equal(snapshot().movimientos.at(-1).cantidad, 15);
  assert.equal(snapshot().productos.find(producto => producto.id === p.id).stock, 0);
});

prueba('fallo durante aplicación revierte incluso el lote y sus movimientos', () => {
  const antes = snapshot();
  sql(`CREATE FUNCTION public.excel_fallar_auditoria() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Fallo de auditoría de prueba'; END $$;
    CREATE TRIGGER excel_fallo BEFORE INSERT ON public.auditoria_administrativa FOR EACH ROW EXECUTE FUNCTION public.excel_fallar_auditoria();`);
  try { rechaza(consulta([fila()]), 'empleado', 'P0001'); assert.deepEqual(snapshot(), antes); }
  finally { sql('DROP TRIGGER excel_fallo ON public.auditoria_administrativa; DROP FUNCTION public.excel_fallar_auditoria();'); }
});

prueba('reservas reales de checkout: físico menos activas; nunca repone stock reservado', () => {
  importar([fila()]);
  const id = Number(sql("SELECT id FROM public.productos WHERE sku='PIEZA-1';"));
  const pedido = json(`SELECT public.checkout_crear_pedido(${literal({ partidas: [{ producto_id: id, cantidad: 3, destino: { tipo: 'recoger_tienda' } }] })});`, 'cliente');
  assert.ok(pedido.pedido_id);
  // Una reserva vencida sigue activa hasta que el proceso de cierre la libere.
  sql("UPDATE public.reservas_stock SET expira_en=now()-interval '1 minute';");
  const reservas = sql('SELECT jsonb_agg(to_jsonb(r)) FROM public.reservas_stock r;');
  const antes = snapshot();
  const malo = importar([fila({ cantidad: 2 })]); assert.equal(malo.ok, false);
  assert.equal(malo.errores[0].campo, 'cantidad'); assert.deepEqual(snapshot(), antes);
  const r = importar([fila({ cantidad: 8 })]); assert.equal(r.ok, true);
  assert.equal(r.cambios[0].stock_antes, 7); assert.equal(r.cambios[0].stock_despues, 5);
  assert.equal(sql(`SELECT stock || ':' || stock_actual || ':' || stock_reservado FROM public.productos WHERE id=${id};`), '5:5:3');
  assert.equal(sql('SELECT jsonb_agg(to_jsonb(r)) FROM public.reservas_stock r;'), reservas);
  assert.equal(snapshot().movimientos.at(-1).cantidad, 2);
  assert.equal(importar([fila({ cantidad: 8 })]).totales.sin_cambios, 1);
  const igualReserva = importar([fila({ cantidad: 3 })]); assert.equal(igualReserva.cambios[0].stock_despues, 0);
  // Liberación posterior suma solo lo reservado, conservando el físico importado.
  sql(`SELECT public.cliente_cancelar_suborden((SELECT id FROM public.sub_ordenes_envio WHERE pedido_id=${pedido.pedido_id}),'Cancelación de prueba');`, 'cliente');
  assert.equal(sql(`SELECT stock || ':' || stock_reservado FROM public.productos WHERE id=${id};`), '3:0');
});

prueba('negocio ajeno, anon, cliente, empleado ajeno y claim ausente denegados; superadmin autorizado', () => {
  const antes = snapshot();
  for (const n of ['anon', 'cliente', 'ajeno']) rechaza(consulta([fila()]), n);
  rechaza(consulta([fila()], 'validar', 2));
  rechaza(consulta([fila()], 'aplicar', 2));
  const sinClaim = pg.ejecutar(consulta([fila()]), { rol: 'authenticated' }); assert.equal(sinClaim.ok, false);
  assert.deepEqual(snapshot(), antes);
  assert.equal(importar([fila()], 'aplicar', 'superadmin', 2).ok, true);
  // El mismo SKU en otro negocio no afecta el catálogo propio.
  assert.equal(importar([fila()]).totales.nuevas, 1);
  assert.equal(sql('SELECT count(*) FROM public.productos;'), '2');
});

prueba('negocio inactivo y suspendido por alta denegados incluso a superadmin', () => {
  sql('UPDATE public.refaccionarias SET activa=false WHERE id=1;');
  for (const n of ['empleado', 'superadmin']) rechaza(consulta([fila()]), n);
  sql(`UPDATE public.refaccionarias SET activa=true WHERE id=1;
    INSERT INTO public.solicitudes_alta_comercial(solicitante_id,estado,refaccionaria_id)
      VALUES('${usuarios.cliente}','suspendida',1);`);
  const antes = snapshot();
  for (const n of ['empleado', 'superadmin']) rechaza(consulta([fila()], 'validar'), n);
  assert.deepEqual(snapshot(), antes);
});

prueba('DEMO se hereda del negocio, ignorando marcas del navegador', () => {
  sql('UPDATE public.refaccionarias SET es_demo=true WHERE id=1;');
  const r = importar([fila({ es_demo: false })]);
  assert.equal(r.es_demo, true); assert.equal(snapshot().productos[0].es_demo, true);
  sql('UPDATE public.refaccionarias SET es_demo=false WHERE id=2;');
  assert.equal(importar([fila({ es_demo: true })], 'aplicar', 'ajeno', 2).es_demo, false);
  assert.equal(snapshot().productos.find(p => p.refaccionaria_id === 2).es_demo, false);
});

prueba('tipos, precios, cantidades, categoría, longitudes y años por fila/campo sin escribir', () => {
  const casos = [['sku', ''], ['nombre', ''], ['nombre', 'x'.repeat(201)], ['marca_pieza', 'x'.repeat(101)],
    ['imagen_url', 'x'.repeat(2049)], ['descripcion', 'x'.repeat(4001)], ['cantidad', -1], ['cantidad', 1.5],
    ['cantidad', null], ['cantidad', 2147483648], ['precio_compra', -1], ['precio_compra', '2'],
    ['precio_venta', 0], ['precio_venta', 1.001], ['precio_venta', 100000000], ['categoria_id', 999],
    ['anos_compatible', '2025-2015'], ['anos_compatible', '1800'], ['anos_compatible', '9999'], ['anos_compatible', '<script>']];
  const antes = snapshot();
  for (const [campo, valor] of casos) {
    const r = importar([fila({ [campo]: valor })]); assert.equal(r.ok, false, campo);
    assert.equal(r.errores[0].fila, 2); assert.equal(r.errores[0].campo, campo);
  }
  assert.deepEqual(snapshot(), antes);
  assert.equal(importar([fila({ anos_compatible: '2015-2020, 2023' })], 'validar').ok, true);
  const decimalEntero = consulta([fila()], 'validar').replace('"cantidad":10', '"cantidad":10.0').replace('"categoria_id":1', '"categoria_id":1.0');
  assert.equal(json(decimalEntero, 'empleado').ok, true);
});

prueba('límites de filas y JSON, modo, forma y total de inversión', () => {
  const antes = snapshot();
  rechaza(consulta(Array.from({ length: 2001 }, (_, i) => fila({ sku: `SKU-${i}` }))), 'empleado', '22023');
  for (const filas of [null, {}, []]) rechaza(consulta(filas), 'empleado', '22023');
  rechaza(consulta([fila()], 'otro'), 'empleado', '22023');
  rechaza(consulta([fila({ descripcion: 'x'.repeat(8388609) })]), 'empleado', '22023');
  const maximo = importar(Array.from({ length: 2000 }, (_, i) => fila({ fila: i + 2, sku: `SKU-${i}`, cantidad: 0 })), 'validar');
  assert.equal(maximo.ok, true); assert.equal(maximo.cambios.length, 2000);
  const grande = importar([fila({ cantidad: 1000000, precio_compra: 99999999 })]);
  assert.equal(grande.ok, false); assert.equal(grande.errores[0].campo, 'inversion_total');
  assert.deepEqual(snapshot(), antes);
});

async function esperarSQL(q) {
  const fin = Date.now() + 5000;
  while (Date.now() < fin) {
    if (sql(q) === 't') return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail('No se observó el bloqueo PostgreSQL esperado');
}
prueba('concurrencia real: dos importaciones del mismo negocio se serializan y otro negocio avanza', async () => {
  const primera = pg.ejecutarAsync(`SET LOCAL application_name='excel-primera'; ${consulta([fila()])} SELECT pg_sleep(1.5);`, como('empleado'));
  await esperarSQL("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='excel-primera' AND wait_event='PgSleep');");
  const segunda = pg.ejecutarAsync(`SET LOCAL application_name='excel-segunda'; ${consulta([fila({ cantidad: 12 })])}`, como('empleado'));
  await esperarSQL("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='excel-segunda' AND wait_event='advisory');");
  const otra = importar([fila()], 'aplicar', 'ajeno', 2); assert.equal(otra.ok, true);
  const resultados = await Promise.all([primera, segunda]);
  for (const r of resultados) assert.ok(r.ok, r.mensaje);
  const r = JSON.parse(resultados[1].salida); assert.equal(r.totales.actualizadas, 1);
  assert.equal(r.cambios[0].stock_antes, 10); assert.equal(r.cambios[0].stock_despues, 12);
  assert.equal(sql('SELECT stock FROM public.productos WHERE refaccionaria_id=1;'), '12');
  assert.equal(sql('SELECT count(*) FROM public.lotes_importacion_excel WHERE refaccionaria_id=1;'), '2');
});

prueba('reversión conserva inventario y trazas, retira RPC y permite reaplicación', () => {
  importar([fila()]); const antes = snapshot();
  sql(REVERSION); sql(REVERSION);
  assert.deepEqual(snapshot(), antes);
  assert.equal(sql("SELECT to_regprocedure('public.negocio_importar_inventario(bigint,jsonb,text)') IS NULL;"), 't');
  sql(MIGRACION); sql(MIGRACION);
  assert.deepEqual(snapshot(), antes);
  assert.equal(importar([fila()], 'validar').totales.sin_cambios, 1);
  rechaza(consulta([fila()]), 'anon');
});
