// Fase 6: compuerta de reversión. Revertir 20261203→20261123 en orden inverso debe devolver el esquema EXACTO
// anterior a Delivery (funciones, columnas, restricciones, triggers, políticas, privilegios y buckets), y la cadena
// debe poder reaplicarse completa. Postgres real local, sin conexiones remotas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fuente = readFileSync(path.join(RAIZ, 'tests/salud-operativa.test.mjs'), 'utf8');
const CADENA = [...fuente.matchAll(/^  '([^']+\.sql)',$/gm)].map(m => m[1]);
const DELIVERY = CADENA.filter(f => /migrations\/(2026112[3-9]|2026113|2026120)/.test(f));
const BASE = CADENA.filter(f => !DELIVERY.includes(f));
const REVERSION = {
  20261123: 'reversion_delivery_20261123.sql', 20261124: 'reversion_delivery_comercial_20261124.sql',
  20261125: 'reversion_delivery_correcciones_20261125.sql', 20261126: 'reversion_economia_delivery_20261126.sql',
  20261127: 'reversion_seguridad_documentos_sesiones_20261127.sql', 20261128: 'reversion_legal_delivery_20261128.sql',
  20261129: 'reversion_operaciones_repartidores_20261129.sql', 20261130: 'reversion_incidentes_conducta_20261130.sql',
  20261201: 'reversion_reembolsos_privacidad_20261201.sql',
  20261202: 'reversion_salud_operativa_20261202.sql',
  20261203: 'reversion_bloqueo_compatible_auth_20261203.sql',
  20261204: 'reversion_catalogo_fotos_20261204.sql',
  20261205: 'reversion_consumo_ia_20261205.sql',
  20261206: 'reversion_consumo_ia_respaldo_20261206.sql',
};
const leer = f => readFileSync(path.join(RAIZ, f), 'utf8');

// Un elemento por línea para que una diferencia diga exactamente qué objeto cambió.
const HUELLA = `SELECT string_agg(x, E'\\n' ORDER BY x) FROM (
 SELECT 'fn '||p.oid::regprocedure||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'rel '||n.nspname||'.'||c.relname||' '||c.relkind::text||' rls='||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'')
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado','storage') AND c.relkind IN ('r','v','S')
 UNION ALL SELECT 'col '||c.oid::regclass||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' '||a.attnotnull::text
  FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN ('public','privado') AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
 UNION ALL SELECT 'con '||conrelid::regclass||'.'||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint
  WHERE connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public','privado'))
 UNION ALL SELECT 'trg '||tgrelid::regclass||'.'||tgname||' '||md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE NOT tgisinternal
  AND tgrelid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado','storage'))
 UNION ALL SELECT 'pol '||polrelid::regclass||'.'||polname||' '||polcmd::text||' '||polpermissive::text||' '||coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'')
  FROM pg_policy
 UNION ALL SELECT 'esquema '||nspname||' '||coalesce(array_to_string(nspacl,','),'') FROM pg_namespace WHERE nspname IN ('public','privado','storage')
 UNION ALL SELECT 'bucket '||id FROM storage.buckets
) s;`;

const binarios = buscarBinarios(), skip = binarios ? false : 'Faltan binarios PostgreSQL: no cuenta como aprobada.';
let antes, completo, ordenStaging, huellaCompleta;
// Staging recibe 20261203 antes que 20261128–20261202 (corrección urgente de Auth): debe dar el mismo esquema.
const ADELANTADA = 'supabase/migrations/20261203_bloqueo_compatible_auth.sql';
const ORDEN_STAGING = (() => { const sin = CADENA.filter(f => f !== ADELANTADA), i = sin.findIndex(f => f.includes('20261128_'));
  return [...sin.slice(0, i), ADELANTADA, ...sin.slice(i)]; })();
