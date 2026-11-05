import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRACION = path.join(RAIZ, 'supabase/migrations/20261108_datos_fiscales_y_conciliacion.sql');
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
  'supabase/migrations/20261107_vencimientos_y_limites.sql',
].map(p => path.join(RAIZ, p));
const usuarios = {
  cliente: '00000000-0000-0000-0000-00000000000a',
  ajeno: '00000000-0000-0000-0000-00000000000b',
  empleado: '00000000-0000-0000-0000-000000000001',
  empleadoB: '00000000-0000-0000-0000-000000000002',
  admin: '00000000-0000-0000-0000-000000000003',
  adminB: '00000000-0000-0000-0000-000000000004',
  superadmin: '00000000-0000-0000-0000-000000000006',
};
const como = nombre => nombre === 'anon' ? { rol: 'anon' } : { rol: 'authenticated', usuario: usuarios[nombre] };
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL; define AUTOTECH_PG_BIN para ejecutarlas.';
let pg, temporal, backfill;
const prueba = (nombre, fn) => test(nombre, { skip: omitir }, fn);
function sql(consulta, nombre) {
  const r = pg.ejecutar(consulta, nombre ? como(nombre) : undefined);
  assert.ok(r.ok, r.mensaje);
  return r.salida;
}
const numero = (consulta, nombre) => Number(sql(consulta, nombre));
const json = (consulta, nombre) => JSON.parse(sql(consulta, nombre));
function rechaza(consulta, nombre, codigo = '42501', campo) {
  sql(`DO $prueba$ DECLARE mensaje text; BEGIN
    BEGIN EXECUTE $consulta$${consulta}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN
      GET STACKED DIAGNOSTICS mensaje = MESSAGE_TEXT;
      ${campo ? `IF position('${campo}' IN mensaje) = 0 THEN RAISE EXCEPTION 'Mensaje sin campo: %', mensaje; END IF;` : ''}
      RETURN;
    END;
    RAISE EXCEPTION 'La consulta debió fallar con SQLSTATE ${codigo}';
  END $prueba$;`, nombre);
}
function sembrar() {
  sql(`TRUNCATE public.refaccionarias, public.establecimientos_servicio, public.categorias,
      public.profiles, auth.users RESTART IDENTITY CASCADE;
    ${readFileSync(path.join(RAIZ, 'tests/sql/datos-checkout.sql'), 'utf8')}
    INSERT INTO auth.users(id,email) VALUES ${Object.entries(usuarios).filter(([n]) => !['cliente','ajeno'].includes(n))
      .map(([n,id]) => `('${id}','${n}@fiscales.test')`).join(',')};
    INSERT INTO public.profiles(id,email,rol) VALUES ${Object.entries(usuarios).map(([n,id]) =>
      `('${id}','${n}@fiscales.test','${n === 'superadmin' ? 'superadmin' : n.startsWith('admin') ? 'admin_refaccionaria' : n.startsWith('empleado') ? 'empleado' : 'cliente'}')`).join(',')};
    INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio) VALUES
      ('${usuarios.empleado}',1,'empleado'),('${usuarios.empleadoB}',2,'empleado'),
      ('${usuarios.admin}',1,'admin'),('${usuarios.adminB}',2,'admin');
    UPDATE public.configuracion_publica SET valor = 'false' WHERE clave = 'modo_demo';
    UPDATE public.configuracion_publica SET valor = '100' WHERE clave IN ('max_pedidos_abiertos_usuario','max_pedidos_por_hora_usuario');
    INSERT INTO public.configuracion_publica(clave,valor) VALUES ('reserva_horas','24')
      ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor;`);
}
before(async () => {
  if (omitir) return;
  // Shim local: las migraciones prueban registro/reemplazo de job sin instalar pg_cron.
  temporal = mkdtempSync(path.join(tmpdir(), 'autotech-com2-'));
  const cron = path.join(temporal, 'cron-shim.sql');
  writeFileSync(cron, `CREATE SCHEMA IF NOT EXISTS cron;
    CREATE TABLE IF NOT EXISTS cron.job(jobid bigserial PRIMARY KEY,jobname text);
    CREATE OR REPLACE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE sql AS $$
      INSERT INTO cron.job(jobname) VALUES ($1) RETURNING jobid;
    $$;
    CREATE OR REPLACE FUNCTION cron.unschedule(bigint) RETURNS boolean LANGUAGE sql AS $$
      WITH borrado AS (DELETE FROM cron.job WHERE jobid = $1 RETURNING jobid)
      SELECT EXISTS(SELECT 1 FROM borrado);
    $$;`);
  pg = await crearPostgresLocal({ binarios, archivos: [ARCHIVOS[0], cron, ...ARCHIVOS.slice(1)] });
  // La cadena llega hasta 08 después de una entrega real previa: verifica backfill.
  sembrar();
  sql('UPDATE public.productos SET precio_venta_publico = 123.45 WHERE id = 1;');
  const anterior = venta();
  const fecha = json(`SELECT to_jsonb(entregada_en) FROM public.sub_ordenes_envio WHERE id = ${anterior.sub_orden_id};`);
  sql(readFileSync(MIGRACION, 'utf8'));
  backfill = { anterior, fecha, migrado: ledger(anterior.sub_orden_id) };
});
after(() => {
  try { pg?.detener(); } finally { if (temporal) rmSync(temporal, { recursive: true, force: true }); }
});
beforeEach(() => {
  if (omitir) return;
  sembrar();
  sql("UPDATE public.configuracion_publica SET valor = '0.16' WHERE clave = 'tasa_iva';");
});
const partida = (producto_id = 1) => ({ producto_id, cantidad: 1, destino: { tipo: 'recoger_tienda' } });
function checkout(partidas = [partida()]) {
  return json(`SELECT public.checkout_crear_pedido($sol$${JSON.stringify({ partidas })}$sol$::jsonb);`, 'cliente');
}
const suborden = pedido => numero(`SELECT min(id) FROM public.sub_ordenes_envio WHERE pedido_id = ${pedido} AND tipo_suborden = 'refacciones';`);
const ledger = id => json(`SELECT to_jsonb(l) FROM public.comisiones_ledger l WHERE sub_orden_id = ${id};`);
function venta(producto = 1, negocio = 'empleado') {
  const id = suborden(checkout([partida(producto)]).pedido_id);
  for (const estado of ['Confirmada','Lista para recoger'])
    sql(`SELECT public.negocio_cambiar_estado_suborden(${id},'${estado}',NULL);`, negocio);
  const codigo = sql(`SELECT public.cliente_codigo_entrega(${id},false);`, 'cliente');
  sql(`SELECT public.negocio_confirmar_entrega(${id},'${codigo}',false);`, negocio);
  return ledger(id);
}
const regla = () => numero("SELECT public.admin_crear_regla_comision('refacciones','global',0.1);", 'superadmin');
const guardarConsulta = (datos, id = 1) => `SELECT public.negocio_guardar_datos_fiscales(${id},$datos$${JSON.stringify(datos)}$datos$::jsonb);`;
const guardar = (datos, actor = 'admin', id = 1) => numero(guardarConsulta(datos, id), actor);
const ver = (actor = 'admin', id = 1) => json(`SELECT public.negocio_ver_datos_fiscales(${id});`, actor);
const CLABE = '032180000118359719';
const CURP = 'GODE561231HDFRRN09';
const completos = (tipo = 'fisica') => ({
  tipo_persona: tipo, nombre_razon_social: 'Participante de prueba',
  rfc: tipo === 'fisica' ? 'GODE561231GR8' : 'ABC010203AB1',
  curp: tipo === 'fisica' ? CURP : null, regimen_fiscal: '601', codigo_postal_fiscal: '01000',
  domicilio_fiscal: 'Calle de prueba 123', institucion_financiera: 'Banco de prueba',
  clabe: CLABE, correo_facturacion: 'facturas@prueba.test', constancia_fecha: '2026-11-01',
});
const reportar = (importe, actor = 'admin', negocio = 1) => numero(
  `SELECT public.negocio_reportar_pago_comision(${negocio},${importe},'2026-11-03','TRANSFERENCIA');`, actor);
