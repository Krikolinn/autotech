// AUTO-2: PostgreSQL efímero, cadena completa hasta 20261117. Claude ejecuta esta suite.
import { test, before, beforeEach, after } from 'node:test';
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
].map(p => path.join(RAIZ, p));
const leer = p => readFileSync(path.join(RAIZ,p),'utf8');
const MIGRACION = leer('supabase/migrations/20261118_invitaciones_personal.sql');
const REVERSION = leer('supabase/operaciones/reversion_invitaciones_20261118.sql');
const usuarios = Object.fromEntries(['dueno','empleado','cliente','ajeno','superadmin','sinconfirmar','admin2','reactivable'].map((n,i) =>
  [n,`00000000-0000-0000-0000-${String(i+1).padStart(12,'0')}`]));
const como = n => n==='anon' ? {rol:'anon'} : {rol:'authenticated',usuario:usuarios[n]};
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios PostgreSQL; define AUTOTECH_PG_BIN.';
const prueba = (n,f) => test(`[AUTO-2] ${n}`,{skip:omitir},f);
const tipos = ['refaccionaria','establecimiento'];
const tabla = tipo => tipo==='refaccionaria' ? 'personal_refaccionaria' : 'personal_establecimiento';
const columna = tipo => tipo==='refaccionaria' ? 'refaccionaria_id' : 'establecimiento_id';
let pg, anteriores;
function sql(q,n) { const r=pg.ejecutar(q,n ? como(n) : undefined); assert.ok(r.ok,r.mensaje); return r.salida; }
const json = (q,n) => JSON.parse(sql(q,n));
function rechaza(q,n='dueno',codigo='42501',mensaje='') {
  sql(`DO $prueba$ DECLARE m text; BEGIN
    BEGIN EXECUTE $consulta$${q}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN
      GET STACKED DIAGNOSTICS m=MESSAGE_TEXT;
      IF position('${mensaje}' IN m)=0 THEN RAISE EXCEPTION 'Error inesperado: %',m; END IF;
      RETURN;
    END; RAISE EXCEPTION 'Debió fallar con ${codigo}'; END $prueba$;`,n);
}
const invitar = (tipo,correo='cliente@auto.test',rol='empleado',dias=7,n='dueno',id=1) =>
  json(`SELECT public.negocio_invitar('${tipo}',${id},'${correo}','${rol}',${dias});`,n);
const aceptar = (i,n='cliente') => json(`SELECT public.invitacion_aceptar('${i.token}');`,n);
const personal = tipo => json(`SELECT public.negocio_personal('${tipo}',1);`,'dueno');
const auditoria = tipo => json(`SELECT public.negocio_auditoria('${tipo}',1,100);`,'dueno');
const funciones = () => json(`SELECT jsonb_object_agg(p.oid::regprocedure::text,jsonb_build_object('fuente',md5(p.prosrc),
  'acl',p.proacl::text,'config',p.proconfig::text)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname IN ('public','privado');`);
before(async () => {
  if(omitir) return;
  pg=await crearPostgresLocal({binarios,archivos:ARCHIVOS});
  // Supabase real ya tiene esta columna; el shim mínimo histórico no la necesita.
  sql('ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;');
  anteriores=funciones();
  sql(MIGRACION);
});
after(() => pg?.detener());
beforeEach(() => {
  if(omitir) return;
  sql(`TRUNCATE public.refaccionarias,public.establecimientos_servicio,public.categorias,public.profiles,auth.users RESTART IDENTITY CASCADE;
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ${Object.entries(usuarios).map(([n,id])=>`('${id}','${n}@auto.test',${n==='sinconfirmar'?'NULL':'now()'})`).join(',')};
    INSERT INTO public.profiles(id,email,full_name,rol) VALUES ${Object.entries(usuarios).map(([n,id])=>`('${id}','desactualizado+${n}@perfil.test','${n}','${n==='superadmin'?'superadmin':['dueno','empleado','ajeno','admin2'].includes(n)?'empleado':'cliente'}')`).join(',')};
    INSERT INTO public.refaccionarias(id,nombre_comercial,direccion_base,created_at,abierto_24h) VALUES
      (1,'Refacción uno','Calle','2026-11-01',true),(2,'Refacción ajena','Calle','2026-11-01',true);
    INSERT INTO public.establecimientos_servicio(id,tipo,nombre,latitud,longitud,verificado,created_at) VALUES
      (1,'grua','Prestador uno',0,0,true,'2026-11-01'),(2,'grua','Prestador ajeno',0,0,true,'2026-11-01');
    SELECT setval(pg_get_serial_sequence('public.refaccionarias','id'),2);
    SELECT setval(pg_get_serial_sequence('public.establecimientos_servicio','id'),2);
    INSERT INTO public.categorias(id,nombre) VALUES(1,'Piezas');`);
  for(const tipo of tipos) sql(`INSERT INTO public.${tabla(tipo)}(usuario_id,${columna(tipo)},rol_negocio) VALUES
    ('${usuarios.dueno}',1,'admin'),('${usuarios.empleado}',1,'empleado'),('${usuarios.ajeno}',2,'admin');`);
});

