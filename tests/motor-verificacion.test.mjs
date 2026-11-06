// AUTO-3: cadena completa hasta 20261118 + motor. PostgreSQL efímero; Claude ejecuta esta suite.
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
  'supabase/migrations/20261118_invitaciones_personal.sql',
].map(p => path.join(RAIZ, p));
const leer = p => readFileSync(path.join(RAIZ,p),'utf8');
const MIGRACION = leer('supabase/migrations/20261119_motor_verificacion.sql');
const REVERSION = leer('supabase/operaciones/reversion_motor_20261119.sql');
const usuarios = Object.fromEntries(['dueno','negocios','prestadores','ambos','supervisor','superadmin','segundo','ajeno','sinconfirmar'].map((n,i) =>
  [n,`00000000-0000-0000-0000-${String(i+1).padStart(12,'0')}`]));
const como = n => n==='anon' ? {rol:'anon'} : {rol:'authenticated',usuario:usuarios[n]};
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios PostgreSQL; define AUTOTECH_PG_BIN.';
const prueba = (n,f) => test(`[AUTO-3] ${n}`,{skip:omitir},f);
let pg, anteriores, semillas, secuencia;
function sql(q,n) { const r=pg.ejecutar(q,n ? como(n) : undefined); assert.ok(r.ok,r.mensaje); return r.salida; }
const json = (q,n) => JSON.parse(sql(q,n));
const literal = x => `'${JSON.stringify(x).replaceAll("'","''")}'::jsonb`;
function rechaza(q,n='negocios',codigo='42501') {
  sql(`DO $prueba$ BEGIN
    BEGIN EXECUTE $consulta$${q}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN RETURN;
    END; RAISE EXCEPTION 'Debió fallar con ${codigo}'; END $prueba$;`,n);
}
const funciones = () => json(`SELECT jsonb_object_agg(p.oid::regprocedure::text,jsonb_build_object('fuente',md5(p.prosrc),
  'acl',p.proacl::text,'config',p.proconfig::text)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname IN ('public','privado');`);
before(async () => {
  if(omitir) return;
  // La columna de Auth existe en Supabase; se añade al shim ANTES de la cadena hasta 20261118.
  const archivos=ARCHIVOS.filter(p=>!p.endsWith('20261118_invitaciones_personal.sql'));
  pg=await crearPostgresLocal({binarios,archivos});
  sql('ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;');
  sql(leer('supabase/migrations/20261118_invitaciones_personal.sql'));
  anteriores=funciones(); sql(MIGRACION);
  semillas=json('SELECT jsonb_agg(to_jsonb(r)) FROM public.reglas_verificacion r;');
});
after(() => pg?.detener());
beforeEach(() => {
  if(omitir) return;
  secuencia=0;
  sql(`TRUNCATE public.refaccionarias,public.establecimientos_servicio,public.profiles,auth.users RESTART IDENTITY CASCADE;
    UPDATE public.politica_autoaprobacion SET activa=false;
    INSERT INTO public.reglas_verificacion SELECT * FROM jsonb_populate_recordset(NULL::public.reglas_verificacion,${literal(semillas)});
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ${Object.entries(usuarios).map(([n,id])=>`('${id}','${n}@auto.test',${n==='sinconfirmar'?'NULL':'now()'})`).join(',')};
    INSERT INTO public.profiles(id,email,full_name,rol) VALUES ${Object.entries(usuarios).map(([n,id])=>`('${id}','${n}@auto.test','${n}','${n==='superadmin'?'superadmin':'cliente'}')`).join(',')};
    UPDATE public.configuracion_publica SET valor='{"activo":false}' WHERE clave='piloto_servicios';`);
  for (const [usuario,permisos] of Object.entries({negocios:['revisar_negocios'],prestadores:['revisar_prestadores'],ambos:['revisar_negocios','revisar_prestadores'],segundo:['revisar_negocios','revisar_prestadores'],supervisor:['supervisor_operaciones']}))
    for (const permiso of permisos) otorgar(usuario,permiso);
});
function otorgar(n,p) { sql(`SELECT public.admin_otorgar_permiso_interno('${usuarios[n]}','${p}');`,'superadmin'); }
function alta(actividades=['refacciones'],n='dueno',enviar=true,extra={}) {
  const i=++secuencia;
  const datos={nombre_comercial:`Negocio ${i}`,actividades,relacion_negocio:'propietario',telefono_contacto:`8112${String(i).padStart(6,'0')}`,
    direccion:'Calle 1',latitud:19.43,longitud:-99.13,...(actividades.some(a=>a!=='refacciones')?{radio_cobertura_km:15}:{}),...extra};
  const id=Number(sql(`SELECT public.alta_guardar_borrador(NULL,${literal(datos)});`,n));
  if(enviar) sql(`SELECT public.alta_enviar(${id});`,n);
  return id;
}
const estado = id => sql(`SELECT estado FROM public.solicitudes_alta_comercial WHERE id=${id};`);
const bandeja = n => json('SELECT public.revisor_bandeja_altas(100);',n);
function preparar(id,n='ambos') {
  sql(`SELECT public.admin_tomar_alta(${id});`,n);
  for(const aspecto of json(`SELECT jsonb_agg(aspecto) FROM public.verificaciones_alta_comercial WHERE solicitud_id=${id};`))
    sql(`SELECT public.admin_registrar_verificacion(${id},'${aspecto}','${aspecto==='documentacion'?'no_aplica':'verificado'}',NULL);`,n);
}
function aprobar(id,n='ambos',actividades=['refacciones']) {
  sql(`SELECT public.admin_resolver_alta(${id},'aprobada',ARRAY[${actividades.map(a=>`'${a}'`).join(',')}],NULL);`,n);
}
function regla(clave,condicion,resultado='revisar',activa=true,aplica={}) {
  return Number(sql(`SELECT public.admin_guardar_regla('${clave}','Prueba',${literal(aplica)},${literal(condicion)},'${resultado}',100,${activa});`,'superadmin'));
}
function desactivarSemillas() {
  for(const r of semillas) regla(r.clave,r.condicion,r.resultado,false);
}

