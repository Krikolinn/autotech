/* ============================================
   AUTOTECH PRO — tests/rls-negocio.test.mjs
   NEG-1 + NEG-2: personal e inventario por negocio en PostgreSQL efímero.
   Datos propios; sesiones authenticated + claim sub como PostgREST.
   Sin binarios PostgreSQL quedan OMITIDAS, nunca aprobadas.
   ============================================ */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
].map((relativa) => path.join(RAIZ, relativa));

const usuarios = {
  empleado: '00000000-0000-0000-0000-000000000001',
  admin: '00000000-0000-0000-0000-000000000002',
  sinMembresia: '00000000-0000-0000-0000-000000000003',
  inactivo: '00000000-0000-0000-0000-000000000004',
  cliente: '00000000-0000-0000-0000-000000000005',
  superadmin: '00000000-0000-0000-0000-000000000006',
};
const como = (nombre) => ({ rol: 'authenticated', usuario: usuarios[nombre] });
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL (initdb/pg_ctl/psql); define AUTOTECH_PG_BIN para ejecutarlas.';
let pg = null;
before(async () => { if (!omitir) pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS }); });
after(() => { pg?.detener(); });
beforeEach(() => {
  if (omitir) return;
  const r = pg.ejecutar(`
    TRUNCATE public.refaccionarias, public.categorias, public.profiles, auth.users RESTART IDENTITY CASCADE;
    INSERT INTO auth.users (id, email) VALUES
      ${Object.entries(usuarios).map(([nombre, id]) => `('${id}', '${nombre}@negocio.test')`).join(',')};
    INSERT INTO public.profiles (id, rol) VALUES
      ('${usuarios.empleado}', 'empleado'), ('${usuarios.admin}', 'admin_refaccionaria'),
      ('${usuarios.sinMembresia}', 'empleado'), ('${usuarios.inactivo}', 'empleado'),
      ('${usuarios.cliente}', 'cliente'), ('${usuarios.superadmin}', 'superadmin');
    INSERT INTO public.categorias (id, nombre) VALUES (1, 'Prueba');
    INSERT INTO public.refaccionarias (id, nombre_comercial, direccion_base)
      VALUES (1, 'A', 'Dirección A'), (2, 'B', 'Dirección B');
    INSERT INTO public.personal_refaccionaria (usuario_id, refaccionaria_id, rol_negocio, activo) VALUES
      ('${usuarios.empleado}', 1, 'empleado', true), ('${usuarios.admin}', 1, 'admin', true),
      ('${usuarios.inactivo}', 1, 'admin', false), ('${usuarios.cliente}', 1, 'admin', true),
      ('${usuarios.cliente}', 2, 'empleado', true);
    INSERT INTO public.productos (id, refaccionaria_id, nombre, sku, activo) VALUES
      (1, 1, 'Pieza A', 'A-1', true), (2, 2, 'Pieza B', 'B-1', true),
      (11, 1, 'Inactivo A', 'A-11', false), (12, 2, 'Inactivo B', 'B-12', false);
    INSERT INTO public.productos_costos (id, producto_id, costo) VALUES (1, 1, 30), (2, 2, 60);
    INSERT INTO public.lotes_importacion_excel (id, refaccionaria_id, nombre) VALUES (1, 1, 'Lote A'), (2, 2, 'Lote B');
    INSERT INTO public.movimientos_inventario (id, producto_id, tipo_movimiento, cantidad)
      VALUES (1, 1, 'entrada_ajuste', 1), (2, 2, 'entrada_ajuste', 1);
    UPDATE public.configuracion_publica SET valor = 'false' WHERE clave = 'modo_demo';
  `);
  assert.ok(r.ok, r.mensaje);
});

function filas(sql, sesion) {
  const r = pg.ejecutar(sql, sesion);
  assert.ok(r.ok, r.mensaje);
  return r.salida ? r.salida.split('\n') : [];
}
function rechaza(sql, sesion, patron = /row-level security/) {
  const r = pg.ejecutar(sql, sesion);
  assert.equal(r.ok, false, `Debió rechazar: ${sql}`);
  assert.match(r.codigo, patron);
}
const prueba = (nombre, fn) => test(`[NEG] ${nombre}`, { skip: omitir }, fn);

prueba('empleado de A crea, edita y borra productos de A', () => {
  const sesion = como('empleado');
  assert.deepEqual(filas("INSERT INTO public.productos (id, refaccionaria_id, nombre) VALUES (20, 1, 'Nueva') RETURNING id;", sesion), ['20']);
  assert.deepEqual(filas('UPDATE public.productos SET precio = 90 WHERE id = 20 RETURNING precio;', sesion), ['90']);
  assert.deepEqual(filas('DELETE FROM public.productos WHERE id = 20 RETURNING id;', sesion), ['20']);
  assert.deepEqual(filas('SELECT id FROM public.productos WHERE NOT activo ORDER BY id;', sesion), ['11']);
});