prueba('permisos por negocio en todas las RPC; cliente, empleado, ajeno y anon denegados', () => {
  for(const tipo of tipos) {
    const i=invitar(tipo);
    const consultas=[`SELECT public.negocio_invitar('${tipo}',1,'otro@auto.test');`,
      `SELECT public.negocio_personal('${tipo}',1);`,`SELECT public.negocio_auditoria('${tipo}',1,50);`,
      `SELECT public.negocio_revocar_invitacion('${i.invitacion_id}');`,
      `SELECT public.negocio_cambiar_rol_personal('${tipo}',1,'${usuarios.empleado}','admin');`,
      `SELECT public.negocio_revocar_personal('${tipo}',1,'${usuarios.empleado}');`];
    for(const n of ['empleado','ajeno','cliente','anon']) for(const q of consultas) rechaza(q,n);
    assert.ok(invitar(tipo,'supervision@auto.test','empleado',7,'superadmin').token);
    // Tampoco el admin de 1 puede operar sobre 2.
    rechaza(`SELECT public.negocio_invitar('${tipo}',2,'otro@auto.test');`);
    const ajena=invitar(tipo,'ajena@auto.test','empleado',7,'ajeno',2);
    rechaza(`SELECT public.negocio_revocar_invitacion('${ajena.invitacion_id}');`);
    rechaza(`SELECT public.negocio_cambiar_rol_personal('${tipo}',2,'${usuarios.ajeno}','empleado');`);
    rechaza(`SELECT public.negocio_revocar_personal('${tipo}',2,'${usuarios.ajeno}');`);
    rechaza(`SELECT public.negocio_cambiar_rol_personal('${tipo}',1,'${usuarios.ajeno}','admin');`,'dueno','22023','membresía');
    for(const n of ['anon','empleado','dueno','superadmin']) {
      rechaza('SELECT * FROM public.invitaciones_negocio;',n);
      rechaza(`INSERT INTO public.invitaciones_negocio(tipo,negocio_id,correo,rol_negocio,token_hash)
        VALUES('${tipo}',1,'directa@auto.test','admin',sha256(convert_to('directa','UTF8')));`,n);
      rechaza(`DELETE FROM public.invitaciones_negocio WHERE id='${i.invitacion_id}';`,n);
      rechaza(`UPDATE public.invitaciones_negocio SET correo='robo@auto.test';`,n);
    }
    rechaza(`SELECT public.invitacion_aceptar('${i.token}');`,'anon');
    rechaza(`SELECT public.invitacion_consultar('${i.token}');`,'anon');
  }
  rechaza("SELECT public.negocio_invitar(NULL,1,'x@auto.test');");
  rechaza("SELECT public.negocio_invitar('otro',1,'x@auto.test');");
  rechaza("SELECT privado.equipo_bloquear('refaccionaria',1,false);");
});

