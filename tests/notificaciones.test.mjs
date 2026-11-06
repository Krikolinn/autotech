// NOTIF-2: PostgreSQL efímero; cadena completa hasta 20261119 + outbox. Claude ejecuta.
import { test, before, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
].map(p => path.join(RAIZ, p));
const leer = p => readFileSync(path.join(RAIZ,p),'utf8');
const MIGRACION = leer('supabase/migrations/20261120_notificaciones.sql');
const REVERSION = leer('supabase/operaciones/reversion_notificaciones_20261120.sql');
const usuarios = {
  cliente:'00000000-0000-0000-0000-00000000000a', ajeno:'00000000-0000-0000-0000-00000000000b',
  admin:'00000000-0000-0000-0000-000000000001', personal:'00000000-0000-0000-0000-000000000002',
  otro:'00000000-0000-0000-0000-000000000003', revocado:'00000000-0000-0000-0000-000000000004',
  sinconfirmar:'00000000-0000-0000-0000-000000000005', superadmin:'00000000-0000-0000-0000-000000000006',
};
const como = n => ['anon','service_role','authenticated'].includes(n) ? {rol:n}
  : {rol:'authenticated',usuario:usuarios[n]};
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios PostgreSQL; define AUTOTECH_PG_BIN. No cuenta como aprobada.';
const prueba = (n,f) => test(`[NOTIF-2] ${n}`,{skip:omitir},f);
let pg, anteriores, cronAntes;
function sql(q,n) { const r=pg.ejecutar(q,n ? como(n) : undefined); assert.ok(r.ok,r.mensaje); return r.salida; }
const json = (q,n) => JSON.parse(sql(q,n));
const texto = s => s==null ? 'NULL' : `'${String(s).replaceAll("'","''")}'`;
const literal = v => `${texto(JSON.stringify(v))}::jsonb`;
function rechaza(q,n='cliente',codigo='42501') {
  sql(`DO $prueba$ BEGIN BEGIN EXECUTE $consulta$${q}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN RETURN; END;
    RAISE EXCEPTION 'Debió fallar con ${codigo}'; END $prueba$;`,n);
}
const cron = () => sql('SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY jobid),\'[]\') FROM cron.job j;');
const esquema = () => json(`SELECT jsonb_build_object(
  'funciones',(SELECT jsonb_object_agg(p.oid::regprocedure::text,jsonb_build_array(md5(p.prosrc),p.proacl::text,p.proconfig::text))
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado')),
  'triggers',(SELECT jsonb_agg(pg_get_triggerdef(oid) ORDER BY tgrelid,tgname) FROM pg_trigger WHERE NOT tgisinternal),
  'politicas',(SELECT jsonb_agg(to_jsonb(p) ORDER BY tablename,policyname) FROM pg_policies p WHERE schemaname IN ('public','privado')),
  'tablas',(SELECT jsonb_agg(jsonb_build_array(c.relname,c.relacl::text,c.relrowsecurity) ORDER BY c.relname)
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind IN ('r','S')));`);
before(async () => {
  if(omitir) return;
  const i=ARCHIVOS.findIndex(p=>p.endsWith('20261118_invitaciones_personal.sql'));
  pg=await crearPostgresLocal({binarios,archivos:ARCHIVOS.slice(0,i)});
  sql('ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;');
  for(const archivo of ARCHIVOS.slice(i)) sql(readFileSync(archivo,'utf8'));
  anteriores=esquema(); cronAntes=cron();
  assert.equal(JSON.parse(cronAntes).length,2);
  sql(MIGRACION); assert.equal(cron(),cronAntes);
});
after(() => pg?.detener());
afterEach(() => { if(!omitir) assert.equal(cron(),cronAntes,'ninguna operación modifica cron.job'); });
beforeEach(() => {
  if(omitir) return;
  sql(`TRUNCATE public.refaccionarias,public.establecimientos_servicio,public.categorias,public.profiles,auth.users RESTART IDENTITY CASCADE;
    ${leer('tests/sql/datos-checkout.sql')}
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ${Object.entries(usuarios).filter(([n])=>!['cliente','ajeno'].includes(n))
      .map(([n,id])=>`('${id}','${n}@auto.test',${n==='sinconfirmar'?'NULL':'now()'})`).join(',')};
    UPDATE auth.users SET email_confirmed_at=now() WHERE id IN ('${usuarios.cliente}','${usuarios.ajeno}');
    INSERT INTO public.profiles(id,email,full_name,rol) VALUES ${Object.entries(usuarios).map(([n,id])=>
      `('${id}','perfil-${n}@incorrecto.test','${n}','${n==='superadmin'?'superadmin':['admin','personal','otro','revocado'].includes(n)?'empleado':'cliente'}')`).join(',')};
    INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo) VALUES
      ('${usuarios.admin}',1,'admin',true),('${usuarios.personal}',1,'empleado',true),
      ('${usuarios.otro}',2,'admin',true),('${usuarios.revocado}',1,'empleado',false);
    INSERT INTO public.personal_establecimiento(usuario_id,establecimiento_id,rol_negocio,activo) VALUES
      ('${usuarios.admin}',1,'admin',true),('${usuarios.personal}',1,'empleado',true),
      ('${usuarios.otro}',2,'admin',true),('${usuarios.revocado}',1,'empleado',false);
    UPDATE public.establecimientos_servicio SET latitud=0,longitud=0,verificado=true WHERE id IN (1,2);
    INSERT INTO public.capacidades_proveedor(establecimiento_id,categoria,activa) VALUES (1,'bateria',true),(2,'bateria',true);
    INSERT INTO public.cobertura_proveedor(establecimiento_id,centro_lat,centro_lng,radio_km) VALUES (1,0,0,10),(2,0,0,10);
    UPDATE public.refaccionarias SET publicado_en=now(),abierto_24h=true;
    SELECT setval('public.refaccionarias_id_seq',3);
    UPDATE public.establecimientos_servicio SET publicado_en=now();
    UPDATE public.configuracion_publica SET valor='false' WHERE clave='modo_demo';
    UPDATE public.configuracion_publica SET valor='{"activo":false}' WHERE clave='piloto_servicios';
    UPDATE public.configuracion_publica SET valor='100' WHERE clave IN ('solicitudes_servicio_por_hora','max_pedidos_por_hora_usuario','max_pedidos_abiertos_usuario');
    UPDATE public.notificaciones_canales SET activo=(canal='app'),proveedor=NULL;`);
  sql("SELECT public.proveedor_declarar_disponibilidad(1,'disponible',1);",'admin');
  sql("SELECT public.proveedor_declarar_disponibilidad(2,'disponible',1);",'otro');
});
const correo = (activo=true) => sql(`SELECT public.admin_configurar_canal_notificacion('correo',${activo},'local');`,'superadmin');
const checkout = (extras={}) => json(`SELECT public.checkout_crear_pedido(${literal({partidas:[{producto_id:1,cantidad:1,destino:{tipo:'recoger_tienda'}}],servicios:[],...extras})});`,'cliente');
const sub = pedido => Number(sql(`SELECT id FROM public.sub_ordenes_envio WHERE pedido_id=${pedido} ORDER BY id LIMIT 1;`));
const cambiar = (id,estado,motivo=null) => json(`SELECT public.negocio_cambiar_estado_suborden(${id},${texto(estado)},${texto(motivo)});`,'admin');
// El cliente solo puede tener una solicitud activa: se cancela la anterior como lo haría en la app.
const cancelarActivas = () => { for (const id of json(`SELECT coalesce(jsonb_agg(id),'[]') FROM public.solicitudes_servicio
  WHERE cliente_id='${usuarios.cliente}' AND estado IN ('abierta','con_ofertas');`))
  sql(`SELECT public.cliente_cancelar_solicitud(${id},'Prueba: nueva solicitud');`,'cliente'); };
