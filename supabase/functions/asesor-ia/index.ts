// ============================================
// AUTOTECH PRO — Edge Function `asesor-ia`
// Proxy autenticado hacia proveedores de IA intercambiables (proveedores.js).
// Las claves viven SOLO en los secrets de Supabase; nunca en el navegador ni en Git.
// ============================================
// Configuración (secrets / variables del servidor):
//   GROQ_API_KEY                  obligatoria para usar Groq
//   AI_PROVIDER=groq              proveedor principal (groq | gemini)
//   AI_PRIMARY_MODEL=openai/gpt-oss-120b
//   AI_FALLBACK_MODEL=qwen/qwen3.8-27b   (vacío = sin respaldo del mismo proveedor)
//   GEMINI_API_KEY                opcional: Gemini como último respaldo (GEMINI_MODEL, por defecto gemini-2.5-flash)
//   AI_TIMEOUT_MS=20000           tope por intento · AI_REASONING_EFFORT=low (gpt-oss)
//   ORIGENES_PERMITIDOS=https://tu-dominio,http://127.0.0.1:5501
//
// Contrato con el navegador (sin cambios, formato generateContent de Gemini):
//   POST { contents, systemInstruction?, tools? } · Authorization: Bearer <JWT de usuario>
//   → 200 { content: { role, parts[] }, finishReason }
//   → 400 cuerpo inválido · 401 sin sesión · 403 origen · 413 grande · 422 fotos no disponibles
//   → 429 límite · 500 sin proveedor configurado · 502 ningún proveedor respondió · 504 tiempo agotado
// ============================================

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { construirCadena, ejecutarConRespaldo, candidatoUnicoPrueba, sondearModelo, CUENTA_PRUEBA_STAGING } from './proveedores.js';

const MAX_BYTES = 6 * 1024 * 1024; // admite una foto en base64 (herramienta 14)
const MAX_TURNOS = 40;
const MAX_CARACTERES_TEXTO = 40_000; // texto total del historial (sin contar imágenes)
const MAX_IMAGENES = 3;
const MAX_HERRAMIENTAS = 32;
const MAX_TOKENS_SALIDA = 1024;
const ROLES_VALIDOS = new Set(['user', 'model']);
const SOLICITUDES_POR_MINUTO = 20;
const ORIGENES_POR_DEFECTO = ['http://127.0.0.1:5501', 'http://localhost:5501'];

// Límite por usuario dentro de esta instancia. No es global (hay varias instancias), pero frena
// el abuso de una sesión; el tope real lo ponen las cuotas del proveedor.
const ventanas = new Map<string, number[]>();
function excedeLimite(usuarioId: string, ahora: number): boolean {
  const recientes = (ventanas.get(usuarioId) ?? []).filter((t) => ahora - t < 60_000);
  recientes.push(ahora);
  ventanas.set(usuarioId, recientes);
  if (ventanas.size > 5000) ventanas.clear();
  return recientes.length > SOLICITUDES_POR_MINUTO;
}

// Staging: prueba controlada. Solo cuentas temporales de prueba, un intento por solicitud (sin respaldo ni reintento)
// y un tope de llamadas por instancia. Producción no cambia.
const ES_STAGING = (Deno.env.get('SUPABASE_URL') ?? '').includes('xoucakowjzuqaybawgoy');
const MAX_LLAMADAS_STAGING = 2; // revalidación de texto autorizada: máximo 2 llamadas reales
let llamadasStaging = 0;