prueba('solo hash SHA256; token de dos UUID devuelto una vez, normalización y caducidad', () => {
  const i=invitar('refaccionaria',' CLiEnTe@auto.test ','admin');
  assert.deepEqual(Object.keys(i).sort(),['expira_en','invitacion_id','token']);
  assert.match(i.token,/^[a-f0-9-]{72}$/);
  const fila=json(`SELECT to_jsonb(i) FROM public.invitaciones_negocio i WHERE id='${i.invitacion_id}';`);
  assert.equal(fila.correo,'cliente@auto.test');
  assert.ok(!JSON.stringify(fila).includes(i.token));
  assert.equal(sql(`SELECT token_hash=sha256(convert_to('${i.token}','UTF8')) AND octet_length(token_hash)=32
    AND expira_en=creada_en+interval '7 days' FROM public.invitaciones_negocio WHERE id='${i.invitacion_id}';`),'t');
  assert.ok(!JSON.stringify(personal('refaccionaria')).includes('token'));
  assert.equal(sql("SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='invitaciones_negocio' AND column_name='token';"),'0');
  assert.ok(!sql('SELECT jsonb_agg(to_jsonb(a)) FROM public.auditoria_administrativa a;').includes(i.token));
  const vista=json(`SELECT public.invitacion_consultar('${i.token}');`,'cliente');
  assert.equal(vista.negocio,'Refacción uno'); assert.equal(vista.rol_negocio,'admin');
  assert.deepEqual(Object.keys(vista).sort(),['expira_en','negocio','negocio_id','rol_negocio','tipo']);
  assert.equal(sql('SELECT count(*) FROM public.personal_refaccionaria;'),'3'); // Consultar no acepta.
  for(const [correo,rol,dias] of [['mal','empleado',7],['x@auto.test','superadmin',7],['x@auto.test','admin',0],['x@auto.test','admin',15],['x@auto.test','admin','NULL']])
    rechaza(`SELECT public.negocio_invitar('refaccionaria',1,'${correo}','${rol}',${dias});`,'dueno','22023');
  invitar('refaccionaria','minimo@auto.test','empleado',1);
  invitar('refaccionaria','maximo@auto.test','empleado',14);
  rechaza("SELECT public.negocio_invitar('refaccionaria',1,'empleado@auto.test');",'dueno','22023','personal activo');
  rechaza("SELECT public.invitacion_aceptar('desconocida');",'cliente','22023','inválida');
});

prueba('rechaza correo distinto, no confirmado, vencida, revocada, usada y sustitución de token', () => {
  for(const tipo of tipos) {
    const i=invitar(tipo);
    rechaza(`SELECT public.invitacion_aceptar('${i.token}');`,'empleado','22023','correo');
    const no=invitar(tipo,'sinconfirmar@auto.test');
    rechaza(`SELECT public.invitacion_aceptar('${no.token}');`,'sinconfirmar','22023','Confirma');
    rechaza(`SELECT public.invitacion_consultar('${no.token}');`,'sinconfirmar','22023','Confirma');
    sql(`UPDATE public.invitaciones_negocio SET creada_en=now()-interval '8 days',expira_en=now()-interval '1 day' WHERE id='${i.invitacion_id}';`);
    rechaza(`SELECT public.invitacion_aceptar('${i.token}');`,'cliente','22023','vencida');
    assert.equal(personal(tipo).invitaciones.find(x=>x.invitacion_id===i.invitacion_id).estado,'vencida');
    const segunda=invitar(tipo);
    sql(`SELECT public.negocio_revocar_invitacion('${segunda.invitacion_id}');`,'dueno');
    rechaza(`SELECT public.invitacion_aceptar('${segunda.token}');`,'cliente','22023','revocada');
    const tercera=invitar(tipo), cuarta=invitar(tipo);
    rechaza(`SELECT public.invitacion_aceptar('${tercera.token}');`,'cliente','22023','revocada');
    const estados=personal(tipo).invitaciones;
    assert.equal(estados.find(x=>x.invitacion_id===segunda.invitacion_id).estado,'revocada');
    assert.equal(estados.find(x=>x.invitacion_id===cuarta.invitacion_id).estado,'vigente');
    aceptar(cuarta);
    rechaza(`SELECT public.invitacion_aceptar('${cuarta.token}');`,'cliente','22023','ya usada');
    rechaza(`SELECT public.invitacion_consultar('${cuarta.token}');`,'cliente','22023','ya usada');
    assert.equal(personal(tipo).invitaciones.find(x=>x.invitacion_id===cuarta.invitacion_id).estado,'aceptada');
  }
});

