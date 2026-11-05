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
  'tests/sql/pg-cron-shim.sql',
  'supabase/migrations/20261107_vencimientos_y_limites.sql',
].map(p => path.join(RAIZ, p));
const MIGRACION = readFileSync(path.join(RAIZ, 'supabase/migrations/20261107_vencimientos_y_limites.sql'), 'utf8');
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
    UPDATE public.refaccionarias SET abierto_24h = false;
    UPDATE public.productos SET stock = 200, stock_actual = 200;
    INSERT INTO public.configuracion_publica(clave,valor) VALUES
      ('respuesta_minutos','30'), ('recogida_horas_default','24'), ('recogida_horas_max','72'),
      ('max_pedidos_abiertos_usuario','3'), ('max_pedidos_por_hora_usuario','5'),
      ('max_unidades_por_producto','10'), ('zona_horaria','"America/Monterrey"')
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
const cancelar = id => sql(`SELECT public.cliente_cancelar_suborden(${id});`, 'cliente');
const vencer = id => sql(`UPDATE public.sub_ordenes_envio SET expira_en = now() - interval '1 second' WHERE id = ${id};`);
const liberar = () => numero('SELECT public.liberar_reservas_vencidas();');
const configurar = (clave, valor) => sql(`INSERT INTO public.configuracion_publica(clave,valor)
  VALUES ('${clave}', $valor$${JSON.stringify(valor)}$valor$::jsonb)
  ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor;`);
function confirmar(id, plazo = 'NULL') {
  return json(`SELECT public.negocio_cambiar_estado_suborden(${id}, 'Confirmada', NULL, ${plazo});`, 'empleado');
}
const solicitudSQL = (partidas = [partida(1, 1)], extra = {}) =>
  `SELECT public.checkout_crear_pedido($sol$${JSON.stringify({ partidas, ...extra })}$sol$::jsonb);`;
function limite(partidas, extra = {}) {
  const r = pg.ejecutar(solicitudSQL(partidas, extra), como('cliente'));
  assert.equal(r.ok, false);
  assert.match(r.mensaje, /limite_pedidos/);
}
const stock = () => sql("SELECT stock || ':' || stock_actual || ':' || stock_reservado FROM public.productos WHERE id = 1;");
function horario(id = 1) {
  sql(`INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra)
    SELECT ${id}, d, '09:00'::time, '17:00'::time FROM generate_series(1,5) d;`);
}
function respuesta(desde, esperado, id = 1) {
  assert.equal(sql(`SELECT privado.vencimiento_respuesta(${id}, '${desde}'::timestamptz) = '${esperado}'::timestamptz;`), 't');
}

prueba('RES-5: minutos hábiles, cierre, domingo, 24h y sin horario estructurado', () => {
  horario();
  respuesta('2026-11-02 10:00 America/Monterrey', '2026-11-02 10:30 America/Monterrey');
  respuesta('2026-11-02 16:50 America/Monterrey', '2026-11-03 09:20 America/Monterrey');
  respuesta('2026-11-01 12:00 America/Monterrey', '2026-11-02 09:30 America/Monterrey');
  respuesta('2026-11-02 08:00 America/Monterrey', '2026-11-02 09:30 America/Monterrey');
  sql('UPDATE public.refaccionarias SET abierto_24h = true WHERE id = 1;');
  respuesta('2026-11-01 23:50 America/Monterrey', '2026-11-02 00:20 America/Monterrey');
  respuesta('2026-11-01 23:50 America/Monterrey', '2026-11-02 00:20 America/Monterrey', 2);
});

prueba('RES-5: zona configurada, tramos partidos/solapados y búsqueda acotada', () => {
  configurar('zona_horaria', 'Pacific/Kiritimati');
  horario();
  respuesta('2026-11-02 02:50+00', '2026-11-02 19:20+00'); // lunes 16:50 local → martes 09:20
  sql(`DELETE FROM public.horarios_refaccionaria;
    INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra) VALUES
    (1,1,'09:00','09:10'), (1,1,'09:05','09:15'), (1,1,'10:00','11:00');`);
  respuesta('2026-11-02 09:00 Pacific/Kiritimati', '2026-11-02 10:15 Pacific/Kiritimati');
  configurar('respuesta_minutos', 100000); // no alcanza en 14 días: respaldo corrido
  assert.equal(sql(`SELECT privado.vencimiento_respuesta(1, '2026-11-02 00:00Z') =
    '2026-11-02 00:00Z'::timestamptz + interval '100000 minutes';`), 't');
});

