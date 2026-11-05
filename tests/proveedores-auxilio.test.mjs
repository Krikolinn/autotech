// SRV-1a: PostgreSQL efímero, cadena completa hasta 20261110 y sesiones PostgREST.
// Todos los negocios y coordenadas de este archivo son fixtures locales.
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
const usuarios = {
  empleado: '00000000-0000-0000-0000-000000000001',
  admin: '00000000-0000-0000-0000-000000000002',
  adminB: '00000000-0000-0000-0000-000000000003',
  sinMembresia: '00000000-0000-0000-0000-000000000004',
  inactivo: '00000000-0000-0000-0000-000000000005',
  superadmin: '00000000-0000-0000-0000-000000000006',
  otroSuperadmin: '00000000-0000-0000-0000-000000000007',
  cliente: '00000000-0000-0000-0000-000000000008',
  clienteB: '00000000-0000-0000-0000-000000000009',
};
const como = nombre => nombre === 'anon' ? { rol: 'anon' } : { rol: 'authenticated', usuario: usuarios[nombre] };
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL; define AUTOTECH_PG_BIN para ejecutarlas.';
let pg;
let politicasAntes;
const politicasEstablecimientos = `SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY policyname), '[]')
  FROM pg_policies p WHERE schemaname = 'public' AND tablename = 'establecimientos_servicio';`;
before(async () => {
  if (omitir) return;
  pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS.slice(0, -8) });
  politicasAntes = sql(politicasEstablecimientos);
  sql(readFileSync(ARCHIVOS.at(-8), 'utf8'));
  // SRV-1a conserva las políticas previas; ALTA retira expresamente el alta directa.
  assert.equal(sql(politicasEstablecimientos), politicasAntes);
  for (const archivo of ARCHIVOS.slice(-7)) sql(readFileSync(archivo, 'utf8'));
  // Solo se siembra el catálogo y la configuración, nunca declaraciones de negocios.
  for (const tabla of ['personal_establecimiento', 'capacidades_proveedor', 'cobertura_proveedor', 'disponibilidad_proveedor'])
    assert.equal(sql(`SELECT count(*) FROM public.${tabla};`), '0');
  assert.deepEqual(json("SELECT valor FROM public.configuracion_publica WHERE clave = 'piloto_servicios';"), { activo: false });
  assert.equal(sql("SELECT valor FROM public.configuracion_publica WHERE clave = 'disponibilidad_horas_max';"), '4');
});
after(() => pg?.detener());
const prueba = (nombre, fn) => test(`[SRV-1a] ${nombre}`, { skip: omitir }, fn);
function sql(consulta, nombre) {
  const r = pg.ejecutar(consulta, nombre ? como(nombre) : undefined);
  assert.ok(r.ok, r.mensaje);
  return r.salida;
}
const json = (consulta, nombre) => JSON.parse(sql(consulta, nombre));
function rechaza(consulta, nombre, codigo = '42501') {
  sql(`DO $prueba$ BEGIN
    BEGIN EXECUTE $consulta$${consulta}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN RETURN; END;
    RAISE EXCEPTION 'La consulta debió fallar con SQLSTATE ${codigo}';
  END $prueba$;`, nombre);
}
const guardar = (capacidades, nombre = 'admin', id = 1) => sql(
  `SELECT public.proveedor_guardar_capacidades(${id}, $json$${JSON.stringify(capacidades)}$json$::jsonb);`, nombre);
const capacidad = (equipo = 'Gato y llave', extras = {}) => ({ categoria: 'cambio_llanta', equipo_declarado: equipo, ...extras });
const verificar = (valor = true) => sql(`SELECT public.admin_verificar_capacidad(1, 'cambio_llanta', ${valor});`, 'superadmin');
const disponibilidad = (id = 1, estado = 'disponible', horas = 1, nombre = 'empleado') => sql(
  `SELECT public.proveedor_declarar_disponibilidad(${id}, '${estado}', ${horas});`, nombre);
const consulta = (categoria = 'cambio_llanta', lat = 0, lng = 0, nombre = 'anon') => json(
  `SELECT public.proveedores_en_cobertura('${categoria}', ${lat}, ${lng});`, nombre);
const ids = respuesta => respuesta.proveedores.map(p => p.id);
const asignar = (nombre = 'clienteB', id = 1, rol = 'empleado') => sql(
  `SELECT public.admin_asignar_personal_establecimiento('${usuarios[nombre]}', ${id}, '${rol}');`, 'superadmin');
