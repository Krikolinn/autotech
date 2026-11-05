// AUTO-1: PostgreSQL real efímero, cadena completa hasta EXCEL-1. Claude ejecuta esta suite.
import { test, before, after, beforeEach } from 'node:test';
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
].map(p => path.join(RAIZ, p));

const leer = p => readFileSync(path.join(RAIZ,p),'utf8');
const MIGRACION = leer('supabase/migrations/20261117_demo_y_publicacion.sql');
const REVERSION = leer('supabase/operaciones/reversion_demo_publicacion_20261117.sql');
const usuarios = Object.fromEntries(['dueno','empleado','cliente','ajeno','superadmin'].map((n,i) =>
  [n,`00000000-0000-0000-0000-${String(i+1).padStart(12,'0')}`]));
const como = n => n === 'anon' ? { rol: 'anon' } : { rol: 'authenticated', usuario: usuarios[n] };
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios PostgreSQL; define AUTOTECH_PG_BIN.';
let pg, catalogoAnterior;
const prueba = (n,f) => test(`[AUTO-1] ${n}`,{ skip: omitir },f);
function sql(q,n) { const r=pg.ejecutar(q,n ? como(n) : undefined); assert.ok(r.ok,r.mensaje); return r.salida; }
const json = (q,n) => JSON.parse(sql(q,n));
const literal = v => `'${JSON.stringify(v).replaceAll("'","''")}'::jsonb`;
function rechaza(q,n='dueno',codigo='42501',mensaje='') {
  sql(`DO $prueba$ DECLARE m text; BEGIN
    BEGIN EXECUTE $consulta$${q}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN
      GET STACKED DIAGNOSTICS m=MESSAGE_TEXT;
      IF position('${mensaje}' IN m)=0 THEN RAISE EXCEPTION 'Error inesperado: %',m; END IF;
      RETURN;
    END; RAISE EXCEPTION 'Debió fallar con ${codigo}'; END $prueba$;`,n);
}
const datos = { nombre_comercial:'Preparación AUTO', actividades:['refacciones','mecanica_movil'],
  relacion_negocio:'propietario',telefono_contacto:'8112345678',direccion:'Calle 1',latitud:0,longitud:0,radio_cobertura_km:15 };
function revision() {
  const id=Number(sql(`SELECT public.alta_guardar_borrador(NULL,${literal(datos)});`,'dueno'));
  sql(`SELECT public.alta_enviar(${id});`,'dueno');
  sql(`SELECT public.admin_tomar_alta(${id});`,'superadmin');
  for (const a of ['identidad','relacion_negocio','ubicacion','actividades','documentacion','cobertura'])
    sql(`SELECT public.admin_registrar_verificacion(${id},'${a}','${a==='documentacion'?'no_aplica':'verificado'}','NOTA_INTERNA');`,'superadmin');
  return id;
}
function aprobar(demo=false) {
  const id=revision();
  if(demo) sql(`SELECT public.admin_marcar_alta_demo(${id},true);`,'superadmin');
  sql(`SELECT public.admin_resolver_alta(${id},'aprobada',ARRAY['refacciones','mecanica_movil'],NULL);`,'superadmin');
  return json(`SELECT to_jsonb(s) FROM public.solicitudes_alta_comercial s WHERE id=${id};`);
}
function preparar(s) {
  sql(`SELECT public.negocio_guardar_horario(${s.refaccionaria_id},${literal({ abierto_24h:true,zona_horaria:null,semana:[],especiales:[] })});`,'dueno');
  const informe=json(`SELECT public.negocio_importar_inventario(${s.refaccionaria_id},${literal([
    { fila:2,sku:'AUTO-1',nombre:'Pieza',cantidad:20,precio_venta:100,precio_compra:50,categoria_id:1 }
  ])},'aplicar');`,'dueno');
  assert.equal(informe.ok,true);
}
const estado = (tipo,id,n='dueno') => json(`SELECT public.negocio_estado_preparacion('${tipo}',${id});`,n);
const publicar = (tipo,id,n='dueno') => json(`SELECT public.negocio_publicar('${tipo}',${id});`,n);
const retirar = (tipo,id,n='dueno') => json(`SELECT public.negocio_despublicar('${tipo}',${id});`,n);
const carrito = () => literal({partidas:[{producto_id:1,cantidad:1,destino:{tipo:'recoger_tienda'}}]});
const servicio = id => literal({servicios:[{tipo:'diagnostico_movil',establecimiento_id:id,destino:{tipo:'gps',lat:0,lng:0.01}}]});
const solicitudSrv = () => literal({categoria:'bateria',descripcion:'Necesito corriente',latitud:0,longitud:0.01,en_via_rapida:false,hay_peligro:false});
const inventarioFunciones = () => json(`SELECT jsonb_object_agg(p.oid::regprocedure::text,md5(p.prosrc))
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado');`);

