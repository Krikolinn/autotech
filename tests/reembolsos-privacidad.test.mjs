// Fase 5-C: cadena de incidentes-conducta; PostgreSQL real local.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buscarBinarios,crearPostgresLocal} from './helpers/postgres-local.mjs';
const RAIZ=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const ARCHIVOS = [
  'tests/sql/supabase-shim.sql',
  'tests/sql/storage-shim.sql',
  'tests/sql/esquema-base.sql',
  'tests/sql/inventario-excel-schema.sql',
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
  'supabase/migrations/20261118_invitaciones_personal.sql',
  'supabase/migrations/20261119_motor_verificacion.sql',
  'supabase/migrations/20261120_notificaciones.sql',
  'supabase/migrations/20261121_contacto_servicio.sql',
  'supabase/migrations/20261122_privacidad_operativa.sql',
  'supabase/migrations/20261123_delivery.sql',
  'supabase/migrations/20261124_delivery_comercial.sql',
  'supabase/migrations/20261125_delivery_correcciones.sql',
  'supabase/migrations/20261126_economia_delivery.sql',
  'supabase/migrations/20261127_seguridad_documentos_sesiones.sql',
  'supabase/migrations/20261128_legal_delivery.sql',
  'supabase/migrations/20261129_operaciones_repartidores.sql',
  'supabase/migrations/20261130_incidentes_conducta.sql',
  'supabase/migrations/20261201_reembolsos_privacidad.sql',
].map(p => path.join(RAIZ, p));


const binarios=buscarBinarios(),skip=binarios?false:'Faltan binarios PostgreSQL: no cuenta como aprobada.';
const prueba=(n,f)=>test(n,{skip},f);
let pg;
const ids={cliente:'00000000-0000-0000-0000-00000000000a',negocio:'00000000-0000-0000-0000-00000000000b',r1:'00000000-0000-0000-0000-00000000000c',r2:'00000000-0000-0000-0000-00000000000d',ajeno:'00000000-0000-0000-0000-00000000000e',admin:'00000000-0000-0000-0000-00000000000f'};
const leer=f=>readFileSync(path.join(RAIZ,f),'utf8');
function ejecutar(s,u){return pg.ejecutar(s,u?{rol:'authenticated',usuario:ids[u]}:{});}
function sql(s,u){const r=ejecutar(s,u);assert.ok(r.ok,r.mensaje);return r.salida;}
const json=(s,u)=>JSON.parse(sql(s,u));
function falla(s,u,patron){const r=ejecutar(s,u);assert.equal(r.ok,false,s);if(patron)assert.match(r.mensaje,patron);}
after(()=>pg?.detener());
// Un solo before: el segundo hook no debe correr antes de que exista el clúster.
before(async()=>{if(skip)return;
 pg=await crearPostgresLocal({binarios,archivos:ARCHIVOS});
 sql(`BEGIN;
 ${leer('tests/sql/datos-checkout.sql')}
 INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ${['r1','r2','ajeno','admin'].map(n=>`('${ids[n]}','${n}@local.test',now())`).join(',')};
 INSERT INTO public.profiles(id,rol) VALUES ${Object.entries(ids).filter(([n])=>!n.startsWith('e2e')&&n!=='parcial').map(([n,id])=>`('${id}','${n==='admin'?'superadmin':n==='negocio'?'empleado':'cliente'}')`).join(',')};
 INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo) VALUES('${ids.negocio}',1,'admin',true),('${ids.ajeno}',2,'admin',true);
 UPDATE public.refaccionarias SET publicado_en=now(),abierto_24h=true;
 UPDATE privado.ajustes_delivery SET habilitado=true;
 INSERT INTO public.pedidos(id,user_id,estado) VALUES(100,'${ids.cliente}','En proceso');
 INSERT INTO public.sub_ordenes_envio(id,pedido_id,refaccionaria_id,estado,costo_envio,expira_en,destino_gps_lat,destino_gps_lng) VALUES(100,100,1,'Confirmada',100,now()+interval '1 day',25,-100);
 INSERT INTO public.codigos_entrega(sub_orden_id,codigo) VALUES(100,'123456');
 INSERT INTO public.pedido_items(id,pedido_id,sub_orden_id,producto_id,nombre_producto,cantidad,precio_unitario,subtotal) VALUES(100,100,100,1,'Balatas',1,450,450);
 INSERT INTO public.reservas_stock(pedido_id,sub_orden_id,pedido_item_id,producto_id,refaccionaria_id,cantidad,expira_en) VALUES(100,100,100,1,1,1,now()+interval '1 day');
 UPDATE public.productos SET stock_actual=stock_actual-1,stock_reservado=1 WHERE id=1; COMMIT;`);
});
function registrar(u,modalidad='independiente',tipo='moto'){
 sql(`SELECT public.repartidor_registrarse('${modalidad}','Nombre público','8112345678'); SELECT public.repartidor_guardar_vehiculo('${tipo}'); SELECT public.repartidor_registrar_documento('identificacion'); SELECT public.repartidor_registrar_documento('licencia');`,u);
 const docs=json(`SELECT jsonb_agg(id) FROM public.repartidor_documentos WHERE repartidor='${ids[u]}';`);
 for(const tipo of ['identificacion','licencia']) adjuntar(u,tipo);
 for(const d of docs)sql(`SELECT public.interno_revisar_documento_repartidor(${d},'aprobado');`,'admin');
 sql(`SELECT public.interno_revisar_repartidor('${ids[u]}','aprobado');`,'admin');
 sql(`SELECT public.repartidor_disponibilidad(true); SELECT public.repartidor_solicitar_vinculo(1);`,u);
 sql(`SELECT public.negocio_resolver_vinculo_repartidor('${ids[u]}',1,'activa');`,'negocio');
}
function ofrecer(){sql('SELECT public.negocio_solicitar_repartidor(100);','negocio');}
function oferta(u){return sql(`SELECT id FROM public.ofertas_entrega WHERE repartidor='${ids[u]}' AND estado='ofrecida';`);}
function aceptar(u='r1'){return sql(`SELECT public.repartidor_aceptar_oferta(${oferta(u)});`,u);}

