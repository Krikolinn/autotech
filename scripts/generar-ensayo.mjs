// Genera el ensayo transaccional de una compuerta de staging a partir de los archivos versionados (sin copiar SQL a mano):
//   node scripts/generar-ensayo.mjs <migración> <reversión> <aserciones.sql> [simulación.sql] > supabase/staging/ensayos/ensayo_<fecha>.sql
// Estructura: huella de esquema y conteos de datos previos → cuerpo de la migración → aserciones con nombre → simulación
// opcional en un subbloque que se revierte solo → cuerpo de la reversión → excepción ENSAYO_OK con todos los resultados.
// Nunca contiene COMMIT: validar-ensayo.mjs lo exige antes de ejecutarlo.
// Aserciones: una por línea, «nombre|expresión SQL»; las líneas vacías o que empiezan con -- se ignoran. Pueden usar
// _ensayo_antes.conteos (jsonb tabla→filas previas).
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Esquema: funciones, restricciones (sin NOT NULL, que PostgreSQL 18 registra y 17 no), tablas con RLS y ACL, triggers,
// políticas (incluida storage.objects), buckets y ACL de esquemas.
export const HUELLA = `(SELECT md5(string_agg(x,E'\\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'con '||conrelid::regclass::text||'.'||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE contype<>'n' AND connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public','privado'))
 UNION ALL SELECT 'rel '||c.oid::regclass::text||' '||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind IN ('r','v')
 UNION ALL SELECT 'trg '||tgrelid::regclass::text||'.'||tgname||' '||tgenabled::text||' '||md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado','storage'))
 UNION ALL SELECT 'pol '||polrelid::regclass::text||'.'||polname||' '||polcmd::text||' '||polpermissive::text||' '||coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'') FROM pg_policy
 UNION ALL SELECT 'bucket '||id||' '||public::text||' '||coalesce(file_size_limit::text,'') FROM storage.buckets
 UNION ALL SELECT 'esquema '||nspname||' '||coalesce(array_to_string(nspacl,','),'') FROM pg_namespace WHERE nspname IN ('public','privado','storage')) s)`;
// Conteo por tabla previa (jsonb), para aserciones que admiten cambios esperados en una tabla concreta.
export const CONTEOS = `(SELECT jsonb_object_agg(t,(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text::bigint) FROM _tablas_previas)`;
const DATOS = `(SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas)`;

export function cuerpo(sql) {
  const l = sql.trimEnd().split('\n'), i = l.indexOf('BEGIN;');
  if (i < 0 || l.at(-1) !== 'COMMIT;' || l.filter(x => x === 'COMMIT;').length !== 1) throw new Error('El archivo debe ir envuelto en BEGIN; … COMMIT;');
  return l.slice(i + 1, -1).join('\n');
}

export function aserciones(texto) {
  return texto.split('\n').map(x => x.trim()).filter(x => x && !x.startsWith('--')).map(x => {
    const i = x.indexOf('|'); if (i < 1) throw new Error(`Aserción sin nombre: ${x.slice(0, 60)}`);
    const nombre = x.slice(0, i).trim();
    if (!/^[a-z0-9_]+$/.test(nombre)) throw new Error(`Nombre inválido: ${nombre}`);
    return [nombre, x.slice(i + 1).trim()];
  });
}

export function generarEnsayo({ migracion, reversion, asercionesSql, simulacion = '' }) {
  const lista = aserciones(asercionesSql);
  // search_path fijo desde el inicio: una migración con SET LOCAL search_path cambiaría el texto de regclass/regprocedure
  // y la huella posterior no sería comparable con la previa.
  return `BEGIN;
SET LOCAL search_path='';
CREATE TEMP TABLE pg_temp._tablas_previas ON COMMIT DROP AS SELECT format('%I.%I',n.nspname,c.relname) t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind='r';
CREATE TEMP TABLE _ensayo_antes ON COMMIT DROP AS SELECT ${HUELLA} AS huella, ${DATOS} AS datos, ${CONTEOS} AS conteos;
CREATE TEMP TABLE _sim(j jsonb) ON COMMIT DROP;
-- ===== migración (archivo versionado, sin BEGIN/COMMIT) =====
${cuerpo(migracion)}
-- ===== aserciones =====
CREATE TEMP TABLE _ensayo_chk ON COMMIT DROP AS SELECT jsonb_build_object('datos_previos_intactos',${DATOS}=(SELECT datos FROM _ensayo_antes),
${lista.map(([n, e]) => ` '${n}',(${e})`).join(',\n')}) AS j;
${simulacion ? `-- ===== simulación (subbloque que se revierte solo) =====
DO $sim$ DECLARE v jsonb; BEGIN
 BEGIN
${simulacion.trim()}
  RAISE EXCEPTION USING MESSAGE=v::text, ERRCODE='P0099';
 EXCEPTION WHEN SQLSTATE 'P0099' THEN INSERT INTO _sim VALUES(SQLERRM::jsonb);
 END;
END $sim$;` : ''}
-- ===== reversión versionada (sin BEGIN/COMMIT) =====
${cuerpo(reversion)}
DO $$ BEGIN RAISE EXCEPTION 'ENSAYO_OK %', (SELECT j FROM _ensayo_chk)||jsonb_build_object('simulacion',(SELECT j FROM _sim),'datos_tras_reversion',${DATOS}=(SELECT datos FROM _ensayo_antes),'reversion_exacta',${HUELLA}=(SELECT huella FROM _ensayo_antes)); END $$;
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [m, r, a, s] = process.argv.slice(2);
  if (!m || !r || !a) { console.error('Uso: node scripts/generar-ensayo.mjs <migración> <reversión> <aserciones.sql> [simulación.sql]'); process.exit(2); }
  process.stdout.write(generarEnsayo({ migracion: readFileSync(m, 'utf8'), reversion: readFileSync(r, 'utf8'),
    asercionesSql: readFileSync(a, 'utf8'), simulacion: s ? readFileSync(s, 'utf8') : '' }));
}
