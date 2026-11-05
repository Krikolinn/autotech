// ALTA-1: PostgreSQL efímero, migraciones reales y sesiones como PostgREST.
// Ejecutar en un entorno que permita puertos locales: node --test tests/alta-comercial.test.mjs
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALTA = [
  'supabase/migrations/20261114_proteccion_negocios.sql',
  'supabase/migrations/20261115_alta_comercial.sql',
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
  'supabase/migrations/20261110_proveedores_auxilio.sql',
  'supabase/migrations/20261111_solicitudes_servicio.sql',
  'supabase/migrations/20261112_srv_mantenimiento_cron.sql',
  'supabase/migrations/20261113_srv_privacidad_columnas.sql',
  ...ALTA,
  'supabase/migrations/20261116_importacion_inventario.sql',
  'supabase/migrations/20261117_demo_y_publicacion.sql',
].map(p => path.join(RAIZ, p));
const leer = p => readFileSync(path.join(RAIZ, p), 'utf8');
const REVERSION = leer('supabase/operaciones/reversion_alta_20261115.sql');
const usuarios = Object.fromEntries(['cliente', 'ajeno', 'superadmin', 'otroAdmin'].map((n, i) =>
  [n, `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`]));
const como = n => n === 'anon' ? { rol: 'anon' } : { rol: 'authenticated', usuario: usuarios[n] };
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios PostgreSQL; define AUTOTECH_PG_BIN.';
let pg, catalogo;
const prueba = (n, fn) => test(`[ALTA-1] ${n}`, { skip: omitir }, fn);
function sql(consulta, n) {
  const r = pg.ejecutar(consulta, n ? como(n) : undefined);
  assert.ok(r.ok, r.mensaje);
  return r.salida;
}
const json = (consulta, n) => JSON.parse(sql(consulta, n));
const literal = v => `$json$${JSON.stringify(v)}$json$::jsonb`;
const arreglo = v => `ARRAY[${v.map(x => `'${x}'`).join(',')}]::text[]`;
function rechaza(consulta, n = 'cliente', codigo = '22023') {
  sql(`DO $prueba$ BEGIN
    BEGIN EXECUTE $consulta$${consulta}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN RETURN; END;
    RAISE EXCEPTION 'La consulta debió fallar con SQLSTATE ${codigo}';
  END $prueba$;`, n);
}
const datos = (actividades = ['refacciones', 'mecanica_movil', 'autoelectrico', 'grua', 'otro']) => ({
  nombre_comercial: 'Negocio ALTA', actividades, descripcion: 'Actividad comercial local',
  relacion_negocio: 'propietario', telefono_contacto: '8112345678', direccion: 'Calle de prueba 1',
  latitud: 0, longitud: 0, ...(actividades.some(a => !['refacciones', 'otro', 'entrega_refacciones'].includes(a))
    ? { radio_cobertura_km: 15 } : {}),
});
const guardarSQL = (d, id = null) => `SELECT public.alta_guardar_borrador(${id ?? 'NULL'},${literal(d)});`;
const crear = (d = datos(), n = 'cliente') => Number(sql(guardarSQL(d), n));
function revision(d = datos(), n = 'cliente') {
  const id = crear(d, n);
  sql(`SELECT public.alta_enviar(${id});`, n);
  sql(`SELECT public.admin_tomar_alta(${id});`, 'superadmin');
  return id;
}
function verificar(id, aspectos = ['identidad', 'relacion_negocio', 'ubicacion', 'actividades', 'documentacion', 'cobertura']) {
  for (const a of aspectos) sql(`SELECT public.admin_registrar_verificacion(${id},'${a}',
    '${a === 'documentacion' ? 'no_aplica' : 'verificado'}','Revisión operativa realizada');`, 'superadmin');
}
const resolverSQL = (id, aprobadas = ['refacciones', 'mecanica_movil', 'autoelectrico'], decision = 'aprobada', motivo = "'Revisión completa'") =>
  `SELECT public.admin_resolver_alta(${id},'${decision}',${arreglo(aprobadas)},${motivo});`;
const fila = id => json(`SELECT to_jsonb(s) FROM public.solicitudes_alta_comercial s WHERE id=${id};`);
function aprobar(d = datos(), aprobadas) {
  const id = revision(d);
  verificar(id, d.actividades.some(a => !['refacciones', 'otro', 'entrega_refacciones'].includes(a))
    ? undefined : ['identidad', 'relacion_negocio', 'ubicacion', 'actividades', 'documentacion']);
  sql(resolverSQL(id, aprobadas), 'superadmin');
  return fila(id);
}
const permisos = (ref, est, n = 'cliente') => json(`SELECT jsonb_build_array(
  privado.administra_refaccionaria(${ref ?? 'NULL'}),privado.gestiona_establecimiento(${est ?? 'NULL'}));`, n);
