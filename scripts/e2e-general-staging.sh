#!/usr/bin/env bash
# E2E general del marketplace en STAGING con las 4 cuentas de prueba (cliente, tienda, tienda2, prestador).
# Pide correo y contraseña de cada una sin eco; no los guarda ni los imprime. La clave anónima es pública.
# Uso: bash scripts/e2e-general-staging.sh
set +x
set -euo pipefail
trap 'unset E2E_CLIENTE_EMAIL E2E_CLIENTE_PASSWORD E2E_TIENDA_EMAIL E2E_TIENDA_PASSWORD E2E_TIENDA2_EMAIL E2E_TIENDA2_PASSWORD E2E_PRESTADOR_EMAIL E2E_PRESTADOR_PASSWORD' EXIT
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"
export E2E_SUPABASE_URL=https://xoucakowjzuqaybawgoy.supabase.co
export E2E_SUPABASE_ANON_KEY="$(grep -o 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*' scripts/e2e-delivery-staging.sh | head -1)"
for ROL in CLIENTE TIENDA TIENDA2 PRESTADOR; do
  printf 'Correo de %s: ' "$ROL" >&2; IFS= read -rs "E2E_${ROL}_EMAIL"; printf '\n' >&2
  printf 'Contraseña de %s: ' "$ROL" >&2; IFS= read -rs "E2E_${ROL}_PASSWORD"; printf '\n' >&2
  export "E2E_${ROL}_EMAIL" "E2E_${ROL}_PASSWORD"
done
node scripts/e2e-staging.mjs
