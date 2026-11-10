#!/usr/bin/env bash
# Prepara el Supabase de STAGING con la ESTRUCTURA de producción (sin datos), datos de referencia y negocios
# ficticios. Lo ejecuta el dueño en su terminal: las cadenas de conexión (con contraseña) solo viven en sus
# variables de entorno; el script no las imprime ni las guarda.
#
#   export PROD_DB_URL='postgresql://...@...pooler.supabase.com:5432/postgres'     # proyecto uiizllxjrsstefjesmny
#   export STAGING_DB_URL='postgresql://...@...pooler.supabase.com:5432/postgres'  # proyecto xoucakowjzuqaybawgoy
#   bash scripts/preparar-staging.sh
#
# Producción solo se LEE (pg_dump --schema-only y una consulta de huella). Nunca se copian filas de producción.
set -euo pipefail

PROD_REF=uiizllxjrsstefjesmny
STAGING_REF=xoucakowjzuqaybawgoy
BIN="${PG_BIN:-/usr/lib/postgresql/18/bin}"
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"

: "${PROD_DB_URL:?Define PROD_DB_URL (cadena de conexión de producción, solo lectura de estructura)}"
: "${STAGING_DB_URL:?Define STAGING_DB_URL (cadena de conexión de staging)}"

# Candados: staging jamás puede apuntar a producción, y cada variable debe ser del proyecto esperado.
case "$STAGING_DB_URL" in *"$PROD_REF"*) echo "ALTO: STAGING_DB_URL apunta a producción." >&2; exit 1;; esac
case "$STAGING_DB_URL" in *"$STAGING_REF"*) ;; *) echo "ALTO: STAGING_DB_URL no es el proyecto autotech-staging ($STAGING_REF)." >&2; exit 1;; esac
case "$PROD_DB_URL" in *"$PROD_REF"*) ;; *) echo "ALTO: PROD_DB_URL no es el proyecto de producción ($PROD_REF)." >&2; exit 1;; esac