const funciones = () => json(`SELECT jsonb_object_agg(p.oid::regprocedure::text,md5(p.prosrc))
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
    AND p.proname IN ('checkout_crear_pedido','negocio_bandeja_pedidos','cliente_crear_solicitud_servicio',
      'negocio_cambiar_estado_suborden','negocio_confirmar_entrega');`);
const negocios = () => json(`SELECT jsonb_build_object(
  'refaccionarias',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM public.refaccionarias t),
  'establecimientos',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM public.establecimientos_servicio t),
  'personal_ref',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY usuario_id,refaccionaria_id),'[]') FROM public.personal_refaccionaria t),
  'personal_est',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY usuario_id,establecimiento_id),'[]') FROM public.personal_establecimiento t),
  'capacidades',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY establecimiento_id,categoria),'[]') FROM public.capacidades_proveedor t),
  'cobertura',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY establecimiento_id),'[]') FROM public.cobertura_proveedor t),
  'roles',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.profiles t),
  'auditoria',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM public.auditoria_administrativa t));`);

before(async () => {
  if (omitir) return;
  pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS });
  catalogo = json('SELECT jsonb_agg(to_jsonb(a) ORDER BY orden) FROM public.actividades_comerciales a;');
  // El esquema mínimo tiene un stub de reseñas. Se instala el bloque REAL existente,
  // sin reconstruir sus funciones en el test ni cambiar las migraciones históricas.
  const fase4 = leer('supabase_fase4_migration.sql');
  const inicio = fase4.indexOf('CREATE OR REPLACE FUNCTION public.actualizar_calificacion_destino(');
  const fin = fase4.indexOf('EXECUTE FUNCTION public.trg_resenas_recalcular();', inicio);
  assert.ok(inicio > 0 && fin > inicio);
  sql(fase4.slice(inicio, fin + 'EXECUTE FUNCTION public.trg_resenas_recalcular();'.length));
});
after(() => pg?.detener());
beforeEach(() => {
  if (omitir) return;
  sql(`TRUNCATE public.refaccionarias,public.establecimientos_servicio,public.categorias,
    public.profiles,auth.users RESTART IDENTITY CASCADE;
    TRUNCATE public.actividades_comerciales;
    INSERT INTO public.actividades_comerciales SELECT * FROM jsonb_populate_recordset(NULL::public.actividades_comerciales,${literal(catalogo)});
    INSERT INTO auth.users(id,email) VALUES ${Object.entries(usuarios).map(([n,id]) => `('${id}','${n}@alta.test')`).join(',')};
    INSERT INTO public.profiles(id,rol) VALUES ${Object.entries(usuarios).map(([n,id]) => `('${id}','${['superadmin', 'otroAdmin'].includes(n) ? 'superadmin' : 'cliente'}')`).join(',')};
    UPDATE public.configuracion_publica SET valor='false' WHERE clave='modo_demo';
    UPDATE public.configuracion_publica SET valor='0.16' WHERE clave='tasa_iva';`);
});

prueba('borrador parcial, edición, envío, retiro y aislamiento sin promover rol', () => {
  assert.equal(json('SELECT jsonb_agg(clave ORDER BY orden) FROM public.actividades_comerciales;', 'anon').length, 8);
  const id = crear({ nombre_comercial: 'Inicial', rol: 'superadmin', revisor_id: usuarios.cliente, estado: 'aprobada' });
  rechaza(`SELECT public.alta_enviar(${id});`);
  sql(guardarSQL(datos(), id), 'cliente');
  assert.equal(fila(id).estado, 'borrador');
  assert.equal(fila(id).revisor_id, null);
  assert.equal(sql(`SELECT count(*) FROM public.solicitudes_alta_comercial WHERE id=${id};`, 'ajeno'), '0');
  rechaza(guardarSQL({ nombre_comercial: 'Robado' }, id), 'ajeno', '42501');
  rechaza(`SELECT public.alta_enviar(${id});`, 'ajeno', '42501');
  sql(`SELECT public.alta_enviar(${id}); SELECT public.alta_retirar(${id}); SELECT public.alta_enviar(${id});`, 'cliente');
  rechaza(guardarSQL({ nombre_comercial: 'Tardío' }, id));
  assert.equal(sql(`SELECT rol FROM public.profiles WHERE id='${usuarios.cliente}';`), 'cliente');
  assert.equal(sql('SELECT count(*) FROM public.personal_refaccionaria;'), '0');
  assert.equal(sql('SELECT count(*) FROM public.personal_establecimiento;'), '0');
  sql(`SELECT public.admin_tomar_alta(${id});`, 'superadmin');
  rechaza(`SELECT public.alta_retirar(${id});`);
  const historial = json(`SELECT jsonb_agg(estado_nuevo ORDER BY id) FROM public.historial_alta_comercial WHERE solicitud_id=${id};`, 'cliente');
  assert.deepEqual(historial, ['borrador', 'enviada', 'borrador', 'enviada', 'en_revision']);
});

