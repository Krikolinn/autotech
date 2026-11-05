// Reversión SRV: PostgreSQL efímero con la cadena completa. No usa Supabase remoto.
// Sin binarios PostgreSQL los casos se omiten; node --check solo valida JavaScript.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRV = [
  'supabase/migrations/20261110_proveedores_auxilio.sql',
  'supabase/migrations/20261111_solicitudes_servicio.sql',
  'supabase/migrations/20261112_srv_mantenimiento_cron.sql',
  'supabase/migrations/20261113_srv_privacidad_columnas.sql',
];
const ARCHIVOS = [
  'tests/sql/supabase-shim.sql',
  'tests/sql/esquema-base.sql',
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
  ...SRV,
  'supabase/migrations/20261114_proteccion_negocios.sql',
  'supabase/migrations/20261115_alta_comercial.sql',
  'supabase/migrations/20261116_importacion_inventario.sql',
  'supabase/migrations/20261117_demo_y_publicacion.sql',
].map(p => path.join(RAIZ, p));
const leer = p => readFileSync(path.join(RAIZ, p), 'utf8');
const REVERSION = leer('supabase/operaciones/reversion_srv_20261110.sql');
// Inventario independiente del script de reversión: detecta cualquier función omitida.
const FUNCIONES_SRV = SRV.flatMap(p => [...leer(p).matchAll(/^CREATE(?: OR REPLACE)? FUNCTION ((?:public|privado)\.\w+)\(/gm)].map(m => m[1]));
const TABLAS_SRV = [
  'public.codigos_cierre_servicio', 'public.historial_solicitud_servicio',
  'public.ofertas_servicio', 'public.solicitudes_servicio', 'privado.transiciones_solicitud_servicio',
  'public.disponibilidad_proveedor', 'public.cobertura_proveedor', 'public.capacidades_proveedor',
  'public.personal_establecimiento', 'public.categorias_servicio',
];
const CLAVES_SRV = ['solicitud_servicio_minutos', 'oferta_servicio_minutos', 'solicitudes_servicio_por_hora',
  'retencion_ubicacion_dias', 'disponibilidad_horas_max', 'piloto_servicios'];
const lista = valores => valores.map(v => `'${v}'`).join(',');
const CLIENTE = '00000000-0000-0000-0000-0000000000c1';
const PROVEEDOR = '00000000-0000-0000-0000-0000000000b1';
const SUPERADMIN = '00000000-0000-0000-0000-0000000000a1';
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL; define AUTOTECH_PG_BIN para ejecutarlas.';

function ejecutar(pg, consulta, usuario) {
  const r = pg.ejecutar(consulta, usuario ? { rol: 'authenticated', usuario } : undefined);
  assert.ok(r.ok, r.mensaje);
  return r.salida;
}
const json = (pg, consulta, usuario) => JSON.parse(ejecutar(pg, consulta, usuario));
const filas = (pg, tabla, condicion = 'true') => json(pg, `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), '[]')
  FROM ${tabla} t WHERE ${condicion};`);
const columnaLedger = pg => ejecutar(pg, `SELECT count(*) FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'comisiones_ledger' AND column_name = 'solicitud_servicio_id';`);
const funcionesSrv = pg => json(pg, `SELECT coalesce(jsonb_object_agg(p.oid::regprocedure::text, md5(p.prosrc)), '{}')
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname || '.' || p.proname IN (${lista(FUNCIONES_SRV)});`);
const funcionesRefacciones = pg => json(pg, `SELECT jsonb_object_agg(p.oid::regprocedure::text, md5(p.prosrc))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE (n.nspname = 'public' AND p.proname IN ('checkout_crear_pedido', 'negocio_confirmar_entrega', 'liberar_reservas_vencidas'))
    OR (n.nspname = 'privado' AND p.proname = 'devengar_comision_suborden');`);

function ajenos(pg) {
  return {
    funciones: funcionesRefacciones(pg),
    tablas: Object.fromEntries(['refaccionarias', 'establecimientos_servicio', 'productos', 'pedidos',
      'sub_ordenes_envio', 'pedido_items', 'reservas_stock', 'comisiones_reglas', 'auditoria_administrativa']
      .map(t => [t, filas(pg, `public.${t}`)])),
    // La columna SRV se elimina de toda la tabla; los demás campos de refacciones quedan iguales.
    ledger: json(pg, `SELECT coalesce(jsonb_agg(to_jsonb(l) - 'solicitud_servicio_id' ORDER BY id), '[]')
      FROM public.comisiones_ledger l WHERE linea = 'refacciones';`),
    configuracion: filas(pg, 'public.configuracion_publica', `clave NOT IN (${lista(CLAVES_SRV)})`),
    jobReservas: filas(pg, 'cron.job', "jobname = 'autotech_liberar_reservas'"),
  };
}

function estadoCompleto(pg) {
  return {
    ajenos: ajenos(pg),
    tablas: Object.fromEntries(TABLAS_SRV.map(t => [t, filas(pg, t)])),
    funciones: funcionesSrv(pg),
    ledger: filas(pg, 'public.comisiones_ledger'),
    columna: columnaLedger(pg),
    configuracion: filas(pg, 'public.configuracion_publica'),
    jobs: filas(pg, 'cron.job'),
    politicas: filas(pg, 'pg_catalog.pg_policies'),
    restricciones: ejecutar(pg, `SELECT md5(string_agg(oid::text || ':' || pg_get_constraintdef(oid), '|' ORDER BY oid)) FROM pg_constraint;`),
  };
}

async function escenario(t, { demo = true, conTarifa = false } = {}) {
  const pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS });
  t.after(() => pg.detener());
  // Retira primero AUTO/EXCEL: después este contrato aísla la reversión histórica SRV.
  ejecutar(pg, leer('supabase/operaciones/reversion_demo_publicacion_20261117.sql'));
  ejecutar(pg, leer('supabase/operaciones/reversion_importacion_20261116.sql'));
  ejecutar(pg, `
    INSERT INTO auth.users (id, email) VALUES ('${CLIENTE}', 'cliente@srv.test'),
      ('${PROVEEDOR}', 'proveedor@srv.test'), ('${SUPERADMIN}', 'super@srv.test');
    INSERT INTO public.profiles (id, rol) VALUES ('${CLIENTE}', 'cliente'),
      ('${PROVEEDOR}', 'empleado'), ('${SUPERADMIN}', 'superadmin');
    INSERT INTO public.establecimientos_servicio
      (id, tipo, nombre, latitud, longitud, activo, verificado, es_demo)
      VALUES (1, 'electrico_automotriz', 'Baterías SRV', 0, 0, true, true, ${demo});
    INSERT INTO public.personal_establecimiento (usuario_id, establecimiento_id, rol_negocio)
      VALUES ('${PROVEEDOR}', 1, 'admin');
    INSERT INTO public.capacidades_proveedor (establecimiento_id, categoria) VALUES (1, 'bateria');
    INSERT INTO public.cobertura_proveedor (establecimiento_id, centro_lat, centro_lng, radio_km) VALUES (1, 0, 0, 10);
    UPDATE public.configuracion_publica SET valor = '${demo}' WHERE clave = 'modo_demo';
    UPDATE public.configuracion_publica SET valor = '0.16' WHERE clave = 'tasa_iva';
    -- Datos ajenos que la reversión debe preservar, incluida una reserva activa.
    INSERT INTO public.categorias (id, nombre) VALUES (1, 'Prueba') ON CONFLICT DO NOTHING;
    -- Abierta 24 h: un negocio real sin horario no recibe reservas (guardia de 20261109).
    INSERT INTO public.refaccionarias (id, nombre_comercial, direccion_base, abierto_24h) VALUES (1, 'Refacciones', 'Dirección A', true);
    INSERT INTO public.productos (id, refaccionaria_id, nombre, sku, stock, stock_actual, stock_reservado)
      VALUES (500, 1, 'Pieza reservada', 'SRV-500', 7, 7, 3);
    INSERT INTO public.pedidos (id, user_id, total, estado) VALUES (900, '${CLIENTE}', 100, 'Pendiente');
    INSERT INTO public.sub_ordenes_envio (id, pedido_id, refaccionaria_id, tipo_suborden, modalidad_entrega, estado, expira_en)
      VALUES (901, 900, 1, 'refacciones', 'recoger_tienda', 'Pendiente', now() + interval '1 day');
    INSERT INTO public.pedido_items (id, pedido_id, sub_orden_id, producto_id, nombre_producto, cantidad, precio_unitario, subtotal)
      VALUES (902, 900, 901, 500, 'Pieza reservada', 3, 10, 30);
    INSERT INTO public.reservas_stock (pedido_id, sub_orden_id, pedido_item_id, producto_id, refaccionaria_id, cantidad, estado, expira_en)
      VALUES (900, 901, 902, 500, 1, 3, 'activa', now() + interval '1 day');
    INSERT INTO public.comisiones_ledger (linea, base_calculo, estado) VALUES ('refacciones', 100, 'sin_tarifa');
    INSERT INTO public.comisiones_reglas (linea, alcance, tasa) VALUES ('refacciones', 'global', 0.05);
    ${conTarifa ? "INSERT INTO public.comisiones_reglas (linea, alcance, tasa) VALUES ('servicios', 'global', 0.10);" : ''}
  `);
  ejecutar(pg, "SELECT public.admin_verificar_capacidad(1, 'bateria', true);", SUPERADMIN);
  ejecutar(pg, "SELECT public.proveedor_declarar_disponibilidad(1, 'disponible', 1);", PROVEEDOR);
  const { solicitud_id: id } = json(pg, `SELECT public.cliente_crear_solicitud_servicio(
    '{"categoria":"bateria","descripcion":"Necesito pasar corriente","latitud":0,"longitud":0.012,
      "referencia_ubicacion":"Junto al letrero","en_via_rapida":false,"hay_peligro":false}'::jsonb);`, CLIENTE);
  const { oferta_id } = json(pg, `SELECT public.proveedor_enviar_oferta(${id}, 1,
    '{"precio":464,"traslada_iva":true,"alcance":"Paso de corriente"}'::jsonb);`, PROVEEDOR);
  ejecutar(pg, `SELECT public.cliente_aceptar_oferta(${oferta_id});`, CLIENTE);
  ejecutar(pg, `SELECT public.proveedor_actualizar_solicitud(${id}, 'en_camino');
    SELECT public.proveedor_actualizar_solicitud(${id}, 'en_servicio');`, PROVEEDOR);
  const codigo = ejecutar(pg, `SELECT public.cliente_codigo_cierre(${id});`, CLIENTE);
  assert.equal(json(pg, `SELECT public.proveedor_completar_servicio(${id}, '${codigo}', true);`, PROVEEDOR).ok, true);
  assert.equal(ejecutar(pg, `SELECT estado FROM public.solicitudes_servicio WHERE id = ${id};`), 'completada');
  assert.equal(ejecutar(pg, `SELECT es_demo FROM public.solicitudes_servicio WHERE id = ${id};`), demo ? 't' : 'f');
  assert.equal(ejecutar(pg, `SELECT estado FROM public.comisiones_ledger WHERE solicitud_servicio_id = ${id};`), conTarifa ? 'devengada' : 'sin_tarifa');
  return { pg, id };
}

