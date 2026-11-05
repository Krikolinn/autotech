// SRV-1b bloques 1+2: PostgreSQL efímero y sesiones PostgREST. Solo fixtures locales.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
  'supabase/migrations/20261110_proveedores_auxilio.sql',
  'supabase/migrations/20261111_solicitudes_servicio.sql',
  'supabase/migrations/20261112_srv_mantenimiento_cron.sql',
  'supabase/migrations/20261113_srv_privacidad_columnas.sql',
  'supabase/migrations/20261114_proteccion_negocios.sql',
  'supabase/migrations/20261115_alta_comercial.sql',
  'supabase/migrations/20261116_importacion_inventario.sql',
  'supabase/migrations/20261117_demo_y_publicacion.sql',
].map(p => path.join(RAIZ, p));
const usuarios = Object.fromEntries([
  'cliente', 'clienteB', 'proveedor', 'proveedorB', 'demo', 'sinVerificar', 'lejos',
  'sinCapacidad', 'sinCobertura', 'inactivo', 'personal', 'sinMembresia', 'superadmin',
].map((nombre, i) => [nombre, `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`]));
const como = nombre => nombre === 'anon' ? { rol: 'anon' }
  : nombre === 'sinSesion' ? { rol: 'authenticated' }
    : { rol: 'authenticated', usuario: usuarios[nombre] };
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL; define AUTOTECH_PG_BIN para ejecutarlas.';
let pg;
before(async () => {
  if (omitir) return;
  pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS });
  for (const tabla of ['solicitudes_servicio', 'ofertas_servicio', 'historial_solicitud_servicio'])
    assert.equal(sql(`SELECT count(*) FROM public.${tabla};`), '0');
  for (const [clave, valor] of [['solicitud_servicio_minutos', '60'], ['oferta_servicio_minutos', '30'],
    ['solicitudes_servicio_por_hora', '3'], ['retencion_ubicacion_dias', '30']])
    assert.equal(sql(`SELECT valor FROM public.configuracion_publica WHERE clave = '${clave}';`), valor);
});
after(() => pg?.detener());
const prueba = (nombre, fn) => test(`[SRV-1b] ${nombre}`, { skip: omitir }, fn);
function sql(consulta, nombre) {
  const r = pg.ejecutar(consulta, nombre ? como(nombre) : undefined);
  assert.ok(r.ok, r.mensaje);
  return r.salida;
}
const json = (consulta, nombre) => JSON.parse(sql(consulta, nombre));
function rechaza(consulta, nombre, codigo = '42501', hint) {
  sql(`DO $prueba$ DECLARE v_hint text; BEGIN
    BEGIN EXECUTE $consulta$${consulta}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN
      GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
      ${hint ? `IF v_hint IS DISTINCT FROM '${hint}' THEN RAISE EXCEPTION 'HINT inesperado: %', v_hint; END IF;` : ''}
      RETURN;
    END;
    RAISE EXCEPTION 'La consulta debió fallar con SQLSTATE ${codigo}';
  END $prueba$;`, nombre);
}
const literal = valor => `$json$${JSON.stringify(valor)}$json$::jsonb`;
const datosSolicitud = (extras = {}) => ({ categoria: 'bateria', descripcion: 'Necesito pasar corriente',
  latitud: 0, longitud: 0.012, referencia_ubicacion: 'Junto al letrero azul',
  en_via_rapida: false, hay_peligro: false, ...extras });
const crearSQL = (datos = datosSolicitud()) => `SELECT public.cliente_crear_solicitud_servicio(${literal(datos)});`;
const crear = (extras = {}, nombre = 'cliente') => json(crearSQL(datosSolicitud(extras)), nombre);
const datosOferta = (extras = {}) => ({ precio: 350.50, traslada_iva: true, alcance: 'Paso de corriente',
  tiempo_estimado_min: 25, condiciones: 'Pago directo en MXN', ...extras });
const ofertarSQL = (sol, est = 1, datos = datosOferta()) =>
  `SELECT public.proveedor_enviar_oferta(${sol}, ${est}, ${literal(datos)});`;
const ofertar = (sol, est = 1, nombre = 'proveedor', extras = {}) => json(ofertarSQL(sol, est, datosOferta(extras)), nombre);
const bandeja = (id = 1, nombre = 'proveedor') => json(`SELECT public.proveedor_bandeja_solicitudes(${id});`, nombre);
const mis = (nombre = 'cliente') => json('SELECT public.cliente_mis_solicitudes();', nombre);
const estado = id => sql(`SELECT estado FROM public.solicitudes_servicio WHERE id = ${id};`);
const disponibilidad = (id = 1, nombre = 'proveedor', valor = 'disponible') =>
  sql(`SELECT public.proveedor_declarar_disponibilidad(${id}, '${valor}', 1);`, nombre);
const aceptar = (id, nombre = 'cliente') => json(`SELECT public.cliente_aceptar_oferta(${id});`, nombre);
const avanzar = (sol, nuevo, nombre = 'proveedor', motivo = 'NULL') =>
  sql(`SELECT public.proveedor_actualizar_solicitud(${sol}, '${nuevo}', ${motivo});`, nombre);
const cancelar = id => sql(`SELECT public.cliente_cancelar_solicitud(${id}, 'Ya no necesito ayuda');`, 'cliente');
const expirarDisponibilidad = (id = 1) => sql(`UPDATE public.disponibilidad_proveedor
  SET declarada_en = now() - interval '2 hours', vigente_hasta = now() - interval '1 hour'
  WHERE establecimiento_id = ${id};`);
// Solo fixtures temporales como postgres; las aserciones de inmutabilidad usan sql sin este bypass.
function fecharFixture(tabla, cambio) {
  const trigger = tabla === 'ofertas_servicio' ? 'oferta_servicio_inmutable' : 'asignacion_servicio_inmutable';
  sql(`DO $fixture$ BEGIN
    ALTER TABLE public.${tabla} DISABLE TRIGGER ${trigger};
    UPDATE public.${tabla} SET ${cambio};
    ALTER TABLE public.${tabla} ENABLE TRIGGER ${trigger};
  END $fixture$;`);
}
const asignada = () => {
  const { solicitud_id: id } = crear();
  const { oferta_id } = ofertar(id);
  aceptar(oferta_id);
  return { id, oferta_id };
};

