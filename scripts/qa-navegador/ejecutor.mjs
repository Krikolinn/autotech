// AT-QA-2 · Ejecutor de QA en navegador real (Chromium por CDP). SOLO STAGING.
// Este archivo es el único que toca credenciales: las descifra con systemd-creds en su propio proceso, las escribe en el
// formulario normal de inicio de sesión de la app y nunca las imprime, guarda ni entrega a los recorridos.
// Los recorridos (recorridos.mjs, editables) solo reciben una página ya autenticada.
// Invocación: scripts/staging-orquestador.sh qa-navegador ejecutar (sirve dist-staging en 127.0.0.1 y define QA_FRONTEND).
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sanear } from '../sanear-salida.mjs';
import { archivoCredencial, NOMBRE_CREDENCIAL } from '../cuentas-navegador-staging.mjs';
import { RECORRIDOS } from './recorridos.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const STAGING_REF = 'xoucakowjzuqaybawgoy';
const PRODUCCION_REF = 'uiizllxjrsstefjesmny';
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** Solo un frontend local (127.0.0.1 / localhost) cuyo config-publica apunte a staging y no mencione producción. */
export function validarFrontend(url, configPublica) {
  const u = new URL(url);
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname)) throw new Error('El frontend de QA debe ser local');
  if (!configPublica.includes(`https://${STAGING_REF}.supabase.co`) || configPublica.includes(PRODUCCION_REF)) throw new Error('El paquete no apunta solo a staging');
}

/** Host permitido para una petición del navegador: el frontend local, staging de Supabase o un CDN/servicio público. */
export function hostPermitido(url, frontend) {
  let u; try { u = new URL(url); } catch { return true; } // data:, blob:, about:
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return true;
  if (u.host === new URL(frontend).host) return true;
  if (String(url).includes(PRODUCCION_REF)) return false;
  if (u.hostname.endsWith('.supabase.co')) return u.hostname === `${STAGING_REF}.supabase.co`;
  return true; // CDN de estilos/fuentes y mapas: sin credenciales de la app
}