const conciliarConsulta = (pago, aplicaciones) =>
  `SELECT public.admin_conciliar_pago(${pago},$apps$${JSON.stringify(aplicaciones)}$apps$::jsonb);`;
const conciliar = (pago, aplicaciones) => sql(conciliarConsulta(pago, aplicaciones), 'superadmin');
const estadoLedger = id => sql(`SELECT estado FROM public.comisiones_ledger WHERE id = ${id};`);
const reporte = (anio = 2026, mes = 11) => json(`SELECT public.admin_reporte_operaciones_mes(${anio},${mes});`, 'superadmin');

prueba('COM-2: formatos fiscales y borradores; CLABE con verificador SQL', () => {
  const id = guardar({ tipo_persona: 'fisica' });
  assert.ok(id > 0);
  assert.equal(ver().curp, null, 'CURP pendiente permitida al crear borrador');
  rechaza(`SELECT public.admin_verificar_datos_fiscales(${id});`, 'superadmin', '22023', 'curp');
  guardar(completos());
  assert.equal(ver().rfc, 'GODE561231GR8');
  guardar(completos('moral'));
  assert.equal(ver().rfc, 'ABC010203AB1');
  assert.equal(ver().curp, null, 'moral no requiere CURP');
  sql(`SELECT public.admin_verificar_datos_fiscales(${id});`, 'superadmin');
  assert.equal(numero(`SELECT count(*) FROM public.datos_fiscales_participante WHERE id = ${id};`), 1);
  assert.equal(sql(`SELECT privado.clabe_valida('${CLABE}');`), 't');
  assert.equal(sql("SELECT privado.clabe_valida('032180000118359710');"), 'f');
  const invalidos = [
    ['tipo_persona','otra'],['tipo_persona',null],['rfc','GODE561231GR8'],['rfc','abc010203ab1'],
    ['rfc','ABC-010203-AB1'],['curp','GODE561231HDFRRN0'],['curp','gode561231hdfrrn09'],
    ['codigo_postal_fiscal','1000'],['codigo_postal_fiscal','ABCDE'],['regimen_fiscal','60'],
    ['regimen_fiscal','6A1'],['clabe','032180000118359710'],['clabe','03218000011835971'],
    ['correo_facturacion','sin-arroba'],['constancia_fecha','2026-02-30'],['constancia_fecha','infinity'],
  ];
  for (const [campo,valor] of invalidos)
    rechaza(guardarConsulta({ [campo]: valor }), 'admin', '22023', campo);
  rechaza(guardarConsulta({ tipo_persona: 'fisica', rfc: 'ABC010203AB1' }), 'admin', '22023', 'rfc');
  rechaza(guardarConsulta({ clabe: 123 }), 'admin', '22023', 'clabe');
  rechaza(guardarConsulta({ verificado_por: usuarios.admin }), 'admin', '22023', 'verificado_por');
  rechaza("SELECT public.negocio_guardar_datos_fiscales(1,'[]');", 'admin', '22023');
  rechaza(guardarConsulta({ tipo_persona: 'moral' }, 999), 'superadmin', '22023', 'refaccionaria_id');
});

