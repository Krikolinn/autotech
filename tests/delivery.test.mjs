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
 sql(`TRUNCATE public.refaccionarias,public.establecimientos_servicio,public.categorias,public.profiles,auth.users RESTART IDENTITY CASCADE;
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
 for(const d of docs)sql(`SELECT public.interno_revisar_documento_repartidor(${d},'aprobado');`,'admin');
 sql(`SELECT public.interno_revisar_repartidor('${ids[u]}','aprobado');`,'admin');
 sql(`SELECT public.repartidor_disponibilidad(true); SELECT public.repartidor_solicitar_vinculo(1);`,u);
 sql(`SELECT public.negocio_resolver_vinculo_repartidor('${ids[u]}',1,'activa');`,'negocio');
}
function ofrecer(){sql('SELECT public.negocio_solicitar_repartidor(100);','negocio');}
function oferta(u){return sql(`SELECT id FROM public.ofertas_entrega WHERE repartidor='${ids[u]}' AND estado='ofrecida';`);}
function aceptar(u='r1'){return sql(`SELECT public.repartidor_aceptar_oferta(${oferta(u)});`,u);}
prueba('registro, revisión documental, bicicleta y cuenta activa',()=>{
 sql("SELECT public.repartidor_registrarse('independiente','Persona','8112345678');",'r1');
 falla(`SELECT public.interno_revisar_repartidor('${ids.r1}','aprobado');`,'admin',/Faltan/);
 falla(`SELECT public.interno_revisar_repartidor('${ids.r1}','aprobado');`,'cliente',/permiso/);
 sql("SELECT public.repartidor_guardar_vehiculo('bicicleta'); SELECT public.repartidor_registrar_documento('identificacion');",'r1');
 const d=sql('SELECT id FROM public.repartidor_documentos;');sql(`SELECT public.interno_revisar_documento_repartidor(${d},'aprobado'); SELECT public.interno_revisar_repartidor('${ids.r1}','aprobado');`,'admin');
 sql(`INSERT INTO public.cuentas_estado(usuario_id,estado) VALUES('${ids.r1}','desactivada');`);
 falla('SELECT public.repartidor_disponibilidad(true);','r1',/cuenta_desactivada/);
});
prueba('asociado único, prioridad y ofertas solo vinculados aprobados disponibles',()=>{
 registrar('r1','asociado');registrar('r2');
 sql('SELECT public.repartidor_solicitar_vinculo(2);','r1');
 falla(`SELECT public.negocio_resolver_vinculo_repartidor('${ids.r1}',2,'activa');`,'ajeno',/asociado/);
 ofrecer();assert.equal(sql('SELECT count(*) FROM public.ofertas_entrega;'),'1');assert.ok(oferta('r1'));
 const publico=json('SELECT public.negocio_repartidores(1);','negocio');assert.ok(!JSON.stringify(publico).includes('telefono'));assert.ok(!JSON.stringify(publico).includes('ultima_'));
 sql("UPDATE public.ofertas_entrega SET expira_en=now()-interval '1 second';");
 sql('SELECT public.repartidor_disponibilidad(false);','r1');ofrecer();assert.ok(oferta('r2'));
});
prueba('excluye pendientes, no disponibles y sin vínculo; cancelar libera al repartidor',()=>{
 registrar('r1');registrar('r2');
 sql(`UPDATE public.repartidores SET estado='pendiente' WHERE usuario_id='${ids.r1}';`);
 sql('SELECT public.repartidor_disponibilidad(false);','r2');
 falla('SELECT public.negocio_solicitar_repartidor(100);','negocio',/No hay repartidores/);
 sql(`UPDATE public.repartidores SET estado='aprobado' WHERE usuario_id='${ids.r1}'; UPDATE public.repartidor_negocios SET estado='revocada' WHERE repartidor='${ids.r1}';`);
 falla('SELECT public.negocio_solicitar_repartidor(100);','negocio',/No hay repartidores/);
 sql('SELECT public.repartidor_disponibilidad(true);','r2');ofrecer();
 assert.equal(sql('SELECT count(*) FROM public.ofertas_entrega;'),'1');
 const e=aceptar('r2');
 sql(`SELECT public.negocio_cancelar_entrega(${e},'Reasignar');`,'negocio');
 assert.equal(sql('SELECT repartidor_id IS NULL FROM public.sub_ordenes_envio WHERE id=100;'),'t');
 ofrecer();const nueva=aceptar('r2');
 sql(`SELECT public.repartidor_confirmar_recogida(${nueva});`,'r2');
 falla(`SELECT public.negocio_cancelar_entrega(${nueva});`,'negocio',/antes de recoger/);
});
prueba('aislamiento RLS, oferta ajena, negocio ajeno, expiración y una activa',()=>{
 registrar('r1');registrar('r2');ofrecer();
 assert.equal(sql(`SELECT count(*) FROM public.ofertas_entrega WHERE repartidor='${ids.r1}';`,'r2'),'0');
 falla(`SELECT public.repartidor_aceptar_oferta(${oferta('r1')});`,'r2',/ajena/);
 falla('SELECT public.negocio_solicitar_repartidor(100);','ajeno',/acceso/);
 falla("UPDATE public.repartidores SET estado='aprobado';",'r1');
 const e=aceptar();assert.ok(e);
 assert.ok(json('SELECT public.mis_notificaciones();','r1').length>0);falla(`SELECT public.repartidor_aceptar_oferta(${sql(`SELECT id FROM public.ofertas_entrega WHERE repartidor='${ids.r2}';`)});`,'r2');
 sql(`INSERT INTO public.sub_ordenes_envio(id,pedido_id,refaccionaria_id,estado,costo_envio) VALUES(101,100,1,'Confirmada',100); INSERT INTO public.ofertas_entrega(sub_orden_id,repartidor,expira_en,pago_repartidor) VALUES(101,'${ids.r1}',now()+interval '1 minute',80);`);
 falla(`SELECT public.repartidor_aceptar_oferta(${sql('SELECT max(id) FROM public.ofertas_entrega;')});`,'r1',/activa/);
 sql(`UPDATE public.ofertas_entrega SET expira_en=now()-interval '1 second' WHERE sub_orden_id=101;`);
 falla(`SELECT public.repartidor_aceptar_oferta(${sql('SELECT max(id) FROM public.ofertas_entrega;')});`,'r1',/vencida/);
});
prueba('aceptación concurrente: gana exactamente una',async()=>{
 registrar('r1');registrar('r2');ofrecer();
 const r=await Promise.all(['r1','r2'].map(u=>pg.ejecutarAsync(`SELECT public.repartidor_aceptar_oferta(${oferta(u)});`,{rol:'authenticated',usuario:ids[u]})));
 assert.equal(r.filter(x=>x.ok).length,1);assert.equal(sql('SELECT count(*) FROM public.entregas;'),'1');assert.equal(sql("SELECT count(*) FROM public.ofertas_entrega WHERE estado='retirada';"),'1');
});
prueba('recoger, ubicación mínima, intentos persistentes y bloqueo',()=>{
 registrar('r1');ofrecer();const e=aceptar();
 assert.equal(json('SELECT public.cliente_seguimiento_entrega(100);','cliente').ultima_lat,null);
 falla(`SELECT public.repartidor_reportar_ubicacion(${e},25,-100,10);`,'r1');
 sql(`SELECT public.repartidor_confirmar_recogida(${e});`,'r1');assert.equal(sql('SELECT estado FROM public.sub_ordenes_envio WHERE id=100;'),'En ruta');
 falla(`SELECT public.repartidor_reportar_ubicacion(${e},25,-100,1001);`,'r1');
 assert.equal(sql(`SELECT public.repartidor_reportar_ubicacion(${e},25,-100,10);`,'r1'),'t');
 assert.equal(sql(`SELECT public.repartidor_reportar_ubicacion(${e},26,-100,10);`,'r1'),'f');
 const v=json('SELECT public.cliente_seguimiento_entrega(100);','cliente');assert.equal(v.ultima_lat,25);assert.ok(!('telefono' in v));
 falla('SELECT public.cliente_seguimiento_entrega(100);','ajeno');
 for(let i=0;i<5;i++)assert.equal(json(`SELECT public.repartidor_confirmar_entrega(${e},'000000');`,'r1').intentos_restantes,4-i);
 assert.equal(json(`SELECT public.repartidor_confirmar_entrega(${e},'123456');`,'r1').ok,false);
 assert.equal(sql('SELECT intentos FROM public.codigos_entrega;'),'5');assert.ok(Number(sql("SELECT count(*) FROM public.notificaciones WHERE datos->>'motivo' LIKE 'Código bloqueado%';"))>0);
});
prueba('código existente confirma, consume reservas, registra ganancia y oculta posición',()=>{
 registrar('r1');ofrecer();const e=aceptar();sql(`SELECT public.repartidor_confirmar_recogida(${e}); SELECT public.repartidor_reportar_ubicacion(${e},25,-100,10);`,'r1');
 assert.equal(json(`SELECT public.repartidor_confirmar_entrega(${e},'123456');`,'r1').ok,true);
 assert.equal(sql('SELECT estado FROM public.sub_ordenes_envio WHERE id=100;'),'Entregada');
 assert.equal(json('SELECT public.repartidor_mi_panel();','r1').ganancias,80);
 assert.equal(sql('SELECT estado FROM public.reservas_stock;'),'consumida');
 assert.equal(sql('SELECT stock_reservado FROM public.productos WHERE id=1;'),'0');
 assert.equal(sql("SELECT count(*) FROM public.movimientos_inventario WHERE pedido_id=100 AND tipo_movimiento='salida_venta';"),'1');
 assert.equal(sql('SELECT count(*) FROM public.comisiones_ledger WHERE sub_orden_id=100;'),'1');
 assert.equal(sql('SELECT cobro_reportado FROM public.sub_ordenes_envio WHERE id=100;'),'f');
 assert.equal(json('SELECT public.cliente_seguimiento_entrega(100);','cliente').ultima_lat,null);
 assert.equal(json('SELECT public.negocio_bandeja_pedidos(1);','negocio')[0].entrega.estado,'entregada');
});
prueba('interruptor apagado permite preparar red y rechaza operaciones',()=>{
 sql('UPDATE privado.ajustes_delivery SET habilitado=false;');registrar('r1');
 for(const [s,u] of [["SELECT public.negocio_solicitar_repartidor(100);",'negocio'],['SELECT public.repartidor_aceptar_oferta(1);','r1'],['SELECT public.repartidor_confirmar_recogida(1);','r1'],["SELECT public.repartidor_confirmar_entrega(1,'123456');",'r1'],['SELECT public.repartidor_reportar_ubicacion(1,25,-100,10);','r1']])falla(s,u,/delivery_deshabilitado/);
});
prueba('reversión restaura funciones y no modifica cron',()=>{
 const antes=sql("SELECT definicion FROM privado.delivery_definiciones_previas WHERE firma='public.negocio_bandeja_pedidos(bigint,integer)';");
 const cron=sql("SELECT coalesce(jsonb_agg(to_jsonb(j)),'[]') FROM cron.job j;");
 sql(leer('supabase/operaciones/reversion_delivery_20261123.sql'));
 assert.equal(sql("SELECT to_regclass('public.entregas') IS NULL;"),'t');
 assert.equal(sql("SELECT pg_get_functiondef('public.negocio_bandeja_pedidos(bigint,integer)'::regprocedure);"),antes);
 assert.equal(sql("SELECT coalesce(jsonb_agg(to_jsonb(j)),'[]') FROM cron.job j;"),cron);
 sql(leer('supabase/migrations/20261123_delivery.sql'));
});
