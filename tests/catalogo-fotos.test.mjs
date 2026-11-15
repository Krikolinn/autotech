// AT-CAT-10 · Compatibilidad sin defaults engañosos y fotos del vendedor con revisión previa (20261204).
// Postgres real local: RLS de producto_fotos y de storage.objects, límites, revisión legítima y reversión exacta.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (f) => readFileSync(path.join(RAIZ, f), 'utf8');
const CADENA = [...leer('tests/salud-operativa.test.mjs').matchAll(/^  '([^']+\.sql)',$/gm)].map((m) => m[1])
  .filter((f) => !f.includes('20261204'));   // se aplica en la prueba para medir la huella previa
const MIGRACION = 'supabase/migrations/20261204_catalogo_fotos.sql';
const REVERSION = 'supabase/operaciones/reversion_catalogo_fotos_20261204.sql';

const binarios = buscarBinarios(), skip = binarios ? false : 'Faltan binarios PostgreSQL: no cuenta como aprobada.';
const prueba = (n, f) => test(n, { skip }, f);
let pg, huellaAntes, producto, producto2;
const ids = {
  cliente: '00000000-0000-0000-0000-0000000000a1', negocio: '00000000-0000-0000-0000-0000000000a2',
  ajeno: '00000000-0000-0000-0000-0000000000a3', admin: '00000000-0000-0000-0000-0000000000a4',
  revisor: '00000000-0000-0000-0000-0000000000a5',
};
const ejecutar = (s, u) => pg.ejecutar(s, u === 'anon' ? { rol: 'anon' } : u ? { rol: 'authenticated', usuario: ids[u] } : {});
const sql = (s, u) => { const r = ejecutar(s, u); assert.ok(r.ok, r.mensaje); return r.salida; };
const falla = (s, u, patron) => { const r = ejecutar(s, u); assert.equal(r.ok, false, `debió fallar: ${s.slice(0, 120)}`); if (patron) assert.match(r.mensaje, patron); };
const HUELLA = `SELECT md5(string_agg(x, E'\\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'rel '||c.oid::regclass||' '||c.relkind::text||' '||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'')
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado','storage') AND c.relkind IN ('r','v')
 UNION ALL SELECT 'col '||c.oid::regclass||'.'||a.attname||' '||a.attnotnull::text||' '||coalesce(pg_get_expr(d.adbin,d.adrelid),'')
   FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
   WHERE c.oid='public.productos'::regclass AND a.attnum>0 AND NOT a.attisdropped
 UNION ALL SELECT 'con '||conrelid::regclass||'.'||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public','privado'))
 UNION ALL SELECT 'pol '||polrelid::regclass||'.'||polname||' '||coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'') FROM pg_policy
 UNION ALL SELECT 'bucket '||id||' '||public::text FROM storage.buckets) s`;

const ruta = (p, n = 1, ext = 'webp', ref = 1) => `${ref}/${p}/00000000-0000-4000-8000-${String(n).padStart(12, '0')}.${ext}`;
const subir = (u, r, { bytes = 200000, mime = 'image/webp' } = {}) =>
  `INSERT INTO storage.objects(bucket_id,name,owner_id,metadata) VALUES('catalogo-fotos','${r}','${ids[u] ?? ''}','{"size":${bytes},"mimetype":"${mime}"}');`;
const registrar = (p, r, origen = 'propia', fuente = null) =>
  `SELECT public.negocio_registrar_foto_producto(${p},'${r}','${origen}',${fuente ? `'${fuente}'` : 'NULL'},true)->>'id';`;

before(async () => {
  if (skip) return;
  pg = await crearPostgresLocal({ binarios, archivos: CADENA.map((p) => path.join(RAIZ, p)) });
  sql(`${leer('tests/sql/datos-checkout.sql')}
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ${Object.entries(ids).map(([n, id]) => `('${id}','${n}@local.test',now())`).join(',')} ON CONFLICT DO NOTHING;
    INSERT INTO public.profiles(id,rol) VALUES ${Object.entries(ids).map(([n, id]) => `('${id}','${n === 'admin' ? 'superadmin' : ['negocio', 'ajeno'].includes(n) ? 'empleado' : 'cliente'}')`).join(',')}
      ON CONFLICT (id) DO UPDATE SET rol=excluded.rol;
    INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo) VALUES('${ids.negocio}',1,'admin',true),('${ids.ajeno}',2,'admin',true);`);
  producto = Number(sql('SELECT min(id) FROM public.productos WHERE refaccionaria_id=1;'));
  producto2 = Number(sql('SELECT min(id) FROM public.productos WHERE refaccionaria_id=2;'));
  // Como en Supabase: anon también tiene privilegios de tabla sobre storage.objects y RLS decide.
  sql('GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO anon;');
  huellaAntes = sql(HUELLA);
  sql(leer(MIGRACION));
});
after(() => pg?.detener());