const revocar = (nombre = 'clienteB', id = 1) => sql(
  `SELECT public.admin_revocar_personal_establecimiento('${usuarios[nombre]}', ${id});`, 'superadmin');

beforeEach(() => {
  if (omitir) return;
  sql(`TRUNCATE public.refaccionarias, public.establecimientos_servicio, public.categorias,
      public.profiles, auth.users RESTART IDENTITY CASCADE;
    INSERT INTO auth.users (id, email) VALUES
      ${Object.entries(usuarios).map(([n, id]) => `('${id}', '${n}@auxilio.test')`).join(',')};
    INSERT INTO public.profiles (id, rol) VALUES
      ${Object.entries(usuarios).map(([n, id]) => {
        const rol = n.toLowerCase().includes('superadmin') ? 'superadmin'
          : n.startsWith('cliente') ? 'cliente' : n === 'admin' ? 'admin_refaccionaria' : 'empleado';
        return `('${id}', '${rol}')`;
      }).join(',')};
    INSERT INTO public.establecimientos_servicio
      (id, tipo, nombre, latitud, longitud, activo, verificado, es_demo, propietario_id) VALUES
      (1, 'vulcanizadora', 'A', 0, 0.02, true, true, false, '${usuarios.cliente}'),
      (2, 'taller_mecanico', 'B', 0, 0.1, true, true, false, NULL),
      (3, 'grua', 'Inactivo', 0, 0, false, true, false, NULL),
      (4, 'vulcanizadora', 'DEMO verificado', 0, 0.03, true, true, true, NULL),
      (5, 'taller_mecanico', 'Sin verificar', 0, 0, true, false, false, '${usuarios.cliente}'),
      (6, 'vulcanizadora', 'DEMO sin verificar', 0, 0.04, true, false, true, NULL),
      (7, 'electrico_automotriz', 'Solo batería', 0, 0, true, true, false, NULL),
      (8, 'grua', 'Fuera de cobertura', 1, 1, true, true, false, NULL),
      (9, 'vulcanizadora', 'Capacidad inactiva', 0, 0, true, true, false, NULL);
    INSERT INTO public.personal_establecimiento (usuario_id, establecimiento_id, rol_negocio, activo) VALUES
      ('${usuarios.empleado}', 1, 'empleado', true), ('${usuarios.admin}', 1, 'admin', true),
      ('${usuarios.adminB}', 2, 'admin', true), ('${usuarios.inactivo}', 1, 'admin', false),
      ('${usuarios.cliente}', 1, 'admin', true);
    INSERT INTO public.capacidades_proveedor (establecimiento_id, categoria, equipo_declarado, activa)
      SELECT id, CASE WHEN id = 7 THEN 'bateria' ELSE 'cambio_llanta' END, 'Gato y llave', id <> 9
      FROM public.establecimientos_servicio;
    INSERT INTO public.cobertura_proveedor (establecimiento_id, centro_lat, centro_lng, radio_km)
      SELECT id, latitud, longitud, CASE WHEN id = 8 THEN 1 ELSE 20 END FROM public.establecimientos_servicio;
    UPDATE public.configuracion_publica SET valor = 'false' WHERE clave = 'modo_demo';
    UPDATE public.configuracion_publica SET valor = '{"activo": false}' WHERE clave = 'piloto_servicios';
    UPDATE public.configuracion_publica SET valor = '4' WHERE clave = 'disponibilidad_horas_max';
    -- Restablece lo editado por la prueba del catálogo sin cambiar sus siete filas.
    UPDATE public.categorias_servicio SET nombre = 'Otro', activa = true WHERE clave = 'otro';
    DELETE FROM public.categorias_servicio WHERE clave = 'prueba';
  `);
  sql('UPDATE public.refaccionarias SET publicado_en=now(); UPDATE public.establecimientos_servicio SET publicado_en=now();');
});