prueba('empleado de A no inserta, edita ni borra en B y no mueve productos a B', () => {
  const sesion = como('empleado');
  rechaza("INSERT INTO public.productos (refaccionaria_id, nombre) VALUES (2, 'Intrusión');", sesion);
  assert.deepEqual(filas('UPDATE public.productos SET precio = 1 WHERE refaccionaria_id = 2 RETURNING id;', sesion), []);
  assert.deepEqual(filas('DELETE FROM public.productos WHERE refaccionaria_id = 2 RETURNING id;', sesion), []);
  rechaza('UPDATE public.productos SET refaccionaria_id = 2 WHERE id = 1;', sesion);
  assert.equal(pg.valor('SELECT refaccionaria_id FROM public.productos WHERE id = 1;'), '1');
  assert.equal(pg.valor('SELECT count(*) FROM public.productos WHERE refaccionaria_id = 2;'), '2');
});

prueba('costos, movimientos y lotes solo se leen y escriben en A', () => {
  const sesion = como('empleado');
  for (const tabla of ['productos_costos', 'movimientos_inventario', 'lotes_importacion_excel']) {
    assert.deepEqual(filas(`SELECT id FROM public.${tabla} ORDER BY id;`, sesion), ['1']);
    assert.deepEqual(filas(`DELETE FROM public.${tabla} WHERE id = 2 RETURNING id;`, sesion), []);
  }
  assert.deepEqual(filas('UPDATE public.productos_costos SET costo = 35 WHERE id = 1 RETURNING costo;', sesion), ['35']);
  assert.deepEqual(filas('UPDATE public.productos_costos SET costo = 1 WHERE id = 2 RETURNING id;', sesion), []);
  assert.deepEqual(filas('UPDATE public.movimientos_inventario SET cantidad = 3 WHERE id = 1 RETURNING cantidad;', sesion), ['3']);
  assert.deepEqual(filas('UPDATE public.movimientos_inventario SET cantidad = 99 WHERE id = 2 RETURNING id;', sesion), []);
  assert.deepEqual(filas("UPDATE public.lotes_importacion_excel SET nombre = 'Editado' WHERE id = 1 RETURNING id;", sesion), ['1']);
  assert.deepEqual(filas("UPDATE public.lotes_importacion_excel SET nombre = 'Intrusión' WHERE id = 2 RETURNING id;", sesion), []);
  for (const [tabla, columnas, valores, cambio] of [
    ['productos_costos', 'producto_id, costo', '1, 10', 'producto_id = 2'],
    ['movimientos_inventario', 'producto_id, tipo_movimiento, cantidad', "1, 'entrada_ajuste', 1", 'producto_id = 2'],
    ['lotes_importacion_excel', 'refaccionaria_id, nombre', "1, 'Nuevo'", 'refaccionaria_id = 2'],
  ]) {
    assert.deepEqual(filas(`INSERT INTO public.${tabla} (id, ${columnas}) VALUES (20, ${valores}) RETURNING id;`, sesion), ['20']);
    rechaza(`UPDATE public.${tabla} SET ${cambio} WHERE id = 20;`, sesion);
    assert.deepEqual(filas(`DELETE FROM public.${tabla} WHERE id = 20 RETURNING id;`, sesion), ['20']);
  }
  rechaza('INSERT INTO public.productos_costos (producto_id, costo) VALUES (2, 1);', sesion);
  rechaza("INSERT INTO public.movimientos_inventario (producto_id, tipo_movimiento, cantidad) VALUES (2, 'entrada_ajuste', 1);", sesion);
  rechaza("INSERT INTO public.lotes_importacion_excel (refaccionaria_id, nombre) VALUES (2, 'Intrusión');", sesion);
  rechaza("INSERT INTO public.lotes_importacion_excel (nombre) VALUES ('Sin negocio');", sesion);
});