const crear = () => (cancelarActivas(), json(`SELECT public.cliente_crear_solicitud_servicio(${literal({categoria:'bateria',descripcion:'Privado 8112345678 cliente@secreto.test',
  latitud:0,longitud:0.01234,referencia_ubicacion:'Casa privada',en_via_rapida:false,hay_peligro:false})});`,'cliente').solicitud_id);
const ofertar = (id,est=1,n='admin') => json(`SELECT public.proveedor_enviar_oferta(${id},${est},${literal({precio:350,traslada_iva:true,alcance:'Ayuda profesional'})});`,n).oferta_id;
const aceptar = oferta => sql(`SELECT public.cliente_aceptar_oferta(${oferta});`,'cliente');
const avanzar = (id,estado,motivo=null) => sql(`SELECT public.proveedor_actualizar_solicitud(${id},${texto(estado)},${texto(motivo)});`,'admin');
const notificaciones = (evento,id) => json(`SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY id),'[]') FROM public.notificaciones n
  WHERE evento=${texto(evento)} ${id==null?'':`AND entidad_id=${texto(id)}`};`);
function exactas(evento,id,destinatarios,canales=['app']) {
  const filas=notificaciones(evento,id);
  const esperadas=destinatarios.flatMap(n=>canales.map(c=>`${usuarios[n]}:${c}`)).sort();
  assert.deepEqual(filas.map(n=>`${n.destinatario_id}:${n.canal}`).sort(),esperadas,evento);
  for(const n of filas.filter(n=>n.canal==='app')) { assert.equal(n.estado,'entregada'); assert.ok(n.entregada_en); }
  return filas;
}
const reclamar = (limite=500,lease=60) => json(`SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.notificaciones_reclamar('correo',${limite},${lease}) r;`,'service_role');
const registrar = (n,resultado,mensaje=null,codigo=null,detalle=null) => sql(`SELECT public.notificaciones_registrar_intento(${n.id},
  ${texto(resultado)},${texto(mensaje)},${texto(codigo)},${texto(detalle)},${texto(n.reclamo_id)});`,'service_role');
const fila = id => json(`SELECT to_jsonb(n) FROM public.notificaciones n WHERE id=${id};`);
const recordatorios = () => Number(sql('SELECT public.notificaciones_generar_recordatorios();','service_role'));
const invitar = (correo='cliente-a@prueba.test',tipo='refaccionaria') => json(`SELECT public.negocio_invitar(${texto(tipo)},1,${texto(correo)},'empleado',7);`,'admin');
const productor = (id,clave='duplicado') => `SELECT privado.notificar('pedido_nuevo',${texto(clave)},'${usuarios.admin}',
  'refaccionaria',1,'sub_orden',${texto(id)},'{"pedido":1,"parte":1}',ARRAY['app','correo']);`;