prueba('valida tipos, límites, catálogo, coordenadas, cobertura y máximo de cinco solicitudes', () => {
  for (const d of [null, [], { nombre_comercial: 'n'.repeat(121) }, { descripcion: 'd'.repeat(1001) },
    { direccion: 'd'.repeat(301) }, { telefono_contacto: '81123' }, { telefono_contacto: 8112345678 },
    { relacion_negocio: 'visitante' }, { actividades: ['otro', 'otro'] }, { actividades: ['inventada'] },
    { actividades: [null] }, { actividades: 'otro' }, { latitud: 91 }, { longitud: -181 },
    { latitud: '0' }, { latitud: 1e300 }, { actividades: ['autoelectrico'], radio_cobertura_km: 0 },
    { actividades: ['autoelectrico'], radio_cobertura_km: 101 }, { actividades: ['refacciones'], radio_cobertura_km: 5 }])
    rechaza(guardarSQL(d));
  sql("UPDATE public.actividades_comerciales SET activa=false WHERE clave='otro';");
  rechaza(guardarSQL({ actividades: ['otro'] }));
  const sinRadio = datos(['autoelectrico']); delete sinRadio.radio_cobertura_km;
  const id = crear(sinRadio);
  rechaza(`SELECT public.alta_enviar(${id});`);
  for (let i = 0; i < 4; i++) crear({});
  rechaza(guardarSQL({}));
  // El máximo pertenece al solicitante, no es global.
  crear({}, 'ajeno');
});

prueba('ACL y RLS: sin escrituras directas, helpers privados, UUID del revisor y actor ocultos', () => {
  const id = revision();
  for (const n of ['anon', 'cliente', 'ajeno', 'superadmin']) {
    for (const tabla of ['actividades_comerciales', 'solicitudes_alta_comercial', 'verificaciones_alta_comercial', 'historial_alta_comercial']) {
      rechaza(`INSERT INTO public.${tabla} DEFAULT VALUES;`, n, '42501');
      rechaza(`UPDATE public.${tabla} SET ${tabla === 'actividades_comerciales' ? "nombre='Cambio'" : tabla === 'historial_alta_comercial' ? "motivo='Cambio'" : "estado='rechazada'"};`, n, '42501');
      rechaza(`DELETE FROM public.${tabla};`, n, '42501');
    }
    rechaza(`SELECT privado.alta_cambiar_vigencia(${id},'aprobada','Bypass');`, n, '42501');
    rechaza(`SELECT privado.alta_bloquear(${id},true);`, n, '42501');
    rechaza(`SELECT privado.alta_historiar(${id},NULL,'aprobada',NULL);`, n, '42501');
  }
  rechaza('SELECT public.alta_guardar_borrador(NULL,\'{}\');', 'anon', '42501');
  rechaza(`SELECT public.admin_tomar_alta(${id});`, 'cliente', '42501');
  rechaza(resolverSQL(id), 'cliente', '42501');
  rechaza('SELECT public.admin_altas_comerciales();', 'cliente', '42501');
  rechaza(`SELECT revisor_id FROM public.solicitudes_alta_comercial WHERE id=${id};`, 'cliente', '42501');
  rechaza(`SELECT actor_id FROM public.historial_alta_comercial WHERE solicitud_id=${id};`, 'cliente', '42501');
  rechaza('SELECT * FROM public.solicitudes_alta_comercial;', 'cliente', '42501');
  assert.equal(sql('SELECT count(*) FROM public.verificaciones_alta_comercial;', 'cliente'), '0');
  assert.equal(sql('SELECT count(*) FROM public.historial_alta_comercial;', 'ajeno'), '0');
  const lista = json('SELECT public.admin_altas_comerciales();', 'superadmin');
  assert.equal(lista[0].correo_solicitante, 'cliente@alta.test');
  assert.equal(lista[0].revisor_id, usuarios.superadmin);
  assert.equal(lista[0].verificaciones.length, 7);
  assert.equal(lista[0].historial.at(-1).actor_id, usuarios.superadmin);
  assert.equal(sql('SELECT count(*) FROM public.solicitudes_alta_comercial;', 'superadmin'), '1');
});

