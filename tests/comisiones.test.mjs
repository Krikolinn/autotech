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
  'supabase/migrations/20261103_rls_rendimiento.sql',
  'supabase/migrations/20261103_modo_demo.sql',
  'supabase/migrations/20261104_personal_por_refaccionaria.sql',
  'supabase/migrations/20261105_administracion_personal.sql',
  'supabase/migrations/20261105_bandeja_pedidos_negocio.sql',
  'supabase/migrations/20261106_comisiones.sql',
  'supabase/migrations/20261106_reservas_y_estados.sql',
].map(p => path.join(RAIZ, p));
const usuarios = {
  cliente: '00000000-0000-0000-0000-00000000000a',
  ajeno: '00000000-0000-0000-0000-00000000000b',
  empleado: '00000000-0000-0000-0000-000000000001',
  empleadoB: '00000000-0000-0000-0000-000000000002',
  admin: '00000000-0000-0000-0000-000000000003',
  superadmin: '00000000-0000-0000-0000-000000000006',
};
const como = nombre => nombre === 'anon' ? { rol: 'anon' } : { rol: 'authenticated', usuario: usuarios[nombre] };
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL; define AUTOTECH_PG_BIN para ejecutarlas.';
let pg;
before(async () => { if (!omitir) pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS }); });
after(() => pg?.detener());
const prueba = (nombre, fn) => test(nombre, { skip: omitir }, fn);
function sql(consulta, nombre) {
  const r = pg.ejecutar(consulta, nombre ? como(nombre) : undefined);
  assert.ok(r.ok, r.mensaje);
  return r.salida;
}
const numero = consulta => Number(sql(consulta));
const json = (consulta, nombre) => JSON.parse(sql(consulta, nombre));
function rechaza(consulta, nombre, codigo = '42501') {
  sql(`DO $prueba$ BEGIN
    BEGIN EXECUTE $consulta$${consulta}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN RETURN; END;
    RAISE EXCEPTION 'La consulta debió fallar con SQLSTATE ${codigo}';
  END $prueba$;`, nombre);
}
beforeEach(() => {
  if (omitir) return;
  sql(`TRUNCATE public.refaccionarias, public.establecimientos_servicio, public.categorias,
      public.profiles, auth.users RESTART IDENTITY CASCADE;
    ${readFileSync(path.join(RAIZ, 'tests/sql/datos-checkout.sql'), 'utf8')}
    INSERT INTO auth.users(id, email) VALUES ${Object.entries(usuarios).filter(([n]) => !['cliente','ajeno'].includes(n))
      .map(([n,id]) => `('${id}','${n}@reservas.test')`).join(',')};
    INSERT INTO public.profiles(id, email, rol) VALUES ${Object.entries(usuarios).map(([n,id]) =>
      `('${id}','${n}@reservas.test','${n === 'superadmin' ? 'superadmin' : n === 'admin' ? 'admin_refaccionaria' : n.startsWith('empleado') ? 'empleado' : 'cliente'}')`).join(',')};
    INSERT INTO public.personal_refaccionaria(usuario_id, refaccionaria_id, rol_negocio) VALUES
      ('${usuarios.empleado}',1,'empleado'), ('${usuarios.empleadoB}',2,'empleado'), ('${usuarios.admin}',1,'admin');
    UPDATE public.configuracion_publica SET valor = 'false' WHERE clave = 'modo_demo';
    INSERT INTO public.configuracion_publica(clave,valor) VALUES ('reserva_horas','24')
      ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor;`);
});
const partida = (producto_id = 1, cantidad = 2, destino = { tipo: 'recoger_tienda' }) => ({ producto_id, cantidad, destino });
function checkout(partidas = [partida()], extra = {}) {
  return json(`SELECT public.checkout_crear_pedido($sol$${JSON.stringify({ partidas, ...extra })}$sol$::jsonb);`, 'cliente');
}
const suborden = pedido => numero(`SELECT min(id) FROM public.sub_ordenes_envio WHERE pedido_id = ${pedido} AND tipo_suborden = 'refacciones';`);
const estado = id => sql(`SELECT estado FROM public.sub_ordenes_envio WHERE id = ${id};`);
const cambiar = (id, nuevo, negocio = 'empleado', motivo = 'NULL') =>
  json(`SELECT public.negocio_cambiar_estado_suborden(${id}, '${nuevo}', ${motivo});`, negocio);
