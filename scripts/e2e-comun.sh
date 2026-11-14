# Funciones comunes de las E2E de staging (se carga con `source`; no se ejecuta sola).
# Candados de staging, lectura oculta de credenciales y limpieza garantizada al salir (éxito, fallo o Ctrl+C):
# limpieza idempotente de identidades E2E con verificación de invariantes, Delivery APAGADO y credenciales borradas.
E2E_RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="${PG_BIN:-/usr/lib/postgresql/18/bin}"
export E2E_SUPABASE_URL=https://xoucakowjzuqaybawgoy.supabase.co
export E2E_SUPABASE_ANON_KEY="${E2E_SUPABASE_ANON_KEY:-eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhvdWNha293anp1cWF5YmF3Z295Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5MzI0MTYsImV4cCI6MjEwOTUwODQxNn0.qFGSfTob3HAMXgwZVpbTC_u_iconzzRDkAaEWihVovI}"

e2e_apagar_y_limpiar() {
  local codigo=$?
  if [[ -n "${STAGING_DB_URL:-}" && "$STAGING_DB_URL" == *xoucakowjzuqaybawgoy* && "$STAGING_DB_URL" != *uiizllxjrsstefjesmny* ]]; then
    if "$BIN/psql" "$STAGING_DB_URL" -X -qAt -v ON_ERROR_STOP=1 -f "$E2E_RAIZ/supabase/staging/e2e_limpieza.sql"; then
      echo 'Limpieza E2E verificada en staging.'
    else
      echo 'AVISO: la limpieza E2E no verificó sus invariantes; revisa el mensaje anterior.' >&2
      [[ $codigo -eq 0 ]] && codigo=1
    fi
    # Respaldo independiente por si la limpieza falló antes de apagar.
    if "$BIN/psql" "$STAGING_DB_URL" -X -qAt -v ON_ERROR_STOP=1 -c "UPDATE privado.ajustes_delivery SET habilitado=false" >/dev/null; then
      echo 'Delivery APAGADO de nuevo en staging.'
    else
      echo 'AVISO: no se pudo apagar Delivery en staging; ejecútalo a mano.' >&2
      [[ $codigo -eq 0 ]] && codigo=1
    fi
  fi
  unset STAGING_DB_URL E2E_SERVICE_ROLE_KEY E2E_SUPABASE_URL E2E_SUPABASE_ANON_KEY
  exit "$codigo"
}

e2e_leer_conexion() {
  printf 'STAGING_DB_URL: ' >&2
  IFS= read -rs STAGING_DB_URL
  printf '\n' >&2
  export STAGING_DB_URL
  case "$STAGING_DB_URL" in
    *uiizllxjrsstefjesmny*) echo 'ALTO: conexión de producción.' >&2; exit 2 ;;
    *xoucakowjzuqaybawgoy*) ;;
    *) echo 'ALTO: la conexión no identifica staging.' >&2; exit 2 ;;
  esac
}

e2e_leer_service_role() {
  printf 'E2E_SERVICE_ROLE_KEY de staging: ' >&2
  IFS= read -rs E2E_SERVICE_ROLE_KEY
  printf '\n' >&2
  export E2E_SERVICE_ROLE_KEY
}

psql_staging() {
  "$BIN/psql" "$STAGING_DB_URL" -X -qAt -v ON_ERROR_STOP=1 "$@"
}

trap e2e_apagar_y_limpiar EXIT
trap 'exit 130' INT TERM
cd "$E2E_RAIZ"