prueba('superadmin nunca toma, verifica, resuelve ni cambia vigencia de su propia solicitud', () => {
  const id = crear(datos(['refacciones']), 'superadmin');
  sql(`SELECT public.alta_enviar(${id});`, 'superadmin');
  rechaza(`SELECT public.admin_tomar_alta(${id});`, 'superadmin', '42501');
  sql(`SELECT public.admin_tomar_alta(${id});`, 'otroAdmin');
  rechaza(`SELECT public.admin_registrar_verificacion(${id},'identidad','verificado',NULL);`, 'superadmin', '42501');
  rechaza(resolverSQL(id, ['refacciones']), 'superadmin', '42501');
  for (const rpc of ['admin_suspender_alta', 'admin_reactivar_alta', 'admin_revocar_alta'])
    rechaza(`SELECT public.${rpc}(${id},'Motivo');`, 'superadmin', '42501');
  assert.equal(sql(`SELECT rol FROM public.profiles WHERE id='${usuarios.superadmin}';`), 'superadmin');
});

prueba('resolución exige verificaciones, subconjunto, módulo operativo y permisos de actividad regulada', () => {
  const id = revision();
  rechaza(resolverSQL(id), 'superadmin');
  verificar(id);
  rechaza(resolverSQL(id, []), 'superadmin');
  rechaza(resolverSQL(id, ['vulcanizadora']), 'superadmin');
  rechaza(resolverSQL(id, ['otro']), 'superadmin');
  rechaza(resolverSQL(id, ['grua']), 'superadmin');
  rechaza(resolverSQL(id, ['refacciones', 'refacciones']), 'superadmin');
  rechaza(`SELECT public.admin_resolver_alta(${id},'aprobada',ARRAY[NULL]::text[],NULL);`, 'superadmin');
  rechaza(`SELECT public.admin_registrar_verificacion(${id},'identidad','invalido',NULL);`, 'superadmin');
  rechaza(`SELECT public.admin_registrar_verificacion(${id},'identidad','verificado','${'x'.repeat(501)}');`, 'superadmin');
  sql(`SELECT public.admin_registrar_verificacion(${id},'permisos_especiales','no_aplica',NULL);`, 'superadmin');
  rechaza(resolverSQL(id, ['grua']), 'superadmin');
  sql(`SELECT public.admin_registrar_verificacion(${id},'permisos_especiales','verificado',NULL);`, 'superadmin');
  sql(resolverSQL(id, ['grua']), 'superadmin');
  const s = fila(id);
  assert.equal(s.refaccionaria_id, null);
  assert.equal(sql(`SELECT tipo || ':' || servicio_a_domicilio_auxilio FROM public.establecimientos_servicio WHERE id=${s.establecimiento_id};`), 'grua:true');
  assert.deepEqual(json(`SELECT jsonb_agg(categoria ORDER BY categoria) FROM public.capacidades_proveedor WHERE establecimiento_id=${s.establecimiento_id};`), ['grua', 'traslado_taller']);
  rechaza(resolverSQL(id, ['grua']), 'superadmin');
});

prueba('aprobación parcial crea solo negocios/capacidades aprobados, sin reseñas inventadas', () => {
  const s = aprobar();
  const r = json(`SELECT to_jsonb(r) FROM public.refaccionarias r WHERE id=${s.refaccionaria_id};`);
  const e = json(`SELECT to_jsonb(e) FROM public.establecimientos_servicio e WHERE id=${s.establecimiento_id};`);
  assert.equal(r.propietario_id, usuarios.cliente); assert.equal(r.activa, true); assert.equal(r.es_demo, false);
  assert.equal(e.propietario_id, usuarios.cliente); assert.equal(e.verificado, true); assert.equal(e.es_demo, false);
  assert.equal(e.tipo, 'taller_mecanico');
  assert.equal(e.especialidades, 'Mecánica móvil, Autoeléctrico');
  assert.equal(e.servicio_a_domicilio_auxilio, true);
  for (const n of [r, e]) {
    assert.equal(n.total_resenas, 0); assert.equal(n.calificacion_promedio, 0);
    assert.equal(n.resenas_base_total, 0); assert.equal(n.resenas_base_suma, 0);
  }
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias;'), '1');
  assert.equal(sql('SELECT count(*) FROM public.establecimientos_servicio;'), '1');
  const caps = json('SELECT jsonb_agg(to_jsonb(c) ORDER BY categoria) FROM public.capacidades_proveedor c;');
  assert.deepEqual(caps.map(c => c.categoria), ['bateria', 'mecanica_movil_menor']);
  for (const c of caps) {
    assert.equal(c.declarada_por, usuarios.cliente); assert.equal(c.verificada_por, usuarios.superadmin);
    assert.ok(c.verificada_en); assert.equal(c.activa, true);
  }
  assert.equal(sql(`SELECT radio_km FROM public.cobertura_proveedor WHERE establecimiento_id=${e.id};`), '15');
  for (const [tabla, col, id] of [['personal_refaccionaria', 'refaccionaria_id', r.id], ['personal_establecimiento', 'establecimiento_id', e.id]]) {
    const m = json(`SELECT to_jsonb(m) FROM public.${tabla} m WHERE ${col}=${id};`);
    assert.equal(m.rol_negocio, 'admin'); assert.equal(m.creado_por, usuarios.superadmin); assert.equal(m.activo, true);
  }
  assert.equal(sql(`SELECT rol FROM public.profiles WHERE id='${usuarios.cliente}';`), 'empleado');
  assert.deepEqual(permisos(r.id, e.id), [true, true]);
  assert.deepEqual(permisos(999, 999), [false, false]);
  assert.deepEqual(permisos(r.id, e.id, 'ajeno'), [false, false]);
  sql(`INSERT INTO public.refaccionarias(id,propietario_id,nombre_comercial,direccion_base)
      VALUES(90,'${usuarios.ajeno}','Ajena','Otra calle');
    INSERT INTO public.establecimientos_servicio(id,propietario_id,tipo,nombre,latitud,longitud,verificado)
      VALUES(90,'${usuarios.ajeno}','grua','Ajeno',0,0,true);`);
  assert.deepEqual(permisos(90, 90), [false, false]);
  assert.equal(sql(`UPDATE public.refaccionarias SET telefono='8188888888' WHERE id=${r.id} RETURNING id;`, 'cliente'), String(r.id));
  assert.equal(sql("UPDATE public.refaccionarias SET telefono='8188888888' WHERE id=90 RETURNING id;", 'cliente'), '');
  sql(`SELECT public.proveedor_guardar_cobertura(${e.id},15);`, 'cliente');
  rechaza('SELECT public.proveedor_guardar_cobertura(90,15);', 'cliente', '42501');
  assert.equal(fila(s.id).revisor_id, usuarios.superadmin); assert.ok(fila(s.id).resuelta_en);
});

