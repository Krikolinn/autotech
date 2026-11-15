#!/usr/bin/env bash
# Orquestador de E2E de AutoTech en STAGING: marketplace → Delivery, sin intervención y sin exponer credenciales.
#   bash scripts/staging-orquestador.sh
#   bash scripts/staging-orquestador.sh respaldo <etiqueta>   # solo respaldo verificado (respaldo-staging.sh), sin E2E
#   bash scripts/staging-orquestador.sh ensayo <archivo>      # ensayo transaccional que nunca confirma (validar-ensayo.mjs)
#   bash scripts/staging-orquestador.sh aplicar <migración>   # UNA migración versionada + su registro en el historial
#   bash scripts/staging-orquestador.sh cuentas-navegador crear|estado|mostrar|limpiar   # AT-QA-2 (mostrar: solo terminal)
#   bash scripts/staging-orquestador.sh qa-navegador crear|ejecutar [papel…]|estado|limpiar  # AT-QA-2 automática
#   bash scripts/staging-orquestador.sh e2e-fotos             # AT-CAT-10: seguridad de fotos de catálogo (HTTP real)
#   bash scripts/staging-orquestador.sh verificar             # sin E2E: humo anónimo + verificación final + Auth legible
# - Credenciales: se descifran en memoria desde systemd-creds (configuración única: credenciales-staging.sh guardar).
#   Llegan a los procesos por entorno, nunca por argumentos, y nunca se escriben sin cifrar.
# - Solo staging: cada pieza vuelve a validar el proyecto; producción se rechaza.
# - No aplica migraciones (E2E_SIN_MIGRAR=1). Cada E2E limpia y apaga Delivery al salir (e2e-comun.sh).
# - Se detiene tras el primer fallo crítico; la verificación final de lectura y el informe se generan siempre.
# - Informe saneado en reportes/ (fuera de Git): sin JWT, contraseñas, cadenas de conexión ni correos E2E.
set +x
set -uo pipefail
umask 077
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"
BIN="${PG_BIN:-/usr/lib/postgresql/18/bin}"
source "$RAIZ/scripts/pg-entorno.sh"
DIR="${XDG_CONFIG_HOME:-$HOME/.config}/autotech/credenciales"
SELLO="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p reportes
MODO=e2e; [[ "${1:-}" == verificar ]] && MODO=verificacion
REPORTE="reportes/staging_${MODO}_${SELLO}.md"
[[ -e "$REPORTE" ]] && { echo 'ALTO: ya existe un informe con ese sello.' >&2; exit 1; }
trap 'pg_entorno_limpiar; unset STAGING_DB_URL E2E_SERVICE_ROLE_KEY' EXIT
escribir() { printf '%s\n' "$*" >> "$REPORTE"; }

# AT-QA-2 · ejecutar: sin credenciales de base de datos ni service_role en el entorno. Empaqueta el frontend de staging,
# lo sirve solo en 127.0.0.1 y lanza el ejecutor, que descifra las cuentas temporales en su propio proceso.
if [[ "${1:-}" == qa-navegador && "${2:-}" == ejecutar ]]; then
  [[ -f "$DIR/navegador_cuentas.cred" ]] || { echo 'No hay cuentas temporales vigentes; ejecuta «qa-navegador crear».' >&2; exit 2; }
  # QA_ASESOR_IA=activo habilita el asesor IA SOLO en este paquete de prueba (validación en vivo autorizada).
  AUTOTECH_SUPABASE_URL=https://xoucakowjzuqaybawgoy.supabase.co \
  AUTOTECH_SUPABASE_ANON_KEY="$(grep -oP 'E2E_SUPABASE_ANON_KEY:-\K[^"}]+' scripts/e2e-comun.sh)" \
  AUTOTECH_ASESOR_IA="$([[ "${QA_ASESOR_IA:-}" == activo ]] && echo activo)" \
    node scripts/empaquetar.mjs --entorno staging > /dev/null || { echo 'ALTO: no se pudo empaquetar el frontend de staging.' >&2; exit 2; }
  if grep -rqF uiizllxjrsstefjesmny dist-staging; then echo 'ALTO: el paquete de staging menciona producción.' >&2; exit 2; fi
  # QA_PUERTO fija el puerto local (p. ej. 5501, origen permitido por defecto de asesor-ia); si no, uno aleatorio.
  if [[ "${QA_PUERTO:-}" =~ ^[0-9]{4,5}$ ]] && (( QA_PUERTO >= 1024 && QA_PUERTO <= 65535 )); then PUERTO="$QA_PUERTO"; else PUERTO=$((5600 + RANDOM % 300)); fi
  python3 -m http.server "$PUERTO" --bind 127.0.0.1 --directory dist-staging > /dev/null 2>&1 &
  SERVIDOR=$!
  trap 'kill "$SERVIDOR" 2>/dev/null; pg_entorno_limpiar' EXIT
  for _ in $(seq 25); do curl -fs -o /dev/null "http://127.0.0.1:$PUERTO/" 2>/dev/null && break; sleep 0.2; done
  shift 2
  env -u STAGING_DB_URL -u E2E_SERVICE_ROLE_KEY QA_FRONTEND="http://127.0.0.1:$PUERTO" \
    node scripts/qa-navegador/ejecutor.mjs "$@" < /dev/null 2>&1 | node scripts/sanear-salida.mjs
  exit "${PIPESTATUS[0]}"