prueba('siete categorías públicas; solo superadmin guarda y audita', () => {
  const catalogo = json(`SELECT jsonb_agg(jsonb_build_array(clave, apto_en_via, requiere_remolque) ORDER BY orden)
    FROM public.categorias_servicio;`, 'anon');
  assert.deepEqual(catalogo, [
    ['cambio_llanta', true, false], ['bateria', true, false], ['mecanica_movil_menor', true, false],
    ['diagnostico_presencial', false, false], ['grua', false, true], ['traslado_taller', false, true], ['otro', false, false],
  ]);
  const rpc = "SELECT public.admin_guardar_categoria_servicio('otro', 'Otro actualizado', false, false, false, 7);";
  for (const n of ['anon', 'cliente', 'empleado', 'admin']) rechaza(rpc, n);
  sql(rpc, 'superadmin');
  assert.equal(sql("SELECT nombre || '|' || activa FROM public.categorias_servicio WHERE clave = 'otro';", 'anon'), 'Otro actualizado|false');
  rechaza("SELECT public.proveedores_en_cobertura('otro', 0, 0);", 'anon', '22023');
  sql("SELECT public.admin_guardar_categoria_servicio('prueba', 'Catálogo nuevo', false);", 'superadmin');
  assert.equal(sql("SELECT count(*) FROM public.categorias_servicio WHERE clave = 'prueba';", 'anon'), '1');
  const registros = json('SELECT jsonb_agg(a ORDER BY id) FROM public.auditoria_administrativa a;', 'superadmin');
  assert.equal(registros.length, 2);
  assert.equal(registros[0].actor_id, usuarios.superadmin);
  assert.equal(registros[0].accion, 'guardar_categoria_servicio');
  assert.equal(registros[0].detalle.anterior.nombre, 'Otro');
  assert.equal(registros[0].detalle.nueva.activa, false);
});

prueba('admin A guarda solo A; empleado solo declara disponibilidad; perfil y membresía requeridos', () => {
  guardar([capacidad('Equipo A')]);
  sql('SELECT public.proveedor_guardar_cobertura(1, 12);', 'admin');
  disponibilidad();
  assert.equal(sql('SELECT radio_km FROM public.cobertura_proveedor WHERE establecimiento_id = 1;'), '12');
  assert.equal(sql('SELECT declarada_por FROM public.disponibilidad_proveedor;'), usuarios.empleado);
  for (const [n, id] of [['admin', 2], ['empleado', 2], ['inactivo', 1], ['cliente', 1], ['sinMembresia', 1], ['anon', 1]]) {
    rechaza(`SELECT public.proveedor_guardar_capacidades(${id}, '[]');`, n);
    rechaza(`SELECT public.proveedor_guardar_cobertura(${id}, 10);`, n);
    rechaza(`SELECT public.proveedor_declarar_disponibilidad(${id}, 'disponible', 1);`, n);
  }
  rechaza("SELECT public.proveedor_guardar_capacidades(1, '[]');", 'empleado');
  rechaza('SELECT public.proveedor_guardar_cobertura(1, 10);', 'empleado');
  guardar([capacidad('Equipo B')], 'adminB', 2);
  sql('SELECT public.proveedor_guardar_cobertura(2, 5);', 'adminB');
  disponibilidad(2, 'no_disponible', 1, 'adminB');
  // Superadmin global, sin crearle membresía.
  guardar([capacidad('Equipo global')], 'superadmin', 2);
  assert.equal(sql("SELECT equipo_declarado FROM public.capacidades_proveedor WHERE establecimiento_id = 1;"), 'Equipo A');
  assert.equal(sql('SELECT count(*) FROM public.personal_refaccionaria;'), '0');
});

prueba('sin escrituras directas, incluso superadmin; secuencia e helpers privados cerrados', () => {
  const tablas = {
    categorias_servicio: "nombre = 'Intrusión'", personal_establecimiento: 'activo = false',
    capacidades_proveedor: 'activa = false', cobertura_proveedor: 'radio_km = 1',
    disponibilidad_proveedor: "estado = 'disponible'", auditoria_administrativa: "accion = 'falsa'",
  };
  for (const n of ['anon', ...Object.keys(usuarios)]) {
    for (const [tabla, cambio] of Object.entries(tablas)) {
      for (const sentencia of [`INSERT INTO public.${tabla} DEFAULT VALUES;`, `UPDATE public.${tabla} SET ${cambio};`,
        `DELETE FROM public.${tabla};`, `TRUNCATE public.${tabla} CASCADE;`]) rechaza(sentencia, n);
    }
    rechaza("SELECT nextval('public.disponibilidad_proveedor_id_seq');", n);
    rechaza('SELECT privado.disponibilidad_vigente(1);', n);
    rechaza('SELECT privado.en_zona_piloto(0, 0);', n);
  }
});