prueba('acepta/reactiva la membresía exacta, cliente pasa a empleado; conserva roles existentes y superadmin', () => {
  for(const tipo of tipos) {
    const i=invitar(tipo,'cliente@auto.test','admin');
    sql(`UPDATE auth.users SET email='CLIENTE@AUTO.TEST' WHERE id='${usuarios.cliente}';`);
    assert.equal(aceptar(i).rol_negocio,'admin');
    assert.equal(sql(`SELECT rol FROM public.profiles WHERE id='${usuarios.cliente}';`),'empleado');
    assert.equal(sql(`SELECT rol_negocio||':'||activo FROM public.${tabla(tipo)} WHERE usuario_id='${usuarios.cliente}' AND ${columna(tipo)}=1;`),'admin:true');
    assert.equal(sql(`SELECT count(*) FROM public.${tabla(tipo)} WHERE usuario_id='${usuarios.cliente}' AND ${columna(tipo)}=2;`),'0');
    sql(`INSERT INTO public.${tabla(tipo)}(usuario_id,${columna(tipo)},rol_negocio,activo) VALUES('${usuarios.reactivable}',1,'admin',false);`);
    const r=invitar(tipo,'reactivable@auto.test','empleado');
    aceptar(r,'reactivable');
    assert.equal(sql(`SELECT rol_negocio||':'||activo FROM public.${tabla(tipo)} WHERE usuario_id='${usuarios.reactivable}' AND ${columna(tipo)}=1;`),'empleado:true');
    assert.ok(auditoria(tipo).some(a=>a.accion==='aceptar_invitacion'));
    const s=invitar(tipo,'superadmin@auto.test');
    rechaza(`SELECT public.invitacion_aceptar('${s.token}');`,'superadmin','22023','superadmin');
    assert.equal(sql(`SELECT rol FROM public.profiles WHERE id='${usuarios.superadmin}';`),'superadmin');
    assert.equal(sql(`SELECT count(*) FROM public.${tabla(tipo)} WHERE usuario_id='${usuarios.superadmin}';`),'0');
  }
  // Falsificar el marcador no abre la protección histórica de perfiles desde REST.
  sql(`UPDATE public.profiles SET rol='cliente' WHERE id='${usuarios.cliente}';
    UPDATE public.personal_refaccionaria SET activo=false WHERE usuario_id='${usuarios.cliente}';`);
  const aceptada=sql(`SELECT id FROM public.invitaciones_negocio WHERE aceptada_por='${usuarios.cliente}' LIMIT 1;`);
  sql(`SET LOCAL autotech.invitacion_aceptada='${aceptada}'; UPDATE public.profiles SET rol='superadmin' WHERE id='${usuarios.cliente}';`,'cliente');
  assert.equal(sql(`SELECT rol FROM public.profiles WHERE id='${usuarios.cliente}';`),'cliente');
});

prueba('cambio y revocación en el negocio; último administrador y superadmin protegidos', () => {
  for(const tipo of tipos) {
    for(const n of ['dueno','superadmin']) {
      rechaza(`SELECT public.negocio_cambiar_rol_personal('${tipo}',1,'${usuarios.dueno}','empleado');`,n,'22023','admin activo');
      rechaza(`SELECT public.negocio_revocar_personal('${tipo}',1,'${usuarios.dueno}');`,n,'22023','admin activo');
    }
    sql(`SELECT public.negocio_cambiar_rol_personal('${tipo}',1,'${usuarios.empleado}','admin');`,'dueno');
    sql(`SELECT public.negocio_cambiar_rol_personal('${tipo}',1,'${usuarios.dueno}','empleado');`,'dueno');
    rechaza(`SELECT public.negocio_cambiar_rol_personal('${tipo}',1,'${usuarios.dueno}','admin');`);
    sql(`SELECT public.negocio_revocar_personal('${tipo}',1,'${usuarios.dueno}');`,'empleado');
    rechaza(`SELECT public.negocio_revocar_personal('${tipo}',1,'${usuarios.empleado}');`,'empleado','22023','admin activo');
    sql(`INSERT INTO public.${tabla(tipo)}(usuario_id,${columna(tipo)},rol_negocio) VALUES('${usuarios.superadmin}',1,'empleado');`);
    for(const q of [`SELECT public.negocio_cambiar_rol_personal('${tipo}',1,'${usuarios.superadmin}','admin');`,
      `SELECT public.negocio_revocar_personal('${tipo}',1,'${usuarios.superadmin}');`]) rechaza(q,'empleado','22023','superadmin');
  }
});

