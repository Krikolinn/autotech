/* NOTIF-3: núcleo compartido por navegador, Node y Deno. Sin E/S al importar. */
export const PIE_AVISO = 'Este aviso es informativo; la información vigente está en AutoTech.';
export const AVISO_CORREO = 'Por ahora los avisos se ven dentro de AutoTech. Los avisos por correo se activarán cuando AutoTech configure su proveedor.';
export const EVENTOS_NOTIFICACION = Object.freeze({
  delivery_oferta: ['Nueva oferta de entrega', 'Nueva oferta de entrega. Consulta el panel de AutoTech.'],
  delivery_asignada: ['Repartidor asignado', 'Repartidor asignado. Consulta el panel de AutoTech.'],
  delivery_en_camino: ['Repartidor en camino', 'Repartidor en camino. Consulta el panel de AutoTech.'],
  delivery_entregada: ['Entrega confirmada', 'Entrega confirmada. Consulta el panel de AutoTech.'],
  delivery_cancelada: ['Entrega cancelada', 'Entrega cancelada. Consulta el panel de AutoTech.'],
  delivery_documento_revisado: ['Revisión del repartidor', 'Revisión del repartidor. Consulta el panel de AutoTech.'],
  delivery_liquidacion: ['Actualización de liquidación', 'Actualización de liquidación. Consulta el panel de AutoTech.'],
  delivery_incidente: ['Actualización de incidente', 'Hay una actualización de tu incidente. Una persona de AutoTech atenderá el caso. Consulta el panel de AutoTech.'],
  delivery_impugnacion: ['Actualización de impugnación', 'Actualización de impugnación. Consulta el panel de AutoTech.'],
  pedido_nuevo: ['Nuevo pedido pendiente', 'Hay un pedido pendiente de respuesta.'],
  pedido_confirmado: ['Pedido confirmado', 'Tu pedido fue confirmado.'],
  pedido_rechazado: ['Pedido rechazado', 'Tu pedido fue rechazado. Consulta el detalle en AutoTech.'],
  pedido_listo: ['Pedido listo', 'Hay una actualización de entrega o retiro de tu pedido.'],
  pedido_vencido: ['Pedido vencido', 'El plazo de tu pedido venció.'],
  pedido_entregado: ['Pedido entregado', 'Tu pedido figura como entregado.'],
  pedido_cancelado_cliente: ['Pedido cancelado por el cliente', 'El cliente canceló un pedido.'],
  reserva_por_vencer: ['Reserva por vencer', 'Hay una reserva cuyo plazo está próximo a vencer.'],
  auxilio_solicitud_nueva: ['Nueva solicitud de auxilio', 'Hay una solicitud elegible para tu negocio.'],
  oferta_recibida: ['Nueva oferta recibida', 'Recibiste una oferta para tu solicitud.'],
  oferta_aceptada: ['Oferta aceptada', 'Tu oferta fue aceptada. Revisa el panel del prestador.'],
  oferta_no_elegida: ['Oferta no elegida', 'Tu oferta no fue elegida.'],
  servicio_mensaje: ['Mensaje del servicio', 'Hay un nuevo aviso de coordinación en tu servicio.'],
  servicio_en_camino: ['Prestador en camino', 'El prestador está en camino.'],
  servicio_iniciado: ['Servicio iniciado', 'Tu servicio figura como iniciado.'],
  servicio_completado: ['Servicio completado', 'Tu servicio figura como completado.'],
  servicio_cancelado: ['Servicio cancelado', 'El servicio fue cancelado. Consulta el detalle en AutoTech.'],
  servicio_vencido: ['Solicitud vencida', 'El plazo de la solicitud venció.'],
  invitacion_personal: ['Invitación a un equipo', 'Tienes una invitación para unirte a un equipo. El administrador comparte el enlace de invitación contigo.'],
  alta_comercial_cambio: ['Actualización de tu negocio', 'El estado de tu alta comercial cambió. Revisa Mi negocio.'],
});
export const escaparHTML = valor => String(valor).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function sanearError(texto) {
  return String(texto ?? '')
    .replace(/\S+@\S+/g, '[omitido]')
    .replace(/\b(?:bearer\s+\S+|(?:token|secret|api[_-]?key|authorization|rfc|clabe|latitud|longitud|coordenadas)\s*[:=]?\s*[^\s,;]+)/gi, '[omitido]')
    .replace(/\b[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\b|\b[a-f\d]{16,}\b|[\w+/=-]{24,}/gi, '[omitido]')
    .replace(/\b[A-ZÑ&]{3,4}\d{6}[A-Z\d]{3}\b/gi, '[omitido]')
    .replace(/[+-]?\d{1,3}\.\d+|\b\d{7,}\b/g, '[omitido]')
    .replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 200);
}
export function destinoNotificacion(n) {
  if (n.evento.startsWith('delivery_') && (n.datos?.tipo === 'repartidor' || ['delivery_oferta', 'delivery_documento_revisado', 'delivery_liquidacion', 'delivery_impugnacion'].includes(n.evento))) return 'repartidor';
  if (n.evento === 'alta_comercial_cambio' || n.evento === 'invitacion_personal') return 'mi-negocio';
  if (!Object.hasOwn(n, 'tipo_negocio') && ['servicio_cancelado', 'servicio_vencido'].includes(n.evento)) return 'notificaciones';
  if (n.tipo_negocio === 'establecimiento' || ['auxilio_solicitud_nueva', 'oferta_aceptada', 'oferta_no_elegida'].includes(n.evento)) return 'prestador';
  if (n.tipo_negocio === 'refaccionaria' || ['pedido_nuevo', 'pedido_cancelado_cliente'].includes(n.evento) || n.datos?.tipo === 'respuesta_negocio') return 'erp';
  if (n.evento.startsWith('servicio_') || n.evento === 'oferta_recibida') return 'auxilio';
  return 'pedidos';
}
export function crearPlantilla(evento, datos = {}, baseApp = '', contexto = {}) {
  const plantilla = EVENTOS_NOTIFICACION[evento];
  if (!Object.hasOwn(EVENTOS_NOTIFICACION, evento)) throw new Error('evento_desconocido');
  const url = new URL(baseApp);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('base_app_invalida');
  url.search = ''; url.hash = '';
  url.hash = `avisos=${destinoNotificacion({ ...contexto, evento, datos })}`;
  // Solo una referencia numérica corta y un nombre saneado; jamás interpolar JSON libre.
  const ref = datos.pedido ?? datos.solicitud;
  const referencia = /^\d{1,12}$/.test(String(ref)) ? ` Referencia #${ref}.` : '';
  const negocio = evento === 'invitacion_personal' && typeof datos.negocio === 'string' ? ` Equipo: ${sanearError(datos.negocio).slice(0, 80)}.` : '';
  const asunto = plantilla[0], cuerpo = plantilla[1] + referencia + negocio, enlace = url.href;
  return { asunto, cuerpo, enlace, texto: `${cuerpo}\n\nAbrir AutoTech: ${enlace}\n\n${PIE_AVISO}`,
    html: `<p>${escaparHTML(cuerpo)}</p><p><a href="${escaparHTML(enlace)}">Abrir AutoTech</a></p><p>${escaparHTML(PIE_AVISO)}</p>` };
}
// La clave SQL agrupa un evento para varios destinatarios. El proveedor necesita
// una clave por fila; incluir el id evita colisiones sin incorporar el correo.
export async function claveCorreoNotificacion({ id, clave_idempotencia }) {
  const prefijo = `notificacion:${id}:`;
  const clave = prefijo + clave_idempotencia;
  if (clave.length <= 256) return clave;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clave)));
  return prefijo + Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
}
export function clasificarRespuestaProveedor(status, cuerpo) {
  if (status == null || status === 0 || cuerpo?.name === 'TimeoutError' || cuerpo?.name === 'AbortError') return 'temporal';
  if (status >= 200 && status < 300) return 'aceptada';
  // Resend diferencia una petición concurrente de reutilizar una clave con otro payload.
  if (status === 409 && cuerpo?.name === 'concurrent_idempotent_requests') return 'temporal';
  return status === 429 || status >= 500 ? 'temporal' : 'permanente';
}
export function compararConstante(a, b) {
  const x = new TextEncoder().encode(String(a)), y = new TextEncoder().encode(String(b));
  let distinto = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) distinto |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return distinto === 0;
}
export async function verificarFirmaWebhook({ id, timestamp, firma, cuerpo, secreto, ahora = Date.now() }) {
  try {
    if (!id || !/^\d+$/.test(timestamp ?? '') || !firma || !secreto?.startsWith('whsec_') || Math.abs(ahora / 1000 - Number(timestamp)) > 300) return false;
    const bytes = Uint8Array.from(atob(secreto.slice(6)), c => c.charCodeAt(0));
    if (!bytes.length) return false;
    const key = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const hash = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${cuerpo}`)));
    const esperada = btoa(String.fromCharCode(...hash));
    let valida = 0;
    for (const candidata of firma.split(/\s+/)) {
      if (candidata.startsWith('v1,')) valida |= Number(compararConstante(esperada, candidata.slice(3)));
    }
    return Boolean(valida);
  } catch { return false; }
}
const resultado = (estado, id = null, codigo = null, detalle = null) => ({ resultado: estado, idMensaje: id, codigoError: codigo, detalle });
/** @param {(nombre: string) => (string | undefined)} env
 * @param {{fetch?: typeof globalThis.fetch, timeoutMs?: number}} opciones */
export function seleccionarAdaptador(env = () => undefined, opciones = {}) {
  const nombre = env('NOTIF_PROVEEDOR') || 'desactivado';
  if (!['registro', 'resend'].includes(nombre)) return { nombre: 'desactivado', activo: false,
    enviar: async () => resultado('permanente', null, 'canal_inactivo') };
  // El ensayo marca avisos como aceptados sin enviarlos: exige una segunda confirmación explícita.
  if (nombre === 'registro' && env('NOTIF_PERMITIR_REGISTRO') !== 'true') return { nombre: 'desactivado', activo: false,
    enviar: async () => resultado('permanente', null, 'proveedor_desactivado', 'Proveedor desactivado') };
  if (nombre === 'registro') return { nombre, activo: true, enviar: async ({ claveIdempotencia }) => {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(claveIdempotencia)));
    return resultado('aceptada', `registro-${Array.from(hash, b => b.toString(16).padStart(2, '0')).join('')}`);
  } };
  const clave = env('RESEND_API_KEY'), remitente = env('NOTIF_REMITENTE');
  return { nombre, activo: Boolean(clave && remitente), enviar: async ({ para, asunto, texto, html, claveIdempotencia }) => {
    if (!clave || !remitente) return resultado('permanente', null, 'configuracion_incompleta');
    if (!claveIdempotencia || claveIdempotencia.length > 256 || /[\r\n]/.test(claveIdempotencia)) return resultado('permanente', null, 'idempotencia_invalida');
    const controlador = new AbortController();
    const timer = setTimeout(() => controlador.abort(), Math.min(10000, opciones.timeoutMs ?? 10000));
    try {
      const respuesta = await (opciones.fetch ?? globalThis.fetch)('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${clave}`, 'Content-Type': 'application/json', 'Idempotency-Key': claveIdempotencia },
        body: JSON.stringify({ from: remitente, to: [para], subject: asunto, text: texto, html }), signal: controlador.signal,
      });
      const cuerpo = await respuesta.json().catch(() => ({}));
      const estado = clasificarRespuestaProveedor(respuesta.status, cuerpo);
      if (estado === 'aceptada') return typeof cuerpo.id === 'string' && cuerpo.id.length > 0
        ? resultado(estado, cuerpo.id) : resultado('temporal', null, 'respuesta_sin_id');
      // No guardar mensajes libres del proveedor: pueden repetir el payload o credenciales.
      return resultado(estado, null, `http_${respuesta.status}`, `Proveedor respondió HTTP ${respuesta.status}`);
    } catch { return resultado('temporal', null, controlador.signal.aborted ? 'timeout' : 'red', 'No se obtuvo respuesta del proveedor'); }
    finally { clearTimeout(timer); }
  } };
}
