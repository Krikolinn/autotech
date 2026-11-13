// Fase 3: sesiones revocables, Storage de documentos y bitácora de accesos. Postgres real local.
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


// Sesión simulada como PostgREST: claims con sub y session_id dentro de la transacción del usuario.
const S={r1:'aaaaaaaa-0000-4000-8000-000000000001',r2:'aaaaaaaa-0000-4000-8000-000000000002',ajeno:'aaaaaaaa-0000-4000-8000-000000000003',admin:'aaaaaaaa-0000-4000-8000-000000000004',negocio:'aaaaaaaa-0000-4000-8000-000000000005',cliente:'aaaaaaaa-0000-4000-8000-000000000006'};
const conSesion=(u,s,sesion=S[u])=>`DO $c$ BEGIN PERFORM set_config('request.jwt.claims','{"sub":"${ids[u]}","session_id":"${sesion}"}',true); END $c$;\n${s}`;
const sqlS=(s,u,sesion)=>sql(conSesion(u,s,sesion),u);
const fallaS=(s,u,patron,sesion)=>falla(conSesion(u,s,sesion),u,patron);
function sesiones(){sql(`INSERT INTO auth.sessions(id,user_id) VALUES ${Object.entries(S).map(([u,s])=>`('${s}','${ids[u]}')`).join(',')} ON CONFLICT DO NOTHING; INSERT INTO auth.refresh_tokens(user_id,session_id,revoked) VALUES('${ids.r1}','${S.r1}',false);`);}
const revisor=()=>sql(`INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES('${ids.ajeno}','revisar_repartidores','${ids.admin}');`);
const docId=()=>sql(`SELECT id FROM public.repartidor_documentos WHERE repartidor='${ids.r1}' AND tipo='identificacion';`);

