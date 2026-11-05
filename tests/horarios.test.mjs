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
  'supabase/migrations/20261109_horarios_negocio.sql',
].map(p => path.join(RAIZ, p));
const usuarios = {
  cliente: '00000000-0000-0000-0000-00000000000a',
  ajeno: '00000000-0000-0000-0000-00000000000b',
  empleado: '00000000-0000-0000-0000-000000000001',
  empleadoB: '00000000-0000-0000-0000-000000000002',
  admin: '00000000-0000-0000-0000-000000000003',
  adminB: '00000000-0000-0000-0000-000000000007',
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
      `('${id}','${n}@reservas.test','${n === 'superadmin' ? 'superadmin' : n.startsWith('admin') ? 'admin_refaccionaria' : n.startsWith('empleado') ? 'empleado' : 'cliente'}')`).join(',')};
    INSERT INTO public.personal_refaccionaria(usuario_id, refaccionaria_id, rol_negocio) VALUES
      ('${usuarios.empleado}',1,'empleado'), ('${usuarios.empleadoB}',2,'empleado'), ('${usuarios.admin}',1,'admin'), ('${usuarios.adminB}',2,'admin');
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
const configurar = (clave, valor) => sql(`INSERT INTO public.configuracion_publica(clave,valor)
  VALUES ('${clave}', $valor$${JSON.stringify(valor)}$valor$::jsonb)
  ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor;`);
function confirmar(id, plazo = 'NULL') {
  return json(`SELECT public.negocio_cambiar_estado_suborden(${id}, 'Confirmada', NULL, ${plazo});`, 'empleado');
}
function horario(id = 1) {
  sql(`INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra)
    SELECT ${id}, d, '09:00'::time, '17:00'::time FROM generate_series(1,5) d;`);
}
function respuesta(desde, esperado, id = 1) {
  assert.equal(sql(`SELECT privado.vencimiento_respuesta(${id}, '${desde}'::timestamptz) = '${esperado}'::timestamptz;`), 't');
}

const config = (extra = {}) => ({ zona_horaria: 'America/Monterrey', abierto_24h: false,
  semana: [{ dia_semana: 1, abre: '09:00', cierra: '17:00' }], especiales: [], ...extra });
const literal = valor => `$json$${JSON.stringify(valor)}$json$::jsonb`;
const guardarSQL = (c, id = 1) => `SELECT public.negocio_guardar_horario(${id}, ${literal(c)});`;
const guardar = (c, id = 1, usuario = 'admin') => sql(guardarSQL(c, id), usuario);
const ver = (id = 1) => json(`SELECT public.negocio_ver_horario(${id});`, 'admin');
const simular = (id = 1, desde = '2026-11-02 10:00 America/Monterrey') =>
  json(`SELECT public.negocio_simular_vencimientos(${id}, '${desde}'::timestamptz);`, 'empleado');
const especial = (fecha, extra = {}) => ({ fecha, cerrado: true, abre: null, cierra: null, motivo: 'Feriado', ...extra });
const hoy = () => sql("SELECT (now() AT TIME ZONE 'America/Monterrey')::date;");

