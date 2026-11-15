// Fase 6: salud operativa, incidentes técnicos y límites de uso. PostgreSQL real local.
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
  'supabase/migrations/20261202_salud_operativa.sql',
  'supabase/migrations/20261203_bloqueo_compatible_auth.sql',
  'supabase/migrations/20261204_catalogo_fotos.sql',
  'supabase/migrations/20261205_consumo_ia.sql',
  'supabase/migrations/20261206_consumo_ia_respaldo.sql',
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



const supervisor=u=>sql(`INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES('${ids[u]}','supervisor_operaciones','${ids.admin}') ON CONFLICT DO NOTHING;`);
const reportar=u=>ejecutar(`SELECT public.incidente_reportar('no_entregado','Descripción suficiente del incidente',100);`,u);

prueba('límite de uso: el undécimo reporte de la hora falla, otro usuario y el sistema no se ven afectados',()=>{
 for(let i=0;i<10;i++){const r=reportar('cliente');assert.ok(r.ok,r.mensaje);}
 const r=reportar('cliente'); assert.equal(r.ok,false); assert.match(r.mensaje,/limite_uso/);
 assert.equal(sql("SELECT count(*) FROM public.incidentes WHERE descripcion='Descripción suficiente del incidente';"),'10');
 const otro=reportar('negocio'); assert.ok(otro.ok,otro.mensaje);
 // Inserciones del sistema (sin auth.uid()) no se limitan.
 sql("SELECT public.repartidor_registrarse('independiente','Persona','8112345678');",'r2');
 sql(`INSERT INTO public.repartidor_eventos(repartidor,tipo,origen) SELECT '${ids.r2}','latido','sistema' FROM generate_series(1,300);`);
 assert.equal(sql("SELECT count(*)>0 FROM privado.limites_uso;"),'t');
});
prueba('salud operativa: solo supervisores; conteos y alertas sin datos personales',()=>{
 for(const u of ['cliente','negocio','r1']) falla('SELECT public.admin_salud_operativa();',u,/permiso|Sin permiso|supervis/i);
 supervisor('ajeno');
 sql(`SELECT public.incidente_reportar('accidente','Choque leve durante la entrega, sin heridos aparentes',100);`,'negocio');
 const s=json('SELECT public.admin_salud_operativa();','ajeno');
 assert.equal(s.delivery_habilitado,true); assert.ok(s.incidentes_criticos_abiertos>=1); assert.ok(s.alertas.includes('incidente_critico'));
 const texto=JSON.stringify(s); for(const id of Object.values(ids)) assert.ok(!texto.includes(id));
 assert.equal(json('SELECT public.admin_salud_operativa();','admin').incidentes_criticos_abiertos,s.incidentes_criticos_abiertos);
});
prueba('incidentes técnicos: ciclo abierto → mitigado → resuelto con historial inmutable',()=>{
 supervisor('ajeno');
 const id=sql("SELECT public.interno_incidente_tecnico(NULL,'storage','sev2',NULL,'Lecturas de documentos con error 503 intermitente');",'ajeno');
 assert.ok(json('SELECT public.admin_salud_operativa();','ajeno').alertas.includes('incidente_tecnico_abierto'));
 sql(`SELECT public.interno_incidente_tecnico(${id},NULL,NULL,'mitigado',NULL,'Reintentos activados');`,'ajeno');
 falla(`SELECT public.interno_incidente_tecnico(${id},NULL,NULL,'mitigado',NULL);`,'ajeno',/Transición/);
 sql(`SELECT public.interno_incidente_tecnico(${id},NULL,NULL,'resuelto',NULL,'Causa: límite de conexiones; se ajustó el pool');`,'ajeno');
 assert.equal(sql(`SELECT estado||'|'||(postmortem IS NOT NULL) FROM public.incidentes_tecnicos WHERE id=${id};`),'resuelto|true');
 assert.equal(sql(`SELECT count(*) FROM public.incidentes_tecnicos_historial WHERE incidente_id=${id};`),'3');
 falla('DELETE FROM public.incidentes_tecnicos_historial;',null,/inmutable/);
 falla("SELECT public.interno_incidente_tecnico(NULL,'api','sev1',NULL,'Intento sin permiso de supervisor');",'cliente');
 assert.equal(sql('SELECT count(*) FROM public.incidentes_tecnicos;','cliente'),'0');
 // Con historia operativa registrada la reversión se niega.
 falla(leer('supabase/operaciones/reversion_salud_operativa_20261202.sql'),null,/no se revierte/);
});