prueba('checkout atómico: personal activo exacto, partidas completas, IVA, plazo, modalidad e idempotencia',()=>{
  const clave='aaaaaaaa-0000-4000-8000-000000000001';
  const p=checkout({clave_idempotencia:clave}); const id=sub(p.pedido_id);
  const ns=exactas('pedido_nuevo',id,['admin','personal'],['app','correo']);
  for(const n of ns) {
    assert.deepEqual(Object.keys(n.datos).sort(),['modalidad','parte','pedido','responder_antes','total_con_iva']);
    assert.equal(n.datos.total_con_iva,p.resumen.total); assert.equal(n.datos.total_con_iva,522);
    assert.equal(n.datos.parte,id); assert.equal(n.datos.pedido,p.pedido_id);
    assert.equal(n.datos.modalidad,'Recoger en tienda'); assert.ok(n.datos.responder_antes);
    if(n.canal==='correo') { assert.equal(n.estado,'descartada'); assert.equal(n.motivo_descarte,'canal_inactivo'); }
  }
  assert.equal(checkout({clave_idempotencia:clave}).pedido_id,p.pedido_id);
  exactas('pedido_nuevo',id,['admin','personal'],['app','correo']);
  assert.equal(sql('SELECT stock_actual||\':\'||stock_reservado FROM public.productos WHERE id=1;'),'4:1');
  assert.equal(sql("SELECT count(*) FROM public.reservas_stock WHERE estado='activa';"),'1');
  sql(productor(id));sql(productor(id));
  assert.equal(sql("SELECT count(*) FROM public.notificaciones WHERE clave_idempotencia='duplicado';"),'2');
  // Tanto negocio como outbox se deshacen si la transacción de compra aborta.
  const antes=sql('SELECT count(*) FROM public.notificaciones;');
  sql(`BEGIN; ${productor(id,'rollback')} ROLLBACK;`);
  assert.equal(sql('SELECT count(*) FROM public.notificaciones;'),antes);
  sql(`BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='${usuarios.cliente}';
    SELECT public.checkout_crear_pedido(${literal({partidas:[{producto_id:1,cantidad:1,destino:{tipo:'recoger_tienda'}}]})});
    SET CONSTRAINTS notificaciones_suborden IMMEDIATE; ROLLBACK;`);
  assert.equal(sql('SELECT count(*) FROM public.notificaciones;'),antes);
  assert.equal(sql('SELECT stock_actual||\':\'||stock_reservado FROM public.productos WHERE id=1;'),'4:1');
  const envio=checkout({partidas:[{producto_id:1,cantidad:1,destino:{tipo:'direccion_guardada',direccion_id:1}}]});
  assert.equal(notificaciones('pedido_nuevo',sub(envio.pedido_id))[0].datos.total_con_iva,envio.resumen.total);
});

prueba('estados de pedido: confirmación, listo, entrega, rechazo saneado, cancelación y vencimiento',()=>{
  let id=sub(checkout().pedido_id);
  cambiar(id,'Confirmada'); exactas('pedido_confirmado',id,['cliente']);
  cambiar(id,'Lista para recoger'); exactas('pedido_listo',id,['cliente'],['app','correo']);
  const codigo=sql(`SELECT public.cliente_codigo_entrega(${id});`,'cliente');
  assert.equal(json(`SELECT public.negocio_confirmar_entrega(${id},'${codigo}',false);`,'admin').ok,true);
  exactas('pedido_entregado',id,['cliente']);
  assert.equal(sql("SELECT count(*) FROM public.reservas_stock WHERE estado='consumida';"),'1');
  assert.equal(sql('SELECT count(*) FROM public.comisiones_ledger;'),'1');
  id=sub(checkout().pedido_id);
  cambiar(id,'Rechazada','Sin stock cliente@secreto.test 8112345678 ABCD901010XYZ 646180157037640912 '+ 'a'.repeat(64));
  const rechazadas=exactas('pedido_rechazado',id,['cliente'],['app','correo']);
  for(const n of rechazadas) { assert.ok(n.datos.motivo.length<=140); assert.ok(n.datos.motivo.startsWith('Sin stock')); }
  id=sub(checkout().pedido_id);
  sql(`SELECT public.cliente_cancelar_suborden(${id},'Cambio de planes');`,'cliente');
  exactas('pedido_cancelado_cliente',id,['admin','personal']);
  id=sub(checkout().pedido_id);
  sql(`UPDATE public.sub_ordenes_envio SET expira_en=now()-interval '1 minute' WHERE id=${id};
    SELECT public.liberar_reservas_vencidas();`);
  exactas('pedido_vencido',id,['cliente']);
  assert.equal(sql(`SELECT estado FROM public.reservas_stock WHERE sub_orden_id=${id};`),'liberada');
});

prueba('pedido con dos negocios: cada parte avisa exclusivamente a su personal y resumen propio',()=>{
  const p=checkout({partidas:[1,2].map(producto_id=>({producto_id,cantidad:1,destino:{tipo:'recoger_tienda'}}))});
  const partes=json(`SELECT jsonb_agg(to_jsonb(s) ORDER BY refaccionaria_id) FROM public.sub_ordenes_envio s WHERE pedido_id=${p.pedido_id};`);
  assert.equal(partes.length,2);
  exactas('pedido_nuevo',partes[0].id,['admin','personal'],['app','correo']);
  exactas('pedido_nuevo',partes[1].id,['otro'],['app','correo']);
  for(const n of ['admin','personal','otro']) {
    const resumen=json(`SELECT public.negocio_resumen_pendientes('refaccionaria',${n==='otro'?2:1});`,n);
    assert.equal(resumen.pedidos_pendientes,1); assert.ok(resumen.responder_antes);
  }
  rechaza("SELECT public.negocio_resumen_pendientes('refaccionaria',2);",'admin');
});

prueba('recordatorios: ventanas, idempotencia por tipo y expira_en; cambio/cancelación descarta al reclamar',()=>{
  correo(); const id=sub(checkout().pedido_id);
  sql(`UPDATE public.sub_ordenes_envio SET expira_en=now()+interval '16 minutes' WHERE id=${id};`);
  assert.equal(recordatorios(),0);
  sql(`UPDATE public.sub_ordenes_envio SET expira_en=now()+interval '14 minutes' WHERE id=${id};`);
  assert.equal(recordatorios(),4); assert.equal(recordatorios(),0);
  assert.equal(sql("SET TIME ZONE 'Pacific/Auckland'; SELECT public.notificaciones_generar_recordatorios();",'service_role'),'0');
  exactas('reserva_por_vencer',id,['admin','personal'],['app','correo']);
  sql(`SELECT public.cliente_cancelar_suborden(${id},NULL);`,'cliente');
  assert.deepEqual(reclamar(),[]);
  assert.ok(notificaciones('reserva_por_vencer',id).filter(n=>n.canal==='correo').every(n=>n.estado==='descartada' && n.motivo_descarte==='entidad_no_vigente'));
  const id2=sub(checkout().pedido_id); cambiar(id2,'Confirmada');
  sql(`UPDATE public.sub_ordenes_envio SET expira_en=now()+interval '61 minutes' WHERE id=${id2};`);
  assert.equal(recordatorios(),0);
  sql(`UPDATE public.sub_ordenes_envio SET expira_en=now()+interval '59 minutes' WHERE id=${id2};`);
  assert.equal(recordatorios(),1); assert.equal(recordatorios(),0);
  exactas('reserva_por_vencer',id2,['cliente']);
  sql(`UPDATE public.sub_ordenes_envio SET expira_en=expira_en+interval '1 second' WHERE id=${id2};`);
  assert.equal(recordatorios(),1); // un nuevo plazo produce otra clave.
});

