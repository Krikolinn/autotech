// Delivery: Postgres real local, sin conexiones remotas.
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
 INSERT INTO public.profiles(id,rol) VALUES ${Object.entries(ids).map(([n,id])=>`('${id}','${n==='admin'?'superadmin':n==='negocio'?'empleado':'cliente'}')`).join(',')};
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
prueba('Storage: privado, propio sí, ajeno no, revisor solo lectura y aprobación exige archivo',()=>{
 sql("SELECT public.repartidor_registrarse('independiente','Persona','8112345678'); SELECT public.repartidor_registrar_documento('identificacion');",'r1');
 const d=sql('SELECT id FROM public.repartidor_documentos;');
 falla(`SELECT public.interno_revisar_documento_repartidor(${d},'aprobado');`,'admin',/archivo/);
 adjuntar('r1');
 assert.equal(sql('SELECT count(*) FROM storage.objects;','r1'),'1');
 assert.equal(sql('SELECT count(*) FROM storage.objects;','r2'),'0');
 sql(`INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES('${ids.ajeno}','revisar_repartidores','${ids.admin}');`);
 assert.equal(sql('SELECT count(*) FROM storage.objects;','ajeno'),'1');
 falla(`INSERT INTO storage.objects(bucket_id,name) VALUES('repartidor-documentos','${ruta('r2')}');`,'r1');
 sql(`DELETE FROM storage.objects WHERE name='${ruta('r1')}';`,'ajeno');
 assert.equal(sql('SELECT count(*) FROM storage.objects;'),'1');
 sql(`SELECT public.interno_revisar_documento_repartidor(${d},'aprobado');`,'ajeno');
 assert.ok(json('SELECT public.mis_notificaciones();','r1').some(n=>n.evento==='delivery_documento_revisado'));
 assert.ok(!json('SELECT public.mis_notificaciones();','r2').some(n=>n.evento==='delivery_documento_revisado'));
 sql(`DELETE FROM storage.objects WHERE name='${ruta('r1')}';`,'r1');
 assert.equal(sql('SELECT count(*) FROM storage.objects;'),'0');
 assert.equal(sql("SELECT public::text||':'||file_size_limit FROM storage.buckets WHERE id='repartidor-documentos';"),'false:5242880');
});
prueba('tarifas: negocio > general > ajuste, auditoría, permisos y tarifa copiada',()=>{
 registrar('r1'); ofrecer(); assert.equal(sql('SELECT pago_repartidor FROM public.ofertas_entrega;'),'80.00');
 sql("UPDATE public.ofertas_entrega SET estado='expirada';");
 const general=sql("SELECT public.admin_guardar_tarifa_delivery('envio_directo',200,0,0,50);",'admin');
 ofrecer(); assert.equal(sql("SELECT pago_repartidor FROM public.ofertas_entrega WHERE estado='ofrecida';"),'100.00');
 sql("UPDATE public.ofertas_entrega SET estado='expirada';");
 const negocio=sql("SELECT public.negocio_guardar_tarifa_delivery(1,'envio_directo',300,0,0,50);",'negocio');
 ofrecer(); assert.equal(sql("SELECT pago_repartidor FROM public.ofertas_entrega WHERE estado='ofrecida';"),'150.00');
 const e=aceptar(); assert.equal(sql(`SELECT tarifa_id FROM public.entregas WHERE id=${e};`),negocio);
 assert.notEqual(general,negocio);
 falla("SELECT public.admin_guardar_tarifa_delivery('envio_directo',1,0,0,50);",'negocio');
 falla("SELECT public.negocio_guardar_tarifa_delivery(1,'envio_directo',1,0,0,50);",'ajeno');
 falla("INSERT INTO public.delivery_tarifas(modalidad,base,por_km,minimo,porcentaje_repartidor) VALUES('envio_directo',1,0,0,50);",'admin');
 assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='delivery_guardar_tarifa';"),'2');
 sql(`UPDATE public.personal_refaccionaria SET rol_negocio='empleado' WHERE usuario_id='${ids.negocio}';`);
 falla("SELECT public.negocio_guardar_tarifa_delivery(1,'envio_directo',1,0,0,50);",'negocio',/administradores/);
 assert.ok(json('SELECT public.mis_notificaciones();','r1').some(n=>n.evento==='delivery_asignada'));
 assert.ok(!json('SELECT public.mis_notificaciones();','cliente').some(n=>n.evento==='delivery_oferta'));
});
function entregar(){registrar('r1');ofrecer();const e=aceptar();sql(`SELECT public.repartidor_confirmar_recogida(${e}); SELECT public.repartidor_confirmar_entrega(${e},'123456');`,'r1');return e;}
prueba('liquidaciones: agrupa sin duplicar, doble control, anulación libera y pago solo externo',()=>{
 entregar();
 sql(`INSERT INTO public.sub_ordenes_envio(id,pedido_id,refaccionaria_id,estado,costo_envio) VALUES(101,100,1,'Entregada',50); INSERT INTO public.entregas(sub_orden_id,repartidor,estado,pago_repartidor,entregada_en,ganancia_registrada_en) VALUES(101,'${ids.r1}','entregada',40,now(),now());`);
 sql(`INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES('${ids.ajeno}','supervisor_operaciones','${ids.admin}');`);
 const generar="SELECT public.interno_generar_liquidaciones(current_date-1,current_date+1);";
 const [l]=json(generar,'admin');assert.equal(json(generar,'admin').length,0);
 assert.equal(sql('SELECT count(*) FROM public.delivery_liquidacion_partidas;'),'2');
 assert.equal(sql(`SELECT total FROM public.delivery_liquidaciones WHERE id=${l};`),'120.00');
 falla(`SELECT public.interno_aprobar_liquidacion(${l});`,'admin',/Doble control/);
 falla(`SELECT public.interno_marcar_liquidacion_pagada(${l},'transferencia');`,'ajeno',/aprobación/);
 sql(`SELECT public.interno_aprobar_liquidacion(${l}); SELECT public.interno_anular_liquidacion(${l});`,'ajeno');
 assert.equal(sql('SELECT count(*) FROM public.delivery_liquidacion_partidas;'),'0');
 const [n]=json(generar,'admin'); assert.notEqual(l,n);
 sql(`SELECT public.interno_aprobar_liquidacion(${n}); SELECT public.interno_marcar_liquidacion_pagada(${n},'TRANSFERENCIA-EXTERNA-1');`,'ajeno');
 falla(`SELECT public.interno_anular_liquidacion(${n});`,'admin');
 const panel=json('SELECT public.repartidor_mi_panel();','r1');assert.equal(panel.liquidaciones.length,2);assert.equal(panel.liquidaciones[0].estado,'pagada');
 assert.equal(json('SELECT public.repartidor_mi_panel();','r2').liquidaciones.length,0);
 assert.equal(sql('SELECT count(*) FROM public.delivery_liquidaciones;','r2'),'0');
 assert.ok(json('SELECT public.mis_notificaciones();','r1').some(n=>n.evento==='delivery_liquidacion'));
 falla(generar,'r1');
});
prueba('eventos delivery: oferta privada y estados al cliente, negocio y repartidor',()=>{
 entregar();
 for(const u of ['r1','cliente','negocio']) {
 const n=json('SELECT public.mis_notificaciones();',u);
 for(const evento of ['delivery_asignada','delivery_en_camino','delivery_entregada']) assert.ok(n.some(x=>x.evento===evento),u+evento);
 }
 assert.ok(!json('SELECT public.mis_notificaciones();','r2').some(n=>n.evento.startsWith('delivery_')));
});
prueba('cancelación notifica a los interesados y no a otros repartidores',()=>{
 registrar('r1');ofrecer();const e=aceptar();
 sql(`SELECT public.negocio_cancelar_entrega(${e},'Reasignación');`,'negocio');
 for(const u of ['r1','cliente','negocio']) assert.ok(json('SELECT public.mis_notificaciones();',u).some(n=>n.evento==='delivery_cancelada'));
 assert.ok(!json('SELECT public.mis_notificaciones();','r2').some(n=>n.evento==='delivery_cancelada'));
});
prueba('reversión limpia y restaura exactamente las funciones y CHECK previos',()=>{
 const previas=json('SELECT jsonb_object_agg(clave,definicion) FROM privado.delivery_comercial_respaldo;');
 sql(leer('supabase/operaciones/reversion_delivery_comercial_20261124.sql'));
 for(const [firma,def] of Object.entries(previas)) {
 if(firma.startsWith('notificaciones_')) assert.equal(sql(`SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.notificaciones'::regclass AND conname='${firma}';`),def);
 // sql() recorta el salto final que pg_get_functiondef siempre añade; se compara el mismo texto sin él.
 else assert.equal(sql(`SELECT pg_get_functiondef('${firma}'::regprocedure);`),def.trimEnd());
 }
 assert.equal(sql("SELECT to_regclass('public.delivery_liquidaciones') IS NULL AND to_regclass('public.delivery_tarifas') IS NULL;"),'t');
 assert.equal(sql("SELECT count(*) FROM storage.buckets WHERE id='repartidor-documentos';"),'0');
 sql(leer('supabase/migrations/20261124_delivery_comercial.sql'));
});