const codigo = (id, regenerar = false) => sql(`SELECT public.cliente_codigo_entrega(${id}, ${regenerar});`, 'cliente');
const entregar = (id, valor = codigo(id), negocio = 'empleado', cobro = false) =>
  json(`SELECT public.negocio_confirmar_entrega(${id}, '${valor}', ${cobro});`, negocio);
function prepararEntrega(id, negocio = 'empleado') {
  cambiar(id, 'Confirmada', negocio);
  const modalidad = sql(`SELECT modalidad_entrega FROM public.sub_ordenes_envio WHERE id = ${id};`);
  cambiar(id, modalidad === 'recoger_tienda' ? 'Lista para recoger' : 'En ruta', negocio);
}

function regla(alcance, tasa, opciones = {}) {
  const { linea = 'refacciones', categoria = 'NULL', negocio = 'NULL', establecimiento = 'NULL',
    desde = "now() - interval '1 hour'", hasta = 'NULL' } = opciones;
  return numeroComo(`SELECT public.admin_crear_regla_comision('${linea}','${alcance}',${tasa},
    ${categoria},${negocio},${establecimiento},${desde},${hasta},'Prueba');`, 'superadmin');
}
const numeroComo = (consulta, actor) => Number(sql(consulta, actor));
const ledger = id => json(`SELECT to_jsonb(l) FROM public.comisiones_ledger l WHERE sub_orden_id = ${id};`);
function venta(partidas = [partida()], negocio = 'empleado') {
  const id = suborden(checkout(partidas).pedido_id);
  prepararEntrega(id, negocio);
  entregar(id, codigo(id), negocio);
  return ledger(id);
}

prueba('COM: sin semillas, solo se devenga en entrega y sin regla queda sin_tarifa', () => {
  assert.equal(numero('SELECT count(*) FROM public.comisiones_reglas;'), 0);
  for (const destino of ['Pendiente','Rechazada','Cancelada','Expirada']) {
    const id = suborden(checkout([partida(1, 1)]).pedido_id);
    if (destino === 'Rechazada') cambiar(id, destino, 'empleado', "'No disponible'");
    if (destino === 'Cancelada') sql(`SELECT public.cliente_cancelar_suborden(${id});`, 'cliente');
    if (destino === 'Expirada') {
      sql(`UPDATE public.sub_ordenes_envio SET expira_en = now() - interval '1 second' WHERE id = ${id};`);
      sql('SELECT public.liberar_reservas_vencidas();');
    }
    assert.equal(numero('SELECT count(*) FROM public.comisiones_ledger;'), 0);
  }
  const l = venta([partida(1, 1)]);
  assert.equal(l.estado, 'sin_tarifa');
  assert.equal(l.base_calculo, 450);
  assert.equal(l.tasa, null);
  assert.equal(l.importe, null);
  assert.equal(l.regla_id, null);
  sql(`SELECT privado.devengar_comision_suborden(${l.sub_orden_id});`);
  assert.equal(numero('SELECT count(*) FROM public.comisiones_ledger;'), 1, 'el devengo es idempotente');
  const pendiente = suborden(checkout([partida(1, 1)]).pedido_id);
  rechaza(`SELECT privado.devengar_comision_suborden(${pendiente});`, undefined, '22023');
});