prueba('solo superadmin otorga/revoca; no a sí mismo; auditoría y roles independientes',()=>{
  for(const n of ['negocios','prestadores','dueno','anon']) {
    rechaza(`SELECT public.admin_otorgar_permiso_interno('${usuarios.ajeno}','revisar_negocios');`,n);
    rechaza(`SELECT public.admin_revocar_permiso_interno('${usuarios.negocios}','revisar_negocios');`,n);
    rechaza('SELECT public.admin_operadores_internos();',n);
    rechaza('SELECT public.admin_reglas_verificacion();',n);
  }
  for(const rpc of ['admin_otorgar_permiso_interno','admin_revocar_permiso_interno'])
    rechaza(`SELECT public.${rpc}('${usuarios.superadmin}','revisar_negocios');`,'superadmin');
  assert.equal(sql(`SELECT rol FROM public.profiles WHERE id='${usuarios.negocios}';`),'cliente');
  assert.deepEqual(json('SELECT public.mis_permisos_internos();','negocios').permisos,['revisar_negocios']);
  assert.equal(json('SELECT public.mis_permisos_internos();','superadmin').permisos.length,5);
  rechaza('SELECT public.mis_permisos_internos();','anon');
  const id=alta(); assert.equal(bandeja('negocios').length,1);
  sql(`SELECT public.admin_revocar_permiso_interno('${usuarios.negocios}','revisar_negocios');`,'superadmin');
  rechaza(`SELECT public.admin_tomar_alta(${id});`); rechaza('SELECT public.revisor_bandeja_altas(100);');
  otorgar('negocios','revisar_negocios'); assert.equal(bandeja('negocios').length,1);
  assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='revocar_permiso_interno';"),'1');
});