prueba('RES-5: configuración ausente o inválida usa respaldo, valores válidos se respetan', () => {
  for (const valor of [null, 0, -1, 'inválido', 1.5, {}, '99999999999999999999']) {
    configurar('respuesta_minutos', valor);
    assert.equal(numero("SELECT privado.config_entero('respuesta_minutos', 30);"), 30);
  }
  sql("DELETE FROM public.configuracion_publica WHERE clave = 'respuesta_minutos';");
  assert.equal(numero("SELECT privado.config_entero('respuesta_minutos', 30);"), 30);
  configurar('respuesta_minutos', '45');
  assert.equal(numero("SELECT privado.config_entero('respuesta_minutos', 30);"), 45);
  for (const valor of ['No/Existe', '', 10, null]) {
    configurar('zona_horaria', valor);
    assert.equal(sql("SELECT privado.config_texto('zona_horaria', 'America/Monterrey');"), 'America/Monterrey');
  }
});

prueba('RES-5: checkout multidestino usa el horario de cada negocio y lo copia a reservas', () => {
  sql(`INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra)
    SELECT 1,d,'09:00'::time,'09:10'::time FROM generate_series(0,6) d;
    UPDATE public.refaccionarias SET abierto_24h = true WHERE id = 2;`);
  checkout([partida(1, 1), partida(2, 1)]);
  assert.equal(sql(`SELECT bool_and(s.expira_en = privado.vencimiento_respuesta(s.refaccionaria_id, r.creada_en)
    AND r.expira_en = s.expira_en) FROM public.sub_ordenes_envio s
    JOIN public.reservas_stock r ON r.sub_orden_id = s.id;`), 't');
  assert.equal(numero('SELECT count(DISTINCT expira_en) FROM public.sub_ordenes_envio;'), 2);
});

prueba('RES-5: confirmación predeterminada, explícita, acotada; En ruta elimina ambos plazos', () => {
  const id = suborden(checkout([partida(1, 1)]).pedido_id);
  assert.equal(confirmar(id).ok, true);
  assert.equal(sql(`SELECT s.expira_en = h.ocurrido_en + interval '24 hours' AND r.expira_en = s.expira_en
    FROM public.sub_ordenes_envio s JOIN public.historial_estados_suborden h ON h.sub_orden_id = s.id
    JOIN public.reservas_stock r ON r.sub_orden_id = s.id WHERE s.id = ${id} AND h.estado_nuevo = 'Confirmada';`), 't');
  cancelar(id);
  const otro = suborden(checkout([partida(1, 1, { tipo: 'direccion_guardada', direccion_id: 1 })]).pedido_id);
  for (const plazo of ["now() + interval '73 hours'", "now() - interval '1 second'", "'infinity'::timestamptz"]) {
    rechaza(`SELECT public.negocio_cambiar_estado_suborden(${otro}, 'Confirmada', NULL, ${plazo});`, 'empleado', '22023');
    assert.equal(estado(otro), 'Pendiente');
    assert.equal(numero(`SELECT count(*) FROM public.codigos_entrega WHERE sub_orden_id = ${otro};`), 0);
  }
  const plazo = new Date(Date.now() + 2 * 3600000).toISOString();
  confirmar(otro, `'${plazo}'::timestamptz`);
  assert.equal(sql(`SELECT expira_en = '${plazo}'::timestamptz FROM public.sub_ordenes_envio WHERE id = ${otro};`), 't');
  assert.equal(sql(`SELECT r.expira_en = s.expira_en FROM public.reservas_stock r
    JOIN public.sub_ordenes_envio s ON s.id = r.sub_orden_id WHERE s.id = ${otro};`), 't');
  cambiar(otro, 'En ruta');
  assert.equal(sql(`SELECT s.expira_en IS NULL AND r.expira_en IS NULL FROM public.sub_ordenes_envio s
    JOIN public.reservas_stock r ON r.sub_orden_id = s.id WHERE s.id = ${otro};`), 't');
  const acotado = suborden(checkout([partida(1, 1)]).pedido_id);
  configurar('recogida_horas_default', 24);
  configurar('recogida_horas_max', 2);
  confirmar(acotado);
  assert.equal(sql(`SELECT s.expira_en = h.ocurrido_en + interval '2 hours' FROM public.sub_ordenes_envio s
    JOIN public.historial_estados_suborden h ON h.sub_orden_id = s.id
    WHERE s.id = ${acotado} AND h.estado_nuevo = 'Confirmada';`), 't');
});