prueba('RLS público solo capacidades activas y cobertura de negocios visibles; historial solo personal', () => {
  disponibilidad();
  disponibilidad(2, 'no_disponible', 1, 'adminB');
  const ids = (tabla, n) => sql(`SELECT string_agg(establecimiento_id::text, ',' ORDER BY establecimiento_id) FROM public.${tabla};`, n);
  for (const n of ['anon', 'cliente', 'empleado', 'admin']) {
    assert.equal(ids('capacidades_proveedor', n), '1,2,7,8', n);
    assert.equal(ids('cobertura_proveedor', n), '1,2,7,8,9', n);
  }
  // AUTO-1: el superadmin gestiona todos los establecimientos (incluida la preparación privada).
  for (const tabla of ['capacidades_proveedor', 'cobertura_proveedor'])
    assert.equal(ids(tabla, 'superadmin'), ids(tabla));
  rechaza('SELECT * FROM public.disponibilidad_proveedor;', 'anon');
  rechaza('SELECT * FROM public.personal_establecimiento;', 'anon');
  for (const n of ['empleado', 'admin'])
    assert.equal(sql('SELECT establecimiento_id FROM public.disponibilidad_proveedor;', n), '1');
  for (const n of ['cliente', 'inactivo', 'sinMembresia'])
    assert.equal(sql('SELECT count(*) FROM public.disponibilidad_proveedor;', n), '0');
  assert.equal(sql('SELECT count(*) FROM public.disponibilidad_proveedor;', 'superadmin'), '2');
  assert.equal(sql('SELECT count(*) FROM public.personal_establecimiento;', 'empleado'), '1');
  assert.equal(sql('SELECT count(*) FROM public.personal_establecimiento;', 'admin'), '4');
  assert.equal(sql('SELECT count(*) FROM public.personal_establecimiento;', 'adminB'), '1');
  assert.equal(sql('SELECT count(*) FROM public.personal_establecimiento;', 'superadmin'), '5');
  assert.equal(sql('SELECT count(*) FROM public.personal_establecimiento;', 'cliente'), '1');
  sql("UPDATE public.configuracion_publica SET valor = 'true' WHERE clave = 'modo_demo';");
  assert.equal(sql('SELECT count(*) FROM public.capacidades_proveedor;', 'anon'), '6');
  assert.equal(sql('SELECT count(*) FROM public.cobertura_proveedor;', 'anon'), '7');
});

prueba('verificación solo superadmin; cambio de equipo la borra, notas la conservan; reemplazo atómico', () => {
  for (const n of ['anon', 'cliente', 'empleado', 'admin'])
    rechaza("SELECT public.admin_verificar_capacidad(1, 'cambio_llanta', true);", n);
  verificar();
  assert.equal(consulta().proveedores[0].capacidad_verificada, true);
  guardar([capacidad('Gato y llave', { notas: 'Nueva nota' }), { categoria: 'bateria' }]);
  assert.equal(sql("SELECT verificada_por FROM public.capacidades_proveedor WHERE establecimiento_id = 1 AND categoria = 'cambio_llanta';"), usuarios.superadmin);
  guardar([capacidad('Equipo nuevo')]);
  assert.equal(sql('SELECT count(*) FROM public.capacidades_proveedor WHERE establecimiento_id = 1;'), '1');
  assert.equal(sql('SELECT verificada_por IS NULL AND verificada_en IS NULL FROM public.capacidades_proveedor WHERE establecimiento_id = 1;'), 't');
  verificar();
  verificar(false);
  assert.equal(consulta().proveedores[0].capacidad_verificada, false);
  const anterior = sql('SELECT to_jsonb(c) FROM public.capacidades_proveedor c WHERE establecimiento_id = 1;');
  const auditoria = sql('SELECT count(*) FROM public.auditoria_administrativa;');
  for (const valor of [null, {}, [null], [capacidad(), capacidad()], [capacidad(), { categoria: 'inexistente' }],
    [capacidad('Intrusión', { verificada_por: usuarios.superadmin })], [capacidad(123)], [capacidad('x', { activa: null })]]) {
    rechaza(`SELECT public.proveedor_guardar_capacidades(1, $json$${JSON.stringify(valor)}$json$);`, 'admin', '22023');
    assert.equal(sql('SELECT to_jsonb(c) FROM public.capacidades_proveedor c WHERE establecimiento_id = 1;'), anterior);
    assert.equal(sql('SELECT count(*) FROM public.auditoria_administrativa;'), auditoria);
  }
  guardar([]);
  assert.equal(sql('SELECT count(*) FROM public.capacidades_proveedor WHERE establecimiento_id = 1;'), '0');
  rechaza("SELECT public.admin_verificar_capacidad(1, 'cambio_llanta', true);", 'superadmin', '22023');
});