prueba('COM-2: RLS, RPC enmascarada y DML directo revocado incluso al superadmin', () => {
  guardar(completos());
  guardar(completos('moral'), 'adminB', 2);
  const datos = ver();
  assert.equal(datos.clabe, '**************' + CLABE.slice(-4));
  assert.equal(datos.curp, '**************' + CURP.slice(-4));
  assert.equal(ver('superadmin').clabe, datos.clabe);
  assert.equal(sql('SELECT refaccionaria_id FROM public.datos_fiscales_participante;', 'admin'), '1');
  assert.equal(sql('SELECT refaccionaria_id FROM public.datos_fiscales_participante;', 'adminB'), '2');
  assert.equal(numero('SELECT count(id) FROM public.datos_fiscales_participante;', 'superadmin'), 2);
  for (const actor of ['empleado','empleadoB','cliente','ajeno'])
    assert.equal(numero('SELECT count(id) FROM public.datos_fiscales_participante;', actor), 0);
  for (const actor of ['empleado','adminB','cliente','ajeno','anon']) {
    rechaza(guardarConsulta(completos()), actor);
    rechaza('SELECT public.negocio_ver_datos_fiscales(1);', actor);
  }
  for (const actor of ['admin','adminB','superadmin','empleado','cliente','anon']) {
    for (const consulta of [
      'SELECT curp,clabe FROM public.datos_fiscales_participante;',
      'INSERT INTO public.datos_fiscales_participante(refaccionaria_id,tipo_persona) VALUES (1,\'moral\');',
      'UPDATE public.datos_fiscales_participante SET nombre_razon_social = \'Otro\';',
      'DELETE FROM public.datos_fiscales_participante;',
    ]) rechaza(consulta, actor);
  }
  rechaza('SELECT id FROM public.datos_fiscales_participante;', 'anon');
  for (const actor of ['admin','adminB','empleado','cliente','anon'])
    rechaza('SELECT public.admin_verificar_datos_fiscales(1);', actor);
  guardar({ nombre_razon_social: 'Cambio por superadmin' }, 'superadmin');
  assert.equal(ver().nombre_razon_social, 'Cambio por superadmin');
});

