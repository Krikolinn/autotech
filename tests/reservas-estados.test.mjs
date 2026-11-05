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

prueba('RES: checkout reserva por item, conserva físico e idempotencia sin salida_venta', () => {
  const partidas = [partida(), partida(1, 1, { tipo: 'direccion_guardada', direccion_id: 1 }), partida(2, 1)];
  const clave_idempotencia = 'aaaaaaaa-0000-4000-8000-000000000001';
  const r = checkout(partidas, { clave_idempotencia });
  const repetido = checkout(partidas, { clave_idempotencia });
  assert.equal(repetido.pedido_id, r.pedido_id);
  assert.equal(repetido.repetido, true);
  assert.equal(sql('SELECT stock || \':\' || stock_actual || \':\' || stock_reservado FROM public.productos WHERE id = 1;'), '2:2:3');
  assert.equal(numero('SELECT stock + stock_reservado FROM public.productos WHERE id = 1;'), 5);
  assert.equal(numero("SELECT count(*) FROM public.reservas_stock WHERE estado = 'activa';"), 3);
  assert.equal(numero('SELECT sum(cantidad) FROM public.reservas_stock;'), 4);
  assert.equal(numero("SELECT count(*) FROM public.movimientos_inventario WHERE tipo_movimiento = 'salida_venta';"), 0);
  assert.equal(numero(`SELECT count(*) FROM public.reservas_stock r JOIN public.sub_ordenes_envio s ON s.id = r.sub_orden_id
    WHERE r.expira_en = s.expira_en AND r.expira_en = r.creada_en + interval '24 hours' AND s.estado = 'Pendiente';`), 3);
  assert.equal(numero("SELECT count(*) FROM public.historial_estados_suborden WHERE estado_anterior IS NULL AND estado_nuevo = 'Pendiente';"), 3);
  assert.equal(numero('SELECT count(*) FROM public.comisiones_ledger;'), 0);
});

prueba('RES: rechazo, cancelación y expiración restituyen exactamente y registran historial', () => {
  for (const cierre of ['Rechazada', 'Cancelada', 'Expirada']) {
    const id = suborden(checkout().pedido_id);
    if (cierre === 'Rechazada') {
      rechaza(`SELECT public.negocio_cambiar_estado_suborden(${id}, 'Rechazada', ' ');`, 'empleado', '22023');
      cambiar(id, cierre, 'empleado', "'Sin disponibilidad'");
    } else if (cierre === 'Cancelada') {
      cambiar(id, 'Confirmada');
      sql(`SELECT public.cliente_cancelar_suborden(${id}, 'Cambio de planes');`, 'cliente');
    } else {
      sql(`UPDATE public.sub_ordenes_envio SET expira_en = now() - interval '1 second' WHERE id = ${id};`);
      assert.equal(sql('SELECT public.liberar_reservas_vencidas();', 'superadmin'), '1');
      assert.equal(sql('SELECT public.liberar_reservas_vencidas();'), '0');
    }
    assert.equal(estado(id), cierre);
    assert.equal(sql('SELECT stock || \':\' || stock_reservado FROM public.productos WHERE id = 1;'), '5:0');
    assert.equal(numero(`SELECT count(*) FROM public.reservas_stock WHERE sub_orden_id = ${id}
      AND estado = 'liberada' AND cerrada_en IS NOT NULL AND motivo_cierre IS NOT NULL;`), 1);
    assert.equal(numero(`SELECT count(*) FROM public.historial_estados_suborden WHERE sub_orden_id = ${id} AND estado_nuevo = '${cierre}';`), 1);
    rechaza(`SELECT public.cliente_cancelar_suborden(${id});`, 'cliente', '22023');
    assert.equal(numero('SELECT count(*) FROM public.comisiones_ledger;'), 0);
  }
});