prueba('negocios/prestadores separados, mixtas exigen ambos; ninguna RPC revisa al solicitante',()=>{
  const ref=alta(), srv=alta(['mecanica_movil']), mixta=alta(['refacciones','mecanica_movil']);
  assert.deepEqual(bandeja('negocios').map(s=>s.id),[ref]);
  assert.deepEqual(bandeja('prestadores').map(s=>s.id),[srv]);
  assert.equal(bandeja('ambos').length,3);
  const operaciones=id=>[`SELECT public.admin_tomar_alta(${id});`,`SELECT public.admin_marcar_alta_demo(${id},true);`,
    `SELECT public.admin_registrar_verificacion(${id},'identidad','verificado',NULL);`,
    `SELECT public.admin_resolver_alta(${id},'aprobada',ARRAY['refacciones'],NULL);`,`SELECT public.motor_evaluar_alta(${id});`];
  for(const [id,n] of [[srv,'negocios'],[ref,'prestadores'],[mixta,'negocios'],[mixta,'prestadores'],[ref,'supervisor']])
    for(const q of operaciones(id)) rechaza(q,n);
  otorgar('dueno','revisar_negocios');otorgar('dueno','revisar_prestadores');
  for(const q of operaciones(mixta)) rechaza(q,'dueno');
  assert.equal(bandeja('dueno').length,0);
  const propia=alta(['refacciones'],'superadmin');
  for(const q of operaciones(propia)) rechaza(q,'superadmin');
  assert.ok(!bandeja('superadmin').some(s=>s.id===propia));
  assert.ok(!json('SELECT public.admin_altas_comerciales(NULL,100);','superadmin').some(s=>s.id===propia));
  rechaza('SELECT public.revisor_bandeja_altas(0);','ambos','22023');
  rechaza('SELECT public.revisor_bandeja_altas(NULL);','ambos','22023');
});

prueba('hechos y niveles: formato no implica verificación; correo Auth e historial independientes; RFC sin columna',()=>{
  const id=alta(['grua'],'sinconfirmar');
  const h=json(`SELECT privado.hechos_solicitud(${id});`);
  assert.deepEqual(h.correo_confirmado,{valor:false,nivel:'verificacion_independiente'});
  assert.deepEqual(h.telefono_formato_valido,{valor:true,nivel:'formato'});
  assert.deepEqual(h.campos_completos,{valor:true,nivel:'formato'});
  assert.deepEqual(h.relacion_negocio_declarada,{valor:'propietario',nivel:'declaracion'});
  assert.deepEqual(h.actividad_regulada,{valor:true,nivel:'declaracion'});
  assert.equal(h.en_zona_piloto.nivel,'formato');assert.equal(h.solicitudes_recientes.nivel,'verificacion_independiente');
  assert.equal(h.requisitos_actividad.valor[0].requiere_verificacion_humana,true);
  sql(`UPDATE auth.users SET email_confirmed_at=now() WHERE id='${usuarios.sinconfirmar}';`);
  assert.equal(json(`SELECT privado.hechos_solicitud(${id});`).correo_confirmado.valor,true);
  json(`SELECT public.motor_evaluar_alta(${id});`,'prestadores');
  const instantaneas=json(`SELECT jsonb_agg(jsonb_build_object('correo',hechos->'correo_confirmado'->'valor','ejecutor',ejecutor) ORDER BY id) FROM public.decisiones_verificacion WHERE solicitud_id=${id} AND regla_clave='actividad_regulada';`);
  assert.deepEqual(instantaneas,[{correo:false,ejecutor:'sistema'},{correo:true,ejecutor:usuarios.prestadores}]);
  assert.equal(sql("SELECT privado.rfc_formato_valido('ABC010203AB1') AND privado.rfc_formato_valido('ABCD010203AB1') AND NOT privado.rfc_formato_valido('ABC019932AB1');"),'t');
  assert.equal(sql("SELECT count(*) FROM information_schema.columns WHERE table_name='solicitudes_alta_comercial' AND column_name='rfc';"),'0');
  for(const q of [`SELECT privado.hechos_solicitud(${id});`,`SELECT privado.motor_evaluar(${id},true);`]) rechaza(q,'dueno');
});