prueba('solo refacciones no activa servicios ni exige cobertura/permisos declarados pero no aprobados', () => {
  const id = revision();
  verificar(id, ['identidad', 'relacion_negocio', 'ubicacion', 'actividades', 'documentacion']);
  sql(resolverSQL(id, ['refacciones']), 'superadmin');
  assert.ok(fila(id).refaccionaria_id); assert.equal(fila(id).establecimiento_id, null);
  assert.equal(sql('SELECT count(*) FROM public.capacidades_proveedor;'), '0');
  assert.equal(sql('SELECT count(*) FROM public.cobertura_proveedor;'), '0');
  const solo = revision(datos(['refacciones']), 'ajeno');
  assert.equal(sql(`SELECT count(*) FROM public.verificaciones_alta_comercial WHERE solicitud_id=${solo};`), '5');
  rechaza(`SELECT public.admin_registrar_verificacion(${solo},'cobertura','verificado',NULL);`, 'superadmin');
});

prueba('rechazo exige motivo y queda sin negocios, membresías ni cambio de rol', () => {
  const id = revision(datos(['refacciones']));
  rechaza(resolverSQL(id, [], 'rechazada', "'   '"), 'superadmin');
  sql(resolverSQL(id, [], 'rechazada', "'No se verificó la relación con el negocio'"), 'superadmin');
  assert.equal(fila(id).estado, 'rechazada');
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias;'), '0');
  assert.equal(sql(`SELECT rol FROM public.profiles WHERE id='${usuarios.cliente}';`), 'cliente');
  assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='rechazar_alta_comercial';"), '1');
});