prueba('compatibilidad: sin defaults; la importación guarda vacío; históricos solo se listan', () => {
  assert.equal(sql(`SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='productos'
    AND column_name IN ('marca_vehiculo','anos_compatible','modelo_ano') AND column_default IS NULL;`), '3');
  assert.equal(sql(`SELECT is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='productos' AND column_name='marca_vehiculo';`), 'YES');
  const informe = JSON.parse(sql(`SELECT public.negocio_importar_inventario(1,'[{"sku":"AT-CAT-10-X","nombre":"Pieza sin vehículo","precio_venta":120,"precio_compra":80,"cantidad":3,"categoria_id":1}]'::jsonb,'aplicar');`, 'negocio'));
  assert.equal(informe.ok, true, JSON.stringify(informe));
  assert.equal(sql(`SELECT concat_ws('|',coalesce(marca_vehiculo,'∅'),coalesce(anos_compatible,'∅'),coalesce(modelo_ano,'∅')) FROM public.productos WHERE sku='AT-CAT-10-X';`), '∅|∅|∅');
  // Reimportar la misma fila sin cambios se reconoce como «sin_cambios» (comparación con NULL).
  const otra = JSON.parse(sql(`SELECT public.negocio_importar_inventario(1,'[{"sku":"AT-CAT-10-X","nombre":"Pieza sin vehículo","precio_venta":120,"precio_compra":80,"cantidad":3,"categoria_id":1}]'::jsonb,'validar');`, 'negocio'));
  assert.equal(JSON.stringify(otra).includes('sin_cambios'), true, JSON.stringify(otra));
  // Un año declarado sigue validándose.
  const mal = JSON.parse(sql(`SELECT public.negocio_importar_inventario(1,'[{"sku":"AT-CAT-10-Y","nombre":"Pieza","precio_venta":10,"precio_compra":5,"cantidad":1,"categoria_id":1,"anos_compatible":"dos mil"}]'::jsonb,'validar');`, 'negocio'));
  assert.equal(mal.ok, false);
  sql(`UPDATE public.productos SET marca_vehiculo='Universal' WHERE id=${producto2};`);
  assert.equal(sql(`SELECT count(*) FROM privado.productos_vehiculo_por_revisar WHERE id=${producto2};`), '1');
  falla('SELECT count(*) FROM privado.productos_vehiculo_por_revisar;', 'negocio');
  assert.equal(sql(`SELECT marca_vehiculo FROM public.productos WHERE id=${producto2};`), 'Universal', 'el histórico no se reescribe');
});

prueba('permiso revisar_catalogo: solo superadmin lo otorga y queda atribuido a quien lo otorgó', () => {
  falla(`SELECT public.admin_otorgar_permiso_interno('${ids.revisor}','revisar_catalogo');`, 'negocio', /superadmin/i);
  sql(`SELECT public.admin_otorgar_permiso_interno('${ids.revisor}','revisar_catalogo');`, 'admin');
  assert.equal(sql(`SELECT otorgado_por FROM public.operadores_internos WHERE usuario_id='${ids.revisor}' AND permiso='revisar_catalogo';`), ids.admin);
});

prueba('subida: solo personal del negocio dueño, en la ruta de su producto; anónimo y otra tienda rechazados', () => {
  falla(subir('anon', ruta(producto)), 'anon');
  falla(subir('cliente', ruta(producto)), 'cliente');
  falla(subir('ajeno', ruta(producto)), 'ajeno');                      // otra tienda
  falla(subir('ajeno', ruta(producto, 1, 'webp', 2)), 'ajeno');        // ruta manipulada: producto de la tienda 1 bajo la carpeta 2
  falla(subir('negocio', `1/${producto}/../../2/x.webp`), 'negocio');
  falla(subir('negocio', `1/${producto}/foto.gif`), 'negocio');
  sql(subir('negocio', ruta(producto, 1)), 'negocio');
});