prueba('JWT previo a la suspensión: rechazado en pre-request, RPC y Storage; refresh tokens y sesiones revocados',()=>{
 sesiones(); registrar('r1');
 sqlS('SELECT public.verificar_cuenta_activa();','r1');
 assert.equal(sqlS("SELECT count(*) FROM storage.objects WHERE bucket_id='repartidor-documentos';",'r1'),'2');
 sqlS(`SELECT public.admin_suspender_cuenta('${ids.r1}','Fraude documental en revisión');`,'admin');
 // El mismo token (mismo sub y session_id) ya no sirve en ninguna superficie de base de datos.
 fallaS('SELECT public.verificar_cuenta_activa();','r1',/cuenta_desactivada/);
 fallaS('SELECT public.repartidor_mi_panel();','r1',/cuenta_desactivada/);
 assert.equal(sqlS("SELECT count(*) FROM storage.objects WHERE bucket_id='repartidor-documentos';",'r1'),'0');
 fallaS(`INSERT INTO storage.objects(bucket_id,name) VALUES('repartidor-documentos','${ruta('r1','seguro')}');`,'r1');
 assert.equal(sql(`SELECT count(*) FROM auth.sessions WHERE user_id='${ids.r1}';`),'0');
 assert.equal(sql(`SELECT bool_and(revoked) FROM auth.refresh_tokens WHERE user_id='${ids.r1}';`),'t');
 assert.equal(sql(`SELECT banned_until>now() FROM auth.users WHERE id='${ids.r1}';`),'t');
 assert.equal(sql(`SELECT disponible FROM public.repartidores WHERE usuario_id='${ids.r1}';`),'f');
 assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='cuenta_suspendida';"),'1');
 // Otras cuentas siguen operando.
 sqlS('SELECT public.verificar_cuenta_activa();','negocio');
});
prueba('sesiones: revocación, vencimiento, baneo y compatibilidad con tokens sin session_id',()=>{
 sesiones();
 sql(`DELETE FROM auth.sessions WHERE id='${S.r2}';`);
 fallaS('SELECT public.verificar_cuenta_activa();','r2',/sesion_revocada/);
 sql(`UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE id='${S.ajeno}';`);
 fallaS('SELECT public.verificar_cuenta_activa();','ajeno',/sesion_revocada/);
 sql(`UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id='${ids.negocio}';`);
 fallaS('SELECT public.verificar_cuenta_activa();','negocio',/sesion_revocada/);
 fallaS('SELECT public.verificar_cuenta_activa();','admin',/sesion_revocada/,'no-es-uuid');
 // Tokens sin claim de sesión (servicio, pruebas existentes) conservan el comportamiento anterior.
 sql('SELECT public.verificar_cuenta_activa();','admin');
 sql('SELECT public.verificar_cuenta_activa();');
});
prueba('Storage: dueño sí; otro repartidor, otro negocio y el propio revisor no leen ni firman con su JWT',()=>{
 sesiones(); registrar('r1'); revisor();
 assert.equal(sqlS("SELECT count(*) FROM storage.objects;",'r1'),'2');
 for(const u of ['r2','negocio','ajeno','admin','cliente']) assert.equal(sqlS("SELECT count(*) FROM storage.objects;",u),'0',u);
 fallaS(`INSERT INTO storage.objects(bucket_id,name) VALUES('repartidor-documentos','${ruta('r1','seguro')}');`,'r2');
 // Nadie reemplaza archivos: la actualización no alcanza ninguna fila.
 assert.equal(sqlS("WITH u AS (UPDATE storage.objects SET name=name WHERE bucket_id='repartidor-documentos' RETURNING 1) SELECT count(*) FROM u;",'r1'),'0');
});
prueba('Storage: cupo de 20 archivos por repartidor y rutas válidas únicamente',()=>{
 sesiones(); sql("SELECT public.repartidor_registrarse('independiente','Persona','8112345678');",'r1');
 const n=i=>`${ids.r1}/seguro-00000000-0000-4000-8000-${String(i).padStart(12,'0')}.pdf`;
 sqlS(`INSERT INTO storage.objects(bucket_id,name) SELECT 'repartidor-documentos','${ids.r1}/seguro-00000000-0000-4000-8000-'||lpad(i::text,12,'0')||'.pdf' FROM generate_series(1,19) i;`,'r1');
 sqlS(`INSERT INTO storage.objects(bucket_id,name) VALUES('repartidor-documentos','${n(20)}');`,'r1');
 fallaS(`INSERT INTO storage.objects(bucket_id,name) VALUES('repartidor-documentos','${n(21)}');`,'r1');
 fallaS(`INSERT INTO storage.objects(bucket_id,name) VALUES('repartidor-documentos','${ids.r1}/seguro-x.pdf');`,'r1');
});
prueba('acceso administrativo: autorizado por solicitud, auditado sin contenido, con tope y bitácora inmutable',()=>{
 sesiones(); registrar('r1'); revisor(); const d=docId();
 const r=JSON.parse(sqlS(`SELECT public.interno_autorizar_documento(${d},'revision_documental');`,'ajeno'));
 assert.equal(r.ruta,ruta('r1')); assert.equal(r.tipo,'identificacion');
 assert.equal(sql(`SELECT actor||'|'||repartidor||'|'||motivo||'|'||base_autorizacion FROM public.delivery_documentos_accesos;`),`${ids.ajeno}|${ids.r1}|revision_documental|revisar_repartidores`);
 sqlS(`SELECT public.interno_autorizar_documento(${d},'auditoria_cumplimiento');`,'admin');
 assert.equal(sql("SELECT base_autorizacion FROM public.delivery_documentos_accesos ORDER BY id DESC LIMIT 1;"),'superadmin');
 for(const u of ['negocio','r2','cliente','r1']) fallaS(`SELECT public.interno_autorizar_documento(${d},'revision_documental');`,u,/permiso/);
 fallaS(`SELECT public.interno_autorizar_documento(${d},'curiosidad');`,'ajeno',/Motivo/);
 sql("SELECT public.repartidor_registrarse('independiente','Persona','8112345678'); SELECT public.repartidor_registrar_documento('seguro');",'r2');
 fallaS(`SELECT public.interno_autorizar_documento((SELECT id FROM public.repartidor_documentos WHERE tipo='seguro'),'revision_documental');`,'ajeno',/sin archivo/);
 // Solo supervisores leen la bitácora; nadie la modifica, ni el superusuario.
 assert.equal(sqlS('SELECT count(*) FROM public.delivery_documentos_accesos;','admin'),'2');
 for(const u of ['ajeno','r1','negocio']) assert.equal(sqlS('SELECT count(*) FROM public.delivery_documentos_accesos;',u),'0',u);
 falla('UPDATE public.delivery_documentos_accesos SET motivo=motivo;',null,/inmutable/);
 falla('DELETE FROM public.delivery_documentos_accesos;',null,/inmutable/);
 sql(`INSERT INTO public.delivery_documentos_accesos(actor,documento_id,repartidor,motivo,base_autorizacion) SELECT '${ids.ajeno}',${d},'${ids.r1}','revision_documental','revisar_repartidores' FROM generate_series(1,59);`);
 fallaS(`SELECT public.interno_autorizar_documento(${d},'revision_documental');`,'ajeno',/limite_accesos/);
});
prueba('revisor suspendido o con sesión revocada no obtiene documentos con su token previo',()=>{
 sesiones(); registrar('r1'); revisor(); const d=docId();
 sql(`DELETE FROM auth.sessions WHERE id='${S.ajeno}';`);
 fallaS(`SELECT public.interno_autorizar_documento(${d},'revision_documental');`,'ajeno',/sesion_revocada/);
 sesiones(); sqlS(`SELECT public.admin_suspender_cuenta('${ids.ajeno}','Revisor comprometido');`,'admin');
 fallaS(`SELECT public.interno_autorizar_documento(${d},'revision_documental');`,'ajeno',/cuenta_desactivada/);
 assert.equal(sql('SELECT count(*) FROM public.delivery_documentos_accesos;'),'0');
});
prueba('reactivación: solo superadmin, solo tras suspensión administrativa y nunca sobre una desactivación del titular',()=>{
 sesiones();
 fallaS(`SELECT public.admin_suspender_cuenta('${ids.r1}','Motivo válido');`,'negocio',/superadmin/);
 fallaS(`SELECT public.admin_suspender_cuenta('${ids.admin}','Motivo válido');`,'admin',/inválida/);
 fallaS(`SELECT public.admin_suspender_cuenta('${ids.r1}','x');`,'admin',/Motivo/);
 fallaS(`SELECT public.admin_reactivar_cuenta('${ids.r1}','Sin suspensión previa');`,'admin',/suspensión administrativa/);
 sqlS(`SELECT public.admin_suspender_cuenta('${ids.r1}','Verificación de identidad');`,'admin');
 sqlS(`SELECT public.admin_reactivar_cuenta('${ids.r1}','Identidad verificada');`,'admin');
 assert.equal(sql(`SELECT estado FROM public.cuentas_estado WHERE usuario_id='${ids.r1}';`),'activa');
 assert.equal(sql(`SELECT banned_until IS NULL FROM auth.users WHERE id='${ids.r1}';`),'t');
 // Las sesiones previas no reviven: hay que iniciar sesión de nuevo.
 fallaS('SELECT public.verificar_cuenta_activa();','r1',/sesion_revocada/);
 // Si después el titular desactiva su cuenta, el administrador no puede revertirlo.
 sqlS(`SELECT public.admin_suspender_cuenta('${ids.r2}','Revisión');`,'admin');
 sql(`UPDATE public.cuentas_estado SET actualizada_en=now()+interval '1 minute' WHERE usuario_id='${ids.r2}';`);
 fallaS(`SELECT public.admin_reactivar_cuenta('${ids.r2}','Intento indebido');`,'admin',/suspensión administrativa/);
});
prueba('reversión de 20261127 restaura políticas y verificar_cuenta_activa; se puede reaplicar',()=>{
 const previa=sql("SELECT definicion FROM privado.seguridad_respaldo WHERE clave='public.verificar_cuenta_activa()';");
 sql(leer('supabase/operaciones/reversion_seguridad_documentos_sesiones_20261127.sql'));
 assert.equal(sql("SELECT pg_get_functiondef('public.verificar_cuenta_activa()'::regprocedure);"),previa.trimEnd());
 assert.match(sql("SELECT pg_get_expr(polqual,polrelid) FROM pg_policy WHERE polname='delivery_documentos_leer';"),/delivery_puede_leer_documentos/);
 assert.equal(sql("SELECT count(*) FROM pg_policy WHERE polname IN ('delivery_documentos_sesion','delivery_documentos_cupo');"),'0');
 sql(leer('supabase/migrations/20261127_seguridad_documentos_sesiones.sql'));
});