before(async () => {
  if(omitir) return;
  pg=await crearPostgresLocal({binarios,archivos:ARCHIVOS});
  catalogoAnterior=inventarioFunciones();
  sql(`INSERT INTO public.refaccionarias(id,nombre_comercial,direccion_base,created_at) VALUES(900,'Existente','Calle','2026-11-01');
    INSERT INTO public.establecimientos_servicio(id,tipo,nombre,latitud,longitud,verificado,created_at) VALUES(900,'grua','Existente',0,0,true,'2026-11-01');`);
  sql(MIGRACION);
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias WHERE publicado_en IS NOT NULL;','anon'),'1');
  assert.equal(sql('SELECT count(*) FROM public.establecimientos_servicio WHERE publicado_en IS NOT NULL;','anon'),'1');
});
after(() => pg?.detener());
beforeEach(() => {
  if(omitir) return;
  sql(`TRUNCATE public.refaccionarias,public.establecimientos_servicio,public.categorias,public.profiles,auth.users RESTART IDENTITY CASCADE;
    INSERT INTO auth.users(id,email) VALUES ${Object.entries(usuarios).map(([n,id])=>`('${id}','${n}@auto.test')`).join(',')};
    INSERT INTO public.profiles(id,rol) VALUES ${Object.entries(usuarios).map(([n,id])=>`('${id}','${n==='superadmin'?'superadmin':['dueno','empleado'].includes(n)?'empleado':'cliente'}')`).join(',')};
    INSERT INTO public.categorias(id,nombre) VALUES(1,'Prueba');
    UPDATE public.configuracion_publica SET valor='false' WHERE clave='modo_demo';
    UPDATE public.configuracion_publica SET valor='{"activo":true,"centro_lat":0,"centro_lng":0,"radio_km":100}' WHERE clave='piloto_servicios';`);
});

prueba('solicitante no marca DEMO; solo superadmin antes de resolver, con historial y auditoría', () => {
  const id=revision();
  rechaza(`SELECT public.admin_marcar_alta_demo(${id},true);`);
  rechaza(`SELECT public.admin_marcar_alta_demo(${id},true);`,'ajeno');
  rechaza(`UPDATE public.solicitudes_alta_comercial SET es_demo=true WHERE id=${id};`);
  sql(`SELECT public.admin_marcar_alta_demo(${id},true);`,'superadmin');
  assert.equal(sql(`SELECT es_demo FROM public.solicitudes_alta_comercial WHERE id=${id};`,'dueno'),'t');
  assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='marcar_alta_demo';"),'1');
  assert.equal(sql(`SELECT count(*) FROM public.historial_alta_comercial WHERE solicitud_id=${id} AND motivo='Solicitud de prueba (DEMO)';`,'dueno'),'1');
  sql(`SELECT public.admin_resolver_alta(${id},'aprobada',ARRAY['refacciones','mecanica_movil'],NULL);`,'superadmin');
  rechaza(`SELECT public.admin_marcar_alta_demo(${id},false);`,'superadmin','22023');
});