prueba('cobertura valida radio, coordenadas y respaldo al establecimiento', () => {
  sql('SELECT public.proveedor_guardar_cobertura(1, 100);', 'admin');
  assert.deepEqual(json('SELECT jsonb_build_array(centro_lat, centro_lng, radio_km) FROM public.cobertura_proveedor WHERE establecimiento_id = 1;'), [0, 0.02, 100]);
  sql('SELECT public.proveedor_guardar_cobertura(1, 1, 10, 20);', 'admin');
  assert.equal(sql('SELECT actualizado_por FROM public.cobertura_proveedor WHERE establecimiento_id = 1;'), usuarios.admin);
  for (const args of ['0', '-1', '100.01', 'NULL', "'NaN'::numeric", "'Infinity'::numeric", '10, 91, 0',
    '10, 0, -181', '10, NULL, 0', "10, 'NaN'::float8, 0", "10, 0, 'Infinity'::float8"])
    rechaza(`SELECT public.proveedor_guardar_cobertura(1, ${args});`, 'admin', '22023');
  // El esquema local exige coordenadas NOT NULL, pero permite simular una base inválida.
  sql('UPDATE public.establecimientos_servicio SET latitud = 91 WHERE id = 1;');
  rechaza('SELECT public.proveedor_guardar_cobertura(1, 5);', 'admin', '22023');
  assert.equal(sql('SELECT radio_km FROM public.cobertura_proveedor WHERE establecimiento_id = 1;'), '1');
});

prueba('horas inválidas 22023, configuración respetada; vencimiento conserva historial', () => {
  for (const horas of ['0', '-1', '0.24', '4.01', 'NULL', "'NaN'::numeric", "'Infinity'::numeric"])
    rechaza(`SELECT public.proveedor_declarar_disponibilidad(1, 'disponible', ${horas});`, 'empleado', '22023');
  for (const estado of ["'en_camino'", 'NULL'])
    rechaza(`SELECT public.proveedor_declarar_disponibilidad(1, ${estado}, 1);`, 'empleado', '22023');
  assert.equal(sql('SELECT count(*) FROM public.disponibilidad_proveedor;'), '0');
  sql("UPDATE public.configuracion_publica SET valor = '0.5' WHERE clave = 'disponibilidad_horas_max';");
  rechaza("SELECT public.proveedor_declarar_disponibilidad(1, 'disponible', 1);", 'empleado', '22023');
  disponibilidad(1, 'disponible', 0.25);
  assert.equal(sql('SELECT privado.disponibilidad_vigente(1);'), 'disponible');
  let p = consulta().proveedores.find(p => p.id === 1);
  assert.equal(p.disponibilidad, 'disponible');
  assert.ok(p.disponible_hasta);
  // Más reciente pero vencida: no debe revivir la disponible anterior aún vigente.
  disponibilidad(1, 'no_disponible', 0.5);
  sql(`UPDATE public.disponibilidad_proveedor SET declarada_en = now() - interval '3 hours',
    vigente_hasta = now() + interval '1 hour' WHERE id = 1;
    UPDATE public.disponibilidad_proveedor SET declarada_en = now() - interval '2 hours',
    vigente_hasta = now() - interval '1 hour' WHERE id = 2;`);
  assert.equal(sql('SELECT privado.disponibilidad_vigente(1) IS NULL;'), 't');
  p = consulta().proveedores.find(p => p.id === 1);
  assert.equal(p.disponibilidad, 'no_disponible');
  assert.equal(p.disponible_hasta, null);
  assert.equal(sql('SELECT count(*) FROM public.disponibilidad_proveedor;', 'empleado'), '2');
  disponibilidad(1, 'disponible', 0.5);
  assert.equal(sql('SELECT count(*) FROM public.disponibilidad_proveedor;'), '3');
  assert.equal(sql('SELECT privado.disponibilidad_vigente(1);'), 'disponible');
  sql(`UPDATE public.disponibilidad_proveedor SET declarada_en = now() - interval '30 minutes',
    vigente_hasta = now() - interval '1 minute' WHERE id = 3;`);
  assert.equal(consulta().proveedores.find(p => p.id === 1).disponibilidad, 'no_disponible');
  assert.equal(sql('SELECT count(*) FROM public.disponibilidad_proveedor;'), '3');
});

