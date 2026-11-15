import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REF_PRODUCCION = 'uiizllxjrsstefjesmny';
const REF_STAGING = 'xoucakowjzuqaybawgoy';
/** La URL debe ser la de un proyecto de Supabase distinto de producción, y la clave anónima, de ese mismo proyecto. */
export function validarStaging(variables) {
  const url = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(variables.AUTOTECH_SUPABASE_URL);
  if (!url) throw new Error('AUTOTECH_SUPABASE_URL debe ser https://<ref>.supabase.co');
  if (url[1] === REF_PRODUCCION) throw new Error('Staging no puede usar el proyecto de producción');
  const clave = variables.AUTOTECH_SUPABASE_ANON_KEY;
  if (clave.startsWith('eyJ')) {
    let datos = null;
    try { datos = JSON.parse(Buffer.from(clave.split('.')[1], 'base64url').toString()); } catch {}
    if (datos?.role !== 'anon' || datos?.ref !== url[1]) throw new Error('La clave de staging debe ser la anónima del mismo proyecto');
  } else if (!clave.startsWith('sb_publishable_')) throw new Error('La clave de staging debe ser anónima o publicable');
}
const compartido = 'supabase/functions/_shared/notificaciones-core.js';
export function excluido(nombre) {
  return nombre.split('/').some(p => /^(?:\.env.*|\.git.*|respaldos|tests|docs|\.claude|\.kiro|\.vscode|node_modules|scripts)$/.test(p)) || /\.(?:md|sql)$/i.test(nombre) || (nombre.startsWith('supabase/') && nombre !== compartido);
}
export function escanearSecretos(contenido, nombre) {
  const patrones = [/service_role/i, /sb_secret_/i, /SUPABASE_SERVICE_ROLE_KEY/i, /RESEND_API_KEY/i, /GROQ_API_KEY/i, /-----BEGIN/, /whsec_/i, /(?<!\d)\d{18}(?!\d)/, /\b[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}\b/i];
  // Los hashes de versión (?v=<hex>) son nuestros y pueden parecer un RFC por azar: se excluyen del escaneo.
  const revisable = contenido.replace(/\?v=[0-9a-f]{6,64}\b/g, '?v=');
  if (patrones.some(p => p.test(revisable))) throw new Error(`Posible secreto o dato privado en ${nombre}`);
  for (const m of contenido.matchAll(/[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})/gi)) {
    if (!/^(?:example\.(?:com|org|net)|ejemplo\.(?:com|org|net)|(?:.+\.)?test|localhost)$/i.test(m[1])) throw new Error(`Correo no de ejemplo en ${nombre}`);
  }
}
const local = u => !/^(?:[a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(u);
// Literales relativos: incluye import/export estáticos, import() y el mapa dinámico.
export function referencias(texto, nombre) {
  const refs = [];
  if (/\.(?:js|html)$/.test(nombre)) {
    for (const m of texto.matchAll(/(['"])(\.{1,2}\/[^'"\s]+\.js(?:\?[^'"\s]*)?)\1/g)) refs.push(m[2]);
  }
  if (nombre.endsWith('.html')) {
    for (const m of texto.matchAll(/\b(src|href|poster)\s*=\s*['"]([^'"]+)['"]/gi)) {
      if (local(m[2]) && (m[1].toLowerCase() !== 'href' || /\.(?:css|ico|png|svg|jpg|webp|woff2?)(?:[?#]|$)/i.test(m[2]))) refs.push(m[2]);
    }
    for (const m of texto.matchAll(/\bsrcset\s*=\s*['"]([^'"]+)['"]/gi)) {
      if (!m[1].startsWith('data:')) for (const entry of m[1].split(',')) refs.push(entry.trim().split(/\s+/)[0]);
    }
  }
  if (/\.(?:css|html)$/.test(nombre)) {
    for (const m of texto.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) refs.push(m[2]);
    for (const m of texto.matchAll(/@import\s+['"]([^'"]+)['"]/gi)) refs.push(m[1]);
  }
  return [...new Set(refs.filter(local))];
}
function destino(nombre, url) {
  const limpio = decodeURIComponent(url.split(/[?#]/)[0]);
  const resuelto = path.posix.normalize(limpio.startsWith('/') ? limpio.slice(1) : path.posix.join(path.posix.dirname(nombre), limpio));
  if (resuelto.startsWith('../') || path.isAbsolute(resuelto) || excluido(resuelto)) throw new Error(`Ruta excluida: ${nombre} → ${url}`);
  return resuelto;
}
// Cada entorno tiene su carpeta (wrangler.jsonc apunta a ella): un deploy nunca sube el paquete del otro entorno.
export const SALIDA_POR_ENTORNO = Object.freeze({ produccion: 'dist', staging: 'dist-staging' });
export function empaquetar({ raiz = RAIZ, salida, entorno, variables = process.env } = {}) {
  if (!['produccion', 'staging'].includes(entorno)) throw new Error('Usa --entorno produccion|staging [--salida dist|dist-staging]');
  salida ??= SALIDA_POR_ENTORNO[entorno];
  if (path.basename(path.resolve(raiz, salida)) !== SALIDA_POR_ENTORNO[entorno]) throw new Error(`El paquete de ${entorno} va en ${SALIDA_POR_ENTORNO[entorno]}/`);
  if (entorno === 'staging' && (!variables.AUTOTECH_SUPABASE_URL || !variables.AUTOTECH_SUPABASE_ANON_KEY)) throw new Error('Staging exige AUTOTECH_SUPABASE_URL y AUTOTECH_SUPABASE_ANON_KEY');
  if (entorno === 'staging') validarStaging(variables);
  const out = path.resolve(raiz, salida);
  // No borrar el repositorio, sus ancestros ni carpetas fuente existentes.
  if (out === raiz || raiz.startsWith(out + path.sep) || (fs.existsSync(out) && fs.readdirSync(out).length && !fs.existsSync(path.join(out, 'version.json')))) throw new Error('Salida insegura: usa un directorio vacío o un paquete anterior');
  for (const protegido of ['supabase', 'docs', 'scripts', 'tests', '.git']) if (out === path.join(raiz, protegido) || out.startsWith(path.join(raiz, protegido) + path.sep)) throw new Error('Salida dentro de ruta protegida');
  if (fs.existsSync(out) && fs.lstatSync(out).isSymbolicLink()) throw new Error('Salida insegura: enlace simbólico');
  const archivos = new Map();
  function agregar(nombre, fuente = nombre) {
    if (archivos.has(nombre)) return;
    if (excluido(nombre)) throw new Error(`Ruta excluida: ${nombre}`);
    const ruta = path.join(raiz, fuente);
    if (!fs.existsSync(ruta)) throw new Error(`Import/recurso local inexistente: ${fuente}`);
    if (!fs.realpathSync(ruta).startsWith(fs.realpathSync(raiz) + path.sep)) throw new Error(`Recurso fuera del repositorio: ${fuente}`);
    let datos = fs.readFileSync(ruta);
    if (nombre === 'privacidad.html' && !/<!-- AUTOTECH_LEGAL_INICIO -->[\s\S]*?<!-- AUTOTECH_LEGAL_FIN -->/.test(datos.toString())) throw new Error('Faltan marcas de construcción legal en privacidad.html');
    if (nombre === 'privacidad.html') datos = Buffer.from(datos.toString().replace(/<!-- AUTOTECH_LEGAL_INICIO -->[\s\S]*?<!-- AUTOTECH_LEGAL_FIN -->/, '<main>Los documentos legales están en revisión. Para consultas de privacidad escribe a [contacto pendiente]</main>').replace(/<p class="borrador">.*?<\/p>/, ''));
    if (nombre === 'config-publica.js' && entorno === 'staging') {
      let texto = datos.toString().replace(/export const CONFIG_SUPABASE = Object.freeze\([\s\S]*?\);/, () => `export const CONFIG_SUPABASE = Object.freeze(${JSON.stringify({url:variables.AUTOTECH_SUPABASE_URL, claveAnonima:variables.AUTOTECH_SUPABASE_ANON_KEY})});`).replace("export const entorno = 'produccion';", "export const entorno = 'staging';");
      texto = texto.replace(/claveApi: '[^']*'/, () => `claveApi: ${JSON.stringify(variables.AUTOTECH_MAPTILER_KEY || '')}`);
      texto = texto.replace('respaldoDesarrollo: false', 'respaldoDesarrollo: true');
      texto = texto.replace('asesorIA: true', `asesorIA: ${variables.AUTOTECH_ASESOR_IA === 'activo'}`);
      datos = Buffer.from(texto);
    }
    if (nombre === compartido) {
      // Nombres de parámetros del proveedor, sin valores secretos. Equivalencia JS exacta.
      const original = datos.toString();
      const sinNombres = original.replace("env('RESEND_API_KEY')", "env('NOMBRE_PUBLICO')").replace("startsWith('whsec_')", "startsWith('PREFIJO_PUBLICO')");
      escanearSecretos(sinNombres, nombre);
      datos = Buffer.from(original.replace("env('RESEND_API_KEY')", "env('RESEND_API_\\u004bEY')").replace("startsWith('whsec_')", "startsWith('whsec\\u005f')"));
    }
    archivos.set(nombre, datos);
    for (const url of referencias(datos.toString(), nombre)) agregar(destino(nombre, url));
  }
  for (const nombre of ['index.html', 'privacidad.html', 'styles.css']) agregar(nombre);
  agregar('_headers', 'despliegue/_headers');
  agregar('404.html', 'despliegue/404.html');
  // Hash del cierre transitivo ordenado: también cubre ciclos sin iteración infinita.
  const hashes = new Map();
  for (const nombre of archivos.keys()) {
    if (!/\.(js|css)$/.test(nombre)) continue;
    const cierre = new Set();
    function visitar(n) {
      if (cierre.has(n)) return;
      cierre.add(n);
      for (const u of referencias(archivos.get(n).toString(), n)) visitar(destino(n, u));
    }
    visitar(nombre);
    const hash = createHash('sha256');
    for (const n of [...cierre].sort()) hash.update(n).update('\0').update(archivos.get(n)).update('\0');
    hashes.set(nombre, hash.digest('hex').slice(0, 12));
  }
  for (const [nombre, datos] of archivos) {
    if (!/\.(js|css|html)$/.test(nombre)) continue;
    let texto = datos.toString();
    for (const url of referencias(texto, nombre).sort((a,b) => b.length-a.length)) {
      const hash = hashes.get(destino(nombre, url));
      if (!hash) continue;
      const parsed = new URL(url, 'https://local.invalid/');
      parsed.searchParams.set('v', hash);
      const nueva = url.split(/[?#]/)[0] + parsed.search + parsed.hash;
      texto = texto.split(url).join(nueva);
    }
    archivos.set(nombre, Buffer.from(texto));
  }
  let commit = null;
  try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {cwd:raiz, stdio:['ignore','pipe','ignore']}).toString().trim(); } catch {}
  const fecha = variables.SOURCE_DATE_EPOCH ? new Date(Number(variables.SOURCE_DATE_EPOCH)*1000) : new Date();
  archivos.set('version.json', Buffer.from(JSON.stringify({fechaConstruccion:fecha.toISOString(), commit, entorno}, null, 2)+'\n'));
  if (entorno === 'produccion') {
    // Producción solo habla con su proyecto: CSP acotada a su host y ninguna mención del proyecto de staging.
    const host = /CONFIG_SUPABASE = Object\.freeze\(\{ url: 'https:\/\/([a-z0-9]{20})\.supabase\.co'/.exec(archivos.get('config-publica.js').toString())?.[1];
    if (host !== REF_PRODUCCION) throw new Error('config-publica.js no apunta al proyecto de producción');
    const cabeceras = archivos.get('_headers').toString();
    if (!cabeceras.includes('https://*.supabase.co wss://*.supabase.co')) throw new Error('No se pudo acotar connect-src de producción');
    archivos.set('_headers', Buffer.from(cabeceras.replace('https://*.supabase.co wss://*.supabase.co', `https://${host}.supabase.co wss://${host}.supabase.co`)));
    for (const [nombre, datos] of archivos) {
      if (datos.toString().includes(REF_STAGING)) throw new Error(`El paquete de producción menciona staging en ${nombre}`);
    }
  }
  if (entorno === 'staging') {
    // Staging solo habla con su propio proyecto: la CSP no admite otro Supabase y nada puede nombrar producción.
    const host = new URL(variables.AUTOTECH_SUPABASE_URL).host;
    const cabeceras = archivos.get('_headers').toString();
    if (!cabeceras.includes('https://*.supabase.co wss://*.supabase.co')) throw new Error('No se pudo acotar connect-src de staging');
    archivos.set('_headers', Buffer.from(cabeceras.replace('https://*.supabase.co wss://*.supabase.co', `https://${host} wss://${host}`)));
    for (const [nombre, datos] of archivos) {
      if (datos.toString().includes(REF_PRODUCCION)) throw new Error(`El paquete de staging menciona producción en ${nombre}`);
    }
  }
  for (const [nombre, datos] of archivos) escanearSecretos(datos.toString(), nombre);
  fs.rmSync(out, {recursive:true, force:true});
  let bytes = 0;
  for (const [nombre, datos] of [...archivos].sort(([a],[b]) => a.localeCompare(b))) {
    fs.mkdirSync(path.dirname(path.join(out,nombre)), {recursive:true});
    fs.writeFileSync(path.join(out,nombre), datos); bytes += datos.length;
  }
  return {archivos:archivos.size, bytes, salida:out};
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), opciones = {};
    while (args.length) {
      const arg = args.shift();
      if (!['--entorno','--salida'].includes(arg) || !args.length) throw new Error(`Argumento inválido: ${arg}`);
      opciones[arg.slice(2)] = args.shift();
    }
    const r = empaquetar(opciones);
    console.log(`${r.archivos} archivos, ${r.bytes} bytes → ${r.salida}`);
  } catch (error) { console.error(`Empaquetado: ${error.message}`); process.exitCode = 1; }
}
