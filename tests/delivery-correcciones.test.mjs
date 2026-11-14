// Delivery 20261125 y limpieza E2E: Postgres real local, sin conexiones remotas.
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

let secuencia=100;
function identidadE2E(n,papel){
 const k=String(++secuencia).padStart(12,'0'); ids[n]=`00000000-0000-4000-9000-${k}`;
 sql(`INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${ids[n]}','autotech-e2e-${papel}-00000000-0000-4000-8000-${k}@example.com',now()); INSERT INTO public.profiles(id,rol) VALUES('${ids[n]}','cliente');`);
}
const limpieza=()=>ejecutar(leer('supabase/staging/e2e_limpieza.sql'));
const demo=()=>sql("UPDATE public.refaccionarias SET nombre_comercial='DEMO · Negocio '||id||' Staging' WHERE id IN (1,2);");
const conteo=(t,w='true')=>sql(`SELECT count(*) FROM ${t} WHERE ${w};`);

prueba('migración idempotente: matriz de privilegios y corrección de deriva de service_role',()=>{
 sql('GRANT SELECT ON public.delivery_tarifas TO service_role; GRANT SELECT ON public.entregas TO service_role;');
 sql(leer('supabase/migrations/20261125_delivery_correcciones.sql'));
 sql(leer('supabase/migrations/20261125_delivery_correcciones.sql'));
 for(const t of ['repartidores','ofertas_entrega','entregas','delivery_tarifas','delivery_liquidaciones']){
  assert.equal(sql(`SELECT has_table_privilege('service_role','public.${t}','SELECT,INSERT,UPDATE,DELETE');`),'f',t);
  assert.equal(sql(`SELECT has_table_privilege('authenticated','public.${t}','INSERT,UPDATE,DELETE');`),'f',t);
 }
 assert.equal(sql("SELECT has_table_privilege('anon','public.delivery_tarifas','SELECT') AND NOT has_table_privilege('anon','public.entregas','SELECT');"),'t');
 assert.equal(sql("SELECT count(*) FROM privado.delivery_correcciones_respaldo;"),'1');
 // Una deriva que rompa la matriz hace fallar la migración completa (validación posterior).
 sql('GRANT INSERT ON public.entregas TO authenticated;');
 falla(leer('supabase/migrations/20261125_delivery_correcciones.sql'),null,/authenticated debe tener solo SELECT/);
 sql('REVOKE INSERT ON public.entregas FROM authenticated;');
 falla("INSERT INTO public.entregas(sub_orden_id,repartidor,pago_repartidor) VALUES(100,'"+ids.r1+"',1);",'r1');
});
prueba('asignación: pago según tarifa del negocio y distancia, tarifa copiada y solicitud idempotente',()=>{
 sql('UPDATE public.sub_ordenes_envio SET distancia_km=3 WHERE id=100;');
 registrar('r1');
 const t=sql("SELECT public.negocio_guardar_tarifa_delivery(1,'envio_directo',40,5,40,75);",'negocio');
 ofrecer(); ofrecer();
 assert.equal(conteo('public.ofertas_entrega',"estado='ofrecida'"),'1');
 // max(40, 40 + 5×3) × 75 % = 41.25; la regla de v1 (costo_envio × %) daría 75.00.
 assert.equal(sql("SELECT pago_repartidor||':'||tarifa_id FROM public.ofertas_entrega;"),`41.25:${t}`);
 const e=aceptar();
 assert.equal(sql(`SELECT pago_repartidor||':'||tarifa_id FROM public.entregas WHERE id=${e};`),`41.25:${t}`);
});
prueba('aislamiento: otro negocio, el cliente y otro repartidor no pueden despachar ni aceptar',()=>{
 registrar('r1'); registrar('r2');
 falla('SELECT public.negocio_solicitar_repartidor(100);','ajeno',/acceso al negocio/);
 falla('SELECT public.negocio_solicitar_repartidor(100);','cliente',/acceso al negocio/);
 ofrecer();
 falla(`SELECT public.repartidor_aceptar_oferta(${oferta('r1')});`,'r2',/ajena/);
 for(const u of ['cliente','negocio','ajeno']) for(const t of ['entregas','ofertas_entrega','repartidores']) assert.equal(sql(`SELECT count(*) FROM public.${t};`,u),'0',u+t);
});
prueba('concurrencia: dos repartidores aceptan a la vez y solo uno obtiene la entrega; duplicado rechazado',async()=>{
 registrar('r1'); registrar('r2'); ofrecer();
 assert.equal(conteo('public.ofertas_entrega',"estado='ofrecida'"),'2');
 const [a,b]=[oferta('r1'),oferta('r2')];
 const r=await Promise.all([pg.ejecutarAsync(`SELECT public.repartidor_aceptar_oferta(${a});`,{rol:'authenticated',usuario:ids.r1}),pg.ejecutarAsync(`SELECT public.repartidor_aceptar_oferta(${b});`,{rol:'authenticated',usuario:ids.r2})]);
 assert.equal(r.filter(x=>x.ok).length,1);
 assert.equal(conteo('public.entregas'),'1');
 assert.equal(conteo('public.ofertas_entrega',"estado='aceptada'"),'1');
 assert.equal(conteo('public.ofertas_entrega',"estado='ofrecida'"),'0');
 const ganador=r[0].ok?'r1':'r2';
 falla(`SELECT public.repartidor_aceptar_oferta(${ganador==='r1'?a:b});`,ganador,/vencida o retirada/);
 assert.equal(sql('SELECT repartidor_id FROM public.sub_ordenes_envio WHERE id=100;'),ids[ganador]);
});
prueba('cuentas bloqueadas en Auth, eliminadas o desactivadas no reciben ofertas ni aceptan',()=>{
 registrar('r1'); registrar('r2'); ofrecer();
 sql(`UPDATE auth.users SET banned_until=now()+interval '1 day' WHERE id='${ids.r1}';`);
 falla(`SELECT public.repartidor_aceptar_oferta(${oferta('r1')});`,'r1',/no disponible/);
 sql("UPDATE public.ofertas_entrega SET estado='expirada';");
 ofrecer();
 assert.equal(sql("SELECT string_agg(repartidor::text,',') FROM public.ofertas_entrega WHERE estado='ofrecida';"),ids.r2);
 sql("UPDATE public.ofertas_entrega SET estado='expirada';");
 sql(`INSERT INTO public.cuentas_estado(usuario_id,estado,bloqueo_hasta) VALUES('${ids.r2}','bloqueada',now()+interval '1 hour');`);
 falla('SELECT public.negocio_solicitar_repartidor(100);','negocio',/No hay repartidores/);
 sql(`UPDATE auth.users SET banned_until=now()-interval '1 day' WHERE id='${ids.r1}';`);
 ofrecer(); assert.equal(sql("SELECT repartidor FROM public.ofertas_entrega WHERE estado='ofrecida';"),ids.r1);
 sql(`UPDATE auth.users SET deleted_at=now() WHERE id='${ids.r1}';`);
 falla(`SELECT public.repartidor_aceptar_oferta(${oferta('r1')});`,'r1',/no disponible/);
});
prueba('limpieza E2E: idempotente, acotada, auditada, revoca acceso efectivo y conserva historia',()=>{
 demo();
 identidadE2E('e2eRep','repartidor'); identidadE2E('e2eAdmin','admin'); identidadE2E('e2eTienda','tienda'); identidadE2E('e2eOp','operador'); identidadE2E('e2ePrest','prestador');
 registrar('e2eRep'); ofrecer(); const e=aceptar('e2eRep');
 sql(`SELECT public.repartidor_confirmar_recogida(${e}); SELECT public.repartidor_confirmar_entrega(${e},'123456');`,'e2eRep');
 sql(`UPDATE public.repartidores SET disponible=true WHERE usuario_id='${ids.e2eRep}';
  UPDATE public.profiles SET rol='superadmin' WHERE id='${ids.e2eAdmin}'; UPDATE public.profiles SET rol='empleado' WHERE id='${ids.e2eTienda}';
  INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo) VALUES('${ids.e2eTienda}',1,'admin',true);
  UPDATE public.profiles SET rol='empleado' WHERE id='${ids.e2ePrest}'; INSERT INTO public.personal_establecimiento(usuario_id,establecimiento_id,rol_negocio,activo) VALUES('${ids.e2ePrest}',(SELECT min(id) FROM public.establecimientos_servicio),'admin',true);
  INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES('${ids.e2eOp}','supervisor_operaciones','${ids.e2eAdmin}'),('${ids.r2}','supervisor_operaciones','${ids.e2eAdmin}'),('${ids.ajeno}','revisar_repartidores','${ids.admin}');`);
 const historia=sql("SELECT count(*)||':'||(SELECT count(*) FROM public.auditoria_administrativa) FROM public.entregas;");
 const r=limpieza(); assert.ok(r.ok,r.mensaje);
 assert.equal(sql('SELECT habilitado FROM privado.ajustes_delivery;'),'f');
 assert.equal(conteo('public.repartidores',`usuario_id='${ids.e2eRep}' AND (disponible OR estado<>'suspendido')`),'0');
 assert.equal(conteo('public.repartidor_negocios',`repartidor='${ids.e2eRep}' AND estado='activa'`),'0');
 assert.equal(conteo('public.profiles',`id IN ('${ids.e2eAdmin}','${ids.e2eTienda}') AND rol<>'cliente'`),'0');
 assert.equal(conteo('public.personal_refaccionaria',`usuario_id='${ids.e2eTienda}' AND activo`),'0');
 assert.equal(conteo('public.personal_establecimiento',`usuario_id='${ids.e2ePrest}' AND activo`),'0');
 assert.equal(conteo('public.profiles',`id='${ids.e2ePrest}' AND rol<>'cliente'`),'0');
 assert.equal(conteo('public.operadores_internos','revocado_en IS NULL'),'1'); // solo el permiso ajeno a la E2E
 assert.equal(conteo('auth.users',"email LIKE 'autotech-e2e-%' AND (banned_until IS NULL OR banned_until<now()+interval '90 years')"),'0');
 assert.equal(conteo('auth.users',"email NOT LIKE 'autotech-e2e-%' AND banned_until IS NOT NULL"),'0');
 assert.equal(sql(`SELECT rol FROM public.profiles WHERE id='${ids.admin}';`),'superadmin');
 // Un JWT aún vigente de la identidad temporal ya no opera: verificar_cuenta_activa lo rechaza en el servidor.
 // pgrst.db_pre_request ejecuta esta misma función antes de CADA petición REST/RPC del JWT (tablas incluidas).
 for(const u of ['e2eRep','e2eAdmin','e2eTienda','e2eOp']) falla('SELECT public.verificar_cuenta_activa();',u,/cuenta_desactivada/);
 for(const u of ['cliente','negocio','admin','r2']) sql('SELECT public.verificar_cuenta_activa();',u);
 // Además, las RPC de Delivery la invocan por sí mismas (delivery_usuario), aunque no pasen por PostgREST.
 falla('SELECT public.repartidor_mi_panel();','e2eRep',/cuenta_desactivada/);
 falla('SELECT public.delivery_puede_leer_documentos();','e2eOp',/cuenta_desactivada/);
 falla("SELECT public.admin_otorgar_permiso_interno('"+ids.r2+"','disputas');",'e2eAdmin');
 assert.equal(sql(`SELECT (detalle->>'origen')||':'||(actor_id IS NULL)||':'||jsonb_array_length(detalle->'identidades') FROM public.auditoria_administrativa WHERE accion='e2e_limpieza';`),'e2e automatizada ejecutada por el dueño:true:5');
 // Historia intacta: nada se borra; solo se agrega la fila de auditoría de limpieza.
 const [entregas,aud]=historia.split(':');
 assert.equal(sql("SELECT count(*)||':'||(SELECT count(*) FROM public.auditoria_administrativa) FROM public.entregas;"),`${entregas}:${Number(aud)+1}`);
 assert.equal(conteo('public.entregas',`id=${e} AND estado='entregada'`),'1');
 const r2=limpieza(); assert.ok(r2.ok,r2.mensaje);
 assert.equal(conteo('public.auditoria_administrativa',"accion='e2e_limpieza'"),'1');
});
prueba('limpieza E2E: se niega fuera de staging y reporta invariantes incumplidas sin perder lo ya corregido',()=>{
 identidadE2E('e2eRep','repartidor'); registrar('e2eRep');
 const r=limpieza(); assert.equal(r.ok,false); assert.match(r.mensaje,/no es staging/);
 assert.equal(conteo('public.repartidores',`usuario_id='${ids.e2eRep}' AND disponible`),'1');
 demo(); identidadE2E('e2eAdmin','admin');
 sql(`UPDATE public.profiles SET rol='superadmin' WHERE id='${ids.e2eAdmin}';
  CREATE FUNCTION public.prueba_bloquea_rol() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'bloqueado' USING ERRCODE='42501'; END $f$;
  CREATE TRIGGER prueba_bloquea_rol BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.prueba_bloquea_rol();`);
 try {
  const f=limpieza(); assert.equal(f.ok,false); assert.match(f.mensaje,/LIMPIEZA INCOMPLETA.*"perfiles_privilegiados": 1/);
  assert.doesNotMatch(f.mensaje,/@example\.com/);
  assert.equal(conteo('public.repartidores',`usuario_id='${ids.e2eRep}' AND (disponible OR estado<>'suspendido')`),'0');
  assert.equal(conteo('public.cuentas_estado',`usuario_id='${ids.e2eAdmin}' AND estado='desactivada'`),'1');
  assert.match(sql("SELECT detalle->>'fallos' FROM public.auditoria_administrativa WHERE accion='e2e_limpieza';"),/perfiles 42501/);
 } finally { sql('DROP TRIGGER prueba_bloquea_rol ON public.profiles; DROP FUNCTION public.prueba_bloquea_rol();'); }
 const ok=limpieza(); assert.ok(ok.ok,ok.mensaje);
});
prueba('limpieza E2E tras ejecución incompleta: identidad sin perfil ni repartidor',()=>{
 demo(); ids.parcial='00000000-0000-4000-9000-000000000999';
 sql(`INSERT INTO auth.users(id,email) VALUES('${ids.parcial}','autotech-e2e-cliente-00000000-0000-4000-8000-000000000999@example.com');`);
 const r=limpieza(); assert.ok(r.ok,r.mensaje);
 assert.equal(conteo('public.cuentas_estado',`usuario_id='${ids.parcial}' AND estado='desactivada'`),'1');
});
prueba('reversión de 20261125 restaura delivery_apto y se puede volver a aplicar',()=>{
 const previa=sql("SELECT definicion FROM privado.delivery_correcciones_respaldo;");
 sql(leer('supabase/operaciones/reversion_delivery_correcciones_20261125.sql'));
 assert.equal(sql("SELECT pg_get_functiondef('privado.delivery_apto(uuid)'::regprocedure);"),previa.trimEnd());
 assert.equal(sql("SELECT to_regclass('privado.delivery_correcciones_respaldo') IS NULL;"),'t');
 sql(leer('supabase/migrations/20261125_delivery_correcciones.sql'));
});
prueba('ejecución incompleta: al vencer la reserva, el job de vencimientos libera la sub-orden y cancela la entrega',()=>{
 registrar('r1'); ofrecer(); const e=aceptar();
 sql("UPDATE public.sub_ordenes_envio SET expira_en=now()-interval '1 minute' WHERE id=100; UPDATE public.reservas_stock SET expira_en=now()-interval '1 minute' WHERE sub_orden_id=100;");
 sql('SELECT public.liberar_reservas_vencidas();');
 assert.equal(sql('SELECT estado FROM public.sub_ordenes_envio WHERE id=100;'),'Expirada');
 assert.equal(sql(`SELECT estado FROM public.entregas WHERE id=${e};`),'cancelada');
 assert.equal(conteo('public.reservas_stock',"sub_orden_id=100 AND estado='activa'"),'0');
});
