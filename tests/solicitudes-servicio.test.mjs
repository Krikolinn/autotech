// SRV-1b bloques 1+2: PostgreSQL efímero y sesiones PostgREST. Solo fixtures locales.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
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
    ['solicitudes_servicio_por_hora', '3']])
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
const datosOferta = (extras = {}) => ({ precio: 350.50, alcance: 'Paso de corriente',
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
    UPDATE public.categorias_servicio SET activa = true;
  `);
  for (const [id, nombre] of [[1, 'proveedor'], [2, 'proveedorB'], [3, 'demo'], [4, 'sinVerificar'],
    [5, 'lejos'], [6, 'sinCapacidad'], [7, 'sinCobertura'], [8, 'inactivo']]) disponibilidad(id, nombre);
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
  sql("UPDATE public.solicitudes_servicio SET creada_en = now() - interval '61 minutes';");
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
  assert.equal(s.distancia_aprox_km * 2, Math.round(s.distancia_aprox_km * 2));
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
    jsonb_build_object('precio', 'NaN'::numeric, 'alcance', 'Paso de corriente'));`, 'proveedor', '22023');
  const o = ofertar(id, 1, 'proveedor', { precio: 100000, tiempo_estimado_min: null, condiciones: null });
  assert.equal(mis()[0].ofertas[0].tiempo_estimado_min, null);
  sql(`SELECT public.proveedor_retirar_oferta(${o.oferta_id});`, 'personal');
  const datos = { precio: 0.01, alcance: 'Diagnóstico de batería' };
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
  sql(`UPDATE public.ofertas_servicio SET expira_en = now() - interval '1 minute' WHERE id = ${a.oferta_id};`);
  rechaza(`SELECT public.cliente_aceptar_oferta(${a.oferta_id});`, 'cliente', '22023', 'oferta_no_vigente');
  sql(`UPDATE public.ofertas_servicio SET expira_en = now() + interval '10 minutes' WHERE id = ${a.oferta_id};`);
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
  sql("UPDATE public.solicitudes_servicio SET creada_en = now() - interval '2 hours';");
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
  sql(`UPDATE public.solicitudes_servicio SET expira_en = now() - interval '1 minute' WHERE id = ${id};
    UPDATE public.ofertas_servicio SET expira_en = now() - interval '1 minute' WHERE id = ${o};`);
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
  sql(`UPDATE public.ofertas_servicio SET expira_en = now() - interval '1 minute' WHERE id = ${a.oferta_id};`);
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