for (const nombre of ['sinMembresia', 'inactivo', 'cliente']) {
  prueba(`${nombre} no escribe productos, costos, movimientos ni lotes`, () => {
    const sesion = como(nombre);
    for (const negocio of [1, 2]) {
      rechaza(`INSERT INTO public.productos (refaccionaria_id, nombre) VALUES (${negocio}, 'Intrusión');`, sesion);
      rechaza(`INSERT INTO public.productos_costos (producto_id, costo) VALUES (${negocio}, 1);`, sesion);
      rechaza(`INSERT INTO public.movimientos_inventario (producto_id, tipo_movimiento, cantidad) VALUES (${negocio}, 'entrada_ajuste', 1);`, sesion);
      rechaza(`INSERT INTO public.lotes_importacion_excel (refaccionaria_id, nombre) VALUES (${negocio}, 'Intrusión');`, sesion);
    }
    for (const [tabla, cambio] of [
      ['productos', 'precio = 1'], ['productos_costos', 'costo = 1'],
      ['movimientos_inventario', 'cantidad = 99'], ['lotes_importacion_excel', "nombre = 'Intrusión'"],
    ]) {
      assert.deepEqual(filas(`UPDATE public.${tabla} SET ${cambio} RETURNING id;`, sesion), []);
      assert.deepEqual(filas(`DELETE FROM public.${tabla} RETURNING id;`, sesion), []);
      if (tabla !== 'productos') assert.deepEqual(filas(`SELECT id FROM public.${tabla};`, sesion), []);
    }
    assert.equal(pg.valor('SELECT count(*) FROM public.productos;'), '4');
    assert.equal(pg.valor('SELECT sum(costo) FROM public.productos_costos;'), '90');
    assert.equal(pg.valor('SELECT sum(cantidad) FROM public.movimientos_inventario;'), '2');
  });
}

prueba('admin de A edita A pero no B; empleado de A no administra negocios', () => {
  assert.deepEqual(filas("UPDATE public.refaccionarias SET telefono = '123' WHERE id = 1 RETURNING id;", como('admin')), ['1']);
  assert.deepEqual(filas("UPDATE public.refaccionarias SET telefono = '123' WHERE id = 2 RETURNING id;", como('admin')), []);
  for (const nombre of ['empleado', 'sinMembresia', 'inactivo', 'cliente']) {
    assert.deepEqual(filas("UPDATE public.refaccionarias SET telefono = '999' RETURNING id;", como(nombre)), []);
  }
  assert.equal(pg.valor('SELECT telefono FROM public.refaccionarias WHERE id = 1;'), '123');
});

prueba('admin de A edita horario y teléfono sin cambiar columnas protegidas', () => {
  assert.deepEqual(filas(`UPDATE public.refaccionarias
    SET horario_atencion = 'Lunes a viernes', telefono = '5551234',
        propietario_id = propietario_id, es_demo = es_demo, calificacion_promedio = calificacion_promedio
    WHERE id = 1 RETURNING horario_atencion, telefono;`, como('admin')), ['Lunes a viernes|5551234']);
});

prueba('admin de A no cambia propietario, demo ni las columnas de calificaciones', () => {
  const antes = pg.valor('SELECT row_to_json(r) FROM public.refaccionarias r WHERE id = 1;');
  for (const cambio of [
    'calificacion_promedio = 5', 'es_demo = true', `propietario_id = '${usuarios.admin}'`,
    'total_resenas = 99', 'resenas_base_total = 99', 'resenas_base_suma = 495',
  ]) {
    rechaza(`UPDATE public.refaccionarias SET ${cambio} WHERE id = 1;`, como('admin'), /Columna protegida de refaccionarias/);
    assert.equal(pg.valor('SELECT row_to_json(r) FROM public.refaccionarias r WHERE id = 1;'), antes);
  }
});

prueba('superadmin sí cambia las columnas protegidas de refaccionarias', () => {
  // Mantener visible el negocio demo aísla la protección de columnas de la política de lectura.
  pg.valor("UPDATE public.configuracion_publica SET valor = 'true' WHERE clave = 'modo_demo';");
  assert.deepEqual(filas(`UPDATE public.refaccionarias
    SET propietario_id = '${usuarios.admin}', es_demo = true, calificacion_promedio = 5,
        total_resenas = 99, resenas_base_total = 99, resenas_base_suma = 495
    WHERE id = 1
    RETURNING propietario_id, es_demo, calificacion_promedio, total_resenas, resenas_base_total, resenas_base_suma;`,
  como('superadmin')), [`${usuarios.admin}|t|5|99|99|495`]);
});