prueba('auxilio usa cobertura/capacidad/publicación; datos mínimos y personal activo exacto',()=>{
  sql('UPDATE public.cobertura_proveedor SET radio_km=1 WHERE establecimiento_id=2;');
  const id=crear(); const ns=exactas('auxilio_solicitud_nueva',id,['admin','personal'],['app','correo']);
  for(const n of ns) {
    assert.deepEqual(Object.keys(n.datos).sort(),['categoria','distancia_aprox_km','vence_en']);
    assert.equal(n.datos.distancia_aprox_km,1); assert.equal(typeof n.datos.categoria,'string');
  }
  assert.equal(json("SELECT public.negocio_resumen_pendientes('establecimiento',1);",'admin').solicitudes_pendientes,1);
  assert.equal(json("SELECT public.negocio_resumen_pendientes('establecimiento',2);",'otro').solicitudes_pendientes,0);
  ofertar(id);
  assert.equal(json("SELECT public.negocio_resumen_pendientes('establecimiento',1);",'admin').solicitudes_pendientes,0);
  sql('UPDATE public.capacidades_proveedor SET activa=false;');
  const otra=crear(); exactas('auxilio_solicitud_nueva',otra,[]);
});

prueba('auxilio omite proveedores sin publicar, inactivos y personal revocado; usa criterio de bandeja',()=>{
  sql('UPDATE public.establecimientos_servicio SET publicado_en=NULL WHERE id=2;');
  const enBandeja = id => assert.ok(json('SELECT public.proveedor_bandeja_solicitudes(1);','admin').abiertas.some(s=>s.id===id));
  const a=crear(); exactas('auxilio_solicitud_nueva',a,['admin','personal'],['app','correo']); enBandeja(a);
  sql('UPDATE public.establecimientos_servicio SET publicado_en=now(),activo=false WHERE id=2;');
  const b=crear(); exactas('auxilio_solicitud_nueva',b,['admin','personal'],['app','correo']); enBandeja(b);
});

prueba('ofertas y servicio: recepción, aceptación, no elegida, en camino, inicio y cierre con código',()=>{
  const id=crear(), a=ofertar(id), b=ofertar(id,2,'otro');
  exactas('oferta_recibida',a,['cliente'],['app','correo']);
  exactas('oferta_recibida',b,['cliente'],['app','correo']);
  aceptar(a); exactas('oferta_aceptada',a,['admin','personal'],['app','correo']);
  exactas('oferta_no_elegida',b,['otro']);
  avanzar(id,'en_camino'); exactas('servicio_en_camino',id,['cliente']);
  avanzar(id,'en_servicio'); exactas('servicio_iniciado',id,['cliente']);
  const codigo=sql(`SELECT public.cliente_codigo_cierre(${id});`,'cliente');
  assert.equal(json(`SELECT public.proveedor_completar_servicio(${id},'${codigo}',true);`,'admin').ok,true);
  exactas('servicio_completado',id,['cliente']);
  assert.equal(sql(`SELECT count(*) FROM public.comisiones_ledger WHERE solicitud_servicio_id=${id};`),'1');
});

prueba('cancelaciones avisan a la contraparte; vencimiento del sistema avisa a cliente y participantes',()=>{
  const id=crear(), a=ofertar(id); aceptar(a);
  sql(`SELECT public.cliente_cancelar_solicitud(${id},'Ya no necesito ayuda');`,'cliente');
  exactas('servicio_cancelado',id,['admin','personal'],['app','correo']);
  const id2=crear(), b=ofertar(id2); aceptar(b);
  avanzar(id2,'cancelada_proveedor','No puedo atender');
  exactas('servicio_cancelado',id2,['cliente'],['app','correo']);
  const id3=crear(); ofertar(id3);
  sql(`UPDATE public.solicitudes_servicio SET expira_en=now()-interval '1 minute' WHERE id=${id3}; SELECT public.mantenimiento_servicios();`);
  exactas('servicio_vencido',id3,['cliente','admin','personal']);
  // Un rechazo explícito también informa solo al prestador de esa oferta.
  const id4=crear(), c=ofertar(id4);
  sql(`SELECT public.cliente_rechazar_oferta(${c},NULL);`,'cliente'); exactas('oferta_no_elegida',c,['admin','personal']);
});

prueba('invitaciones: usuario confirmado, no confirmado y desconocido; nunca token/hash; aceptación intacta',()=>{
  correo(); const i=invitar();
  const ns=exactas('invitacion_personal',i.invitacion_id,['cliente'],['app','correo']);
  for(const n of ns) assert.deepEqual(Object.keys(n.datos).sort(),['expira_en','negocio','rol']);
  assert.ok(!JSON.stringify(ns).includes(i.token));
  assert.ok(json('SELECT public.mis_notificaciones();','cliente').some(n=>n.entidad_id===i.invitacion_id));
  const sin=invitar('sinconfirmar@auto.test'); const filaSin=notificaciones('invitacion_personal',sin.invitacion_id);
  assert.equal(filaSin.length,1); assert.equal(filaSin[0].canal,'correo');
  assert.equal(filaSin[0].estado,'descartada'); assert.equal(filaSin[0].motivo_descarte,'sin_correo_verificado');
  const desconocida=invitar('desconocido@auto.test'); exactas('invitacion_personal',desconocida.invitacion_id,[]);
  sql(`SELECT public.invitacion_aceptar('${i.token}');`,'cliente');
  assert.equal(sql(`SELECT activo FROM public.personal_refaccionaria WHERE usuario_id='${usuarios.cliente}' AND refaccionaria_id=1;`),'t');
  assert.deepEqual(reclamar(),[]); // aceptada => ya no enviar correo.
  assert.equal(fila(ns.find(n=>n.canal==='correo').id).motivo_descarte,'entidad_no_vigente');
});