prueba('la aceptación conserva admin_refaccionaria global y no degrada personal ya activado por otra vía', () => {
  sql(`UPDATE public.profiles SET rol='admin_refaccionaria' WHERE id='${usuarios.cliente}';`);
  for(const tipo of tipos) {
    const i=invitar(tipo);
    aceptar(i);
    assert.equal(sql(`SELECT rol FROM public.profiles WHERE id='${usuarios.cliente}';`),'admin_refaccionaria');
    const pendiente=invitar(tipo,'reactivable@auto.test','empleado');
    sql(`SELECT public.${tipo==='refaccionaria'?'admin_asignar_personal':'admin_asignar_personal_establecimiento'}('${usuarios.reactivable}',1,'admin');`,'superadmin');
    rechaza(`SELECT public.invitacion_aceptar('${pendiente.token}');`,'reactivable','22023','personal activo');
    assert.equal(sql(`SELECT rol_negocio FROM public.${tabla(tipo)} WHERE usuario_id='${usuarios.reactivable}' AND ${columna(tipo)}=1;`),'admin');
    assert.equal(sql(`SELECT aceptada_en IS NULL FROM public.invitaciones_negocio WHERE id='${pendiente.invitacion_id}';`),'t');
  }
});

prueba('máximo 20 vigentes; reemplazo al cupo sin duplicar; 50 creaciones al día contando revocadas', () => {
  for(const tipo of tipos) {
    for(let n=0;n<20;n++) invitar(tipo,`limite${n}@auto.test`);
    rechaza(`SELECT public.negocio_invitar('${tipo}',1,'extra@auto.test');`,'dueno','22023','20 invitaciones');
    invitar(tipo,'limite0@auto.test');
    assert.equal(personal(tipo).invitaciones.filter(i=>i.estado==='vigente').length,20);
    assert.equal(personal(tipo).invitaciones.filter(i=>i.correo==='limite0@auto.test' && i.estado==='revocada').length,1);
    for(const i of personal(tipo).invitaciones.filter(i=>i.estado==='vigente')) sql(`SELECT public.negocio_revocar_invitacion('${i.invitacion_id}');`,'dueno');
    for(let n=21;n<50;n++) { const i=invitar(tipo,'repetido@auto.test'); sql(`SELECT public.negocio_revocar_invitacion('${i.invitacion_id}');`,'dueno'); }
    rechaza(`SELECT public.negocio_invitar('${tipo}',1,'manana@auto.test');`,'dueno','22023','50 invitaciones');
    assert.equal(sql(`SELECT count(*) FROM public.invitaciones_negocio WHERE tipo='${tipo}' AND negocio_id=1;`),'50');
    assert.ok(invitar(tipo,'ajena@auto.test','empleado',7,'ajeno',2).token);
    sql(`UPDATE public.invitaciones_negocio SET creada_en=creada_en-interval '1 day',expira_en=expira_en-interval '1 day'
      WHERE tipo='${tipo}' AND negocio_id=1;`);
    assert.ok(invitar(tipo,'nuevo-dia@auto.test').token);
  }
});