function comprobarRetirada(pg) {
  assert.equal(ejecutar(pg, `SELECT count(*) FROM unnest(ARRAY[${lista(TABLAS_SRV)}]) AS t(nombre)
    WHERE to_regclass(t.nombre) IS NOT NULL;`), '0');
  assert.deepEqual(funcionesSrv(pg), {});
  assert.equal(ejecutar(pg, "SELECT count(*) FROM cron.job WHERE jobname = 'autotech_mantenimiento_servicios';"), '0');
  assert.equal(ejecutar(pg, `SELECT count(*) FROM public.configuracion_publica WHERE clave IN (${lista(CLAVES_SRV)});`), '0');
  assert.equal(columnaLedger(pg), '0');
  assert.equal(ejecutar(pg, "SELECT count(*) FROM pg_policies WHERE policyname = 'ledger_lectura_establecimiento';"), '0');
  assert.equal(ejecutar(pg, "SELECT count(*) FROM pg_trigger WHERE tgname IN ('oferta_servicio_inmutable', 'asignacion_servicio_inmutable');"), '0');
  assert.equal(ejecutar(pg, `SELECT count(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'auditoria_administrativa' AND column_name = 'establecimiento_id';`), '1');
}

function comprobarLedger(pg, anterior) {
  const fila = json(pg, `SELECT to_jsonb(l) FROM public.comisiones_ledger l WHERE id = ${anterior.id};`);
  const { solicitud_servicio_id: referencia, ...conservado } = anterior;
  assert.ok(referencia);
  assert.deepEqual(fila, { ...conservado, notas: `${anterior.notas}\nsolicitud de servicio retirada en reversión SRV` });
}