prueba('RES: transiciones y modalidades inválidas no producen efectos', () => {
  const id = suborden(checkout([partida(1, 1, { tipo: 'direccion_guardada', direccion_id: 1 })]).pedido_id);
  rechaza(`SELECT public.negocio_cambiar_estado_suborden(${id}, 'Entregada');`, 'empleado', '22023');
  rechaza(`SELECT public.negocio_confirmar_entrega(${id}, '000000', false);`, 'empleado', '22023');
  rechaza(`SELECT public.cliente_codigo_entrega(${id});`, 'cliente', '22023');
  cambiar(id, 'Confirmada');
  rechaza(`SELECT public.negocio_cambiar_estado_suborden(${id}, 'Lista para recoger');`, 'empleado', '22023');
  cambiar(id, 'En ruta');
  rechaza(`SELECT public.cliente_cancelar_suborden(${id});`, 'cliente', '22023');
  entregar(id);
  rechaza(`SELECT public.cliente_cancelar_suborden(${id});`, 'cliente', '22023');
  rechaza(`SELECT public.negocio_cambiar_estado_suborden(${id}, 'Confirmada');`, 'empleado', '22023');
  const recogida = suborden(checkout([partida(1, 1)]).pedido_id);
  cambiar(recogida, 'Confirmada');
  rechaza(`SELECT public.negocio_cambiar_estado_suborden(${recogida}, 'En ruta');`, 'empleado', '22023');
});

prueba('RES: aislamiento RPC, códigos privados y RLS de reservas e historial', () => {
  const id = suborden(checkout().pedido_id);
  for (const actor of ['empleadoB','ajeno','anon','cliente']) {
    rechaza(`SELECT public.negocio_cambiar_estado_suborden(${id}, 'Confirmada');`, actor);
    rechaza(`SELECT public.negocio_confirmar_entrega(${id}, '000000', false);`, actor);
  }
  for (const actor of ['empleado','empleadoB','ajeno','anon']) {
    rechaza(`SELECT public.cliente_codigo_entrega(${id});`, actor);
    rechaza(`SELECT public.cliente_cancelar_suborden(${id});`, actor);
  }
  for (const actor of ['cliente','empleado','superadmin','anon'])
    rechaza('SELECT codigo FROM public.codigos_entrega;', actor);
  for (const tabla of ['reservas_stock','historial_estados_suborden']) {
    for (const actor of ['cliente','empleado','superadmin']) assert.equal(Number(sql(`SELECT count(*) FROM public.${tabla};`, actor)), 1);
    for (const actor of ['ajeno','empleadoB']) assert.equal(sql(`SELECT count(*) FROM public.${tabla};`, actor), '0');
    rechaza(`DELETE FROM public.${tabla};`, 'superadmin');
  }
  for (const actor of ['cliente','empleado','anon']) rechaza('SELECT public.liberar_reservas_vencidas();', actor);
  rechaza('SELECT public.liberar_reservas_vencidas();', 'sinSesion');
});