prueba('suspensión/revocación de alta bloquean aceptación, incluso superadmin; sin consumir invitación', () => {
  for(const tipo of tipos) {
    const i=invitar(tipo);
    // Estado real de alta: usar el flujo completo sin reconstruir helpers.
    const datos={nombre_comercial:'Alta bloqueable',actividades:tipo==='refaccionaria'?['refacciones']:['mecanica_movil'],
      relacion_negocio:'propietario',telefono_contacto:'8112345678',direccion:'Calle 1',latitud:0,longitud:0,...(tipo==='refaccionaria'?{}:{radio_cobertura_km:15})};
    const literal=`'${JSON.stringify(datos)}'::jsonb`;
    const alta=Number(sql(`SELECT public.alta_guardar_borrador(NULL,${literal});`,'dueno'));
    sql(`SELECT public.alta_enviar(${alta});`,'dueno');
    sql(`SELECT public.admin_tomar_alta(${alta});`,'superadmin');
    for(const a of ['identidad','relacion_negocio','ubicacion','actividades','documentacion',...(tipo==='refaccionaria'?[]:['cobertura'])])
      sql(`SELECT public.admin_registrar_verificacion(${alta},'${a}','${a==='documentacion'?'no_aplica':'verificado'}',NULL);`,'superadmin');
    sql(`SELECT public.admin_resolver_alta(${alta},'aprobada',ARRAY['${datos.actividades[0]}'],NULL);`,'superadmin');
    const id=Number(sql(`SELECT ${columna(tipo)} FROM public.solicitudes_alta_comercial WHERE id=${alta};`));
    const nueva=invitar(tipo,'cliente@auto.test','empleado',7,'dueno',id);
    sql(`SELECT public.admin_suspender_alta(${alta},'Prueba');`,'superadmin');
    rechaza(`SELECT public.invitacion_aceptar('${nueva.token}');`,'cliente','22023','suspendido');
    rechaza(`SELECT public.negocio_invitar('${tipo}',${id},'otro@auto.test');`,'superadmin','22023','suspendido');
    sql(`SELECT public.admin_revocar_alta(${alta},'Prueba');`,'superadmin');
    rechaza(`SELECT public.invitacion_aceptar('${nueva.token}');`,'cliente','22023','revocado');
    assert.equal(sql(`SELECT aceptada_en IS NULL FROM public.invitaciones_negocio WHERE id='${nueva.invitacion_id}';`),'t');
    // También inactividad de un negocio anterior sin solicitud.
    sql(`UPDATE public.${tipo==='refaccionaria'?'refaccionarias':'establecimientos_servicio'} SET ${tipo==='refaccionaria'?'activa':'activo'}=false WHERE id=1;`);
    rechaza(`SELECT public.invitacion_aceptar('${i.token}');`,'cliente','22023','suspendido');
  }
});

prueba('auditoría acotada al negocio, publicación/importaciones y sin datos sensibles', () => {
  const i=invitar('refaccionaria'); aceptar(i);
  sql(`SELECT public.negocio_cambiar_rol_personal('refaccionaria',1,'${usuarios.cliente}','admin');
    SELECT public.negocio_revocar_personal('refaccionaria',1,'${usuarios.empleado}');`,'dueno');
  const j=invitar('refaccionaria','revocada@auto.test');
  sql(`SELECT public.negocio_revocar_invitacion('${j.invitacion_id}');`,'dueno');
  invitar('establecimiento','otro@auto.test');
  invitar('refaccionaria','ajena@auto.test','empleado',7,'ajeno',2);
  const filas=JSON.stringify([{fila:2,sku:'AUTO-2',nombre:'Pieza',cantidad:5,precio_venta:100,precio_compra:50,categoria_id:1}]);
  sql(`SELECT public.negocio_importar_inventario(1,'${filas}'::jsonb,'aplicar'); SELECT public.negocio_publicar('refaccionaria',1);`,'dueno');
  sql(`UPDATE public.auditoria_administrativa SET detalle=detalle||'{"token":"SECRETO","token_hash":"HASH","correo":"PRIVADO","notas":"INTERNA"}'::jsonb;`);
  const a=auditoria('refaccionaria');
  for(const accion of ['invitar_personal','aceptar_invitacion','cambiar_rol_personal_negocio','revocar_personal_negocio','revocar_invitacion','publicar_negocio','importar_inventario'])
    assert.ok(a.some(x=>x.accion===accion),accion);
  const ids=a.map(x=>x.id);
  assert.equal(sql(`SELECT count(*) FROM public.auditoria_administrativa WHERE id=ANY(ARRAY[${ids}]) AND (refaccionaria_id<>1 OR establecimiento_id IS NOT NULL);`),'0');
  assert.doesNotMatch(JSON.stringify(a),/SECRETO|HASH|PRIVADO|INTERNA|token|actor_id|usuario_objetivo|correo/);
  assert.equal(json("SELECT public.negocio_auditoria('refaccionaria',1,2);",'dueno').length,2);
  for(const limite of [0,101,'NULL']) rechaza(`SELECT public.negocio_auditoria('refaccionaria',1,${limite});`,'dueno','22023');
  assert.equal(sql('SELECT count(*) FROM public.auditoria_administrativa;','dueno'),'0');
});

