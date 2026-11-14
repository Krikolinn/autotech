#!/usr/bin/env bash
# Credenciales de AutoTech STAGING cifradas con systemd-creds (clave del equipo + tu usuario), fuera del repositorio.
#   bash scripts/credenciales-staging.sh guardar   # una vez: pide la conexión y la service role sin eco
#   bash scripts/credenciales-staging.sh estado    # dice si existen y siguen vigentes; nunca muestra su contenido
#   bash scripts/credenciales-staging.sh borrar    # elimina los archivos cifrados
# Solo se aceptan credenciales de staging (xoucakowjzuqaybawgoy); las de producción se rechazan sin guardarse.
# Vigencia: 30 días (--not-after); al vencer, el orquestador se detiene y hay que volver a «guardar».
set +x
set -euo pipefail
umask 077
DIR="${XDG_CONFIG_HOME:-$HOME/.config}/autotech/credenciales"
REF=xoucakowjzuqaybawgoy PROD=uiizllxjrsstefjesmny

# Valida sin pasar el secreto por argumentos: llega por entorno al proceso de node.
valida_service_role() {
  SECRETO="$1" node -e '
    const k = process.env.SECRETO || "";
    if (/^sb_secret_[A-Za-z0-9_-]+$/.test(k)) process.exit(0);
    try { const p = JSON.parse(Buffer.from(k.split(".")[1], "base64url").toString());
      process.exit(k.split(".").length === 3 && p.ref === "'"$REF"'" && p.role === "service_role" ? 0 : 1); } catch { process.exit(1); }'
}

case "${1:-}" in
  guardar)
    mkdir -p "$DIR"; chmod 700 "$DIR"
    printf 'STAGING_DB_URL (Supabase → autotech-staging → Connect → Session pooler): ' >&2
    IFS= read -rs URL; printf '\n' >&2
    [[ "$URL" == *"$PROD"* ]] && { echo 'ALTO: conexión de producción; no se guardó nada.' >&2; exit 2; }
    [[ "$URL" == *"$REF"* && "$URL" == postgres* ]] || { echo 'ALTO: la conexión no identifica staging; no se guardó nada.' >&2; exit 2; }
    printf 'E2E_SERVICE_ROLE_KEY de staging (Settings → API Keys): ' >&2
    IFS= read -rs SR; printf '\n' >&2
    valida_service_role "$SR" || { echo 'ALTO: la clave no es una service role de staging; no se guardó nada.' >&2; exit 2; }
    printf '%s' "$URL" | systemd-creds encrypt --user --name=autotech_staging_db_url --not-after=+30d - "$DIR/staging_db_url.cred"
    printf '%s' "$SR" | systemd-creds encrypt --user --name=autotech_staging_service_role --not-after=+30d - "$DIR/staging_service_role.cred"
    unset URL SR
    chmod 600 "$DIR"/*.cred
    echo "Credenciales de staging cifradas en $DIR (vigentes 30 días)."
    ;;
  estado)
    for n in staging_db_url staging_service_role; do
      if [[ -f "$DIR/$n.cred" ]] && systemd-creds decrypt --user --name="autotech_$n" "$DIR/$n.cred" - >/dev/null 2>&1; then
        echo "$n: vigente"
      else
        echo "$n: ausente o vencida"
      fi
    done
    ;;
  borrar)
    rm -f "$DIR/staging_db_url.cred" "$DIR/staging_service_role.cred"
    echo 'Credenciales de staging eliminadas.'
    ;;
  *) echo 'Uso: bash scripts/credenciales-staging.sh guardar|estado|borrar' >&2; exit 2 ;;
esac