prueba('registro: valida tamaño, tipo real, extensión y dueño; pendiente es privada', () => {
  sql(subir('negocio', ruta(producto, 2), { bytes: 2_000_000 }), 'negocio');
  falla(registrar(producto, ruta(producto, 2)), 'negocio', /1 MB/);
  sql(subir('negocio', ruta(producto, 3, 'png'), { mime: 'image/webp' }), 'negocio');
  falla(registrar(producto, ruta(producto, 3, 'png')), 'negocio', /Formato/);
  falla(registrar(producto, ruta(producto, 9)), 'negocio', /Primero sube/);
  falla(`SELECT public.negocio_registrar_foto_producto(${producto},'${ruta(producto, 1)}','propia',NULL,false);`, 'negocio', /pieza exacta/);
  falla(registrar(producto, ruta(producto, 1), 'fabricante_con_permiso'), 'negocio');   // fuente obligatoria
  falla(registrar(producto, ruta(producto, 1)), 'ajeno', /permiso/);
  const id = sql(registrar(producto, ruta(producto, 1)), 'negocio');
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal(sql(`SELECT count(*) FROM public.producto_fotos;`, 'anon'), '0', 'la pendiente no es pública');
  assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='catalogo-fotos' AND name='${ruta(producto, 1)}';`, 'anon'), '0');
  assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='catalogo-fotos' AND name='${ruta(producto, 1)}';`, 'ajeno'), '0');
  assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='catalogo-fotos' AND name='${ruta(producto, 1)}';`, 'negocio'), '1');
  falla(`SELECT public.negocio_fotos_producto(${producto});`, 'ajeno', /permiso/);
  falla(`UPDATE public.producto_fotos SET estado='aprobada';`, 'negocio');
  falla(`INSERT INTO public.producto_fotos(producto_id,refaccionaria_id,ruta,mime,bytes,origen,declaracion_exacta,subida_por)
    VALUES(${producto},1,'${ruta(producto, 5)}','image/webp',10,'propia',true,'${ids.negocio}');`, 'negocio');
  assert.equal(sql(`SELECT count(*) FROM public.auditoria_administrativa WHERE accion='foto_producto_registrada' AND actor_id='${ids.negocio}';`), '1');
});

prueba('revisión: solo revisar_catalogo, nunca la propia; aprobada se vuelve visible con columnas mínimas', () => {
  const id = sql(`SELECT id FROM public.producto_fotos WHERE ruta='${ruta(producto, 1)}';`);
  falla(`SELECT public.interno_revisar_foto_producto('${id}',true);`, 'negocio', /revisar_catalogo/);
  falla(`SELECT public.interno_fotos_pendientes();`, 'cliente', /revisar_catalogo/);
  assert.equal(JSON.parse(sql('SELECT public.interno_fotos_pendientes();', 'revisor')).length, 1);
  // El revisor ve la pendiente en Storage para poder revisarla.
  assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE name='${ruta(producto, 1)}';`, 'revisor'), '1');
  falla(`SELECT public.interno_revisar_foto_producto('${id}',false,'');`, 'revisor', /motivo/);
  sql(`SELECT public.interno_revisar_foto_producto('${id}',true);`, 'revisor');
  assert.equal(sql(`SELECT count(*) FROM public.producto_fotos;`, 'anon'), '1');
  assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE name='${ruta(producto, 1)}';`, 'anon'), '1');
  falla(`SELECT subida_por FROM public.producto_fotos;`, 'anon');      // columnas no públicas
  falla(`SELECT public.interno_revisar_foto_producto('${id}',true);`, 'revisor', /no está pendiente/);
  // Un superadmin que sube la foto no puede aprobarla él mismo.
  sql(subir('admin', ruta(producto, 6)), 'admin');
  const propia = sql(registrar(producto, ruta(producto, 6)), 'admin');
  falla(`SELECT public.interno_revisar_foto_producto('${propia}',true);`, 'admin', /propia/);
  sql(`SELECT public.interno_revisar_foto_producto('${propia}',false,'No muestra la pieza completa');`, 'revisor');
  assert.equal(sql(`SELECT estado||'|'||motivo_rechazo FROM public.producto_fotos WHERE id='${propia}';`), 'rechazada|No muestra la pieza completa');
  assert.equal(sql(`SELECT count(*) FROM public.auditoria_administrativa WHERE accion IN ('foto_producto_aprobada','foto_producto_rechazada') AND actor_id='${ids.revisor}';`), '2');
});

prueba('límite de 8 activas, orden y principal, retiro y borrado sin huérfanos activos', () => {
  const activas = () => Number(sql(`SELECT count(*) FROM public.producto_fotos WHERE producto_id=${producto} AND estado IN ('pendiente','aprobada');`));
  for (let n = 10; activas() < 8; n++) { sql(subir('negocio', ruta(producto, n)), 'negocio'); sql(registrar(producto, ruta(producto, n)), 'negocio'); }
  sql(subir('negocio', ruta(producto, 40)), 'negocio');
  falla(registrar(producto, ruta(producto, 40)), 'negocio', /Máximo 8/);
  const lista = JSON.parse(sql(`SELECT public.negocio_fotos_producto(${producto});`, 'negocio')).filter((f) => ['pendiente', 'aprobada'].includes(f.estado));
  assert.equal(lista.length, 8);
  const invertida = lista.map((f) => f.id).reverse();
  falla(`SELECT public.negocio_ordenar_fotos_producto(${producto},ARRAY['${invertida[0]}']::uuid[]);`, 'negocio', /exactamente/);
  falla(`SELECT public.negocio_ordenar_fotos_producto(${producto},ARRAY[${invertida.map((x) => `'${x}'`).join(',')}]::uuid[]);`, 'ajeno', /permiso/);
  sql(`SELECT public.negocio_ordenar_fotos_producto(${producto},ARRAY[${invertida.map((x) => `'${x}'`).join(',')}]::uuid[]);`, 'negocio');
  assert.equal(sql(`SELECT id FROM public.producto_fotos WHERE producto_id=${producto} AND orden=0 AND estado<>'retirada';`), invertida[0]);
  // Archivo activo: no se puede borrar. Retirada: sí, y deja de ser pública.
  const aprobada = sql(`SELECT id||'|'||ruta FROM public.producto_fotos WHERE estado='aprobada';`).split('|');
  assert.equal(sql(`DELETE FROM storage.objects WHERE name='${aprobada[1]}' RETURNING 1;`, 'negocio'), '', 'no borra un archivo activo');
  falla(`SELECT public.negocio_retirar_foto_producto('${aprobada[0]}');`, 'ajeno', /permiso/);
  sql(`SELECT public.negocio_retirar_foto_producto('${aprobada[0]}');`, 'negocio');
  assert.equal(sql(`SELECT count(*) FROM public.producto_fotos;`, 'anon'), '0');
  assert.equal(sql(`DELETE FROM storage.objects WHERE name='${aprobada[1]}' RETURNING 1;`, 'negocio'), '1');
  assert.equal(sql(`DELETE FROM storage.objects WHERE name='${ruta(producto, 40)}' RETURNING 1;`, 'ajeno'), '', 'otra tienda no borra');
  assert.equal(sql(`DELETE FROM storage.objects WHERE name='${ruta(producto, 40)}' RETURNING 1;`, 'negocio'), '1', 'archivo sin registro: se limpia');
  assert.equal(sql(`UPDATE storage.objects SET name='${ruta(producto, 41)}' WHERE name='${ruta(producto, 2)}' RETURNING 1;`, 'negocio'), '', 'sin renombrar ni reemplazar en sitio');
});

prueba('reversión: se niega con fotos; sin datos devuelve el esquema exacto y la migración se reaplica', () => {
  falla(leer(REVERSION), null, /no se revierte/);
  sql(`SELECT set_config('storage.allow_delete_query','true',false);
    DELETE FROM storage.objects WHERE bucket_id='catalogo-fotos'; DELETE FROM public.producto_fotos;
    DELETE FROM public.operadores_internos WHERE permiso='revisar_catalogo';
    UPDATE public.productos SET marca_vehiculo='Pendiente de revisión' WHERE marca_vehiculo IS NULL;`);
  sql(leer(REVERSION));
  assert.equal(sql(HUELLA), huellaAntes);
  sql(leer(MIGRACION));
});
