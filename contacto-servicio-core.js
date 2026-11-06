import { escapeHTML } from './logistics-core.js';
export const CONSENTIMIENTO_CONTACTO = 'Autorizo que el prestador asignado vea este teléfono solo para coordinar este servicio. Puedo retirarlo en cualquier momento; al cerrarse el servicio AutoTech deja de mostrarlo. Quien ya lo consultó pudo haberlo anotado.';
export const MENSAJES_CONTACTO = Object.freeze({ en_camino: 'Voy en camino', llegada_estimada: 'Llego en ~N min', en_el_lugar: 'Estoy en el lugar', confirmar_punto: 'Necesito confirmar el punto de encuentro', inconveniente: 'Tengo un inconveniente, necesito comunicarme', solicita_contacto: 'El cliente solicita que lo contacten', en_lugar_seguro: 'Estoy en un lugar seguro' });
export const codigosContacto = lado => lado === 'cliente' ? ['solicita_contacto', 'confirmar_punto', 'inconveniente', 'en_lugar_seguro'] : ['en_camino', 'llegada_estimada', 'en_el_lugar', 'confirmar_punto', 'inconveniente'];
export const contactoNoDisponible = error => ['PGRST202', '42883'].includes(error?.code);
export function errorContacto(error) {
  if (error?.message === 'limite_mensajes') return 'Espera antes de enviar otro mensaje. Hay un límite de 30 mensajes por servicio y de un mismo aviso cada 2 minutos.';
  if (error?.message === 'consentimiento_requerido') return 'Marca la casilla de consentimiento para compartir tu teléfono.';
  if (error?.message === 'contacto_privado_no_disponible') return 'Compartir tu teléfono todavía no está disponible. Usa el teléfono del prestador.';
  if (error?.message === 'telefono_invalido') return 'Escribe un teléfono de 10 dígitos.';
  return 'No se pudo consultar o actualizar el contacto del servicio.';
}
export function minutosContacto(codigo, valor) {
  if (codigo !== 'llegada_estimada') return null;
  const n = Number(valor);
  if (![5, 10, 15, 20, 30, 45, 60, 90].includes(n)) throw new Error('Selecciona los minutos que deseas declarar.');
  return n;
}
export function htmlContacto(lado, datos = null) {
  const boton = (accion, texto, extra = '') => `<button type="button" data-contacto-accion="${accion}" ${extra}>${escapeHTML(texto)}</button>`;
  const telefono = /^\d{10}$/.test(datos?.telefono ?? '') ? datos.telefono : null;
  const llamada = telefono ? `<a href="tel:${telefono}">Llamar</a>` : '';
  const consentimiento = lado === 'cliente' ? `<p>${escapeHTML(datos?.nombre_comercial ?? '')}</p>${llamada}${datos?.telefono_verificado === false ? '<p>Teléfono registrado por el negocio</p>' : ''}
    ${datos?.puede_compartir === false ? '<p>Compartir tu teléfono todavía no está disponible. Usa el teléfono del prestador.</p>' : `<label><input type="checkbox" data-contacto-consentimiento> ${CONSENTIMIENTO_CONTACTO}</label>
    <label class="at-field">Tu teléfono <input type="tel" inputmode="tel" autocomplete="tel" class="search-input" data-contacto-telefono></label>
    ${boton('compartir', 'Compartir teléfono')}${boton('retirar', 'Dejar de compartir')}
    <p>${datos?.compartido ? `Compartes tu teléfono terminado en ${escapeHTML(datos.ultimos_dos ?? '')}.` : 'No compartes tu teléfono.'}</p>`}`
    : `${boton('ver', 'Ver contacto')}${datos ? llamada || '<p>El cliente no compartió su teléfono</p>' : ''}`;
  return `<h4>Contacto del servicio</h4>${consentimiento}<div class="contacto-rapidos">${codigosContacto(lado).map(c =>
    (c === 'llegada_estimada' ? '<label class="at-field">Minutos declarados <select class="search-input" data-contacto-minutos><option value="">Selecciona minutos</option>' + [5, 10, 15, 20, 30, 45, 60, 90].map(n => `<option value="${n}">${n} min</option>`).join('') + '</select></label>' : '') + boton('mensaje', MENSAJES_CONTACTO[c], `data-codigo="${c}"`)).join('')}</div>
    <ol>${(datos?.mensajes ?? []).map(m => `<li>${escapeHTML(m.lado === 'cliente' ? 'Cliente' : 'Prestador')}: ${escapeHTML(m.codigo === 'llegada_estimada' && Number.isInteger(m.minutos) ? `Llego en ~${m.minutos} min` : MENSAJES_CONTACTO[m.codigo] ?? '')}</li>`).join('')}</ol><p data-contacto-resultado role="status"></p>`;
}
export const htmlContenedorContacto = (id, lado) => `<section class="at-section contacto-servicio" data-contacto-id="${escapeHTML(id)}" data-contacto-lado="${lado}">${htmlContacto(lado)}</section>`;
