#!/usr/bin/env bash
# Ejecutar: bash scripts/e2e-delivery-staging.sh
# Pide la conexión de staging y la service role de staging sin eco; la clave anónima es pública.
set +x
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/e2e-comun.sh"
e2e_leer_conexion
if [[ "$(psql_staging -c "SELECT to_regclass('public.delivery_tarifas') IS NOT NULL")" == t ]]; then
  echo 'Delivery v2 ya aplicado; se omite migración.'
elif [[ "${E2E_SIN_MIGRAR:-}" == 1 ]]; then
  # El orquestador nunca aplica migraciones: requieren aprobación explícita.
  echo 'ALTO: falta Delivery v2 en staging y este modo no aplica migraciones.' >&2; exit 2
else
  bash scripts/aplicar-migracion-staging.sh supabase/migrations/20261124_delivery_comercial.sql
fi
# Candado y actualización en la misma transacción; no atribuir la operación a un usuario.
psql_staging <<'SQL'
BEGIN;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.refaccionarias WHERE id IN (1,2)
      AND nombre_comercial LIKE 'DEMO · % Staging') <> 2 THEN
    RAISE EXCEPTION 'Faltan negocios DEMO de staging';
  END IF;
END $$;
UPDATE privado.ajustes_delivery SET habilitado=true;
COMMIT;
SQL
e2e_leer_service_role
node scripts/e2e-delivery-staging.mjs