prueba('suspensión, reactivación, revocación definitiva, acceso, visibilidad, historial y auditoría', () => {
  const s = aprobar();
  // Fixture ya publicado: este caso sigue aislando la vigencia administrativa.
  sql(`UPDATE public.refaccionarias SET publicado_en=now(); UPDATE public.establecimientos_servicio SET publicado_en=now();`);
  for (const rpc of ['admin_suspender_alta', 'admin_revocar_alta'])
    rechaza(`SELECT public.${rpc}(${s.id},' ');`, 'superadmin');
  rechaza(`SELECT public.admin_suspender_alta(${s.id},'Motivo');`, 'cliente', '42501');
  sql(`SELECT public.admin_suspender_alta(${s.id},'Revisión pendiente');`, 'superadmin');
  assert.deepEqual(permisos(s.refaccionaria_id, s.establecimiento_id), [false, false]);
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias;', 'anon'), '0');
  assert.equal(sql('SELECT count(*) FROM public.establecimientos_servicio;', 'anon'), '0');
  assert.deepEqual(json("SELECT public.proveedores_en_cobertura('bateria',0,0);", 'anon').proveedores, []);
  assert.equal(sql(`UPDATE public.refaccionarias SET activa=true WHERE id=${s.refaccionaria_id} RETURNING id;`, 'cliente'), '');
  rechaza(`SELECT public.proveedor_guardar_cobertura(${s.establecimiento_id},10);`, 'cliente', '42501');
  sql(`SELECT public.admin_reactivar_alta(${s.id},'Revisión completada');`, 'superadmin');
  assert.deepEqual(permisos(s.refaccionaria_id, s.establecimiento_id), [true, true]);
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias;', 'anon'), '1');
  assert.equal(json("SELECT public.proveedores_en_cobertura('bateria',0,0);", 'anon').proveedores.length, 1);
  sql(`SELECT public.admin_suspender_alta(${s.id},'Nueva revisión'); SELECT public.admin_revocar_alta(${s.id},'Baja definitiva');`, 'superadmin');
  assert.deepEqual(permisos(s.refaccionaria_id, s.establecimiento_id), [false, false]);
  assert.equal(sql('SELECT count(*) FROM public.capacidades_proveedor WHERE activa;'), '0');
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias;'), '1');
  assert.equal(sql('SELECT count(*) FROM public.personal_establecimiento;'), '1');
  rechaza(`SELECT public.admin_reactivar_alta(${s.id},'Intento');`, 'superadmin');
  assert.deepEqual(json(`SELECT jsonb_agg(estado_nuevo ORDER BY id) FROM public.historial_alta_comercial WHERE solicitud_id=${s.id};`, 'cliente'),
    ['borrador', 'enviada', 'en_revision', 'aprobada', 'suspendida', 'aprobada', 'suspendida', 'revocada']);
  const audit = json('SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.auditoria_administrativa a;', 'superadmin');
  assert.deepEqual(audit.map(a => a.accion), ['aprobar_alta_comercial', 'suspender_alta_comercial', 'reactivar_alta_comercial', 'suspender_alta_comercial', 'revocar_alta_comercial']);
  assert.ok(audit.every(a => a.actor_id === usuarios.superadmin && a.refaccionaria_id === s.refaccionaria_id
    && a.establecimiento_id === s.establecimiento_id && a.detalle.solicitud_id === s.id));
});

prueba('promoción mantiene checkout servidor y auxilio; historial de subórdenes sin UUID y RPC intactas', () => {
  const s = aprobar();
  sql(`INSERT INTO public.categorias(id,nombre) VALUES(1,'Prueba');
    UPDATE public.refaccionarias SET abierto_24h=true WHERE id=${s.refaccionaria_id};
    INSERT INTO public.productos(refaccionaria_id,nombre,sku,precio,stock) VALUES(${s.refaccionaria_id},'Pieza','ALTA-1',100,10);`);
  sql(`SELECT public.negocio_publicar('refaccionaria',${s.refaccionaria_id}); SELECT public.negocio_publicar('establecimiento',${s.establecimiento_id});`, 'cliente');
  const pedido = json(`SELECT public.checkout_crear_pedido(${literal({ partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'recoger_tienda' } }] })});`, 'cliente');
  assert.ok(pedido.pedido_id);
  const sub = Number(sql(`SELECT id FROM public.sub_ordenes_envio WHERE pedido_id=${pedido.pedido_id};`));
  assert.equal(sql(`SELECT count(*) FROM public.historial_estados_suborden WHERE sub_orden_id=${sub};`, 'cliente'), '1');
  rechaza(`SELECT actor_id FROM public.historial_estados_suborden WHERE sub_orden_id=${sub};`, 'cliente', '42501');
  // Cliente B compra al negocio aprobado: el dueño lee historial autorizado sin conocer el UUID del comprador.
  const pedidoB = json(`SELECT public.checkout_crear_pedido(${literal({ partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'recoger_tienda' } }] })});`, 'ajeno');
  const subB = Number(sql(`SELECT id FROM public.sub_ordenes_envio WHERE pedido_id=${pedidoB.pedido_id};`));
  assert.equal(sql(`SELECT count(*) FROM public.historial_estados_suborden WHERE sub_orden_id=${subB};`, 'cliente'), '1');
  assert.equal(sql(`SELECT count(*) FROM public.historial_estados_suborden WHERE sub_orden_id=${sub};`, 'ajeno'), '0');
  const bandeja = json(`SELECT public.negocio_bandeja_pedidos(${s.refaccionaria_id});`, 'cliente');
  assert.equal(bandeja.length, 2); assert.ok(bandeja.every(b => !('actor_id' in b) && !('user_id' in b)));
  json(`SELECT public.negocio_cambiar_estado_suborden(${subB},'Confirmada');`, 'cliente');
  json(`SELECT public.negocio_cambiar_estado_suborden(${subB},'Lista para recoger');`, 'cliente');
  const codigo = sql(`SELECT public.cliente_codigo_entrega(${subB});`, 'ajeno');
  assert.equal(json(`SELECT public.negocio_confirmar_entrega(${subB},'${codigo}',true);`, 'cliente').ok, true);
  const auxilio = json(`SELECT public.cliente_crear_solicitud_servicio(${literal({ categoria: 'bateria', descripcion: 'Necesito pasar corriente',
    latitud: 0, longitud: 0.01, en_via_rapida: false, hay_peligro: false })});`, 'cliente');
  assert.ok(auxilio.solicitud_id);
});

