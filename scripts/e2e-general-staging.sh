#!/usr/bin/env bash
# E2E general del marketplace en STAGING con identidades temporales: no hay que recordar ninguna cuenta.
# Pide la conexión de staging y la service role de staging sin eco; no guarda ni imprime credenciales.
# No enciende Delivery: exige que esté apagado y lo deja apagado. Uso: bash scripts/e2e-general-staging.sh
set +x
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/e2e-comun.sh"
e2e_leer_conexion
e2e_leer_service_role
node scripts/e2e-staging.mjs