prueba('RES: cinco intentos bloquean, regeneración habilita, entrega consume sin descontar disponible', () => {
  const id = suborden(checkout().pedido_id);
  prepararEntrega(id);
  const original = codigo(id);
  assert.match(original, /^\d{6}$/);
  for (let n = 1; n <= 5; n++) {
    const fallo = entregar(id, 'incorrecto');
    assert.deepEqual(fallo, { ok: false, intentos_restantes: 5 - n });
  }
  assert.deepEqual(entregar(id, original), { ok: false, intentos_restantes: 0 });
  assert.equal(estado(id), 'Lista para recoger');
  const nuevo = codigo(id, true);
  assert.match(nuevo, /^\d{6}$/);
  assert.notEqual(nuevo, original);
  assert.equal(numero(`SELECT count(*) FROM public.historial_estados_suborden WHERE sub_orden_id = ${id} AND motivo = 'código regenerado';`), 1);
  assert.equal(entregar(id, nuevo).ok, true);
  assert.equal(estado(id), 'Entregada');
  assert.equal(sql('SELECT stock || \':\' || stock_actual || \':\' || stock_reservado FROM public.productos WHERE id = 1;'), '3:3:0');
  assert.equal(sql(`SELECT estado FROM public.reservas_stock WHERE sub_orden_id = ${id};`), 'consumida');
  assert.equal(numero("SELECT sum(cantidad) FROM public.movimientos_inventario WHERE tipo_movimiento = 'salida_venta';"), 2);
  assert.equal(sql(`SELECT entregada_en IS NOT NULL AND NOT cobro_reportado FROM public.sub_ordenes_envio WHERE id = ${id};`), 't');
  assert.equal(sql(`SELECT usado_en IS NOT NULL FROM public.codigos_entrega WHERE sub_orden_id = ${id};`), 't');
  rechaza(`SELECT public.negocio_confirmar_entrega(${id}, '${nuevo}', true);`, 'empleado', '22023');
  rechaza(`SELECT public.cliente_codigo_entrega(${id}, true);`, 'cliente', '22023');
  assert.equal(numero('SELECT count(*) FROM public.movimientos_inventario;'), 1);
  const bandeja = json('SELECT public.negocio_bandeja_pedidos(1);', 'empleado')[0];
  assert.equal(bandeja.cobro_reportado, false);
  assert.ok(bandeja.entregada_en);
  assert.ok(bandeja.expira_en);
  assert.deepEqual(bandeja.transiciones_permitidas, []);
  assert.equal(Object.hasOwn(bandeja, 'codigo'), false);
  assert.equal(JSON.stringify(bandeja).includes(nuevo), false);
});

prueba('RES: multidestino independiente, agregado ignora servicios y cierra con o sin entregas', () => {
  const pedido = checkout([partida(1, 1), partida(2, 1)], {
    servicios: [{ tipo: 'vulcanizadora_movil', establecimiento_id: 4, destino: { tipo: 'gps', lat: 25.68, lng: -100.32 } }],
  }).pedido_id;
  const ids = json(`SELECT jsonb_agg(id ORDER BY refaccionaria_id) FROM public.sub_ordenes_envio WHERE pedido_id = ${pedido} AND tipo_suborden = 'refacciones';`);
  prepararEntrega(ids[0]);
  assert.equal(estado(ids[1]), 'Pendiente');
  assert.equal(sql(`SELECT estado FROM public.pedidos WHERE id = ${pedido};`), 'En proceso');
  entregar(ids[0]);
  sql(`SELECT public.cliente_cancelar_suborden(${ids[1]});`, 'cliente');
  assert.equal(sql(`SELECT estado FROM public.pedidos WHERE id = ${pedido};`), 'Completado');
  const p2 = checkout([partida(1, 1), partida(2, 1)]).pedido_id;
  const ids2 = json(`SELECT jsonb_agg(id ORDER BY id) FROM public.sub_ordenes_envio WHERE pedido_id = ${p2};`);
  cambiar(ids2[0], 'Rechazada', 'empleado', "'Sin proveedor'");
  assert.equal(sql(`SELECT estado FROM public.pedidos WHERE id = ${p2};`), 'Pendiente');
  sql(`SELECT public.cliente_cancelar_suborden(${ids2[1]});`, 'cliente');
  assert.equal(sql(`SELECT estado FROM public.pedidos WHERE id = ${p2};`), 'Cancelado');
});

prueba('RES: reserva vencida no confirma y la liberación persiste; confirmadas no vencen', () => {
  const id = suborden(checkout().pedido_id);
  sql(`UPDATE public.sub_ordenes_envio SET expira_en = now() - interval '1 second' WHERE id = ${id};`);
  assert.deepEqual(cambiar(id, 'Confirmada'), { ok: false, estado: 'Expirada' });
  assert.equal(estado(id), 'Expirada');
  assert.equal(sql('SELECT stock || \':\' || stock_reservado FROM public.productos WHERE id = 1;'), '5:0');
  assert.equal(numero('SELECT count(*) FROM public.codigos_entrega;'), 0);
  const confirmada = suborden(checkout().pedido_id);
  cambiar(confirmada, 'Confirmada');
  sql(`UPDATE public.sub_ordenes_envio SET expira_en = now() - interval '1 day' WHERE id = ${confirmada};`);
  assert.equal(sql('SELECT public.liberar_reservas_vencidas();'), '0');
  assert.equal(estado(confirmada), 'Confirmada');
});

