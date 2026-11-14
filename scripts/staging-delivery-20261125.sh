#!/usr/bin/env bash
# Ejecutar: bash scripts/staging-delivery-20261125.sh   (SOLO STAGING; requiere autorización del dueño)
# Fases: 1 preflight de solo lectura · 2 respaldo en respaldos/ · 3 limpieza E2E · 4 migración 20261125 · 5 verificación.
# Se detiene en el primer fallo. Delivery permanece APAGADO durante todo el proceso. La E2E se ejecuta aparte.
set +x
set -euo pipefail
trap 'pg_entorno_limpiar; unset STAGING_DB_URL' EXIT
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"
BIN="${PG_BIN:-/usr/lib/postgresql/18/bin}"
printf 'STAGING_DB_URL: ' >&2
IFS= read -rs STAGING_DB_URL
printf '\n' >&2
case "$STAGING_DB_URL" in
  *uiizllxjrsstefjesmny*) echo 'ALTO: conexión de producción.' >&2; exit 2 ;;
  *xoucakowjzuqaybawgoy*) ;;
  *) echo 'ALTO: la conexión no identifica staging.' >&2; exit 2 ;;
esac
source "$RAIZ/scripts/pg-entorno.sh"
pg_entorno_desde_url || { echo 'ALTO: cadena de conexión inválida.' >&2; exit 2; }
psql_staging() { "$BIN/psql" -X -qAt -v ON_ERROR_STOP=1 "$@"; }

echo '== 1. Preflight (solo lectura)'
psql_staging <<'SQL'
BEGIN READ ONLY;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.refaccionarias WHERE id IN (1,2) AND nombre_comercial LIKE 'DEMO · % Staging')<>2 THEN RAISE EXCEPTION 'ALTO: no es staging'; END IF;
 IF to_regclass('public.delivery_tarifas') IS NULL THEN RAISE EXCEPTION 'ALTO: falta Delivery v2'; END IF;
 IF (SELECT habilitado FROM privado.ajustes_delivery) THEN RAISE EXCEPTION 'ALTO: Delivery está encendido'; END IF;
 IF has_table_privilege('authenticated','public.entregas','INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'ALTO: privilegios inesperados'; END IF;
END $$;
SELECT 'identidades E2E: '||count(*) FROM auth.users WHERE email ~ '^autotech-e2e-';
SELECT 'migración 20261125 ya aplicada: '||(to_regclass('privado.delivery_correcciones_respaldo') IS NOT NULL);
ROLLBACK;
SQL

echo '== 2. Respaldo (respaldos/, permisos 600, fuera de Git)'
umask 077
SELLO="$(date -u +%Y%m%dT%H%M%SZ)"
# Nunca sobrescribe un respaldo previo: el primero conserva el estado anterior real.
if compgen -G "respaldos/staging_pre_20261125_${SELLO}_*" >/dev/null; then echo "ALTO: ya existe un respaldo con ese sello." >&2; exit 1; fi
"$BIN/pg_dump" --no-owner --no-privileges --schema-only \
  -t 'public.repartidor*' -t public.ofertas_entrega -t public.entregas -t 'public.delivery_*' \
  -f "respaldos/staging_pre_20261125_${SELLO}_esquema.sql"
psql_staging -c "SELECT jsonb_build_object('delivery_apto',pg_get_functiondef('privado.delivery_apto(uuid)'::regprocedure),
  'privilegios',(SELECT jsonb_object_agg(r||':'||t,has_table_privilege(r,'public.'||t,'SELECT,INSERT,UPDATE,DELETE'))
   FROM unnest(ARRAY['anon','authenticated','service_role']) r, unnest(ARRAY['repartidores','ofertas_entrega','entregas','delivery_tarifas','delivery_liquidaciones']) t))" \
  > "respaldos/staging_pre_20261125_${SELLO}_funciones.json"
"$BIN/pg_dump" --no-owner --no-privileges --data-only \
  -t public.repartidores -t public.repartidor_negocios -t public.ofertas_entrega -t public.entregas \
  -t public.cuentas_estado -t public.operadores_internos -t public.personal_refaccionaria \
  -f "respaldos/staging_pre_20261125_${SELLO}_datos.sql"
ls -l respaldos/staging_pre_20261125_"${SELLO}"_*

echo '== 3. Limpieza E2E (idempotente, solo autotech-e2e-*, verifica invariantes)'
psql_staging -f supabase/staging/e2e_limpieza.sql

echo '== 4. Migración 20261125'
STAGING_DB_URL="$STAGING_DB_URL" bash scripts/aplicar-migracion-staging.sh supabase/migrations/20261125_delivery_correcciones.sql

echo '== 5. Verificación posterior'
psql_staging <<'SQL'
DO $$ BEGIN
 IF (SELECT habilitado FROM privado.ajustes_delivery) THEN RAISE EXCEPTION 'Delivery encendido'; END IF;
 IF (SELECT count(*) FROM privado.delivery_correcciones_respaldo)<>1 THEN RAISE EXCEPTION 'Falta el respaldo de delivery_apto'; END IF;
 IF (SELECT prosrc NOT LIKE '%banned_until%' OR NOT prosecdef OR NOT ('search_path=""'=ANY(proconfig)) FROM pg_proc WHERE oid='privado.delivery_apto(uuid)'::regprocedure) THEN RAISE EXCEPTION 'delivery_apto no corresponde a 20261125'; END IF;
 IF has_table_privilege('service_role','public.delivery_tarifas','SELECT') THEN RAISE EXCEPTION 'service_role conserva SELECT en delivery_tarifas'; END IF;
 IF EXISTS(SELECT 1 FROM public.repartidores r JOIN auth.users u ON u.id=r.usuario_id WHERE u.email ~ '^autotech-e2e-' AND (r.disponible OR r.estado<>'suspendido')) THEN RAISE EXCEPTION 'Repartidor E2E operativo'; END IF;
 IF EXISTS(SELECT 1 FROM public.repartidores r JOIN auth.users u ON u.id=r.usuario_id WHERE u.email ~ '^autotech-e2e-' AND privado.delivery_apto(r.usuario_id)) THEN RAISE EXCEPTION 'Repartidor E2E todavía apto'; END IF;
END $$;
SELECT 'Verificación posterior OK; Delivery apagado.';
SQL