prueba('enviar evalúa automáticamente; reglas regulada, incompleta, zona y teléfono; inmutable, sistema sin actor humano',()=>{
  sql(`UPDATE public.configuracion_publica SET valor='{"activo":true,"centro_lat":0,"centro_lng":0,"radio_km":1}' WHERE clave='piloto_servicios';`);
  const id=alta(['grua']);
  assert.equal(estado(id),'enviada');
  const decisiones=json(`SELECT jsonb_agg(to_jsonb(d)) FROM public.decisiones_verificacion d WHERE solicitud_id=${id};`);
  for(const clave of ['actividad_regulada','fuera_de_zona','telefono_solo_formato']) assert.ok(decisiones.some(d=>d.regla_clave===clave));
  assert.ok(decisiones.every(d=>d.ejecutor==='sistema' && d.regla_version===1));
  assert.equal(sql(`SELECT count(*) FROM public.refaccionarias;`),'0');
  // La validación histórica impide enviar un borrador incompleto; probar regla sobre datos pendientes heredados.
  const borrador=alta(['refacciones'],'ajeno',false,{direccion:null});
  rechaza(`SELECT public.alta_enviar(${borrador});`,'ajeno','22023');
  sql(`UPDATE public.solicitudes_alta_comercial SET estado='enviada' WHERE id=${borrador};`);
  json(`SELECT public.motor_evaluar_alta(${borrador});`,'negocios');
  assert.equal(sql(`SELECT count(*) FROM public.decisiones_verificacion WHERE solicitud_id=${borrador} AND regla_clave='datos_incompletos';`),'1');
  for(const tabla of ['decisiones_verificacion','evaluaciones_alta','reglas_verificacion']) {
    rechaza(`UPDATE public.${tabla} SET creada_en=now();`,null,'55000');
    rechaza(`DELETE FROM public.${tabla};`,null,'55000');
  }
  for(const n of ['anon','dueno','superadmin']) for(const tabla of ['operadores_internos','reglas_verificacion','decisiones_verificacion','evaluaciones_alta','aprobaciones_alta','politica_autoaprobacion'])
    rechaza(`SELECT * FROM public.${tabla};`,n);
});

prueba('duplicados probables por teléfono o nombre normalizado a <200 m; límites y no finales',()=>{
  const uno=alta();
  const dos=alta(['refacciones'],'ajeno',true,{telefono_contacto:'8112000001'});
  assert.equal(json(`SELECT privado.hechos_solicitud(${dos});`).duplicado_probable.valor,true);
  const tres=alta(['refacciones'],'sinconfirmar',true,{nombre_comercial:' NÉGOCIO-1 ',latitud:19.4301});
  assert.equal(json(`SELECT privado.hechos_solicitud(${tres});`).duplicado_probable.valor,true);
  const lejos=alta(['refacciones'],'segundo',true,{nombre_comercial:'Negocio 1',latitud:20.43});
  assert.equal(json(`SELECT privado.hechos_solicitud(${lejos});`).duplicado_probable.valor,false);
  sql(`UPDATE public.solicitudes_alta_comercial SET estado='rechazada' WHERE id IN (${uno},${dos},${tres});`);
  assert.equal(json(`SELECT privado.hechos_solicitud(${lejos});`).duplicado_probable.valor,false);
});

prueba('bloqueos duplicado activo idéntico y revocación anterior, motivo e historial sistema',()=>{
  const id=alta(); preparar(id);aprobar(id);assert.equal(estado(id),'aprobada');
  const dup=alta(['refacciones'],'dueno',true,{nombre_comercial:'Negocio 1',telefono_contacto:'8112000001'});
  assert.equal(estado(dup),'rechazada');
  assert.equal(sql(`SELECT motivo_resolucion FROM public.solicitudes_alta_comercial WHERE id=${dup};`),'Bloqueo automático: duplicado_prohibido');
  assert.equal(sql(`SELECT actor_id IS NULL FROM public.historial_alta_comercial WHERE solicitud_id=${dup} AND estado_nuevo='rechazada';`),'t');
  sql(`SELECT public.admin_revocar_alta(${id},'Antecedente');`,'supervisor');
  const otra=alta();assert.equal(estado(otra),'rechazada');
  assert.equal(sql(`SELECT motivo_resolucion FROM public.solicitudes_alta_comercial WHERE id=${otra};`),'Bloqueo automático: solicitante_revocado');
});