fi

descifrar() { systemd-creds decrypt --user --name="autotech_$1" "$DIR/$1.cred" - 2>/dev/null; }
if ! STAGING_DB_URL="$(descifrar staging_db_url)" || ! E2E_SERVICE_ROLE_KEY="$(descifrar staging_service_role)" \
   || [[ -z "$STAGING_DB_URL" || -z "$E2E_SERVICE_ROLE_KEY" ]]; then
  echo 'ALTO: credenciales de staging ausentes o vencidas. Configúralas una vez en tu terminal:' >&2
  echo '  bash scripts/credenciales-staging.sh guardar' >&2
  exit 2
fi
case "$STAGING_DB_URL" in
  *uiizllxjrsstefjesmny*) echo 'ALTO: la credencial guardada es de producción.' >&2; exit 2 ;;
  *xoucakowjzuqaybawgoy*) ;;
  *) echo 'ALTO: la credencial guardada no identifica staging.' >&2; exit 2 ;;
esac
export STAGING_DB_URL E2E_SERVICE_ROLE_KEY E2E_SIN_MIGRAR=1
pg_entorno_desde_url || { echo 'ALTO: credencial de conexión inválida.' >&2; exit 2; }
if [[ "${1:-}" == respaldo ]]; then
  RESPALDO_ETIQUETA="${2:-}" bash scripts/respaldo-staging.sh < /dev/null 2>&1 | node scripts/sanear-salida.mjs
  exit "${PIPESTATUS[0]}"
fi
if [[ "${1:-}" == ensayo ]]; then
  ENSAYO="$(node scripts/validar-ensayo.mjs "${2:-}")" || exit 2
  echo "Ensayo $(basename "$ENSAYO") (md5 $(md5sum "$ENSAYO" | cut -c1-12)) en staging; la transacción no se confirma."
  # Sin COMMIT en el archivo: al cerrar la sesión, Postgres revierte todo aunque la excepción final no ocurriera.
  SALIDA_ENSAYO="$("$BIN/psql" -X -q -v ON_ERROR_STOP=1 -f "$ENSAYO" 2>&1 | node scripts/sanear-salida.mjs)"
  printf '%s\n' "$SALIDA_ENSAYO" | grep -E 'ENSAYO_OK|ERROR' | head -5
  [[ "$SALIDA_ENSAYO" == *ENSAYO_OK* ]] && exit 0 || exit 1
