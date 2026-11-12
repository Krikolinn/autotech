// Delivery: decisiones puras compartidas por interfaz y pruebas, sin efectos externos.
import { aNumeroFinito, escapeHTML } from './logistics-core.js';
export const AVISO_DELIVERY = 'AutoTech Delivery aún no está activo';
export function mensajeDelivery(error) {
  return String(error?.message ?? error).includes('delivery_deshabilitado') ? AVISO_DELIVERY : (error?.message || 'No pudimos completar la operación.');
}
export function segundosOferta(expiraEn, ahora = Date.now()) {
  const fin = Date.parse(expiraEn);
  return Number.isFinite(fin) ? Math.max(0, Math.ceil((fin - ahora) / 1000)) : 0;
}
export function posicionAceptable({ latitude, longitude, accuracy } = {}) {
  const lat = aNumeroFinito(latitude), lng = aNumeroFinito(longitude), precision = aNumeroFinito(accuracy);
  return lat !== null && lat >= -90 && lat <= 90 && lng !== null && lng >= -180 && lng <= 180 && precision !== null && precision >= 0 && precision <= 1000;
}
export function urlNavegacion(latitud, longitud) {
  if (!posicionAceptable({ latitude: latitud, longitude: longitud, accuracy: 0 })) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${Number(latitud)},${Number(longitud)}`;
}
export function estadoPanel(panel, ahora = Date.now()) {
  if (!panel?.perfil) return 'registro';
  if (panel.entrega?.estado === 'recogida') return 'en_camino';
  if (panel.entrega?.estado === 'asignada') return 'asignada';
  if (panel.perfil.estado !== 'aprobado') return 'preparacion';
  if (!panel.habilitado) return 'inactivo';
  if (panel.oferta?.estado === 'ofrecida' && segundosOferta(panel.oferta.expira_en, ahora)) return 'oferta';
  return 'disponible';
}
export function htmlResumenDelivery(entrada) {
  const entrega = entrada.entrega;
  const activa = entrega && ['asignada', 'recogida'].includes(entrega.estado);
  return `${entrega ? `<p>Delivery: ${escapeHTML(entrega.estado)} · ${escapeHTML(entrega.nombre_publico)}</p>` : ''}
    ${!activa && entrada.estado_sub_orden === 'Confirmada' && ['envio_directo', 'auxilio_vial_express'].includes(entrada.modalidad_entrega)
      ? `<button type="button" class="at-btn" data-delivery-solicitar="${escapeHTML(entrada.sub_orden_id)}">Solicitar repartidor</button>` : ''}
    ${entrega?.estado === 'asignada' ? `<button type="button" class="at-btn" data-delivery-cancelar="${escapeHTML(entrega.id)}">Cancelar asignación</button>` : ''}`;
}

const TIPOS_DOCUMENTO = new Set(['identificacion', 'licencia', 'tarjeta_circulacion', 'seguro']);
export function rutaDocumento(tipo, archivo, usuario, aleatorio) {
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' }[archivo?.type];
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (!TIPOS_DOCUMENTO.has(tipo) || !extension || !Number.isFinite(archivo?.size) || archivo.size <= 0 || archivo.size > 5 * 1024 * 1024 || !uuid.test(usuario) || !uuid.test(aleatorio)) throw new Error('Selecciona un JPG, PNG o PDF de hasta 5 MB.');
  return `${usuario}/${tipo}-${aleatorio}.${extension}`;
}
export function csvLiquidaciones(filas) {
  const celda = v => {
    const s = String(v ?? '');
    return `"${(/^[\s]*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""')}"`;
  };
  const columnas = ['id', 'repartidor', 'periodo_inicio', 'periodo_fin', 'total', 'estado', 'referencia_pago'];
  return '\uFEFF' + [columnas, ...(filas ?? []).map(f => columnas.map(c => f[c]))].map(f => f.map(celda).join(',')).join('\r\n');
}