psql_staging() { "$BIN/psql" "$STAGING_DB_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }

TMP="$(mktemp -d)"; chmod 700 "$TMP"; trap 'rm -rf "$TMP"' EXIT

echo "1/6 Comprobando que staging está vacío…"
n="$("$BIN/psql" "$STAGING_DB_URL" -X -Atc "SELECT count(*) FROM pg_tables WHERE schemaname IN ('public','privado')")"
if [ "$n" != "0" ]; then echo "ALTO: staging ya tiene $n tablas en public/privado. No se sobrescribe." >&2; exit 1; fi

# Huella del código de las funciones (sin comentarios ni espacios). Las funciones de event triggers de la plataforma
# (rls_auto_enable, que Supabase crea en proyectos nuevos) no son de la app y no cuentan.
HUELLA="SELECT md5(string_agg(p.proname||md5(regexp_replace(regexp_replace(p.prosrc,'--[^\n]*','','g'),'\s+','','g')),'|' ORDER BY p.proname,pg_get_function_identity_arguments(p.oid)))||' '||count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND NOT EXISTS (SELECT 1 FROM pg_event_trigger g WHERE g.evtfoid=p.oid)"

echo "2/6 Copiando la estructura de producción (sin datos)…"
"$BIN/pg_dump" "$PROD_DB_URL" --schema-only --schema=public --schema=privado --no-owner \
  --file="$TMP/esquema.sql"
# Un proyecto nuevo ya trae el esquema public.
sed -i -E '/^CREATE SCHEMA public;$/d; /^COMMENT ON SCHEMA public /d' "$TMP/esquema.sql"
if grep -Eq '^(COPY|INSERT INTO) ' "$TMP/esquema.sql"; then echo "ALTO: el volcado contiene datos." >&2; exit 1; fi
# Nada que apunte a producción ni credenciales: referencia del proyecto, JWT, claves secretas o URL externas.
if grep -Eq "$PROD_REF|eyJ[A-Za-z0-9_-]{20,}|sb_secret_|sk_live_|https?://" "$TMP/esquema.sql"; then
  echo "ALTO: el volcado contiene una referencia a producción, una clave o una URL. Revisar antes de continuar." >&2; exit 1
fi

# supabase_admin es un rol reservado de Supabase: postgres no puede cambiar sus privilegios por defecto
# («permission denied to change default privileges»). Staging ya los trae de fábrica; la verificación dentro de la
# transacción exige que queden idénticos a producción. Cualquier otro rol que no sea postgres detiene el proceso.
PLATAFORMA='^ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA (public|privado) '
omitidas="$(grep -Ec "$PLATAFORMA" "$TMP/esquema.sql" || true)"
sed -i -E "/$PLATAFORMA/d" "$TMP/esquema.sql"
if grep -E '^ALTER DEFAULT PRIVILEGES' "$TMP/esquema.sql" | grep -Evq '^ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA (public|privado) '; then
  echo "ALTO: el volcado cambia privilegios por defecto de un rol que no es postgres. Revisar antes de continuar." >&2; exit 1
fi
echo "   Privilegios por defecto de supabase_admin omitidos (los administra Supabase): $omitidas"

# Huellas de producción (solo lectura) que staging debe igualar antes de confirmar la restauración. Ambos lados se
# calculan con search_path vacío (el que deja el volcado): PostgreSQL escribe tipos y expresiones de políticas con o
# sin esquema según el search_path, y sin fijarlo la misma política se vería distinta.
permisos_prod="$("$BIN/psql" "$PROD_DB_URL" -X -q -At -v ON_ERROR_STOP=1 -c "SET search_path TO ''" -f "$RAIZ/supabase/staging/huella_permisos.sql")"
funciones_prod="$("$BIN/psql" "$PROD_DB_URL" -X -q -At -v ON_ERROR_STOP=1 -c "SET search_path TO ''" -c "$HUELLA")"
{
  echo "SET LOCAL search_path TO '';"
  echo "SELECT set_config('autotech.permisos_staging', ("; cat "$RAIZ/supabase/staging/huella_permisos.sql"; echo "), true);"
  echo "SELECT set_config('autotech.funciones_staging', ($HUELLA), true);"
  cat "$RAIZ/supabase/staging/restauracion_verificacion.sql"
} > "$TMP/verificacion.sql"

echo "3/6 Extensiones…"
psql_staging -c "CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
  CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
  CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\" WITH SCHEMA extensions;
  CREATE EXTENSION IF NOT EXISTS pg_cron;"

echo "4/6 Restaurando la estructura en una sola transacción…"
# Todo o nada: previo (privilegios por defecto de postgres) + estructura + verificación de permisos y funciones.
if ! psql_staging --single-transaction -v permisos_produccion="$permisos_prod" -v funciones_produccion="$funciones_prod" \
  -f "$RAIZ/supabase/staging/restauracion_previa.sql" -f "$TMP/esquema.sql" -f "$TMP/verificacion.sql"; then
  echo "ALTO: la restauración falló y se revirtió completa; staging sigue sin tablas. Las extensiones del paso 3 se conservan y no impiden reintentar." >&2
  exit 1
fi

echo "5/6 Datos de referencia y negocios ficticios…"
psql_staging -f "$RAIZ/supabase/staging/01_referencia.sql"
psql_staging -f "$RAIZ/supabase/staging/02_negocios_ficticios.sql"

echo "6/6 Ajustes fuera del esquema (verificación de cuenta en cada petición y tareas programadas)…"
psql_staging -c "ALTER ROLE authenticator SET pgrst.db_pre_request='public.verificar_cuenta_activa';
  SELECT cron.schedule('autotech_liberar_reservas','*/5 * * * *','SELECT public.liberar_reservas_vencidas();');
  SELECT cron.schedule('autotech_mantenimiento_servicios','*/5 * * * *','SELECT public.mantenimiento_servicios();');
  NOTIFY pgrst, 'reload schema'; NOTIFY pgrst, 'reload config';"

hp="$("$BIN/psql" "$PROD_DB_URL" -X -Atc "$HUELLA")"
hs="$("$BIN/psql" "$STAGING_DB_URL" -X -Atc "$HUELLA")"
echo "Huella de funciones  producción: $hp"
echo "Huella de funciones  staging:    $hs"
[ "$hp" = "$hs" ] && echo "OK: staging tiene las mismas funciones que producción." || { echo "AVISO: las huellas difieren; revisar antes de usar staging." >&2; exit 2; }
"$BIN/psql" "$STAGING_DB_URL" -X -Atc "SELECT 'Datos staging: '||(SELECT count(*) FROM public.productos)||' productos DEMO, '||(SELECT count(*) FROM public.refaccionarias)||' refaccionarias, '||(SELECT count(*) FROM public.establecimientos_servicio)||' prestadores, '||(SELECT count(*) FROM auth.users)||' usuarios'"