prueba('INSERT directo retirado; propietario no modifica demo/verificación/reputación; reseñas definer funcionan', () => {
  for (const n of ['anon', 'cliente', 'superadmin'])
    rechaza(`INSERT INTO public.establecimientos_servicio(propietario_id,tipo,nombre,latitud,longitud,calificacion_promedio,total_resenas)
      VALUES('${usuarios.cliente}','grua','Directo',0,0,0,0);`, n, '42501');
  // Fixture legado no verificado: aísla el trigger del WITH CHECK verificado=false.
  sql(`INSERT INTO public.establecimientos_servicio(propietario_id,tipo,nombre,latitud,longitud,calificacion_promedio,total_resenas)
    VALUES('${usuarios.cliente}','taller_mecanico','Legado',0,0,0,0);`);
  const antes = sql('SELECT to_jsonb(e) FROM public.establecimientos_servicio e WHERE id=1;');
  for (const cambio of ["propietario_id='" + usuarios.ajeno + "'", 'es_demo=true', 'verificado=true',
    'calificacion_promedio=5', 'total_resenas=20', 'resenas_base_total=20', 'resenas_base_suma=100']) {
    rechaza(`UPDATE public.establecimientos_servicio SET ${cambio} WHERE id=1;`, 'cliente', '42501');
    assert.equal(sql('SELECT to_jsonb(e) FROM public.establecimientos_servicio e WHERE id=1;'), antes);
  }
  sql("UPDATE public.establecimientos_servicio SET telefono='8111111111' WHERE id=1;", 'cliente');
  sql(`INSERT INTO public.resenas_ecosistema(user_id,estrellas,establecimiento_id) VALUES('${usuarios.cliente}',4,1);`, 'cliente');
  assert.equal(sql('SELECT total_resenas || \':\' || calificacion_promedio FROM public.establecimientos_servicio WHERE id=1;'), '1:4.00');
  rechaza('SELECT public.actualizar_calificacion_destino(1,NULL);', 'cliente', '42501');
  sql('SELECT public.actualizar_calificacion_destino(1,NULL);');
  // Incluso si una política futura concede INSERT, el trigger rechaza datos de reputación/demo.
  sql(`GRANT INSERT ON public.establecimientos_servicio TO authenticated;
    CREATE POLICY alta_prueba_insert ON public.establecimientos_servicio FOR INSERT TO authenticated WITH CHECK(true);`);
  try {
    for (const extra of ['es_demo', 'verificado', 'calificacion_promedio', 'total_resenas', 'resenas_base_total', 'resenas_base_suma'])
      rechaza(`INSERT INTO public.establecimientos_servicio(propietario_id,tipo,nombre,latitud,longitud,calificacion_promedio,total_resenas,es_demo,verificado,resenas_base_total,resenas_base_suma)
        VALUES('${usuarios.cliente}','grua','Manipulado',0,0,${extra === 'calificacion_promedio' ? 5 : 0},${extra === 'total_resenas' ? 1 : 0},${extra === 'es_demo'},${extra === 'verificado'},${extra === 'resenas_base_total' ? 1 : 0},${extra === 'resenas_base_suma' ? 5 : 0});`, 'cliente', '42501');
  } finally {
    sql('DROP POLICY alta_prueba_insert ON public.establecimientos_servicio; REVOKE INSERT ON public.establecimientos_servicio FROM authenticated;');
  }
});

prueba('catálogo configurable auditado valida categorías/tipo y solo expone actividades activas', () => {
  const rpc = (categorias, tipo = 'electrico_automotriz', activa = true) =>
    `SELECT public.admin_guardar_actividad_comercial('diagnostico_electrico','Diagnóstico eléctrico','establecimiento',
      '${tipo}',${arreglo(categorias)},false,'Verificación orientativa',${activa},9);`;
  rechaza(rpc(['bateria']), 'cliente', '42501');
  rechaza(rpc(['inexistente']), 'superadmin');
  rechaza(rpc(['bateria', 'bateria']), 'superadmin');
  rechaza(rpc(['bateria'], 'tipo_inventado'), 'superadmin');
  sql(rpc(['bateria']), 'superadmin');
  assert.equal(sql("SELECT count(*) FROM public.actividades_comerciales WHERE clave='diagnostico_electrico';", 'anon'), '1');
  sql(rpc(['bateria'], 'electrico_automotriz', false), 'superadmin');
  assert.equal(sql("SELECT count(*) FROM public.actividades_comerciales WHERE clave='diagnostico_electrico';", 'anon'), '0');
  const a = json("SELECT detalle FROM public.auditoria_administrativa WHERE accion='guardar_actividad_comercial' ORDER BY id DESC LIMIT 1;", 'superadmin');
  assert.equal(a.anterior.activa, true); assert.equal(a.nueva.activa, false);
  rechaza(guardarSQL(datos(['diagnostico_electrico'])));
});