prueba('solo superadmin crea negocios y escribe inventario en A y B', () => {
  rechaza("INSERT INTO public.refaccionarias (nombre_comercial, direccion_base) VALUES ('C', 'C');", como('empleado'));
  const sesion = como('superadmin');
  assert.deepEqual(filas("INSERT INTO public.refaccionarias (id, nombre_comercial, direccion_base) VALUES (30, 'C', 'C') RETURNING id;", sesion), ['30']);
  assert.deepEqual(filas("UPDATE public.refaccionarias SET telefono = 'SA' WHERE id IN (1, 2) RETURNING id;", sesion).sort(), ['1', '2']);
  for (const negocio of [1, 2]) {
    const id = negocio + 20;
    assert.deepEqual(filas(`INSERT INTO public.productos (id, refaccionaria_id, nombre) VALUES (${id}, ${negocio}, 'SA') RETURNING id;`, sesion), [String(id)]);
    assert.deepEqual(filas(`UPDATE public.productos SET precio = 10 WHERE id = ${id} RETURNING id;`, sesion), [String(id)]);
    filas(`INSERT INTO public.productos_costos (id, producto_id, costo) VALUES (${id}, ${id}, 1);`, sesion);
    filas(`INSERT INTO public.movimientos_inventario (id, producto_id, tipo_movimiento, cantidad) VALUES (${id}, ${id}, 'entrada_ajuste', 1);`, sesion);
    filas(`INSERT INTO public.lotes_importacion_excel (id, refaccionaria_id, nombre) VALUES (${id}, ${negocio}, 'SA');`, sesion);
    for (const tabla of ['productos_costos', 'movimientos_inventario', 'lotes_importacion_excel', 'productos']) {
      assert.deepEqual(filas(`DELETE FROM public.${tabla} WHERE id = ${id} RETURNING id;`, sesion), [String(id)]);
    }
  }
});

prueba('membresías: lectura propia, administración de A y lectura global de superadmin', () => {
  const consulta = 'SELECT usuario_id, refaccionaria_id FROM public.personal_refaccionaria ORDER BY usuario_id, refaccionaria_id;';
  assert.deepEqual(filas(consulta, como('empleado')), [`${usuarios.empleado}|1`]);
  assert.deepEqual(filas(consulta, como('inactivo')), [`${usuarios.inactivo}|1`]);
  assert.deepEqual(filas(consulta, como('cliente')), [`${usuarios.cliente}|1`, `${usuarios.cliente}|2`]);
  assert.deepEqual(filas(consulta, como('sinMembresia')), []);
  assert.deepEqual(filas(consulta, como('admin')), ['empleado', 'admin', 'inactivo', 'cliente'].map((nombre) => `${usuarios[nombre]}|1`));
  assert.equal(filas(consulta, como('superadmin')).length, 5);
});

for (const nombre of Object.keys(usuarios)) {
  prueba(`${nombre} no asigna, asciende ni elimina membresías, incluso propias`, () => {
    const sesion = como(nombre);
    for (const rol of ['empleado', 'admin']) {
      rechaza(`INSERT INTO public.personal_refaccionaria (usuario_id, refaccionaria_id, rol_negocio) VALUES ('${usuarios[nombre]}', 2, '${rol}');`, sesion, /permission denied/);
    }
    for (const filtro of [`usuario_id = '${usuarios[nombre]}'`, 'true']) {
      rechaza(`UPDATE public.personal_refaccionaria SET rol_negocio = 'admin', activo = true WHERE ${filtro};`, sesion, /permission denied/);
      rechaza(`DELETE FROM public.personal_refaccionaria WHERE ${filtro};`, sesion, /permission denied/);
    }
    assert.equal(pg.valor('SELECT count(*) FROM public.personal_refaccionaria;'), '5');
  });
}

prueba('anon y cliente conservan lectura pública de productos activos de A y B', () => {
  for (const sesion of [{ rol: 'anon' }, como('cliente')]) {
    assert.deepEqual(filas('SELECT id FROM public.productos ORDER BY id;', sesion), ['1', '2']);
    assert.deepEqual(filas('SELECT id FROM public.refaccionarias ORDER BY id;', sesion), ['1', '2']);
  }
});

prueba('empleado de A y cliente no tienen acceso al dashboard', () => {
  for (const nombre of ['empleado', 'cliente']) {
    rechaza('SELECT * FROM public.vista_dashboard_refaccionaria;', como(nombre), /permission denied/);
  }
});

prueba('producto sin refaccionaria_id falla por NOT NULL', () => {
  // Superadmin evita confundir una denegación de RLS con la restricción NOT NULL.
  rechaza("INSERT INTO public.productos (nombre) VALUES ('Sin negocio');", como('superadmin'), /null value in column "refaccionaria_id".*not-null constraint/);
});

prueba('migración idempotente conserva membresías y datos', () => {
  const r = pg.ejecutar(readFileSync(path.join(RAIZ, MIGRACION), 'utf8'));
  assert.ok(r.ok, r.mensaje);
  assert.equal(pg.valor('SELECT count(*) FROM public.personal_refaccionaria;'), '5');
  assert.equal(pg.valor('SELECT count(*) FROM public.productos;'), '4');
  assert.equal(pg.valor("SELECT column_default IS NULL AND is_nullable = 'NO' FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'productos' AND column_name = 'refaccionaria_id';"), 't');
});