fi
if [[ "${1:-}" == aplicar ]]; then
  MIG="$(realpath --relative-to=. "${2:-}" 2>/dev/null)" || MIG=""
  [[ "$MIG" =~ ^supabase/migrations/([0-9]{8})_([a-z0-9_]+)\.sql$ ]] || { echo 'ALTO: solo una migración de supabase/migrations/.' >&2; exit 2; }
  NOMBRE="${BASH_REMATCH[2]}_${BASH_REMATCH[1]}"
  [[ "$(grep -m1 -v '^--' "$MIG")" == 'BEGIN;' && "$(tail -n1 "$MIG")" == 'COMMIT;' ]] || { echo 'ALTO: la migración debe ir envuelta en BEGIN; … COMMIT;.' >&2; exit 2; }
  [[ "$(tail -c1 "$MIG" | xxd -p)" == 0a && "$(grep -c '^COMMIT;$' "$MIG")" == 1 ]] || { echo 'ALTO: un solo COMMIT final y salto de línea al final.' >&2; exit 2; }
  YA="$("$BIN/psql" -X -qAt -v ON_ERROR_STOP=1 -v n="$NOMBRE" <<<"SELECT count(*) FROM supabase_migrations.schema_migrations WHERE name=:'n';" 2>&1)" || { echo 'ALTO: no se pudo leer el historial.' >&2; exit 1; }
  [[ "$YA" == 0 ]] || { echo "ALTO: $NOMBRE ya figura en el historial." >&2; exit 2; }
  VERSION="$(date -u +%Y%m%d%H%M%S)"
  echo "Aplicando $MIG (md5 $(md5sum "$MIG" | cut -c1-12)) como ${VERSION}_${NOMBRE}…"
  # Migración y registro en una sola transacción: el COMMIT final del archivo se sustituye por el registro + COMMIT.
  { head -n -1 "$MIG"
    printf '%s\n' "\\set contenido \`cat '$RAIZ/$MIG'\`" \
      "INSERT INTO supabase_migrations.schema_migrations(version,name,statements,created_by) VALUES(:'v',:'n',ARRAY[:'contenido'||E'\\n'],'staging-orquestador.sh');" \
      'COMMIT;'
  } | "$BIN/psql" -X -q -v ON_ERROR_STOP=1 -v v="$VERSION" -v n="$NOMBRE" -f - 2>&1 | node scripts/sanear-salida.mjs
  [[ ${PIPESTATUS[1]} == 0 ]] || { echo 'FALLA: la migración no se aplicó (transacción revertida).' >&2; exit 1; }
  REG="$("$BIN/psql" -X -qAt -v ON_ERROR_STOP=1 -v n="$NOMBRE" <<<"SELECT version||' '||md5(statements[1]) FROM supabase_migrations.schema_migrations WHERE name=:'n';")"
  [[ "$REG" == "$VERSION $(md5sum "$MIG" | cut -d' ' -f1)" ]] || { echo "FALLA: el registro del historial no coincide con el archivo." >&2; exit 1; }
  echo "OK: ${VERSION}_${NOMBRE} aplicada y registrada (md5 del historial = md5 del archivo)."
  exit 0
fi
# AT-CAT-10: E2E HTTP de fotos de catálogo con identidades y productos temporales (se limpian siempre).
if [[ "${1:-}" == e2e-fotos ]]; then
  E2E_SUPABASE_ANON_KEY="$(grep -oP 'E2E_SUPABASE_ANON_KEY:-\K[^"}]+' scripts/e2e-comun.sh)" \
    node scripts/e2e-fotos-staging.mjs "${2:-}" < /dev/null 2>&1 | node scripts/sanear-salida.mjs
  exit "${PIPESTATUS[0]}"
fi
# qa-navegador crear|estado|limpiar reutiliza cuentas-navegador (mismas cuentas, misma limpieza).
if [[ "${1:-}" == qa-navegador ]]; then
  case "${2:-}" in crear|estado|limpiar) set -- cuentas-navegador "$2" ;; *) echo 'Uso: qa-navegador crear|ejecutar [papel…]|estado|limpiar' >&2; exit 2 ;; esac