prueba('concurrencia: máximo cinco, una sola toma y una sola aprobación', async () => {
  for (let i = 0; i < 4; i++) crear({});
  const creaciones = await Promise.all([pg.ejecutarAsync(guardarSQL({}), como('cliente')), pg.ejecutarAsync(guardarSQL({}), como('cliente'))]);
  assert.equal(creaciones.filter(r => r.ok).length, 1);
  const id = crear(datos(['refacciones']), 'ajeno');
  sql(`SELECT public.alta_enviar(${id});`, 'ajeno');
  const tomas = await Promise.all(['superadmin', 'otroAdmin'].map(n => pg.ejecutarAsync(`SELECT public.admin_tomar_alta(${id});`, como(n))));
  assert.equal(tomas.filter(r => r.ok).length, 1);
  verificar(id, ['identidad', 'relacion_negocio', 'ubicacion', 'actividades', 'documentacion']);
  const resoluciones = await Promise.all(['superadmin', 'otroAdmin'].map(n => pg.ejecutarAsync(resolverSQL(id, ['refacciones']), como(n))));
  assert.equal(resoluciones.filter(r => r.ok).length, 1);
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias;'), '1');
});

prueba('reversión guardada, confirmación exacta, conservación de negocios/auditoría y reaplicación', () => {
  sql(leer('supabase/operaciones/reversion_demo_publicacion_20261117.sql'));
  sql(leer('supabase/operaciones/reversion_importacion_20261116.sql'));
  const s = aprobar();
  const rpcAntes = funciones();
  for (const estado of ['aprobada', 'suspendida']) {
    if (estado === 'suspendida') sql(`SELECT public.admin_suspender_alta(${s.id},'Revisión');`, 'superadmin');
    const snapshot = negocios();
    for (const valor of [null, 'no', 'SI']) {
      const r = pg.ejecutar((valor === null ? '' : `SET autotech.reversion_alta_confirmada='${valor}';\n`) + REVERSION);
      assert.equal(r.ok, false); assert.match(r.mensaje, /aprobadas\/suspendidas/);
      assert.deepEqual(negocios(), snapshot);
      assert.ok(fila(s.id));
    }
  }
  sql(`SELECT public.admin_reactivar_alta(${s.id},'Revisión terminada');`, 'superadmin');
  assert.equal(fila(s.id).estado, 'aprobada');
  const conservado = negocios();
  sql("SET autotech.reversion_alta_confirmada='si';\n" + REVERSION);
  assert.deepEqual(negocios(), conservado); assert.deepEqual(funciones(), rpcAntes);
  const inventario = ALTA.flatMap(p => [...leer(p).matchAll(/^CREATE(?: OR REPLACE)? FUNCTION ((?:public|privado)\.\w+)\(/gm)].map(m => m[1]));
  assert.equal(sql(`SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname || '.' || p.proname IN (${inventario.map(n => `'${n}'`).join(',')});`), '0');
  for (const t of ['actividades_comerciales', 'solicitudes_alta_comercial', 'verificaciones_alta_comercial', 'historial_alta_comercial'])
    assert.equal(sql(`SELECT to_regclass('public.${t}') IS NULL;`), 't');
  assert.equal(sql("SELECT has_table_privilege('authenticated','public.establecimientos_servicio','INSERT');"), 't');
  assert.equal(sql("SELECT has_column_privilege('authenticated','public.historial_estados_suborden','actor_id','SELECT');"), 't');
  assert.equal(sql("SELECT count(*) FROM pg_policies WHERE policyname='fase4_establecimientos_insert_propietario';"), '1');
  sql(REVERSION); // Idempotencia sin negocio ni auditoría duplicados.
  assert.deepEqual(negocios(), conservado);
  for (const p of ALTA) sql(leer(p));
  assert.deepEqual(negocios(), conservado); assert.deepEqual(funciones(), rpcAntes);
  assert.equal(sql('SELECT count(*) FROM public.solicitudes_alta_comercial;'), '0');
  assert.equal(sql('SELECT count(*) FROM public.actividades_comerciales;'), '8');
  assert.equal(sql("SELECT has_column_privilege('authenticated','public.historial_estados_suborden','actor_id','SELECT');"), 'f');
  assert.deepEqual(permisos(s.refaccionaria_id, s.establecimiento_id), [true, true]);
  sql(leer('supabase/migrations/20261116_importacion_inventario.sql'));
  sql(leer('supabase/migrations/20261117_demo_y_publicacion.sql'));
});