beforeEach(() => {
  if (omitir) return;
  sql(`TRUNCATE public.refaccionarias, public.establecimientos_servicio, public.categorias,
      public.profiles, auth.users RESTART IDENTITY CASCADE;
    INSERT INTO auth.users (id, email) VALUES
      ${Object.entries(usuarios).map(([n, id]) => `('${id}', '${n}@solicitudes.test')`).join(',')};
    INSERT INTO public.profiles (id, rol) VALUES
      ${Object.entries(usuarios).map(([n, id]) => `('${id}', '${n === 'superadmin' ? 'superadmin'
        : n.startsWith('cliente') ? 'cliente' : 'empleado'}')`).join(',')};
    INSERT INTO public.establecimientos_servicio
      (id, tipo, nombre, latitud, longitud, activo, verificado, es_demo) VALUES
      (1, 'electrico_automotriz', 'Baterías A', 0, 0, true, true, false),
      (2, 'taller_mecanico', 'Baterías B', 0, 0, true, true, false),
      (3, 'electrico_automotriz', 'DEMO', 0, 0, true, true, true),
      (4, 'electrico_automotriz', 'Sin verificar', 0, 0, true, false, false),
      (5, 'electrico_automotriz', 'Lejos', 10, 10, true, true, false),
      (6, 'vulcanizadora', 'Solo llantas', 0, 0, true, true, false),
      (7, 'electrico_automotriz', 'Sin cobertura declarada', 0, 0, true, true, false),
      (8, 'electrico_automotriz', 'Inactivo', 0, 0, false, true, false);
    INSERT INTO public.personal_establecimiento (usuario_id, establecimiento_id) VALUES
      ('${usuarios.proveedor}', 1), ('${usuarios.proveedorB}', 2), ('${usuarios.demo}', 3),
      ('${usuarios.sinVerificar}', 4), ('${usuarios.lejos}', 5), ('${usuarios.sinCapacidad}', 6),
      ('${usuarios.sinCobertura}', 7), ('${usuarios.inactivo}', 8), ('${usuarios.personal}', 1);
    INSERT INTO public.capacidades_proveedor (establecimiento_id, categoria, activa)
      SELECT id, CASE WHEN id = 6 THEN 'cambio_llanta' ELSE 'bateria' END, true
      FROM public.establecimientos_servicio;
    INSERT INTO public.capacidades_proveedor (establecimiento_id, categoria) VALUES (1, 'grua');
    INSERT INTO public.cobertura_proveedor (establecimiento_id, centro_lat, centro_lng, radio_km)
      SELECT id, latitud, longitud, 10 FROM public.establecimientos_servicio WHERE id <> 7;
    UPDATE public.configuracion_publica SET valor = 'false' WHERE clave = 'modo_demo';
    UPDATE public.configuracion_publica SET valor = '{"activo": false}' WHERE clave = 'piloto_servicios';
    UPDATE public.configuracion_publica SET valor = '4' WHERE clave = 'disponibilidad_horas_max';
    UPDATE public.configuracion_publica SET valor = '60' WHERE clave = 'solicitud_servicio_minutos';
    UPDATE public.configuracion_publica SET valor = '30' WHERE clave = 'oferta_servicio_minutos';
    UPDATE public.configuracion_publica SET valor = '3' WHERE clave = 'solicitudes_servicio_por_hora';
    UPDATE public.configuracion_publica SET valor = '30' WHERE clave = 'retencion_ubicacion_dias';
    UPDATE public.configuracion_publica SET valor = '0.16' WHERE clave = 'tasa_iva';
    UPDATE public.categorias_servicio SET activa = true;
  `);
  for (const [id, nombre] of [[1, 'proveedor'], [2, 'proveedorB'], [3, 'demo'], [4, 'sinVerificar'],
    [5, 'lejos'], [6, 'sinCapacidad'], [7, 'sinCobertura'], [8, 'inactivo']]) disponibilidad(id, nombre);
  sql('UPDATE public.refaccionarias SET publicado_en=now(); UPDATE public.establecimientos_servicio SET publicado_en=now();');
});

prueba('creación abierta con conteo sin identidades; sin disponibilidad y fuera del piloto', () => {
  const r = crear();
  assert.deepEqual(r, { solicitud_id: r.solicitud_id, estado: 'abierta', motivo: null, proveedores_disponibles: 2 });
  assert.equal(sql(`SELECT round(extract(epoch FROM expira_en - creada_en) / 60)
    FROM public.solicitudes_servicio WHERE id = ${r.solicitud_id};`), '60');
  cancelar(r.solicitud_id);
  disponibilidad(1, 'proveedor', 'no_disponible');
  disponibilidad(2, 'proveedorB', 'no_disponible');
  assert.equal(crear().motivo, 'sin_proveedores_disponibles');
  assert.equal(mis()[0].estado, 'sin_cobertura');
  sql(`UPDATE public.configuracion_publica SET valor =
    '{"activo": true, "centro_lat": 10, "centro_lng": 10, "radio_km": 1}' WHERE clave = 'piloto_servicios';`);
  const fuera = crear();
  assert.equal(fuera.estado, 'sin_cobertura');
  assert.equal(fuera.motivo, 'fuera_de_zona');
  assert.equal(fuera.proveedores_disponibles, 0);
  const h = json(`SELECT to_jsonb(h) FROM public.historial_solicitud_servicio h WHERE solicitud_id = ${fuera.solicitud_id};`);
  assert.equal(h.estado_anterior, null);
  assert.equal(h.estado_nuevo, 'sin_cobertura');
  assert.equal(h.actor_id, usuarios.cliente);
});

prueba('seguridad: peligro requiere confirmación booleana; batería en vía rápida rechazada, grúa permitida', () => {
  rechaza(crearSQL(datosSolicitud({ hay_peligro: true })), 'cliente', '22023', 'peligro_inmediato');
  rechaza(crearSQL(datosSolicitud({ hay_peligro: true, emergencia_atendida: false })), 'cliente', '22023', 'peligro_inmediato');
  rechaza(crearSQL(datosSolicitud({ en_via_rapida: true })), 'cliente', '22023', 'solo_grua_o_traslado');
  // Sin remolque tampoco se atiende en vía rápida, aunque la categoría no sea «apta en vía».
  for (const categoria of ['diagnostico_presencial', 'otro'])
    rechaza(crearSQL(datosSolicitud({ en_via_rapida: true, categoria })), 'cliente', '22023', 'solo_grua_o_traslado');
  assert.equal(crear({ hay_peligro: true, emergencia_atendida: true, en_via_rapida: true, categoria: 'grua' }).estado, 'abierta');
});

prueba('validación estricta de solicitud, categorías y sesión', () => {
  for (const datos of [null, [], datosSolicitud({ categoria: 'inexistente' }), datosSolicitud({ descripcion: '  a ' }),
    datosSolicitud({ descripcion: 'x'.repeat(1001) }), datosSolicitud({ referencia_ubicacion: 'x'.repeat(301) }),
    datosSolicitud({ latitud: 91 }), datosSolicitud({ longitud: -181 }), datosSolicitud({ latitud: null }),
    datosSolicitud({ latitud: 'NaN' }), datosSolicitud({ latitud: '0' }), datosSolicitud({ hay_peligro: 'false' }),
    datosSolicitud({ en_via_rapida: null }), datosSolicitud({ emergencia_atendida: null }),
    datosSolicitud({ emergencia_atendida: 'true' }), datosSolicitud({ cliente_id: usuarios.clienteB }),
    datosSolicitud({ es_demo: true })]) rechaza(crearSQL(datos), 'cliente', '22023');
  sql("UPDATE public.categorias_servicio SET activa = false WHERE clave = 'bateria';");
  rechaza(crearSQL(), 'cliente', '22023');
  for (const n of ['anon', 'sinSesion']) rechaza(crearSQL(), n);
  assert.equal(sql('SELECT count(*) FROM public.solicitudes_servicio;'), '0');
});

prueba('solicitud activa única y límite por hora incluyen solicitudes finales', () => {
  const a = crear();
  rechaza(crearSQL(), 'cliente', '22023', 'solicitud_activa_existente');
  cancelar(a.solicitud_id);
  const b = crear(); cancelar(b.solicitud_id);
  const c = crear(); cancelar(c.solicitud_id);
  rechaza(crearSQL(), 'cliente', '22023', 'limite_solicitudes');
  fecharFixture('solicitudes_servicio', "creada_en = now() - interval '61 minutes'");
  assert.equal(crear().estado, 'abierta');
  assert.equal(crear({}, 'clienteB').estado, 'abierta');
});

prueba('bandeja sin ubicación precisa ni cliente; elegibilidad y membresía', () => {
  const r = crear();
  // Activar DEMO después de crear una solicitud real tampoco la expone al DEMO.
  sql("UPDATE public.configuracion_publica SET valor = 'true' WHERE clave = 'modo_demo';");
  const b = bandeja();
  assert.equal(b.puede_ofertar, true);
  assert.equal(b.abiertas[0].id, r.solicitud_id);
  const s = b.abiertas[0];
  assert.deepEqual(Object.keys(s).sort(), ['id', 'categoria', 'descripcion', 'en_via_rapida', 'hay_peligro',
    'es_demo', 'creada_en', 'expira_en', 'distancia_aprox_km', 'oferta'].sort());
  assert.equal(s.distancia_aprox_km, Math.round(s.distancia_aprox_km));
  assert.equal(s.distancia_aprox_km, 1);
  assert.doesNotMatch(JSON.stringify(b), /latitud|longitud|referencia_ubicacion|cliente_id/);
  for (const [id, n] of [[3, 'demo'], [4, 'sinVerificar'], [5, 'lejos'], [6, 'sinCapacidad'],
    [7, 'sinCobertura'], [8, 'inactivo']]) assert.deepEqual(bandeja(id, n).abiertas, []);
  for (const n of ['cliente', 'sinMembresia', 'anon', 'sinSesion'])
    rechaza('SELECT public.proveedor_bandeja_solicitudes(1);', n);
  expirarDisponibilidad();
  assert.equal(bandeja().puede_ofertar, false);
  assert.equal(bandeja().abiertas.length, 1, 'Sin disponibilidad se conserva la bandeja elegible');
  assert.equal(bandeja(1, 'personal').abiertas.length, 1);
  sql("UPDATE public.capacidades_proveedor SET activa = false WHERE establecimiento_id = 1 AND categoria = 'bateria';");
  assert.deepEqual(bandeja().abiertas, []);
});

prueba('enviar oferta exige disponibilidad vigente y elegibilidad, sin duplicar; cambia a con_ofertas', () => {
  const { solicitud_id: id } = crear();
  expirarDisponibilidad();
  rechaza(ofertarSQL(id), 'proveedor', '22023', 'proveedor_no_disponible');
  disponibilidad();
  for (const [est, n] of [[3, 'demo'], [4, 'sinVerificar'], [5, 'lejos'], [6, 'sinCapacidad'],
    [7, 'sinCobertura'], [8, 'inactivo']])
    rechaza(ofertarSQL(id, est), n, '22023', 'proveedor_no_disponible');
  rechaza(ofertarSQL(id), 'proveedorB');
  const o = ofertar(id);
  assert.equal(estado(id), 'con_ofertas');
  rechaza(ofertarSQL(id), 'proveedor', '22023', 'oferta_existente');
  assert.equal(bandeja().abiertas[0].oferta.id, o.oferta_id);
  assert.equal(sql(`SELECT creada_por FROM public.ofertas_servicio WHERE id = ${o.oferta_id};`), usuarios.proveedor);
  assert.equal(sql(`SELECT expira_en <= (SELECT expira_en FROM public.solicitudes_servicio WHERE id = ${id})
    FROM public.ofertas_servicio WHERE id = ${o.oferta_id};`), 't');
});

prueba('precio finito y con máximo dos decimales; tiempo entero opcional y textos limitados', () => {
  const { solicitud_id: id } = crear();
  for (const extras of [{ precio: 0 }, { precio: -1 }, { precio: 'NaN' }, { precio: 'Infinity' }, { precio: null },
    { precio: '350.50' }, { precio: 1.001 }, { precio: 100000.01 }, { alcance: ' a ' },
    { alcance: 'x'.repeat(501) }, { alcance: 123 }, { condiciones: 'x'.repeat(501) }, { condiciones: false },
    { tiempo_estimado_min: 0 }, { tiempo_estimado_min: 601 }, { tiempo_estimado_min: 1.5 },
    { tiempo_estimado_min: '25' }, { tiempo_estimado_min: 'NaN' }, { estado: 'aceptada' }])
    rechaza(ofertarSQL(id, 1, datosOferta(extras)), 'proveedor', '22023');
  for (const datos of [null, [], {}]) rechaza(ofertarSQL(id, 1, datos), 'proveedor', '22023');
  // numeric NaN convertido por PostgreSQL a JSON produce una cadena y también se rechaza.
  rechaza(`SELECT public.proveedor_enviar_oferta(${id}, 1,
    jsonb_build_object('precio', 'NaN'::numeric, 'traslada_iva', true, 'alcance', 'Paso de corriente'));`, 'proveedor', '22023');
  const o = ofertar(id, 1, 'proveedor', { precio: 100000, tiempo_estimado_min: null, condiciones: null });
  assert.equal(mis()[0].ofertas[0].tiempo_estimado_min, null);
  sql(`SELECT public.proveedor_retirar_oferta(${o.oferta_id});`, 'personal');
  const datos = { precio: 0.01, traslada_iva: true, alcance: 'Diagnóstico de batería' };
  sql(ofertarSQL(id, 1, datos), 'proveedor');
  assert.equal(mis()[0].ofertas[0].tiempo_estimado_min, null);
});

prueba('cliente recibe precio y tiempo declarados; DEMO nunca figura como verificado', () => {
  sql("UPDATE public.configuracion_publica SET valor = 'true' WHERE clave = 'modo_demo';");
  const { solicitud_id: id } = crear();
  ofertar(id, 3, 'demo');
  const solicitud = mis()[0];
  assert.equal(solicitud.es_demo, true);
  const o = solicitud.ofertas[0];
  assert.equal(o.precio, 350.5);
  assert.equal(o.alcance, 'Paso de corriente');
  assert.equal(o.tiempo_estimado_min, 25);
  assert.equal(o.condiciones, 'Pago directo en MXN');
  assert.equal(o.establecimiento.es_demo, true);
  assert.equal(o.establecimiento.verificado, false);
  assert.equal(o.establecimiento.nombre, 'DEMO');
  sql("UPDATE public.configuracion_publica SET valor = 'false' WHERE clave = 'modo_demo';");
  rechaza(`SELECT public.cliente_aceptar_oferta(${o.id});`, 'cliente', '22023', 'proveedor_no_disponible');
});

prueba('aceptar protege dueño, vigencia y disponibilidad; asigna una y descarta las demás', () => {
  const { solicitud_id: id } = crear();
  const a = ofertar(id);
  const b = ofertar(id, 2, 'proveedorB');
  rechaza(`SELECT public.cliente_aceptar_oferta(${a.oferta_id});`, 'clienteB');
  fecharFixture('ofertas_servicio', `expira_en = now() - interval '1 minute' WHERE id = ${a.oferta_id}`);
  rechaza(`SELECT public.cliente_aceptar_oferta(${a.oferta_id});`, 'cliente', '22023', 'oferta_no_vigente');
  fecharFixture('ofertas_servicio', `expira_en = now() + interval '10 minutes' WHERE id = ${a.oferta_id}`);
  expirarDisponibilidad();
  rechaza(`SELECT public.cliente_aceptar_oferta(${a.oferta_id});`, 'cliente', '22023', 'proveedor_no_disponible');
  disponibilidad();
  assert.equal(aceptar(a.oferta_id).estado, 'aceptada');
  const s = mis()[0];
  assert.equal(s.establecimiento_id, 1);
  assert.equal(s.oferta_aceptada_id, a.oferta_id);
  assert.ok(s.aceptada_en);
  assert.deepEqual(s.ofertas.map(o => o.id), [a.oferta_id]);
  assert.equal(sql(`SELECT estado FROM public.ofertas_servicio WHERE id = ${b.oferta_id};`), 'descartada');
  rechaza(`SELECT public.cliente_aceptar_oferta(${b.oferta_id});`, 'cliente', '22023');
  const asignadas = bandeja().asignadas;
  assert.equal(asignadas[0].latitud, 0);
  assert.equal(asignadas[0].longitud, 0.012);
  assert.equal(asignadas[0].referencia_ubicacion, 'Junto al letrero azul');
  assert.equal(asignadas[0].oferta.id, a.oferta_id);
  assert.deepEqual(asignadas[0].transiciones, ['en_camino', 'cancelada_proveedor']);
  assert.deepEqual(bandeja(2, 'proveedorB').asignadas, []);
  assert.deepEqual(bandeja(2, 'proveedorB').abiertas, []);
  rechaza(ofertarSQL(id, 2), 'proveedorB', '22023');
  rechaza(`SELECT public.proveedor_actualizar_solicitud(${id}, 'en_camino');`, 'proveedorB');
});

prueba('rechazo y retiro registran eventos, con_ofertas vuelve a abierta solo sin ofertas vigentes', () => {
  const { solicitud_id: id } = crear();
  const a = ofertar(id);
  const b = ofertar(id, 2, 'proveedorB');
  rechaza(`SELECT public.cliente_rechazar_oferta(${a.oferta_id});`, 'clienteB');
  rechaza(`SELECT public.proveedor_retirar_oferta(${a.oferta_id});`, 'proveedorB');
  sql(`SELECT public.cliente_rechazar_oferta(${a.oferta_id}, 'Precio fuera de presupuesto');`, 'cliente');
  assert.equal(estado(id), 'con_ofertas');
  sql(`SELECT public.proveedor_retirar_oferta(${b.oferta_id});`, 'proveedorB');
  assert.equal(estado(id), 'abierta');
  assert.deepEqual(mis()[0].ofertas, []);
  const h = json(`SELECT jsonb_agg(h ORDER BY id) FROM public.historial_solicitud_servicio h WHERE solicitud_id = ${id};`);
  assert.ok(h.some(x => x.motivo === `oferta #${a.oferta_id} enviada` && x.estado_nuevo === x.estado_anterior));
  assert.ok(h.some(x => x.motivo === `oferta #${a.oferta_id} rechazada: Precio fuera de presupuesto` && x.actor_id === usuarios.cliente));
  assert.ok(h.some(x => x.motivo === `oferta #${b.oferta_id} retirada` && x.actor_id === usuarios.proveedorB));
  assert.equal(h.at(-1).estado_nuevo, 'abierta');
  // Nueva oferta permitida tras retirar/rechazar, sin tropezar con el índice parcial.
  const c = ofertar(id);
  sql(`SELECT public.cliente_rechazar_oferta(${c.oferta_id});`, 'cliente');
  assert.equal(estado(id), 'abierta');
});

prueba('cancelación del cliente hasta en_camino, sin cancelar trabajo en_servicio', () => {
  for (const etapa of ['abierta', 'aceptada', 'en_camino']) {
    const { solicitud_id: id } = crear();
    const o = ofertar(id);
    if (etapa !== 'abierta') aceptar(o.oferta_id);
    if (etapa === 'en_camino') avanzar(id, 'en_camino');
    rechaza(`SELECT public.cliente_cancelar_solicitud(${id});`, 'clienteB');
    cancelar(id);
    assert.equal(estado(id), 'cancelada_cliente');
    if (etapa === 'abierta')
      assert.equal(sql(`SELECT estado FROM public.ofertas_servicio WHERE id = ${o.oferta_id};`), 'descartada');
  }
  fecharFixture('solicitudes_servicio', "creada_en = now() - interval '2 hours'");
  const { id } = asignada();
  avanzar(id, 'en_camino'); avanzar(id, 'en_servicio');
  rechaza(`SELECT public.cliente_cancelar_solicitud(${id});`, 'cliente', '22023');
  assert.equal(estado(id), 'en_servicio');
  assert.deepEqual(bandeja().asignadas[0].transiciones, ['cancelada_proveedor']);
});

prueba('cancelar sin ofertas también está permitido; estados finales no se reabren', () => {
  const { solicitud_id: id } = crear();
  cancelar(id);
  assert.equal(estado(id), 'cancelada_cliente');
  rechaza(`SELECT public.cliente_cancelar_solicitud(${id});`, 'cliente', '22023');
  rechaza(ofertarSQL(id), 'proveedor', '22023');
});

prueba('prestador cancela con motivo desde aceptada, en_camino o en_servicio; historial con actor', () => {
  for (const etapa of ['aceptada', 'en_camino', 'en_servicio']) {
    const { id } = asignada();
    if (etapa !== 'aceptada') avanzar(id, 'en_camino');
    if (etapa === 'en_servicio') avanzar(id, 'en_servicio');
    for (const motivo of ['NULL', "'  '"])
      rechaza(`SELECT public.proveedor_actualizar_solicitud(${id}, 'cancelada_proveedor', ${motivo});`,
        'proveedor', '22023', 'motivo_obligatorio');
    avanzar(id, 'cancelada_proveedor', 'proveedor', "'No puedo atender: avería de mi unidad'");
    assert.equal(estado(id), 'cancelada_proveedor');
    const h = json(`SELECT jsonb_agg(h ORDER BY id) FROM public.historial_solicitud_servicio h WHERE solicitud_id = ${id};`);
    assert.equal(h.at(-1).actor_id, usuarios.proveedor);
    assert.equal(h.at(-1).estado_anterior, etapa);
    assert.equal(h.at(-1).estado_nuevo, 'cancelada_proveedor');
    assert.equal(h.at(-1).motivo, 'No puedo atender: avería de mi unidad');
  }
});

prueba('transiciones ilegales rechazadas, completada reservada al bloque 4; historial de cada transición', () => {
  const { id } = asignada();
  for (const nuevo of ['en_servicio', 'completada', 'abierta', 'cancelada_cliente', 'sin_cobertura'])
    rechaza(`SELECT public.proveedor_actualizar_solicitud(${id}, '${nuevo}');`, 'proveedor', '22023');
  avanzar(id, 'en_camino', 'personal');
  rechaza(`SELECT public.proveedor_actualizar_solicitud(${id}, 'completada');`, 'proveedor', '22023');
  avanzar(id, 'en_servicio');
  rechaza(`SELECT public.proveedor_actualizar_solicitud(${id}, 'completada');`, 'proveedor', '22023');
  rechaza(`SELECT privado.cambiar_estado_solicitud(${id}, 'completada', NULL);`, 'proveedor');
  const h = json(`SELECT jsonb_agg(h ORDER BY id) FROM public.historial_solicitud_servicio h
    WHERE solicitud_id = ${id} AND estado_anterior IS DISTINCT FROM estado_nuevo;`);
  assert.deepEqual(h.map(x => [x.estado_anterior, x.estado_nuevo, x.actor_id]), [
    [null, 'abierta', usuarios.cliente], ['abierta', 'con_ofertas', usuarios.proveedor],
    ['con_ofertas', 'aceptada', usuarios.cliente], ['aceptada', 'en_camino', usuarios.personal],
    ['en_camino', 'en_servicio', usuarios.proveedor],
  ]);
  // El helper también valida la tabla de transiciones; postgres solo para esta comprobación interna.
  rechaza(`SELECT privado.cambiar_estado_solicitud(${id}, 'abierta', NULL);`, undefined, '22023');
});

prueba('vencimiento al consultar cierra solicitud y oferta, con historial; job restringido', () => {
  const { solicitud_id: id } = crear();
  const { oferta_id: o } = ofertar(id);
  sql(`UPDATE public.solicitudes_servicio SET expira_en = now() - interval '1 minute' WHERE id = ${id};`);
  fecharFixture('ofertas_servicio', `expira_en = now() - interval '1 minute' WHERE id = ${o}`);
  const s = mis()[0];
  assert.equal(s.estado, 'vencida');
  assert.deepEqual(s.ofertas, []);
  assert.equal(sql(`SELECT estado FROM public.ofertas_servicio WHERE id = ${o};`), 'vencida');
  assert.equal(sql(`SELECT estado_nuevo FROM public.historial_solicitud_servicio WHERE solicitud_id = ${id} ORDER BY id DESC LIMIT 1;`), 'vencida');
  assert.equal(sql(`SELECT actor_id FROM public.historial_solicitud_servicio WHERE solicitud_id = ${id} ORDER BY id DESC LIMIT 1;`), usuarios.cliente);
  rechaza('SELECT public.vencer_solicitudes_servicio();', 'cliente');
  rechaza('SELECT public.vencer_solicitudes_servicio();', 'anon');
  const nueva = crear();
  sql(`UPDATE public.solicitudes_servicio SET expira_en = now() - interval '1 minute' WHERE id = ${nueva.solicitud_id};`);
  assert.equal(sql('SELECT public.vencer_solicitudes_servicio();', 'superadmin'), '1');
  assert.equal(sql('SELECT public.vencer_solicitudes_servicio();'), '0', 'Job sin sesión permitido');
});

prueba('solo expirar la última oferta devuelve a abierta; ofertas nuevas respetan la vigencia de solicitud', () => {
  const { solicitud_id: id } = crear();
  const a = ofertar(id);
  fecharFixture('ofertas_servicio', `expira_en = now() - interval '1 minute' WHERE id = ${a.oferta_id}`);
  assert.equal(mis()[0].estado, 'abierta');
  sql(`UPDATE public.solicitudes_servicio SET expira_en = now() + interval '5 minutes' WHERE id = ${id};`);
  const b = ofertar(id);
  assert.equal(sql(`SELECT o.expira_en = s.expira_en FROM public.ofertas_servicio o
    JOIN public.solicitudes_servicio s ON s.id = o.solicitud_id WHERE o.id = ${b.oferta_id};`), 't');
  assert.equal(estado(id), 'con_ofertas');
});

prueba('RLS directa: dueño y asignado; otra oferta no da acceso a ubicación ni historial', () => {
  const { solicitud_id: id } = crear();
  const a = ofertar(id);
  ofertar(id, 2, 'proveedorB');
  for (const tabla of ['solicitudes_servicio', 'ofertas_servicio', 'historial_solicitud_servicio']) {
    assert.equal(sql(`SELECT count(*) FROM public.${tabla};`, 'clienteB'), '0');
    rechaza(`SELECT * FROM public.${tabla};`, 'anon');
  }
  for (const n of ['proveedor', 'proveedorB']) {
    assert.equal(sql('SELECT count(*) FROM public.solicitudes_servicio;', n), '0');
    assert.equal(sql('SELECT count(*) FROM public.historial_solicitud_servicio;', n), '0');
    assert.equal(sql('SELECT count(*) FROM public.ofertas_servicio;', n), '1');
  }
  assert.equal(sql('SELECT count(*) FROM public.ofertas_servicio;', 'cliente'), '2');
  aceptar(a.oferta_id);
  assert.equal(sql('SELECT referencia_ubicacion FROM public.solicitudes_servicio;', 'proveedor'), 'Junto al letrero azul');
  assert.equal(sql('SELECT count(*) FROM public.solicitudes_servicio;', 'proveedorB'), '0');
  assert.equal(sql('SELECT count(*) FROM public.historial_solicitud_servicio;', 'proveedorB'), '0');
  assert.ok(Number(sql('SELECT count(*) FROM public.historial_solicitud_servicio;', 'personal')) > 0);
  assert.equal(sql('SELECT count(*) FROM public.solicitudes_servicio;', 'superadmin'), '1');
  assert.equal(sql('SELECT count(*) FROM public.ofertas_servicio;', 'superadmin'), '2');
});

prueba('UX-1: asignado lee ubicación activa sin cliente_id; SELECT * no se usa en la UI', () => {
  const { id } = asignada();
  assert.deepEqual(json(`SELECT row_to_json(s) FROM (
    SELECT id, estado, latitud, longitud FROM public.solicitudes_servicio WHERE id = ${id}
  ) s;`, 'proveedor'), { id, estado: 'aceptada', latitud: 0, longitud: 0.012 });
  for (const nombre of ['proveedor', 'cliente', 'personal', 'superadmin']) {
    rechaza(`SELECT cliente_id FROM public.solicitudes_servicio WHERE id = ${id};`, nombre, '42501');
    // SELECT * pide también cliente_id: falla para authenticated; la UI usa RPC.
    rechaza(`SELECT * FROM public.solicitudes_servicio WHERE id = ${id};`, nombre, '42501');
  }
});

prueba('UX-1: cliente_mis_solicitudes conserva la solicitud completa y el UUID propio', () => {
  const { id } = asignada();
  const completa = json(`SELECT to_jsonb(s) FROM public.solicitudes_servicio s WHERE id = ${id};`);
  const propia = mis().find(s => s.id === id);
  assert.equal(propia.cliente_id, usuarios.cliente);
  for (const [columna, valor] of Object.entries(completa)) assert.deepEqual(propia[columna], valor, columna);
  assert.deepEqual(mis('clienteB'), []);
});

prueba('UX-1: proyección completa permitida, sin actor_id ni creada_por para authenticated', () => {
  const { id } = asignada();
  for (const [tabla, privada, filtro] of [
    ['solicitudes_servicio', 'cliente_id', `id = ${id}`],
    ['historial_solicitud_servicio', 'actor_id', `solicitud_id = ${id}`],
    ['ofertas_servicio', 'creada_por', `solicitud_id = ${id}`],
  ]) {
    const completas = json(`SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.${tabla} t WHERE ${filtro};`);
    const columnas = Object.keys(completas[0]).filter(c => c !== privada).join(', ');
    const esperadas = completas.map(({ [privada]: omitida, ...permitida }) => permitida);
    for (const nombre of ['proveedor', 'cliente']) {
      rechaza(`SELECT ${privada} FROM public.${tabla} WHERE ${filtro};`, nombre, '42501');
      rechaza(`SELECT * FROM public.${tabla} WHERE ${filtro};`, nombre, '42501');
      assert.deepEqual(json(`SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM (
        SELECT ${columnas} FROM public.${tabla} WHERE ${filtro}
      ) t;`, nombre), esperadas, `${tabla}: ${nombre}`);
    }
    rechaza(`SELECT ${columnas} FROM public.${tabla} WHERE ${filtro};`, 'anon', '42501');
  }
});

prueba('UX-1: migración de privilegios reaplicable, con todas las columnas públicas y sin acceso anon', () => {
  const migracion = readFileSync(path.join(RAIZ, 'supabase/migrations/20261113_srv_privacidad_columnas.sql'), 'utf8');
  for (let i = 0; i < 2; i++) {
    sql(migracion);
    for (const [tabla, privada] of [['solicitudes_servicio', 'cliente_id'],
      ['historial_solicitud_servicio', 'actor_id'], ['ofertas_servicio', 'creada_por']]) {
      assert.equal(sql(`SELECT has_table_privilege('authenticated', 'public.${tabla}', 'SELECT');`), 'f');
      const permisos = json(`SELECT jsonb_agg(jsonb_build_object('columna', attname,
        'authenticated', has_column_privilege('authenticated', attrelid, attnum, 'SELECT'),
        'anon', has_column_privilege('anon', attrelid, attnum, 'SELECT')) ORDER BY attnum)
        FROM pg_attribute WHERE attrelid = 'public.${tabla}'::regclass AND attnum > 0 AND NOT attisdropped;`);
      assert.ok(permisos.some(p => p.columna === privada));
      for (const p of permisos) {
        assert.equal(p.authenticated, p.columna !== privada, `${tabla}.${p.columna}`);
        assert.equal(p.anon, false, `anon: ${tabla}.${p.columna}`);
      }
    }
  }
});

prueba('sin escrituras directas ni secuencias, incluso superadmin; helpers internos cerrados', () => {
  crear();
  const tablas = { solicitudes_servicio: "estado = 'completada'", ofertas_servicio: 'precio = 1',
    historial_solicitud_servicio: "motivo = 'falso'" };
  for (const n of ['anon', 'cliente', 'clienteB', 'proveedor', 'superadmin']) {
    for (const [tabla, cambio] of Object.entries(tablas)) {
      for (const sentencia of [`INSERT INTO public.${tabla} DEFAULT VALUES;`, `UPDATE public.${tabla} SET ${cambio};`,
        `DELETE FROM public.${tabla};`, `TRUNCATE public.${tabla} CASCADE;`]) rechaza(sentencia, n);
      rechaza(`SELECT nextval('public.${tabla}_id_seq');`, n);
    }
    for (const llamada of ["privado.configuracion_solicitud_servicio('solicitud_servicio_minutos')",
      'privado.proveedor_elegible(1, 1, true)',
      "privado.proveedor_elegible_punto(1, 'bateria', 0, 0, false, true)", 'privado.vencer_solicitudes_servicio()',
      'privado.oferta_servicio_json(1)', "privado.evento_oferta_servicio(1, 1, 'enviada')"])
      rechaza(`SELECT ${llamada};`, n);
    rechaza('SELECT * FROM privado.transiciones_solicitud_servicio;', n);
  }
});

prueba('configuración inválida falla cerrado; configuración vigente respetada', () => {
  for (const clave of ['solicitud_servicio_minutos', 'solicitudes_servicio_por_hora']) {
    for (const valor of ['null', '0', '-1', '1.5', '"60"', '"NaN"', '"Infinity"', '{}', 'true']) {
      sql(`UPDATE public.configuracion_publica SET valor = '${valor}' WHERE clave = '${clave}';`);
      rechaza(crearSQL(), 'cliente', '22023', 'configuracion_invalida');
    }
    sql(`UPDATE public.configuracion_publica SET valor = '${clave === 'solicitud_servicio_minutos' ? '60' : '3'}'
      WHERE clave = '${clave}';`);
  }
  const { solicitud_id: id } = crear();
  for (const valor of ['null', '0', '-1', '1.5', '"NaN"', '{}']) {
    sql(`UPDATE public.configuracion_publica SET valor = '${valor}' WHERE clave = 'oferta_servicio_minutos';`);
    rechaza(ofertarSQL(id), 'proveedor', '22023', 'configuracion_invalida');
  }
  sql("UPDATE public.configuracion_publica SET valor = '7' WHERE clave = 'oferta_servicio_minutos';");
  const { oferta_id } = ofertar(id);
  assert.equal(sql(`SELECT round(extract(epoch FROM expira_en - creada_en) / 60)
    FROM public.ofertas_servicio WHERE id = ${oferta_id};`), '7');
  cancelar(id);
  sql("UPDATE public.configuracion_publica SET valor = '1' WHERE clave = 'solicitudes_servicio_por_hora';");
  rechaza(crearSQL(), 'cliente', '22023', 'limite_solicitudes');
  sql("DELETE FROM public.configuracion_publica WHERE clave = 'solicitud_servicio_minutos';");
  rechaza(crearSQL(), 'clienteB', '22023', 'configuracion_invalida');
  sql("INSERT INTO public.configuracion_publica (clave, valor) VALUES ('solicitud_servicio_minutos', '60');");
});

prueba('administración y límites de lectura; finales asignadas solo durante 24 horas', () => {
  const { id } = asignada();
  avanzar(id, 'cancelada_proveedor', 'proveedor', "'No puedo atender'");
  assert.equal(bandeja().asignadas.length, 1);
  sql(`UPDATE public.historial_solicitud_servicio SET ocurrido_en = now() - interval '25 hours'
    WHERE solicitud_id = ${id} AND estado_nuevo = 'cancelada_proveedor';`);
  assert.deepEqual(bandeja().asignadas, []);
  const admin = json('SELECT public.admin_solicitudes_servicio();', 'superadmin');
  assert.equal(admin[0].estado, 'cancelada_proveedor');
  assert.equal(admin[0].categoria, 'bateria');
  assert.equal(admin[0].establecimiento.id, 1);
  assert.equal(admin[0].conteo_ofertas, 1);
  assert.equal(admin[0].es_demo, false);
  for (const n of ['cliente', 'proveedor', 'anon', 'sinSesion']) rechaza('SELECT public.admin_solicitudes_servicio();', n);
  for (const limite of ['0', '51', 'NULL']) {
    rechaza(`SELECT public.cliente_mis_solicitudes(${limite});`, 'cliente', '22023');
    rechaza(`SELECT public.admin_solicitudes_servicio(${limite});`, 'superadmin', '22023');
  }
  assert.deepEqual(mis('clienteB'), []);
  rechaza('SELECT public.cliente_mis_solicitudes();', 'sinSesion');
});

// SRV-1b bloque 4: se reutilizan el arnés y los fixtures de los bloques 1+2.
const codigoCierre = (id, regenerar = false, nombre = 'cliente') =>
  sql(`SELECT public.cliente_codigo_cierre(${id}, ${regenerar === null ? 'NULL' : regenerar});`, nombre);
const completarSQL = (id, codigo, cobro = true) =>
  `SELECT public.proveedor_completar_servicio(${id}, ${codigo === null ? 'NULL' : `'${codigo}'`},
    ${cobro === null ? 'NULL' : cobro});`;
const completar = (id, codigo, cobro = true, nombre = 'proveedor') => json(completarSQL(id, codigo, cobro), nombre);
const codigoIncorrecto = codigo => codigo === '000000' ? '000001' : '000000';
const enServicio = () => {
  const solicitud = asignada();
  avanzar(solicitud.id, 'en_camino');
  avanzar(solicitud.id, 'en_servicio');
  return solicitud;
};
const ledgerServicio = id => json(`SELECT to_jsonb(l) FROM public.comisiones_ledger l WHERE solicitud_servicio_id = ${id};`);
const contarComisiones = id => sql(`SELECT count(*) FROM public.comisiones_ledger WHERE solicitud_servicio_id = ${id};`);
const reglaServicio = (tasa, alcance = 'global', establecimiento = null) => Number(sql(
  `SELECT public.admin_crear_regla_comision('servicios', '${alcance}', ${tasa},
    p_establecimiento_id => ${establecimiento === null ? 'NULL' : establecimiento});`, 'superadmin'));

prueba('bloque 4: batería completa con código privado, intento persistente y un devengo sin tarifa', () => {
  const { solicitud_id: id } = crear();
  const { oferta_id } = ofertar(id);
  aceptar(oferta_id);
  assert.equal(sql(`SELECT count(*) FROM public.codigos_cierre_servicio WHERE solicitud_id = ${id};`), '1');
  const codigo = codigoCierre(id);
  assert.match(codigo, /^\d{6}$/);
  assert.equal(codigoCierre(id), codigo);
  for (const nombre of ['proveedor', 'cliente', 'superadmin', 'anon'])
    rechaza(`SELECT codigo FROM public.codigos_cierre_servicio WHERE solicitud_id = ${id};`, nombre);
  for (const regenerar of [false, true])
    rechaza(`SELECT public.cliente_codigo_cierre(${id}, ${regenerar});`, 'proveedor');
  avanzar(id, 'en_camino');
  assert.equal(codigoCierre(id), codigo);
  avanzar(id, 'en_servicio', 'personal');
  assert.equal(codigoCierre(id), codigo);
  assert.deepEqual(completar(id, codigoIncorrecto(codigo)), { ok: false, intentos_restantes: 4 });
  // Otra sesión/comando observa el intento: no se revierte por una excepción.
  assert.equal(sql(`SELECT intentos FROM public.codigos_cierre_servicio WHERE solicitud_id = ${id};`), '1');
  assert.equal(estado(id), 'en_servicio');
  assert.equal(contarComisiones(id), '0');
  assert.deepEqual(completar(id, codigo), { ok: true, intentos_restantes: 4 });
  assert.equal(estado(id), 'completada');
  assert.equal(mis()[0].cobro_reportado, true);
  assert.equal(bandeja().asignadas[0].cobro_reportado, true);
  assert.deepEqual(bandeja().asignadas[0].transiciones, []);
  assert.equal(sql(`SELECT c.usado_en = s.completada_en AND s.completada_en IS NOT NULL
    FROM public.codigos_cierre_servicio c JOIN public.solicitudes_servicio s ON s.id = c.solicitud_id
    WHERE s.id = ${id};`), 't');
  const l = ledgerServicio(id);
  assert.equal(contarComisiones(id), '1');
  assert.equal(l.linea, 'servicios');
  assert.equal(l.establecimiento_id, 1);
  assert.equal(l.sub_orden_id, null);
  assert.equal(l.pedido_id, null);
  assert.equal(l.refaccionaria_id, null);
  assert.equal(l.estado, 'sin_tarifa');
  assert.equal(l.base_calculo, 302.16);
  assert.equal(l.total_operacion, 350.5);
  assert.equal(l.importe_operacion_neto, 302.16);
  assert.equal(l.iva_operacion, 48.34);
  for (const campo of ['regla_id', 'tasa', 'importe'])
    assert.equal(l[campo], null);
  assert.equal(sql(`SELECT l.fecha_operacion = s.completada_en FROM public.comisiones_ledger l
    JOIN public.solicitudes_servicio s ON s.id = l.solicitud_servicio_id WHERE s.id = ${id};`), 't');
  assert.equal(l.notas, 'Base = importe neto declarado por el prestador (traslada IVA: sí); AutoTech no procesó el pago.');
  const h = json(`SELECT to_jsonb(h) FROM public.historial_solicitud_servicio h
    WHERE solicitud_id = ${id} ORDER BY id DESC LIMIT 1;`);
  assert.equal(h.estado_anterior, 'en_servicio');
  assert.equal(h.estado_nuevo, 'completada');
  assert.equal(h.actor_id, usuarios.proveedor);
  assert.equal(h.motivo, null);
  // El índice único también protege llamadas internas repetidas al devengo.
  sql(`SELECT privado.devengar_comision_servicio(${id});`);
  assert.equal(contarComisiones(id), '1');
  assert.deepEqual(ledgerServicio(id), l);
});

prueba('bloque 4: negocio prevalece sobre global y el devengo no depende de cobro_reportado', () => {
  reglaServicio(0.2);
  const regla = reglaServicio(0.075, 'negocio', 1);
  reglaServicio(0.99, 'negocio', 2);
  const { id } = enServicio();
  assert.deepEqual(completar(id, codigoCierre(id), false), { ok: true, intentos_restantes: 5 });
  const l = ledgerServicio(id);
  assert.equal(l.estado, 'devengada');
  assert.equal(l.regla_id, regla);
  assert.equal(l.base_calculo, 302.16);
  assert.equal(l.tasa, 0.075);
  assert.equal(l.importe, 22.66);
  assert.equal(contarComisiones(id), '1');
  assert.equal(mis()[0].cobro_reportado, false);
  assert.equal(bandeja().asignadas[0].cobro_reportado, false);
});

prueba('bloque 4: regla global aplica si no hay alcance específico', () => {
  const regla = reglaServicio(0.1);
  const { id } = enServicio();
  completar(id, codigoCierre(id));
  const l = ledgerServicio(id);
  assert.equal(l.estado, 'devengada');
  assert.equal(l.regla_id, regla);
  assert.equal(l.importe, 30.22);
});

prueba('bloque 4: código de un solo uso y completar dos veces no duplica ni altera la comisión', () => {
  const { id } = enServicio();
  const codigo = codigoCierre(id);
  completar(id, codigo);
  const l = ledgerServicio(id);
  for (const entrada of [codigo, codigoIncorrecto(codigo), null])
    rechaza(completarSQL(id, entrada, false), 'proveedor', '22023', 'estado_invalido');
  assert.equal(contarComisiones(id), '1');
  assert.deepEqual(ledgerServicio(id), l);
  assert.equal(mis()[0].cobro_reportado, true);
  assert.equal(sql(`SELECT count(*) FROM public.historial_solicitud_servicio
    WHERE solicitud_id = ${id} AND estado_nuevo = 'completada';`), '1');
});

prueba('bloque 4: completar exige asignación, en_servicio y reporte de cobro no nulo', () => {
  const { solicitud_id: id } = crear();
  const a = ofertar(id);
  ofertar(id, 2, 'proveedorB');
  aceptar(a.oferta_id);
  const codigo = codigoCierre(id);
  rechaza(completarSQL(id, codigo), 'proveedor', '22023', 'estado_invalido');
  avanzar(id, 'en_camino');
  rechaza(completarSQL(id, codigo), 'proveedor', '22023', 'estado_invalido');
  avanzar(id, 'en_servicio');
  rechaza(completarSQL(id, codigo, null), 'proveedor', '22023', 'estado_invalido');
  for (const nombre of ['proveedorB', 'cliente', 'clienteB', 'sinMembresia', 'anon', 'sinSesion'])
    rechaza(completarSQL(id, codigo), nombre);
  rechaza(completarSQL(-1, codigo), 'proveedor');
  assert.equal(estado(id), 'en_servicio');
  assert.equal(contarComisiones(id), '0');
  assert.equal(sql(`SELECT intentos FROM public.codigos_cierre_servicio WHERE solicitud_id = ${id};`), '0');
  assert.deepEqual(completar(id, codigo, true, 'personal'), { ok: true, intentos_restantes: 5 });
});

prueba('bloque 4: cinco intentos agotan el código; regenerar reinicia y registra historial', () => {
  const { id } = enServicio();
  const anterior = codigoCierre(id);
  for (let restantes = 4; restantes >= 0; restantes--) {
    assert.deepEqual(completar(id, codigoIncorrecto(anterior)), { ok: false, intentos_restantes: restantes });
    assert.equal(sql(`SELECT intentos FROM public.codigos_cierre_servicio WHERE solicitud_id = ${id};`), String(5 - restantes));
  }
  assert.deepEqual(completar(id, anterior), { ok: false, intentos_restantes: 0 });
  assert.deepEqual(completar(id, null), { ok: false, intentos_restantes: 0 });
  assert.equal(estado(id), 'en_servicio');
  assert.equal(contarComisiones(id), '0');
  assert.equal(codigoCierre(id), anterior, 'Consultar no reinicia ni regenera un código agotado');
  const nuevo = codigoCierre(id, true);
  assert.match(nuevo, /^\d{6}$/);
  assert.notEqual(nuevo, anterior);
  assert.equal(codigoCierre(id), nuevo);
  const c = json(`SELECT to_jsonb(c) FROM public.codigos_cierre_servicio c WHERE solicitud_id = ${id};`);
  assert.equal(c.intentos, 0);
  assert.equal(c.usado_en, null);
  const h = json(`SELECT to_jsonb(h) FROM public.historial_solicitud_servicio h
    WHERE solicitud_id = ${id} AND motivo = 'código regenerado';`);
  assert.equal(h.estado_anterior, 'en_servicio');
  assert.equal(h.estado_nuevo, 'en_servicio');
  assert.equal(h.actor_id, usuarios.cliente);
  assert.deepEqual(completar(id, anterior), { ok: false, intentos_restantes: 4 });
  assert.equal(sql(`SELECT intentos FROM public.codigos_cierre_servicio WHERE solicitud_id = ${id};`), '1');
  assert.deepEqual(completar(id, nuevo), { ok: true, intentos_restantes: 4 });
  assert.equal(estado(id), 'completada');
  assert.equal(contarComisiones(id), '1');
});

prueba('bloque 4: consultar y regenerar código solo corresponde al dueño en estados permitidos', () => {
  const { solicitud_id: abierta } = crear();
  for (const regenerar of [false, true])
    rechaza(`SELECT public.cliente_codigo_cierre(${abierta}, ${regenerar});`, 'cliente', '22023', 'estado_invalido');
  cancelar(abierta);
  for (const regenerar of [false, true])
    rechaza(`SELECT public.cliente_codigo_cierre(${abierta}, ${regenerar});`, 'cliente', '22023', 'estado_invalido');
  const { id } = enServicio();
  for (const regenerar of [false, true]) {
    for (const nombre of ['clienteB', 'proveedor', 'superadmin', 'anon', 'sinSesion'])
      rechaza(`SELECT public.cliente_codigo_cierre(${id}, ${regenerar});`, nombre);
  }
  rechaza(`SELECT public.cliente_codigo_cierre(${id}, NULL);`, 'cliente', '22023', 'estado_invalido');
  rechaza('SELECT public.cliente_codigo_cierre(-1);', 'cliente');
  completar(id, codigoCierre(id));
  for (const regenerar of [false, true])
    rechaza(`SELECT public.cliente_codigo_cierre(${id}, ${regenerar});`, 'cliente', '22023', 'estado_invalido');
});

prueba('bloque 4: cancelar tras aceptar inutiliza el código sin devengar comisión', () => {
  for (const actor of ['cliente', 'proveedor']) {
    const { id } = asignada();
    const codigo = codigoCierre(id);
    if (actor === 'cliente') cancelar(id);
    else {
      avanzar(id, 'en_camino');
      avanzar(id, 'en_servicio');
      avanzar(id, 'cancelada_proveedor', 'proveedor', "'No puedo terminar el trabajo'");
    }
    rechaza(completarSQL(id, codigo), 'proveedor', '22023', 'estado_invalido');
    rechaza(`SELECT public.cliente_codigo_cierre(${id});`, 'cliente', '22023', 'estado_invalido');
    assert.equal(contarComisiones(id), '0');
    assert.equal(sql(`SELECT usado_en IS NULL FROM public.codigos_cierre_servicio WHERE solicitud_id = ${id};`), 't');
  }
});

prueba('bloque 4: código inexistente o ya usado no permite completar; NULL cuenta como intento incorrecto', () => {
  const { id } = enServicio();
  const codigo = codigoCierre(id);
  assert.deepEqual(completar(id, null), { ok: false, intentos_restantes: 4 });
  sql(`UPDATE public.codigos_cierre_servicio SET usado_en = now() WHERE solicitud_id = ${id};`);
  rechaza(completarSQL(id, codigo), 'proveedor', '22023', 'codigo_no_disponible');
  sql(`DELETE FROM public.codigos_cierre_servicio WHERE solicitud_id = ${id};`);
  rechaza(completarSQL(id, codigo), 'proveedor', '22023', 'codigo_no_disponible');
  rechaza(`SELECT public.cliente_codigo_cierre(${id});`, 'cliente', '22023', 'codigo_no_disponible');
  assert.equal(contarComisiones(id), '0');
  // El cliente puede recuperar un código ausente con la misma regeneración.
  const nuevo = codigoCierre(id, true);
  assert.deepEqual(completar(id, nuevo), { ok: true, intentos_restantes: 5 });
});

prueba('bloque 4: comisión DEMO conserva la advertencia y el desglose declarado', () => {
  sql("UPDATE public.configuracion_publica SET valor = 'true' WHERE clave = 'modo_demo';");
  const { solicitud_id: id } = crear();
  const { oferta_id } = ofertar(id, 3, 'demo');
  aceptar(oferta_id);
  avanzar(id, 'en_camino', 'demo');
  avanzar(id, 'en_servicio', 'demo');
  completar(id, codigoCierre(id), false, 'demo');
  const l = ledgerServicio(id);
  assert.equal(l.establecimiento_id, 3);
  assert.equal(l.notas, 'Base = importe neto declarado por el prestador (traslada IVA: sí); AutoTech no procesó el pago. Solicitud DEMO.');
  assert.equal(l.importe_operacion_neto, 302.16);
  assert.equal(l.iva_operacion, 48.34);
  assert.equal(l.total_operacion, 350.5);
});

prueba('bloque 4: recalcular servicio sin tarifa aplica regla nueva y deja auditoría completa', () => {
  const { id } = enServicio();
  completar(id, codigoCierre(id));
  const anterior = ledgerServicio(id);
  // La función original debe rechazar la fila de servicios aun estando sin_tarifa.
  rechaza(`SELECT public.admin_recalcular_comision(${anterior.id});`, 'superadmin', '22023');
  assert.deepEqual(ledgerServicio(id), anterior);
  assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion = 'recalcular_comision';"), '0');
  const regla = reglaServicio(0.08, 'negocio', 1);
  for (const nombre of ['proveedor', 'personal', 'cliente', 'proveedorB', 'anon', 'sinSesion'])
    rechaza(`SELECT public.admin_recalcular_comision_servicio(${anterior.id});`, nombre);
  assert.deepEqual(ledgerServicio(id), anterior);
  sql(`SELECT public.admin_recalcular_comision_servicio(${anterior.id});`, 'superadmin');
  const nueva = ledgerServicio(id);
  assert.equal(nueva.estado, 'devengada');
  assert.equal(nueva.regla_id, regla);
  assert.equal(nueva.base_calculo, 302.16);
  assert.equal(nueva.tasa, 0.08);
  assert.equal(nueva.importe, 24.17);
  for (const campo of ['id', 'solicitud_servicio_id', 'fecha_operacion', 'total_operacion',
    'importe_operacion_neto', 'iva_operacion', 'notas', 'devengada_en']) assert.equal(nueva[campo], anterior[campo]);
  const auditoria = json(`SELECT to_jsonb(a) FROM public.auditoria_administrativa a
    WHERE accion = 'recalcular_comision_servicio';`);
  assert.equal(auditoria.actor_id, usuarios.superadmin);
  assert.equal(auditoria.detalle.ledger_id, anterior.id);
  assert.deepEqual(auditoria.detalle.anterior, anterior);
  assert.deepEqual(auditoria.detalle.calculo, { base_calculo: 302.16, regla_id: regla, tasa: 0.08, importe: 24.17 });
  rechaza(`SELECT public.admin_recalcular_comision_servicio(${anterior.id});`, 'superadmin', '22023');
  assert.deepEqual(ledgerServicio(id), nueva);
  assert.equal(contarComisiones(id), '1');
  assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion = 'recalcular_comision_servicio';"), '1');
});

prueba('bloque 4: recalcular sin regla conserva sin_tarifa; rechaza inexistentes y filas ajenas a servicios', () => {
  const { id } = enServicio();
  completar(id, codigoCierre(id));
  const l = ledgerServicio(id);
  sql(`SELECT public.admin_recalcular_comision_servicio(${l.id});`, 'superadmin');
  assert.equal(ledgerServicio(id).estado, 'sin_tarifa');
  assert.equal(ledgerServicio(id).regla_id, null);
  rechaza('SELECT public.admin_recalcular_comision_servicio(-1);', 'superadmin', '22023');
  const ajena = sql(`INSERT INTO public.comisiones_ledger (linea, base_calculo, estado)
    VALUES ('refacciones', 100, 'sin_tarifa') RETURNING id;`);
  rechaza(`SELECT public.admin_recalcular_comision_servicio(${ajena});`, 'superadmin', '22023');
  assert.equal(sql(`SELECT estado FROM public.comisiones_ledger WHERE id = ${ajena};`), 'sin_tarifa');
});

prueba('bloque 4: códigos sin permisos directos y helpers de comisión cerrados', () => {
  const { id } = asignada();
  rechaza(`SELECT privado.devengar_comision_servicio(${id});`, undefined, '22023');
  for (const nombre of ['anon', 'cliente', 'proveedor', 'personal', 'superadmin']) {
    for (const consulta of ['SELECT * FROM public.codigos_cierre_servicio;',
      `INSERT INTO public.codigos_cierre_servicio (solicitud_id, codigo) VALUES (${id}, '123456');`,
      "UPDATE public.codigos_cierre_servicio SET codigo = '123456';",
      'DELETE FROM public.codigos_cierre_servicio;', 'TRUNCATE public.codigos_cierre_servicio;'])
      rechaza(consulta, nombre);
    for (const funcion of ['calcular_comision_servicio', 'devengar_comision_servicio'])
      rechaza(`SELECT privado.${funcion}(${id});`, nombre);
  }
  assert.equal(sql(`SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
    AND tablename = 'codigos_cierre_servicio';`), '0');
  assert.equal(sql("SELECT relrowsecurity FROM pg_class WHERE oid = 'public.codigos_cierre_servicio'::regclass;"), 't');
});

prueba('bloque 4: convenio prevalece; vigencia, actividad y desempates respetan el criterio del ledger', () => {
  reglaServicio(0.05);
  reglaServicio(0.1, 'negocio', 1);
  const convenioAnterior = reglaServicio(0.15, 'convenio', 1);
  const convenio = reglaServicio(0.2, 'convenio', 1);
  sql(`UPDATE public.comisiones_reglas SET vigente_desde = now() - interval '2 hours'
      WHERE id = ${convenioAnterior};
    UPDATE public.comisiones_reglas SET vigente_desde = now() - interval '1 hour'
      WHERE id = ${convenio};`);
  const { id } = enServicio();
  assert.equal(sql(`SELECT regla_id FROM privado.calcular_comision_servicio(${id});`), String(convenio));
  // Una fecha más reciente gana aunque el id sea menor.
  sql(`UPDATE public.comisiones_reglas SET vigente_desde = now() - interval '30 minutes'
    WHERE id = ${convenioAnterior};`);
  assert.equal(sql(`SELECT regla_id FROM privado.calcular_comision_servicio(${id});`), String(convenioAnterior));
  // Con la misma fecha, gana el id mayor.
  sql(`UPDATE public.comisiones_reglas SET vigente_desde = now() - interval '1 hour'
    WHERE id IN (${convenioAnterior}, ${convenio});`);
  assert.equal(sql(`SELECT regla_id FROM privado.calcular_comision_servicio(${id});`), String(convenio));
  const futura = reglaServicio(0.9, 'convenio', 1);
  const vencida = reglaServicio(0.91, 'convenio', 1);
  const inactiva = reglaServicio(0.92, 'convenio', 1);
  reglaServicio(0.93, 'convenio', 2);
  sql(`UPDATE public.comisiones_reglas SET vigente_desde = now() + interval '1 hour' WHERE id = ${futura};
    UPDATE public.comisiones_reglas SET vigente_desde = now() - interval '1 hour', vigente_hasta = now()
      WHERE id = ${vencida};
    UPDATE public.comisiones_reglas SET activa = false WHERE id = ${inactiva};
    INSERT INTO public.comisiones_reglas (linea, alcance, tasa) VALUES ('refacciones', 'global', 0.94);`);
  completar(id, codigoCierre(id));
  const l = ledgerServicio(id);
  assert.equal(l.regla_id, convenio);
  assert.equal(l.importe, 60.43);
});

prueba('bloque 4: el ledger impide duplicar solicitudes o asociarlas a otra línea/sub-orden', () => {
  const { id } = enServicio();
  completar(id, codigoCierre(id));
  rechaza(`INSERT INTO public.comisiones_ledger (linea, solicitud_servicio_id, base_calculo, estado)
    VALUES ('servicios', ${id}, 350.5, 'sin_tarifa');`, undefined, '23505');
  const l = ledgerServicio(id);
  rechaza(`UPDATE public.comisiones_ledger SET linea = 'refacciones' WHERE id = ${l.id};`, undefined, '23514');
  // No se necesitan fixtures de pedidos para comprobar el CHECK con un id de sub-orden ficticio.
  rechaza(`UPDATE public.comisiones_ledger SET sub_orden_id = -1 WHERE id = ${l.id};`, undefined, '23514');
  assert.equal(contarComisiones(id), '1');
  assert.deepEqual(ledgerServicio(id), l);
});

prueba('bloque 4: RLS del ledger de servicios — admin del establecimiento y superadmin sí; empleado, otro negocio y cliente no', () => {
  sql(`UPDATE public.personal_establecimiento SET rol_negocio = 'admin'
    WHERE usuario_id = '${usuarios.proveedor}' AND establecimiento_id = 1;
    UPDATE public.personal_establecimiento SET rol_negocio = 'admin'
    WHERE usuario_id = '${usuarios.proveedorB}' AND establecimiento_id = 2;`);
  const { id } = enServicio();
  assert.equal(completar(id, codigoCierre(id)).ok, true);
  const visibles = nombre => sql(
    `SELECT count(*) FROM public.comisiones_ledger WHERE solicitud_servicio_id = ${id};`, nombre);
  assert.equal(visibles('proveedor'), '1');
  assert.equal(visibles('superadmin'), '1');
  // `personal` es empleado (no admin) del mismo establecimiento: no ve comisiones.
  for (const nombre of ['personal', 'proveedorB', 'cliente', 'clienteB', 'sinMembresia']) assert.equal(visibles(nombre), '0');
  rechaza(`SELECT count(*) FROM public.comisiones_ledger;`, 'anon');
});

// SRV-1b bloque 5: escenario DEMO de extremo a extremo y concurrencia real (dos sesiones psql simultáneas).
const ejecutarComo = (consulta, nombre) => pg.ejecutarAsync(consulta, como(nombre));

prueba('bloque 5: escenario DEMO batería — solicitar, ofertar, aceptar, nadie más se apropia, completar con código, una comisión', () => {
  sql("UPDATE public.configuracion_publica SET valor = 'true' WHERE clave = 'modo_demo';");
  // Solo el prestador DEMO queda disponible: la oferta proviene de él.
  disponibilidad(1, 'proveedor', 'no_disponible');
  disponibilidad(2, 'proveedorB', 'no_disponible');
  const r = crear({ descripcion: 'Batería descargada, el auto no enciende' });
  assert.deepEqual([r.estado, r.proveedores_disponibles], ['abierta', 1]);
  const id = r.solicitud_id;
  assert.equal(sql(`SELECT es_demo FROM public.solicitudes_servicio WHERE id = ${id};`), 't');
  // El DEMO ve la solicitud sin ubicación precisa y oferta.
  const vista = bandeja(3, 'demo').abiertas.find(s => s.id === id);
  for (const campo of ['latitud', 'longitud', 'referencia_ubicacion', 'cliente_id']) assert.equal(campo in vista, false);
  const { oferta_id } = ofertar(id, 3, 'demo', { precio: 420, alcance: 'Paso de corriente y revisión de bornes' });
  const oferta = mis()[0].ofertas[0];
  assert.deepEqual([oferta.precio, oferta.tiempo_estimado_min, oferta.establecimiento.es_demo, oferta.establecimiento.verificado],
    [420, 25, true, false]);
  aceptar(oferta_id);
  assert.equal(estado(id), 'aceptada');
  // Otro prestador (real, verificado y con capacidad) no puede apropiarse de la solicitud.
  disponibilidad(1, 'proveedor');
  rechaza(ofertarSQL(id, 1), 'proveedor', '22023', 'solicitud_no_vigente');
  rechaza(`SELECT public.proveedor_actualizar_solicitud(${id}, 'en_camino', NULL);`, 'proveedor');
  rechaza(`SELECT public.proveedor_completar_servicio(${id}, '000000', true);`, 'proveedor');
  assert.equal(sql(`SELECT count(*) FROM public.solicitudes_servicio WHERE id = ${id};`, 'proveedor'), '0');
  avanzar(id, 'en_camino', 'demo');
  avanzar(id, 'en_servicio', 'demo');
  const codigo = codigoCierre(id);
  assert.deepEqual(completar(id, codigo, true, 'demo'), { ok: true, intentos_restantes: 5 });
  assert.equal(estado(id), 'completada');
  const l = ledgerServicio(id);
  assert.equal(contarComisiones(id), '1');
  assert.equal(l.establecimiento_id, 3);
  assert.equal(l.base_calculo, 362.07);
  assert.match(l.notas, /Solicitud DEMO\.$/);
  // Reutilizar el código o completar dos veces se rechaza y no duplica la comisión.
  rechaza(completarSQL(id, codigo), 'demo', '22023', 'estado_invalido');
  rechaza(`SELECT public.cliente_codigo_cierre(${id}, false);`, 'cliente', '22023', 'estado_invalido');
  assert.equal(contarComisiones(id), '1');
  const historial = json(`SELECT jsonb_agg(estado_nuevo ORDER BY id) FROM public.historial_solicitud_servicio
    WHERE solicitud_id = ${id} AND estado_anterior IS DISTINCT FROM estado_nuevo;`);
  assert.deepEqual(historial, ['abierta', 'con_ofertas', 'aceptada', 'en_camino', 'en_servicio', 'completada']);
});

prueba('bloque 5: casos alternos — sin proveedores, oferta rechazada, cancelación y disponibilidad vencida', () => {
  disponibilidad(1, 'proveedor', 'no_disponible');
  disponibilidad(2, 'proveedorB', 'no_disponible');
  const sin = crear();
  assert.deepEqual([sin.estado, sin.motivo, sin.proveedores_disponibles], ['sin_cobertura', 'sin_proveedores_disponibles', 0]);
  disponibilidad(1, 'proveedor');
  const { solicitud_id: id } = crear({}, 'clienteB');
  const { oferta_id } = ofertar(id);
  sql(`SELECT public.cliente_rechazar_oferta(${oferta_id}, 'Muy caro');`, 'clienteB');
  assert.equal(estado(id), 'abierta');
  rechaza(`SELECT public.cliente_aceptar_oferta(${oferta_id});`, 'clienteB', '22023', 'oferta_no_vigente');
  const segunda = ofertar(id, 1, 'proveedor', { precio: 300 });
  expirarDisponibilidad(1);
  rechaza(`SELECT public.cliente_aceptar_oferta(${segunda.oferta_id});`, 'clienteB', '22023', 'proveedor_no_disponible');
  rechaza(ofertarSQL(id, 1), 'proveedor', '22023', 'proveedor_no_disponible');
  sql(`SELECT public.cliente_cancelar_solicitud(${id}, 'Ya arrancó');`, 'clienteB');
  assert.equal(estado(id), 'cancelada_cliente');
  assert.equal(sql(`SELECT estado FROM public.ofertas_servicio WHERE id = ${segunda.oferta_id};`), 'descartada');
  assert.equal(sql(`SELECT count(*) FROM public.comisiones_ledger WHERE solicitud_servicio_id = ${id};`), '0');
});

prueba('bloque 5: concurrencia — dos aceptaciones simultáneas asignan un solo prestador', async () => {
  const { solicitud_id: id } = crear();
  const a = ofertar(id, 1, 'proveedor');
  const b = ofertar(id, 2, 'proveedorB');
  const resultados = await Promise.all([a.oferta_id, b.oferta_id].map(oferta =>
    ejecutarComo(`SELECT pg_sleep(0.2); SELECT public.cliente_aceptar_oferta(${oferta});`, 'cliente')));
  assert.equal(resultados.filter(r => r.ok).length, 1, JSON.stringify(resultados));
  assert.equal(sql(`SELECT count(*) FROM public.ofertas_servicio WHERE solicitud_id = ${id} AND estado = 'aceptada';`), '1');
  assert.equal(sql(`SELECT count(*) FROM public.ofertas_servicio WHERE solicitud_id = ${id} AND estado = 'enviada';`), '0');
  assert.equal(estado(id), 'aceptada');
});

prueba('bloque 5: concurrencia — dos finalizaciones simultáneas con el código correcto dejan una sola comisión', async () => {
  reglaServicio(0.1);
  const { id } = enServicio();
  const codigo = codigoCierre(id);
  const resultados = await Promise.all([1, 2].map(() =>
    ejecutarComo(`SELECT pg_sleep(0.2); SELECT public.proveedor_completar_servicio(${id}, '${codigo}', true);`, 'proveedor')));
  const exitos = resultados.filter(r => r.ok && JSON.parse(r.salida.split('\n').at(-1)).ok === true);
  assert.equal(exitos.length, 1, JSON.stringify(resultados));
  assert.equal(contarComisiones(id), '1');
  assert.equal(ledgerServicio(id).importe, 30.22);
  assert.equal(estado(id), 'completada');
});

// SRV-1c: total congelado, declaración fiscal, privacidad y mantenimiento.
prueba('1c: IVA obligatorio y estricto; total 464 incluye 64 de IVA y comisión sobre 400', () => {
  const { solicitud_id: id } = crear();
  const sinCampo = datosOferta();
  delete sinCampo.traslada_iva;
  for (const datos of [sinCampo, ...[null, 'true', 'false', 0, 1, {}, []].map(traslada_iva => datosOferta({ traslada_iva }))])
    rechaza(ofertarSQL(id, 1, datos), 'proveedor', '22023', 'datos_invalidos');
  reglaServicio(0.1);
  const { oferta_id } = ofertar(id, 1, 'proveedor', { precio: 464 });
  const o = mis()[0].ofertas[0];
  assert.deepEqual([o.precio, o.traslada_iva, o.importe_neto, o.iva, o.tasa_iva], [464, true, 400, 64, 0.16]);
  aceptar(oferta_id);
  // Una configuración fiscal posterior no revaloriza una oferta aceptada.
  sql("UPDATE public.configuracion_publica SET valor = '0.08' WHERE clave = 'tasa_iva';");
  avanzar(id, 'en_camino'); avanzar(id, 'en_servicio');
  completar(id, codigoCierre(id), false);
  const l = ledgerServicio(id);
  assert.deepEqual([l.importe_operacion_neto, l.iva_operacion, l.total_operacion, l.base_calculo, l.importe],
    [400, 64, 464, 400, 40]);
  assert.equal(l.notas, 'Base = importe neto declarado por el prestador (traslada IVA: sí); AutoTech no procesó el pago.');
  assert.equal(mis()[0].cobro_reportado, false);
});

prueba('1c: sin IVA y con centavos conservan exactamente el total declarado', () => {
  reglaServicio(0.1);
  for (const traslada_iva of [true, false]) {
    const { solicitud_id: id } = crear();
    const { oferta_id } = ofertar(id, 1, 'proveedor', { precio: 350.50, traslada_iva });
    const o = mis()[0].ofertas[0];
    assert.deepEqual([o.importe_neto, o.iva, o.tasa_iva], traslada_iva ? [302.16, 48.34, 0.16] : [350.5, 0, null]);
    assert.equal(sql(`SELECT importe_neto + iva = precio FROM public.ofertas_servicio WHERE id = ${oferta_id};`), 't');
    aceptar(oferta_id);
    avanzar(id, 'en_camino'); avanzar(id, 'en_servicio');
    completar(id, codigoCierre(id));
    const l = ledgerServicio(id);
    assert.deepEqual([l.importe_operacion_neto, l.iva_operacion, l.total_operacion, l.base_calculo, l.importe],
      traslada_iva ? [302.16, 48.34, 350.5, 302.16, 30.22] : [350.5, 0, 350.5, 350.5, 35.05]);
    assert.equal(l.notas, `Base = importe neto declarado por el prestador (traslada IVA: ${traslada_iva ? 'sí' : 'no'}); AutoTech no procesó el pago.`);
  }
});

prueba('1c: postgres tampoco puede cambiar términos de ofertas ni identidad/asignación fijada', () => {
  const { solicitud_id: id } = crear();
  const { oferta_id } = ofertar(id);
  const original = json(`SELECT to_jsonb(o) FROM public.ofertas_servicio o WHERE id = ${oferta_id};`);
  for (const cambio of ['id = -1', 'solicitud_id = -1', 'establecimiento_id = 2', 'precio = 464',
    'traslada_iva = false', 'importe_neto = 400', 'iva = 64', 'tasa_iva = 0.08', "alcance = 'Otro alcance'",
    'tiempo_estimado_min = 60', "condiciones = 'Otras condiciones'", 'creada_por = NULL',
    "creada_en = creada_en - interval '1 minute'", "expira_en = expira_en + interval '1 minute'"])
    rechaza(`UPDATE public.ofertas_servicio SET ${cambio} WHERE id = ${oferta_id};`, undefined, '22023', 'oferta_inmutable');
  assert.deepEqual(json(`SELECT to_jsonb(o) FROM public.ofertas_servicio o WHERE id = ${oferta_id};`), original);
  for (const cambio of [`cliente_id = '${usuarios.clienteB}'`, "categoria = 'grua'", 'es_demo = NOT es_demo',
    "creada_en = creada_en - interval '1 minute'"])
    rechaza(`UPDATE public.solicitudes_servicio SET ${cambio} WHERE id = ${id};`, undefined, '22023', 'asignacion_inmutable');
  aceptar(oferta_id);
  for (const cambio of ['oferta_aceptada_id = NULL', 'oferta_aceptada_id = -1', 'establecimiento_id = NULL', 'establecimiento_id = 2'])
    rechaza(`UPDATE public.solicitudes_servicio SET ${cambio} WHERE id = ${id};`, undefined, '22023', 'asignacion_inmutable');
  assert.equal(estado(id), 'aceptada');
  assert.equal(sql(`SELECT estado FROM public.ofertas_servicio WHERE id = ${oferta_id};`), 'aceptada');
  // Las escrituras legítimas de estado/cerrada_en siguen funcionando.
  assert.ok(sql(`SELECT cerrada_en IS NOT NULL FROM public.ofertas_servicio WHERE id = ${oferta_id};`) === 't');
});

prueba('1c: ubicación precisa solo durante atención; finales en bandeja sin claves de ubicación', () => {
  for (const final of ['completada', 'cancelada_cliente', 'cancelada_proveedor']) {
    const { id } = asignada();
    const visible = nombre => sql(`SELECT count(*) FROM public.solicitudes_servicio WHERE id = ${id};`, nombre);
    assert.equal(visible('proveedor'), '1');
    if (final === 'completada') {
      avanzar(id, 'en_camino'); avanzar(id, 'en_servicio');
      completar(id, codigoCierre(id));
    } else if (final === 'cancelada_cliente') cancelar(id);
    else avanzar(id, 'cancelada_proveedor', 'proveedor', "'Avería de la unidad'");
    for (const n of ['proveedor', 'personal', 'proveedorB']) assert.equal(visible(n), '0');
    for (const n of ['cliente', 'superadmin']) assert.equal(visible(n), '1');
    const s = bandeja().asignadas.find(s => s.id === id);
    assert.equal(s.estado, final);
    for (const campo of ['latitud', 'longitud', 'referencia_ubicacion']) assert.equal(campo in s, false);
    assert.doesNotMatch(JSON.stringify(s), /Junto al letrero azul/);
  }
});

prueba('1c: retención desde última transición real; minimización idempotente sin tocar activas ni finales recientes', () => {
  const ids = [];
  for (const final of ['completada', 'cancelada_cliente', 'cancelada_proveedor', 'sin_cobertura', 'vencida']) {
    sql("UPDATE public.configuracion_publica SET valor = '20' WHERE clave = 'solicitudes_servicio_por_hora';");
    let id;
    if (final === 'sin_cobertura') {
      disponibilidad(1, 'proveedor', 'no_disponible'); disponibilidad(2, 'proveedorB', 'no_disponible');
      id = crear({ latitud: 0.01234, longitud: 0.02345 }).solicitud_id;
      disponibilidad(); disponibilidad(2, 'proveedorB');
    } else {
      id = crear({ latitud: 0.01234, longitud: 0.02345 }).solicitud_id;
      if (final === 'vencida') {
        sql(`UPDATE public.solicitudes_servicio SET expira_en = now() - interval '1 minute' WHERE id = ${id};`);
        sql('SELECT public.vencer_solicitudes_servicio();');
      } else if (final === 'cancelada_cliente') cancelar(id);
      else {
        aceptar(ofertar(id).oferta_id);
        if (final === 'cancelada_proveedor') avanzar(id, final, 'proveedor', "'No puedo atender'");
        else {
          avanzar(id, 'en_camino'); avanzar(id, 'en_servicio'); completar(id, codigoCierre(id));
        }
      }
    }
    assert.equal(estado(id), final);
    sql(`UPDATE public.historial_solicitud_servicio SET ocurrido_en = now() - interval '31 days'
      WHERE solicitud_id = ${id};
      INSERT INTO public.historial_solicitud_servicio (solicitud_id, estado_anterior, estado_nuevo, motivo)
        VALUES (${id}, '${final}', '${final}', 'evento reciente sin transición');`);
    ids.push(id);
  }
  const reciente = crear({ latitud: 0.01234 }).solicitud_id;
  cancelar(reciente);
  // Solo las transiciones antiguas se envejecen; la última es reciente y conserva la ubicación.
  sql(`UPDATE public.historial_solicitud_servicio SET ocurrido_en = now() - interval '31 days'
    WHERE solicitud_id = ${reciente} AND estado_nuevo = 'abierta';`);
  const activa = crear({ latitud: 0.01234 }, 'clienteB').solicitud_id;
  sql(`UPDATE public.historial_solicitud_servicio SET ocurrido_en = now() - interval '31 days' WHERE solicitud_id = ${activa};`);
  sql(`UPDATE public.solicitudes_servicio SET expira_en = now() - interval '1 minute'
    WHERE id IN (${ids.join(',')}, ${reciente});`);
  const estadosFinales = () => json(`SELECT jsonb_object_agg(id, estado) FROM public.solicitudes_servicio
    WHERE id IN (${ids.join(',')}, ${reciente});`);
  const estadosAntes = estadosFinales();
  const intactas = () => json(`SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.solicitudes_servicio s
    WHERE id IN (${reciente}, ${activa});`);
  const antes = intactas();
  assert.deepEqual(json('SELECT public.mantenimiento_servicios();'), { vencidas: 0, minimizadas: 5 });
  for (const id of ids) {
    const s = json(`SELECT to_jsonb(s) FROM public.solicitudes_servicio s WHERE id = ${id};`);
    assert.deepEqual([s.latitud, s.longitud, s.referencia_ubicacion], [0.01, 0.02, null]);
    assert.ok(s.ubicacion_minimizada_en);
    const h = json(`SELECT to_jsonb(h) FROM public.historial_solicitud_servicio h
      WHERE solicitud_id = ${id} AND motivo = 'ubicación minimizada';`);
    assert.equal(h.estado_anterior, s.estado); assert.equal(h.estado_nuevo, s.estado);
    assert.equal(h.motivo, 'ubicación minimizada');
    if (s.estado !== 'completada') assert.equal(contarComisiones(id), '0');
  }
  const minimizadas = () => json(`SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.solicitudes_servicio s WHERE id IN (${ids.join(',')});`);
  const primera = minimizadas();
  assert.deepEqual(json('SELECT public.mantenimiento_servicios();'), { vencidas: 0, minimizadas: 0 });
  assert.deepEqual(minimizadas(), primera);
  assert.deepEqual(intactas(), antes);
  assert.deepEqual(estadosFinales(), estadosAntes);
  assert.equal(sql("SELECT count(*) FROM public.historial_solicitud_servicio WHERE motivo = 'ubicación minimizada';"), '5');
  for (const nombre of ['anon', 'cliente', 'proveedor', 'superadmin'])
    rechaza('SELECT privado.minimizar_ubicaciones_servicio();', nombre);
});

const migracionMantenimiento = () => readFileSync(ARCHIVOS.find(p => p.endsWith('20261112_srv_mantenimiento_cron.sql')), 'utf8');
prueba('1c: cron idempotente, reservas intactas y mantenimiento restringido', () => {
  const indiceShim = ARCHIVOS.findIndex(p => p.endsWith('pg-cron-shim.sql'));
  assert.ok(indiceShim >= 0 && indiceShim < ARCHIVOS.length - 1);
  const reservas = () => json("SELECT jsonb_agg(to_jsonb(j) ORDER BY jobid) FROM cron.job j WHERE jobname = 'autotech_liberar_reservas';");
  const antes = reservas();
  assert.equal(antes.length, 1);
  assert.equal(antes[0].command, 'SELECT public.liberar_reservas_vencidas();');
  for (let i = 0; i < 2; i++) {
    sql(migracionMantenimiento());
    const jobs = json("SELECT jsonb_agg(to_jsonb(j)) FROM cron.job j WHERE jobname = 'autotech_mantenimiento_servicios';");
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].schedule, '*/5 * * * *');
    assert.equal(jobs[0].command, 'SELECT public.mantenimiento_servicios();');
    assert.deepEqual(reservas(), antes);
  }
  for (const nombre of ['cliente', 'proveedor', 'personal', 'anon']) rechaza('SELECT public.mantenimiento_servicios();', nombre);
  for (const nombre of [undefined, 'sinSesion', 'superadmin'])
    assert.deepEqual(json('SELECT public.mantenimiento_servicios();', nombre), { vencidas: 0, minimizadas: 0 });
  assert.equal(sql("SELECT prosecdef AND proconfig = ARRAY['search_path=\"\"'] FROM pg_proc WHERE oid = 'public.mantenimiento_servicios()'::regprocedure;"), 't');
});

