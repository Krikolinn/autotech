import { createClient } from 'jsr:@supabase/supabase-js@2';
import { verificarFirmaWebhook } from '../_shared/notificaciones-core.js';

const responder = (status: number, datos: unknown) => new Response(JSON.stringify(datos), { status, headers: { 'Content-Type': 'application/json' } });
const TIPOS: Record<string, string> = { 'email.delivered': 'delivered', 'email.bounced': 'bounced', 'email.complained': 'complained', 'email.delivery_delayed': 'delivery_delayed' };
Deno.serve(async (req) => {
  if (req.method !== 'POST') return responder(405, { error: 'Metodo no permitido' });
  const cuerpo = await req.text();
  const id = req.headers.get('svix-id');
  const valida = await verificarFirmaWebhook({ id, timestamp: req.headers.get('svix-timestamp'), firma: req.headers.get('svix-signature'), cuerpo, secreto: Deno.env.get('RESEND_WEBHOOK_SECRET') });
  if (!valida) return responder(401, { error: 'Firma invalida' });
  let evento;
  try { evento = JSON.parse(cuerpo); } catch { return responder(400, { error: 'Evento invalido' }); }
  const tipo = Object.hasOwn(TIPOS, evento?.type) ? TIPOS[evento.type] : null;
  // email.sent solo confirma aceptación, ya registrada por el despachador.
  if (!tipo) return responder(200, { recibido: true });
  if (!id || id.length > 200 || typeof evento.data?.email_id !== 'string' || !evento.data.email_id) return responder(400, { error: 'Evento invalido' });
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return responder(503, { error: 'Configuracion incompleta' });
  const controlador = new AbortController();
  const timer = setTimeout(() => controlador.abort(), 5000);
  try {
    const cliente = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (url, init) => fetch(url, { ...init, signal: controlador.signal }) } });
    const { error } = await cliente.rpc('notificaciones_evento_proveedor', { p_id_evento: id, p_tipo: tipo, p_id_mensaje: evento.data.email_id });
    // No reconocer eventos aún no persistidos: el proveedor debe reintentar (incluye carrera con el envío).
    return error ? responder(503, { error: 'Reintentar evento' }) : responder(200, { recibido: true });
  } catch { return responder(503, { error: 'Reintentar evento' }); }
  finally { clearTimeout(timer); }
});
