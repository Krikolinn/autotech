// Puerta de acceso del entorno STAGING (Cloudflare Worker con `run_worker_first`): ninguna ruta del paquete se
// sirve sin una sesión válida. La clave vive solo en el secreto `STAGING_CLAVE` (wrangler secret put); la cookie es
// una firma HMAC con `STAGING_FIRMA`, HttpOnly, Secure y SameSite=Strict. Sin dependencias.
const COOKIE = '__Host-autotech_staging';
const DURACION_S = 12 * 60 * 60;
const codificador = new TextEncoder();

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function firmar(texto, secreto) {
  const clave = await crypto.subtle.importKey('raw', codificador.encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(await crypto.subtle.sign('HMAC', clave, codificador.encode(texto)));
}

// Comparación de longitud y contenido sin salir antes de tiempo.
export function igualesEnTiempoConstante(a, b) {
  const x = codificador.encode(String(a)), y = codificador.encode(String(b));
  let diferencia = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diferencia |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diferencia === 0;
}

export async function crearSesion(secreto, ahora = Date.now()) {
  const vence = Math.floor(ahora / 1000) + DURACION_S;
  return `${vence}.${await firmar(String(vence), secreto)}`;
}

export async function sesionValida(valor, secreto, ahora = Date.now()) {
  const [vence, firma] = String(valor ?? '').split('.');
  if (!/^\d{1,12}$/.test(vence ?? '') || !firma) return false;
  if (Number(vence) <= Math.floor(ahora / 1000)) return false;
  return igualesEnTiempoConstante(firma, await firmar(vence, secreto));
}

const leerCookie = (request) => (request.headers.get('Cookie') ?? '').split(/;\s*/)
  .map((p) => p.split('=')).find(([k]) => k === COOKIE)?.slice(1).join('=');

const cabecerasPrivadas = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

// El mismo Worker protege staging y el piloto privado en el dominio propio (variable ACCESO_ENTORNO=piloto).
function paginaAcceso(error = false, estado = 200, entorno = 'staging') {
  const piloto = entorno === 'piloto';
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AutoTech · ${piloto ? 'Piloto privado' : 'Staging privado'}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0d;color:#fafafa;font-family:system-ui,sans-serif}
form{width:min(92vw,360px);background:#18181b;border:1px solid #3f3f46;border-radius:16px;padding:24px;display:grid;gap:12px}
h1{font-size:1.2rem;margin:0}p{margin:0;color:#a1a1aa;font-size:.9rem}input{min-height:44px;padding:0 12px;border-radius:10px;border:1px solid #52525b;background:#27272a;color:#fafafa;font-size:16px}
button{min-height:44px;border:0;border-radius:10px;background:#f97316;color:#18181b;font-weight:700;font-size:16px}.error{color:#fca5a5}</style></head>
<body><form method="post" action="/__acceso"><h1>AutoTech · ${piloto ? 'piloto privado' : 'entorno de pruebas privado'}</h1><p>Acceso solo para el equipo autorizado.</p>
${error ? '<p class="error" role="alert">Clave incorrecta.</p>' : ''}<label for="clave">Clave de acceso</label>
<input id="clave" name="clave" type="password" autocomplete="current-password" required autofocus><button type="submit">Entrar</button></form></body></html>`;
  return new Response(html, { status: estado, headers: { 'Content-Type': 'text/html; charset=utf-8', ...cabecerasPrivadas } });
}

export default {
  async fetch(request, env) {
    if (!env.STAGING_CLAVE || !env.STAGING_FIRMA || env.STAGING_CLAVE.length < 20 || env.STAGING_FIRMA.length < 32) {
      // Sin secretos robustos configurados, el entorno permanece cerrado.
      return new Response('Entorno de pruebas no configurado.', { status: 503, headers: cabecerasPrivadas });
    }
    const url = new URL(request.url);
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
      return new Response('Se requiere HTTPS.', { status: 403, headers: cabecerasPrivadas });
    }
    if (url.pathname === '/__acceso') {
      if (request.method !== 'POST') return paginaAcceso(false, 200, env.ACCESO_ENTORNO);
      const datos = await request.formData().catch(() => null);
      const clave = datos?.get('clave');
      if (typeof clave !== 'string' || !igualesEnTiempoConstante(clave, env.STAGING_CLAVE)) {
        await new Promise((r) => setTimeout(r, 750)); // Frena intentos automatizados sin estado.
        return paginaAcceso(true, 401, env.ACCESO_ENTORNO);
      }
      return new Response(null, { status: 303, headers: {
        Location: '/', ...cabecerasPrivadas,
        'Set-Cookie': `${COOKIE}=${await crearSesion(env.STAGING_FIRMA)}; Path=/; Max-Age=${DURACION_S}; HttpOnly; Secure; SameSite=Strict`,
      } });
    }
    if (url.pathname === '/__salir') {
      return new Response(null, { status: 303, headers: { Location: '/__acceso', ...cabecerasPrivadas,
        'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` } });
    }
    if (!(await sesionValida(leerCookie(request), env.STAGING_FIRMA))) {
      if (request.method === 'GET' && (request.headers.get('Accept') ?? '').includes('text/html')) {
        return new Response(null, { status: 303, headers: { Location: '/__acceso', ...cabecerasPrivadas } });
      }
      return new Response('Acceso restringido.', { status: 401, headers: cabecerasPrivadas });
    }
    const respuesta = await env.ASSETS.fetch(request);
    const conCabeceras = new Response(respuesta.body, respuesta);
    conCabeceras.headers.set('X-Robots-Tag', 'noindex, nofollow');
    conCabeceras.headers.set('Cache-Control', 'private, no-cache');
    return conCabeceras;
  },
};