prueba('1c: migración de mantenimiento también funciona sin esquema cron', () => {
  sql('ALTER SCHEMA cron RENAME TO cron_fixture;');
  try { sql(migracionMantenimiento()); }
  finally { sql('ALTER SCHEMA cron_fixture RENAME TO cron;'); }
  assert.equal(sql("SELECT count(*) FROM cron.job WHERE jobname = 'autotech_mantenimiento_servicios';"), '1');
});

prueba('1c: oferta vencida por barrido no se acepta; finales nunca vencen ni devengan por mantenimiento', () => {
  const { solicitud_id: id } = crear();
  const { oferta_id } = ofertar(id);
  fecharFixture('ofertas_servicio', `expira_en = clock_timestamp() - interval '1 minute' WHERE id = ${oferta_id}`);
  assert.deepEqual(json('SELECT public.mantenimiento_servicios();'), { vencidas: 0, minimizadas: 0 });
  assert.equal(sql(`SELECT estado FROM public.ofertas_servicio WHERE id = ${oferta_id};`), 'vencida');
  rechaza(`SELECT public.cliente_aceptar_oferta(${oferta_id});`, 'cliente', '22023', 'oferta_no_vigente');
  sql(`UPDATE public.solicitudes_servicio SET expira_en = now() - interval '1 minute' WHERE id = ${id};`);
  assert.equal(json('SELECT public.mantenimiento_servicios();').vencidas, 1);
  assert.equal(estado(id), 'vencida'); assert.equal(contarComisiones(id), '0');
  const cancelada = asignada().id; cancelar(cancelada);
  const completada = enServicio().id; completar(completada, codigoCierre(completada));
  const ledgerAntes = ledgerServicio(completada);
  sql(`UPDATE public.solicitudes_servicio SET expira_en = now() - interval '1 minute';`);
  assert.deepEqual(json('SELECT public.mantenimiento_servicios();'), { vencidas: 0, minimizadas: 0 });
  assert.equal(estado(cancelada), 'cancelada_cliente'); assert.equal(contarComisiones(cancelada), '0');
  assert.equal(estado(completada), 'completada'); assert.deepEqual(ledgerServicio(completada), ledgerAntes);
  for (const solicitud of [id, cancelada]) rechaza(`SELECT privado.devengar_comision_servicio(${solicitud});`, undefined, '22023');
});