prueba('RES-5: vencimiento de respuesta y recogida; ignora ruta/terminales, ejecución idempotente', () => {
  configurar('max_pedidos_abiertos_usuario', 20);
  configurar('max_pedidos_por_hora_usuario', 20);
  const ids = Array.from({ length: 6 }, (_, i) => suborden(checkout([
    partida(1, 1, i === 3 ? { tipo: 'direccion_guardada', direccion_id: 1 } : { tipo: 'recoger_tienda' }),
  ]).pedido_id));
  confirmar(ids[1]);
  confirmar(ids[2]); cambiar(ids[2], 'Lista para recoger');
  confirmar(ids[3]); cambiar(ids[3], 'En ruta');
  cancelar(ids[4]);
  confirmar(ids[5]); cambiar(ids[5], 'Lista para recoger');
  const codigo = sql(`SELECT public.cliente_codigo_entrega(${ids[5]});`, 'cliente');
  sql(`SELECT public.negocio_confirmar_entrega(${ids[5]}, '${codigo}', false);`, 'empleado');
  sql(`UPDATE public.sub_ordenes_envio SET expira_en = now() - interval '1 second' WHERE id IN (${ids.join(',')});`);
  assert.equal(liberar(), 3);
  assert.equal(liberar(), 0);
  assert.deepEqual(ids.map(estado), ['Expirada', 'Expirada', 'Expirada', 'En ruta', 'Cancelada', 'Entregada']);
  assert.equal(stock(), '198:198:1'); // una entregada, una en ruta
  assert.equal(sql(`SELECT motivo_cierre FROM public.sub_ordenes_envio WHERE id = ${ids[0]};`), 'Sin respuesta del negocio');
  for (const id of ids.slice(1, 3)) {
    assert.equal(sql(`SELECT motivo_cierre FROM public.sub_ordenes_envio WHERE id = ${id};`), 'No se recogió a tiempo');
  }
  assert.equal(numero("SELECT count(*) FROM public.reservas_stock WHERE estado = 'liberada';"), 4);
  assert.equal(numero("SELECT count(*) FROM public.historial_estados_suborden WHERE estado_nuevo = 'Expirada';"), 3);
});

prueba('RES-5: solo un vencimiento habilita Expirada; el negocio no puede solicitarla', () => {
  const id = suborden(checkout([partida(1, 1)]).pedido_id);
  confirmar(id);
  rechaza(`SELECT privado.cambiar_estado_suborden(${id}, 'Expirada', 'manual');`, undefined, '22023');
  rechaza(`SELECT public.negocio_cambiar_estado_suborden(${id}, 'Expirada');`, 'empleado', '22023');
  cambiar(id, 'Lista para recoger');
  rechaza(`SELECT privado.cambiar_estado_suborden(${id}, 'Expirada', 'manual');`, undefined, '22023');
  assert.equal(estado(id), 'Lista para recoger');
  assert.equal(stock(), '199:199:1');
});

prueba('RES-5: cancelar/expirar en ambos órdenes restituyen stock una sola vez', () => {
  for (const primero of ['cancelar', 'expirar']) {
    const id = suborden(checkout([partida(1, 1)]).pedido_id);
    vencer(id);
    if (primero === 'cancelar') {
      cancelar(id);
      assert.equal(liberar(), 0);
    } else {
      assert.equal(liberar(), 1);
      rechaza(`SELECT public.cliente_cancelar_suborden(${id});`, 'cliente', '22023');
    }
    assert.equal(stock(), '200:200:0');
    assert.equal(numero(`SELECT count(*) FROM public.reservas_stock WHERE sub_orden_id = ${id} AND estado = 'liberada';`), 1);
    assert.equal(numero(`SELECT count(*) FROM public.historial_estados_suborden WHERE sub_orden_id = ${id}
      AND estado_nuevo IN ('Cancelada','Expirada');`), 1);
  }
});

prueba('RES-5: cancelación y expiración concurrentes tienen una sola liberación', async () => {
  const id = suborden(checkout([partida(1, 2)]).pedido_id);
  vencer(id);
  const [cancelacion, expiracion] = await Promise.all([
    pg.ejecutarAsync(`SELECT public.cliente_cancelar_suborden(${id});`, como('cliente')),
    pg.ejecutarAsync('SELECT public.liberar_reservas_vencidas();'),
  ]);
  assert.ok(expiracion.ok, expiracion.mensaje);
  if (!cancelacion.ok) assert.match(cancelacion.mensaje, /ya no se puede cancelar/);
  assert.ok(['Cancelada', 'Expirada'].includes(estado(id)));
  assert.equal(stock(), '200:200:0');
  assert.equal(numero(`SELECT count(*) FROM public.reservas_stock WHERE sub_orden_id = ${id} AND estado = 'liberada';`), 1);
  assert.equal(numero(`SELECT count(*) FROM public.historial_estados_suborden WHERE sub_orden_id = ${id}
    AND estado_nuevo IN ('Cancelada','Expirada');`), 1);
  assert.equal(liberar(), 0);
});