prueba('consulta filtra categoría, radio, capacidad/proveedor activos y verificación del negocio', () => {
  assert.deepEqual(ids(consulta()), [1, 2]);
  assert.deepEqual(ids(consulta('bateria')), [7]);
  assert.deepEqual(ids(consulta('grua')), []);
  assert.deepEqual(ids(consulta('cambio_llanta', 50, 50)), []);
  assert.deepEqual(ids(consulta('cambio_llanta', 1, 1)), [8]);
  sql('SELECT public.proveedor_guardar_cobertura(1, 1, 0, 0);', 'admin');
  assert.ok(ids(consulta('cambio_llanta', 0, 0.005)).includes(1));
  assert.ok(!ids(consulta('cambio_llanta', 0, 0.02)).includes(1));
  guardar([capacidad('Gato y llave', { activa: false })]);
  assert.ok(!ids(consulta()).includes(1));
  sql('DELETE FROM public.cobertura_proveedor WHERE establecimiento_id = 2;');
  assert.deepEqual(ids(consulta()), []);
});

prueba('DEMO apagado oculta incluso verificado; encendido lo muestra como DEMO y nunca como verificado', () => {
  assert.deepEqual(ids(consulta()), [1, 2]);
  sql("UPDATE public.configuracion_publica SET valor = 'true' WHERE clave = 'modo_demo';");
  const r = consulta();
  assert.deepEqual(ids(r), [1, 4, 6, 2]);
  // Aunque la fila diga verificado, un DEMO no se presenta como verificado (regla del usuario).
  assert.equal(r.proveedores.find(p => p.id === 4).verificado, false);
  for (const id of [4, 6]) assert.equal(r.proveedores.find(p => p.id === id).capacidad_verificada, false);
  assert.equal(r.proveedores.find(p => p.id === 6).verificado, false);
  for (const id of [4, 6]) assert.equal(r.proveedores.find(p => p.id === id).es_demo, true);
  sql("UPDATE public.configuracion_publica SET valor = 'false' WHERE clave = 'modo_demo';");
  assert.deepEqual(ids(consulta('cambio_llanta', 0, 0, 'superadmin')), [1, 2]);
});

prueba('disponibles primero, luego distancia recta; contrato JSON sin tiempos de llegada', () => {
  disponibilidad(2, 'disponible', 1, 'adminB');
  let r = consulta();
  assert.deepEqual(ids(r), [2, 1]);
  assert.equal(r.proveedores[1].disponibilidad, 'sin_declarar');
  const campos = ['id', 'nombre', 'tipo', 'es_demo', 'verificado', 'capacidad_verificada', 'distancia_km',
    'tipo_distancia', 'disponibilidad', 'disponible_hasta'].sort();
  for (const p of r.proveedores) {
    assert.deepEqual(Object.keys(p).sort(), campos);
    assert.equal(p.tipo_distancia, 'recta');
    assert.ok(p.distancia_km > 0);
  }
  assert.doesNotMatch(JSON.stringify(r), /eta|llega|llegada|minutos|tiempo/i);
  disponibilidad();
  assert.deepEqual(ids(consulta()), [1, 2]);
  disponibilidad(1, 'no_disponible');
  r = consulta();
  assert.deepEqual(ids(r), [2, 1]);
  assert.equal(r.proveedores[1].disponibilidad, 'no_disponible');
  assert.equal(r.proveedores[1].disponible_hasta, null);
});

prueba('piloto inactivo sin restricción; activo exige zona válida y valida entradas 22023', () => {
  assert.equal(sql('SELECT privado.en_zona_piloto(50, 50);'), 't');
  assert.equal(consulta('cambio_llanta', 50, 50).fuera_de_zona, false);
  sql(`UPDATE public.configuracion_publica SET valor =
    '{"activo": true, "centro_lat": 0, "centro_lng": 0, "radio_km": 1}' WHERE clave = 'piloto_servicios';`);
  assert.deepEqual(ids(consulta()), [1, 2]);
  assert.deepEqual(consulta('cambio_llanta', 1, 1), { fuera_de_zona: true, proveedores: [] });
  sql("UPDATE public.configuracion_publica SET valor = '{\"activo\": true}' WHERE clave = 'piloto_servicios';");
  assert.deepEqual(consulta(), { fuera_de_zona: true, proveedores: [] });
  for (const args of ["'desconocida', 0, 0", 'NULL, 0, 0', "'grua', NULL, 0", "'grua', 0, NULL",
    "'grua', 91, 0", "'grua', 0, -181", "'grua', 'NaN'::float8, 0", "'grua', 0, 'Infinity'::float8"])
    rechaza(`SELECT public.proveedores_en_cobertura(${args});`, 'anon', '22023');
});

