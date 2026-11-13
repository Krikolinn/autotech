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
  'supabase/migrations/20261126_economia_delivery.sql',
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

const claves=['costo_laboral_repartidor_pct','procesamiento_pct','reserva_incidentes_pct','retencion_isr_pct','retencion_iva_pct','seguro_entrega'];
function parametros(){
 for(const [k,v] of Object.entries({procesamiento_pct:4,seguro_entrega:5,reserva_incidentes_pct:2,retencion_isr_pct:1,retencion_iva_pct:8,costo_laboral_repartidor_pct:10}))
  sql(`SELECT public.admin_guardar_parametro_economico('${k}',${v});`,'admin');
}
const tarifa=(base,km=0)=>sql(`SELECT public.negocio_guardar_tarifa_delivery(1,'envio_directo',${base},${km},0,100);`,'negocio');
const condiciones=()=>json('SELECT condiciones_economicas FROM public.ofertas_entrega ORDER BY id LIMIT 1;');
const subsidio=(presupuesto=200,tope=200)=>sql(`SELECT public.negocio_crear_subsidio_delivery(1,${presupuesto},${tope});`,'negocio');
function fallaCodigo(s,u,codigo,patron){
 // El helper compartido conserva stderr; VERBOSITY verbose permite comprobar SQLSTATE.
 falla(`\\set VERBOSITY verbose\n${s}`,u,new RegExp(codigo));
 if(patron)falla(s,u,patron);
}
prueba('E-4/E-8: positivo sin cuantificar permite oferta sin afirmar rentabilidad',()=>{
 registrar('r1'); ofrecer(); const c=condiciones();
 assert.equal(c.contribucion_envio,20); assert.equal(c.rentabilidad_confirmada,false);
 assert.deepEqual(c.costos_no_cuantificados,claves); assert.deepEqual(c.parametros,{});
 assert.equal(c.version_calculo,1); assert.ok(c.calculado_en); assert.ok(c.oferta_expira_en);
});
prueba('E-4/E-5: numeric exacto; retenciones informativas y versiones vigentes',()=>{
 parametros(); registrar('r1'); tarifa(60); ofrecer(); const c=condiciones();
 assert.equal(sql("SELECT (condiciones_economicas->>'contribucion_envio')::numeric=23.00 FROM public.ofertas_entrega;"),'t');
 assert.deepEqual(c.retenciones,{isr:0.6,iva:4.8}); assert.equal(c.rentabilidad_confirmada,true);
 assert.deepEqual(c.costos_no_cuantificados,[]); assert.equal(Object.keys(c.parametros).length,6);
 const anterior=c.parametros.procesamiento_pct;
 const futuro=sql("SELECT public.admin_guardar_parametro_economico('procesamiento_pct',99,now()+interval '1 day');",'admin');
 assert.notEqual(String(anterior),futuro);
 assert.equal(json("SELECT privado.economia_envio(100,60,now());").parametros.procesamiento_pct,anterior);
 const nulo=sql("SELECT public.admin_guardar_parametro_economico('procesamiento_pct',NULL);",'admin');
 const n=json('SELECT privado.economia_envio(100,60,now());');
 assert.equal(String(n.parametros.procesamiento_pct),nulo); assert.deepEqual(n.costos_no_cuantificados,['procesamiento_pct']);
 assert.equal(n.rentabilidad_confirmada,false);
 // Desempate id DESC con idéntica vigencia.
 sql("SELECT public.admin_guardar_parametro_economico('seguro_entrega',7,'2020-01-01'); SELECT public.admin_guardar_parametro_economico('seguro_entrega',9,'2020-01-01');",'admin');
 assert.equal(sql("SELECT valor FROM privado.economia_parametro('seguro_entrega','2020-01-02');"),'9');
});
prueba('E-1: contribución neutra permitida',()=>{
 registrar('r1'); tarifa(100); ofrecer(); assert.equal(condiciones().contribucion_envio,0);
});
prueba('E-1/E-3: pago 300 sin subsidio bloquea toda la solicitud',()=>{
 registrar('r1'); tarifa(300);
 fallaCodigo('SELECT public.negocio_solicitar_repartidor(100);','negocio','P0001',/margen_negativo/);
 assert.equal(sql('SELECT count(*) FROM public.ofertas_entrega;'),'0');
});
prueba('E-6/E-7: reserva exacta del déficit, copia y liberación al cancelar',()=>{
 registrar('r1'); tarifa(300); const s=subsidio(); ofrecer();
 assert.equal(condiciones().subsidio_requerido,200);
 const e=aceptar();
 assert.equal(sql(`SELECT consumido=200 AND consumido<=presupuesto FROM public.delivery_subsidios WHERE id=${s};`),'t');
 const c=json(`SELECT condiciones_economicas FROM public.entregas WHERE id=${e};`);
 assert.deepEqual(c.subsidio,{id:Number(s),importe:200});
 const original=condiciones(); delete c.subsidio; assert.deepEqual(c,original);
 sql(`SELECT public.negocio_cancelar_entrega(${e},'Cancelación de prueba');`,'negocio');
 assert.equal(sql(`SELECT consumido=0 FROM public.delivery_subsidios WHERE id=${s};`),'t');
 assert.equal(sql(`SELECT liberado_en IS NOT NULL FROM public.delivery_subsidios_consumos WHERE entrega_id=${e};`),'t');
 // Reasignar reutiliza la fila y crea un consumo nuevo.
 sql('SELECT public.repartidor_disponibilidad(true);','r1'); ofrecer(); aceptar();
 assert.equal(sql(`SELECT count(*) FROM public.delivery_subsidios_consumos WHERE entrega_id=${e};`),'2');
 assert.equal(sql(`SELECT consumido=200 FROM public.delivery_subsidios WHERE id=${s};`),'t');
});
prueba('E-6: dos aceptaciones concurrentes compiten por un único presupuesto',async()=>{
 registrar('r1'); registrar('r2'); tarifa(300); const s=subsidio();
 sql(`INSERT INTO public.sub_ordenes_envio(id,pedido_id,refaccionaria_id,estado,costo_envio,expira_en,destino_gps_lat,destino_gps_lng) VALUES(101,100,1,'Confirmada',100,now()+interval '1 day',25,-100);`);
 ofrecer(); sql('SELECT public.negocio_solicitar_repartidor(101);','negocio');
 const a=sql(`SELECT id FROM public.ofertas_entrega WHERE sub_orden_id=100 AND repartidor='${ids.r1}' AND estado='ofrecida';`);
 const b=sql(`SELECT id FROM public.ofertas_entrega WHERE sub_orden_id=101 AND repartidor='${ids.r2}' AND estado='ofrecida';`);
 const resultados=await Promise.all([
  pg.ejecutarAsync(`SELECT public.repartidor_aceptar_oferta(${a});`,{rol:'authenticated',usuario:ids.r1}),
  pg.ejecutarAsync(`SELECT public.repartidor_aceptar_oferta(${b});`,{rol:'authenticated',usuario:ids.r2})
 ]);
 assert.equal(resultados.filter(r=>r.ok).length,1,JSON.stringify(resultados));
 assert.match(resultados.find(r=>!r.ok).mensaje,/subsidio_agotado/);
 assert.equal(sql(`SELECT consumido=200 AND consumido<=presupuesto FROM public.delivery_subsidios WHERE id=${s};`),'t');
 assert.equal(sql('SELECT count(*) FROM public.entregas;'),'1');
 assert.equal(sql('SELECT count(*) FROM public.delivery_subsidios_consumos WHERE liberado_en IS NULL;'),'1');
});
prueba('E-3: distancia extrema con por_km conserva numeric y bloquea margen negativo',()=>{
 registrar('r1'); tarifa(40,123.45); sql('UPDATE public.sub_ordenes_envio SET distancia_km=500 WHERE id=100;');
 assert.equal(sql("SELECT (privado.delivery_pago_simulado(1,'envio_directo',100,500)->>'pago_repartidor')::numeric=61765.00;"),'t');
 falla('SELECT public.negocio_solicitar_repartidor(100);','negocio',/margen_negativo/);
 assert.equal(sql('SELECT count(*) FROM public.ofertas_entrega;'),'0');
});
prueba('E-2/E-5/E-7: inmutabilidad incluso para UPDATE como superusuario',()=>{
 parametros(); registrar('r1'); tarifa(60); ofrecer(); const e=aceptar();
 for(const cambio of ['pago_repartidor=1','tarifa_id=NULL',"condiciones_economicas='{}'::jsonb"])
  fallaCodigo(`UPDATE public.entregas SET ${cambio} WHERE id=${e};`,null,'42501');
 for(const cambio of ['pago_repartidor=1',"condiciones_economicas='{}'::jsonb"])
  fallaCodigo(`UPDATE public.ofertas_entrega SET ${cambio};`,null,'42501');
 fallaCodigo('UPDATE public.economia_parametros SET valor=0;',null,'42501');
 fallaCodigo('DELETE FROM public.economia_parametros;',null,'42501');
});
prueba('E-6: autorización, SELECT aislado y anon sin acceso',()=>{
 fallaCodigo('SELECT public.negocio_crear_subsidio_delivery(1,200,200);','ajeno','42501');
 fallaCodigo("SELECT public.admin_simular_economia_envio(1,'envio_directo',100,0);",'cliente','42501');
 fallaCodigo("SELECT public.admin_guardar_parametro_economico('seguro_entrega',5);",'cliente','42501');
 fallaCodigo('SELECT public.admin_crear_subsidio_delivery(200,200);','negocio','42501');
 registrar('r1'); tarifa(300); const s=subsidio(); ofrecer(); aceptar();
 for(const t of ['delivery_subsidios','delivery_subsidios_consumos']){
  assert.equal(sql(`SELECT count(*) FROM public.${t};`,'ajeno'),'0');
  assert.equal(sql(`SELECT count(*) FROM public.${t};`,'cliente'),'0');
  assert.equal(sql(`SELECT count(*) FROM public.${t};`,'negocio'),'1');
 }
 for(const t of ['economia_parametros','delivery_subsidios','delivery_subsidios_consumos']){
  assert.equal(pg.ejecutar(`SELECT * FROM public.${t};`,{rol:'anon'}).ok,false);
  assert.equal(sql(`SELECT has_table_privilege('authenticated','public.${t}','INSERT,UPDATE,DELETE') OR has_table_privilege('service_role','public.${t}','SELECT,INSERT,UPDATE,DELETE');`),'f');
 }
 fallaCodigo(`SELECT public.negocio_desactivar_subsidio_delivery(${s});`,'ajeno','42501');
 sql(`SELECT public.negocio_desactivar_subsidio_delivery(${s});`,'negocio');
 assert.equal(sql(`SELECT activo FROM public.delivery_subsidios WHERE id=${s};`),'f');
 sql(`INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES('${ids.ajeno}','supervisor_operaciones','${ids.admin}');`);
 sql("SELECT public.admin_simular_economia_envio(1,'envio_directo',100,0);",'ajeno');
 assert.equal(sql('SELECT count(*) FROM public.delivery_subsidios;','ajeno'),'1');
});
prueba('E-4: simulación coincide con oferta real: negocio > general > ajuste',()=>{
 parametros(); registrar('r1'); sql('UPDATE public.sub_ordenes_envio SET distancia_km=3 WHERE id=100;');
 for(const nivel of ['ajuste','general','negocio']){
  if(nivel==='general')sql("SELECT public.admin_guardar_tarifa_delivery('envio_directo',40,2,10,90);",'admin');
  if(nivel==='negocio')tarifa(35,3);
  const sim=json("SELECT public.admin_simular_economia_envio(1,'envio_directo',100,3);",'admin');
  ofrecer(); const real=condicionesUltima();
  assert.equal(sim.pago_repartidor,Number(sql("SELECT pago_repartidor FROM public.ofertas_entrega WHERE estado='ofrecida';")));
  for(const k of ['contribucion_envio','retenciones','parametros','costos_no_cuantificados','tarifa_id'])assert.deepEqual(sim[k],real[k],nivel+':'+k);
  sql("UPDATE public.ofertas_entrega SET estado='expirada' WHERE estado='ofrecida';");
 }
});
function condicionesUltima(){return json('SELECT condiciones_economicas FROM public.ofertas_entrega ORDER BY id DESC LIMIT 1;');}
prueba('E-6: preferencia negocio, vigencia, tope y plataforma autorizada',()=>{
 const plataforma=sql('SELECT public.admin_crear_subsidio_delivery(500,200);','admin');
 const negocio=subsidio();
 assert.equal(sql('SELECT privado.delivery_subsidio_disponible(1,200,false);'),negocio);
 assert.equal(sql('SELECT privado.delivery_subsidio_disponible(2,200,false);'),plataforma);
 assert.equal(sql('SELECT privado.delivery_subsidio_disponible(1,201,false) IS NULL;'),'t');
 sql(`SELECT public.negocio_desactivar_subsidio_delivery(${negocio});`,'negocio');
 assert.equal(sql('SELECT privado.delivery_subsidio_disponible(1,200,false);'),plataforma);
 sql(`SELECT public.admin_desactivar_subsidio_delivery(${plataforma});`,'admin');
 assert.equal(sql('SELECT privado.delivery_subsidio_disponible(1,200,false) IS NULL;'),'t');
 const futuro=subsidio(); sql(`UPDATE public.delivery_subsidios SET vigente_desde=now()+interval '1 day' WHERE id=${futuro};`);
 assert.equal(sql('SELECT privado.delivery_subsidio_disponible(1,200,false) IS NULL;'),'t');
 fallaCodigo("SELECT public.admin_guardar_parametro_economico('procesamiento_pct',101);",'admin','22023');
 fallaCodigo('SELECT public.negocio_crear_subsidio_delivery(1,0,1);','negocio','22023');
});
prueba('E-6: cancelación desde trigger de suborden también libera subsidio',()=>{
 registrar('r1'); tarifa(300); const s=subsidio(); ofrecer(); aceptar();
 sql("UPDATE public.sub_ordenes_envio SET estado='Expirada' WHERE id=100;");
 assert.equal(sql(`SELECT consumido=0 FROM public.delivery_subsidios WHERE id=${s};`),'t');
 assert.equal(sql('SELECT liberado_en IS NOT NULL FROM public.delivery_subsidios_consumos;'),'t');
});
prueba('reversión completa y reaplicación sin cambiar las RPC ni el interruptor',()=>{
 const firmas=['public.negocio_solicitar_repartidor(bigint)','public.repartidor_aceptar_oferta(bigint)'];
 const definiciones=firmas.map(f=>sql(`SELECT pg_get_functiondef('${f}'::regprocedure);`));
 const interruptor=sql('SELECT habilitado FROM privado.ajustes_delivery;');
 sql(leer('supabase/operaciones/reversion_economia_delivery_20261126.sql'));
 for(const t of ['economia_parametros','delivery_subsidios','delivery_subsidios_consumos'])assert.equal(sql(`SELECT to_regclass('public.${t}') IS NULL;`),'t');
 assert.equal(sql("SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('entregas','ofertas_entrega') AND column_name='condiciones_economicas';"),'0');
 assert.equal(sql("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND (p.proname LIKE 'economia_%' OR p.proname IN ('delivery_subsidio_disponible','delivery_pago_simulado','admin_simular_economia_envio','admin_guardar_parametro_economico','negocio_crear_subsidio_delivery','admin_crear_subsidio_delivery','negocio_desactivar_subsidio_delivery','admin_desactivar_subsidio_delivery'));"),'0');
 sql(leer('supabase/migrations/20261126_economia_delivery.sql'));
 for(const [i,f] of firmas.entries())assert.equal(sql(`SELECT pg_get_functiondef('${f}'::regprocedure);`),definiciones[i]);
 assert.equal(sql('SELECT habilitado FROM privado.ajustes_delivery;'),interruptor);
 registrar('r1'); ofrecer(); assert.equal(condiciones().rentabilidad_confirmada,false);
});
prueba('reversión se niega con subsidios comprometidos en entregas vigentes',()=>{
 registrar('r1'); tarifa(300); subsidio(); ofrecer(); aceptar();
 falla(leer('supabase/operaciones/reversion_economia_delivery_20261126.sql'),null,/subsidios comprometidos/);
 assert.equal(sql("SELECT to_regclass('public.delivery_subsidios') IS NOT NULL;"),'t');
});