prueba('DEMO heredado, sin verificación real; suspendida/reactivada/revocada conserva marca', () => {
  const s=aprobar(true); preparar(s);
  assert.equal(sql(`SELECT es_demo FROM public.refaccionarias WHERE id=${s.refaccionaria_id};`),'t');
  assert.equal(sql(`SELECT es_demo AND NOT verificado FROM public.establecimientos_servicio WHERE id=${s.establecimiento_id};`),'t');
  for(const tipo of ['refaccionaria','establecimiento']) assert.equal(publicar(tipo,s[tipo==='refaccionaria'?'refaccionaria_id':'establecimiento_id']).ok,true);
  for(const n of ['anon','cliente']) {
    assert.equal(sql('SELECT count(*) FROM public.refaccionarias;',n),'0');
    assert.equal(sql('SELECT count(*) FROM public.establecimientos_servicio;',n),'0');
  }
  for(const campo of ['es_demo=false','verificado=true']) rechaza(`UPDATE public.establecimientos_servicio SET ${campo} WHERE id=${s.establecimiento_id};`);
  rechaza(`UPDATE public.refaccionarias SET es_demo=false WHERE id=${s.refaccionaria_id};`);
  sql("UPDATE public.configuracion_publica SET valor='true' WHERE clave='modo_demo';");
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias;','anon'),'1');
  assert.equal(sql('SELECT count(*) FROM public.establecimientos_servicio;','anon'),'1');
  const p=json("SELECT public.proveedores_en_cobertura('bateria',0,0);",'anon').proveedores[0];
  assert.equal(p.es_demo,true); assert.equal(p.verificado,false); assert.equal(p.capacidad_verificada,false);
  for(const [rpc,estadoEsperado] of [['admin_suspender_alta','suspendida'],['admin_reactivar_alta','aprobada'],['admin_revocar_alta','revocada']]) {
    sql(`SELECT public.${rpc}(${s.id},'Prueba vigencia');`,'superadmin');
    assert.equal(sql(`SELECT estado FROM public.solicitudes_alta_comercial WHERE id=${s.id};`),estadoEsperado);
    assert.equal(sql('SELECT bool_and(es_demo) FROM public.refaccionarias;'),'t');
    assert.equal(sql('SELECT bool_and(es_demo AND NOT verificado) FROM public.establecimientos_servicio;'),'t');
  }
});

prueba('nuevo negocio invisible en tablas/vista/cobertura y no vendible aun por su dueño', () => {
  const s=aprobar(); preparar(s);
  sql(`INSERT INTO public.resenas_ecosistema(user_id,estrellas,refaccionaria_id) VALUES('${usuarios.cliente}',5,${s.refaccionaria_id});`);
  assert.equal(estado('refaccionaria',s.refaccionaria_id).publicado,false);
  for(const n of ['anon','cliente','ajeno']) {
    for(const tabla of ['refaccionarias','establecimientos_servicio','productos','vista_productos_marketplace','capacidades_proveedor','cobertura_proveedor','resenas_ecosistema'])
      assert.equal(sql(`SELECT count(*) FROM public.${tabla};`,n),'0',`${n}: ${tabla}`);
    assert.deepEqual(json("SELECT public.proveedores_en_cobertura('bateria',0,0);",n).proveedores,[]);
  }
  // El marketplace es público incluso para el dueño; el inventario directo es privado.
  assert.equal(sql('SELECT count(*) FROM public.vista_productos_marketplace;','dueno'),'0');
  for(const n of ['cliente','dueno']) for(const rpc of ['checkout_cotizar','checkout_crear_pedido']) {
    rechaza(`SELECT public.${rpc}(${carrito()});`,n,'P0001','producto_no_disponible');
    rechaza(`SELECT public.${rpc}(${servicio(s.establecimiento_id)});`,n,'P0001','servicio_no_disponible');
  }
  assert.equal(sql(`SELECT privado.proveedor_elegible_punto(${s.establecimiento_id},'bateria',0,0,false,false);`),'f');
  const srv=json(`SELECT public.cliente_crear_solicitud_servicio(${solicitudSrv()});`,'cliente');
  assert.equal(srv.proveedores_disponibles,0);
  rechaza(`SELECT public.negocio_ver_horario(${s.refaccionaria_id});`,'cliente');
});