prueba('versiones nuevas, evaluación all/any, =/en/>=, aplica_a y precedencia; sin ejecutar texto',()=>{
  const id=alta();
  const condicion={all:[{hecho:'solicitudes_recientes',op:'>=',valor:1},{any:[{hecho:'correo_confirmado',op:'en',valor:[true]},{hecho:'campos_completos',op:'=',valor:false}]}]};
  assert.equal(regla('compuesta',condicion),1);
  assert.equal(regla('solo_grua',{hecho:'correo_confirmado',op:'=',valor:true},'bloquear',true,{actividades:['grua']}),1);
  rechaza(`SELECT public.admin_guardar_regla('ilegal','X','{}',${literal({sql:'DROP TABLE auth.users'})},'autoaprobar',1,true);`,'superadmin','22023');
  rechaza(`SELECT public.admin_guardar_regla('ilegal','X','{}',${literal(condicion)},'autoaprobar',1,true);`,'negocios');
  assert.equal(json(`SELECT public.motor_evaluar_alta(${id});`,'negocios').resultado,'revisar');
  assert.equal(regla('compuesta',condicion,'bloquear'),2);
  assert.equal(json(`SELECT public.motor_evaluar_alta(${id});`,'negocios').resultado,'bloquear');
  assert.deepEqual(json(`SELECT jsonb_agg(regla_version ORDER BY regla_version) FROM public.decisiones_verificacion WHERE regla_clave='compuesta';`),[1,2]);
  assert.equal(estado(id),'rechazada');
});

prueba('autoaprobación apagada: solo elegibilidad; encendida tampoco aprueba reguladas, DEMO ni sin correo independiente',()=>{
  desactivarSemillas(); regla('elegible',{hecho:'telefono_formato_valido',op:'=',valor:true},'autoaprobar');
  assert.equal(sql("SELECT count(*) FROM public.reglas_verificacion WHERE resultado='autoaprobar' AND creada_por IS NULL;"),'0');
  for(const activa of [false,true]) {
    sql(`UPDATE public.politica_autoaprobacion SET activa=${activa};`);
    for(const [actividades,n,demo] of [[['grua'],'dueno',false],[['refacciones'],'ajeno',true],[['refacciones'],'sinconfirmar',false],[['refacciones'],'negocios',false]]) {
      const id=alta(actividades,n,false);
      if(demo) sql(`SELECT public.admin_marcar_alta_demo(${id},true);`,'ambos');
      sql(`SELECT public.alta_enviar(${id});`,n);
      assert.equal(estado(id),'enviada');
      const r=json(`SELECT public.motor_evaluar_alta(${id});`,'ambos');
      assert.equal(r.resultado,'autoaprobar'); assert.equal(r.autoaprobacion_permitida,false);assert.match(r.mensaje,/Elegible/);
      assert.equal(sql(`SELECT count(*) FROM public.evaluaciones_alta WHERE solicitud_id=${id} AND autoaprobacion_permitida;`),'0');
    }
  }
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias;'),'0');assert.equal(sql('SELECT count(*) FROM public.establecimientos_servicio;'),'0');
  rechaza(`INSERT INTO public.evaluaciones_alta(solicitud_id,hechos,resultado,riesgo,autoaprobacion_permitida,actividad_regulada,es_demo,independiente_requerida,ejecutor)
    SELECT id,'{}','autoaprobar','normal',true,false,false,true,'sistema' FROM public.solicitudes_alta_comercial LIMIT 1;`,null,'23514');
});

prueba('sin reglas coincidentes no hay autoaprobación vacía',()=>{
  desactivarSemillas(); const id=alta();
  assert.equal(json(`SELECT public.motor_evaluar_alta(${id});`,'negocios').resultado,'revisar');
  assert.equal(estado(id),'enviada');
});

