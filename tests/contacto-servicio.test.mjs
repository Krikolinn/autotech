// SRV-20261121: cadena completa. Claude ejecuta estas pruebas PostgreSQL locales.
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
  'supabase/migrations/20261120_notificaciones.sql',
].map(p => path.join(RAIZ, p));
const leer = p => readFileSync(path.join(RAIZ,p),'utf8');
const MIGRACION = leer('supabase/migrations/20261121_contacto_servicio.sql');
const REVERSION = leer('supabase/operaciones/reversion_contacto_servicio_20261121.sql');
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
const prueba = (n,f) => test(`[SRV-20261121] ${n}`,{skip:omitir},f);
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
  assert.equal(sql("SELECT conname FROM pg_constraint WHERE conrelid='public.notificaciones'::regclass AND pg_get_constraintdef(oid) LIKE '%CHECK%evento%';"),'notificaciones_evento_check');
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
    UPDATE public.establecimientos_servicio SET latitud=0,longitud=0,verificado=true,es_demo=true WHERE id IN (1,2);
    INSERT INTO public.capacidades_proveedor(establecimiento_id,categoria,activa) VALUES (1,'bateria',true),(2,'bateria',true);
    INSERT INTO public.cobertura_proveedor(establecimiento_id,centro_lat,centro_lng,radio_km) VALUES (1,0,0,10),(2,0,0,10);
    UPDATE public.refaccionarias SET publicado_en=now(),abierto_24h=true;
    SELECT setval('public.refaccionarias_id_seq',3);
    UPDATE public.establecimientos_servicio SET publicado_en=now();
    UPDATE public.configuracion_publica SET valor='true' WHERE clave='modo_demo';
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
const crear = () => (cancelarActivas(), json(`SELECT public.cliente_crear_solicitud_servicio(${literal({categoria:'bateria',descripcion:'Ayuda con batería',
  latitud:0,longitud:0.01234,referencia_ubicacion:'Casa privada',en_via_rapida:false,hay_peligro:false})});`,'cliente').solicitud_id);
const ofertar = (id,est=1,n='admin') => json(`SELECT public.proveedor_enviar_oferta(${id},${est},${literal({precio:350,traslada_iva:true,alcance:'Ayuda profesional'})});`,n).oferta_id;
const aceptar = oferta => sql(`SELECT public.cliente_aceptar_oferta(${oferta});`,'cliente');
const avanzar = (id,estado,motivo=null) => sql(`SELECT public.proveedor_actualizar_solicitud(${id},${texto(estado)},${texto(motivo)});`,'admin');