prueba('personal prepara inventario, Excel, horario, capacidades, cobertura y datos del negocio en privado', () => {
  const s=aprobar(); preparar(s);
  sql(`SELECT public.admin_asignar_personal('${usuarios.empleado}',${s.refaccionaria_id},'empleado');
    SELECT public.admin_asignar_personal_establecimiento('${usuarios.empleado}',${s.establecimiento_id},'empleado');`,'superadmin');
  for(const n of ['dueno','empleado']) {
    assert.equal(sql('SELECT count(*) FROM public.refaccionarias;',n),'1');
    assert.equal(sql('SELECT count(*) FROM public.establecimientos_servicio;',n),'1');
    assert.equal(sql('SELECT count(*) FROM public.productos;',n),'1');
    assert.equal(sql('SELECT count(*) FROM public.cobertura_proveedor;',n),'1');
    assert.equal(sql('SELECT count(*) FROM public.capacidades_proveedor;',n),'2');
    sql("UPDATE public.productos SET stock_actual=25 WHERE id=1;",n);
    const e=estado('establecimiento',s.establecimiento_id,n);
    assert.equal(e.puede_administrar,n==='dueno');
    assert.doesNotMatch(JSON.stringify(e),/NOTA_INTERNA|nota|verificado_por/);
  }
  sql(`SELECT public.proveedor_guardar_capacidades(${s.establecimiento_id},${literal([{categoria:'bateria',activa:true}])});
    SELECT public.proveedor_guardar_cobertura(${s.establecimiento_id},10);`,'dueno');
  sql(`SELECT public.negocio_guardar_datos_fiscales(${s.refaccionaria_id},${literal({tipo_persona:'moral',nombre_razon_social:'Negocio en preparación'})});`, 'dueno');
  assert.equal(json(`SELECT public.negocio_ver_datos_fiscales(${s.refaccionaria_id});`, 'dueno').nombre_razon_social,'Negocio en preparación');
  sql(`UPDATE public.refaccionarias SET telefono='8188888888' WHERE id=${s.refaccionaria_id};`,'dueno');
  assert.equal(estado('refaccionaria',s.refaccionaria_id).publicado,false);
});

prueba('checklist informa todos los mínimos y no publica con requisitos incompletos', () => {
  const s=aprobar();
  const r=publicar('refaccionaria',s.refaccionaria_id);
  assert.equal(r.ok,false); assert.deepEqual(r.faltantes,['horario','productos']);
  sql(`DELETE FROM public.capacidades_proveedor WHERE establecimiento_id=${s.establecimiento_id};
    DELETE FROM public.cobertura_proveedor WHERE establecimiento_id=${s.establecimiento_id};`);
  assert.deepEqual(publicar('establecimiento',s.establecimiento_id).faltantes,['capacidades','cobertura']);
  assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='publicar_negocio';"),'0');
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias;','anon'),'0');
});

prueba('admin publica/retira; empleado, ajenos, anon y escrituras directas denegados', () => {
  const s=aprobar(); preparar(s);
  sql(`SELECT public.admin_asignar_personal('${usuarios.empleado}',${s.refaccionaria_id},'empleado');
    SELECT public.admin_asignar_personal_establecimiento('${usuarios.empleado}',${s.establecimiento_id},'empleado');`,'superadmin');
  for(const [tipo,id,tabla] of [['refaccionaria',s.refaccionaria_id,'refaccionarias'],['establecimiento',s.establecimiento_id,'establecimientos_servicio']]) {
    for(const n of ['empleado','ajeno','cliente','anon']) for(const rpc of ['negocio_publicar','negocio_despublicar'])
      rechaza(`SELECT public.${rpc}('${tipo}',${id});`,n);
    // Escritura directa: o la rechaza el trigger (42501) o la RLS no deja fila alguna; nunca publica.
    for(const n of ['dueno','superadmin']) {
      sql(`DO $p$ BEGIN UPDATE public.${tabla} SET publicado_en=now() WHERE id=${id};
        EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END $p$;`,n);
      assert.equal(sql(`SELECT publicado_en IS NULL FROM public.${tabla} WHERE id=${id};`),'t');
    }
    assert.equal(publicar(tipo,id).ok,true);
    assert.equal(sql(`SELECT count(*) FROM public.${tabla};`,'anon'),'1');
    assert.equal(retirar(tipo,id).ok,true);
    assert.equal(sql(`SELECT count(*) FROM public.${tabla};`,'anon'),'0');
    assert.equal(publicar(tipo,id,'superadmin').ok,true);
  }
  assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='publicar_negocio';"),'4');
  assert.equal(sql("SELECT count(*) FROM public.auditoria_administrativa WHERE accion='despublicar_negocio';"),'2');
  assert.ok(json(`SELECT public.checkout_crear_pedido(${carrito()});`,'cliente').pedido_id);
  assert.equal(retirar('refaccionaria',s.refaccionaria_id).ok,true);
  rechaza(`SELECT public.checkout_crear_pedido(${carrito()});`,'cliente','P0001','producto_no_disponible');
  assert.equal(sql('SELECT stock_actual FROM public.productos WHERE id=1;'),'19');
});

