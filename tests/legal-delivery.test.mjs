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


prueba('ARCO acceso: la exportación conserva la sección previa y agrega Delivery sin rutas ni identidad de revisores',()=>{
 registrar('r1'); ofrecer(); const e=aceptar();
 sql(`SELECT public.repartidor_confirmar_recogida(${e}); SELECT public.repartidor_reportar_ubicacion(${e},25.5,-100.2,20);`,'r1');
 sql(`INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES('${ids.ajeno}','revisar_repartidores','${ids.admin}');`);
 const d=sql(`SELECT id FROM public.repartidor_documentos WHERE repartidor='${ids.r1}' AND tipo='identificacion';`);
 sql(`SELECT public.interno_autorizar_documento(${d},'revision_documental');`,'ajeno');
 const x=json('SELECT public.mis_datos_personales();','r1');
 const base=json(`SELECT privado.exportar_datos_base('${ids.r1}');`);
 assert.ok(Object.keys(base).length>0); for(const k of Object.keys(base)) assert.deepEqual(x[k],base[k],k);
 const dl=x.delivery;
 assert.equal(dl.perfil_repartidor.usuario_id,ids.r1); assert.equal(dl.perfil_repartidor.revisado_por,undefined);
 assert.equal(dl.documentos.length,2); assert.ok(dl.documentos.every(z=>z.archivo_guardado===true&&!('archivo_ruta' in z)));
 assert.equal(dl.entregas[0].ultima_lat,25.5); assert.equal(dl.vinculos[0].estado,'activa');
 assert.equal(dl.accesos_a_mis_documentos.length,1); assert.equal(dl.accesos_a_mis_documentos[0].motivo,'revision_documental');
 const texto=JSON.stringify(x); assert.ok(!texto.includes(ids.ajeno)); assert.ok(!texto.includes('repartidor-documentos')); assert.ok(!texto.includes(ruta('r1')));
 // Otra persona no ve datos de Delivery ajenos en su exportación.
 assert.equal(json('SELECT public.mis_datos_personales();','r2').delivery.perfil_repartidor,null);
});
prueba('documentos legales de repartidores: claves y contexto nuevos aceptables por el flujo existente',()=>{
 for(const c of ['acuerdo_repartidor','politica_gestion_algoritmica','consentimiento_ubicacion_repartidor'])
  sql(`INSERT INTO public.documentos_legales(clave,version,tipo,estado,ruta) VALUES('${c}','2026-11-borrador','${c.startsWith('consentimiento')?'consentimiento':'aceptacion'}','borrador','docs/legal/13_ACUERDO_REPARTIDORES.md');`);
 sql("INSERT INTO public.configuracion_publica(clave,valor) VALUES('modo_demo','true'::jsonb) ON CONFLICT(clave) DO UPDATE SET valor='true'::jsonb;");
 const r=json("SELECT public.aceptar_documento('acuerdo_repartidor','2026-11-borrador','repartidor');",'r1');
 assert.equal(r.modo_prueba,true);
 falla("INSERT INTO public.documentos_legales(clave,version,tipo,estado,ruta) VALUES('inventada','1','aceptacion','borrador','docs/legal/x.md');");
 falla("SELECT public.aceptar_documento('acuerdo_repartidor','2026-11-borrador','otro');",'r2');
 // Con aceptaciones de repartidores la reversión se niega: el consentimiento es evidencia.
 falla(leer('supabase/operaciones/reversion_legal_delivery_20261128.sql'),null,/no se revierte/);
});
prueba('reversión de 20261128 restaura exportación y CHECK previos; se puede reaplicar',()=>{
 const previo=sql("SELECT definicion FROM privado.legal_delivery_respaldo WHERE clave='documentos_legales_clave_check';");
 sql(leer('supabase/operaciones/reversion_legal_delivery_20261128.sql'));
 assert.equal(sql("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='documentos_legales_clave_check';"),previo);
 assert.equal(json('SELECT public.mis_datos_personales();','r1').delivery,undefined);
 sql(leer('supabase/migrations/20261128_legal_delivery.sql'));
});
