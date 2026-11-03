// ============================================
// AUTOTECH PRO — Edge Function `asesor-ia`
// Proxy hacia Gemini: la clave vive SOLO en los secrets de Supabase.
// ============================================
// Despliegue (una vez):
//   supabase secrets set GEMINI_API_KEY=<clave nueva>          # NUNCA en el repositorio ni en el navegador
//   supabase secrets set GEMINI_MODEL=gemini-2.5-flash          # opcional
//   supabase secrets set ORIGENES_PERMITIDOS=https://autotech.mx,http://127.0.0.1:5501   # opcional
//   supabase functions deploy asesor-ia
//
// Contrato:
//   POST { contents, systemInstruction?, tools? }  (formato de generateContent de Gemini)
//   Authorization: Bearer <JWT de un usuario con sesión>
//   → 200 { content: { role, parts[] }, finishReason }
//   → 401 sin sesión · 403 origen no permitido · 400 cuerpo inválido · 413 demasiado grande
//   → 500 sin GEMINI_API_KEY · 502 fallo de Gemini (sin reenviar su texto de error)
// ============================================

import { createClient } from 'jsr:@supabase/supabase-js@2';

const MAX_BYTES = 6 * 1024 * 1024; // admite una foto en base64 (herramienta 14)
const MAX_TURNOS = 40;
const MAX_TOKENS_SALIDA = 1024;
const ROLES_VALIDOS = new Set(['user', 'model']);
// Desarrollo local por defecto; producción se declara en el secret ORIGENES_PERMITIDOS.
const ORIGENES_POR_DEFECTO = ['http://127.0.0.1:5501', 'http://localhost:5501'];

function origenesPermitidos(): Set<string> {
  const configurados = (Deno.env.get('ORIGENES_PERMITIDOS') ?? '')
    .split(',')
    .map((origen) => origen.trim())
    .filter(Boolean);
  return new Set(configurados.length > 0 ? configurados : ORIGENES_POR_DEFECTO);
}

function cabecerasCors(origen: string | null): Record<string, string> {
  const cabeceras: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origen && origenesPermitidos().has(origen)) cabeceras['Access-Control-Allow-Origin'] = origen;
  return cabeceras;
}

function responder(estado: number, cuerpo: unknown, origen: string | null): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...cabecerasCors(origen), 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  const origen = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cabecerasCors(origen) });
  if (req.method !== 'POST') return responder(405, { error: 'Método no permitido' }, origen);
  // Un navegador de otro sitio no puede gastar la cuota con la sesión robada de un usuario.
  if (origen && !origenesPermitidos().has(origen)) return responder(403, { error: 'Origen no permitido.' }, origen);

  // Solo usuarios con sesión: evita que la clave se use como proxy abierto.
  const authHeader = req.headers.get('Authorization') ?? '';
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user }, error: errorAuth } = await supabase.auth.getUser();
  if (errorAuth || !user) return responder(401, { error: 'Inicia sesión para usar el asesor IA.' }, origen);

  // Después de la sesión: quien no está autenticado no debe conocer la configuración del servidor.
  const clave = Deno.env.get('GEMINI_API_KEY');
  if (!clave) return responder(500, { error: 'El asesor IA no está configurado (falta GEMINI_API_KEY).' }, origen);

  const texto = await req.text();
  if (texto.length > MAX_BYTES) return responder(413, { error: 'La solicitud es demasiado grande.' }, origen);
  let cuerpo: { contents?: unknown; systemInstruction?: unknown; tools?: unknown };
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    return responder(400, { error: 'JSON inválido.' }, origen);
  }
  const turnos = cuerpo.contents;
  if (!Array.isArray(turnos) || turnos.length === 0 || turnos.length > MAX_TURNOS) {
    return responder(400, { error: `contents debe tener entre 1 y ${MAX_TURNOS} turnos.` }, origen);
  }
  if (!turnos.every((t) => t && typeof t === 'object' && ROLES_VALIDOS.has((t as { role?: string }).role ?? '') && Array.isArray((t as { parts?: unknown }).parts))) {
    return responder(400, { error: 'Cada turno debe tener role user|model y parts[].' }, origen);
  }

  const modelo = Deno.env.get('GEMINI_MODEL') ?? 'gemini-2.5-flash';
  const payload: Record<string, unknown> = {
    contents: turnos,
    generationConfig: { temperature: 0.3, maxOutputTokens: MAX_TOKENS_SALIDA },
  };
  if (cuerpo.systemInstruction) payload.systemInstruction = cuerpo.systemInstruction;
  if (Array.isArray(cuerpo.tools)) payload.tools = cuerpo.tools;

  let resultado: any;
  try {
    const respuesta = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave },
        body: JSON.stringify(payload),
      },
    );
    resultado = await respuesta.json();
    if (!respuesta.ok) {
      // El detalle de Google se queda en los logs del servidor; al navegador solo va el estado.
      console.error('[asesor-ia] Gemini respondió', respuesta.status, resultado?.error?.message, 'usuario', user.id);
      return responder(502, { error: 'El servicio de IA no respondió correctamente.', estado: respuesta.status }, origen);
    }
  } catch (err) {
    console.error('[asesor-ia] Error de red hacia Gemini', err);
    return responder(502, { error: 'No se pudo contactar al servicio de IA.' }, origen);
  }

  const candidato = resultado?.candidates?.[0];
  if (!candidato?.content) {
    return responder(502, { error: 'La IA no devolvió contenido.', bloqueo: resultado?.promptFeedback?.blockReason ?? null }, origen);
  }
  return responder(200, { content: candidato.content, finishReason: candidato.finishReason ?? null }, origen);
});