function alta() {
  return Number(sql(`SELECT public.alta_guardar_borrador(NULL,${literal({nombre_comercial:'Negocio de prueba',actividades:['refacciones'],
    relacion_negocio:'propietario',telefono_contacto:'8112345678',direccion:'Calle 1',latitud:19.43,longitud:-99.13})});`,'cliente'));
}
prueba('altas comerciales y motor 20261119 conservan su flujo; cada cambio notifica solo al solicitante',()=>{
  const id=alta();
  sql(`SELECT public.alta_enviar(${id});`,'cliente');
  exactas('alta_comercial_cambio',id,['cliente'],['app','correo']);
  sql(`SELECT public.admin_tomar_alta(${id});`,'superadmin');
  for(const a of ['identidad','relacion_negocio','ubicacion','actividades','documentacion'])
    sql(`SELECT public.admin_registrar_verificacion(${id},'${a}','${a==='documentacion'?'no_aplica':'verificado'}',NULL);`,'superadmin');
  sql(`SELECT public.admin_resolver_alta(${id},'aprobada',ARRAY['refacciones'],NULL);`,'superadmin');
  assert.equal(notificaciones('alta_comercial_cambio',id).length,6);
  sql(`SELECT public.admin_suspender_alta(${id},'Revisar correo@privado.test 8112345678 ABCD901010XYZ');`,'superadmin');
  sql(`SELECT public.admin_reactivar_alta(${id},'Resuelto');`,'superadmin');
  sql(`SELECT public.admin_revocar_alta(${id},'Cierre');`,'superadmin');
  const ns=notificaciones('alta_comercial_cambio',id);
  assert.equal(ns.length,12); assert.ok(ns.every(n=>n.destinatario_id===usuarios.cliente));
  assert.deepEqual(ns.filter(n=>n.canal==='app').map(n=>n.datos.estado),['Enviada','En revisión','Aprobada','Suspendida','Aprobada','Revocada']);
  for(const n of ns) assert.deepEqual(Object.keys(n.datos).sort(),['estado','motivo','nombre_comercial']);
});

prueba('correo inactivo y no confirmado quedan auditados; app entregada; configuración exclusiva y auditada',()=>{
  for(const n of ['admin','personal','cliente','otro','anon','authenticated'])
    rechaza("SELECT public.admin_configurar_canal_notificacion('correo',true,'local');",n);
  correo(); assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='configurar_canal_notificacion';"),'1');
  sql(`UPDATE public.profiles SET rol='empleado' WHERE id='${usuarios.sinconfirmar}';
    INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id) VALUES('${usuarios.sinconfirmar}',1);`);
  const id=sub(checkout().pedido_id);
  const ns=exactas('pedido_nuevo',id,['admin','personal','sinconfirmar'],['app','correo']);
  const sin=ns.find(n=>n.destinatario_id===usuarios.sinconfirmar && n.canal==='correo');
  assert.equal(sin.estado,'descartada'); assert.equal(sin.motivo_descarte,'sin_correo_verificado');
  const reclamadas=reclamar(); assert.equal(reclamadas.length,2);
  assert.ok(reclamadas.every(n=>['admin@auto.test','personal@auto.test'].includes(n.correo)));
  assert.ok(!JSON.stringify(ns).includes('@'));
  correo(false); const id2=sub(checkout().pedido_id);
  assert.ok(notificaciones('pedido_nuevo',id2).filter(n=>n.canal==='correo').every(n=>n.motivo_descarte==='canal_inactivo'));
});

prueba('permisos: RPC/lectura propias, marcado acotado; sin escritura directa ni despacho desde navegador',()=>{
  assert.equal(sql(`SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid=ANY(ARRAY[
    'public.notificaciones'::regclass,'public.notificaciones_intentos'::regclass,
    'public.notificaciones_eventos_proveedor'::regclass,'public.notificaciones_canales'::regclass]);`),'t');
  assert.equal(sql(`SELECT bool_and(p.prosecdef AND p.proconfig=ARRAY['search_path=""'])
    FROM pg_proc p JOIN pg_trigger t ON t.tgfoid=p.oid WHERE t.tgname LIKE 'notificaciones_%';`),'t');
  const id=sub(checkout().pedido_id); cambiar(id,'Confirmada');
  const propias=json('SELECT public.mis_notificaciones(100,true);','admin'); assert.equal(propias.length,1);
  assert.ok(propias.every(n=>n.evento==='pedido_nuevo'));
  assert.deepEqual(json('SELECT public.mis_notificaciones();','ajeno'),[]);
  assert.deepEqual(json('SELECT public.mis_notificaciones();','otro'),[]);
  const ajena=notificaciones('pedido_confirmado',id)[0].id;
  assert.equal(sql(`SELECT public.marcar_notificaciones_leidas(ARRAY[${propias[0].id},${ajena}]::bigint[]);`,'admin'),'1');
  assert.equal(fila(ajena).estado,'entregada');
  assert.equal(sql(`SELECT public.marcar_notificaciones_leidas(ARRAY[${propias[0].id}]::bigint[]);`,'admin'),'0');
  assert.deepEqual(json('SELECT public.mis_notificaciones(100,true);','admin'),[]);
  assert.equal(json('SELECT public.mis_notificaciones();','admin')[0].estado,'leida');
  const despacho=["SELECT public.notificaciones_reclamar('correo',5,60);",
    "SELECT public.notificaciones_registrar_intento(1,'temporal',NULL,NULL,NULL);",
    "SELECT public.notificaciones_registrar_intento(1,'temporal',NULL,NULL,NULL,NULL::uuid);",
    "SELECT public.notificaciones_evento_proveedor('x','delivered','x');",'SELECT public.notificaciones_generar_recordatorios();'];
  for(const n of ['anon','cliente','admin','superadmin','authenticated']) {
    for(const q of despacho) rechaza(q,n);
    for(const t of ['notificaciones','notificaciones_intentos','notificaciones_eventos_proveedor','notificaciones_canales']) {
      rechaza(`SELECT * FROM public.${t};`,n); rechaza(`DELETE FROM public.${t};`,n);
      rechaza(`INSERT INTO public.${t} DEFAULT VALUES;`,n);
      rechaza(`UPDATE public.${t} SET ${t==='notificaciones_canales'?'activo=false':t==='notificaciones_eventos_proveedor'?"tipo='bounced'":t==='notificaciones_intentos'?"resultado='temporal'":"estado='leida'"};`,n);
    }
    rechaza(`INSERT INTO public.notificaciones(evento) VALUES('pedido_nuevo');`,n);
    rechaza(productor(id),n);
  }
  for(const q of ['SELECT public.mis_notificaciones();','SELECT public.marcar_notificaciones_leidas(ARRAY[1]::bigint[]);']) {
    rechaza(q,'anon'); rechaza(q,'authenticated');
  }
  for(const n of ['cliente','otro','ajeno','anon','superadmin']) rechaza("SELECT public.negocio_resumen_pendientes('refaccionaria',1);",n);
  const resumen=json("SELECT public.negocio_resumen_pendientes('refaccionaria',1);",'personal');
  assert.equal(resumen.pedidos_pendientes,0);
  for(const q of ["SELECT public.mis_notificaciones(0,false);","SELECT public.mis_notificaciones(1,NULL);"])
    rechaza(q,'cliente','22023');
  rechaza("SELECT public.notificaciones_reclamar('app',1,60);",'service_role','22023');
  for(const t of ['notificaciones','notificaciones_intentos','notificaciones_eventos_proveedor','notificaciones_canales'])
    rechaza(`SELECT * FROM public.${t};`,'service_role');
});

