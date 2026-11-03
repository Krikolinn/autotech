/* ============================================
   AUTOTECH PRO — tests/helpers/postgres-local.mjs
   Postgres efímero para probar migraciones y RPC reales.
   ============================================
   Levanta un clúster desechable (initdb + pg_ctl) en un directorio temporal y un
   puerto TCP libre de 127.0.0.1, aplica el entorno mínimo de Supabase y las
   migraciones, y expone helpers para ejecutar SQL como superusuario, como
   `anon` o como un usuario autenticado (claim sub, igual que PostgREST).
   Si no hay binarios de PostgreSQL, `buscarBinarios()` devuelve null y las
   pruebas se marcan como omitidas (nunca como aprobadas).
   ============================================ */

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/** Directorio con initdb, pg_ctl y psql: AUTOTECH_PG_BIN, /usr/lib/postgresql/<ver>/bin o el PATH. */
export function buscarBinarios() {
  const candidatos = [];
  if (process.env.AUTOTECH_PG_BIN) candidatos.push(process.env.AUTOTECH_PG_BIN);
  const raizDebian = '/usr/lib/postgresql';
  if (fs.existsSync(raizDebian)) {
    for (const version of fs.readdirSync(raizDebian).sort((a, b) => Number(b) - Number(a))) {
      candidatos.push(path.join(raizDebian, version, 'bin'));
    }
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) candidatos.push(dir);
  return candidatos.find((dir) => ['initdb', 'pg_ctl', 'psql'].every((b) => fs.existsSync(path.join(dir, b)))) ?? null;
}

function puertoLibre() {
  return new Promise((resolve, reject) => {
    const servidor = net.createServer();
    servidor.unref();
    servidor.on('error', reject);
    servidor.listen(0, '127.0.0.1', () => {
      const { port } = servidor.address();
      servidor.close(() => resolve(port));
    });
  });
}

/** Error de PostgreSQL leído de la salida de psql: { codigo, detalle, sqlstate?, mensaje }. */
function interpretarError(stderr) {
  const mensaje = /ERROR:\s+(.+)/.exec(stderr)?.[1]?.trim() ?? stderr.trim();
  const detalleTexto = /DETAIL:\s+(.+)/.exec(stderr)?.[1]?.trim();
  let detalle = null;
  if (detalleTexto) {
    try { detalle = JSON.parse(detalleTexto); } catch { detalle = detalleTexto; }
  }
  return { codigo: mensaje, detalle, mensaje: stderr.trim() };
}

/** Bloque SQL que fija rol y claim dentro de la transacción, como hace PostgREST. */
function prefijoSesion({ rol, usuario }) {
  if (!rol) return '';
  const claim = usuario ? `SET LOCAL request.jwt.claim.sub = '${usuario}';` : '';
  return `SET LOCAL ROLE ${rol};\n${claim}\n`;
}

export async function crearPostgresLocal({ binarios, archivos }) {
  const directorio = fs.mkdtempSync(path.join(os.tmpdir(), 'autotech-pg-'));
  const datos = path.join(directorio, 'datos');
  const puerto = await puertoLibre();
  const bin = (nombre) => path.join(binarios, nombre);

  execFileSync(bin('initdb'), ['-D', datos, '-U', 'postgres', '-A', 'trust', '--no-sync', '-E', 'UTF8'], { stdio: 'pipe' });
  execFileSync(bin('pg_ctl'), [
    '-D', datos, '-l', path.join(directorio, 'postgres.log'), '-w',
    '-o', `-p ${puerto} -c listen_addresses=127.0.0.1 -k "" -c fsync=off -c max_connections=50`,
    'start',
  ], { stdio: 'pipe' });

  const argsBase = ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(puerto), '-U', 'postgres', '-d', 'postgres'];

  /** Ejecuta SQL de forma síncrona. Devuelve { ok, salida } o { ok: false, ...error }. */
  function ejecutar(sql, sesion = {}) {
    const envoltura = sesion.rol ? `BEGIN;\n${prefijoSesion(sesion)}${sql}\nCOMMIT;` : sql;
    try {
      const salida = execFileSync(bin('psql'), argsBase, { input: envoltura, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
      return { ok: true, salida: salida.trim() };
    } catch (err) {
      return { ok: false, ...interpretarError(String(err.stderr || err.message)) };
    }
  }

  /** Igual que ejecutar() pero en un proceso asíncrono, para probar concurrencia. */
  function ejecutarAsync(sql, sesion = {}) {
    const envoltura = sesion.rol ? `BEGIN;\n${prefijoSesion(sesion)}${sql}\nCOMMIT;` : sql;
    return new Promise((resolve) => {
      const proceso = spawn(bin('psql'), argsBase, { stdio: ['pipe', 'pipe', 'pipe'] });
      let salida = '';
      let errores = '';
      proceso.stdout.on('data', (d) => { salida += d; });
      proceso.stderr.on('data', (d) => { errores += d; });
      proceso.on('close', (codigo) => {
        resolve(codigo === 0 ? { ok: true, salida: salida.trim() } : { ok: false, ...interpretarError(errores) });
      });
      proceso.stdin.end(envoltura);
    });
  }

  /** Valor escalar de una consulta como superusuario. */
  function valor(sql) {
    const r = ejecutar(sql);
    if (!r.ok) throw new Error(`SQL falló: ${r.mensaje}\n${sql}`);
    return r.salida;
  }

  for (const archivo of archivos) {
    const r = ejecutar(fs.readFileSync(archivo, 'utf8'));
    if (!r.ok) throw new Error(`No se pudo aplicar ${archivo}: ${r.mensaje}`);
  }

  function detener() {
    try {
      execFileSync(bin('pg_ctl'), ['-D', datos, '-m', 'immediate', 'stop'], { stdio: 'pipe' });
    } finally {
      fs.rmSync(directorio, { recursive: true, force: true });
    }
  }

  return { ejecutar, ejecutarAsync, valor, detener, puerto };
}
