// Candado de los ensayos de staging: el archivo solo puede abrir una transacción y nunca confirmarla.
// Al cerrarse la sesión de psql, Postgres revierte la transacción abierta; además el ensayo termina en una excepción.
// Se ignoran cuerpos con comillas de dólar, cadenas y comentarios, donde END o COMMIT no son sentencias.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRECTORIO = path.join(RAIZ, 'supabase', 'staging', 'ensayos');

export function sentenciasVisibles(sql) {
  return sql
    .replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
}

/** @returns {string|null} motivo del rechazo, o null si el ensayo es aceptable */
export function validarEnsayo(sql) {
  const visible = sentenciasVisibles(sql);
  if (/^\s*\\/m.test(visible)) return 'no admite metacomandos de psql';
  const sentencias = visible.split(';').map(x => x.trim()).filter(Boolean);
  if (!/^BEGIN$/i.test(sentencias[0] || '')) return 'debe empezar con BEGIN;';
  const control = sentencias.slice(1).find(x => /^(BEGIN|START|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE|PREPARE)\b/i.test(x));
  if (control) return `no puede confirmar, revertir ni abrir otra transacción (${control.split(/\s/)[0].toUpperCase()})`;
  if (!sql.includes('ENSAYO_OK')) return 'debe terminar con la excepción ENSAYO_OK';
  return null;
}

export function rutaPermitida(archivo) {
  const real = path.resolve(RAIZ, archivo);
  return path.dirname(real) === DIRECTORIO && real.endsWith('.sql') ? real : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const real = rutaPermitida(process.argv[2] || '');
  if (!real) { console.error('ALTO: el ensayo debe estar en supabase/staging/ensayos/*.sql'); process.exit(2); }
  const motivo = validarEnsayo(readFileSync(real, 'utf8'));
  if (motivo) { console.error(`ALTO: ensayo rechazado: ${motivo}`); process.exit(2); }
  console.log(real);
}