prueba('SRV solo elige publicados y vuelve a excluir al retirar, sin perder cobertura/capacidades', () => {
  const s=aprobar();
  sql(`SELECT public.proveedor_declarar_disponibilidad(${s.establecimiento_id},'disponible',1);`,'dueno');
  assert.equal(sql(`SELECT privado.proveedor_elegible_punto(${s.establecimiento_id},'bateria',0,0,false,true);`),'f');
  assert.equal(publicar('establecimiento',s.establecimiento_id).ok,true);
  assert.equal(sql(`SELECT privado.proveedor_elegible_punto(${s.establecimiento_id},'bateria',0,0,false,true);`),'t');
  assert.equal(json("SELECT public.proveedores_en_cobertura('bateria',0,0);",'anon').proveedores.length,1);
  const solicitud=json(`SELECT public.cliente_crear_solicitud_servicio(${solicitudSrv()});`,'cliente');
  assert.equal(solicitud.proveedores_disponibles,1);
  assert.equal(sql(`SELECT privado.proveedor_elegible(${s.establecimiento_id},${solicitud.solicitud_id},true);`),'t');
  retirar('establecimiento',s.establecimiento_id);
  assert.equal(sql(`SELECT privado.proveedor_elegible(${s.establecimiento_id},${solicitud.solicitud_id},true);`),'f');
  assert.equal(sql('SELECT count(*) FROM public.capacidades_proveedor;'),'2');
  assert.equal(sql('SELECT count(*) FROM public.cobertura_proveedor;'),'1');
});

prueba('vigencia aprobada requerida incluso para superadmin; legado anterior a 20261115 puede publicar', () => {
  const s=aprobar(); preparar(s);
  sql(`SELECT public.admin_suspender_alta(${s.id},'Revisión');`,'superadmin');
  for(const tipo of ['refaccionaria','establecimiento']) {
    const id=s[tipo==='refaccionaria'?'refaccionaria_id':'establecimiento_id'];
    assert.ok(publicar(tipo,id,'superadmin').faltantes.includes('solicitud_aprobada_vigente'));
  }
  sql(`INSERT INTO public.refaccionarias(id,nombre_comercial,direccion_base,created_at,abierto_24h)
    VALUES(90,'Anterior','Calle','2026-11-14',true),(91,'Posterior','Calle','2026-11-16',true);
    INSERT INTO public.productos(refaccionaria_id,nombre,precio,stock) VALUES(90,'Anterior',100,5),(91,'Posterior',100,5);`);
  assert.equal(publicar('refaccionaria',90,'superadmin').ok,true);
  assert.ok(publicar('refaccionaria',91,'superadmin').faltantes.includes('solicitud_aprobada_vigente'));
  rechaza("SELECT public.negocio_estado_preparacion('refaccionaria',90);",'ajeno');
  rechaza("SELECT public.negocio_publicar('invalido',90);",'superadmin');
});