prueba('doble aprobación: misma persona/solicitante no cuentan; mismo conjunto sin importar orden; verificaciones intactas',()=>{
  const id=alta(['refacciones','grua']);
  rechaza(`SELECT public.admin_resolver_alta(${id},'aprobada',ARRAY['refacciones','grua'],NULL);`,'ambos','22023');
  preparar(id);
  sql(`SELECT public.admin_registrar_verificacion(${id},'identidad','pendiente',NULL);`,'ambos');
  rechaza(`SELECT public.admin_resolver_alta(${id},'aprobada',ARRAY['grua','refacciones'],NULL);`,'ambos','22023');
  assert.equal(sql(`SELECT count(*) FROM public.aprobaciones_alta WHERE solicitud_id=${id};`),'0');
  sql(`SELECT public.admin_registrar_verificacion(${id},'identidad','verificado',NULL);`,'ambos');
  aprobar(id,'ambos',['refacciones','grua']); aprobar(id,'ambos',['grua','refacciones']);
  assert.equal(estado(id),'en_revision');assert.equal(sql('SELECT count(*) FROM public.refaccionarias;'),'0');
  assert.equal(sql(`SELECT count(*) FROM public.aprobaciones_alta WHERE solicitud_id=${id};`),'1');
  otorgar('dueno','revisar_negocios');otorgar('dueno','revisar_prestadores');
  rechaza(`SELECT public.admin_resolver_alta(${id},'aprobada',ARRAY['grua','refacciones'],NULL);`,'dueno');
  aprobar(id,'segundo',['refacciones']); assert.equal(estado(id),'en_revision');
  aprobar(id,'segundo',['grua','refacciones']); assert.equal(estado(id),'aprobada');
  assert.equal(sql(`SELECT count(*) FROM public.refaccionarias WHERE publicado_en IS NULL AND NOT es_demo;`),'1');
  assert.equal(sql(`SELECT count(*) FROM public.establecimientos_servicio WHERE publicado_en IS NULL AND NOT es_demo AND verificado;`),'1');
  assert.equal(sql('SELECT count(*) FROM public.capacidades_proveedor;'),'2');
});

prueba('permiso revocado invalida primera aprobación; superadmin cuenta como una sola persona',()=>{
  regla('riesgo',{hecho:'correo_confirmado',op:'=',valor:true});
  const id=alta();preparar(id,'negocios');aprobar(id,'negocios');
  sql(`SELECT public.admin_revocar_permiso_interno('${usuarios.negocios}','revisar_negocios');`,'superadmin');
  aprobar(id,'superadmin');aprobar(id,'superadmin');assert.equal(estado(id),'en_revision');
  aprobar(id,'segundo');assert.equal(estado(id),'aprobada');
});

prueba('solo supervisor/superadmin cambia vigencia; DEMO y publicación diferida se conservan',()=>{
  const id=alta(['grua']);sql(`SELECT public.admin_marcar_alta_demo(${id},true);`,'prestadores');preparar(id,'prestadores');
  aprobar(id,'prestadores',['grua']);aprobar(id,'superadmin',['grua']);
  assert.equal(estado(id),'aprobada');
  assert.equal(sql(`SELECT e.es_demo AND NOT e.verificado AND e.publicado_en IS NULL FROM public.establecimientos_servicio e JOIN public.solicitudes_alta_comercial s ON e.id=s.establecimiento_id WHERE s.id=${id};`),'t');
  rechaza(`SELECT public.admin_suspender_alta(${id},'Prueba');`,'prestadores');
  sql(`SELECT public.admin_suspender_alta(${id},'Prueba');`,'supervisor');assert.equal(estado(id),'suspendida');
  rechaza(`SELECT public.admin_reactivar_alta(${id},'Prueba');`,'ambos');
  sql(`SELECT public.admin_reactivar_alta(${id},'Prueba');`,'supervisor');
  sql(`SELECT public.admin_revocar_alta(${id},'Prueba');`,'superadmin');assert.equal(estado(id),'revocada');
  assert.equal(sql(`SELECT e.es_demo AND NOT e.activo AND NOT e.verificado AND e.publicado_en IS NULL FROM public.establecimientos_servicio e JOIN public.solicitudes_alta_comercial s ON e.id=s.establecimiento_id WHERE s.id=${id};`),'t');
});