fi
if [[ "${1:-}" == cuentas-navegador ]]; then
  CRED_NAV="$DIR/navegador_cuentas.cred"
  case "${2:-}" in
    mostrar)
      # Las contraseñas temporales solo se muestran a una persona en su terminal; nunca a un proceso o un log.
      [[ -t 0 && -t 1 ]] || { echo 'ALTO: «mostrar» solo funciona en tu terminal interactiva.' >&2; exit 2; }
      [[ -f "$CRED_NAV" ]] || { echo 'No hay cuentas vigentes; ejecuta «cuentas-navegador crear».' >&2; exit 2; }
      systemd-creds decrypt --user --name=autotech_navegador_cuentas "$CRED_NAV" - 2>/dev/null \
        | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const c of JSON.parse(s))console.log(`${c.papel.padEnd(10)} ${c.correo}\n           ${c.contrasena}`)})' \
        || { echo 'ALTO: credencial vencida o ilegible; ejecuta «limpiar» y «crear».' >&2; exit 2; }
      exit 0 ;;
    crear|limpiar)
      E2E_SUPABASE_ANON_KEY="$(grep -oP 'E2E_SUPABASE_ANON_KEY:-\K[^"}]+' scripts/e2e-comun.sh)" \
        node scripts/cuentas-navegador-staging.mjs "$2" 2>&1 | node scripts/sanear-salida.mjs
      exit "${PIPESTATUS[0]}" ;;
    estado)
      "$BIN/psql" -X -qAt -v ON_ERROR_STOP=1 -c "BEGIN READ ONLY; SELECT 'identidades temporales con acceso: '||count(*) FROM auth.users u WHERE email ~ '^autotech-e2e-' AND (banned_until IS NULL OR banned_until<=now()) AND NOT EXISTS(SELECT 1 FROM public.cuentas_estado c WHERE c.usuario_id=u.id AND c.estado IN ('desactivada','anonimizada')); COMMIT;" | grep -v -E '^(BEGIN|COMMIT)$'
      [[ -f "$CRED_NAV" ]] && echo 'credencial de cuentas de navegador: presente' || echo 'credencial de cuentas de navegador: ausente'
      exit 0 ;;
    *) echo 'Uso: cuentas-navegador crear|estado|mostrar|limpiar' >&2; exit 2 ;;
  esac
fi
psql_lectura() { "$BIN/psql" -X -qAt -v ON_ERROR_STOP=1 -c "BEGIN READ ONLY; $1; COMMIT;" 2>&1 | node scripts/sanear-salida.mjs; }

escribir "# $([[ $MODO == e2e ]] && echo 'Ejecución E2E' || echo 'Verificación sin E2E') de staging · $SELLO"
escribir ""
escribir "- Proyecto: xoucakowjzuqaybawgoy (staging)"
escribir "- Commit: $(git rev-parse --short HEAD) · rama $(git rev-parse --abbrev-ref HEAD) · archivos con cambios locales: $(git status --porcelain | wc -l)"
escribir "- Estado previo (solo lectura): \`$(psql_lectura "SELECT jsonb_build_object('delivery_habilitado',(SELECT habilitado FROM privado.ajustes_delivery),'negocios_demo',(SELECT count(*) FROM public.refaccionarias WHERE id IN (1,2) AND nombre_comercial LIKE 'DEMO · % Staging'),'migraciones',(SELECT jsonb_agg(name ORDER BY version) FROM supabase_migrations.schema_migrations))" | grep -v -E '^(BEGIN|COMMIT)$')\`"
escribir ""

declare -A CODIGO
correr() {
  local nombre="$1" script="$2"
  escribir "## $nombre"; escribir '```'
  echo "== $nombre"
  # Sin terminal de entrada: si faltara una credencial, falla en vez de esperar.
  bash "scripts/$script" < /dev/null 2>&1 | node scripts/sanear-salida.mjs | tee -a "$REPORTE"
  CODIGO[$nombre]=${PIPESTATUS[0]}
  escribir '```'; escribir "Código de salida: ${CODIGO[$nombre]}"; escribir ""
}
if [[ $MODO == verificacion ]]; then
  # La clave anon es pública (está en el frontend); se toma de e2e-comun.sh para no duplicarla.
  ANON="$(grep -oP 'E2E_SUPABASE_ANON_KEY:-\K[^"}]+' scripts/e2e-comun.sh)"
  escribir "## Humo anónimo"; escribir '```'
  E2E_SUPABASE_ANON_KEY="$ANON" node scripts/humo-anonimo-staging.mjs 2>&1 | node scripts/sanear-salida.mjs | tee -a "$REPORTE"
  CODIGO['E2E Marketplace']=${PIPESTATUS[0]}; CODIGO['E2E Delivery']=0
  escribir '```'; escribir "Código de salida: ${CODIGO['E2E Marketplace']} (E2E omitidas en este modo)"; escribir ""
else
correr 'E2E Marketplace' e2e-general-staging.sh
if [[ "${CODIGO['E2E Marketplace']}" -eq 0 ]]; then
  correr 'E2E Delivery' e2e-delivery-staging.sh
else
  CODIGO['E2E Delivery']=omitida
  escribir '## E2E Delivery'; escribir 'Omitida: la E2E Marketplace falló (fallo crítico; ver arriba).'; escribir ""
fi
fi