prueba('RES: ventana configurable con respaldo a 24 ante ausencia o valor no numérico', () => {
  for (const valor of [null, '"no numérico"', '0', '-1', '2']) {
    if (valor === null) sql("DELETE FROM public.configuracion_publica WHERE clave = 'reserva_horas';");
    else sql(`INSERT INTO public.configuracion_publica(clave,valor) VALUES ('reserva_horas','${valor}'::jsonb)
      ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor;`);
    const id = suborden(checkout([partida(1, 1)]).pedido_id);
    assert.equal(numero(`SELECT extract(epoch FROM (expira_en - creada_en))/3600 FROM public.reservas_stock WHERE sub_orden_id = ${id};`), valor === '2' ? 2 : 24);
    sql(`SELECT public.cliente_cancelar_suborden(${id});`, 'cliente');
  }
});

prueba('RES: cancelaciones simultáneas de hermanos conservan stock y estado agregado', async () => {
  const pedido = checkout([partida(1, 1), partida(1, 1, { tipo: 'direccion_guardada', direccion_id: 1 })]).pedido_id;
  const ids = json(`SELECT jsonb_agg(id ORDER BY id) FROM public.sub_ordenes_envio WHERE pedido_id = ${pedido};`);
  const resultados = await Promise.all(ids.map(id => pg.ejecutarAsync(`SELECT public.cliente_cancelar_suborden(${id});`, como('cliente'))));
  for (const r of resultados) assert.ok(r.ok, r.mensaje);
  assert.equal(sql(`SELECT estado FROM public.pedidos WHERE id = ${pedido};`), 'Cancelado');
  assert.equal(sql('SELECT stock || \':\' || stock_reservado FROM public.productos WHERE id = 1;'), '5:0');
});

prueba('RES: fallo al devengar revierte entrega, código, consumo y movimiento juntos', () => {
  const id = suborden(checkout().pedido_id);
  prepararEntrega(id);
  const valor = codigo(id);
  sql(`CREATE FUNCTION public.falla_devengo_prueba() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'fallo_devengo_prueba'; END; $$;
    CREATE TRIGGER falla_devengo_prueba BEFORE INSERT ON public.comisiones_ledger
      FOR EACH ROW EXECUTE FUNCTION public.falla_devengo_prueba();`);
  try {
    const r = pg.ejecutar(`SELECT public.negocio_confirmar_entrega(${id}, '${valor}', true);`, como('empleado'));
    assert.equal(r.ok, false);
    assert.equal(r.codigo, 'fallo_devengo_prueba');
    assert.equal(estado(id), 'Lista para recoger');
    assert.equal(sql(`SELECT usado_en IS NULL FROM public.codigos_entrega WHERE sub_orden_id = ${id};`), 't');
    assert.equal(sql(`SELECT estado FROM public.reservas_stock WHERE sub_orden_id = ${id};`), 'activa');
    assert.equal(numero('SELECT stock_reservado FROM public.productos WHERE id = 1;'), 2);
    assert.equal(numero('SELECT count(*) FROM public.movimientos_inventario;'), 0);
    assert.equal(sql(`SELECT entregada_en IS NULL AND NOT cobro_reportado FROM public.sub_ordenes_envio WHERE id = ${id};`), 't');
  } finally {
    sql('DROP TRIGGER falla_devengo_prueba ON public.comisiones_ledger; DROP FUNCTION public.falla_devengo_prueba();');
  }
  assert.equal(entregar(id, valor).ok, true);
});