prueba('RES-5: cuarto pedido abierto rechazado; idempotencia y cupo tras cancelar', () => {
  const clave_idempotencia = 'aaaaaaaa-0000-4000-8000-000000000005';
  const primero = checkout([partida(1, 1)], { clave_idempotencia });
  // Los tres estados cuentan como abiertos; un pedido multidestino cuenta una sola vez.
  const segundo = checkout([partida(1, 1), partida(2, 1)]);
  const segundoId = suborden(segundo.pedido_id);
  confirmar(segundoId);
  cambiar(segundoId, 'Lista para recoger');
  const tercero = checkout([partida(1, 1, { tipo: 'direccion_guardada', direccion_id: 1 })]);
  confirmar(suborden(tercero.pedido_id)); cambiar(suborden(tercero.pedido_id), 'En ruta');
  limite([partida(1, 1)]);
  assert.equal(checkout([partida(1, 1)], { clave_idempotencia }).pedido_id, primero.pedido_id);
  assert.equal(numero('SELECT count(*) FROM public.pedidos;'), 3);
  cancelar(suborden(primero.pedido_id));
  assert.ok(checkout([partida(1, 1)]).pedido_id);
});

prueba('RES-5: sexto por hora rechazado, sin contar reintentos idempotentes', () => {
  const clave_idempotencia = 'aaaaaaaa-0000-4000-8000-000000000006';
  let primero;
  for (let i = 0; i < 5; i++) {
    const pedido = checkout([partida(1, 1)], i === 0 ? { clave_idempotencia } : {});
    primero ??= pedido;
    cancelar(suborden(pedido.pedido_id));
  }
  limite([partida(1, 1)]);
  assert.equal(checkout([partida(1, 1)], { clave_idempotencia }).pedido_id, primero.pedido_id);
  assert.equal(numero('SELECT count(*) FROM public.pedidos;'), 5);
  sql("UPDATE public.pedidos SET created_at = now() - interval '2 hours';");
  assert.ok(checkout([partida(1, 1)]).pedido_id);
});

prueba('RES-5: 11 unidades incluidas filas duplicadas/destinos se rechazan sin reservas', () => {
  limite([partida(1, 11)]);
  limite([partida(1, 6), partida(1, 5, { tipo: 'direccion_guardada', direccion_id: 1 })]);
  assert.equal(stock(), '200:200:0');
  assert.equal(numero('SELECT count(*) FROM public.pedidos;'), 0);
  assert.ok(checkout([partida(1, 10)]).pedido_id);
});

prueba('RES-5: checkouts concurrentes con claves distintas respetan el límite por usuario', async () => {
  checkout([partida(1, 1)]); checkout([partida(1, 1)]);
  const resultados = await Promise.all([1, 2].map(n => pg.ejecutarAsync(solicitudSQL([partida(1, 1)], {
    clave_idempotencia: `aaaaaaaa-0000-4000-8000-00000000001${n}`,
  }), como('cliente'))));
  assert.equal(resultados.filter(r => r.ok).length, 1);
  assert.match(resultados.find(r => !r.ok).mensaje, /limite_pedidos/);
  assert.equal(numero('SELECT count(*) FROM public.pedidos;'), 3);
  assert.equal(stock(), '197:197:3');
});

prueba('RES-5: pg_cron registra un único job y reaplicar la migración no lo duplica', () => {
  const comprobar = () => {
    assert.equal(numero("SELECT count(*) FROM cron.job WHERE jobname = 'autotech_liberar_reservas';"), 1);
    assert.deepEqual(json("SELECT jsonb_build_object('schedule', schedule, 'command', command) FROM cron.job WHERE jobname = 'autotech_liberar_reservas';"), {
      schedule: '*/5 * * * *', command: 'SELECT public.liberar_reservas_vencidas();',
    });
  };
  comprobar();
  const anterior = numero("SELECT jobid FROM cron.job WHERE jobname = 'autotech_liberar_reservas';");
  sql(MIGRACION);
  comprobar();
  assert.ok(numero("SELECT jobid FROM cron.job WHERE jobname = 'autotech_liberar_reservas';") > anterior);
});