test('[reversión SRV] DEMO sin tarifa: retira SRV y conserva ledger, auditoría, reservas y refacciones', { skip: omitir }, async t => {
  const { pg, id } = await escenario(t);
  const antes = ajenos(pg);
  assert.equal(Object.keys(antes.funciones).length, 4);
  assert.equal(antes.jobReservas.length, 1);
  assert.ok(antes.tablas.auditoria_administrativa.length > 0);
  const ledger = json(pg, `SELECT to_jsonb(l) FROM public.comisiones_ledger l WHERE solicitud_servicio_id = ${id};`);
  ejecutar(pg, REVERSION);
  comprobarRetirada(pg);
  comprobarLedger(pg, ledger);
  assert.deepEqual(ajenos(pg), antes);
  assert.equal(ejecutar(pg, 'SELECT count(*) FROM public.auditoria_administrativa;'), String(antes.tablas.auditoria_administrativa.length));
});

test('[reversión SRV] comisión devengada aborta sin cambios, incluso con confirmación; anulada se conserva', { skip: omitir }, async t => {
  const { pg, id } = await escenario(t, { conTarifa: true });
  const antes = estadoCompleto(pg);
  const r = pg.ejecutar("SET autotech.reversion_srv_confirmada = 'si';\n" + REVERSION);
  assert.equal(r.ok, false);
  assert.match(r.mensaje, /comisiones de servicios con efecto contable/);
  assert.deepEqual(estadoCompleto(pg), antes);
  ejecutar(pg, `UPDATE public.comisiones_ledger SET estado = 'anulada' WHERE solicitud_servicio_id = ${id};`);
  const ledger = json(pg, `SELECT to_jsonb(l) FROM public.comisiones_ledger l WHERE solicitud_servicio_id = ${id};`);
  ejecutar(pg, REVERSION);
  comprobarRetirada(pg);
  comprobarLedger(pg, ledger);
});