prueba('personal solo superadmin: cliente a empleado, revocación, reactivación y auditoría', () => {
  asignar('clienteB', 1, 'admin');
  assert.equal(sql(`SELECT rol FROM public.profiles WHERE id = '${usuarios.clienteB}';`), 'empleado');
  guardar([capacidad('Cliente promovido')], 'clienteB');
  revocar();
  rechaza("SELECT public.proveedor_declarar_disponibilidad(1, 'disponible', 1);", 'clienteB');
  assert.equal(sql(`SELECT activo FROM public.personal_establecimiento WHERE usuario_id = '${usuarios.clienteB}';`), 'f');
  assert.equal(sql(`SELECT rol FROM public.profiles WHERE id = '${usuarios.clienteB}';`), 'empleado');
  asignar();
  disponibilidad(1, 'disponible', 1, 'clienteB');
  rechaza("SELECT public.proveedor_guardar_capacidades(1, '[]');", 'clienteB');
  const registros = json(`SELECT jsonb_agg(a ORDER BY id) FROM public.auditoria_administrativa a
    WHERE accion IN ('asignar_personal_establecimiento', 'revocar_personal_establecimiento');`, 'superadmin');
  assert.equal(registros.length, 3);
  for (const r of registros) {
    assert.equal(r.actor_id, usuarios.superadmin);
    assert.equal(r.usuario_objetivo, usuarios.clienteB);
    assert.equal(r.establecimiento_id, 1);
    assert.equal(r.refaccionaria_id, null);
  }
  assert.deepEqual(registros[0].detalle, { rol_negocio: 'admin', rol_plataforma_anterior: 'cliente', rol_plataforma_nuevo: 'empleado', reactivada: false });
  assert.deepEqual(registros[1].detalle, { activo: false });
  assert.equal(registros[2].detalle.reactivada, true);
  assert.equal(sql('SELECT count(*) FROM public.auditoria_administrativa;', 'clienteB'), '0');
  assert.equal(sql('SELECT count(*) FROM public.personal_refaccionaria;'), '0');
});

prueba('personal rechaza no superadmin, autoasignación, otros superadmin y argumentos inválidos', () => {
  for (const n of ['anon', 'cliente', 'empleado', 'admin']) {
    rechaza(`SELECT public.admin_asignar_personal_establecimiento('${usuarios.clienteB}', 1);`, n);
    rechaza(`SELECT public.admin_revocar_personal_establecimiento('${usuarios.empleado}', 1);`, n);
  }
  for (const n of ['superadmin', 'otroSuperadmin']) {
    rechaza(`SELECT public.admin_asignar_personal_establecimiento('${usuarios[n]}', 1);`, 'superadmin', '22023');
    rechaza(`SELECT public.admin_revocar_personal_establecimiento('${usuarios[n]}', 1);`, 'superadmin', '22023');
  }
  for (const args of [`'${usuarios.clienteB}', 999`, `'${usuarios.clienteB}', NULL`,
    `'${usuarios.clienteB}', 1, 'superadmin'`, `'${usuarios.clienteB}', 1, NULL`,
    "'00000000-0000-0000-0000-999999999999', 1"])
    rechaza(`SELECT public.admin_asignar_personal_establecimiento(${args});`, 'superadmin', '22023');
  rechaza(`SELECT public.admin_revocar_personal_establecimiento('${usuarios.clienteB}', 1);`, 'superadmin', '22023');
  assert.equal(sql(`SELECT rol FROM public.profiles WHERE id = '${usuarios.clienteB}';`), 'cliente');
  assert.equal(sql('SELECT count(*) FROM public.auditoria_administrativa;'), '0');
});

