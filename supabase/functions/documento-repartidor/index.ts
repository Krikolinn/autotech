// Fase 3 · Documentos privados de repartidores para revisores autorizados.
// POST { documento_id, motivo } · Authorization: Bearer <JWT del revisor>
// → 200 archivo con no-store · 400 solicitud inválida · 401 sin sesión · 403 sin permiso, cuenta suspendida o
//   sesión revocada · 404 sin archivo · 503 configuración. Secretos: SUPABASE_URL, SUPABASE_ANON_KEY,
//   SUPABASE_SERVICE_ROLE_KEY (los inyecta Supabase) y ORIGENES_PERMITIDOS (igual que asesor-ia).
import { servirDocumento } from '../_shared/documentos-core.js';

const ORIGENES_POR_DEFECTO = ['http://127.0.0.1:5501', 'http://localhost:5501'];
function origenesPermitidos(): Set<string> {
  const configurados = (Deno.env.get('ORIGENES_PERMITIDOS') ?? '').split(',').map((o) => o.trim()).filter(Boolean);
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

Deno.serve(async (req) => {
  const origen = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cabecerasCors(origen) });
  if (origen && !origenesPermitidos().has(origen)) {
    return new Response(JSON.stringify({ error: 'Origen no permitido' }), { status: 403, headers: { ...cabecerasCors(origen), 'Content-Type': 'application/json' } });
  }
  let cuerpo: unknown = null;
  try { cuerpo = await req.json(); } catch { cuerpo = null; }
  const r = await servirDocumento({ metodo: req.method, autorizacion: req.headers.get('Authorization'), cuerpo, env: (n: string) => Deno.env.get(n), fetch });
  if (r.cuerpo) return new Response(r.cuerpo, { status: r.status, headers: { ...cabecerasCors(origen), ...r.cabeceras } });
  return new Response(JSON.stringify(r.json), { status: r.status, headers: { ...cabecerasCors(origen), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
});