prueba('bandeja: riesgo primero, luego antigüedad, hechos y aprobaciones parciales',()=>{
  desactivarSemillas(); const viejo=alta();const riesgo=alta(['grua'],'ajeno');
  preparar(riesgo);aprobar(riesgo,'ambos',['grua']);
  const filas=bandeja('ambos');assert.deepEqual(filas.map(s=>s.id),[riesgo,viejo]);
  assert.equal(filas[0].riesgo,'alto');assert.equal(filas[0].aprobaciones.length,1);
  assert.equal(filas[0].hechos.telefono_formato_valido.nivel,'formato');assert.ok(filas[0].motor);
  assert.equal(json('SELECT public.revisor_bandeja_altas(1);','ambos').length,1);
});

prueba('aprobaciones concurrentes serializadas crean un solo negocio',async()=>{
  regla('riesgo',{hecho:'correo_confirmado',op:'=',valor:true});
  const id=alta();preparar(id);
  const resultados=await Promise.all(['ambos','segundo'].map(n=>pg.ejecutarAsync(`SELECT public.admin_resolver_alta(${id},'aprobada',ARRAY['refacciones'],NULL);`,como(n))));
  assert.ok(resultados.every(r=>r.ok),JSON.stringify(resultados));assert.equal(estado(id),'aprobada');
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias;'),'1');
});

prueba('reversión restaura funciones/ACL/config exactos; reaplicación conserva negocios, auditoría e historial',()=>{
  const id=alta();preparar(id);aprobar(id);
  const snapshot=()=>sql(`SELECT jsonb_build_object('solicitudes',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.solicitudes_alta_comercial s),
    'negocios',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.refaccionarias r),
    'historial',(SELECT jsonb_agg(to_jsonb(h) ORDER BY id) FROM public.historial_alta_comercial h),
    'auditoria',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.auditoria_administrativa a));`);
  const antes=snapshot();sql(REVERSION);assert.equal(snapshot(),antes);assert.deepEqual(funciones(),anteriores);
  // Regresión histórica: una persona vuelve a resolver tras revertir, sin abrir publicación.
  const otra=alta(['refacciones'],'ajeno');preparar(otra,'superadmin');aprobar(otra,'superadmin');assert.equal(estado(otra),'aprobada');
  const posterior=snapshot();sql(MIGRACION);assert.equal(snapshot(),posterior);
  assert.equal(sql('SELECT count(*) FROM public.decisiones_verificacion;'),'0');
  assert.equal(sql('SELECT activa FROM public.politica_autoaprobacion;'),'f');
});

prueba('teléfono solo con formato permanece en revisión normal; una aprobación humana cumple el flujo histórico',()=>{
  const id=alta();
  const s=bandeja('negocios').find(s=>s.id===id);
  assert.equal(s.motor.resultado,'revisar');assert.equal(s.riesgo,'normal');
  assert.deepEqual(s.decisiones.map(d=>d.regla_clave),['telefono_solo_formato']);
  preparar(id,'negocios');aprobar(id,'negocios');assert.equal(estado(id),'aprobada');
  assert.equal(sql('SELECT count(*) FROM public.aprobaciones_alta;'),'0');
});

prueba('coordenadas ausentes no crean duplicados de proximidad; historial suspendido y frecuencia',()=>{
  const uno=alta(['refacciones'],'dueno',false,{nombre_comercial:'Mismo nombre',latitud:null,longitud:null});
  const dos=alta(['refacciones'],'ajeno',true,{nombre_comercial:'Mismo nombre'});
  assert.equal(json(`SELECT privado.hechos_solicitud(${dos});`).duplicado_probable.valor,false);
  sql(`UPDATE public.solicitudes_alta_comercial SET estado='rechazada' WHERE id=${uno};
    INSERT INTO public.historial_alta_comercial(solicitud_id,estado_anterior,estado_nuevo,actor_id,motivo)
      VALUES(${uno},'aprobada','suspendida',NULL,'Antecedente local');`);
  const tres=alta();const h=json(`SELECT privado.hechos_solicitud(${tres});`);
  assert.equal(h.suspensiones_previas.valor,true);assert.equal(h.solicitudes_recientes.valor,2);
  assert.ok(bandeja('negocios').find(s=>s.id===tres).decisiones.some(d=>d.regla_clave==='suspensiones_previas'));
});