async function abrirNavegador() {
  const perfil = mkdtempSync(path.join(os.tmpdir(), 'qa-nav-'));
  const puerto = 9400 + Math.floor(Math.random() * 500);
  const nav = spawn('chromium', ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--remote-debugging-port=${puerto}`,
    `--user-data-dir=${perfil}`, '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
  let lista; for (let i = 0; i < 50 && !lista; i++) { try { lista = await (await fetch(`http://127.0.0.1:${puerto}/json/list`)).json(); } catch { await dormir(200); } }
  const ws = new WebSocket(lista.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const pend = new Map(), oyentes = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else oyentes.forEach((f) => f(m)); };
  const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const cerrar = async () => {
    try { ws.close(); } catch {}
    const fin = new Promise((r) => nav.once('exit', r)); nav.kill(); await Promise.race([fin, dormir(5000)]);
    rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  };
  return { cmd, oyentes, cerrar };
}

/** Página que reciben los recorridos: evaluar, hacer clic por texto, escribir texto NO secreto, esperar y fotografiar. */
function crearPagina({ cmd }, { carpeta, papel, registrar }) {
  const evaluar = async (codigo) => {
    const r = await cmd('Runtime.evaluate', { expression: `(async()=>{${codigo}})()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(String(r.result.exceptionDetails.exception?.description ?? 'error en la página').split('\n')[0]);
    return r.result?.result?.value;
  };
  return {
    evaluar,
    esperar: dormir,
    tam: (w, h, movil = false) => cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: movil }),
    escribir: (texto) => cmd('Input.insertText', { text: String(texto) }),
    clicTexto: (patron, alcance = 'button,a,[role=tab],summary') => evaluar(`const re=new RegExp(${JSON.stringify(patron)},'i');
      const e=[...document.querySelectorAll(${JSON.stringify(alcance)})].find(x=>x.offsetParent&&re.test((x.innerText||'')+' '+(x.getAttribute('aria-label')||'')));
      if(!e) return false; e.scrollIntoView({block:'center'}); e.click(); return true;`),
    foto: async (nombre) => {
      // El encabezado muestra el prefijo del correo temporal: se sustituye antes de capturar.
      await evaluar(`document.querySelectorAll('.cuenta-nombre').forEach(e=>{e.textContent='cuenta QA'; e.title='';});
        const re=/autotech-e2e-[a-z0-9]+-[0-9a-f-]{36}(@example\\.com)?/gi, w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT); let n;
        while((n=w.nextNode())) if(re.test(n.nodeValue)) { re.lastIndex=0; n.nodeValue=n.nodeValue.replace(re,'cuenta QA'); } return true;`);
      const r = await cmd('Page.captureScreenshot', { format: 'png' });
      const archivo = path.join(carpeta, `${papel}_${nombre}.png`);
      writeFileSync(archivo, Buffer.from(r.result.data, 'base64')); chmodSync(archivo, 0o600);
      return path.basename(archivo);
    },
    registrar,
  };
}

async function iniciarSesion(nav, frontend, cuenta) {
  await nav.cmd('Page.navigate', { url: frontend }); await dormir(4500);
  const pag = crearPagina(nav, { carpeta: os.tmpdir(), papel: 'x', registrar: () => {} });
  await pag.evaluar(`window.AuthModule.toggleAuthModal('login'); return true;`); await dormir(800);
  // Las credenciales viajan solo por CDP hacia el campo del formulario; nunca por evaluate ni por la salida.
  await pag.evaluar(`const e=document.getElementById('login-email'); e.value=''; e.focus(); return true;`); await nav.cmd('Input.insertText', { text: cuenta.correo });
  await pag.evaluar(`const e=document.getElementById('login-pass'); e.value=''; e.focus(); return true;`); await nav.cmd('Input.insertText', { text: cuenta.contrasena });
  await pag.evaluar(`document.getElementById('login-btn-submit').click(); return true;`);
  for (let i = 0; i < 20; i++) {
    await dormir(500);
    const listo = await pag.evaluar(`return !!document.querySelector('#auth-controls button[aria-label="Cerrar sesión"]')
      && Object.keys(localStorage).some(k=>k.startsWith('sb-${STAGING_REF}-'));`);
    if (listo) {
      await pag.evaluar(`for (const id of ['login-email','login-pass']) { const e=document.getElementById(id); if (e) e.value=''; } return true;`);
      return { ok: true };
    }
  }
  // Diagnóstico sin valores: longitudes de los campos, sesión presente y el aviso visible de la app.
  const diagnostico = await pag.evaluar(`return JSON.stringify({ correo: document.getElementById('login-email')?.value.length,
    clave: document.getElementById('login-pass')?.value.length, sesion: Object.keys(localStorage).filter(k=>k.startsWith('sb-')).length,
    salir: !!document.querySelector('button[aria-label="Cerrar sesión"]'), modal: !document.getElementById('auth-modal')?.classList.contains('hidden'),
    aviso: [...document.querySelectorAll('[role=alert],[role=status],.toast,[id*=toast]')].map(e=>e.innerText.trim()).filter(Boolean).join(' / ').slice(0,160) });`).catch(() => 'sin diagnóstico');
  for (const id of ['login-email', 'login-pass']) await pag.evaluar(`const e=document.getElementById('${id}'); if (e) e.value=''; return true;`).catch(() => {});
  return { ok: false, diagnostico };
}

/** Graba cuadros JPEG con su marca de tiempo (CDP screencast). Antes enmascara cualquier correo temporal visible. */
async function iniciarGrabacion(nav, destino) {
  mkdirSync(destino, { recursive: true, mode: 0o700 });
  await nav.cmd('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await nav.cmd('Runtime.evaluate', { expression: `(()=>{ const re=/autotech-e2e-[a-z0-9]+-[0-9a-f-]{36}(@example\\.com)?/i, rg=new RegExp(re.source,'gi');
    const pasar=()=>{ const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT); let n; while((n=w.nextNode())) if(re.test(n.nodeValue)) n.nodeValue=n.nodeValue.replace(rg,'cuenta demo');
      document.querySelectorAll('[title]').forEach(e=>{ if(re.test(e.title)) e.title=''; }); };
    pasar(); setInterval(pasar, 50); return true; })()` });
  await dormir(300);
  const cuadros = [];
  const oyente = (m) => {
    if (m.method !== 'Page.screencastFrame') return;
    const archivo = `c_${String(cuadros.length).padStart(5, '0')}.jpg`;
    writeFileSync(path.join(destino, archivo), Buffer.from(m.params.data, 'base64'));
    cuadros.push({ archivo, t: m.params.metadata.timestamp });
    nav.cmd('Page.screencastFrameAck', { sessionId: m.params.sessionId });
  };
  nav.oyentes.push(oyente);
  await nav.cmd('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1600, maxHeight: 900 });
  return { detener: async () => {
    await nav.cmd('Page.stopScreencast'); nav.oyentes.splice(nav.oyentes.indexOf(oyente), 1);
    writeFileSync(path.join(destino, 'cuadros.json'), JSON.stringify(cuadros));
  } };
}

async function cerrarSesion(nav) {
  const pag = crearPagina(nav, { carpeta: os.tmpdir(), papel: 'x', registrar: () => {} });
  try { await pag.evaluar(`await window.AuthModule.logout(); return true;`); } catch { /* se borra el almacenamiento de todas formas */ }
  await dormir(1000);
  const restos = await pag.evaluar(`return Object.keys(localStorage).filter(k=>k.startsWith('sb-')).length;`).catch(() => -1);
  await nav.cmd('Storage.clearDataForOrigin', { origin: new URL((await pag.evaluar('return location.href')) ?? 'http://127.0.0.1').origin, storageTypes: 'all' });
  return restos === 0;
}

export async function ejecutar({ papeles, frontend = process.env.QA_FRONTEND, salida = console.log } = {}) {
  const config = await (await fetch(new URL('/config-publica.js', frontend))).text();
  validarFrontend(frontend, config);
  const cuentas = JSON.parse(execFileSync('systemd-creds', ['decrypt', '--user', `--name=${NOMBRE_CREDENCIAL}`, archivoCredencial(), '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  const secretos = cuentas.flatMap((c) => [c.contrasena, c.correo]);
  const decir = (linea) => salida(sanear(String(linea), secretos));
  const sello = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const carpeta = path.join(RAIZ, 'reportes', 'qa-navegador', sello); mkdirSync(carpeta, { recursive: true, mode: 0o700 });
  const resultados = []; let violaciones = 0;
  // QA_RECORRIDOS=video|fotos elige otro conjunto de recorridos (video demostrativo o fotos AT-CAT-10); QA_GRABAR=<carpeta> graba cuadros
  // (solo después del inicio de sesión, con el correo temporal enmascarado).
  const conjuntos = { video: ['./recorridos-video.mjs', 'RECORRIDOS_VIDEO'], fotos: ['./recorridos-fotos.mjs', 'RECORRIDOS_FOTOS'], ia: ['./recorridos-ia.mjs', 'RECORRIDOS_IA'], 'ia-texto': ['./recorridos-ia.mjs', 'RECORRIDOS_IA_TEXTO'], 'ia-foto': ['./recorridos-ia.mjs', 'RECORRIDOS_IA_FOTO'] };
  const conjunto = conjuntos[process.env.QA_RECORRIDOS];
  const recorridos = conjunto ? (await import(conjunto[0]))[conjunto[1]] : RECORRIDOS;
  let toma = 0;
  for (const papel of papeles) {
    const cuenta = cuentas.find((c) => c.papel === papel);
    if (!cuenta || !recorridos[papel]) { resultados.push({ papel, paso: 'preparación', estado: 'NO VERIFICABLE', detalle: 'sin cuenta o sin recorrido' }); continue; }
    const nav = await abrirNavegador();
    const hosts = new Set();
    nav.oyentes.push((m) => {
      if (m.method === 'Fetch.requestPaused') { violaciones++; nav.cmd('Fetch.failRequest', { requestId: m.params.requestId, errorReason: 'BlockedByClient' }); }
      if (m.method === 'Network.requestWillBeSent') { try { hosts.add(new URL(m.params.request.url).host); } catch {} if (!hostPermitido(m.params.request.url, frontend)) violaciones++; }
    });
    await nav.cmd('Network.enable'); await nav.cmd('Runtime.enable'); await nav.cmd('Page.enable');
    await nav.cmd('Fetch.enable', { patterns: [{ urlPattern: `*${PRODUCCION_REF}*` }] });
    const registrar = (paso, estado, detalle = '') => { resultados.push({ papel, paso, estado, detalle: sanear(String(detalle), secretos) }); decir(`${estado.padEnd(14)} ${papel} · ${paso}${detalle ? ' — ' + detalle : ''}`); };
    try {
      const sesion = await iniciarSesion(nav, frontend, cuenta);
      if (!sesion.ok) { registrar('inicio de sesión', 'FALLA', `la app no confirmó la sesión: ${sesion.diagnostico}`); continue; }
      registrar('inicio de sesión', 'PASA', 'formulario normal de Supabase Auth (staging)');
      const grabacion = process.env.QA_GRABAR ? await iniciarGrabacion(nav, path.join(process.env.QA_GRABAR, `${String(++toma).padStart(2, '0')}_${papel}`)) : null;
      try { await recorridos[papel](crearPagina(nav, { carpeta, papel, registrar })); } finally { await grabacion?.detener(); }
    } catch (e) { registrar('recorrido', 'FALLA', `error del ejecutor: ${String(e.message).slice(0, 160)}`); }
    finally {
      const limpio = await cerrarSesion(nav).catch(() => false);
      registrar('cierre de sesión y borrado de almacenamiento', limpio ? 'PASA' : 'FALLA');
      decir(`hosts contactados (${papel}): ${[...hosts].filter(Boolean).sort().join(', ')}`);
      await nav.cerrar();
    }
  }
  const informe = [`# QA en navegador real · ${sello}`, '', `Frontend: ${frontend} · Supabase: ${STAGING_REF} (staging)`,
    `Peticiones a hosts no permitidos (producción u otro Supabase): ${violaciones}`, '', '| Papel | Paso | Estado | Detalle |', '|---|---|---|---|',
    ...resultados.map((r) => `| ${r.papel} | ${r.paso} | ${r.estado} | ${r.detalle.replace(/\|/g, '/')} |`)].join('\n');
  writeFileSync(path.join(carpeta, 'informe.md'), sanear(informe, secretos), { mode: 0o600 });
  decir(`Informe: reportes/qa-navegador/${sello}/informe.md · violaciones de host: ${violaciones}`);
  return violaciones === 0 && resultados.every((r) => r.estado !== 'FALLA') ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const papeles = process.argv.slice(2).length ? process.argv.slice(2) : ['cliente', 'tienda', 'prestador'];
  process.exitCode = await ejecutar({ papeles });
}