prueba('reclamo revalida personal, correo actual y entidad; el correo nunca se persiste',()=>{
  correo(); const id=sub(checkout().pedido_id);
  sql(`SELECT public.negocio_revocar_personal('refaccionaria',1,'${usuarios.personal}');`,'admin');
  sql(`UPDATE auth.users SET email='actual@destino.test' WHERE id='${usuarios.admin}';`);
  const ns=reclamar(); assert.equal(ns.length,1); assert.equal(ns[0].correo,'actual@destino.test');
  const revocada=notificaciones('pedido_nuevo',id).find(n=>n.destinatario_id===usuarios.personal && n.canal==='correo');
  assert.equal(revocada.estado,'descartada'); assert.equal(revocada.motivo_descarte,'entidad_no_vigente');
  assert.deepEqual(json('SELECT public.mis_notificaciones();','personal'),[]);
  const sol=crear(), oferta=ofertar(sol); aceptar(oferta);
  sql(`SELECT public.cliente_cancelar_solicitud(${sol},NULL);`,'cliente');
  const enviables=reclamar();
  assert.ok(enviables.every(n=>n.evento==='servicio_cancelado'));
  assert.ok(notificaciones('oferta_recibida',oferta).filter(n=>n.canal==='correo').every(n=>n.motivo_descarte==='entidad_no_vigente'));
  assert.ok(notificaciones('auxilio_solicitud_nueva',sol).filter(n=>n.canal==='correo').every(n=>n.motivo_descarte==='entidad_no_vigente'));
});

prueba('un perfil que pierde rol de personal tampoco puede recibir envíos del negocio',()=>{
  correo(); const id=sub(checkout().pedido_id);
  sql(`UPDATE public.profiles SET rol='cliente' WHERE id='${usuarios.personal}';`);
  const ns=reclamar(); assert.equal(ns.length,1);
  const descartada=notificaciones('pedido_nuevo',id).find(n=>n.destinatario_id===usuarios.personal && n.canal==='correo');
  assert.equal(descartada.estado,'descartada'); assert.equal(descartada.motivo_descarte,'entidad_no_vigente');
});

prueba('dos sesiones producen la misma clave: exactamente una fila por destinatario/canal',async()=>{
  const id=sub(checkout().pedido_id);
  const resultados=await Promise.all([pg.ejecutarAsync(`BEGIN; ${productor(id,'simultaneo')} SELECT pg_sleep(0.3); COMMIT;`),
    pg.ejecutarAsync(productor(id,'simultaneo'))]);
  for(const r of resultados) assert.ok(r.ok,r.mensaje);
  assert.equal(sql("SELECT count(*) FROM public.notificaciones WHERE clave_idempotencia='simultaneo';"),'2');
});

prueba('dos despachadores usan SKIP LOCKED sin solaparse mientras el primero conserva el candado',async()=>{
  correo(); checkout();
  const consulta=`SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.notificaciones_reclamar('correo',1,60) r;`;
  // El candado asesor es solo una barrera de prueba: certifica que el primer reclamo ya ocurrió.
  const primero=pg.ejecutarAsync(`BEGIN; SET LOCAL ROLE service_role; ${consulta}
    RESET ROLE; SELECT pg_advisory_xact_lock(20261120); SELECT pg_sleep(1); COMMIT;`);
  let barrera=false;
  for(let i=0;i<100;i++) {
    const r=await pg.ejecutarAsync("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=20261120 AND granted);");
    assert.ok(r.ok,r.mensaje); if(r.salida==='t') { barrera=true; break; }
    await new Promise(r=>setTimeout(r,5));
  }
  assert.ok(barrera,'el primer despachador debe retener la fila');
  const segundo=await pg.ejecutarAsync(consulta,como('service_role'));
  const a=await primero; assert.ok(a.ok,a.mensaje); assert.ok(segundo.ok,segundo.mensaje);
  const ns=JSON.parse(a.salida.split('\n')[0]), otros=JSON.parse(segundo.salida);
  assert.equal(ns.length,1); assert.equal(otros.length,1); assert.notEqual(ns[0].id,otros[0].id);
  assert.deepEqual(reclamar(),[]);
});

