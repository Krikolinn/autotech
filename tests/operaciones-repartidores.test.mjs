// Fase 4: documentos legales de Delivery y derecho de acceso (ARCO) con datos de Delivery. Postgres real local.
import {test,before,beforeEach,after} from 'node:test';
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
before(async()=>{if(!skip)pg=await crearPostgresLocal({binarios,archivos:ARCHIVOS});});
after(()=>pg?.detener());
beforeEach(()=>{if(skip)return;
 sql(`TRUNCATE storage.objects; TRUNCATE public.refaccionarias,public.establecimientos_servicio,public.categorias,public.profiles,auth.users RESTART IDENTITY CASCADE;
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
 UPDATE public.productos SET stock_actual=stock_actual-1,stock_reservado=1 WHERE id=1;`);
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


const migracion='supabase/migrations/20261129_operaciones_repartidores.sql';
const reversion='supabase/operaciones/reversion_operaciones_repartidores_20261129.sql';
function actividad(tipo,clave='00000000-0000-4000-8000-000000000001',u='r1') {
 return json(`SELECT to_jsonb(public.repartidor_registrar_actividad('${tipo}','${clave}'));`,u);
}
function evento(tipo,en,u='r1',entrega='NULL') {
 sql(`INSERT INTO public.repartidor_eventos(repartidor,tipo,origen,ocurrido_en,entrega_id) VALUES('${ids[u]}','${tipo}','sistema','${en}',${entrega});`);
}
function tiempos(desde,hasta){return json(`SELECT privado.repartidor_tiempos('${ids.r1}','${desde}','${hasta}');`);}
function supervisor(){sql(`INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES('${ids.ajeno}','supervisor_operaciones','${ids.admin}'),('${ids.ajeno}','revisar_repartidores','${ids.admin}');`);}
prueba('actividad: idempotencia, conexión implícita, reloj del servidor y permisos',()=>{
 registrar('r1'); const e=actividad('latido'); assert.equal(e.tipo,'latido');
 assert.deepEqual(actividad('desconexion'),e);
 assert.equal(sql(`SELECT count(*) FROM public.repartidor_eventos WHERE repartidor='${ids.r1}' AND tipo='conexion';`),'1');
 assert.equal(sql(`SELECT abs(extract(epoch FROM now()-ocurrido_en))<10 FROM public.repartidor_eventos WHERE id=${e.id};`),'t');
 falla(`SELECT public.repartidor_registrar_actividad('entrega','00000000-0000-4000-8000-000000000002');`,'r1',/22023|Actividad/);
 falla(`INSERT INTO public.repartidor_eventos(repartidor,tipo,origen,ocurrido_en) VALUES('${ids.r1}','conexion','repartidor','2000-01-01');`,'r1');
 falla(`UPDATE public.repartidor_eventos SET ocurrido_en='2000-01-01' WHERE id=${e.id};`,null,/inmutable/);
 falla(`DELETE FROM public.repartidor_eventos WHERE id=${e.id};`,null,/inmutable/);
});
prueba('tiempos: gracia, reconexión duplicada, recorte de medianoche y disponibilidad conectada',()=>{
 registrar('r1');
 evento('disponible','2020-01-01 23:00:00+00'); evento('conexion','2020-01-01 23:59:00+00');
 evento('conexion','2020-01-01 23:59:30+00'); evento('latido','2020-01-02 00:01:00+00');
 assert.deepEqual(tiempos('2020-01-01 00:00+00','2020-01-02 00:00+00'),{conectado:60,disponible:60,trabajado:0});
 assert.deepEqual(tiempos('2020-01-02 00:00+00','2020-01-03 00:00+00'),{conectado:180,disponible:180,trabajado:0});
 evento('aceptacion','2020-01-02 01:00+00','r1','999'); evento('entrega','2020-01-02 01:10+00','r1','999');
 evento('aceptacion','2020-01-02 02:00+00','r1','998'); evento('cancelacion','2020-01-02 02:05+00','r1','998');
 const t=tiempos('2020-01-02 00:00+00','2020-01-03 00:00+00'); assert.equal(t.trabajado,900); assert.notEqual(t.trabajado,t.conectado);
});
prueba('eventos de sistema: disponibilidad, aceptación, recogida, entrega y cuenta',()=>{
 registrar('r1'); ofrecer(); const e=aceptar();
 sql(`SELECT public.repartidor_confirmar_recogida(${e});`,'r1');
 // El flujo de entrega mantiene sus validaciones comerciales; aquí se verifica su transición SQL real.
 sql(`UPDATE public.entregas SET estado='entregada',entregada_en=now() WHERE id=${e};`);
 sql(`SELECT public.admin_suspender_cuenta('${ids.r1}','Suspensión de prueba'); SELECT public.admin_reactivar_cuenta('${ids.r1}','Reactivación de prueba');`,'admin');
 const tipos=json(`SELECT jsonb_agg(tipo) FROM public.repartidor_eventos WHERE repartidor='${ids.r1}';`);
 for(const t of ['disponible','no_disponible','aceptacion','recogida','entrega','suspension','reactivacion'])assert.ok(tipos.includes(t),t);
});
prueba('ingresos exactos, doble control, ajustes protegidos y retenciones desconocidas',()=>{
 registrar('r1'); supervisor(); ofrecer(); const e=aceptar();
 sql(`UPDATE public.entregas SET estado='entregada',entregada_en=now() WHERE id=${e};`);
 const a=sql(`SELECT public.interno_proponer_ajuste_ingreso('${ids.r1}',12.34,'Compensación de prueba');`,'admin');
 falla(`SELECT public.interno_resolver_ajuste_ingreso(${a},'aprobado');`,'admin',/Doble control/);
 sql(`SELECT public.interno_resolver_ajuste_ingreso(${a},'aprobado');`,'ajeno');
 falla(`UPDATE public.repartidor_ajustes_ingreso SET importe=999 WHERE id=${a};`,null,/inmutable/);
 falla(`UPDATE public.repartidor_ajustes_ingreso SET estado='rechazado' WHERE id=${a};`,null,/inmutable/);
 const i=json(`SELECT privado.repartidor_ingresos('${ids.r1}',now()-interval '1 day',now()+interval '1 day');`);
 assert.equal(i.bruto,Number(sql(`SELECT pago_repartidor FROM public.entregas WHERE id=${e};`))); assert.equal(i.ajustes,12.34); assert.equal(i.neto,i.bruto+12.34); assert.deepEqual(i.no_cuantificados,['retencion_isr_pct','retencion_iva_pct']);
});
prueba('cierres: versiones, huella, umbral configurable, aislamiento y exportación auditada',()=>{
 registrar('r1'); registrar('r2'); evento('conexion','2020-01-01 12:00+00'); evento('desconexion','2020-01-01 12:01+00');
 assert.equal(sql('SELECT public.interno_cerrar_mes(2020,1);','admin'),'1');
 assert.equal(sql('SELECT public.interno_cerrar_mes(2020,1);','admin'),'0');
 let c=json('SELECT public.repartidor_mis_cierres();','r1')[0]; assert.equal(c.datos.indicador_umbral,'no_determinado');
 assert.equal(sql(`SELECT public.interno_verificar_cierre(${c.id});`,'admin'),'t');
 falla(`UPDATE public.repartidor_cierres SET datos='{}' WHERE id=${c.id};`,null,/inmutable/); falla(`DELETE FROM public.repartidor_cierres WHERE id=${c.id};`,null,/inmutable/);
 for(const u of ['r2','cliente','negocio'])assert.equal(sql('SELECT count(*) FROM public.repartidor_cierres;',u),'0');
 falla('SELECT public.interno_exportar_cierres(2020,1);','r1');
 assert.equal(json('SELECT public.interno_exportar_cierres(2020,1);','admin').length,1);
 assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='exportar_cierres_repartidores';"),'1');
 sql("SELECT public.admin_guardar_parametro_economico('salario_minimo_mensual',0,'2019-01-01','Valor de prueba');",'admin');
 assert.equal(sql('SELECT public.interno_cerrar_mes(2020,1);','admin'),'1');
 c=json('SELECT public.repartidor_mis_cierres();','r1')[1]; assert.equal(c.datos.indicador_umbral,'igual_o_superior');
 falla("SELECT public.interno_cerrar_mes(extract(year FROM now() AT TIME ZONE 'America/Mexico_City')::int,extract(month FROM now() AT TIME ZONE 'America/Mexico_City')::int);",'admin',/Mes en curso/);
 falla(leer(reversion),null,/no se revierte/);
});
prueba('impugnación humana: motivo, plazo, separación del decisor y cuenta suspendida',()=>{
 registrar('r1'); supervisor();
 sql(`SELECT public.interno_revisar_repartidor('${ids.r1}','suspendido','Motivo original de prueba');`,'admin');
 const i=sql("SELECT public.repartidor_impugnar('suspension_repartidor','perfil','Solicito revisión humana de esta decisión');",'r1');
 const original=json(`SELECT to_jsonb(i) FROM public.repartidor_impugnaciones i WHERE id=${i};`);
 assert.equal(original.decisor_original,ids.admin); assert.equal(original.motivo_original,'Motivo original de prueba');
 falla(`SELECT public.interno_tomar_impugnacion(${i});`,'admin',/Revisor distinto/);
 sql(`SELECT public.admin_suspender_cuenta('${ids.r1}','Cuenta suspendida por prueba');`,'admin');
 falla("SELECT public.repartidor_impugnar('incidente','libre','Solicito revisión humana de esta decisión');",'r1');
 sql(`SELECT public.interno_tomar_impugnacion(${i}); SELECT public.interno_resolver_impugnacion(${i},'procedente','Se registra para corrección humana posterior');`,'ajeno');
 assert.equal(sql(`SELECT estado FROM public.cuentas_estado WHERE usuario_id='${ids.r1}';`),'desactivada');
 assert.equal(sql(`SELECT count(*) FROM public.notificaciones WHERE evento='delivery_impugnacion' AND destinatario_id='${ids.r1}';`),'1');
 const x=sql(`SELECT public.interno_registrar_impugnacion_externa('${ids.r1}','suspension_cuenta','cuenta','Solicito revisión humana por canal externo');`,'ajeno');
 assert.equal(sql(`SELECT canal FROM public.repartidor_impugnaciones WHERE id=${x};`),'externo');
 sql(`UPDATE public.repartidores SET revisado_en=now()-interval '31 days' WHERE usuario_id='${ids.r1}';`);
 falla(`SELECT public.interno_registrar_impugnacion_externa('${ids.r1}','suspension_repartidor','perfil','Solicito revisión humana por canal externo');`,'ajeno',/Plazo/);
 falla(`UPDATE public.repartidor_impugnaciones_historial SET texto='otro' WHERE impugnacion_id=${i};`,null,/inmutable/);
 falla(leer(reversion),null,/no se revierte/);
});
prueba('retenciones cuantificadas usan tasas por entrega y conservan numeric',()=>{
 registrar('r1'); ofrecer(); const e=aceptar();
 sql(`SELECT public.admin_guardar_parametro_economico('retencion_isr_pct',10,now()-interval '1 day','Tasa de prueba'); SELECT public.admin_guardar_parametro_economico('retencion_iva_pct',5,now()-interval '1 day','Tasa de prueba');`,'admin');
 sql(`UPDATE public.entregas SET estado='entregada',entregada_en=now() WHERE id=${e};`);
 const i=json(`SELECT privado.repartidor_ingresos('${ids.r1}',now()-interval '1 day',now()+interval '1 day');`);
 const esperado=Number(sql(`SELECT round(pago_repartidor*.10,2)+round(pago_repartidor*.05,2) FROM public.entregas WHERE id=${e};`));
 assert.equal(i.deducciones,esperado); assert.equal(i.neto,i.bruto-esperado); assert.deepEqual(i.no_cuantificados,[]);
});
prueba('reversión limpia y reaplicación conservan los CHECK previos',()=>{
 const c=sql("SELECT definicion FROM privado.operaciones_repartidores_respaldo WHERE clave='notificaciones_evento_check';");
 sql(leer(reversion)); assert.equal(sql("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='notificaciones_evento_check';"),c);
 sql(leer(migracion)); assert.equal(sql('SELECT count(*) FROM public.parametros_operativos;'),'2');
});