prueba('todas las declaraciones y verificaciones quedan auditadas sin permitir falsificación', () => {
  guardar([capacidad()]);
  verificar();
  sql('SELECT public.proveedor_guardar_cobertura(1, 10);', 'admin');
  disponibilidad();
  const registros = json('SELECT jsonb_agg(a ORDER BY id) FROM public.auditoria_administrativa a;', 'superadmin');
  assert.deepEqual(registros.map(r => r.accion), ['guardar_capacidades_proveedor', 'verificar_capacidad',
    'guardar_cobertura_proveedor', 'declarar_disponibilidad_proveedor']);
  assert.deepEqual(registros.map(r => r.actor_id), [usuarios.admin, usuarios.superadmin, usuarios.admin, usuarios.empleado]);
  assert.ok(registros.every(r => r.establecimiento_id === 1 && r.ocurrido_en));
  assert.equal(registros[0].detalle.anteriores[0].equipo_declarado, 'Gato y llave');
  assert.deepEqual(registros[1].detalle, { categoria: 'cambio_llanta', verificada: true });
});

prueba('compatibilidad en cadena completa: alta directa cerrada, checkout con servicios y personal refaccionaria', () => {
  const actuales = json(politicasEstablecimientos);
  const anteriores = JSON.parse(politicasAntes);
  // ALTA retira el alta directa; AUTO-1 rehace la lectura pública (publicación) y añade la del personal.
  const cambiadas = ['alta_establecimiento_habilitado', 'publicacion_establecimiento_personal', 'fase4_establecimientos_lectura'];
  assert.deepEqual(actuales.filter(p => !cambiadas.includes(p.policyname)),
    anteriores.filter(p => !['fase4_establecimientos_insert_propietario', 'fase4_establecimientos_lectura'].includes(p.policyname)));
  assert.match(actuales.find(p => p.policyname === 'fase4_establecimientos_lectura').qual, /negocio_publico/);
  assert.equal(sql("SELECT has_table_privilege('authenticated','public.establecimientos_servicio','INSERT');"), 'f');
  sql(`TRUNCATE public.refaccionarias, public.establecimientos_servicio, public.categorias,
      public.profiles, auth.users RESTART IDENTITY CASCADE;
    ${readFileSync(path.join(RAIZ, 'tests/sql/datos-checkout.sql'), 'utf8')}
    -- 20261109: un negocio real necesita horario (o 24 h) para recibir reservas.
    UPDATE public.refaccionarias SET abierto_24h = true WHERE id = 1;
    -- AUTO-1: el fixture recrea negocios, que nacen sin publicar.
    UPDATE public.refaccionarias SET publicado_en = now(); UPDATE public.establecimientos_servicio SET publicado_en = now();`);
  const sesion = { rol: 'authenticated', usuario: '00000000-0000-0000-0000-00000000000a' };
  const solicitud = { partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'recoger_tienda' } }],
    servicios: [{ tipo: 'grua', establecimiento_id: 6, origen: { lat: 25.68, lng: -100.32 },
      destino: { tipo: 'taller', establecimiento_id: 1 } }] };
  const resultado = pg.ejecutar(`SELECT public.checkout_crear_pedido($json$${JSON.stringify(solicitud)}$json$);`, sesion);
  assert.ok(resultado.ok, resultado.mensaje);
  const pedido = JSON.parse(resultado.salida);
  assert.ok(pedido.pedido_id);
  assert.equal(sql('SELECT count(*) FROM public.sub_ordenes_envio WHERE tipo_suborden = \'servicio\';'), '1');
  assert.equal(sql('SELECT stock_actual FROM public.productos WHERE id = 1;'), '4');
  sql(`INSERT INTO public.profiles (id, rol) VALUES ('${sesion.usuario}', 'empleado');
    INSERT INTO public.personal_refaccionaria (usuario_id, refaccionaria_id, rol_negocio)
      VALUES ('${sesion.usuario}', 1, 'admin');`);
  let r = pg.ejecutar('UPDATE public.productos SET precio = 20 WHERE id = 1 RETURNING id;', sesion);
  assert.ok(r.ok, r.mensaje);
  assert.equal(r.salida, '1');
  r = pg.ejecutar('UPDATE public.productos SET precio = 20 WHERE id = 2 RETURNING id;', sesion);
  assert.ok(r.ok, r.mensaje);
  assert.equal(r.salida, '');
  r = pg.ejecutar("SELECT public.proveedor_declarar_disponibilidad(1, 'disponible', 1);", sesion);
  assert.equal(r.ok, false, 'La membresía de refaccionaria no habilita el establecimiento');
});
