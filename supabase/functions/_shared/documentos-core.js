// Fase 3. Entrega de documentos privados de repartidores a revisores sin URL reutilizables.
// Cada solicitud: (1) autoriza y audita con el JWT del revisor vía RPC (pasa por el pre-request de PostgREST, que
// rechaza cuentas suspendidas y sesiones revocadas); (2) solo entonces lee el objeto con la clave de servicio, que
// nunca sale del servidor; (3) responde con no-store. No registra tokens, rutas ni contenido.

export const MOTIVOS_DOCUMENTO = ['revision_documental', 'verificacion_incidente', 'auditoria_cumplimiento'];
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const RUTA = new RegExp(`^${UUID}/(identificacion|licencia|tarjeta_circulacion|seguro)-${UUID}\\.(jpg|jpeg|png|pdf)$`);
const TIPOS = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf' };
export const MAXIMO_BYTES = 5 * 1024 * 1024;

export const CABECERAS_DOCUMENTO = Object.freeze({
  'Cache-Control': 'no-store, private, max-age=0',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; sandbox",
});

export function rutaDocumentoValida(ruta) {
  return typeof ruta === 'string' && RUTA.test(ruta);
}

const error = (status, mensaje) => ({ status, json: { error: mensaje } });

/**
 * @param {{ metodo: string, autorizacion: string|null, cuerpo: unknown, env: (n: string) => string|undefined, fetch: typeof fetch }} p
 * @returns {Promise<{ status: number, json?: object, cuerpo?: ArrayBuffer, cabeceras?: Record<string,string> }>}
 */
export async function servirDocumento({ metodo, autorizacion, cuerpo, env, fetch }) {
  if (metodo !== 'POST') return error(405, 'Metodo no permitido');
  if (!/^Bearer [A-Za-z0-9._-]{20,}$/.test(autorizacion ?? '')) return error(401, 'Sesion requerida');
  const documento = Number(cuerpo?.documento_id);
  if (!Number.isSafeInteger(documento) || documento <= 0 || !MOTIVOS_DOCUMENTO.includes(cuerpo?.motivo)) return error(400, 'Solicitud invalida');
  const url = env('SUPABASE_URL'), anonima = env('SUPABASE_ANON_KEY'), servicio = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonima || !servicio) return error(503, 'Configuracion incompleta');

  let autorizado;
  try {
    const res = await fetch(`${url}/rest/v1/rpc/interno_autorizar_documento`, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { apikey: anonima, Authorization: autorizacion, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_documento: documento, p_motivo: cuerpo.motivo }),
    });
    if (res.status === 401 || res.status === 403) return error(403, 'Acceso denegado');
    if (!res.ok) return error(res.status === 400 ? 404 : 503, res.status === 400 ? 'Documento no disponible' : 'Servicio no disponible');
    autorizado = await res.json();
  } catch { return error(503, 'Servicio no disponible'); }
  if (!rutaDocumentoValida(autorizado?.ruta)) return error(404, 'Documento no disponible');

  try {
    const res = await fetch(`${url}/storage/v1/object/repartidor-documentos/${autorizado.ruta}`, {
      method: 'GET', signal: AbortSignal.timeout(15000),
      headers: { apikey: servicio, Authorization: `Bearer ${servicio}` },
    });
    if (!res.ok) return error(404, 'Documento no disponible');
    const datos = await res.arrayBuffer();
    if (datos.byteLength === 0 || datos.byteLength > MAXIMO_BYTES) return error(404, 'Documento no disponible');
    const extension = autorizado.ruta.split('.').pop();
    return { status: 200, cuerpo: datos, cabeceras: { ...CABECERAS_DOCUMENTO, 'Content-Type': TIPOS[extension],
      'Content-Disposition': `inline; filename="documento.${extension}"` } };
  } catch { return error(503, 'Servicio no disponible'); }
}
