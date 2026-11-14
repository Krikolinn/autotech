# Convierte STAGING_DB_URL en variables de libpq (PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD, PGSSLMODE) para que
# psql y pg_dump no reciban la cadena con contraseña como argumento (visible en ps y /proc/<pid>/cmdline para
# cualquier usuario local). El entorno de un proceso solo lo lee su propio usuario. Se carga con `source`.
pg_entorno_desde_url() {
  local salida
  salida="$(node -e '
    const u = new URL(process.env.STAGING_DB_URL);
    const q = s => "\x27" + String(s).replace(/\x27/g, "\x27\\\x27\x27") + "\x27";
    const v = { PGHOST: u.hostname, PGPORT: u.port || "5432", PGDATABASE: decodeURIComponent(u.pathname.slice(1)) || "postgres",
      PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password) };
    if (u.searchParams.get("sslmode")) v.PGSSLMODE = u.searchParams.get("sslmode");
    for (const [k, x] of Object.entries(v)) console.log(`export ${k}=${q(x)}`);')" || return 1
  eval "$salida"
}
pg_entorno_limpiar() { unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGSSLMODE; }