prueba('HOR-1: sin semillas; semanal normal y minutos que continúan el siguiente día abierto', () => {
  assert.equal(numero('SELECT count(*) FROM public.horarios_refaccionaria;'), 0);
  assert.equal(numero('SELECT count(*) FROM public.horarios_especiales_refaccionaria;'), 0);
  horario();
  respuesta('2026-11-02 10:00 America/Monterrey', '2026-11-02 10:30 America/Monterrey');
  respuesta('2026-11-02 16:50 America/Monterrey', '2026-11-03 09:20 America/Monterrey');
  respuesta('2026-11-06 16:50 America/Monterrey', '2026-11-09 09:20 America/Monterrey');
});
prueba('HOR-1: nocturno del día anterior cuenta, y une solapes/adyacencias sin doble cómputo', () => {
  sql(`INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra)
    SELECT 1,d,'22:00'::time,'06:00'::time FROM generate_series(0,6) d;`);
  respuesta('2026-11-02 05:50 America/Monterrey', '2026-11-02 22:20 America/Monterrey');
  respuesta('2026-11-02 23:50 America/Monterrey', '2026-11-03 00:20 America/Monterrey');
  sql(`DELETE FROM public.horarios_refaccionaria;
    INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra) VALUES
    (1,1,'09:00','09:10'),(1,1,'09:05','09:15'),(1,1,'09:15','09:20'),(1,1,'10:00','11:00');`);
  respuesta('2026-11-02 09:00 America/Monterrey', '2026-11-02 10:10 America/Monterrey');
  assert.equal(numero(`SELECT count(*) FROM privado.tramos_abiertos(1,
    '2026-11-02 00:00 America/Monterrey','2026-11-03 00:00 America/Monterrey');`), 2);
});
prueba('HOR-1: especiales sustituyen la fecha completa, feriado corta incluso el nocturno anterior', () => {
  horario();
  sql(`INSERT INTO public.horarios_especiales_refaccionaria(refaccionaria_id,fecha,cerrado,abre,cierra) VALUES
    (1,'2026-11-03',true,NULL,NULL),(1,'2026-11-04',false,'12:00','14:00'),
    (1,'2026-11-05',false,'22:00','06:00');`);
  respuesta('2026-11-02 16:50 America/Monterrey', '2026-11-04 12:20 America/Monterrey');
  respuesta('2026-11-04 09:00 America/Monterrey', '2026-11-04 12:30 America/Monterrey');
  respuesta('2026-11-05 16:50 America/Monterrey', '2026-11-05 22:30 America/Monterrey');
  respuesta('2026-11-06 05:50 America/Monterrey', '2026-11-06 09:20 America/Monterrey');
  sql(`INSERT INTO public.horarios_especiales_refaccionaria(refaccionaria_id,fecha,cerrado) VALUES (1,'2026-11-06',true);`);
  respuesta('2026-11-06 05:50 America/Monterrey', '2026-11-09 09:30 America/Monterrey');
});
prueba('HOR-1: zonas por negocio, herencia y DST Tijuana al adelantar y atrasar el reloj', () => {
  horario(1); horario(2);
  sql("UPDATE public.refaccionarias SET zona_horaria = CASE id WHEN 1 THEN 'America/Monterrey' ELSE 'America/Tijuana' END;");
  respuesta('2026-11-02 10:00+00','2026-11-02 15:30+00',1);
  respuesta('2026-11-02 10:00+00','2026-11-02 17:30+00',2);
  sql(`DELETE FROM public.horarios_refaccionaria WHERE refaccionaria_id = 2;
    INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra) VALUES (2,0,'01:00','04:00');`);
  // Primavera: 01:50 PST + 30 minutos reales = 03:20 PDT.
  respuesta('2026-03-08 09:50+00','2026-03-08 10:20+00',2);
  // Otoño: abre 01:00 ambigua se resuelve a PST por AT TIME ZONE de PostgreSQL.
  respuesta('2026-11-01 08:50+00','2026-11-01 09:30+00',2);
  sql("UPDATE public.refaccionarias SET zona_horaria = NULL WHERE id = 2;");
  assert.equal(sql('SELECT privado.zona_negocio(2);'),'America/Monterrey');
  rechaza("UPDATE public.refaccionarias SET zona_horaria = 'No/Existe' WHERE id=1;", undefined, '23514');
});
prueba('HOR-1: 24h, sin horario, especiales pasados, sin apertura en 14 días y avisos', () => {
  respuesta('2026-11-02 23:50 America/Monterrey','2026-11-03 00:20 America/Monterrey');
  assert.equal(simular().sin_horario, true);
  // Un negocio real sin horario no recibe reservas (no se prometen plazos que no se pueden calcular).
  const real = pg.ejecutar(`SELECT public.checkout_crear_pedido($sol$${JSON.stringify({ partidas: [partida()] })}$sol$::jsonb);`,
    { rol: 'authenticated', usuario: usuarios.cliente });
  assert.equal(real.ok, false);
  assert.match(real.mensaje, /negocio_sin_horario/);
  // Un negocio DEMO sin horario sí, avisado como «sin horario».
  sql(`UPDATE public.refaccionarias SET es_demo = true WHERE id = 1;
    UPDATE public.productos SET es_demo = true WHERE refaccionaria_id = 1;
    UPDATE public.configuracion_publica SET valor = 'true' WHERE clave = 'modo_demo';`);
  const id = suborden(checkout().pedido_id);
  assert.equal(json('SELECT public.negocio_bandeja_pedidos(1);','empleado')[0].sin_horario,true);
  assert.equal(sql(`SELECT estado FROM public.sub_ordenes_envio WHERE id=${id};`),'Pendiente');
  sql(`INSERT INTO public.horarios_especiales_refaccionaria(refaccionaria_id,fecha,cerrado)
    VALUES (1,'2000-01-01',true);`);
  assert.equal(simular().sin_horario,true);
  horario(); sql('UPDATE public.refaccionarias SET abierto_24h=true WHERE id=1;');
  assert.equal(simular().sin_horario,false);
  respuesta('2026-11-01 23:50 America/Monterrey','2026-11-02 00:20 America/Monterrey');
  sql(`UPDATE public.refaccionarias SET abierto_24h=false WHERE id=1;
    INSERT INTO public.horarios_especiales_refaccionaria(refaccionaria_id,fecha,cerrado)
    SELECT 1,'2026-11-02'::date+d,true FROM generate_series(0,14) d;`);
  respuesta('2026-11-02 10:00 America/Monterrey','2026-11-02 10:30 America/Monterrey');
});
prueba('HOR-1: recogida nocturna se desplaza al siguiente cierre; explícita y máximo se respetan', () => {
  horario();
  assert.equal(sql(`SELECT privado.ajustar_cierre_recogida(1,'2026-11-02 23:00 America/Monterrey') =
    '2026-11-03 17:00 America/Monterrey'::timestamptz;`),'t');
  assert.equal(sql(`SELECT privado.ajustar_cierre_recogida(1,'2026-11-02 16:00 America/Monterrey') =
    '2026-11-02 16:00 America/Monterrey'::timestamptz;`),'t');
  // Configura dinámicamente un tramo futuro para no depender del día/hora de ejecución.
  sql(`DELETE FROM public.horarios_refaccionaria;
    INSERT INTO public.horarios_especiales_refaccionaria(refaccionaria_id,fecha,abre,cierra)
    VALUES (1, (now() AT TIME ZONE 'America/Monterrey')::date + 2, '12:00','18:00');`);
  const id = suborden(checkout().pedido_id);
  confirmar(id);
  assert.equal(sql(`SELECT s.expira_en = (SELECT max(t.fin) FROM public.historial_estados_suborden h
    CROSS JOIN LATERAL privado.tramos_abiertos(1,h.ocurrido_en+interval '24 hours',h.ocurrido_en+interval '72 hours') t
    WHERE h.sub_orden_id=s.id AND h.estado_nuevo='Confirmada') FROM public.sub_ordenes_envio s WHERE s.id=${id};`),'t');
  const otro = suborden(checkout().pedido_id);
  confirmar(otro,"now()+interval '1 hour'");
  assert.equal(sql(`SELECT s.expira_en=h.ocurrido_en+interval '1 hour' FROM public.sub_ordenes_envio s
    JOIN public.historial_estados_suborden h ON h.sub_orden_id=s.id AND h.estado_nuevo='Confirmada' WHERE s.id=${otro};`),'t');
  configurar('recogida_horas_max',2);
  // Determinista a cualquier hora: hoy y mañana cerrados, así que no hay apertura en las próximas 2 h.
  sql(`INSERT INTO public.horarios_especiales_refaccionaria(refaccionaria_id,fecha,cerrado,motivo)
    SELECT 1, (now() AT TIME ZONE 'America/Monterrey')::date + d, true, 'Prueba' FROM generate_series(0,1) d;`);
  const tercero = suborden(checkout().pedido_id);
  rechaza(`SELECT public.negocio_cambiar_estado_suborden(${tercero},'Confirmada',NULL,NULL);`,'empleado','22023');
  assert.equal(estado(tercero),'Pendiente');
  assert.equal(json('SELECT public.negocio_simular_vencimientos(1);','empleado').recogida_default_hasta,null);
  confirmar(tercero,"now()+interval '2 hours'");
  rechaza(`SELECT public.negocio_cambiar_estado_suborden(${tercero},'Confirmada',NULL,now()+interval '3 hours');`,'empleado','22023');
});
prueba('HOR-1: checkout usa zona/horario de cada suborden y copia el vencimiento a reservas', () => {
  sql(`UPDATE public.refaccionarias SET zona_horaria=CASE id WHEN 1 THEN 'America/Monterrey' ELSE 'America/Tijuana' END;
    INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra)
    SELECT r,d,'09:00'::time,'09:10'::time FROM generate_series(1,2) r CROSS JOIN generate_series(0,6) d;`);
  checkout([partida(1,1),partida(2,1)]);
  assert.equal(numero('SELECT count(DISTINCT expira_en) FROM public.sub_ordenes_envio;'),2);
  assert.equal(sql(`SELECT bool_and(s.expira_en=privado.vencimiento_respuesta(s.refaccionaria_id,r.creada_en)
    AND r.expira_en=s.expira_en) FROM public.sub_ordenes_envio s JOIN public.reservas_stock r ON r.sub_orden_id=s.id;`),'t');
});
prueba('HOR-1: guardar admin y superadmin, permisos de RPC y sin escrituras directas', () => {
  guardar(config()); guardar(config(),2,'superadmin');
  for (const nombre of ['empleado','empleadoB','adminB','cliente','anon']) rechaza(guardarSQL(config()),nombre);
  for (const nombre of ['adminB','cliente','anon']) rechaza('SELECT public.negocio_simular_vencimientos(1);',nombre);
  rechaza('SELECT public.negocio_ver_horario(1);','anon');
  assert.ok(ver().configurado);
  for (const nombre of ['admin','empleado','cliente','anon']) {
    rechaza("INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra) VALUES (1,0,'09:00','17:00');",nombre);
    rechaza("INSERT INTO public.horarios_especiales_refaccionaria(refaccionaria_id,fecha,cerrado) VALUES (1,current_date,true);",nombre);
  }
});
prueba('HOR-1: validaciones 22023, reemplazo atómico, auditoría y columnas protegidas intactas', () => {
  const antes = json("SELECT to_jsonb(r) - ARRAY['zona_horaria','abierto_24h'] FROM public.refaccionarias r WHERE id=1;");
  const c = config({ especiales: [especial(hoy())] }); guardar(c);
  const verificar = () => {
    const actual = ver();
    assert.equal(actual.zona_horaria,c.zona_horaria); assert.deepEqual(actual.semana,c.semana); assert.deepEqual(actual.especiales,c.especiales);
  };
  const invalidados = [
    config({zona_horaria:'No/Existe'}), config({abierto_24h:'false'}), config({semana:{}}),
    config({semana:[{dia_semana:7,abre:'09:00',cierra:'17:00'}]}),
    config({semana:[{dia_semana:1,abre:'09:00',cierra:'09:00'}]}),
    config({semana:[{dia_semana:1,abre:'24:00',cierra:'09:00'}]}),
    config({semana:[{dia_semana:1,abre:'09:00:00',cierra:'10:00'}]}),
    config({semana:[{dia_semana:1,abre:'09:00',cierra:'17:00'},{dia_semana:1,abre:'16:00',cierra:'18:00'}]}),
    config({especiales:[especial('2000-01-01')]}), config({especiales:[especial('2030-02-30')]}),
    config({especiales:[especial(hoy(),{abre:'09:00'})]}),
    config({especiales:[especial(hoy()),especial(hoy())]}),
    config({especiales:Array.from({length:61},()=>especial(hoy()))}),
  ];
  const cantidadAuditoria = numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='negocio_guardar_horario';");
  for (const invalido of invalidados) { rechaza(guardarSQL(invalido),'admin','22023'); verificar(); }
  assert.equal(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='negocio_guardar_horario';"),cantidadAuditoria);
  assert.deepEqual(json("SELECT to_jsonb(r) - ARRAY['zona_horaria','abierto_24h'] FROM public.refaccionarias r WHERE id=1;"),antes);
  assert.equal(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='negocio_guardar_horario' AND actor_id='"+usuarios.admin+"';"),1);
  const detalle=json("SELECT detalle FROM public.auditoria_administrativa WHERE accion='negocio_guardar_horario';");
  assert.deepEqual(detalle,c);
  guardar(config({semana:[],especiales:[]})); assert.deepEqual(ver().especiales,[]); assert.deepEqual(ver().semana,[]);
});
prueba('HOR-1: liberar no expira Pendiente durante cierre antes de consumir minutos hábiles', () => {
  sql(`INSERT INTO public.horarios_especiales_refaccionaria(refaccionaria_id,fecha,abre,cierra)
    VALUES (1,(now() AT TIME ZONE 'America/Monterrey')::date+1,'09:00','17:00');`);
  const id = suborden(checkout().pedido_id);
  assert.equal(simular(1,new Date().toISOString()).abierto_ahora,false);
  assert.equal(numero('SELECT public.liberar_reservas_vencidas();'),0);
  assert.equal(estado(id),'Pendiente');
  assert.equal(sql(`SELECT expira_en>now() FROM public.sub_ordenes_envio WHERE id=${id};`),'t');
});

prueba('HOR-1: RPC acepta nocturnos y varios tramos especiales; lectura conserva RLS de horarios semanales', () => {
  const fecha = sql("SELECT ((now() AT TIME ZONE 'America/Monterrey')::date+1)::text;");
  const c = config({ semana: [
    { dia_semana: 1, abre: '05:00', cierra: '07:00' },
    { dia_semana: 1, abre: '22:00', cierra: '06:00' },
  ], especiales: [
    especial(fecha, { cerrado: false, abre: '09:00', cierra: '12:00' }),
    especial(fecha, { cerrado: false, abre: '22:00', cierra: '06:00' }),
  ] });
  guardar(c);
  assert.deepEqual(ver().semana, c.semana);
  assert.deepEqual(ver().especiales, c.especiales);
  guardar(c, 2, 'superadmin');
  for (const nombre of ['anon', 'cliente', 'admin', 'adminB', 'superadmin']) {
    const ids = tabla => sql(`SELECT coalesce(jsonb_agg(DISTINCT refaccionaria_id),'[]'::jsonb) FROM public.${tabla};`,nombre);
    assert.equal(ids('horarios_refaccionaria'), ids('horarios_especiales_refaccionaria'));
  }
  const invalido = config({ especiales: [
    especial(fecha, { cerrado: false, abre: '22:00', cierra: '06:00' }),
    especial(fecha, { cerrado: false, abre: '23:00', cierra: '07:00' }),
  ] });
  rechaza(guardarSQL(invalido),'admin','22023');
  rechaza(guardarSQL(config({ especiales: [especial(fecha, { cerrado: false, abre: '09:00', cierra: '09:00' })] })),'admin','22023');
  assert.deepEqual(ver().especiales, c.especiales);
  simular();
  // Se auditan los cambios, no las lecturas ni las vistas previas.
  assert.ok(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='negocio_guardar_horario';") > 0);
  for (const accion of ['negocio_ver_horario','negocio_simular_vencimientos']) {
    assert.equal(numero(`SELECT count(*) FROM public.auditoria_administrativa WHERE accion='${accion}';`), 0);
  }
});

prueba('HOR-1: recogida por defecto que rebasa el máximo se acota al fin del último tramo abierto dentro del máximo', () => {
  // Abre solo lunes 09:00–18:00. Viernes 12:00 + 24 h cae en sábado cerrado; el siguiente tramo termina el lunes 18:00,
  // pasado el máximo de 72 h (lunes 12:00): el predeterminado es lunes 12:00, nunca un cierre ni un error.
  sql(`INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra) VALUES (1,1,'09:00','18:00');`);
  const r = simular(1, '2026-11-06 12:00 America/Monterrey');
  assert.equal(sql(`SELECT '${r.recogida_default_hasta}'::timestamptz = '2026-11-09 12:00 America/Monterrey'::timestamptz;`), 't');
  // Sin ninguna apertura dentro del máximo no hay predeterminado.
  configurar('recogida_horas_max', 24);
  assert.equal(simular(1, '2026-11-06 12:00 America/Monterrey').recogida_default_hasta, null);
});
