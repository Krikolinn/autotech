// Fase 5-B: incidentes y conducta. Cadena y helpers de operaciones-repartidores; Postgres real local.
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
  'supabase/migrations/20261130_incidentes_conducta.sql',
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
 sql(`BEGIN;
 ALTER TABLE public.incidentes_eventos DISABLE TRIGGER historia_inmutable;
 ALTER TABLE public.incidentes_evidencias DISABLE TRIGGER historia_inmutable;
 ALTER TABLE public.reportes_conducta_historial DISABLE TRIGGER historia_inmutable;
 TRUNCATE public.incidentes,public.reportes_conducta RESTART IDENTITY CASCADE;
 TRUNCATE storage.objects; TRUNCATE public.refaccionarias,public.establecimientos_servicio,public.categorias,public.profiles,auth.users RESTART IDENTITY CASCADE;
 ALTER TABLE public.incidentes_eventos ENABLE ALWAYS TRIGGER historia_inmutable;
 ALTER TABLE public.incidentes_evidencias ENABLE ALWAYS TRIGGER historia_inmutable;
 ALTER TABLE public.reportes_conducta_historial ENABLE ALWAYS TRIGGER historia_inmutable;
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


const migracion='supabase/migrations/20261130_incidentes_conducta.sql';
const reversion='supabase/operaciones/reversion_incidentes_conducta_20261130.sql';
const asistencia='Si hay riesgo para la vida llama al 911. Una persona de AutoTech te contactará.';
function abrir(tipo='producto_danado',u='cliente',afectado='NULL') {
 return json(`SELECT public.incidente_reportar('${tipo}','Descripción suficiente del incidente',100,NULL,${afectado});`,u);
}
function cambiar(i,estado,u='admin',texto='Resolución humana registrada') {
 sql(`SELECT public.incidente_cambiar_estado(${i},'${estado}','${texto}');`,u);
}
function permiso(u='ajeno') {
 sql(`INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES('${ids[u]}','atender_conducta','${ids.admin}');`);
}
function reportar(u='cliente') {
 return json(`SELECT public.conducta_reportar('acoso','Solicito atención humana confidencial','${ids.r1}',100);`,u);
}
function idReporte(folio) {return sql(`SELECT id FROM public.reportes_conducta WHERE folio='${folio}';`);}
function rutaEvidencia(i,u='cliente') {return `${ids[u]}/${i}/00000000-0000-4000-8000-000000000001.pdf`;}
function subir(i,u='cliente') {
 const ruta=rutaEvidencia(i,u);
 sql(`INSERT INTO storage.objects(bucket_id,name) VALUES('incidentes-evidencia','${ruta}');`,u);
 sql(`SELECT public.incidente_adjuntar_evidencia(${i},'${ruta}');`,u);
 return ruta;
}
prueba('estados: historial completo, apelación del reportante y revisión por otra persona',()=>{
 const i=abrir().id;
 falla(`SELECT public.incidente_cambiar_estado(${i},'resuelto','Resolución humana registrada');`,'negocio',/Transicion/);
 cambiar(i,'en_atencion','negocio');
 falla(`SELECT public.incidente_cambiar_estado(${i},'resuelto','');`,'negocio',/Resolucion/);
 cambiar(i,'escalado','negocio'); cambiar(i,'en_atencion','admin'); cambiar(i,'resuelto','admin');
 falla(`SELECT public.incidente_cambiar_estado(${i},'apelado','Solicito otra revisión');`,'ajeno',/reportante/);
 cambiar(i,'apelado','cliente');
 falla(`SELECT public.incidente_cambiar_estado(${i},'en_atencion');`,'admin',/Revisor distinto/);
 cambiar(i,'en_atencion','negocio'); cambiar(i,'resuelto','negocio'); cambiar(i,'cerrado');
 assert.deepEqual(json(`SELECT jsonb_agg(a ORDER BY id) FROM public.incidentes_eventos WHERE incidente_id=${i};`),['abierto','en_atencion','escalado','en_atencion','resuelto','apelado','en_atencion','resuelto','cerrado']);
 for(const s of [`UPDATE public.incidentes_eventos SET texto='Alterado' WHERE incidente_id=${i};`,`DELETE FROM public.incidentes_eventos WHERE incidente_id=${i};`,'TRUNCATE public.incidentes_eventos;'])falla(s,null,/inmutable/);
 falla(`SELECT public.incidente_cambiar_estado(${i},'en_atencion');`,'admin',/Transicion/);
});
prueba('descarte, afectado, apelación fuera de plazo y cierre de sistema',()=>{
 const i=abrir('producto_incorrecto','cliente',`'${ids.r2}'`).id;
 cambiar(i,'descartado','negocio'); cambiar(i,'apelado','r2'); cambiar(i,'en_atencion','admin'); cambiar(i,'descartado','admin');
 sql("UPDATE public.parametros_operativos SET valor=0.000000001 WHERE clave='plazo_impugnacion_dias';");
 falla(`SELECT public.incidente_cambiar_estado(${i},'apelado');`,'cliente',/Plazo/);
 assert.equal(sql('SELECT privado.incidentes_cerrar_vencidos();'),'1');
 assert.equal(sql('SELECT privado.incidentes_cerrar_vencidos();'),'0');
 sql("UPDATE public.parametros_operativos SET valor=30 WHERE clave='plazo_impugnacion_dias';");
});
prueba('accidente y emergencia: criticidad forzada, mensaje exacto y atención humana',()=>{
 for(const tipo of ['accidente','emergencia']) {
  const r=abrir(tipo); assert.deepEqual(r,{id:r.id,asistencia});
  const i=json(`SELECT to_jsonb(i) FROM public.incidentes i WHERE id=${r.id};`);
  assert.equal(i.severidad,'critica'); assert.equal(i.responsable_rol,'plataforma'); assert.equal(i.estado,'abierto'); assert.equal(i.resolucion,null); assert.equal(i.bloqueo_critico,false);
  assert.equal(sql(`SELECT abs(extract(epoch FROM vence_atencion_en-creado_en))-3600<1 FROM public.incidentes WHERE id=${r.id};`),'t');
  falla(`SELECT public.incidente_cambiar_estado(${r.id},'en_atencion');`,'negocio',/permiso/);
  cambiar(r.id,'en_atencion'); cambiar(r.id,'resuelto');
 }
 assert.equal(sql("SELECT count(*) FROM public.cuentas_estado WHERE estado='desactivada';"),'0');
});
prueba('aislamiento, reportantes autorizados, negocio no crítico y escalamiento idempotente',()=>{
 registrar('r1'); registrar('r2'); ofrecer(); aceptar();
 const i=abrir().id;
 for(const u of ['ajeno','r2']) {
  assert.equal(sql(`SELECT count(*) FROM public.incidentes WHERE id=${i};`,u),'0');
  falla(`SELECT public.incidente_cambiar_estado(${i},'en_atencion');`,u,/permiso/);
  falla(`SELECT public.incidente_reportar('no_entregado','Descripción del incidente ajeno',100);`,u,/acceso/);
 }
 assert.equal(abrir('no_entregado','r1').id>0,true);
 assert.equal(abrir('no_entregado','negocio').id>0,true);
 const j=abrir('no_entregado','admin').id; assert.equal(sql(`SELECT rol_reportante FROM public.incidentes WHERE id=${j};`),'plataforma');
 cambiar(i,'en_atencion','negocio');
 sql("UPDATE public.incidentes SET vence_atencion_en=now()-interval '1 hour';");
 const total=sql("SELECT count(*) FROM public.incidentes WHERE estado IN ('abierto','en_atencion');");
 assert.equal(sql('SELECT privado.incidentes_escalar_vencidos();'),total); assert.equal(sql('SELECT privado.incidentes_escalar_vencidos();'),'0');
 assert.equal(sql("SELECT count(*) FROM public.incidentes_eventos WHERE a='escalado';"),total);
 falla('SELECT privado.incidentes_escalar_vencidos();','cliente');
 falla(`UPDATE public.incidentes SET estado='cerrado' WHERE id=${i};`,'cliente');
 // Plazo técnico configurable por tipo al abrir, sin reinterpretarlo como plazo legal.
 sql("UPDATE public.incidentes_plazos SET horas_atencion=2.5 WHERE tipo='no_entregado';");
 const k=abrir('no_entregado').id;
 assert.equal(sql(`SELECT abs(extract(epoch FROM vence_atencion_en-creado_en))-9000<1 FROM public.incidentes WHERE id=${k};`),'t');
 sql("UPDATE public.incidentes_plazos SET horas_atencion=24 WHERE tipo='no_entregado';");
});
prueba('fraude: solo supervisor marca bloqueo; reactivación denegada hasta cierre',()=>{
 const i=abrir('fraude_abuso','cliente',`'${ids.r1}'`).id;
 falla(`SELECT public.interno_incidente_bloqueo(${i},true);`,'negocio');
 sql(`SELECT public.interno_incidente_bloqueo(${i},true);`,'admin');
 sql(`SELECT public.admin_suspender_cuenta('${ids.r1}','Suspensión administrativa de prueba');`,'admin');
 falla(`SELECT public.admin_reactivar_cuenta('${ids.r1}','Reactivación de prueba');`,'admin',/bloqueo critico/);
 cambiar(i,'en_atencion'); cambiar(i,'resuelto');
 falla(`SELECT public.admin_reactivar_cuenta('${ids.r1}','Reactivación de prueba');`,'admin',/bloqueo critico/);
 cambiar(i,'cerrado'); sql(`SELECT public.admin_reactivar_cuenta('${ids.r1}','Reactivación de prueba');`,'admin');
 assert.equal(sql(`SELECT estado FROM public.cuentas_estado WHERE usuario_id='${ids.r1}';`),'activa');
 falla(`SELECT public.interno_incidente_bloqueo(${i},true);`,'admin',/Bloqueo/);
});
prueba('evidencias: carpeta propia visible, restricciones de lectura, rutas y sesión revocada',()=>{
 const i=abrir().id,ruta=subir(i);
 assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='incidentes-evidencia';`,'cliente'),'1');
 for(const u of ['ajeno','r1','admin','negocio']) {
  assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='incidentes-evidencia';`,u),'0');
  falla(`INSERT INTO storage.objects(bucket_id,name) VALUES('incidentes-evidencia','${ruta}');`,u);
 }
 falla(`INSERT INTO storage.objects(bucket_id,name) VALUES('incidentes-evidencia','${rutaEvidencia(i,'ajeno')}');`,'ajeno');
 falla(`INSERT INTO storage.objects(bucket_id,name) VALUES('incidentes-evidencia','${ids.cliente}/${i}/mal.pdf');`,'cliente');
 falla(`SELECT public.incidente_adjuntar_evidencia(${i},'${ruta}');`,'admin',/autorizada/);
 falla('DELETE FROM public.incidentes_evidencias;',null,/inmutable/);
 assert.equal(sql(`SELECT public FROM storage.buckets WHERE id='incidentes-evidencia';`),'f');
 assert.equal(sql(`SELECT file_size_limit FROM storage.buckets WHERE id='incidentes-evidencia';`),'5242880');
 assert.deepEqual(json(`SELECT to_jsonb(allowed_mime_types) FROM storage.buckets WHERE id='incidentes-evidencia';`),['image/jpeg','image/png','application/pdf']);
 const claims=`SET LOCAL request.jwt.claims='{"session_id":"00000000-0000-4000-8000-000000000099"}';`;
 assert.equal(sql(`${claims} SELECT count(*) FROM storage.objects WHERE bucket_id='incidentes-evidencia';`,'cliente'),'0');
 falla(`${claims} INSERT INTO storage.objects(bucket_id,name) VALUES('incidentes-evidencia','${ids.cliente}/${i}/00000000-0000-4000-8000-000000000002.pdf');`,'cliente');
 falla(`${claims} SELECT public.incidente_adjuntar_evidencia(${i},'${ruta}');`,'cliente',/sesion_revocada/);
});
prueba('conducta: anonimato, permiso explícito, proyección y lecturas auditadas',()=>{
 const reporte=reportar(),i=idReporte(reporte.folio);
 assert.deepEqual(Object.keys(reporte).sort(),['estado','folio']); assert.equal(reporte.estado,'recibido');
 for(const u of ['r1','admin','negocio','ajeno']) {
  assert.equal(sql('SELECT count(folio) FROM public.reportes_conducta;',u),'0');
  falla(`SELECT public.interno_conducta_tomar(${i});`,u,/atender_conducta/);
 }
 assert.deepEqual(json('SELECT public.conducta_mis_reportes();','cliente'),[reporte]);
 assert.equal(sql('SELECT folio FROM public.reportes_conducta;','cliente'),reporte.folio);
 falla('SELECT descripcion FROM public.reportes_conducta;','cliente');
 falla('SELECT denunciante FROM public.reportes_conducta;','cliente');
 assert.equal(sql('SELECT count(*) FROM public.reportes_conducta_historial;','cliente'),'0');
 permiso();
 const antes=Number(sql(`SELECT count(*) FROM public.reportes_conducta_historial WHERE accion='lectura';`));
 assert.equal(sql('SELECT folio FROM public.reportes_conducta;','ajeno'),reporte.folio);
 assert.equal(Number(sql(`SELECT count(*) FROM public.reportes_conducta_historial WHERE accion='lectura';`)),antes+1);
 const detalle=json(`SELECT public.interno_conducta_tomar(${i});`,'ajeno');
 assert.equal(detalle.tipo,'acoso'); assert.equal(detalle.denunciante,undefined); assert.equal(detalle.estado,'en_atencion');
 sql(`SELECT public.interno_conducta_registrar(${i},'Nota de atención humana','concluido');`,'ajeno');
 assert.equal(json('SELECT public.conducta_mis_reportes();','cliente')[0].estado,'concluido');
 assert.equal(sql(`SELECT count(*) FROM public.reportes_conducta_historial WHERE actor='${ids.ajeno}' AND accion='lectura';`),'3');
 falla("UPDATE public.reportes_conducta_historial SET texto='Alteración';",null,/inmutable/);
 falla('TRUNCATE public.reportes_conducta_historial;',null,/inmutable/);
 sql("UPDATE public.operadores_internos SET revocado_en=now() WHERE permiso='atender_conducta';");
 falla(`SELECT public.interno_conducta_tomar(${i});`,'ajeno',/atender_conducta/);
 assert.equal(sql('SELECT count(folio) FROM public.reportes_conducta;','ajeno'),'0');
 permiso('r1'); assert.equal(json(`SELECT public.interno_conducta_tomar(${i});`,'r1').denunciante,undefined);
 falla(leer(reversion),null,/no se revierte/);
});
prueba('restricciones humanas de cliente y negocio filtran ofertas y se levantan',()=>{
 registrar('r1'); registrar('r2'); permiso();
 const i=idReporte(reportar().folio);
 for(const [tipo,contraparte] of [['cliente',ids.cliente],['negocio','1']]) {
  const r=sql(`SELECT public.interno_conducta_aplicar_restriccion(${i},'${ids.r1}','${tipo}','${contraparte}');`,'ajeno');
  ofrecer(); assert.equal(oferta('r1'),''); assert.notEqual(oferta('r2'),'');
  sql("UPDATE public.ofertas_entrega SET estado='retirada';");
  falla(`SELECT public.interno_conducta_levantar_restriccion(${r});`,'admin',/atender_conducta/);
  sql(`SELECT public.interno_conducta_levantar_restriccion(${r});`,'ajeno');
  ofrecer(); assert.notEqual(oferta('r1'),''); assert.notEqual(oferta('r2'),'');
  sql("UPDATE public.ofertas_entrega SET estado='retirada';");
 }
 assert.equal(sql("SELECT count(*) FROM public.reportes_conducta_historial WHERE accion='restriccion_aplicada';"),'2');
 assert.equal(sql("SELECT count(*) FROM public.reportes_conducta_historial WHERE accion='restriccion_levantada';"),'2');
});
prueba('reversión se niega con incidentes, y reversión limpia permite reaplicar',()=>{
 const anterior=json("SELECT jsonb_object_agg(clave,definicion) FROM privado.incidentes_conducta_respaldo;");
 sql(leer(reversion));
 assert.equal(sql("SELECT to_regclass('public.incidentes') IS NULL;"),'t');
 for(const firma of ['public.admin_reactivar_cuenta(uuid,text)','public.negocio_solicitar_repartidor(bigint)'])assert.equal(sql(`SELECT pg_get_functiondef('${firma}'::regprocedure);`),anterior[firma].trim());
 for(const nombre of ['operadores_internos_permiso_check','notificaciones_evento_check'])assert.equal(sql(`SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='${nombre}';`),anterior[nombre]);
 sql(leer(migracion)); assert.equal(sql('SELECT count(*) FROM public.incidentes_plazos;'),'12');
 abrir(); falla(leer(reversion),null,/no se revierte/);
});
