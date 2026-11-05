import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRACION = 'supabase/migrations/20261104_personal_por_refaccionaria.sql';
const ARCHIVOS = [
  'tests/sql/supabase-shim.sql',
  'tests/sql/esquema-base.sql',
  'supabase/migrations/20261102_endurecimiento_rls.sql',
  'supabase/migrations/20261103_checkout_servidor.sql',
  'supabase/migrations/20261103_rls_rendimiento.sql',
  'supabase/migrations/20261103_modo_demo.sql',
  MIGRACION,
  'supabase/migrations/20261105_administracion_personal.sql',
  'supabase/migrations/20261105_bandeja_pedidos_negocio.sql',
].map((relativa) => path.join(RAIZ, relativa));

const usuarios = {
  empleado: '00000000-0000-0000-0000-000000000001',
  admin: '00000000-0000-0000-0000-000000000002',
  sinMembresia: '00000000-0000-0000-0000-000000000003',
  empleadoB: '00000000-0000-0000-0000-000000000004',
  cliente: '00000000-0000-0000-0000-000000000005',
  superadmin: '00000000-0000-0000-0000-000000000006',
  otroSuperadmin: '00000000-0000-0000-0000-000000000007',
  clienteB: '00000000-0000-0000-0000-000000000008',
};
const como = (nombre) => ({ rol: 'authenticated', usuario: usuarios[nombre] });
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL; define AUTOTECH_PG_BIN para ejecutarlas.';
let pg = null;
before(async () => { if (!omitir) pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS }); });
after(() => { pg?.detener(); });
function filas(sql, sesion) {
  const r = pg.ejecutar(sql, sesion);
  assert.ok(r.ok, r.mensaje);
  return r.salida ? r.salida.split('\n') : [];
}
// Comprueba el SQLSTATE en PostgreSQL sin depender del formato/localización de psql.
function rechaza(sql, sesion, codigo = '42501') {
  filas(`DO $prueba$ BEGIN
    BEGIN EXECUTE $consulta$${sql}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN RETURN; END;
    RAISE EXCEPTION 'La consulta debió fallar con SQLSTATE ${codigo}';
  END $prueba$;`, sesion);
}
const prueba = (nombre, fn) => test(nombre, { skip: omitir }, fn);
beforeEach(() => {
  if (omitir) return;
  filas(`
    TRUNCATE public.refaccionarias, public.categorias, public.profiles, auth.users RESTART IDENTITY CASCADE;
    INSERT INTO auth.users (id, email) VALUES
      ${Object.entries(usuarios).map(([nombre, id]) => `('${id}', '${nombre}@negocio.test')`).join(',')};
    INSERT INTO public.profiles (id, email, full_name, rol) VALUES
      ${Object.entries(usuarios).map(([nombre, id]) => {
        const rol = nombre.includes('Superadmin') || nombre === 'superadmin' ? 'superadmin'
          : nombre === 'admin' ? 'admin_refaccionaria' : nombre.startsWith('cliente') ? 'cliente' : 'empleado';
        return `('${id}', '${nombre}@negocio.test', '${nombre}', '${rol}')`;
      }).join(',')};
    INSERT INTO public.categorias (id, nombre) VALUES (1, 'Prueba');
    INSERT INTO public.refaccionarias (id, nombre_comercial, direccion_base)
      VALUES (1, 'A', 'Dirección A'), (2, 'B', 'Dirección B');
    INSERT INTO public.personal_refaccionaria (usuario_id, refaccionaria_id, rol_negocio) VALUES
      ('${usuarios.empleado}', 1, 'empleado'), ('${usuarios.admin}', 1, 'admin'),
      ('${usuarios.empleadoB}', 2, 'empleado');
    INSERT INTO public.productos (id, refaccionaria_id, nombre, sku) VALUES
      (1, 1, 'Pieza A', 'A-1'), (2, 2, 'Pieza B', 'B-1');
    -- Los ids explícitos no avanzan la secuencia: sin esto, el siguiente INSERT sin id choca con el 1.
    SELECT setval(pg_get_serial_sequence('public.productos', 'id'), 100);
    UPDATE public.configuracion_publica SET valor = 'false' WHERE clave = 'modo_demo';
  `);
});

const asignar = (nombre, negocio, rol = 'empleado') =>
  filas(`SELECT public.admin_asignar_personal('${usuarios[nombre]}', ${negocio}, '${rol}');`, como('superadmin'));
const revocar = (nombre, negocio) =>
  filas(`SELECT public.admin_revocar_personal('${usuarios[nombre]}', ${negocio});`, como('superadmin'));