prueba('temporales: esperas 1/5/15/60/240 minutos y máximo; duplicados del worker no suman intentos',()=>{
  correo(); checkout(); let n=reclamar(1)[0];
  // Aislar esta notificación sin modificar las entidades ni el estado de la segunda.
  sql(`UPDATE public.notificaciones SET proximo_intento_en=now()+interval '1 day' WHERE canal='correo' AND id<>${n.id};`);
  for(let i=1;i<=5;i++) {
    registrar(n,'temporal',null,'timeout','Error temporal'); registrar(n,'temporal',null,'timeout','Error temporal');
    const f=fila(n.id); assert.equal(f.intentos,i); assert.equal(f.estado,i===5?'fallida':'pendiente');
    const espera=Number(sql(`SELECT round(extract(epoch FROM proximo_intento_en-(SELECT ocurrido_en FROM public.notificaciones_intentos
      WHERE notificacion_id=${n.id} AND intento=${i}))/60) FROM public.notificaciones WHERE id=${n.id};`));
    assert.equal(espera,[1,5,15,60,240][i-1]); assert.deepEqual(reclamar(),[]);
    if(i<5) { sql(`UPDATE public.notificaciones SET proximo_intento_en=now()-interval '1 second' WHERE id=${n.id};`); n=reclamar(1)[0]; }
  }
  assert.equal(sql(`SELECT count(*) FROM public.notificaciones_intentos WHERE notificacion_id=${n.id};`),'5');
});

prueba('240 minutos se reintenta si max_intentos supera cinco; registro básico de cinco argumentos es idempotente',()=>{
  correo(); checkout(); let n=reclamar(1)[0];
  sql(`UPDATE public.notificaciones SET max_intentos=6 WHERE id=${n.id};
    UPDATE public.notificaciones SET proximo_intento_en=now()+interval '1 day' WHERE canal='correo' AND id<>${n.id};`);
  for(let i=1;i<=6;i++) {
    const consulta=`SELECT public.notificaciones_registrar_intento(${n.id},'temporal',NULL,'timeout',NULL);`;
    sql(consulta,'service_role'); sql(consulta,'service_role');
    assert.equal(fila(n.id).intentos,i);
    if(i===5) {
      assert.equal(fila(n.id).estado,'pendiente');
      assert.equal(sql(`SELECT round(extract(epoch FROM proximo_intento_en-clock_timestamp())/60) FROM public.notificaciones WHERE id=${n.id};`),'240');
    }
    if(i<6) { sql(`UPDATE public.notificaciones SET proximo_intento_en=now()-interval '1 second' WHERE id=${n.id};`); n=reclamar(1)[0]; }
  }
  assert.equal(fila(n.id).estado,'fallida');
});

prueba('temporal seguido de éxito; rechazo permanente; proveedor aceptó no significa entregado',()=>{
  correo(); checkout(); let ns=reclamar(); const n=ns[0], permanente=ns[1];
  registrar(n,'temporal'); registrar(permanente,'permanente',null,'invalid','Rechazo');
  assert.equal(fila(permanente.id).estado,'fallida');
  sql(`UPDATE public.notificaciones SET proximo_intento_en=now()-interval '1 second' WHERE id=${n.id};`);
  ns=reclamar(); assert.equal(ns.length,1); registrar(ns[0],'aceptada','mensaje-exito');
  registrar(ns[0],'aceptada','mensaje-exito');
  assert.equal(fila(n.id).estado,'aceptada_proveedor'); assert.equal(fila(n.id).intentos,2); assert.equal(fila(n.id).entregada_en,null);
  assert.deepEqual(reclamar(),[]);
});

prueba('antigüedad máxima: un aviso viejo se descarta auditado y nunca se envía tarde',()=>{
  correo(); checkout();
  const pendientes=json(`SELECT coalesce(jsonb_agg(id),'[]') FROM public.notificaciones WHERE canal='correo' AND estado='pendiente';`);
  assert.ok(pendientes.length>0);
  sql(`UPDATE public.notificaciones SET creada_en=now()-interval '7 hours' WHERE canal='correo';`);
  assert.deepEqual(reclamar(),[]);
  for (const id of pendientes) { assert.equal(fila(id).estado,'descartada'); assert.equal(fila(id).motivo_descarte,'antigua'); }
});

prueba('tope diario por canal: no reclama más de lo permitido en 24 h; límites solo por superadmin auditado',()=>{
  correo();
  for (const n of ['admin','cliente','anon']) assert.equal(pg.ejecutar("SELECT public.admin_configurar_limites_notificacion('correo',60,1);",
    n==='anon'?{rol:'anon'}:{rol:'authenticated',usuario:usuarios[n]}).ok,false);
  sql("SELECT public.admin_configurar_limites_notificacion('correo',60,1);",'superadmin');
  assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='configurar_limites_notificacion';"),'1');
  try {
    checkout(); const ns=reclamar(); assert.equal(ns.length,1);
    registrar(ns[0],'aceptada','mensaje-cuota');
    assert.deepEqual(reclamar(),[]);
    assert.ok(Number(sql("SELECT count(*) FROM public.notificaciones WHERE canal='correo' AND estado='pendiente';"))>0);
  } finally { sql("UPDATE public.notificaciones_canales SET antiguedad_max_minutos=360,limite_diario=90 WHERE canal='correo';"); }
});

prueba('un fallo al registrar avisos nunca bloquea checkout ni auxilio vial',()=>{
  sql('ALTER TABLE public.notificaciones ADD CONSTRAINT prueba_falla CHECK (false) NOT VALID;');
  try {
    const antes=Number(sql('SELECT count(*) FROM public.notificaciones;'));
    assert.ok(checkout().pedido_id);
    assert.ok(crear());
    assert.equal(Number(sql('SELECT count(*) FROM public.notificaciones;')),antes);
  } finally { sql('ALTER TABLE public.notificaciones DROP CONSTRAINT prueba_falla;'); }
});