prueba('COM-2: auditoría mínima y cambios RFC/CURP/CLABE invalidan verificación', () => {
  const id = guardar(completos());
  for (const cambios of [
    { rfc: 'GODE561231GR9' }, { curp: 'GODE561231HDFRRN00' }, { clabe: null },
  ]) {
    sql(`SELECT public.admin_verificar_datos_fiscales(${id});`, 'superadmin');
    assert.equal(ver().verificado_por, usuarios.superadmin);
    guardar(cambios);
    assert.equal(ver().verificado_por, null);
    assert.equal(ver().verificado_en, null);
  }
  const auditoria = sql('SELECT jsonb_agg(detalle)::text FROM public.auditoria_administrativa;');
  assert.ok(!auditoria.includes(CURP));
  assert.ok(!auditoria.includes(CLABE));
  assert.ok(auditoria.includes('**************' + CLABE.slice(-4)));
  const ultima = json("SELECT detalle FROM public.auditoria_administrativa WHERE accion = 'guardar_datos_fiscales' ORDER BY id DESC LIMIT 1;");
  assert.deepEqual(ultima.campos_cambiados, ['clabe']);
  assert.equal(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion = 'verificar_datos_fiscales';"), 3);
});

prueba('COM-2: devengo y backfill conservan fecha y montos redondeados, incluso sin_tarifa', () => {
  assert.equal(backfill.migrado.fecha_operacion, backfill.fecha);
  assert.equal(backfill.migrado.estado, 'sin_tarifa');
  assert.equal(backfill.migrado.importe_operacion_neto, 123.45);
  assert.equal(backfill.migrado.iva_operacion, 19.75);
  assert.equal(backfill.migrado.total_operacion, 143.20);
  sql('UPDATE public.productos SET precio_venta_publico = 123.45 WHERE id = 1;');
  for (const conTarifa of [false,true]) {
    if (conTarifa) regla();
    const l = venta();
    assert.equal(l.estado, conTarifa ? 'devengada' : 'sin_tarifa');
    assert.equal(l.importe_operacion_neto, 123.45);
    assert.equal(l.iva_operacion, 19.75);
    assert.equal(l.total_operacion, 143.20);
    assert.equal(l.fecha_operacion, json(`SELECT to_jsonb(entregada_en) FROM public.sub_ordenes_envio WHERE id = ${l.sub_orden_id};`));
    assert.equal(numero(`SELECT total FROM public.pedidos WHERE id = ${l.pedido_id};`), l.total_operacion);
    sql(`SELECT privado.devengar_comision_suborden(${l.sub_orden_id});`);
    assert.deepEqual(ledger(l.sub_orden_id), l, 'reintento no modifica la instantánea');
    sql("UPDATE public.configuracion_publica SET valor = '0.10' WHERE clave = 'tasa_iva';");
    assert.equal(ledger(l.sub_orden_id).iva_operacion, 19.75, 'cambiar configuración no revaloriza operación');
    sql("UPDATE public.configuracion_publica SET valor = '0.16' WHERE clave = 'tasa_iva';");
  }
  sql("UPDATE public.configuracion_publica SET valor = '0.10' WHERE clave = 'tasa_iva';");
  assert.equal(venta().iva_operacion, 12.35, 'la fuente es configuración, no una tasa SQL duplicada');
});
prueba('COM-2: reporte de pago no toca ledger; conciliación parcial/total incluye ajustes', () => {
  regla();
  const l = venta();
  sql(`SELECT public.admin_cambiar_estado_comision(${l.id},'facturada');`, 'superadmin');
  sql(`SELECT public.admin_ajustar_comision(${l.id},5,'Ajuste de prueba');`, 'superadmin');
  const antes = ledger(l.sub_orden_id);
  const parcial = reportar(20);
  assert.deepEqual(ledger(l.sub_orden_id), antes);
  assert.equal(sql(`SELECT estado FROM public.comisiones_pagos_reportados WHERE id = ${parcial};`), 'reportado');
  conciliar(parcial, [{ ledger_id: l.id, importe: 20 }]);
  assert.equal(estadoLedger(l.id), 'facturada');
  const total = reportar(30);
  conciliar(total, [{ ledger_id: l.id, importe: 30 }]);
  assert.equal(estadoLedger(l.id), 'liquidada');
  assert.equal(numero(`SELECT sum(a.importe) FROM public.comisiones_pagos_aplicaciones a
    JOIN public.comisiones_pagos_reportados p ON p.id = a.pago_id WHERE a.ledger_id = ${l.id} AND p.estado = 'conciliado';`), 50);
  assert.equal(sql(`SELECT conciliado_por FROM public.comisiones_pagos_reportados WHERE id = ${total};`), usuarios.superadmin);
  assert.equal(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion = 'conciliar_pago';"), 2);
  assert.equal(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion = 'reportar_pago_comision';"), 2);
  assert.equal(numero(`SELECT count(*) FROM public.auditoria_administrativa WHERE accion = 'cambiar_estado_comision'
    AND detalle->>'estado_nuevo' = 'liquidada';`), 1);
  rechaza(conciliarConsulta(total, [{ ledger_id: l.id, importe: 1 }]), 'superadmin', '22023');
  rechaza(`SELECT public.admin_rechazar_pago(${total},'Ya conciliado');`, 'superadmin', '22023');
});

prueba('COM-2: un pago cubre varias comisiones; sobrepago, saldo, duplicados y otro negocio revierten todo', () => {
  regla();
  const a = venta(), b = venta(), ajena = venta(2, 'empleadoB');
  const pago = reportar(60);
  for (const apps of [
    [{ ledger_id: a.id, importe: 61 }],
    [{ ledger_id: a.id, importe: 46 }],
    [{ ledger_id: a.id, importe: 10 }, { ledger_id: ajena.id, importe: 10 }],
    [{ ledger_id: a.id, importe: 10 }, { ledger_id: a.id, importe: 10 }],
    [{ ledger_id: a.id, importe: -1 }], [{ ledger_id: 9999, importe: 1 }], [],
    [{ ledger_id: a.id, importe: 'NaN' }], [{ ledger_id: '999999999999999999999', importe: 1 }],
  ]) {
    rechaza(conciliarConsulta(pago, apps), 'superadmin', '22023');
    assert.equal(numero('SELECT count(*) FROM public.comisiones_pagos_aplicaciones;'), 0);
    assert.equal(sql(`SELECT estado FROM public.comisiones_pagos_reportados WHERE id = ${pago};`), 'reportado');
  }
  conciliar(pago, [{ ledger_id: a.id, importe: 45 }, { ledger_id: b.id, importe: 15 }]);
  assert.equal(numero('SELECT count(*) FROM public.comisiones_pagos_aplicaciones;'), 2);
  const otro = reportar(100);
  rechaza(conciliarConsulta(otro, [{ ledger_id: b.id, importe: 31 }]), 'superadmin', '22023');
  rechaza(conciliarConsulta(otro, [{ ledger_id: a.id, importe: 1 }]), 'superadmin', '22023');
  sql(`SELECT public.admin_cambiar_estado_comision(${b.id},'anulada');`, 'superadmin');
  rechaza(conciliarConsulta(otro, [{ ledger_id: b.id, importe: 1 }]), 'superadmin', '22023');
});

prueba('COM-2: rechazo auditado y permisos de pagos y aplicaciones', () => {
  regla();
  const l = venta();
  const a = reportar(10), b = reportar(10, 'adminB', 2);
  for (const actor of ['empleado','cliente','adminB','anon'])
    rechaza("SELECT public.negocio_reportar_pago_comision(1,10,'2026-11-03','Ajeno');", actor);
  for (const actor of ['admin','adminB','empleado','cliente','anon']) {
    rechaza(conciliarConsulta(a, [{ ledger_id: l.id, importe: 10 }]), actor);
    rechaza(`SELECT public.admin_rechazar_pago(${a},'Sin evidencia');`, actor);
  }
  for (const importe of ['0','-1',"'NaN'::numeric","'Infinity'::numeric",'NULL'])
    rechaza(`SELECT public.negocio_reportar_pago_comision(1,${importe},'2026-11-03',NULL);`, 'admin', '22023');
  rechaza(`SELECT public.admin_rechazar_pago(${b},' ');`, 'superadmin', '22023');
  sql(`SELECT public.admin_rechazar_pago(${b},'Sin evidencia');`, 'superadmin');
  assert.equal(sql(`SELECT estado FROM public.comisiones_pagos_reportados WHERE id = ${b};`), 'rechazado');
  rechaza(conciliarConsulta(b, [{ ledger_id: l.id, importe: 1 }]), 'superadmin', '22023');
  conciliar(a, [{ ledger_id: l.id, importe: 10 }]);
  assert.equal(numero('SELECT count(*) FROM public.comisiones_pagos_reportados;', 'admin'), 1);
  assert.equal(numero('SELECT count(*) FROM public.comisiones_pagos_reportados;', 'adminB'), 1);
  assert.equal(numero(`SELECT count(*) FROM public.comisiones_pagos_reportados WHERE id = ${a};`, 'adminB'), 0);
  assert.equal(numero('SELECT count(*) FROM public.comisiones_pagos_aplicaciones;', 'adminB'), 0);
  assert.equal(numero('SELECT count(*) FROM public.comisiones_pagos_aplicaciones;', 'admin'), 1);
  assert.equal(numero('SELECT count(*) FROM public.comisiones_pagos_reportados;', 'superadmin'), 2);
  for (const actor of ['empleado','cliente'])
    assert.equal(numero('SELECT count(*) FROM public.comisiones_pagos_reportados;', actor), 0);
  rechaza('SELECT id FROM public.comisiones_pagos_reportados;', 'anon');
  for (const actor of ['admin','superadmin','cliente','anon'])
    for (const tabla of ['comisiones_pagos_reportados','comisiones_pagos_aplicaciones'])
      for (const consulta of [`DELETE FROM public.${tabla};`,`UPDATE public.${tabla} SET importe = 1;`,
        `INSERT INTO public.${tabla}(importe) VALUES (1);`]) rechaza(consulta, actor);
  assert.equal(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion = 'rechazar_pago';"), 1);
});

prueba('COM-2: reporte mensual solo entregadas, límites locales y datos completos/incompletos', () => {
  guardar(completos());
  const sin = venta();
  regla();
  const con = venta(), fuera = venta();
  const pendiente = suborden(checkout().pedido_id);
  const cancelada = suborden(checkout().pedido_id);
  sql(`SELECT public.cliente_cancelar_suborden(${cancelada});`, 'cliente');
  const zona = sql("SELECT privado.config_texto('zona_horaria','America/Monterrey');");
  sql(`UPDATE public.sub_ordenes_envio SET entregada_en = timestamp '2026-11-01 00:00:00' AT TIME ZONE '${zona}'
      WHERE id = ${sin.sub_orden_id};
    UPDATE public.sub_ordenes_envio SET entregada_en = timestamp '2026-11-30 23:59:59.999999' AT TIME ZONE '${zona}'
      WHERE id = ${con.sub_orden_id};
    UPDATE public.sub_ordenes_envio SET entregada_en = timestamp '2026-12-01 00:00:00' AT TIME ZONE '${zona}'
      WHERE id = ${fuera.sub_orden_id};
    UPDATE public.sub_ordenes_envio SET entregada_en = timestamp '2026-11-15 12:00:00' AT TIME ZONE '${zona}'
      WHERE id IN (${pendiente},${cancelada});`);
  const r = reporte();
  const a = r.negocios.find(n => n.refaccionaria_id === 1);
  assert.equal(a.numero_operaciones, 2);
  assert.equal(a.neto, 900);
  assert.equal(a.iva, 144);
  assert.equal(a.total, 1044);
  assert.equal(a.comisiones_devengadas, 45, 'sin tarifa no inventa comisión');
  assert.equal(a.datos_fiscales.curp, CURP);
  assert.equal(a.datos_fiscales.clabe, CLABE);
  assert.ok(!r.negocios_incompletos.some(n => n.refaccionaria_id === 1));
  assert.ok(r.negocios_incompletos.some(n => n.refaccionaria_id === 2));
  assert.equal(reporte(2026, 12).negocios.find(n => n.refaccionaria_id === 1).numero_operaciones, 1);
  for (const actor of ['admin','adminB','empleado','cliente','anon'])
    rechaza('SELECT public.admin_reporte_operaciones_mes(2026,11);', actor);
  for (const [anio,mes] of [[2026,0],[2026,13],[0,11],['NULL',11],[2026,'NULL']])
    rechaza(`SELECT public.admin_reporte_operaciones_mes(${anio},${mes});`, 'superadmin', '22023');
  const audit = sql("SELECT jsonb_agg(detalle)::text FROM public.auditoria_administrativa WHERE accion = 'reporte_operaciones';");
  assert.ok(!audit.includes(CURP));
  assert.ok(!audit.includes(CLABE));
  assert.equal(numero("SELECT count(*) FROM public.auditoria_administrativa WHERE accion = 'reporte_operaciones';"), 2);
});
