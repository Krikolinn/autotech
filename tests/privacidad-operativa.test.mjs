// PRIV-20261122. Claude ejecuta PostgreSQL; cadena local completa, sin remoto.
import { test, before, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';
const RAIZ=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const ARCHIVOS = [
  'tests/sql/supabase-shim.sql',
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
].map(p => path.join(RAIZ, p));

const leer=p=>readFileSync(path.join(RAIZ,p),'utf8');
const migracion=leer('supabase/migrations/20261122_privacidad_operativa.sql');
const semillas=/INSERT INTO public\.documentos_legales\(clave,version,tipo,estado,ruta\) VALUES[\s\S]*?;/.exec(migracion)[0];
const reversion=leer('supabase/operaciones/reversion_privacidad_operativa_20261122.sql');
const binarios=buscarBinarios();
const skip=binarios?false:'Faltan binarios PostgreSQL. No cuenta como aprobada.';
const prueba=(n,f)=>test(`[PRIV-20261122] ${n}`,{skip},f);
let pg,cronAntes;
const ids={titular:'00000000-0000-0000-0000-00000000000a',ajeno:'00000000-0000-0000-0000-00000000000b',operador:'00000000-0000-0000-0000-00000000000c',superadmin:'00000000-0000-0000-0000-00000000000d'};
const q=s=>`'${String(s).replaceAll("'","''")}'`;
function ejecutar(s,n,reciente=true){
 const sesion=n?{rol:n==='anon'||n==='service_role'?n:'authenticated',usuario:ids[n]}:{};
 const claims=reciente?JSON.stringify({amr:[{method:'password',timestamp:Math.floor(Date.now()/1000)-30}]}):'{}';
 return pg.ejecutar(n?`SET LOCAL request.jwt.claims=${q(claims)}; ${s}`:s,sesion);
}
function sql(s,n,r){const v=ejecutar(s,n,r);assert.ok(v.ok,v.mensaje);return v.salida;}
const json=(s,n,r)=>JSON.parse(sql(s,n,r));
function rechaza(s,n='titular',reciente=true){const v=ejecutar(s,n,reciente);assert.equal(v.ok,false,`Debió rechazar: ${s}`);return v;}
const cron=()=>sql("SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY jobid),'[]') FROM cron.job j;");
const crear=(tipo='acceso',n='titular')=>json(`SELECT public.arco_crear_solicitud(${q(tipo)},'Solicitud de prueba',ARRAY['perfil']);`,n).id;
const tomar=id=>sql(`SELECT public.arco_tomar(${id});`,'operador');
const verificar=id=>sql(`SELECT public.arco_registrar_verificacion(${id},'cuenta_autenticada','Verificación presencial sin copia');`,'operador');
const resolver=id=>sql(`SELECT public.arco_resolver(${id},'procedente',NULL,'Derecho acreditado');`,'operador');
before(async()=>{if(skip)return;pg=await crearPostgresLocal({binarios,archivos:ARCHIVOS});cronAntes=cron();sql('ALTER TABLE public.resenas_ecosistema ADD COLUMN autor_nombre text;');sql("DO $r$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticator') THEN CREATE ROLE authenticator NOLOGIN; END IF; END $r$;");sql(migracion);});
after(()=>pg?.detener());
afterEach(()=>{if(!skip)assert.equal(cron(),cronAntes);});
beforeEach(()=>{
 if(skip)return;
 sql(`TRUNCATE public.refaccionarias,public.establecimientos_servicio,public.categorias,public.profiles,public.dias_inhabiles,auth.refresh_tokens,auth.users RESTART IDENTITY CASCADE;
 ${semillas}
 ${leer('tests/sql/datos-checkout.sql')}
 INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ('${ids.operador}','operador@test.local',now()),('${ids.superadmin}','admin@test.local',now());
 UPDATE auth.users SET email_confirmed_at=now();
 INSERT INTO public.profiles(id,email,full_name,rol) VALUES ${Object.entries(ids).map(([n,id])=>`('${id}','${n}@test.local','${n}','${n==='superadmin'?'superadmin':'cliente'}')`).join(',')};
 INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES('${ids.operador}','atender_arco','${ids.superadmin}');
 UPDATE public.configuracion_publica SET valor='true' WHERE clave='modo_demo';
 UPDATE privado.ajustes_privacidad SET valor=true WHERE clave='anonimizacion_habilitada';
 UPDATE public.refaccionarias SET abierto_24h=true;
 UPDATE public.configuracion_publica SET valor='null' WHERE clave IN ('retencion_destino_pedidos_dias','retencion_descripcion_servicio_dias');`);
});
prueba('tablas solo por RPC, anon solo catálogo legal y permisos internos nuevos',()=>{
 for(const t of ['cuentas_estado','solicitudes_arco','historial_solicitud_arco','dias_inhabiles','documentos_legales','aceptaciones_documentos'])for(const rol of ['titular','anon','service_role'])rechaza(`SELECT * FROM public.${t};`,rol);
 for(const f of ['mis_datos_personales','arco_mis_solicitudes','documentos_pendientes','mis_aceptaciones','cuenta_estado'])rechaza(`SELECT public.${f}();`,'anon');
 assert.equal(json('SELECT public.documentos_legales_vigentes();','anon').length,7);
 sql("UPDATE public.configuracion_publica SET valor='false' WHERE clave='modo_demo';");assert.deepEqual(json('SELECT public.documentos_legales_vigentes();','anon'),[]);sql("UPDATE public.configuracion_publica SET valor='true' WHERE clave='modo_demo';");
 rechaza('SELECT public.mis_datos_personales();','service_role');
 assert.ok(json('SELECT public.mis_permisos_internos();','operador').permisos.includes('atender_arco'));
 rechaza('SELECT public.arco_bandeja(NULL);','ajeno');
 assert.equal(sql(`SELECT count(*) FROM public.profiles WHERE id='${ids.titular}';`,'operador'),'0');
 rechaza('SELECT public.mantenimiento_privacidad();','titular');
});
prueba('exportación propia incluye chat y no correos o ids de terceros; auditoría sin contenido',()=>{
 sql(`INSERT INTO public.mensajes_chat(user_id,remitente,mensaje) VALUES('${ids.titular}','Cliente','contenido secreto'),('${ids.ajeno}','Cliente','contenido ajeno');`);
 const v=json('SELECT public.mis_datos_personales();','titular');assert.equal(v.mensajes_chat.length,1);
 assert.ok(!JSON.stringify(v).includes(ids.ajeno));assert.ok(!JSON.stringify(v).includes('contenido ajeno'));
 assert.equal(sql("SELECT detalle::text FROM public.auditoria_administrativa WHERE accion='exportacion_personal' ORDER BY id DESC LIMIT 1;"),'{}');
});
prueba('titular aislado, bandeja sin perfiles, exportación solo acceso verificado en atención',()=>{
 const id=crear();assert.equal(json('SELECT public.arco_mis_solicitudes();','ajeno').length,0);
 rechaza(`SELECT public.arco_cancelar_mi_solicitud(${id});`,'ajeno');
 const b=json('SELECT public.arco_bandeja(NULL);','operador')[0];assert.equal(b.correo,'cliente-a@prueba.test');assert.ok(!('perfil' in b));assert.ok(!('descripcion' in b));
 rechaza(`SELECT public.arco_exportar_titular(${id});`,'operador');tomar(id);rechaza(`SELECT public.arco_exportar_titular(${id});`,'operador');verificar(id);
 assert.ok(json(`SELECT public.arco_exportar_titular(${id});`,'operador').perfil);
 resolver(id);rechaza(`SELECT public.arco_exportar_titular(${id});`,'operador');
 const propio=crear('acceso','operador');rechaza(`SELECT public.arco_tomar(${propio});`,'operador');rechaza(`SELECT public.arco_resolver(${propio},'improcedente','ya_realizado','Fundamento');`,'operador');
});
prueba('amr, correo confirmado y desactivación con revocación de sesiones',()=>{
 rechaza("SELECT public.arco_crear_solicitud('acceso','Prueba',ARRAY['perfil']);",'titular',false);
 rechaza("SELECT public.cuenta_desactivar('DESACTIVAR');",'titular',false);
 for(const amr of [[{timestamp:0}],[{timestamp:9999999999}],[{timestamp:'invalido'}],null])rechaza(`SET LOCAL request.jwt.claims=${q(JSON.stringify({amr}))}; SELECT public.cuenta_desactivar('DESACTIVAR');`);
 sql(`UPDATE auth.users SET email_confirmed_at=NULL WHERE id='${ids.titular}';`);rechaza("SELECT public.arco_crear_solicitud('acceso','Prueba',ARRAY['perfil']);");
 sql(`UPDATE auth.users SET email_confirmed_at=now() WHERE id='${ids.titular}'; INSERT INTO auth.sessions VALUES('11111111-1111-4111-8111-111111111111','${ids.titular}'); INSERT INTO auth.refresh_tokens(user_id,session_id,revoked) VALUES('${ids.titular}','11111111-1111-4111-8111-111111111111',false);`);
 rechaza("SELECT public.cuenta_desactivar('NO');");sql("SELECT public.cuenta_desactivar('DESACTIVAR');",'titular');
 assert.equal(sql(`SELECT banned_until='infinity' FROM auth.users WHERE id='${ids.titular}';`),'t');assert.equal(sql('SELECT count(*) FROM auth.sessions;'),'0');assert.equal(sql('SELECT bool_and(revoked) FROM auth.refresh_tokens;'),'t');
});
prueba('antifraude dos abiertas por tipo y cinco nuevas por día',()=>{
 crear();crear();rechaza("SELECT public.arco_crear_solicitud('acceso','Prueba',ARRAY['perfil']);");
 crear('rectificacion');crear('oposicion');crear('revocacion');rechaza("SELECT public.arco_crear_solicitud('rectificacion','Prueba',ARRAY['perfil']);");
});
prueba('plazos hábiles cruzan fin de semana e inhábiles; ampliación única por plazo',()=>{
 sql("INSERT INTO public.dias_inhabiles VALUES('2026-11-23');");assert.equal(sql("SELECT privado.sumar_dias_habiles('2026-11-20 12:00:00-06',1) AT TIME ZONE 'America/Mexico_City';"),'2026-11-24 12:00:00');
 const id=crear();tomar(id);sql(`SELECT public.arco_ampliar_plazo(${id},'Motivo justificado');`,'operador');rechaza(`SELECT public.arco_ampliar_plazo(${id},'Segundo motivo');`,'operador');
 verificar(id);resolver(id);sql(`SELECT public.arco_ampliar_plazo(${id},'Motivo efectividad');`,'operador');rechaza(`SELECT public.arco_ampliar_plazo(${id},'Segundo motivo');`,'operador');
});
prueba('resolución exige causa cerrada art.33 y fundamento; información y cancelación',()=>{
 const id=crear();tomar(id);
 for(const args of ["'improcedente',NULL,'Fundamento'","'parcial','otra','Fundamento'","'improcedente','ya_realizado',NULL"] )rechaza(`SELECT public.arco_resolver(${id},${args});`,'operador');
 sql(`SELECT public.arco_requerir_informacion(${id},'Confirma las categorías');`,'operador');sql(`SELECT public.arco_aportar_informacion(${id},'Perfil y direcciones');`,'titular');
 sql(`SELECT public.arco_cancelar_mi_solicitud(${id});`,'titular');rechaza(`SELECT public.arco_tomar(${id});`,'operador');
});
prueba('impedimentos de pedido, SRV y único administrador con empleados y operaciones',()=>{
 sql(`INSERT INTO public.pedidos(user_id,estado) VALUES('${ids.titular}','Pendiente');`);
 assert.equal(json('SELECT public.cuenta_impedimentos_cancelacion();','titular')[0].codigo,'pedidos_activos');rechaza("SELECT public.arco_crear_solicitud('cancelacion','Prueba',ARRAY['perfil']);");
 sql(`UPDATE public.pedidos SET estado='Cancelada'; INSERT INTO public.solicitudes_servicio(cliente_id,categoria,descripcion,latitud,longitud,en_via_rapida,hay_peligro,estado,es_demo,expira_en) VALUES('${ids.titular}','bateria','Descripción privada',0,0,false,false,'abierta',true,now()+interval '1 hour');`);
 assert.ok(json('SELECT public.cuenta_impedimentos_cancelacion();','titular').some(x=>x.codigo==='servicios_activos'));
 sql(`INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo) VALUES('${ids.titular}',1,'admin',true),('${ids.ajeno}',1,'empleado',true); INSERT INTO public.sub_ordenes_envio(pedido_id,refaccionaria_id,estado) SELECT id,1,'Pendiente' FROM public.pedidos LIMIT 1;`);
 const v=json('SELECT public.cuenta_impedimentos_cancelacion();','titular');assert.ok(v.some(x=>x.codigo==='admin_unico_personal'));assert.ok(v.some(x=>x.codigo==='admin_unico_operaciones'));assert.ok(!JSON.stringify(v).includes(ids.ajeno));
});
prueba('anonimización conserva cuenta, relaciones y estados, suprime datos y es idempotente',()=>{
 sql(`INSERT INTO public.direcciones_clientes(user_id,alias,direccion_completa) VALUES('${ids.titular}','Casa','Secreto');
 INSERT INTO public.garage_vehiculos(user_id) VALUES('${ids.titular}'); INSERT INTO public.mensajes_chat(user_id,mensaje) VALUES('${ids.titular}','Secreto');
 INSERT INTO public.pedidos(user_id,estado,total,direccion) VALUES('${ids.titular}','Entregada',123,'Secreto');
 INSERT INTO public.sub_ordenes_envio(pedido_id,refaccionaria_id,estado,destino_texto,destino_gps_lat,destino_gps_lng) SELECT id,1,'Entregada','Secreto',25.123456,-100.123456 FROM public.pedidos;
 INSERT INTO auth.identities VALUES('22222222-2222-4222-8222-222222222222','${ids.titular}','{"email":"privado@test.local","name":"Privado"}','email');
 INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo) VALUES('${ids.titular}',1,'empleado',true);`);
 const id=crear('cancelacion');tomar(id);verificar(id);resolver(id);sql(`SELECT public.arco_ejecutar_cancelacion(${id});`,'operador');
 assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${ids.titular}' AND banned_until='infinity';`),'1');assert.equal(sql('SELECT identity_data::text FROM auth.identities;'),'{}');
 assert.equal(sql(`SELECT count(*) FROM public.direcciones_clientes WHERE user_id='${ids.titular}';`),'0');assert.equal(sql(`SELECT count(*) FROM public.garage_vehiculos WHERE user_id='${ids.titular}';`),'0');assert.equal(sql(`SELECT count(*) FROM public.mensajes_chat WHERE user_id='${ids.titular}';`),'0');
 assert.equal(sql(`SELECT total||':'||estado||':'||user_id FROM public.pedidos;`),`123:Entregada:${ids.titular}`);
 assert.equal(sql('SELECT destino_texto IS NULL AND destino_gps_lat=25.12 FROM public.sub_ordenes_envio;'),'t');assert.equal(sql('SELECT activo FROM public.personal_refaccionaria;'),'f');
 sql(`SELECT public.arco_ejecutar_cancelacion(${id});`,'operador');sql(`SELECT privado.anonimizar_cuenta('${ids.titular}');`);assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='cuenta_anonimizada';"),'1');
});
prueba('borradores solo demo, versiones actuales, cambios sustanciales/editoriales y retiro',()=>{
 sql("UPDATE public.configuracion_publica SET valor='false' WHERE clave='modo_demo';");rechaza("SELECT public.aceptar_documento('terminos','2026-11-borrador-1','perfil');");
 sql("UPDATE public.configuracion_publica SET valor='true' WHERE clave='modo_demo';");assert.equal(json("SELECT public.aceptar_documento('terminos','2026-11-borrador-1','perfil');",'titular').modo_prueba,true);
 const publicar=(version,sustancial)=>sql(`SELECT public.admin_publicar_documento_legal('terminos',${q(version)},repeat('a',64),'docs/legal/05_TERMINOS_Y_CONDICIONES.md',${sustancial});`,'superadmin');
 publicar('v1',true);sql("SELECT public.aceptar_documento('terminos','v1','perfil');",'titular');publicar('v2',false);
 assert.ok(!json('SELECT public.documentos_pendientes();','titular').some(x=>x.clave==='terminos'));rechaza("SELECT public.aceptar_documento('terminos','v1','perfil');");publicar('v3',true);assert.ok(json('SELECT public.documentos_pendientes();','titular').some(x=>x.clave==='terminos'));
 sql("SELECT public.aceptar_documento('consentimiento_promociones','2026-11-borrador-1','perfil');",'titular');sql("SELECT public.retirar_consentimiento('consentimiento_promociones');",'titular');assert.ok(json('SELECT public.mis_aceptaciones();','titular').find(x=>x.clave==='consentimiento_promociones').retirado_en);
 rechaza("SELECT public.retirar_consentimiento('terminos');");rechaza("SELECT public.aceptar_documento('acuerdo_refaccionaria','2026-11-borrador-1','alta_comercial','refaccionaria',1);");
 sql(`INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo) VALUES('${ids.titular}',1,'admin',true);`);sql("SELECT public.aceptar_documento('acuerdo_refaccionaria','2026-11-borrador-1','alta_comercial','refaccionaria',1);",'titular');
});
prueba('minimización apagada; plazo afecta únicamente terminales antiguos y no cron',()=>{
 sql(`INSERT INTO public.pedidos(user_id,estado,direccion) VALUES('${ids.titular}','Pendiente','Conservar'); INSERT INTO public.sub_ordenes_envio(pedido_id,refaccionaria_id,estado,destino_texto,updated_at) SELECT id,1,'Entregada','Antiguo',now()-interval '100 days' FROM public.pedidos; INSERT INTO public.sub_ordenes_envio(pedido_id,refaccionaria_id,estado,destino_texto,updated_at) SELECT id,1,'Pendiente','Activo',now()-interval '100 days' FROM public.pedidos; INSERT INTO public.sub_ordenes_envio(pedido_id,refaccionaria_id,estado,destino_texto,updated_at) SELECT id,1,'Entregada','Reciente',now() FROM public.pedidos;`);
 assert.equal(json('SELECT public.mantenimiento_privacidad();','service_role').destinos,0);assert.equal(sql('SELECT count(destino_texto) FROM public.sub_ordenes_envio;'),'3');
 sql("UPDATE public.configuracion_publica SET valor='90' WHERE clave='retencion_destino_pedidos_dias';");sql('SELECT public.mantenimiento_privacidad();','service_role');assert.equal(sql('SELECT count(destino_texto) FROM public.sub_ordenes_envio;'),'2');
});
prueba('impedimento de comisiones devengadas sin conciliar; transferir administración lo resuelve',()=>{
 sql(`INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo) VALUES('${ids.titular}',1,'admin',true);
 INSERT INTO public.comisiones_ledger(linea,refaccionaria_id,base_calculo,importe,estado) VALUES('refacciones',1,100,10,'devengada');`);
 assert.ok(json('SELECT public.cuenta_impedimentos_cancelacion();','titular').some(x=>x.codigo==='comisiones_pendientes'));
 sql(`INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo) VALUES('${ids.ajeno}',1,'admin',true);`);
 assert.deepEqual(json('SELECT public.cuenta_impedimentos_cancelacion();','titular'),[]);
});
prueba('cancelación recalcula impedimentos al ejecutar y no cambia la cuenta si aparecen',()=>{
 const id=crear('cancelacion');tomar(id);verificar(id);resolver(id);
 sql(`INSERT INTO public.pedidos(user_id,estado) VALUES('${ids.titular}','Pendiente');`);
 rechaza(`SELECT public.arco_ejecutar_cancelacion(${id});`,'operador');
 assert.equal(sql(`SELECT email FROM auth.users WHERE id='${ids.titular}';`),'cliente-a@prueba.test');
});
prueba('anonimización mantiene movimientos, comisiones, historiales y auditoría enlazados',()=>{
 sql(`INSERT INTO public.pedidos(id,user_id,estado,total,items) VALUES(900,'${ids.titular}','Completado',100,'{"sub_ordenes":[{"clave":"gps:25.123456,-100.123456","destino":{"tipo":"gps","direccion_id":1,"etiqueta":"Secreto","lat":25.123456,"lng":-100.123456},"total":100}],"resumen":{"total":100}}');
 INSERT INTO public.sub_ordenes_envio(id,pedido_id,refaccionaria_id,estado) VALUES(900,900,1,'Entregada');
 INSERT INTO public.comisiones_ledger(id,linea,sub_orden_id,pedido_id,refaccionaria_id,base_calculo,importe,estado) VALUES(900,'refacciones',900,900,1,100,10,'liquidada');
 INSERT INTO public.movimientos_inventario(producto_id,tipo_movimiento,cantidad,pedido_id,usuario_id) VALUES(1,'salida_venta',1,900,'${ids.titular}');
 INSERT INTO public.historial_estados_suborden(sub_orden_id,estado_anterior,estado_nuevo,actor_id) VALUES(900,'En ruta','Entregada','${ids.titular}');
 INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle) VALUES('${ids.operador}','prueba_integridad','${ids.titular}','{}');
 INSERT INTO public.carritos(id,user_id) VALUES(900,'${ids.titular}'); INSERT INTO public.carrito_items(carrito_id,producto_id) VALUES(900,1);
 INSERT INTO public.historial_busquedas(user_id) VALUES('${ids.titular}'); INSERT INTO public.productos_vistos(user_id) VALUES('${ids.titular}');
 INSERT INTO public.conversaciones_agente_ia(user_id) VALUES('${ids.titular}');
 INSERT INTO public.resenas_ecosistema(user_id,estrellas,refaccionaria_id,autor_nombre) VALUES('${ids.titular}',5,1,'Nombre privado');
 INSERT INTO public.notificaciones(evento,clave_idempotencia,destinatario_id,canal,entidad,entidad_id,datos) VALUES('pedido_nuevo','priv-test','${ids.titular}','app','sub_orden','900','{}');
 INSERT INTO auth.sessions VALUES('33333333-3333-4333-8333-333333333333','${ids.titular}'); INSERT INTO auth.refresh_tokens(user_id,session_id,revoked) VALUES('${ids.titular}','33333333-3333-4333-8333-333333333333',false);`);
 sql("SELECT public.aceptar_documento('consentimiento_promociones','2026-11-borrador-1','perfil');",'titular');
 const id=crear('cancelacion');tomar(id);verificar(id);resolver(id);sql(`SELECT public.arco_ejecutar_cancelacion(${id});`,'operador');
 assert.equal(sql(`SELECT count(*) FROM public.comisiones_ledger l JOIN public.pedidos p ON p.id=l.pedido_id JOIN public.sub_ordenes_envio s ON s.id=l.sub_orden_id JOIN public.movimientos_inventario m ON m.pedido_id=p.id JOIN public.historial_estados_suborden h ON h.sub_orden_id=s.id WHERE p.user_id='${ids.titular}' AND l.importe=10 AND p.total=100 AND p.estado='Completado';`),'1');
 assert.equal(sql(`SELECT count(*) FROM public.auditoria_administrativa WHERE accion='prueba_integridad' AND usuario_objetivo='${ids.titular}';`),'1');
 for(const t of ['carritos','historial_busquedas','productos_vistos','conversaciones_agente_ia'])assert.equal(sql(`SELECT count(*) FROM public.${t} WHERE user_id='${ids.titular}';`),'0');
 assert.equal(sql('SELECT count(*) FROM public.carrito_items;'),'0');assert.equal(sql(`SELECT count(*) FROM public.notificaciones WHERE destinatario_id='${ids.titular}';`),'0');
 assert.equal(sql('SELECT bool_and(revoked) FROM auth.refresh_tokens;'),'t');assert.equal(sql('SELECT count(*) FROM auth.sessions;'),'0');
 assert.equal(sql('SELECT autor_nombre FROM public.resenas_ecosistema;'),'Usuario eliminado');
 assert.equal(sql("SELECT items->'sub_ordenes'->0->'destino'->>'lat' FROM public.pedidos WHERE id=900;"),'25.12');
 assert.equal(sql("SELECT items->'resumen'->>'total' FROM public.pedidos WHERE id=900;"),'100');
 assert.ok(!sql('SELECT items::text FROM public.pedidos WHERE id=900;').includes('Secreto'));
 assert.ok(json('SELECT public.mis_aceptaciones();','titular').every(a=>a.retirado_en));
 assert.equal(sql(`SELECT full_name||':'||(email IS NULL)::text||':'||(telefono IS NULL)::text FROM public.profiles WHERE id='${ids.titular}';`),'Usuario eliminado:true:true');
 assert.equal(sql("SELECT bool_and(texto IS NULL) FROM public.historial_solicitud_arco;"),'t');
});
prueba('minimización SRV: apagada conserva descripción; plazo respeta activas y recientes',()=>{
 sql(`INSERT INTO public.solicitudes_servicio(cliente_id,categoria,descripcion,latitud,longitud,en_via_rapida,hay_peligro,estado,es_demo,expira_en) VALUES
 ('${ids.titular}','bateria','Antigua privada',25.123456,-100.123456,false,false,'vencida',true,now()-interval '100 days'),
 ('${ids.ajeno}','bateria','Activa privada',25,-100,false,false,'abierta',true,now()+interval '1 hour'),
 ('${ids.titular}','bateria','Reciente privada',25,-100,false,false,'vencida',true,now()-interval '1 day');`);
 sql('SELECT public.mantenimiento_privacidad();','service_role');assert.equal(sql("SELECT count(*) FROM public.solicitudes_servicio WHERE descripcion LIKE '%privada';"),'3');
 sql("UPDATE public.configuracion_publica SET valor='90' WHERE clave='retencion_descripcion_servicio_dias';");sql('SELECT public.mantenimiento_privacidad();','service_role');
 assert.equal(sql("SELECT count(*) FROM public.solicitudes_servicio WHERE descripcion='[eliminada por minimizacion]';"),'1');assert.equal(sql("SELECT count(*) FROM public.solicitudes_servicio WHERE descripcion LIKE '%privada';"),'2');
});
prueba('regresión checkout, SRV, notificaciones y contacto con versión de consentimiento',()=>{
 sql(`INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo) VALUES('${ids.ajeno}',1,'admin',true);
 INSERT INTO public.personal_establecimiento(usuario_id,establecimiento_id,rol_negocio,activo) VALUES('${ids.ajeno}',1,'admin',true);
 UPDATE public.profiles SET rol='empleado' WHERE id='${ids.ajeno}';
 UPDATE public.refaccionarias SET publicado_en=now(),abierto_24h=true,es_demo=true WHERE id=1;
 UPDATE public.establecimientos_servicio SET publicado_en=now(),verificado=true,es_demo=true,latitud=0,longitud=0 WHERE id=1;
 INSERT INTO public.capacidades_proveedor(establecimiento_id,categoria,activa) VALUES(1,'bateria',true);
 INSERT INTO public.cobertura_proveedor(establecimiento_id,centro_lat,centro_lng,radio_km) VALUES(1,0,0,10);
 UPDATE public.configuracion_publica SET valor='{"activo":false}' WHERE clave='piloto_servicios';`);
 const pedido=json(`SELECT public.checkout_crear_pedido('{"partidas":[{"producto_id":1,"cantidad":1,"destino":{"tipo":"recoger_tienda"}}],"servicios":[]}'::jsonb);`,'titular');assert.ok(pedido.pedido_id);
 sql("SELECT public.proveedor_declarar_disponibilidad(1,'disponible',1);",'ajeno');
 const srv=json(`SELECT public.cliente_crear_solicitud_servicio('{"categoria":"bateria","descripcion":"Auxilio de prueba","latitud":0,"longitud":0.01,"referencia_ubicacion":"Referencia propia","en_via_rapida":false,"hay_peligro":false}'::jsonb);`,'titular').solicitud_id;
 const oferta=json(`SELECT public.proveedor_enviar_oferta(${srv},1,'{"precio":350,"traslada_iva":true,"alcance":"Auxilio profesional"}'::jsonb);`,'ajeno').oferta_id;
 sql(`SELECT public.cliente_aceptar_oferta(${oferta});`,'titular');sql(`SELECT public.cliente_compartir_telefono(${srv},'8112345678',true);`,'titular');
 assert.equal(sql(`SELECT consentimiento_version FROM public.contacto_servicio WHERE solicitud_id=${srv};`),'2026-11-borrador-1');
 assert.ok(json('SELECT public.mis_aceptaciones();','titular').some(a=>a.clave==='consentimiento_telefono_servicio'&&a.modo_prueba));
 assert.ok(Number(sql(`SELECT count(*) FROM public.notificaciones WHERE destinatario_id='${ids.titular}';`))>0);
 sql(`SELECT public.cliente_retirar_telefono(${srv});`,'titular');assert.equal(sql(`SELECT telefono IS NULL FROM public.contacto_servicio WHERE solicitud_id=${srv};`),'t');
});

prueba('minimización del snapshot respeta hermanas activas aunque compartan pedido',()=>{
 sql(`INSERT INTO public.pedidos(id,user_id,estado,items) VALUES(950,'${ids.titular}','En proceso','{"sub_ordenes":[{"refaccionaria_id":1,"destino":{"tipo":"gps","lat":25.123456,"lng":-100.123456,"etiqueta":"Antigua"}},{"refaccionaria_id":1,"destino":{"tipo":"gps","lat":25.654321,"lng":-100.654321,"etiqueta":"Activa"}}]}');
 INSERT INTO public.sub_ordenes_envio(pedido_id,refaccionaria_id,estado,destino_tipo,destino_gps_lat,destino_gps_lng,destino_texto,updated_at) VALUES(950,1,'Entregada','gps',25.123456,-100.123456,'Antigua',now()-interval '100 days'),(950,1,'Pendiente','gps',25.654321,-100.654321,'Activa',now()-interval '100 days');
 UPDATE public.configuracion_publica SET valor='90' WHERE clave='retencion_destino_pedidos_dias';`);
 sql('SELECT public.mantenimiento_privacidad();','service_role');
 const v=json('SELECT items FROM public.pedidos WHERE id=950;');assert.equal(v.sub_ordenes[0].destino.lat,25.12);assert.ok(!('etiqueta' in v.sub_ordenes[0].destino));assert.equal(v.sub_ordenes[1].destino.lat,25.654321);assert.equal(v.sub_ordenes[1].destino.etiqueta,'Activa');
});
prueba('reversión restaura permisos y funciones; reaplicación, sin cambios cron',()=>{
 sql(reversion);assert.equal(sql("SELECT to_regprocedure('public.arco_bandeja(text)') IS NULL;"),'t');assert.equal(sql("SELECT pg_get_functiondef('public.mis_permisos_internos()'::regprocedure) LIKE '%atender_arco%';"),'f');
 assert.equal(sql("SELECT count(*) FROM pg_db_role_setting WHERE setrole='authenticator'::regrole AND array_to_string(setconfig,',') LIKE '%db_pre_request%';"),'0');
 assert.equal(sql("SELECT to_regclass('privado.ajustes_privacidad') IS NULL;"),'t');sql(migracion);assert.equal(cron(),cronAntes);
});
prueba('anonimización apagada por defecto: la cancelación procedente no cambia nada',()=>{
 sql("UPDATE privado.ajustes_privacidad SET valor=false WHERE clave='anonimizacion_habilitada';");
 sql(`INSERT INTO public.direcciones_clientes(user_id,alias,direccion_completa) VALUES('${ids.titular}','Casa','Conservar');`);
 const direccionesAntes=sql(`SELECT count(*) FROM public.direcciones_clientes WHERE user_id='${ids.titular}';`);
 const id=crear('cancelacion');tomar(id);verificar(id);resolver(id);
 const r=ejecutar(`SELECT public.arco_ejecutar_cancelacion(${id});`,'operador');
 assert.equal(r.ok,false);assert.match(r.mensaje,/anonimizacion_deshabilitada/);
 assert.equal(sql(`SELECT count(*) FROM public.direcciones_clientes WHERE user_id='${ids.titular}';`),direccionesAntes);
 assert.equal(sql(`SELECT count(*) FROM public.cuentas_estado WHERE usuario_id='${ids.titular}' AND estado='anonimizada';`),'0');
 assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${ids.titular}' AND email LIKE 'anonimizado+%';`),'0');
 assert.equal(sql(`SELECT ejecutada_en IS NULL FROM public.solicitudes_arco WHERE id=${id};`),'t');
 rechaza("UPDATE privado.ajustes_privacidad SET valor=true;",'operador');rechaza("SELECT * FROM privado.ajustes_privacidad;",'superadmin');
});
prueba('JWT previos: la verificación previa rechaza cuentas desactivadas y anonimizadas',()=>{
 assert.match(sql("SELECT array_to_string(setconfig,',') FROM pg_db_role_setting WHERE setrole='authenticator'::regrole;"),/pgrst\.db_pre_request=public\.verificar_cuenta_activa/);
 sql('SELECT public.verificar_cuenta_activa();','titular');sql('SELECT public.verificar_cuenta_activa();','anon');sql('SELECT public.verificar_cuenta_activa();','service_role');
 for(const estado of ['desactivada','anonimizada']){
  sql(`INSERT INTO public.cuentas_estado(usuario_id,estado) VALUES('${ids.titular}','${estado}') ON CONFLICT(usuario_id) DO UPDATE SET estado=EXCLUDED.estado;`);
  const r=ejecutar('SELECT public.verificar_cuenta_activa();','titular');assert.equal(r.ok,false);assert.match(r.mensaje,/cuenta_desactivada/);
  sql('SELECT public.verificar_cuenta_activa();','ajeno');
 }
 sql(`UPDATE public.cuentas_estado SET estado='activa' WHERE usuario_id='${ids.titular}';`);sql('SELECT public.verificar_cuenta_activa();','titular');
});