prueba('RES-5: sin esquema cron la cadena completa no falla ni instala extensiones', async () => {
  const sinCron = await crearPostgresLocal({ binarios, archivos: ARCHIVOS.filter(p => !p.endsWith('pg-cron-shim.sql')) });
  try {
    const r = sinCron.ejecutar("SELECT count(*) FROM pg_namespace WHERE nspname = 'cron';");
    assert.ok(r.ok, r.mensaje);
    assert.equal(r.salida, '0');
    assert.match(MIGRACION, /RAISE NOTICE 'pg_cron no instalado/);
    assert.doesNotMatch(MIGRACION, /CREATE EXTENSION/i);
  } finally {
    sinCron.detener();
  }
});

prueba('RES-5: guardar horario requiere admin del negocio, valida formato y escribe auditoría', () => {
  const tramos = [{ dia_semana: 1, abre: '09:00', cierra: '13:00' }, { dia_semana: 1, abre: '15:00', cierra: '18:00' }];
  const guardar = valor => `SELECT public.negocio_guardar_horario(1, $tramos$${JSON.stringify(valor)}$tramos$::jsonb);`;
  for (const actor of ['empleado', 'empleadoB', 'ajeno', 'cliente', 'anon']) rechaza(guardar(tramos), actor);
  sql(guardar(tramos), 'admin');
  assert.equal(numero('SELECT count(*) FROM public.horarios_refaccionaria WHERE refaccionaria_id = 1;'), 2);
  assert.equal(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE refaccionaria_id = 1 AND accion = 'negocio_guardar_horario';"), 1);
  for (const valor of [null, {}, [null], [{ dia_semana: 7, abre: '09:00', cierra: '17:00' }],
    [{ dia_semana: 1, abre: '25:00', cierra: '26:00' }], [{ dia_semana: 1, abre: '17:00', cierra: '09:00' }],
    [{ dia_semana: 1, abre: '09:00' }], [tramos[0], { dia_semana: 1, abre: 'x', cierra: '17:00' }]]) {
    rechaza(guardar(valor), 'admin', '22023');
    assert.equal(numero('SELECT count(*) FROM public.horarios_refaccionaria WHERE refaccionaria_id = 1;'), 2);
  }
  assert.equal(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion = 'negocio_guardar_horario';"), 1);
  sql(guardar([tramos[0]]), 'admin');
  assert.equal(numero('SELECT count(*) FROM public.horarios_refaccionaria WHERE refaccionaria_id = 1;'), 1);
  assert.equal(sql('SELECT count(*) FROM public.horarios_refaccionaria;', 'anon'), '1');
  for (const actor of ['admin', 'superadmin', 'empleado']) {
    rechaza("INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra) VALUES (1,1,'09:00','17:00');", actor);
    rechaza('DELETE FROM public.horarios_refaccionaria;', actor);
  }
  sql(guardar([]), 'admin');
  assert.equal(numero('SELECT count(*) FROM public.horarios_refaccionaria;'), 0);
});

prueba('RES-5: bandeja distingue respuesta/recogida y oculta acciones vencidas', () => {
  const id = suborden(checkout([partida(1, 1)]).pedido_id);
  const bandeja = () => json('SELECT public.negocio_bandeja_pedidos(1);', 'empleado')[0];
  assert.equal(bandeja().vence_por, 'respuesta');
  assert.ok(bandeja().transiciones_permitidas.includes('Confirmada'));
  confirmar(id);
  assert.equal(bandeja().vence_por, 'recogida');
  assert.deepEqual(bandeja().transiciones_permitidas, ['Lista para recoger']);
  vencer(id);
  assert.deepEqual(bandeja().transiciones_permitidas, []);
  assert.equal(cambiar(id, 'Lista para recoger').estado, 'Expirada');
  assert.equal(bandeja().vence_por, null);
  const pendiente = suborden(checkout([partida(1, 1)]).pedido_id);
  vencer(pendiente);
  assert.deepEqual(bandeja().transiciones_permitidas, []);
  assert.deepEqual(confirmar(pendiente), { ok: false, estado: 'Expirada' });
  assert.equal(stock(), '200:200:0');
  const ruta = suborden(checkout([partida(1, 1, { tipo: 'direccion_guardada', direccion_id: 1 })]).pedido_id);
  confirmar(ruta); cambiar(ruta, 'En ruta');
  assert.equal(bandeja().vence_por, null);
  assert.equal(bandeja().expira_en, null);
});
