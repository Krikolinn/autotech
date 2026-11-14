#!/usr/bin/env bash
# Aplica UNA migración del repositorio a AutoTech Staging. Lo ejecuta el dueño en su terminal: la cadena de conexión
# vive solo en STAGING_DB_URL y el script no la imprime.
#   read -rs STAGING_DB_URL && export STAGING_DB_URL
#   bash scripts/aplicar-migracion-staging.sh supabase/migrations/20261124_delivery_comercial.sql
# Candados: solo el proyecto de staging, solo archivos de supabase/migrations envueltos en BEGIN/COMMIT (todo o nada).
set -euo pipefail
PROD_REF=uiizllxjrsstefjesmny
STAGING_REF=xoucakowjzuqaybawgoy
BIN="${PG_BIN:-/usr/lib/postgresql/18/bin}"
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
ARCHIVO="${1:?Indica la migración, p. ej. supabase/migrations/20261124_delivery_comercial.sql}"
: "${STAGING_DB_URL:?Define STAGING_DB_URL (cadena de conexión de staging)}"

case "$STAGING_DB_URL" in *"$PROD_REF"*) echo "ALTO: la cadena apunta a producción." >&2; exit 1;; esac
case "$STAGING_DB_URL" in *"$STAGING_REF"*) ;; *) echo "ALTO: la cadena no es de autotech-staging ($STAGING_REF)." >&2; exit 1;; esac
RUTA="$(cd "$RAIZ" && realpath --relative-to=. "$ARCHIVO")"
case "$RUTA" in supabase/migrations/*.sql) ;; *) echo "ALTO: solo se aplican archivos de supabase/migrations/." >&2; exit 1;; esac
[ "$(grep -m1 -v '^--' "$RAIZ/$RUTA")" = "BEGIN;" ] && [ "$(tail -n1 "$RAIZ/$RUTA")" = "COMMIT;" ] \
  || { echo "ALTO: la migración debe empezar con BEGIN; y terminar con COMMIT;." >&2; exit 1; }

source "$RAIZ/scripts/pg-entorno.sh"
pg_entorno_desde_url || { echo "ALTO: cadena de conexión inválida." >&2; exit 1; }
psql_staging() { "$BIN/psql" -X -q -v ON_ERROR_STOP=1 "$@"; }
# Segundo candado, sobre los datos: los negocios ficticios de staging.
[ "$(psql_staging -Atc "SELECT count(*) FROM public.refaccionarias WHERE id IN (1,2) AND nombre_comercial LIKE 'DEMO · % Staging'")" = "2" ] \
  || { echo "ALTO: la base no tiene los negocios ficticios de staging." >&2; exit 1; }

echo "Aplicando $RUTA (md5 $(md5sum "$RAIZ/$RUTA" | cut -c1-12)) en staging…"
psql_staging -f "$RAIZ/$RUTA"
echo "OK: $RUTA aplicada en staging."