prueba('supervisión del superadmin: solo conteos agregados; nadie más la consulta',()=>{
  checkout();
  for (const n of ['admin','cliente']) assert.equal(pg.ejecutar('SELECT public.admin_resumen_notificaciones();',{rol:'authenticated',usuario:usuarios[n]}).ok,false);
  assert.equal(pg.ejecutar('SELECT public.admin_resumen_notificaciones();',{rol:'anon'}).ok,false);
  const r=json('SELECT public.admin_resumen_notificaciones();','superadmin');
  assert.ok(r.por_estado.some(x=>x.evento==='pedido_nuevo' && x.canal==='app' && x.total>0));
  const texto=JSON.stringify(r);
  for (const prohibido of ['destinatario','"datos"','"correo":','@','token','latitud']) assert.ok(!texto.includes(prohibido), prohibido);
});

prueba('lease vencido vuelve a reclamarse; resultado de lease anterior no altera al nuevo worker',()=>{
  correo(); checkout(); const n=reclamar(1)[0];
  sql(`UPDATE public.notificaciones SET bloqueada_hasta=now()-interval '1 second' WHERE id=${n.id};`);
  const ns=reclamar(); const otra=ns.find(x=>x.id===n.id); assert.ok(otra); assert.notEqual(otra.reclamo_id,n.reclamo_id);
  registrar(n,'aceptada','resultado-viejo'); assert.equal(fila(n.id).estado,'enviando'); assert.equal(fila(n.id).intentos,0);
  registrar(otra,'aceptada','resultado-vigente'); assert.equal(fila(n.id).estado,'aceptada_proveedor');
});

prueba('webhooks at-least-once deduplicados; delivered/bounced/complained/delayed sin regresión de estados',()=>{
  correo(); checkout(); const [n,b]=reclamar(); registrar(n,'aceptada','mensaje-uno'); registrar(b,'aceptada','mensaje-dos');
  const evento=(id,t,m)=>sql(`SELECT public.notificaciones_evento_proveedor('${id}','${t}','${m}');`,'service_role');
  evento('delay','delivery_delayed','mensaje-uno'); assert.equal(fila(n.id).estado,'aceptada_proveedor');
  evento('delivered','delivered','mensaje-uno'); const entregada=fila(n.id).entregada_en;
  evento('delivered','delivered','mensaje-uno'); assert.equal(fila(n.id).entregada_en,entregada);
  evento('bounce','bounced','mensaje-dos'); evento('bounce','bounced','mensaje-dos');
  assert.equal(fila(b.id).estado,'fallida'); assert.equal(fila(b.id).motivo_descarte,'bounced');
  evento('fuera-orden','delivered','mensaje-dos'); assert.equal(fila(b.id).estado,'fallida');
  evento('complaint','complained','mensaje-uno'); assert.equal(fila(n.id).motivo_descarte,'complained');
  assert.equal(sql('SELECT count(*) FROM public.notificaciones_eventos_proveedor;'),'5');
});

prueba('datos y errores nunca contienen coordenadas, correo, teléfono, RFC/CLABE, token ni hash',()=>{
  correo(); const i=invitar(); crear();
  const id=sub(checkout().pedido_id);
  const secretos=['secreto@privado.test','8112345678','ABCD901010XYZ','646180157037640912','25.6714','-100.309',
    'abcdef0123456789'.repeat(4),'d0f73932-f243-424f-9e81-fb349d330982',i.token];
  const sucio=secretos.join(' ');
  cambiar(id,'Rechazada',sucio);
  const ns=reclamar(); assert.ok(ns.length>0);
  registrar(ns[0],'temporal',null,sucio,sucio);
  const datos=sql(`SELECT jsonb_build_object('datos',(SELECT jsonb_agg(datos) FROM public.notificaciones),
    'errores',(SELECT jsonb_agg(jsonb_build_array(detalle,codigo_error)) FROM public.notificaciones_intentos));`);
  for(const s of secretos) assert.ok(!datos.includes(s),`no filtrar ${s.slice(0,12)}`);
  assert.ok(!datos.includes('latitud')); assert.ok(!datos.includes('longitud'));
  assert.ok(!datos.includes('descripcion')); assert.ok(!datos.includes('token_hash')); assert.ok(!datos.includes('@'));
  assert.equal(sql('SELECT bool_and(length(detalle)<=200 AND length(codigo_error)<=60) FROM public.notificaciones_intentos;'),'t');
});

prueba('reversión y reaplicación: esquema histórico exacto, datos de negocio y ambos cron intactos',()=>{
  checkout(); crear(); invitar(); const id=alta(); sql(`SELECT public.alta_enviar(${id});`,'cliente');
  const negocio=()=>sql(`SELECT jsonb_build_object(${['pedidos','pedido_items','sub_ordenes_envio','reservas_stock','productos','solicitudes_servicio',
    'ofertas_servicio','invitaciones_negocio','solicitudes_alta_comercial','historial_estados_suborden','personal_refaccionaria',
    'personal_establecimiento','auditoria_administrativa'].map(t=>`'${t}',(SELECT jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text) FROM public.${t} x)`).join(',')});`);
  const antes=negocio(); sql(REVERSION);
  assert.equal(negocio(),antes); assert.equal(cron(),cronAntes); assert.deepEqual(esquema(),anteriores);
  for(const t of ['notificaciones','notificaciones_intentos','notificaciones_eventos_proveedor','notificaciones_canales'])
    assert.equal(sql(`SELECT to_regclass('public.${t}') IS NULL;`),'t');
  sql(MIGRACION); assert.equal(negocio(),antes); assert.equal(sql('SELECT count(*) FROM public.notificaciones;'),'0');
  const nueva=sub(checkout().pedido_id); exactas('pedido_nuevo',nueva,['admin','personal'],['app','correo']);
});