// Las barreras observan estados de PostgreSQL, no presuponen quién ganó por una pausa de JS.
async function esperarActividad(aplicacion, evento) {
  const limite = Date.now() + 10000;
  while (Date.now() < limite) {
    const pid = sql(`SELECT pid FROM pg_stat_activity WHERE application_name = '${aplicacion}'
      AND wait_event = '${evento}' AND state = 'active';`);
    if (pid) return Number(pid);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail(`No se alcanzó la barrera ${aplicacion}/${evento}`);
}

prueba('1c: aceptación bloqueada tras validar y reloj vencido; mantenimiento omite el candado', async () => {
  const { solicitud_id: id } = crear();
  const { oferta_id } = ofertar(id);
  // La sesión portera conserva un advisory lock hasta que el test la cancela explícitamente.
  const portera = pg.ejecutarAsync(`BEGIN; SET LOCAL application_name = 'srv1c_portera';
    SELECT pg_advisory_xact_lock(61112, 1); SELECT pg_sleep(30); COMMIT;`);
  let pidPortera; let aceptacion;
  try {
    pidPortera = await esperarActividad('srv1c_portera', 'PgSleep');
    // Margen para iniciar la aceptación; el orden posterior lo fijan las barreras.
    sql(`UPDATE public.solicitudes_servicio SET expira_en = clock_timestamp() + interval '5 seconds' WHERE id = ${id};`);
    fecharFixture('ofertas_servicio', `expira_en = (SELECT expira_en FROM public.solicitudes_servicio WHERE id = ${id}) WHERE id = ${oferta_id}`);
    aceptacion = ejecutarComo(`SET LOCAL application_name = 'srv1c_aceptacion';
      SELECT public.cliente_aceptar_oferta(${oferta_id}); SELECT pg_sleep(0.5);
      SELECT pg_advisory_xact_lock(61112, 1);`, 'cliente');
    await esperarActividad('srv1c_aceptacion', 'advisory');
    // Esperar el vencimiento real mientras la aceptación sigue conservando su bloqueo de fila.
    sql(`SELECT pg_sleep(greatest(0, extract(epoch FROM expira_en - clock_timestamp())) + 0.02)
      FROM public.solicitudes_servicio WHERE id = ${id};`);
    assert.equal(sql(`SELECT expira_en < clock_timestamp() FROM public.solicitudes_servicio WHERE id = ${id};`), 't');
    const r = json("SET statement_timeout = '250ms'; SELECT public.mantenimiento_servicios();");
    assert.deepEqual(r, { vencidas: 0, minimizadas: 0 });
    await esperarActividad('srv1c_aceptacion', 'advisory');
  } finally {
    // También libera la barrera si una aserción falla; ninguna sesión sobrevive al test.
    sql("SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE application_name = 'srv1c_portera';");
    const cierrePortera = await portera;
    assert.equal(cierrePortera.ok, false, 'La cancelación explícita libera la portera');
    if (aceptacion) {
      const r = await aceptacion;
      assert.ok(r.ok, r.mensaje);
    }
  }
  assert.ok(pidPortera);
  assert.equal(estado(id), 'aceptada');
  assert.equal(sql(`SELECT estado FROM public.ofertas_servicio WHERE id = ${oferta_id};`), 'aceptada');
  assert.equal(sql(`SELECT aceptada_en < expira_en FROM public.solicitudes_servicio WHERE id = ${id};`), 't');
  assert.equal(contarComisiones(id), '0');
  assert.deepEqual(json('SELECT public.mantenimiento_servicios();'), { vencidas: 0, minimizadas: 0 });
  assert.equal(estado(id), 'aceptada');
});

prueba('1c: aceptación iniciada antes de vencer revalida después de esperar el bloqueo', async () => {
  const { solicitud_id: id } = crear();
  const { oferta_id } = ofertar(id);
  const portera = pg.ejecutarAsync(`BEGIN; SET LOCAL application_name = 'srv1c_portera_tardia';
    SELECT pg_advisory_xact_lock(61112, 2); SELECT pg_sleep(30); COMMIT;`);
  let bloqueo; let aceptacion;
  try {
    await esperarActividad('srv1c_portera_tardia', 'PgSleep');
    fecharFixture('ofertas_servicio', `expira_en = clock_timestamp() + interval '5 seconds' WHERE id = ${oferta_id}`);
    bloqueo = pg.ejecutarAsync(`BEGIN; SET LOCAL application_name = 'srv1c_bloqueo_tardio';
      SELECT id FROM public.solicitudes_servicio WHERE id = ${id} FOR UPDATE;
      SELECT pg_advisory_xact_lock(61112, 2); COMMIT;`);
    await esperarActividad('srv1c_bloqueo_tardio', 'advisory');
    aceptacion = ejecutarComo(`SET LOCAL application_name = 'srv1c_aceptacion_tardia';
      DO $prueba$ DECLARE v_hint text; BEGIN
        BEGIN
          PERFORM public.cliente_aceptar_oferta(${oferta_id});
        EXCEPTION WHEN SQLSTATE '22023' THEN
          GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
          IF v_hint IS DISTINCT FROM 'oferta_no_vigente' THEN RAISE EXCEPTION 'HINT inesperado: %', v_hint; END IF;
          RETURN;
        END;
        RAISE EXCEPTION 'Se aceptó una oferta vencida durante la espera';
      END $prueba$;`, 'cliente');
    await esperarActividad('srv1c_aceptacion_tardia', 'transactionid');
    // La transacción que intenta aceptar empezó con la oferta vigente.
    assert.equal(sql(`SELECT a.xact_start < o.expira_en FROM pg_stat_activity a CROSS JOIN public.ofertas_servicio o
      WHERE a.application_name = 'srv1c_aceptacion_tardia' AND o.id = ${oferta_id};`), 't');
    sql(`SELECT pg_sleep(greatest(0, extract(epoch FROM expira_en - clock_timestamp())) + 0.02)
      FROM public.ofertas_servicio WHERE id = ${oferta_id};`);
  } finally {
    sql("SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE application_name = 'srv1c_portera_tardia';");
    await portera;
    if (bloqueo) { const r = await bloqueo; assert.ok(r.ok, r.mensaje); }
    if (aceptacion) { const r = await aceptacion; assert.ok(r.ok, r.mensaje); }
  }
  assert.equal(sql(`SELECT count(*) FROM public.ofertas_servicio WHERE id = ${oferta_id} AND estado = 'aceptada';`), '0');
  assert.equal(sql(`SELECT oferta_aceptada_id IS NULL AND establecimiento_id IS NULL FROM public.solicitudes_servicio WHERE id = ${id};`), 't');
  assert.equal(contarComisiones(id), '0');
  sql('SELECT public.mantenimiento_servicios();');
  assert.equal(sql(`SELECT estado FROM public.ofertas_servicio WHERE id = ${oferta_id};`), 'vencida');
  assert.equal(estado(id), 'abierta');
});