function origenesPermitidos(): Set<string> {
  const configurados = (Deno.env.get('ORIGENES_PERMITIDOS') ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  // Staging también acepta el navegador local de pruebas (solo cuentas temporales; ver la guarda de abajo).
  if (ES_STAGING) return new Set([...configurados, ...ORIGENES_POR_DEFECTO]);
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

function responder(estado: number, cuerpo: unknown, origen: string | null, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(cuerpo), { status: estado, headers: { ...cabecerasCors(origen), 'Content-Type': 'application/json', ...extra } });
}

/** Estado HTTP y mensaje para la persona según el último fallo de la cadena. */
const RESULTADO_FALLIDO: Record<string, [number, string]> = {
  sin_proveedor: [500, 'El asesor IA no está configurado.'],
  imagen_no_soportada: [422, 'El análisis de fotos no está disponible por ahora. Describe la pieza con texto.'],
  demasiado_grande: [413, 'La solicitud es demasiado grande.'],
  rate_limit: [429, 'El asesor IA está saturado. Espera un momento e inténtalo de nuevo.'],
  timeout: [504, 'El asesor IA tardó demasiado en responder. Inténtalo de nuevo.'],
};

Deno.serve(async (req) => {
  const origen = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cabecerasCors(origen) });
  if (req.method !== 'POST') return responder(405, { error: 'Método no permitido' }, origen);
  // Un navegador de otro sitio no puede gastar la cuota con la sesión robada de un usuario.
  if (origen && !origenesPermitidos().has(origen)) return responder(403, { error: 'Origen no permitido.' }, origen);

  // Solo usuarios con sesión: evita que las claves se usen como proxy abierto.
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: { user }, error: errorAuth } = await supabase.auth.getUser();
  if (errorAuth || !user) return responder(401, { error: 'Inicia sesión para usar el asesor IA.' }, origen);
  if (excedeLimite(user.id, Date.now())) return responder(429, { error: 'Hiciste muchas consultas seguidas. Espera un minuto.', codigo: 'limite_usuario', reintentar_s: 60 }, origen, { 'Retry-After': '60' });

  if (ES_STAGING && !CUENTA_PRUEBA_STAGING.test(user.email ?? '')) {
    return responder(403, { error: 'En staging el asesor IA solo acepta cuentas temporales de prueba.' }, origen);
  }
  // Después de la sesión: quien no está autenticado no debe conocer la configuración del servidor.
  let candidatos = construirCadena((nombre: string) => Deno.env.get(nombre));
  if (candidatos.length === 0) return responder(500, { error: RESULTADO_FALLIDO.sin_proveedor[1] }, origen);

  const texto = await req.text();
  if (texto.length > MAX_BYTES) return responder(413, { error: 'La solicitud es demasiado grande.' }, origen);
  let cuerpo: { contents?: unknown; systemInstruction?: unknown; tools?: unknown; sondeo?: unknown };
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    return responder(400, { error: 'JSON inválido.' }, origen);
  }
  // Staging: acceso al modelo visual sin generar texto (no consume tokens ni cuenta en el tope de llamadas).
  if (ES_STAGING && cuerpo?.sondeo === 'modelo_visual') {
    const [visual] = candidatoUnicoPrueba(candidatos, { contents: [{ role: 'user', parts: [{ inlineData: {} }] }] });
    if (!visual) return responder(422, { error: 'Ningún modelo configurado acepta fotos.', codigo: 'sin_modelo_apto' }, origen);
    const sondeo = await sondearModelo(visual, { fetch, timeoutMs: 10_000 });
    console.log(JSON.stringify({ evento: 'asesor_ia.sondeo', proveedor: visual.proveedor, modelo: visual.modelo, ...(sondeo ?? { admitido: false }) }));
    return responder(200, { proveedor: visual.proveedor, modelo: visual.modelo, sondeo }, origen);
  }
  const turnos = cuerpo.contents;
  if (!Array.isArray(turnos) || turnos.length === 0 || turnos.length > MAX_TURNOS) {
    return responder(400, { error: `contents debe tener entre 1 y ${MAX_TURNOS} turnos.` }, origen);
  }
  if (!turnos.every((t) => t && typeof t === 'object' && ROLES_VALIDOS.has((t as { role?: string }).role ?? '') && Array.isArray((t as { parts?: unknown }).parts))) {
    return responder(400, { error: 'Cada turno debe tener role user|model y parts[].' }, origen);
  }
  const partes = turnos.flatMap((t) => (t as { parts: Array<Record<string, unknown>> }).parts);
  const caracteres = partes.reduce((n, p) => n + (typeof p.text === 'string' ? p.text.length : 0), 0);
  if (caracteres > MAX_CARACTERES_TEXTO) return responder(413, { error: 'La conversación es demasiado larga. Empieza una nueva.' }, origen);
  if (partes.filter((p) => p.inlineData).length > MAX_IMAGENES) return responder(413, { error: `Máximo ${MAX_IMAGENES} fotos por conversación.` }, origen);
  if (cuerpo.tools !== undefined && !Array.isArray(cuerpo.tools)) return responder(400, { error: 'tools debe ser una lista.' }, origen);
  const totalHerramientas = ((cuerpo.tools ?? []) as Array<{ functionDeclarations?: unknown[] }>)
    .reduce((n, t) => n + (Array.isArray(t.functionDeclarations) ? t.functionDeclarations.length : 0), 0);
  if (totalHerramientas > MAX_HERRAMIENTAS) return responder(400, { error: 'Demasiadas herramientas declaradas.' }, origen);

  if (ES_STAGING) {
    candidatos = candidatoUnicoPrueba(candidatos, { contents: turnos });
    if (candidatos.length === 0) return responder(422, { error: 'Ningún modelo configurado acepta esta solicitud.', codigo: 'sin_modelo_apto' }, origen);
    if (llamadasStaging >= MAX_LLAMADAS_STAGING) return responder(429, { error: 'Se agotó el presupuesto de llamadas de la prueba de staging.', codigo: 'presupuesto_staging' }, origen);
    llamadasStaging += 1;
  }
  const inicio = Date.now();
  const resultado = await ejecutarConRespaldo(
    { contents: turnos, systemInstruction: cuerpo.systemInstruction, tools: cuerpo.tools },
    {
      candidatos,
      fetch,
      // Métricas sin contenido, sin claves y sin datos de la persona.
      registrar: (metrica: Record<string, unknown>) => console.log(JSON.stringify(metrica)),
      timeoutMs: Number(Deno.env.get('AI_TIMEOUT_MS')) || 20_000,
      maxTokens: MAX_TOKENS_SALIDA,
      esfuerzoRazonamiento: Deno.env.get('AI_REASONING_EFFORT') || 'low',
      ...(ES_STAGING ? { esperaMaxS: 0 } : {}),   // sin segunda ronda tras un rate limit
    },
  );
  console.log(JSON.stringify({
    evento: 'asesor_ia.resultado', ok: resultado.ok, codigo: resultado.ok ? null : resultado.codigo,
    proveedor: resultado.ok ? resultado.candidato.proveedor : null, modelo: resultado.ok ? resultado.candidato.modelo : null,
    reintentar_s: resultado.ok ? null : resultado.reintentarS ?? null, latencia_ms: Date.now() - inicio,
  }));

  if (resultado.ok) {
    return responder(200, { content: resultado.respuesta.content, finishReason: resultado.respuesta.finishReason }, origen);
  }
  const [estado, mensaje] = RESULTADO_FALLIDO[resultado.codigo] ?? [502, 'El servicio de IA no respondió. Inténtalo de nuevo en unos momentos.'];
  // Espera sugerida por el proveedor: el navegador la muestra en vez de un «espera un momento» genérico.
  // En staging no se sugiere espera: el navegador no reintenta automáticamente durante una prueba controlada.
  const reintentarS = !ES_STAGING && resultado.codigo === 'rate_limit' && resultado.reintentarS ? Math.ceil(resultado.reintentarS) : null;
  return responder(estado, { error: mensaje, codigo: resultado.codigo, reintentar_s: reintentarS }, origen,
    reintentarS ? { 'Retry-After': String(reintentarS) } : {});
});