prueba('carreras: aceptación de un solo uso, cupo y dos revocaciones de admin simultáneas', async () => {
  const i=invitar('refaccionaria');
  const aceptarSQL=`SELECT public.invitacion_aceptar('${i.token}');`;
  const resultados=await Promise.all([pg.ejecutarAsync(aceptarSQL,como('cliente')),pg.ejecutarAsync(aceptarSQL,como('cliente'))]);
  assert.equal(resultados.filter(r=>r.ok).length,1);
  assert.match(resultados.find(r=>!r.ok).mensaje,/ya usada/);
  for(let n=0;n<19;n++) invitar('establecimiento',`carrera${n}@auto.test`);
  const cupo=await Promise.all(['uno','dos'].map(n=>pg.ejecutarAsync(`SELECT public.negocio_invitar('establecimiento',1,'${n}@auto.test');`,como('dueno'))));
  assert.equal(cupo.filter(r=>r.ok).length,1);
  assert.match(cupo.find(r=>!r.ok).mensaje,/20 invitaciones/);
  sql(`SELECT public.negocio_cambiar_rol_personal('establecimiento',1,'${usuarios.empleado}','admin');`,'dueno');
  const revocaciones=await Promise.all(['dueno','empleado'].map(n=>pg.ejecutarAsync(
    `SELECT public.negocio_revocar_personal('establecimiento',1,'${usuarios[n]}');`,como('superadmin'))));
  assert.equal(revocaciones.filter(r=>r.ok).length,1);
  assert.match(revocaciones.find(r=>!r.ok).mensaje,/admin activo/);
  assert.equal(sql("SELECT count(*) FROM public.personal_establecimiento WHERE establecimiento_id=1 AND activo AND rol_negocio='admin';"),'1');
});

prueba('reversión/reaplicación conserva membresías, perfiles y auditoría; helpers históricos idénticos', () => {
  for(const tipo of tipos) aceptar(invitar(tipo));
  const snapshot=()=>sql(`SELECT jsonb_build_object('ref',(SELECT jsonb_agg(to_jsonb(m) ORDER BY usuario_id,refaccionaria_id) FROM public.personal_refaccionaria m),
    'est',(SELECT jsonb_agg(to_jsonb(m) ORDER BY usuario_id,establecimiento_id) FROM public.personal_establecimiento m),
    'perfiles',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.profiles p),
    'auditoria',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.auditoria_administrativa a));`);
  const antes=snapshot();
  sql(REVERSION);
  assert.equal(snapshot(),antes);
  assert.deepEqual(funciones(),anteriores);
  assert.equal(sql("SELECT to_regclass('public.invitaciones_negocio') IS NULL;"),'t');
  sql(MIGRACION);
  assert.equal(snapshot(),antes);
  assert.equal(sql('SELECT count(*) FROM public.invitaciones_negocio;'),'0');
  for(const [nombre,def] of Object.entries(anteriores)) assert.deepEqual(funciones()[nombre],def,nombre);
  assert.ok(invitar('refaccionaria','despues@auto.test').token);
});
