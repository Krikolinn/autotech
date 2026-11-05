// NOTIF-3. Solo entorno Edge; nunca importar este cliente en el navegador.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { compararConstante, crearPlantilla, claveCorreoNotificacion, seleccionarAdaptador, sanearError } from '../_shared/notificaciones-core.js';

const responder = (status: number, datos: unknown) => new Response(JSON.stringify(datos), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return responder(405, { error: 'Metodo no permitido' });
  const secreto = Deno.env.get('NOTIF_CRON_SECRET');
  if (!secreto || !compararConstante(req.headers.get('Authorization') ?? '', `Bearer ${secreto}`)) return responder(401, { error: 'No autorizado' });
  const inicio = Date.now();
  const conteos = { reclamadas: 0, aceptadas: 0, temporales: 0, permanentes: 0, registradas: 0, limiteTiempo: false };
  const adaptador = seleccionarAdaptador(n => Deno.env.get(n), { fetch });
  // El SQL vigente no expone lectura de canales a service_role: compuerta local explícita.
  if (!adaptador.activo || Deno.env.get('NOTIF_CORREO_ACTIVO') !== 'true') return responder(200, { ...conteos, canalInactivo: true });
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), base = Deno.env.get('NOTIF_APP_URL');
  try { const u = new URL(base ?? ''); if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw Error(); }
  catch { return responder(503, { error: 'Configuracion incompleta' }); }
  if (!url || !key) return responder(503, { error: 'Configuracion incompleta' });
  const plazo = inicio + 50000;
  const controlador = new AbortController();
  const timer = setTimeout(() => controlador.abort(), Math.max(1, plazo - Date.now()));
  try {
    const cliente = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (url, init) => fetch(url, { ...init, signal: controlador.signal }) } });
    const { data, error } = await cliente.rpc('notificaciones_reclamar', { p_canal: 'correo', p_limite: 25, p_lease_segundos: 120 });
    if (error) return responder(503, { error: 'Despacho no disponible', ...conteos });
    const filas = (data ?? []).slice(0, 25);
    conteos.reclamadas = filas.length;
    for (const fila of filas) {
      // Reserva tiempo para enviar (10 s) y persistir el resultado antes del límite total.
      if (Date.now() + 12000 >= plazo) { conteos.limiteTiempo = true; break; }
      let envio;
      try {
        const plantilla = crearPlantilla(fila.evento, fila.datos, base ?? '');
        envio = await adaptador.enviar({ para: fila.correo, ...plantilla, claveIdempotencia: await claveCorreoNotificacion(fila) });
      } catch { envio = { resultado: 'permanente', idMensaje: null, codigoError: 'plantilla_invalida', detalle: 'No se pudo construir el aviso' }; }
      const { error: fallo } = await cliente.rpc('notificaciones_registrar_intento', {
        p_id: fila.id, p_resultado: envio.resultado, p_id_mensaje: envio.idMensaje,
        p_codigo_error: envio.codigoError, p_detalle: envio.detalle ? sanearError(envio.detalle) : null, p_reclamo_id: fila.reclamo_id,
      });
      if (envio.resultado === 'aceptada') conteos.aceptadas++;
      else if (envio.resultado === 'temporal') conteos.temporales++;
      else conteos.permanentes++;
      if (!fallo) conteos.registradas++;
      console.log(JSON.stringify({ id: fila.id, evento: fila.evento, resultado: fallo ? 'registro_pendiente' : envio.resultado }));
      if (fallo) return responder(503, { ...conteos, error: 'Registro pendiente' });
    }
    return responder(200, conteos);
  } catch { return responder(503, { ...conteos, limiteTiempo: controlador.signal.aborted, error: 'Despacho interrumpido' }); }
  finally { clearTimeout(timer); }
});
