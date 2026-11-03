// ============================================
// AUTOTECH PRO — Edge Function `asesor-ia`
// Proxy hacia Gemini: la clave vive SOLO en los secrets de Supabase.
// ============================================
// Despliegue (una vez):
//   supabase secrets set GEMINI_API_KEY=<clave nueva>          # NUNCA en el repositorio
//   supabase secrets set GEMINI_MODEL=gemini-2.5-flash          # opcional
//   supabase functions deploy asesor-ia
//
// Contrato:
//   POST { contents, systemInstruction?, tools? }  (formato de generateContent de Gemini)
//   Authorization: Bearer <JWT de un usuario con sesión>  (lo envía supabase-js)
//   → 200 { content: { role, parts[] }, finishReason }
//   → 401 sin sesión · 400 cuerpo inválido · 413 demasiado grande · 502 fallo de Gemini
// ============================================

import { createClient } from 'jsr:@supabase/supabase-js@2';

const MAX_BYTES = 6 * 1024 * 1024; // admite una foto en base64 (herramienta 14)
const MAX_TURNOS = 40;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function responder(estado: number, cuerpo: unknown): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return responder(405, { error: 'Método no permitido' });

  const clave = Deno.env.get('GEMINI_API_KEY');
  if (!clave) return responder(500, { error: 'El asesor IA no está configurado (falta GEMINI_API_KEY).' });

  // Solo usuarios con sesión: evita que la clave se use como proxy abierto.
  const authHeader = req.headers.get('Authorization') ?? '';
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user }, error: errorAuth } = await supabase.auth.getUser();
  if (errorAuth || !user) return responder(401, { error: 'Inicia sesión para usar el asesor IA.' });

  const texto = await req.text();
  if (texto.length > MAX_BYTES) return responder(413, { error: 'La solicitud es demasiado grande.' });
  let cuerpo: { contents?: unknown; systemInstruction?: unknown; tools?: unknown };
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    return responder(400, { error: 'JSON inválido.' });
  }
  if (!Array.isArray(cuerpo.contents) || cuerpo.contents.length === 0 || cuerpo.contents.length > MAX_TURNOS) {
    return responder(400, { error: `contents debe tener entre 1 y ${MAX_TURNOS} turnos.` });
  }

  const modelo = Deno.env.get('GEMINI_MODEL') ?? 'gemini-2.5-flash';
  const payload: Record<string, unknown> = {
    contents: cuerpo.contents,
    generationConfig: { temperature: 0.3 },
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
      console.error('[asesor-ia] Gemini respondió', respuesta.status, resultado?.error?.message);
      return responder(502, { error: 'El servicio de IA no respondió correctamente.', estado: respuesta.status });
    }
  } catch (err) {
    console.error('[asesor-ia] Error de red hacia Gemini', err);
    return responder(502, { error: 'No se pudo contactar al servicio de IA.' });
  }

  const candidato = resultado?.candidates?.[0];
  if (!candidato?.content) {
    return responder(502, { error: 'La IA no devolvió contenido.', bloqueo: resultado?.promptFeedback?.blockReason ?? null });
  }
  return responder(200, { content: candidato.content, finishReason: candidato.finishReason ?? null });
});
