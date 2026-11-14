// Filtro de salida del orquestador: elimina credenciales aunque algún proceso las imprimiera por error.
// Los secretos se leen del entorno heredado (nunca de argumentos); además se tachan patrones genéricos:
// JWT, cadenas de conexión con usuario, claves sb_secret_ y correos de identidades E2E.
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

export function sanear(linea, secretos = []) {
  let s = linea;
  for (const x of secretos) if (x && x.length >= 8) s = s.split(x).join('[REDACTADO]');
  return s
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[JWT]')
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/g, '[CONEXION]')
    .replace(/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[CLAVE]')
    .replace(/autotech-e2e-[a-z0-9]+-[0-9a-f-]{36}@example\.com/g, '[IDENTIDAD_E2E]');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.STAGING_DB_URL || '';
  // También la contraseña sola, por si apareciera fuera de la cadena completa.
  const clave = (() => { try { return decodeURIComponent(new URL(url).password); } catch { return ''; } })();
  const secretos = [url, clave, process.env.E2E_SERVICE_ROLE_KEY];
  for await (const linea of createInterface({ input: process.stdin })) process.stdout.write(sanear(linea, secretos) + '\n');
}
