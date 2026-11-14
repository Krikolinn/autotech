// Humo anónimo de staging (solo lectura): lo público responde y lo privado sigue cerrado para anon.
// Usa solo la clave pública anon; imprime nombre y código HTTP, nunca contenido. Sale con 1 si algo no coincide.
import { pathToFileURL } from 'node:url';

const REF = 'xoucakowjzuqaybawgoy';
export const COMPROBACIONES = [
  ['catálogo público', 'GET', '/rest/v1/productos?select=id&limit=1', r => r.ok && r.filas >= 1],
  ['refaccionarias públicas', 'GET', '/rest/v1/refaccionarias?select=id&limit=1', r => r.ok && r.filas >= 1],
  ['entregas cerradas', 'GET', '/rest/v1/entregas?select=id', r => !r.ok || r.filas === 0],
  ['aceptaciones cerradas', 'GET', '/rest/v1/aceptaciones_documentos?select=id', r => !r.ok || r.filas === 0],
  ['panel de repartidor denegado', 'POST', '/rest/v1/rpc/repartidor_mi_panel', r => !r.ok],
  ['datos personales denegados', 'POST', '/rest/v1/rpc/mis_datos_personales', r => !r.ok],
  ['documentos de repartidor cerrados', 'GET', '/storage/v1/object/authenticated/repartidor-documentos/humo.pdf', r => !r.ok],
  ['salud de Auth', 'GET', '/auth/v1/health', r => r.ok],
];

export async function humo({ url = `https://${REF}.supabase.co`, anon, fetch = globalThis.fetch, salida = console.log }) {
  if (!url.includes(REF) || !anon) throw new Error('Humo solo para staging y con clave anon');
  let fallas = 0;
  for (const [nombre, method, ruta, esperado] of COMPROBACIONES) {
    let r;
    try {
      const res = await fetch(url + ruta, { method, signal: AbortSignal.timeout(20000),
        headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: '{}' } : {}) });
      const j = await res.json().catch(() => null);
      r = { ok: res.ok, status: res.status, filas: Array.isArray(j) ? j.length : -1 };
    } catch { r = { ok: false, status: 0, filas: -1 }; }
    const bien = esperado(r);
    if (!bien) fallas++;
    salida(`${bien ? 'PASA' : 'FALLA'} humo: ${nombre} (HTTP ${r.status})`);
  }
  salida(`${COMPROBACIONES.length - fallas}/${COMPROBACIONES.length} comprobaciones anónimas OK`);
  return fallas === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await humo({ url: process.env.E2E_SUPABASE_URL || undefined, anon: process.env.E2E_SUPABASE_ANON_KEY });
