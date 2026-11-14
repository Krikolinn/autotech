// Piezas comunes de las E2E de staging (marketplace y Delivery): candados de staging, cliente administrativo con la
// service role (solo para preparar y limpiar), identidades temporales auditadas y limpieza en capas.
// Nunca imprime contraseñas, JWT, claves ni respuestas del servidor: solo códigos y textos fijos.
import { randomUUID, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

export const REF = 'xoucakowjzuqaybawgoy';
const PRODUCCION = 'uiizllxjrsstefjesmny';
const LIMPIEZA_SQL = fileURLToPath(new URL('../supabase/staging/e2e_limpieza.sql', import.meta.url));

// El motivo es siempre un texto fijo del script: nunca datos del servidor, de la sesión ni personales.
export class Comprobacion extends Error {}
export const exigir = (valor, motivo = 'comprobación') => { if (!valor) throw new Comprobacion(motivo); };

export const psqlStaging = (env, args) => {
  exigir(env.STAGING_DB_URL?.includes(REF) && !env.STAGING_DB_URL.includes(PRODUCCION));
  // La conexión viaja por variables de libpq, nunca como argumento visible en ps.
  const u = new URL(env.STAGING_DB_URL);
  const pg = { PGHOST: u.hostname, PGPORT: u.port || '5432', PGDATABASE: decodeURIComponent(u.pathname.slice(1)) || 'postgres',
    PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password),
    ...(u.searchParams.get('sslmode') ? { PGSSLMODE: u.searchParams.get('sslmode') } : {}) };
  return promisify(execFile)(`${env.PG_BIN || '/usr/lib/postgresql/18/bin'}/psql`,
    ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', ...args], { env: { ...process.env, ...pg } });
};
// Limpieza privilegiada, acotada a identidades E2E, idempotente y con verificación de invariantes.
export const limpiarStaging = async env => { await psqlStaging(env, ['-f', LIMPIEZA_SQL]); return true; };

/** Valida URL, clave anon y service role de STAGING; lanza Comprobacion si algo no es de staging. */
export function validarConfiguracion(env) {
  const url = new URL(env.E2E_SUPABASE_URL || `https://${REF}.supabase.co`);
  exigir(!url.href.includes(PRODUCCION) && url.origin === `https://${REF}.supabase.co` && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password);
  exigir(env.E2E_SUPABASE_ANON_KEY);
  const key = env.E2E_SUPABASE_ANON_KEY;
  if (key.includes('.')) {
    const partes = key.split('.');
    exigir(partes.length === 3);
    const payload = JSON.parse(Buffer.from(partes[1], 'base64url').toString());
    exigir(payload.ref === REF && payload.role === 'anon');
  } else {
    exigir(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key));
  }
  const servicio = env.E2E_SERVICE_ROLE_KEY;
  exigir(servicio);
  if (servicio.startsWith('sb_secret_')) exigir(/^sb_secret_[A-Za-z0-9_-]+$/.test(servicio));
  else {
    const partes = servicio.split('.'); exigir(partes.length === 3);
    const payload = JSON.parse(Buffer.from(partes[1], 'base64url').toString());
    exigir(payload.ref === REF && payload.role === 'service_role');
  }
  return url;
}

/**
 * Cliente administrativo y ciclo de vida de identidades temporales. `identidades` y `sesiones` los comparte el
 * llamador: lo que se crea aquí se limpia aquí, aunque la prueba falle o se interrumpa.
 */
export function crearAdministracion({ url, env, fetch, salida, limpiarBD, identidades, sesiones }) {
  async function servicio(ruta, method = 'GET', body) {
    const res = await fetch(`${url.origin}${ruta}`, { method, signal: AbortSignal.timeout(30000),
      headers: { apikey: env.E2E_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.E2E_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json', 'Accept-Profile': 'public', 'Content-Profile': 'public',
        Prefer: 'resolution=merge-duplicates,return=representation' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!res.ok) {
      const datos = await res.json().catch(() => ({}));
      const codigo = typeof datos?.code === 'string' &&
        /^[A-Za-z0-9_]{3,32}$/.test(datos.code)
        ? datos.code : 'sin-codigo';
      const recurso = ruta.split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id');
      salida(`ADMIN ${method} ${recurso} HTTP ${res.status} codigo ${codigo}`);
      throw new Error('Fallo en solicitud administrativa');
    }
    return res.json().catch(() => null);
  }
  const auditoria = accion => servicio('/rest/v1/auditoria_administrativa', 'POST', {
    accion, actor_id: null, detalle: { origen: 'e2e automatizada ejecutada por el dueño',
      identidades: Object.values(identidades).map(x => x.id) } });
  /** Crea la cuenta (correo y contraseña aleatorios solo en memoria) y su perfil. */
  async function crearIdentidad(rol, perfil) {
    const email = `autotech-e2e-${rol}-${randomUUID()}@example.com`, password = randomBytes(32).toString('base64url');
    const creado = await servicio('/auth/v1/admin/users', 'POST', { email, password, email_confirm: true });
    exigir(creado?.id); identidades[rol] = { id: creado.id, email, password };
    await servicio('/rest/v1/profiles?on_conflict=id', 'POST', { id: creado.id, email, rol: perfil });
    return creado.id;
  }
  // Capas: 1) revoca refresh tokens; 2) impide nuevos inicios de sesión; 3) SQL que quita roles, membresías,
  // permisos y disponibilidad, desactiva la cuenta (PostgREST rechaza JWT aún vigentes) y verifica invariantes.
  // Cada capa se intenta aunque falle la anterior; la SQL también cubre identidades de ejecuciones previas.
  async function limpiar() {
    let ok = true;
    const intentar = async (nombre, fn) => { try { await fn(); } catch { ok = false; salida(`FALLA limpieza: ${nombre}`); } };
    for (const [rol, { id }] of Object.entries(identidades)) {
      if (sesiones[rol]?.access_token) await intentar(`cerrar sesiones ${rol}`, async () => {
        const res = await fetch(`${url.origin}/auth/v1/logout?scope=global`, { method: 'POST', signal: AbortSignal.timeout(30000),
          headers: { apikey: env.E2E_SUPABASE_ANON_KEY, Authorization: `Bearer ${sesiones[rol].access_token}` } });
        exigir(res.ok || res.status === 401 || res.status === 403);
      });
      await intentar(`bloqueo ${rol}`, () => servicio(`/auth/v1/admin/users/${id}`, 'PUT', { ban_duration: '876000h' }));
    }
    await intentar('base de datos (supabase/staging/e2e_limpieza.sql)', async () => exigir(await limpiarBD()));
    if (ok) salida('LIMPIEZA OK');
    return ok;
  }
  return { servicio, auditoria, crearIdentidad, limpiar };
}