prueba('COM: precedencia, vigencia y desactivación, base sin IVA ni envío y redondeo', () => {
  const global = regla('global', 0.03123);
  const categoria = regla('categoria', 0.04234, { categoria: 1 });
  const negocio = regla('negocio', 0.05345, { negocio: 1 });
  const convenio = regla('convenio', 0.06456, { negocio: 1 });
  regla('convenio', 0.9, { negocio: 1, desde: "now() + interval '1 day'" });
  regla('convenio', 0.8, { negocio: 1, desde: "now() - interval '2 days'", hasta: "now() - interval '1 day'" });
  regla('global', 0.99, { linea: 'servicios' });
  sql('UPDATE public.productos SET precio_venta_publico = 123.45 WHERE id = 1;');
  for (const [id, tasa, importe] of [[convenio, 0.06456, 7.97], [negocio, 0.05345, 6.60], [categoria, 0.04234, 5.23], [global, 0.03123, 3.86]]) {
    const l = venta([partida(1, 1, { tipo: 'direccion_guardada', direccion_id: 1 })]);
    assert.equal(l.regla_id, id);
    assert.equal(l.tasa, tasa);
    assert.equal(l.base_calculo, 123.45);
    assert.equal(l.importe, importe);
    assert.equal(l.estado, 'devengada');
    assert.ok(numero(`SELECT total FROM public.pedidos WHERE id = ${l.pedido_id};`) > l.base_calculo);
    sql(`SELECT public.admin_desactivar_regla_comision(${id});`, 'superadmin');
  }
  assert.equal(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion = 'desactivar_regla_comision';"), 4);
});

prueba('COM: categoría exige todos los productos iguales; empate usa regla vigente más reciente', () => {
  const global = regla('global', 0.01);
  const categoria = regla('categoria', 0.02, { categoria: 1 });
  sql(`INSERT INTO public.categorias(id,nombre) VALUES (2,'Otra');
    INSERT INTO public.productos(id,refaccionaria_id,sku,nombre,categoria_id,precio_venta_publico,stock_actual)
      VALUES (10,1,'OTRA','Otra categoría',2,200,10);`);
  const mezcla = venta([partida(1, 1), partida(10, 1)]);
  assert.equal(mezcla.regla_id, global);
  assert.equal(mezcla.base_calculo, 650);
  const igual = venta([partida(1, 1), partida(1, 1)]);
  assert.equal(igual.regla_id, categoria);
  const reciente = regla('categoria', 0.03, { categoria: 1, desde: "now() - interval '1 minute'" });
  assert.equal(venta([partida(1, 1)]).regla_id, reciente);
});

prueba('COM: ajustes independientes, recálculo sin tarifa y transiciones auditadas', () => {
  const l = venta([partida(1, 1)]);
  rechaza(`SELECT public.admin_cambiar_estado_comision(${l.id}, 'devengada');`, 'superadmin', '22023');
  const ajuste = numeroComo(`SELECT public.admin_ajustar_comision(${l.id}, -10.25, 'Corrección comercial');`, 'superadmin');
  assert.ok(ajuste > 0);
  assert.equal(ledger(l.sub_orden_id).estado, 'sin_tarifa');
  assert.equal(ledger(l.sub_orden_id).tasa, null);
  rechaza(`SELECT public.admin_cambiar_estado_comision(${l.id}, 'devengada');`, 'superadmin', '22023');
  regla('global', 0.1);
  sql(`SELECT public.admin_recalcular_comision(${l.id});`, 'superadmin');
  assert.equal(ledger(l.sub_orden_id).estado, 'devengada');
  assert.equal(ledger(l.sub_orden_id).importe, 45);
  assert.equal(numero(`SELECT importe FROM public.comisiones_ajustes WHERE id = ${ajuste};`), -10.25);
  rechaza(`SELECT public.admin_cambiar_estado_comision(${l.id}, 'liquidada');`, 'superadmin', '22023');
  rechaza(`SELECT public.admin_recalcular_comision(${l.id});`, 'superadmin', '22023');
  sql(`SELECT public.admin_cambiar_estado_comision(${l.id}, 'facturada');`, 'superadmin');
  rechaza(`SELECT public.admin_cambiar_estado_comision(${l.id}, 'anulada');`, 'superadmin', '22023');
  sql(`SELECT public.admin_cambiar_estado_comision(${l.id}, 'liquidada');`, 'superadmin');
  for (const estado of ['devengada','facturada','anulada','liquidada', 'sin_tarifa'])
    rechaza(`SELECT public.admin_cambiar_estado_comision(${l.id}, '${estado}');`, 'superadmin', '22023');
  const acciones = json('SELECT jsonb_agg(accion ORDER BY id) FROM public.auditoria_administrativa;');
  assert.deepEqual(acciones, ['ajustar_comision','crear_regla_comision','recalcular_comision','cambiar_estado_comision','cambiar_estado_comision']);
  assert.equal(numero(`SELECT count(*) FROM public.auditoria_administrativa WHERE actor_id = '${usuarios.superadmin}' AND detalle <> '{}'::jsonb;`), 5);
  rechaza(`SELECT public.admin_ajustar_comision(${l.id}, 1, ' ');`, 'superadmin', '22023');
});

prueba('COM: anulación permitida solo desde sin_tarifa o devengada, recálculo sin regla no inventa tasa', () => {
  const sin = venta([partida(1, 1)]);
  sql(`SELECT public.admin_recalcular_comision(${sin.id});`, 'superadmin');
  assert.equal(ledger(sin.sub_orden_id).estado, 'sin_tarifa');
  assert.equal(ledger(sin.sub_orden_id).importe, null);
  sql(`SELECT public.admin_cambiar_estado_comision(${sin.id}, 'anulada');`, 'superadmin');
  regla('global', 0.1);
  const con = venta([partida(1, 1)]);
  sql(`SELECT public.admin_cambiar_estado_comision(${con.id}, 'anulada');`, 'superadmin');
  for (const l of [sin, con]) {
    assert.equal(ledger(l.sub_orden_id).estado, 'anulada');
    rechaza(`SELECT public.admin_cambiar_estado_comision(${l.id}, 'devengada');`, 'superadmin', '22023');
    rechaza(`SELECT public.admin_recalcular_comision(${l.id});`, 'superadmin', '22023');
  }
  assert.equal(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion = 'cambiar_estado_comision';"), 2);
});

prueba('COM: solo superadmin opera RPC; lectura ledger/ajustes por administrador del negocio; DML directo revocado', () => {
  const r = regla('global', 0.1);
  const a = venta([partida(1, 1)]);
  const b = venta([partida(2, 1)], 'empleadoB');
  for (const l of [a, b]) sql(`SELECT public.admin_ajustar_comision(${l.id}, 1, 'Redondeo');`, 'superadmin');
  assert.equal(sql('SELECT count(*) FROM public.comisiones_reglas;', 'admin'), '0');
  assert.equal(sql('SELECT count(*) FROM public.comisiones_reglas;', 'superadmin'), '1');
  assert.equal(sql('SELECT count(*) FROM public.comisiones_ledger;', 'superadmin'), '2');
  assert.equal(sql('SELECT sub_orden_id FROM public.comisiones_ledger;', 'admin'), String(a.sub_orden_id));
  assert.equal(sql('SELECT ledger_id FROM public.comisiones_ajustes;', 'admin'), String(a.id));
  for (const actor of ['empleado','empleadoB','cliente','ajeno']) {
    assert.equal(sql('SELECT count(*) FROM public.comisiones_ledger;', actor), '0');
    assert.equal(sql('SELECT count(*) FROM public.comisiones_ajustes;', actor), '0');
  }
  for (const actor of ['admin','empleado','cliente','anon']) {
    for (const consulta of [
      "SELECT public.admin_crear_regla_comision('refacciones','global',0.1);",
      `SELECT public.admin_desactivar_regla_comision(${r});`,
      `SELECT public.admin_ajustar_comision(${a.id}, 10, 'Sin permiso');`,
      `SELECT public.admin_cambiar_estado_comision(${a.id}, 'anulada');`,
      `SELECT public.admin_recalcular_comision(${a.id});`,
      `SELECT privado.devengar_comision_suborden(${a.sub_orden_id});`,
    ]) rechaza(consulta, actor);
  }
  for (const actor of ['admin','cliente','superadmin','anon'])
    for (const tabla of ['comisiones_reglas','comisiones_ledger','comisiones_ajustes'])
      for (const consulta of [`DELETE FROM public.${tabla};`, `UPDATE public.${tabla} SET id = id;`,
        `INSERT INTO public.${tabla}(id) VALUES (9999);`]) rechaza(consulta, actor);
  assert.equal(numero('SELECT count(*) FROM public.auditoria_administrativa;'), 3, 'rechazos sin auditorías de éxito');
});

prueba('COM: RPC valida coherencia, tasas, vigencia e identificadores con 22023', () => {
  const casos = [
    "'otra','global',0.1,NULL,NULL,NULL,now(),NULL,NULL",
    "'refacciones','global',-0.1,NULL,NULL,NULL,now(),NULL,NULL",
    "'refacciones','global',1.1,NULL,NULL,NULL,now(),NULL,NULL",
    "'refacciones','categoria',0.1,NULL,NULL,NULL,now(),NULL,NULL",
    "'refacciones','global',0.1,1,NULL,NULL,now(),NULL,NULL",
    "'refacciones','negocio',0.1,NULL,NULL,NULL,now(),NULL,NULL",
    "'refacciones','convenio',0.1,NULL,1,1,now(),NULL,NULL",
    "'refacciones','global',0.1,NULL,NULL,NULL,now(),now()-interval '1 day',NULL",
    "'refacciones','negocio',0.1,NULL,999,NULL,now(),NULL,NULL",
  ];
  for (const args of casos) rechaza(`SELECT public.admin_crear_regla_comision(${args});`, 'superadmin', '22023');
  rechaza('SELECT public.admin_desactivar_regla_comision(999);', 'superadmin', '22023');
  rechaza("SELECT public.admin_ajustar_comision(999, 1, 'No existe');", 'superadmin', '22023');
  rechaza('SELECT public.admin_recalcular_comision(999);', 'superadmin', '22023');
  assert.equal(numero('SELECT count(*) FROM public.comisiones_reglas;'), 0);
  assert.equal(numero('SELECT count(*) FROM public.auditoria_administrativa;'), 0);
});