const huella = pg => pg.valor(`SET search_path=''; ${HUELLA}`).split('\n').filter(l => !l.startsWith('SET')).sort();
before(async () => {
  if (skip) return;
  [antes, completo, ordenStaging] = await Promise.all([
    crearPostgresLocal({ binarios, archivos: BASE.map(f => path.join(RAIZ, f)) }),
    crearPostgresLocal({ binarios, archivos: CADENA.map(f => path.join(RAIZ, f)) }),
    crearPostgresLocal({ binarios, archivos: ORDEN_STAGING.map(f => path.join(RAIZ, f)) }),
  ]);
  // Como Supabase (storage.protect_delete): borrar filas de Storage por SQL exige storage.allow_delete_query en la
  // transacción. Sin esto, una reversión que pasa aquí fallaría en staging.
  for (const pg of [antes, completo, ordenStaging]) {
    const r = pg.ejecutar(`CREATE FUNCTION storage.protect_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF COALESCE(current_setting('storage.allow_delete_query', true), 'false') != 'true' THEN
        RAISE EXCEPTION 'Direct deletion from storage tables is not allowed. Use the Storage API instead.' USING ERRCODE = '42501'; END IF;
      RETURN NULL; END $$;
      CREATE TRIGGER protect_buckets_delete BEFORE DELETE ON storage.buckets FOR EACH STATEMENT EXECUTE FUNCTION storage.protect_delete();
      CREATE TRIGGER protect_objects_delete BEFORE DELETE ON storage.objects FOR EACH STATEMENT EXECUTE FUNCTION storage.protect_delete();`);
    assert.ok(r.ok, r.mensaje);
  }
  huellaCompleta = huella(completo);
});
after(() => { antes?.detener(); completo?.detener(); ordenStaging?.detener(); });

test('la cadena 20261123–20261203 se revierte al esquema exacto previo y se reaplica completa', { skip }, () => {
  const objetivo = huella(antes);
  // La huella cubre cientos de objetos; una vacía haría pasar la comparación sin probar nada.
  assert.ok(objetivo.length > 300, `huella con ${objetivo.length} elementos`);
  assert.ok(huella(completo).length > objetivo.length, 'la cadena completa agrega objetos');
  for (const archivo of [...DELIVERY].reverse()) {
    const fecha = archivo.match(/(\d{8})_/)[1];
    const r = completo.ejecutar(leer(`supabase/operaciones/${REVERSION[fecha]}`));
    assert.ok(r.ok, `reversión ${fecha}: ${r.mensaje}`);
  }
  const obtenido = huella(completo);
  const sobran = obtenido.filter(x => !objetivo.includes(x)), faltan = objetivo.filter(x => !obtenido.includes(x));
  assert.deepEqual({ sobran, faltan }, { sobran: [], faltan: [] });
  for (const archivo of DELIVERY) {
    const r = completo.ejecutar(leer(archivo));
    assert.ok(r.ok, `reaplicar ${archivo}: ${r.mensaje}`);
  }
});

test('orden de staging (20261203 adelantada): mismo esquema que el orden canónico y reversión en orden inverso exacta', { skip }, () => {
  assert.ok(ORDEN_STAGING.indexOf(ADELANTADA) < ORDEN_STAGING.findIndex(f => f.includes('20261128_')));
  const obtenido = huella(ordenStaging);
  assert.deepEqual({ sobran: obtenido.filter(x => !huellaCompleta.includes(x)), faltan: huellaCompleta.filter(x => !obtenido.includes(x)) }, { sobran: [], faltan: [] });
  for (const archivo of ORDEN_STAGING.filter(f => DELIVERY.includes(f)).reverse()) {
    const fecha = archivo.match(/(\d{8})_/)[1];
    const r = ordenStaging.ejecutar(leer(`supabase/operaciones/${REVERSION[fecha]}`));
    assert.ok(r.ok, `reversión ${fecha} en orden de staging: ${r.mensaje}`);
  }
  const objetivo = huella(antes), revertido = huella(ordenStaging);
  assert.deepEqual({ sobran: revertido.filter(x => !objetivo.includes(x)), faltan: objetivo.filter(x => !revertido.includes(x)) }, { sobran: [], faltan: [] });
});

test('cada migración nueva de Delivery tiene reversión y es transaccional', () => {
  for (const archivo of DELIVERY) {
    const texto = leer(archivo), fecha = archivo.match(/(\d{8})_/)[1];
    assert.ok(REVERSION[fecha], `${archivo} sin reversión registrada`);
    assert.equal(texto.split('\n').find(l => l.trim() && !l.startsWith('--')), 'BEGIN;', archivo);
    assert.equal(texto.trimEnd().split('\n').at(-1), 'COMMIT;', archivo);
  }
});
