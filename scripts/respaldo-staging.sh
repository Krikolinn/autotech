#!/usr/bin/env bash
# Respaldo recuperable de AutoTech STAGING antes de migrar. Solo lectura sobre staging.
# 1) pg_dump completo (formato custom) en respaldos/ con permisos 600, fuera de Git; nunca sobrescribe.
# 2) Verificación: lo restaura en un Postgres efímero LOCAL y guarda el conteo de filas por tabla (.conteos.json).
# Uso: bash scripts/respaldo-staging.sh   (pide la conexión sin eco; no la guarda ni la imprime)
#      bash scripts/staging-orquestador.sh respaldo <etiqueta>   (credenciales cifradas; etiqueta p. ej. pre_20261203)
set +x
set -euo pipefail
trap 'pg_entorno_limpiar; unset STAGING_DB_URL' EXIT
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"
BIN="${PG_BIN:-/usr/lib/postgresql/18/bin}"
source "$RAIZ/scripts/pg-entorno.sh"
ETIQUETA="${RESPALDO_ETIQUETA:-pre_20261125}"
[[ "$ETIQUETA" =~ ^[a-z0-9_]{3,40}$ ]] || { echo 'ALTO: etiqueta de respaldo inválida.' >&2; exit 2; }
if [[ -z "${STAGING_DB_URL:-}" ]]; then
  printf 'STAGING_DB_URL: ' >&2
  IFS= read -rs STAGING_DB_URL
  printf '\n' >&2
fi
case "$STAGING_DB_URL" in
  *uiizllxjrsstefjesmny*) echo 'ALTO: conexión de producción.' >&2; exit 2 ;;
  *xoucakowjzuqaybawgoy*) ;;
  *) echo 'ALTO: la conexión no identifica staging.' >&2; exit 2 ;;
esac
pg_entorno_desde_url || { echo 'ALTO: cadena de conexión inválida.' >&2; exit 2; }
[ "$("$BIN/psql" -X -qAt -c "SELECT count(*) FROM public.refaccionarias WHERE id IN (1,2) AND nombre_comercial LIKE 'DEMO · % Staging'")" = 2 ] \
  || { echo 'ALTO: la base no tiene los negocios DEMO de staging.' >&2; exit 2; }
umask 077
SELLO="$(date -u +%Y%m%dT%H%M%SZ)"
DESTINO="respaldos/staging_${ETIQUETA}_${SELLO}.dump"
[ -e "$DESTINO" ] && { echo 'ALTO: ya existe un respaldo con ese sello.' >&2; exit 1; }
echo "== 1. pg_dump completo de staging"
"$BIN/pg_dump" -Fc --no-owner -f "$DESTINO"
"$BIN/pg_restore" --list "$DESTINO" > /dev/null
echo "Respaldo: $DESTINO ($(stat -c %s "$DESTINO") bytes, sha256 $(sha256sum "$DESTINO" | cut -c1-16)…)"
echo "== 2. Restauración de verificación en Postgres local efímero"
mkdir -p "${XDG_CACHE_HOME:-$HOME/.cache}/autotech-pg-pruebas"
# Subshell sin las variables de libpq de staging: el Postgres local no debe heredar host, clave ni sslmode remotos.
( pg_entorno_limpiar; unset STAGING_DB_URL; TMPDIR="${XDG_CACHE_HOME:-$HOME/.cache}/autotech-pg-pruebas" node scripts/verificar-respaldo.mjs "$DESTINO" ) > "${DESTINO%.dump}.conteos.json"
node -e "const r=require('./${DESTINO%.dump}.conteos.json');console.log('Tablas restauradas:',r.tablas,'· errores de pg_restore (objetos de plataforma):',r.errores_restauracion)"
echo "Listo. Comparte la salida; los conteos se cotejan con staging en modo lectura."