test('[reversión SRV] solicitud real exige confirmación exacta en la misma sesión', { skip: omitir }, async t => {
  const { pg, id } = await escenario(t, { demo: false });
  const antes = estadoCompleto(pg);
  for (const valor of [null, 'no', 'SI']) {
    const r = pg.ejecutar((valor === null ? '' : `SET autotech.reversion_srv_confirmada = '${valor}';\n`) + REVERSION);
    assert.equal(r.ok, false);
    assert.match(r.mensaje, /solicitudes reales/);
    assert.deepEqual(estadoCompleto(pg), antes);
  }
  const ledger = json(pg, `SELECT to_jsonb(l) FROM public.comisiones_ledger l WHERE solicitud_servicio_id = ${id};`);
  ejecutar(pg, "SET autotech.reversion_srv_confirmada = 'si';\n" + REVERSION);
  comprobarRetirada(pg);
  comprobarLedger(pg, ledger);
  assert.deepEqual(ajenos(pg), antes.ajenos);
});

test('[reversión SRV] reejecución, reaplicación conservando auditoría y un solo job; funciona sin cron', { skip: omitir }, async t => {
  const { pg } = await escenario(t);
  const antes = ajenos(pg);
  ejecutar(pg, REVERSION);
  const ledger = filas(pg, 'public.comisiones_ledger');
  ejecutar(pg, REVERSION);
  comprobarRetirada(pg);
  assert.deepEqual(filas(pg, 'public.comisiones_ledger'), ledger); // No duplica la nota.
  assert.deepEqual(ajenos(pg), antes);

  // La migración original se reaplica tal cual: conserva la columna histórica de auditoría (IF NOT EXISTS).
  ejecutar(pg, leer(SRV[0]));
  ejecutar(pg, leer(SRV[1]));
  ejecutar(pg, leer(SRV[2]));
  ejecutar(pg, leer(SRV[2])); // El programador reemplaza el mismo job.
  ejecutar(pg, leer(SRV[3]));
  ejecutar(pg, leer(SRV[3])); // Los privilegios de columna también son reaplicables.
  assert.equal(ejecutar(pg, `SELECT count(*) FROM unnest(ARRAY[${lista(TABLAS_SRV)}]) AS t(nombre)
    WHERE to_regclass(t.nombre) IS NOT NULL;`), String(TABLAS_SRV.length));
  assert.equal(Object.keys(funcionesSrv(pg)).length, FUNCIONES_SRV.length);
  assert.equal(ejecutar(pg, `SELECT count(*) FROM public.configuracion_publica WHERE clave IN (${lista(CLAVES_SRV)});`), String(CLAVES_SRV.length));
  assert.equal(columnaLedger(pg), '1');
  assert.equal(ejecutar(pg, "SELECT count(*) FROM cron.job WHERE jobname = 'autotech_mantenimiento_servicios';"), '1');
  assert.deepEqual(ajenos(pg), antes);

  // Retirar solo el shim de cron para probar la rama sin extensión, en esta BD efímera.
  ejecutar(pg, 'DROP SCHEMA cron CASCADE;');
  ejecutar(pg, REVERSION);
  ejecutar(pg, REVERSION);
  assert.equal(ejecutar(pg, "SELECT to_regclass('public.solicitudes_servicio') IS NULL;"), 't');
  assert.deepEqual(funcionesSrv(pg), {});
  assert.deepEqual(funcionesRefacciones(pg), antes.funciones);
});
