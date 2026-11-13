#!/usr/bin/env bash
# Compuerta local y de CI: secretos, service_role fuera del navegador y la suite completa (incluye reversión de la
# cadena y ensayo de restauración en Postgres efímero). Sin red ni credenciales. Uso: bash scripts/verificar.sh
set -euo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"
echo '== 1. Secretos en archivos versionados'
node scripts/escanear-secretos.mjs
echo '== 2. Ninguna credencial de servicio en el frontend'
if git ls-files -z -- '*.js' '*.html' | tr '\0' '\n' | grep -vE '^(supabase|scripts|tests|despliegue)/' \
   | xargs -r grep -lE 'service_role|SERVICE_ROLE|sb_secret_' ; then
  echo 'ALTO: referencia a credenciales de servicio en archivos del navegador.' >&2; exit 1
fi
echo 'Frontend sin credenciales de servicio'
echo '== 3. Suite completa (Postgres efímero en disco, no en tmpfs)'
export TMPDIR="${AUTOTECH_TMP:-${XDG_CACHE_HOME:-$HOME/.cache}/autotech-pg-pruebas}"
mkdir -p "$TMPDIR"
node --test --test-concurrency="${AUTOTECH_CONCURRENCIA:-2}" tests/