# Verificación final independiente, solo lectura: ninguna identidad E2E conserva acceso operativo y Delivery apagado.
VERIF="$(psql_lectura "WITH ids AS (SELECT id FROM auth.users WHERE email ~ '^autotech-e2e-')
 SELECT jsonb_build_object(
  'delivery_habilitado',(SELECT count(*) FROM privado.ajustes_delivery WHERE habilitado),
  'cuentas_no_desactivadas',(SELECT count(*) FROM ids WHERE NOT EXISTS(SELECT 1 FROM public.cuentas_estado c WHERE c.usuario_id=ids.id AND c.estado IN ('desactivada','anonimizada'))),
  'cuentas_no_bloqueadas',(SELECT count(*) FROM auth.users WHERE id IN (SELECT id FROM ids) AND (banned_until IS NULL OR banned_until<=now())),
  'perfiles_privilegiados',(SELECT count(*) FROM public.profiles WHERE id IN (SELECT id FROM ids) AND rol IS DISTINCT FROM 'cliente'),
  'membresias_activas',(SELECT count(*) FROM public.personal_refaccionaria WHERE activo AND usuario_id IN (SELECT id FROM ids))+(SELECT count(*) FROM public.personal_establecimiento WHERE activo AND usuario_id IN (SELECT id FROM ids)),
  'permisos_internos_vigentes',(SELECT count(*) FROM public.operadores_internos WHERE revocado_en IS NULL AND (usuario_id IN (SELECT id FROM ids) OR otorgado_por IN (SELECT id FROM ids))),
  'repartidores_operativos',(SELECT count(*) FROM public.repartidores WHERE usuario_id IN (SELECT id FROM ids) AND (disponible OR estado<>'suspendido')),
  'ofertas_vigentes',(SELECT count(*) FROM public.ofertas_entrega WHERE estado='ofrecida' AND repartidor IN (SELECT id FROM ids)))" | grep -v -E '^(BEGIN|COMMIT)$')"
escribir "## Verificación final (solo lectura)"; escribir "\`$VERIF\`"
# Solo la línea JSON cuenta: avisos de psql u otras líneas no deben alterar ni falsear el veredicto.
LIMPIO=$(VERIF="$VERIF" node -e 'try { const j = process.env.VERIF.split("\n").filter(l => l.startsWith("{")); if (j.length !== 1) throw 0;
  const v = JSON.parse(j[0]); console.log(Object.keys(v).length === 8 && Object.values(v).every(n => Number(n) === 0) ? "si" : "no"); } catch { console.log("no"); }')
# Auth debe poder leer TODAS las cuentas: un banned_until ilegible (p. ej. 'infinity') hace fallar este listado con
# HTTP 500. Solo lectura; se registra el código HTTP, nunca datos de las cuentas.
AUTH_LEGIBLE=$(node -e 'const u=(process.env.E2E_SUPABASE_URL||"https://xoucakowjzuqaybawgoy.supabase.co").replace(/\/$/,""), k=process.env.E2E_SERVICE_ROLE_KEY;
  fetch(u+"/auth/v1/admin/users?page=1&per_page=1000",{headers:{apikey:k,Authorization:"Bearer "+k},signal:AbortSignal.timeout(30000)})
   .then(async r=>{const j=await r.json().catch(()=>null);console.log(r.ok&&Array.isArray(j?.users)?"si":"no (HTTP "+r.status+")")}).catch(()=>console.log("no (sin respuesta)"))')
escribir "- Auth lee todas las cuentas (listado administrativo sin HTTP 500): $AUTH_LEGIBLE"
if [[ "${CODIGO['E2E Marketplace']}" == 0 && "${CODIGO['E2E Delivery']}" == 0 && "$LIMPIO" == si && "$AUTH_LEGIBLE" == si ]]; then VEREDICTO='APROBADA'; SALIDA=0; else VEREDICTO='NO APROBADA'; SALIDA=1; fi
if [[ $MODO == e2e ]]; then RESUMEN="Marketplace=${CODIGO['E2E Marketplace']} · Delivery=${CODIGO['E2E Delivery']}"; else RESUMEN="Humo anónimo=${CODIGO['E2E Marketplace']} · E2E omitidas"; fi
escribir ""; escribir "**Veredicto: $VEREDICTO** · $RESUMEN · identidades E2E sin acceso operativo y Delivery apagado: $LIMPIO · Auth legible: $AUTH_LEGIBLE"
echo "== Veredicto: $VEREDICTO (informe: $REPORTE)"
exit "$SALIDA"
