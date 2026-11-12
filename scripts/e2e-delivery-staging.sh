#!/usr/bin/env bash
# Ejecutar: bash scripts/e2e-delivery-staging.sh
# Pide la conexión de staging y la service role de staging sin eco; la clave anónima es pública.
set +x
set -euo pipefail
# Al salir (éxito, fallo o Ctrl+C): limpieza idempotente de identidades E2E con verificación de invariantes,
# Delivery APAGADO en staging y credenciales borradas de la memoria del proceso.
apagar_y_limpiar() {
  local codigo=$?
  if [[ -n "${STAGING_DB_URL:-}" && "$STAGING_DB_URL" == *xoucakowjzuqaybawgoy* && "$STAGING_DB_URL" != *uiizllxjrsstefjesmny* ]]; then
    local raiz; raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
    if "${BIN:-/usr/lib/postgresql/18/bin}/psql" "$STAGING_DB_URL" -X -qAt -v ON_ERROR_STOP=1 \
        -f "$raiz/supabase/staging/e2e_limpieza.sql"; then
      echo 'Limpieza E2E verificada en staging.'
    else
      echo 'AVISO: la limpieza E2E no verificó sus invariantes; revisa el mensaje anterior.' >&2
      [[ $codigo -eq 0 ]] && codigo=1
    fi
    # Respaldo independiente por si la limpieza falló antes de apagar.
    if "${BIN:-/usr/lib/postgresql/18/bin}/psql" "$STAGING_DB_URL" -X -qAt -v ON_ERROR_STOP=1 \
        -c "UPDATE privado.ajustes_delivery SET habilitado=false" >/dev/null; then
      echo 'Delivery APAGADO de nuevo en staging.'
    else
      echo 'AVISO: no se pudo apagar Delivery en staging; ejecútalo a mano.' >&2
      [[ $codigo -eq 0 ]] && codigo=1
    fi
  fi
  unset STAGING_DB_URL E2E_SERVICE_ROLE_KEY E2E_SUPABASE_URL E2E_SUPABASE_ANON_KEY
  exit "$codigo"
}
trap apagar_y_limpiar EXIT
trap 'exit 130' INT TERM
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"
BIN="${PG_BIN:-/usr/lib/postgresql/18/bin}"
export E2E_SUPABASE_ANON_KEY="${E2E_SUPABASE_ANON_KEY:-eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhvdWNha293anp1cWF5YmF3Z295Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5MzI0MTYsImV4cCI6MjEwOTUwODQxNn0.qFGSfTob3HAMXgwZVpbTC_u_iconzzRDkAaEWihVovI}"
printf 'STAGING_DB_URL: ' >&2
IFS= read -rs STAGING_DB_URL
printf '\n' >&2
export STAGING_DB_URL
case "$STAGING_DB_URL" in
  *uiizllxjrsstefjesmny*) echo 'ALTO: conexión de producción.' >&2; exit 2 ;;
  *xoucakowjzuqaybawgoy*) ;;
  *) echo 'ALTO: la conexión no identifica staging.' >&2; exit 2 ;;
esac
psql_staging() {
  "$BIN/psql" "$STAGING_DB_URL" -X -qAt -v ON_ERROR_STOP=1 "$@"
}
if [[ "$(psql_staging -c "SELECT to_regclass('public.delivery_tarifas') IS NOT NULL")" == t ]]; then
  echo 'Delivery v2 ya aplicado; se omite migración.'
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
printf 'E2E_SERVICE_ROLE_KEY de staging: ' >&2
IFS= read -rs E2E_SERVICE_ROLE_KEY
printf '\n' >&2
export E2E_SERVICE_ROLE_KEY
export E2E_SUPABASE_URL=https://xoucakowjzuqaybawgoy.supabase.co
node scripts/e2e-delivery-staging.mjs