prueba('NEG-5: búsqueda exacta, asignación y escritura aislada del cliente promovido', () => {
  assert.deepEqual(filas("SELECT * FROM public.admin_buscar_usuario('CLIENTE@NEGOCIO.TEST');", como('superadmin')),
    [`${usuarios.cliente}|cliente@negocio.test|cliente|cliente`]);
  assert.deepEqual(filas("SELECT * FROM public.admin_buscar_usuario('cliente');", como('superadmin')), []);
  asignar('cliente', 1);
  assert.equal(pg.valor(`SELECT rol FROM public.profiles WHERE id = '${usuarios.cliente}';`), 'empleado');
  assert.deepEqual(filas(`SELECT rol_negocio, activo, creado_por FROM public.personal_refaccionaria
    WHERE usuario_id = '${usuarios.cliente}' AND refaccionaria_id = 1;`), [`empleado|t|${usuarios.superadmin}`]);
  assert.deepEqual(filas("INSERT INTO public.productos (id, refaccionaria_id, nombre) VALUES (20, 1, 'Nueva') RETURNING id;", como('cliente')), ['20']);
  assert.deepEqual(filas('UPDATE public.productos SET precio = 10 WHERE id = 20 RETURNING id;', como('cliente')), ['20']);
  rechaza("INSERT INTO public.productos (refaccionaria_id, nombre) VALUES (2, 'Intrusión');", como('cliente'));
  assert.deepEqual(filas('UPDATE public.productos SET precio = 10 WHERE id = 2 RETURNING id;', como('cliente')), []);
});

prueba('NEG-5: varias membresías, revocación y reactivación sin borrar', () => {
  asignar('cliente', 1);
  asignar('cliente', 2, 'admin');
  revocar('cliente', 1);
  assert.deepEqual(filas(`SELECT refaccionaria_id, activo FROM public.personal_refaccionaria
    WHERE usuario_id = '${usuarios.cliente}' ORDER BY refaccionaria_id;`), ['1|f', '2|t']);
  rechaza("INSERT INTO public.productos (refaccionaria_id, nombre) VALUES (1, 'Revocado');", como('cliente'));
  filas("INSERT INTO public.productos (refaccionaria_id, nombre) VALUES (2, 'Permitido');", como('cliente'));
  assert.equal(pg.valor(`SELECT rol FROM public.profiles WHERE id = '${usuarios.cliente}';`), 'empleado');
  rechaza(`SELECT public.admin_revocar_personal('${usuarios.clienteB}', 1);`, como('superadmin'), '22023');
  const listado = filas('SELECT refaccionaria_id, activo FROM public.admin_listar_personal() WHERE usuario_id = '
    + `'${usuarios.cliente}' ORDER BY refaccionaria_id;`, como('superadmin'));
  assert.deepEqual(listado, ['1|f', '2|t']);
  assert.deepEqual(filas(`SELECT refaccionaria_id FROM public.admin_listar_personal(2)
    WHERE usuario_id = '${usuarios.cliente}';`, como('superadmin')), ['2']);
  asignar('cliente', 1, 'admin');
  assert.equal(pg.valor(`SELECT detalle->>'reactivada' FROM public.auditoria_administrativa ORDER BY id DESC LIMIT 1;`), 'true');
});

for (const nombre of ['empleado', 'admin', 'cliente']) {
  prueba(`NEG-5: ${nombre} no ejecuta las cuatro RPC`, () => {
    for (const sql of [
      "SELECT public.admin_buscar_usuario('cliente@negocio.test');",
      'SELECT public.admin_listar_personal();',
      `SELECT public.admin_asignar_personal('${usuarios.clienteB}', 2);`,
      `SELECT public.admin_revocar_personal('${usuarios.empleado}', 1);`,
    ]) rechaza(sql, como(nombre));
    assert.equal(pg.valor('SELECT count(*) FROM public.auditoria_administrativa;'), '0');
  });
}

prueba('NEG-5: valida objetivos, negocio y rol sin efectos parciales', () => {
  for (const nombre of ['superadmin', 'otroSuperadmin']) {
    rechaza(`SELECT public.admin_asignar_personal('${usuarios[nombre]}', 1);`, como('superadmin'), '22023');
    rechaza(`SELECT public.admin_revocar_personal('${usuarios[nombre]}', 1);`, como('superadmin'), '22023');
  }
  for (const argumentos of [
    `'${usuarios.cliente}', 1, 'superadmin'`, `'${usuarios.cliente}', 1, NULL`,
    `'${usuarios.cliente}', 999, 'empleado'`, `'${usuarios.cliente}', NULL, 'empleado'`,
    "'00000000-0000-0000-0000-999999999999', 1, 'empleado'",
  ]) rechaza(`SELECT public.admin_asignar_personal(${argumentos});`, como('superadmin'), '22023');
  assert.equal(pg.valor(`SELECT rol FROM public.profiles WHERE id = '${usuarios.cliente}';`), 'cliente');
  assert.equal(pg.valor('SELECT count(*) FROM public.auditoria_administrativa;'), '0');
});

