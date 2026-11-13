// Fase 6: compuerta de secretos para archivos versionados. Falla si encuentra claves privadas, claves secretas de
// Supabase, JWT con rol distinto de «anon», cadenas de conexión con contraseña o secretos de webhook. Las claves
// públicas anon son legítimas en el frontend y se permiten. Nunca imprime el valor encontrado: solo archivo y línea.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const REGLAS = [
  ['clave privada', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['clave secreta de Supabase', /\bsb_secret_[A-Za-z0-9_-]{10,}/],
  ['cadena de conexión con contraseña', /postgres(?:ql)?:\/\/[^\s:@/'"`]+:[^\s@'"`$<{]{4,}@/],
  ['secreto de webhook', /\bwhsec_[A-Za-z0-9+/=]{16,}/],
  ['clave de API de Resend', /\bre_[A-Za-z0-9]{20,}/],
];
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g;

/** @returns {Array<{archivo:string, linea:number, motivo:string}>} */
export function escanear(archivos, leer = f => readFileSync(f, 'utf8')) {
  const hallazgos = [];
  for (const archivo of archivos) {
    let texto; try { texto = leer(archivo); } catch { continue; }
    if (texto.includes('\u0000')) continue; // binario
    texto.split('\n').forEach((linea, i) => {
      for (const [motivo, regla] of REGLAS) if (regla.test(linea)) hallazgos.push({ archivo, linea: i + 1, motivo });
      for (const m of linea.matchAll(JWT)) {
        let rol;
        try { rol = JSON.parse(Buffer.from(m[1], 'base64url').toString()).role; } catch { rol = 'ilegible'; }
        if (rol !== 'anon') hallazgos.push({ archivo, linea: i + 1, motivo: `JWT con rol ${rol}` });
      }
    });
  }
  return hallazgos;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const archivos = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
    .filter(f => !f.startsWith('tests/') || !f.endsWith('escanear-secretos.test.mjs'));
  const hallazgos = escanear(archivos);
  for (const h of hallazgos) console.log(`SECRETO ${h.archivo}:${h.linea} (${h.motivo})`);
  console.log(hallazgos.length ? `${hallazgos.length} posibles secretos` : 'Sin secretos en archivos versionados');
  process.exitCode = hallazgos.length ? 1 : 0;
}