prueba('existentes no desaparecen ni pierden checkout/SRV durante migración, reversión y reaplicación', () => {
  const s=aprobar(true); preparar(s);
  const snapshot=sql(`SELECT jsonb_build_object('productos',(SELECT jsonb_agg(to_jsonb(p)) FROM public.productos p),
    'solicitudes',(SELECT jsonb_agg(to_jsonb(s)-'es_demo') FROM public.solicitudes_alta_comercial s),
    'auditoria',(SELECT jsonb_agg(to_jsonb(a)) FROM public.auditoria_administrativa a));`);
  sql(REVERSION);
  assert.deepEqual(inventarioFunciones(),catalogoAnterior);
  assert.equal(sql('SELECT bool_and(es_demo) FROM public.refaccionarias;'),'t');
  assert.equal(sql('SELECT bool_and(es_demo AND NOT verificado) FROM public.establecimientos_servicio;'),'t');
  sql(MIGRACION);
  assert.equal(sql(`SELECT jsonb_build_object('productos',(SELECT jsonb_agg(to_jsonb(p)) FROM public.productos p),
    'solicitudes',(SELECT jsonb_agg(to_jsonb(s)-'es_demo') FROM public.solicitudes_alta_comercial s),
    'auditoria',(SELECT jsonb_agg(to_jsonb(a)) FROM public.auditoria_administrativa a));`),snapshot);
  // Las filas presentes se rellenan al reaplicar; DEMO del negocio permanece intacto.
  sql("UPDATE public.configuracion_publica SET valor='true' WHERE clave='modo_demo';");
  assert.equal(sql('SELECT count(*) FROM public.refaccionarias;','anon'),'1');
  assert.equal(sql('SELECT count(*) FROM public.productos;','anon'),'1');
  assert.ok(json(`SELECT public.checkout_crear_pedido(${carrito()});`,'cliente').pedido_id);
  assert.equal(sql(`SELECT privado.proveedor_elegible_punto(${s.establecimiento_id},'bateria',0,0,true,false);`),'t');
});

prueba('regresión real: migrar existentes conserva checkout, destino taller y selección SRV', () => {
  sql(REVERSION);
  sql(`INSERT INTO public.refaccionarias(id,nombre_comercial,direccion_base,abierto_24h,created_at)
      VALUES(1,'Legado real','Calle',true,'2026-11-01');
    INSERT INTO public.productos(id,refaccionaria_id,nombre,sku,precio,stock) VALUES(1,1,'Pieza','REAL-1',100,10);
    INSERT INTO public.establecimientos_servicio(id,tipo,nombre,latitud,longitud,verificado,servicio_a_domicilio_auxilio,created_at)
      VALUES(1,'taller_mecanico','Taller previo',0,0,true,true,'2026-11-01');
    INSERT INTO public.personal_establecimiento(usuario_id,establecimiento_id,rol_negocio) VALUES('${usuarios.dueno}',1,'admin');
    INSERT INTO public.capacidades_proveedor(establecimiento_id,categoria) VALUES(1,'bateria');
    INSERT INTO public.cobertura_proveedor(establecimiento_id,centro_lat,centro_lng,radio_km) VALUES(1,0,0,15);`);
  sql("SELECT public.proveedor_declarar_disponibilidad(1,'disponible',1);",'dueno');
  const antes=json(`SELECT public.checkout_cotizar(${carrito()});`,'cliente');
  sql(MIGRACION);
  assert.deepEqual(json(`SELECT public.checkout_cotizar(${carrito()});`,'cliente'),antes);
  for(const tabla of ['refaccionarias','productos','establecimientos_servicio','vista_productos_marketplace'])
    assert.equal(sql(`SELECT count(*) FROM public.${tabla};`,'anon'),'1');
  assert.ok(json(`SELECT public.checkout_crear_pedido(${carrito()});`,'cliente').pedido_id);
  const envio=literal({partidas:[{producto_id:1,cantidad:1,destino:{tipo:'taller',establecimiento_id:1}}]});
  assert.ok(json(`SELECT public.checkout_cotizar(${envio});`,'cliente'));
  assert.equal(sql("SELECT privado.proveedor_elegible_punto(1,'bateria',0,0,false,true);"),'t');
  assert.equal(json("SELECT public.proveedores_en_cobertura('bateria',0,0);",'anon').proveedores.length,1);
  retirar('establecimiento',1,'superadmin');
  rechaza(`SELECT public.checkout_cotizar(${envio});`,'cliente','P0001','destino_invalido');
});