function ruta(u,tipo='identificacion'){return `${ids[u]}/${tipo}-00000000-0000-4000-8000-000000000001.pdf`;}
function adjuntar(u,tipo='identificacion') {
 sql(`INSERT INTO storage.objects(bucket_id,name) VALUES('repartidor-documentos','${ruta(u,tipo)}') ON CONFLICT DO NOTHING;`,u);
 sql(`SELECT public.repartidor_adjuntar_documento('${tipo}','${ruta(u,tipo)}');`,u);
}


const migracion='supabase/migrations/20261201_reembolsos_privacidad.sql';
const reversion='supabase/operaciones/reversion_reembolsos_privacidad_20261201.sql';
let secuencia=0;
function solicitar(importe=100){
 const clave=`solicitud-${++secuencia}`;
 return sql(`SELECT public.reembolso_solicitar(100,'Motivo de prueba suficiente',${importe},'${clave}');`,'cliente');
}
function evaluar(id){sql(`SELECT public.interno_evaluar_reembolso('${id}','en_evaluacion');`,'admin');}
function aprobar(id){evaluar(id);sql(`SELECT public.interno_aprobar_reembolso('${id}');`,'admin');}
function instruir(id){sql(`SELECT public.interno_instruir_reembolso('${id}');`,'admin');}
function resultado(id,estado,clave){
 const r=pg.ejecutar(`SELECT privado.reembolso_registrar_resultado('${id}','externo-${clave}','${estado}','${clave}');`,{rol:'service_role'});assert.ok(r.ok,r.mensaje);
}
prueba('reversión vacía y reaplicación; dependencia explícita',()=>{
 sql(leer(reversion)); sql(leer(migracion));
 sql(`INSERT INTO privado.reembolsos_cobros_confirmados VALUES(100,10000,'confirmacion-cobro-externa',now());
 INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES('${ids.ajeno}','supervisor_operaciones','${ids.admin}');`);
});
prueba('sin cobro externo no se inventan pagos; importe máximo e idempotencia de solicitud',()=>{
 sql('DELETE FROM privado.reembolsos_cobros_confirmados;');
 falla("SELECT public.reembolso_solicitar(100,'Motivo suficiente',10,'sin-cobro');",'cliente',/cobrado/);
 sql("INSERT INTO privado.reembolsos_cobros_confirmados VALUES(100,10000,'cobro-externo',now());");
 falla("SELECT public.reembolso_solicitar(100,'Motivo suficiente',10001,'exceso');",'cliente',/cobrado/);
 falla("SELECT public.reembolso_solicitar(100,'Motivo suficiente',1,'ajeno');",'ajeno',/acceso/);
 const i=solicitar();
 assert.equal(sql("SELECT public.reembolso_solicitar(100,'Motivo de prueba suficiente',100,'solicitud-1');",'cliente'),i);
 falla("SELECT public.reembolso_solicitar(100,'Motivo de prueba suficiente',101,'solicitud-1');",'cliente',/Idempotencia/);
 falla(`SELECT public.interno_instruir_reembolso('${i}');`,'admin',/Transicion/);
 evaluar(i);sql(`SELECT public.interno_evaluar_reembolso('${i}','rechazado');`,'admin');
 falla(`SELECT public.interno_aprobar_reembolso('${i}');`,'admin',/Transicion/);
});
prueba('doble aprobación separada y saldo de banco cero sin confirmación externa',()=>{
 const i=solicitar(1000);evaluar(i);
 sql(`SELECT public.interno_aprobar_reembolso('${i}');`,'admin');
 assert.equal(sql(`SELECT estado FROM public.reembolsos WHERE id='${i}';`),'en_evaluacion');
 falla(`SELECT public.interno_aprobar_reembolso('${i}');`,'admin',/distinto/);
 sql(`SELECT public.interno_aprobar_reembolso('${i}');`,'ajeno');instruir(i);
 assert.equal(sql("SELECT saldo FROM privado.ledger_saldos() WHERE cuenta='banco_proveedor';"),'0');
 falla(`SELECT privado.reembolso_registrar_resultado('${i}','externo-x','confirmado','x');`,'admin',/permission denied/);
 sql(`DO $$ BEGIN BEGIN PERFORM privado.reembolso_registrar_resultado('${i}','externo-x','confirmado','x'); EXCEPTION WHEN SQLSTATE '42501' THEN RETURN; END; RAISE EXCEPTION 'Se esperaba 42501'; END $$;`,'admin');
 sql(`DO $$ BEGIN
 IF has_function_privilege('authenticated','privado.reembolso_registrar_resultado(uuid,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'Permiso indebido'; END IF;
 END $$;`);
 resultado(i,'confirmado','confirmacion-doble');
 const saldo=sql("SELECT saldo FROM privado.ledger_saldos() WHERE cuenta='banco_proveedor';");
 resultado(i,'confirmado','confirmacion-doble');
 assert.equal(sql("SELECT saldo FROM privado.ledger_saldos() WHERE cuenta='banco_proveedor';"),saldo);
 falla(`SELECT public.interno_conciliar_reembolso('${i}','banco-1');`,'admin',/distinto/);
 sql(`UPDATE public.profiles SET rol='superadmin' WHERE id='${ids.r2}';`);
 sql(`SELECT public.interno_conciliar_reembolso('${i}','banco-1');SELECT public.interno_cerrar_reembolso('${i}');`,'r2');
 assert.equal(sql(`SELECT estado FROM public.reembolsos WHERE id='${i}';`),'cerrado');
});
prueba('fallido se revierte sin banco, reintento y tope de tres intentos',()=>{
 const i=solicitar();aprobar(i);
 const banco=sql("SELECT saldo FROM privado.ledger_saldos() WHERE cuenta='banco_proveedor';");
 for(let n=1;n<=3;n++){instruir(i);resultado(i,'fallido',`fallo-${n}`);resultado(i,'fallido',`fallo-${n}`);assert.equal(sql(`SELECT estado FROM public.reembolsos WHERE id='${i}';`),'aprobado');}
 falla(`SELECT public.interno_instruir_reembolso('${i}');`,'admin',/tope/);
 assert.equal(sql("SELECT saldo FROM privado.ledger_saldos() WHERE cuenta='banco_proveedor';"),banco);
 assert.equal(sql(`SELECT count(*) FROM public.reembolsos_historial WHERE reembolso='${i}' AND idempotencia IS NOT NULL;`),'3');
});
prueba('ledger idempotente, balance diferido e inmutabilidad incluso superusuario',()=>{
 falla("BEGIN; INSERT INTO public.ledger_asientos(concepto,referencia_tipo,referencia_id,idempotencia) VALUES('vacio','x','x','asiento-vacio'); COMMIT;",null,/desbalanceado/);
 const mov=`'[{"cuenta":"ajustes_comerciales","debe":5,"haber":0},{"cuenta":"reembolsos_por_pagar","debe":0,"haber":5}]'::jsonb`;
 const llamada=`SELECT privado.ledger_registrar('prueba','prueba','1','ledger-prueba',${mov});`;
 const id=sql(llamada);assert.equal(sql(llamada),id);
 falla(llamada.replace('"debe":5','"debe":6'),null,/Idempotencia/);
 falla(`BEGIN; INSERT INTO public.ledger_asientos(id,concepto,referencia_tipo,referencia_id,idempotencia) VALUES('00000000-0000-4000-8000-000000000001','x','x','x','desbalance'); INSERT INTO public.ledger_movimientos(asiento,cuenta,debe,haber) VALUES('00000000-0000-4000-8000-000000000001','ajustes_comerciales',1,0); COMMIT;`,null,/desbalanceado/);
 for(const tabla of ['ledger_asientos','ledger_movimientos','reembolsos_historial']){
  for(const operacion of [`UPDATE public.${tabla} SET id=id;`,`DELETE FROM public.${tabla};`,`TRUNCATE public.${tabla} CASCADE;`])falla(operacion,null,/inmutable/);
 }
 falla('UPDATE public.ledger_movimientos SET debe=10;',null,/inmutable/);
 falla(`INSERT INTO public.ledger_movimientos(asiento,cuenta,debe,haber) VALUES('${id}','ajustes_comerciales',1,0);`,null,/sellado/);
 falla(leer(reversion),null,/no se revierte/);
});
prueba('purga optativa de ubicaciones y documentos; anonimización conserva importes y uuid',()=>{
 registrar('r1');
 sql(`INSERT INTO public.entregas(sub_orden_id,repartidor,estado,asignada_en,entregada_en,pago_repartidor,ultima_lat,ultima_lng) VALUES(100,'${ids.r1}','entregada',now()-interval '30 days',now()-interval '20 days',80,25,-100);
 UPDATE public.repartidor_documentos SET estado='rechazado',archivo_registrado_en=now()-interval '20 days';
 SELECT privado.purgar_datos_vencidos();`);
 assert.equal(sql('SELECT ultima_lat FROM public.entregas WHERE sub_orden_id=100;'),'25');
 assert.equal(sql('SELECT count(*) FROM public.storage_purga;'),'0');
 sql("UPDATE public.conservacion_parametros SET dias=1 WHERE dato IN ('ubicacion_entregas','documentos_rechazados'); SELECT privado.purgar_datos_vencidos(); SELECT privado.purgar_datos_vencidos();");
 assert.equal(sql('SELECT ultima_lat IS NULL AND ultima_lng IS NULL FROM public.entregas WHERE sub_orden_id=100;'),'t');
 assert.equal(sql('SELECT count(*) FROM public.storage_purga;'),'2');
 // Otro documento se retira por anonimización aunque no haya plazo configurado.
 sql(`UPDATE public.repartidor_documentos SET archivo_ruta='${ruta('r1')}' WHERE repartidor='${ids.r1}' AND tipo='identificacion';
 UPDATE public.repartidores SET ultima_lat=25,ultima_lng=-100;
 SELECT privado.anonimizar_cuenta('${ids.r1}'); SELECT privado.anonimizar_cuenta('${ids.r1}');`);
 const r=json(`SELECT to_jsonb(r) FROM public.repartidores r WHERE usuario_id='${ids.r1}';`);
 assert.equal(r.nombre_publico,'Repartidor anonimizado');assert.equal(r.telefono,'0000000');assert.equal(r.disponible,false);assert.equal(r.estado,'suspendido');assert.equal(r.ultima_lat,null);
 assert.equal(sql('SELECT pago_repartidor FROM public.entregas WHERE sub_orden_id=100;'),'80');
 assert.equal(sql(`SELECT count(*) FROM public.repartidor_documentos WHERE repartidor='${ids.r1}' AND archivo_ruta IS NOT NULL;`),'0');
 assert.equal(sql('SELECT count(*) FROM public.reembolsos WHERE importe>0;'),'3');
});
prueba('evidencias vencidas: se conserva el evento y se retira únicamente la ruta',()=>{
 sql("UPDATE public.conservacion_parametros SET dias=NULL;");
 const i=sql(`SELECT (public.incidente_reportar('producto_danado','Descripcion suficiente de prueba',100)->>'id')::bigint;`,'cliente');
 const ruta=`${ids.cliente}/${i}/00000000-0000-4000-8000-000000000001.pdf`;
 sql(`INSERT INTO storage.objects(bucket_id,name) VALUES('incidentes-evidencia','${ruta}');`,'cliente');
 sql(`SELECT public.incidente_adjuntar_evidencia(${i},'${ruta}');`,'cliente');
 for(const estado of ['en_atencion','resuelto','cerrado'])sql(`SELECT public.incidente_cambiar_estado(${i},'${estado}','Resolucion humana registrada');`,'admin');
 sql(`UPDATE public.incidentes SET actualizado_en=now()-interval '20 days' WHERE id=${i}; SELECT privado.purgar_datos_vencidos();`);
 assert.equal(sql(`SELECT ruta FROM public.incidentes_evidencias WHERE incidente_id=${i};`),ruta);
 sql("UPDATE public.conservacion_parametros SET dias=1 WHERE dato='evidencias_incidentes'; SELECT privado.purgar_datos_vencidos(); SELECT privado.purgar_datos_vencidos();");
 assert.equal(sql(`SELECT ruta IS NULL FROM public.incidentes_evidencias WHERE incidente_id=${i};`),'t');
 assert.equal(sql(`SELECT count(*) FROM public.storage_purga WHERE bucket='incidentes-evidencia' AND ruta='${ruta}';`),'1');
 assert.equal(sql(`SELECT count(*) FROM public.incidentes_eventos WHERE incidente_id=${i};`),'4');
 falla(`UPDATE public.incidentes_evidencias SET subido_por='${ids.admin}' WHERE incidente_id=${i};`,null,/inmutable/);
 falla('TRUNCATE public.incidentes_evidencias;',null,/inmutable/);
});
prueba('restricciones de importes y estado; nadie escribe reembolsos mediante tablas',()=>{
 for(const importe of ['0','-1',"'NaN'::numeric",'1.001'])falla(`SELECT public.reembolso_solicitar(100,'Motivo suficiente',${importe},'invalido-${importe.replaceAll("'",'')}');`,'cliente');
 falla("UPDATE public.reembolsos SET estado='confirmado';",'admin',/permission denied/);
 falla("UPDATE public.reembolsos SET estado='desconocido';",null,/check constraint/);
 falla('SELECT privado.purgar_datos_vencidos();','cliente',/permission denied/);
});
