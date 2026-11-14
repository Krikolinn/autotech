// AT-QA-2 · Cuentas temporales para verificar paneles en un navegador real (SOLO STAGING).
// Lo invoca scripts/staging-orquestador.sh (modo cuentas-navegador), que aporta las credenciales cifradas por entorno.
//   crear    → 3 identidades autotech-e2e-<papel>-<uuid>@example.com con permisos mínimos; correos y contraseñas
//              aleatorias se cifran con systemd-creds (12 h) y NUNCA se imprimen.
//   limpiar  → bloquea y desactiva TODAS las identidades temporales (también las de ejecuciones interrumpidas),
//              revoca sus sesiones y borra el archivo cifrado. Reintentable.
// Las contraseñas solo se ven con «mostrar», que el orquestador permite únicamente en una terminal interactiva.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { REF, validarConfiguracion, crearAdministracion, psqlStaging, limpiarStaging, exigir } from './e2e-comun.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const NOMBRE_CREDENCIAL = 'autotech_navegador_cuentas';
export const archivoCredencial = (env = process.env) =>
  path.join(env.XDG_CONFIG_HOME || path.join(env.HOME, '.config'), 'autotech', 'credenciales', 'navegador_cuentas.cred');

// Papel → perfil y vínculo mínimo (negocio y establecimiento DEMO 1 de staging).
// Sin operador: un permiso interno solo puede registrarlo quien tiene facultad de otorgarlo (superadmin vía
// admin_otorgar_permiso_interno). Este script nunca atribuye un otorgamiento a una identidad que no lo hizo.
export const PAPELES = Object.freeze([
  { rol: 'cliente', perfil: 'cliente' },
  { rol: 'tienda', perfil: 'empleado', refaccionaria: 1 },
  { rol: 'prestador', perfil: 'empleado', establecimiento: 1 },
]);

export async function crear({ env = process.env, fetch = globalThis.fetch, salida = console.log, cifrar = cifrarConSystemd } = {}) {
  const destino = archivoCredencial(env);
  if (existsSync(destino)) { salida('ALTO: ya hay cuentas de navegador vigentes; ejecuta «limpiar» primero.'); return 2; }
  const url = validarConfiguracion(env);
  const identidades = {}, sesiones = {};
  const admin = crearAdministracion({ url, env, fetch, salida, limpiarBD: () => limpiarStaging(env), identidades, sesiones });
  try {
    for (const p of PAPELES) {
      const id = await admin.crearIdentidad(p.rol, p.perfil);
      if (p.refaccionaria) await admin.servicio('/rest/v1/personal_refaccionaria', 'POST',
        { usuario_id: id, refaccionaria_id: p.refaccionaria, rol_negocio: 'admin', activo: true, creado_por: null });
      if (p.establecimiento) await admin.servicio('/rest/v1/personal_establecimiento', 'POST',
        { usuario_id: id, establecimiento_id: p.establecimiento, rol_negocio: 'admin', activo: true, creado_por: null });
    }
    await admin.servicio('/rest/v1/auditoria_administrativa', 'POST', { accion: 'qa_navegador_preparacion', actor_id: null,
      detalle: { origen: 'verificación en navegador ejecutada por el dueño (AT-QA-2)', identidades: Object.values(identidades).map((x) => x.id) } });
    cifrar(destino, JSON.stringify(PAPELES.map((p) => ({ papel: p.rol, correo: identidades[p.rol].email, contrasena: identidades[p.rol].password }))));
    salida(`Cuentas temporales creadas: ${PAPELES.map((p) => p.rol).join(', ')} (vigencia de la credencial: 12 h).`);
    salida('Para verlas, en TU terminal: bash scripts/staging-orquestador.sh cuentas-navegador mostrar');
    return 0;
  } catch {
    salida('FALLA al crear las cuentas temporales; se limpian las ya creadas.');
    await admin.limpiar();
    return 1;
  }
}

export async function limpiar({ env = process.env, salida = console.log } = {}) {
  let ok = true;
  try {
    // Revoca sesiones y refresh tokens de toda identidad temporal (privado.bloquear_acceso: baneo finito).
    await psqlStaging(env, ['-c', `SELECT count(privado.bloquear_acceso(id)) FROM auth.users
      WHERE email ~ '^autotech-e2e-(cliente|tienda|tienda2|repartidor|admin|operador|prestador)-[0-9a-f-]{36}@example\\.com$'`]);
    await limpiarStaging(env);
  } catch { ok = false; salida('FALLA limpieza en base de datos; reintenta «limpiar».'); }
  rmSync(archivoCredencial(env), { force: true });
  if (ok) salida('LIMPIEZA OK: sesiones revocadas, cuentas temporales desactivadas y bloqueadas; credencial eliminada.');
  return ok ? 0 : 1;
}

function cifrarConSystemd(destino, texto) {
  mkdirSync(path.dirname(destino), { recursive: true, mode: 0o700 });
  execFileSync('systemd-creds', ['encrypt', '--user', `--name=${NOMBRE_CREDENCIAL}`, '--not-after=+12h', '-', destino], { input: texto, stdio: ['pipe', 'ignore', 'ignore'] });
  chmodSync(destino, 0o600);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  exigir(process.env.STAGING_DB_URL?.includes(REF));
  const modo = process.argv[2];
  process.chdir(RAIZ);
  process.exitCode = modo === 'crear' ? await crear() : modo === 'limpiar' ? await limpiar() : (console.error('Uso: crear|limpiar'), 2);
}