const activo = () => { const id=crear(); aceptar(ofertar(id)); return id; };
const compartir = (id,n='cliente',cons='true') => json(`SELECT public.cliente_compartir_telefono(${id},'81 1234-5678',${cons});`,n);
const contacto = (id,n='cliente') => json(`SELECT public.${n==='cliente'?'cliente':'proveedor'}_contacto_servicio(${id});`,n);
let claveNumero=0;
const clave = () => `11111111-1111-4111-8111-${String(++claveNumero).padStart(12,'0')}`;
const envioSQL = (id,c='confirmar_punto',min='NULL',k=clave()) => `SELECT public.servicio_enviar_mensaje(${id},'${c}',${min},'${k}');`;
const mensajes = id => Number(sql(`SELECT count(*) FROM public.mensajes_servicio WHERE solicitud_id=${id};`));
const accesos = id => Number(sql(`SELECT count(*) FROM public.contacto_servicio_accesos WHERE solicitud_id=${id};`));
const avisos = id => Number(sql(`SELECT count(*) FROM public.notificaciones WHERE evento='servicio_mensaje' AND entidad_id='${id}';`));
const retroceder = id => sql(`UPDATE public.mensajes_servicio SET creado_en=clock_timestamp()-interval '3 minutes' WHERE solicitud_id=${id};`);
function denegado(q,n) {
 const r=json(`DO $prueba$ BEGIN BEGIN EXECUTE $consulta$${q}$consulta$;
 EXCEPTION WHEN SQLSTATE '42501' THEN
 IF SQLERRM='Servicio no disponible' THEN RETURN; END IF;
 RAISE EXCEPTION 'Error distinto: %',SQLERRM; END;
 RAISE EXCEPTION 'Debió denegar'; END $prueba$; SELECT '"Servicio no disponible"'::jsonb;`,n);
 return r;
}
prueba('solo ambas partes activas; teléfono comercial validado, consentimiento y acceso auditado sin valor',()=>{
 const id=activo();
 sql("UPDATE public.establecimientos_servicio SET telefono='8187654321',verificado=false WHERE id=1;");
 let c=contacto(id); assert.equal(c.telefono,'8187654321'); assert.equal(c.telefono_verificado,false); assert.equal(c.compartido,false);
 assert.equal(contacto(id,'personal').telefono,null); assert.equal(accesos(id),0);
 for(const v of ['false','NULL']) rechaza(`SELECT public.cliente_compartir_telefono(${id},'8112345678',${v});`,'cliente','22023');
 rechaza(`SELECT public.cliente_compartir_telefono(${id},'123',true);`,'cliente','22023');
 c=compartir(id); assert.equal(c.compartido,true); assert.equal(c.ultimos_dos,'78'); assert.ok(!JSON.stringify(c).includes('8112345678'));
 assert.equal(contacto(id,'admin').telefono,'8112345678'); assert.equal(accesos(id),1);
 assert.equal(contacto(id,'personal').telefono,'8112345678'); assert.equal(accesos(id),2);
 sql(`SELECT public.cliente_retirar_telefono(${id});`,'cliente'); sql(`SELECT public.cliente_retirar_telefono(${id});`,'cliente');
 assert.equal(contacto(id,'admin').telefono,null); assert.equal(accesos(id),2);
 assert.equal(sql(`SELECT telefono IS NULL AND motivo_retiro='cliente' FROM public.contacto_servicio WHERE solicitud_id=${id};`),'t');
 compartir(id); assert.equal(contacto(id,'admin').telefono,'8112345678');
 assert.equal(sql(`SELECT consentimiento_version='2026-11-v1' AND retirado_en IS NULL AND motivo_retiro IS NULL FROM public.contacto_servicio WHERE solicitud_id=${id};`),'t');
 sql("UPDATE public.establecimientos_servicio SET telefono='invalido' WHERE id=1;"); assert.equal(contacto(id).telefono,null);
});
prueba('oferta descartada/rechazada y otro establecimiento reciben el mismo error que un id inexistente',()=>{
 const id=crear(); const no=ofertar(id,2,'otro'); aceptar(ofertar(id)); compartir(id);
 sql(`UPDATE public.profiles SET rol='empleado' WHERE id='${usuarios.sinconfirmar}';
 INSERT INTO public.personal_establecimiento(usuario_id,establecimiento_id,rol_negocio,activo)
 VALUES('${usuarios.sinconfirmar}',4,'empleado',true);`);
 assert.equal(sql(`SELECT estado FROM public.ofertas_servicio WHERE id=${no};`),'descartada');
 for(const estado of ['descartada','rechazada']) {
  sql(`UPDATE public.ofertas_servicio SET estado='${estado}' WHERE id=${no};`);
  for(const n of ['otro','sinconfirmar','revocado','ajeno','cliente','superadmin']) assert.equal(denegado(`SELECT public.proveedor_contacto_servicio(${id});`,n),denegado('SELECT public.proveedor_contacto_servicio(999999);',n));
 }
 for(const n of ['otro','ajeno']) {
  denegado(envioSQL(id),n); denegado(`SELECT public.cliente_contacto_servicio(${id});`,n);
  denegado(`SELECT public.cliente_retirar_telefono(${id});`,n);
  denegado(`SELECT public.cliente_compartir_telefono(${id},'8112345678',true);`,n);
 }
 sql(`UPDATE public.personal_establecimiento SET activo=false WHERE usuario_id='${usuarios.personal}';`);
 denegado(`SELECT public.proveedor_contacto_servicio(${id});`,'personal'); denegado(envioSQL(id),'personal');
});
for(const estado of ['completada','cancelada_cliente','cancelada_proveedor','vencida']) prueba(`cierre ${estado}: borrado atómico y doble barrera`,()=>{
 const id=activo(); compartir(id); contacto(id,'admin'); sql(envioSQL(id,'en_camino'),'admin');
 if(estado==='completada') {
  avanzar(id,'en_camino'); avanzar(id,'en_servicio');
  const codigo=sql(`SELECT public.cliente_codigo_cierre(${id});`,'cliente');
  assert.equal(json(`SELECT public.proveedor_completar_servicio(${id},'${codigo}',true);`,'admin').ok,true);
 } else if(estado==='cancelada_cliente') sql(`SELECT public.cliente_cancelar_solicitud(${id},NULL);`,'cliente');
 else if(estado==='cancelada_proveedor') avanzar(id,estado,'No puedo atender');
 // Las solicitudes aceptadas no vencen por cron en SRV histórico: simular la transición del sistema.
 else sql(`UPDATE public.solicitudes_servicio SET estado='vencida' WHERE id=${id};`);
 assert.equal(sql(`SELECT telefono IS NULL AND retirado_en IS NOT NULL AND motivo_retiro='servicio_cerrado' FROM public.contacto_servicio WHERE solicitud_id=${id};`),'t');
 denegado(`SELECT public.cliente_contacto_servicio(${id});`,'cliente'); denegado(`SELECT public.proveedor_contacto_servicio(${id});`,'admin');
 assert.equal(accesos(id),1); assert.equal(mensajes(id),1);
 denegado(envioSQL(id),'cliente'); denegado(`SELECT public.cliente_compartir_telefono(${id},'8112345678',true);`,'cliente');
});
prueba('si falla borrado, falla cierre completo (sin EXCEPTION que oculte privacidad)',()=>{
 const id=activo(); compartir(id);
 sql("ALTER TABLE public.contacto_servicio ADD CONSTRAINT probar_borrado CHECK (telefono IS NOT NULL) NOT VALID;");
 try {
  assert.equal(pg.ejecutar(`UPDATE public.solicitudes_servicio SET estado='cancelada_cliente' WHERE id=${id};`).ok,false);
  assert.equal(sql(`SELECT estado FROM public.solicitudes_servicio WHERE id=${id};`),'aceptada');
 } finally { sql('ALTER TABLE public.contacto_servicio DROP CONSTRAINT probar_borrado;'); }
});
prueba('códigos por lado, minutos explícitos solo en llegada; idempotencia una fila y aviso',()=>{
 const id=activo(), k=clave();
 for(const [n,c,m] of [['cliente','en_camino','NULL'],['admin','solicita_contacto','NULL'],['admin','llegada_estimada','NULL'],['admin','llegada_estimada','4'],['admin','llegada_estimada','181'],['cliente','inconveniente','10'],['admin','desconocido','NULL']]) rechaza(envioSQL(id,c,m),n,'22023');
 const q=envioSQL(id,'llegada_estimada','15',k); const a=json(q,'admin'); assert.equal(a.minutos,15); assert.deepEqual(json(q,'admin'),a);
 assert.equal(mensajes(id),1); assert.equal(avisos(id),1);
 const n=json(`SELECT jsonb_build_object('datos',datos,'canal',canal) FROM public.notificaciones WHERE evento='servicio_mensaje' AND entidad_id='${id}';`);
 assert.equal(n.canal,'app'); assert.deepEqual(Object.keys(n.datos).sort(),['codigo','minutos','solicitud']);
 retroceder(id);
 sql(envioSQL(id,'solicita_contacto'),'cliente'); assert.equal(avisos(id),3); // dos empleados activos del asignado
 assert.equal(contacto(id).mensajes.length,2);
});
prueba('frecuencia 20 s por actor; 2 min por código/lado incluso otro empleado; máximo 30 y últimos 20',()=>{
 const id=activo(); sql(envioSQL(id,'en_camino'),'admin');
 rechaza(envioSQL(id,'en_el_lugar'),'admin','22023');
 sql(`UPDATE public.mensajes_servicio SET creado_en=clock_timestamp()-interval '21 seconds' WHERE solicitud_id=${id};`);
 rechaza(envioSQL(id,'en_camino'),'personal','22023');
 sql(envioSQL(id,'en_el_lugar'),'admin'); retroceder(id);
 sql(envioSQL(id,'en_camino'),'personal');
 while(mensajes(id)<30) { retroceder(id); sql(envioSQL(id,'inconveniente'),'cliente'); }
 retroceder(id); rechaza(envioSQL(id,'confirmar_punto'),'cliente','22023');
 assert.equal(contacto(id).mensajes.length,20);
});
prueba('dos sesiones: misma clave una fila/aviso; distintas claves respetan límite bajo candado',async()=>{
 const id=activo(), k=clave(), q=envioSQL(id,'en_camino','NULL',k);
 const r=await Promise.all([pg.ejecutarAsync(`${q} SELECT pg_sleep(0.3);`,como('admin')),pg.ejecutarAsync(q,como('admin'))]);
 r.forEach(x=>assert.ok(x.ok,x.mensaje)); assert.equal(mensajes(id),1); assert.equal(avisos(id),1);
 retroceder(id);
 const distintos=await Promise.all([pg.ejecutarAsync(envioSQL(id,'en_el_lugar'),como('admin')),pg.ejecutarAsync(envioSQL(id,'inconveniente'),como('admin'))]);
 assert.equal(distintos.filter(x=>x.ok).length,1); assert.match(distintos.find(x=>!x.ok).mensaje,/limite_mensajes/);
 assert.equal(mensajes(id),2);
});
prueba('RLS y permisos exclusivos RPC, sin teléfonos ni coordenadas en trazas/outbox',()=>{
 const id=activo(); compartir(id); contacto(id,'admin'); sql(envioSQL(id,'en_camino'),'admin');
 for(const tabla of ['contacto_servicio','contacto_servicio_accesos','mensajes_servicio']) {
  assert.equal(sql(`SELECT relrowsecurity FROM pg_class WHERE oid='public.${tabla}'::regclass;`),'t');
  for(const n of ['anon','authenticated','service_role','cliente','admin']) for(const q of [`SELECT * FROM public.${tabla};`,`DELETE FROM public.${tabla};`,`INSERT INTO public.${tabla} DEFAULT VALUES;`,`UPDATE public.${tabla} SET solicitud_id=0;`]) rechaza(q,n);
 }
 const datos=sql(`SELECT jsonb_build_object('outbox',(SELECT jsonb_agg(datos) FROM public.notificaciones),'auditoria',(SELECT jsonb_agg(to_jsonb(a)) FROM public.auditoria_administrativa a),'historial',(SELECT jsonb_agg(to_jsonb(h)) FROM public.historial_solicitud_servicio h),'accesos',(SELECT jsonb_agg(to_jsonb(a)) FROM public.contacto_servicio_accesos a));`);
 for(const secreto of ['8112345678','0.01234','latitud','longitud']) assert.ok(!datos.includes(secreto),secreto);
 assert.equal(sql(`SELECT bool_and(prosecdef AND proconfig=ARRAY['search_path=""']) FROM pg_proc WHERE proname IN ('cliente_contacto_servicio','cliente_compartir_telefono','cliente_retirar_telefono','proveedor_contacto_servicio','servicio_enviar_mensaje','contacto_cerrar');`),'t');
});
prueba('reversión restaura funciones, privilegios y CHECK; reaplicación funciona; regresión SRV/outbox',()=>{
 const id=activo(); compartir(id); sql(envioSQL(id,'en_camino'),'admin');
 const previas=sql(`SELECT count(*) FROM public.notificaciones WHERE evento<>'servicio_mensaje';`);
 sql(REVERSION); assert.deepEqual(esquema(),anteriores); assert.equal(sql(`SELECT count(*) FROM public.notificaciones;`),previas);
 sql(MIGRACION); compartir(id); assert.equal(contacto(id,'admin').telefono,'8112345678');
 avanzar(id,'en_camino'); avanzar(id,'en_servicio');
 assert.equal(sql(`SELECT count(*) FROM public.notificaciones WHERE evento IN ('servicio_en_camino','servicio_iniciado') AND entidad_id='${id}';`),'2');
 assert.ok(checkout().pedido_id); assert.equal(sql("SELECT count(*)>0 FROM public.notificaciones WHERE evento='pedido_nuevo';"),'t');
});
prueba('teléfono privado solo en DEMO controlado: solicitud real o prestador real lo bloquean en el servidor',()=>{
 const id=activo(); compartir(id); assert.equal(contacto(id).puede_compartir,true);
 sql('UPDATE public.establecimientos_servicio SET es_demo=false WHERE id=1;');
 try {
  assert.equal(contacto(id).puede_compartir,false);
  assert.equal(contacto(id,'admin').telefono,null); assert.equal(contacto(id,'admin').compartido,false);
  rechaza(`SELECT public.cliente_compartir_telefono(${id},'8112345678',true);`,'cliente','22023');
  assert.equal(pg.ejecutar(`SELECT public.cliente_compartir_telefono(${id},'8112345678',true);`,como('cliente')).mensaje.includes('contacto_privado_no_disponible'),true);
 } finally { sql('UPDATE public.establecimientos_servicio SET es_demo=true WHERE id=1;'); }
 sql(`SELECT public.cliente_cancelar_solicitud(${id},'Prueba');`,'cliente');
 sql("UPDATE public.configuracion_publica SET valor='false' WHERE clave='modo_demo'; UPDATE public.establecimientos_servicio SET es_demo=false WHERE id IN (1,2);");
 try {
  const real=activo(); assert.equal(sql(`SELECT es_demo FROM public.solicitudes_servicio WHERE id=${real};`),'f');
  assert.equal(contacto(real).puede_compartir,false);
  rechaza(`SELECT public.cliente_compartir_telefono(${real},'8112345678',true);`,'cliente','22023');
  assert.equal(sql(`SELECT count(*) FROM public.contacto_servicio WHERE solicitud_id=${real};`),'0');
  sql(envioSQL(real,'solicita_contacto'),'cliente'); // los mensajes rápidos sí funcionan en operación real
  sql(`SELECT public.cliente_cancelar_solicitud(${real},'Prueba');`,'cliente');
 } finally { sql("UPDATE public.configuracion_publica SET valor='true' WHERE clave='modo_demo'; UPDATE public.establecimientos_servicio SET es_demo=true WHERE id IN (1,2);"); }
});