prueba('NEG-5: solo consola crea superadmin; trigger protege escritura directa y RPC', () => {
  for (const nombre of Object.keys(usuarios)) {
    const anterior = pg.valor(`SELECT rol FROM public.profiles WHERE id = '${usuarios[nombre]}';`);
    for (const objetivo of [nombre, 'clienteB', 'otroSuperadmin']) {
      filas(`UPDATE public.profiles SET rol = 'superadmin' WHERE id = '${usuarios[objetivo]}';`, como(nombre));
    }
    filas(`UPDATE public.profiles SET rol = 'cliente' WHERE id = '${usuarios[nombre]}';`, como(nombre));
    assert.equal(pg.valor(`SELECT rol FROM public.profiles WHERE id = '${usuarios[nombre]}';`), anterior);
  }
  assert.equal(pg.valor(`SELECT rol FROM public.profiles WHERE id = '${usuarios.clienteB}';`), 'cliente');
  // RPC de prueba, solo local: aísla la protección del trigger del control de las RPC públicas.
  filas(`CREATE FUNCTION public.prueba_cambiar_rol(p_id uuid, p_rol text) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $f$
      UPDATE public.profiles SET rol = p_rol WHERE id = p_id;
    $f$; GRANT EXECUTE ON FUNCTION public.prueba_cambiar_rol(uuid, text) TO authenticated;`);
  try {
    filas(`SELECT public.prueba_cambiar_rol('${usuarios.empleado}', 'cliente');`, como('empleado'));
    assert.equal(pg.valor(`SELECT rol FROM public.profiles WHERE id = '${usuarios.empleado}';`), 'empleado');
    for (const [nombre, rol, esperado] of [
      ['cliente', 'superadmin', 'cliente'], ['otroSuperadmin', 'cliente', 'superadmin'],
      ['superadmin', 'empleado', 'superadmin'], ['cliente', 'admin_refaccionaria', 'admin_refaccionaria'],
      ['cliente', 'cliente', 'cliente'],
    ]) {
      filas(`SELECT public.prueba_cambiar_rol('${usuarios[nombre]}', '${rol}');`, como('superadmin'));
      assert.equal(pg.valor(`SELECT rol FROM public.profiles WHERE id = '${usuarios[nombre]}';`), esperado);
    }
  } finally { filas('DROP FUNCTION public.prueba_cambiar_rol(uuid, text);'); }
  filas(`UPDATE public.profiles SET rol = 'superadmin' WHERE id = '${usuarios.cliente}';`);
  assert.equal(pg.valor(`SELECT rol FROM public.profiles WHERE id = '${usuarios.cliente}';`), 'superadmin');
  filas(`DELETE FROM public.profiles WHERE id = '${usuarios.clienteB}';`);
  filas(`INSERT INTO public.profiles (id, rol) VALUES ('${usuarios.clienteB}', 'superadmin');`, como('clienteB'));
  assert.equal(pg.valor(`SELECT rol FROM public.profiles WHERE id = '${usuarios.clienteB}';`), 'cliente');
});

prueba('NEG-5: auditoría exacta y escritura denegada incluso al superadmin con sesión', () => {
  asignar('cliente', 1);
  asignar('cliente', 2, 'admin');
  revocar('cliente', 1);
  const registros = JSON.parse(filas('SELECT jsonb_agg(a ORDER BY id) FROM public.auditoria_administrativa a;', como('superadmin'))[0]);
  assert.equal(registros.length, 3);
  for (const [i, r] of registros.entries()) {
    assert.equal(r.actor_id, usuarios.superadmin);
    assert.equal(r.usuario_objetivo, usuarios.cliente);
    assert.equal(r.refaccionaria_id, i === 1 ? 2 : 1);
    assert.equal(r.accion, i === 2 ? 'revocar_personal' : 'asignar_personal');
    assert.ok(r.ocurrido_en);
  }
  assert.deepEqual(registros[0].detalle, { rol_negocio: 'empleado', rol_plataforma_anterior: 'cliente', rol_plataforma_nuevo: 'empleado', reactivada: false });
  assert.deepEqual(registros[1].detalle, { rol_negocio: 'admin', rol_plataforma_anterior: 'empleado', rol_plataforma_nuevo: 'empleado', reactivada: false });
  assert.deepEqual(registros[2].detalle, { activo: false });
  for (const nombre of Object.keys(usuarios)) {
    if (!['superadmin', 'otroSuperadmin'].includes(nombre))
      assert.deepEqual(filas('SELECT id FROM public.auditoria_administrativa;', como(nombre)), []);
    for (const sql of [
      "INSERT INTO public.auditoria_administrativa (accion) VALUES ('falsa');",
      "UPDATE public.auditoria_administrativa SET detalle = '{}';",
      'DELETE FROM public.auditoria_administrativa;',
    ]) rechaza(sql, como(nombre));
  }
  rechaza('SELECT * FROM public.auditoria_administrativa;', { rol: 'anon' });
  for (const sql of [
    "INSERT INTO public.auditoria_administrativa (accion) VALUES ('falsa');",
    "UPDATE public.auditoria_administrativa SET detalle = '{}';",
    'DELETE FROM public.auditoria_administrativa;',
  ]) rechaza(sql, { rol: 'anon' });
  assert.equal(pg.valor('SELECT count(*) FROM public.auditoria_administrativa;'), '3');
});
