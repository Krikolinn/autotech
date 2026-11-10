/* Solicitudes de auxilio: validación y presentación puras, sin DOM ni RPC. */
import { escapeHTML } from './logistics-core.js';
import { htmlContenedorContacto } from './contacto-servicio-core.js';

export const SERVICIO_NO_ACTIVADO = 'Las solicitudes de auxilio aún no están activadas.';
export const ETIQUETAS_ESTADO_SOLICITUD = Object.freeze({
  abierta: 'Buscando prestador', con_ofertas: 'Tienes ofertas', aceptada: 'Prestador asignado',
  en_camino: 'Prestador en camino', en_servicio: 'Trabajo en curso', completada: 'Servicio completado',
  cancelada_cliente: 'Cancelada por el cliente', cancelada_proveedor: 'Cancelada por el prestador',
  sin_cobertura: 'Sin cobertura', vencida: 'Solicitud vencida',
});
export const ETIQUETAS_ESTADO_OFERTA = Object.freeze({
  enviada: 'Oferta enviada', aceptada: 'Oferta aceptada', rechazada: 'Oferta rechazada',
  retirada: 'Oferta retirada', descartada: 'Oferta descartada', vencida: 'Oferta vencida',
});
const ERRORES = Object.freeze({
  peligro_inmediato: 'Ponte a salvo, llama al 911 y confirma que ya estás a salvo o ya pediste ayuda.',
  solo_grua_o_traslado: 'En vía rápida solicita grúa o traslado a taller.',
  solicitud_activa_existente: 'Ya tienes una solicitud activa. Revísala en Mis solicitudes.',
  limite_solicitudes: 'Alcanzaste el límite de solicitudes por hora. Intenta más tarde.',
  oferta_no_vigente: 'La oferta ya no está vigente. Actualiza tus solicitudes.',
  proveedor_no_disponible: 'El prestador ya no está disponible. Actualiza para ver otras ofertas.',
  solicitud_no_vigente: 'La solicitud ya no está vigente para esta acción. Actualiza la lista.',
  oferta_existente: 'Ya enviaste una oferta vigente para esta solicitud.',
  transicion_invalida: 'Ese cambio de estado no está permitido. Actualiza la lista.',
  motivo_obligatorio: 'Indica el motivo por el que no puedes atender la solicitud.',
  estado_invalido: 'El estado actual no permite esta acción. Actualiza la lista.',
  codigo_no_disponible: 'El código de cierre no está disponible. El cliente puede generar otro.',
  datos_invalidos: 'Revisa los datos y los límites de los campos.',
  coordenadas_invalidas: 'La ubicación no es válida. Confírmala con GPS o en el mapa.',
  configuracion_invalida: 'La configuración del servicio no está disponible. Intenta más tarde.',
  ofertas_vigentes: 'La solicitud aún tiene ofertas vigentes. Actualiza la lista.',
  limite_invalido: 'El límite de consulta no es válido.',
});
export function mensajeErrorServicio(error) {
  // RPC (PGRST202/42883) o tabla (PGRST205/42P01) inexistentes: las migraciones SRV aún no están aplicadas.
  if (['PGRST202', '42883', 'PGRST205', '42P01'].includes(String(error?.code))) return SERVICIO_NO_ACTIVADO;
  if (String(error?.code) === '42501') return 'No tienes permiso para realizar esta acción. Revisa tu sesión y tu establecimiento.';
  const texto = typeof error === 'string' ? error : [error?.message, error?.details].filter(Boolean).join(' ');
  const buscar = valor => Object.keys(ERRORES).find(k => new RegExp(`\\b${k}\\b`).test(valor ?? ''));
  const clave = buscar(error?.hint) ?? buscar(texto);
  return ERRORES[clave] ?? 'No se pudo realizar la acción. Intenta de nuevo.';
}

export function categoriasPermitidas(categorias = [], { enViaRapida = false } = {}) {
  return categorias.filter(c => c.activa === true && (!enViaRapida || c.requiere_remolque === true))
    .slice().sort((a, b) => (a.orden ?? Infinity) - (b.orden ?? Infinity) || String(a.nombre).localeCompare(String(b.nombre), 'es'));
}
const longitud = texto => [...texto].length;
const textoValido = (valor, min, max) => typeof valor === 'string' && longitud(valor.trim()) >= min && longitud(valor.trim()) <= max;
const opcionalValido = (valor, max) => valor == null || (typeof valor === 'string' && longitud(valor) <= max);

// categoria es una fila del catálogo público, para comprobar también sus banderas.
export function validarSolicitud({ categoria, descripcion, enViaRapida, hayPeligro, emergenciaAtendida,
  consentimientoUbicacion, origen, referencia } = {}) {
  const errores = [];
  if (!categoria || categoria.activa !== true || typeof categoria.clave !== 'string' || !categoria.clave.trim()) errores.push('Elige una categoría activa.');
  if (!textoValido(descripcion, 3, 1000)) errores.push('Describe lo que necesitas con entre 3 y 1000 caracteres.');
  if (typeof enViaRapida !== 'boolean' || typeof hayPeligro !== 'boolean') errores.push('Confirma las condiciones de seguridad.');
  if (enViaRapida && categoria?.requiere_remolque !== true) errores.push(ERRORES.solo_grua_o_traslado);
  if (hayPeligro && emergenciaAtendida !== true) errores.push(ERRORES.peligro_inmediato);
  if (consentimientoUbicacion !== true) errores.push('Autoriza compartir tu ubicación con el prestador que aceptes.');
  if (origen?.estado !== 'confirmada' || !Number.isFinite(origen.lat) || !Number.isFinite(origen.lng)
    || Math.abs(origen.lat) > 90 || Math.abs(origen.lng) > 180) errores.push('Confirma tu ubicación con GPS o en el mapa.');
  // Un GPS con margen de kilómetros no sirve para que un prestador llegue: se pide elegir el punto.
  else if (origen.aproximada === true) errores.push('Tu ubicación GPS es aproximada (margen mayor a 1 km). Elige tu punto en el mapa o una dirección guardada.');
  if (!opcionalValido(referencia, 300)) errores.push('La referencia debe tener como máximo 300 caracteres.');
  return { ok: !errores.length, errores, solicitud: errores.length ? null : {
    categoria: categoria.clave, descripcion: descripcion.trim(), latitud: origen.lat, longitud: origen.lng,
    referencia_ubicacion: referencia ?? null, en_via_rapida: enViaRapida, hay_peligro: hayPeligro,
    ...(hayPeligro ? { emergencia_atendida: true } : {}),
  } };
}

export function validarOferta({ precio, trasladaIva, alcance, tiempo, condiciones } = {}) {
  const errores = [];
  const traslada = trasladaIva === 'si' || trasladaIva === true ? true
    : trasladaIva === 'no' || trasladaIva === false ? false : null;
  if (traslada === null) errores.push('Indica si trasladas IVA en este servicio');
  // Acepta valores de formulario y números; evita coerciones de booleanos u objetos.
  const numero = v => typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN;
  const importe = numero(precio);
  const decimales = /^\d+(?:\.\d{1,2})?$/.test(String(importe));
  if (!Number.isFinite(importe) || importe <= 0 || importe > 100000 || !decimales) errores.push('El precio debe ser mayor a 0 y hasta 100000 MXN, con máximo 2 decimales.');
  if (!textoValido(alcance, 3, 500)) errores.push('El alcance debe tener entre 3 y 500 caracteres.');
  const minutos = tiempo == null || tiempo === '' ? null : numero(tiempo);
  if (minutos !== null && (!Number.isInteger(minutos) || minutos < 1 || minutos > 600)) errores.push('El tiempo estimado debe ser un entero entre 1 y 600 minutos o quedar vacío.');
  if (!opcionalValido(condiciones, 500)) errores.push('Las condiciones deben tener como máximo 500 caracteres.');
  return { ok: !errores.length, errores, oferta: errores.length ? null : {
    precio: importe, traslada_iva: traslada, alcance: alcance.trim(), tiempo_estimado_min: minutos, condiciones: condiciones ?? null,
  } };
}

export function accionesCliente(solicitud = {}) {
  const responde = ['abierta', 'con_ofertas'].includes(solicitud.estado);
  return {
    ofertas: (solicitud.ofertas ?? []).filter(o => responde && o.estado === 'enviada').map(o => ({ id: o.id, aceptar: true, rechazar: true })),
    cancelar: ['abierta', 'con_ofertas', 'aceptada', 'en_camino'].includes(solicitud.estado),
    verCodigo: ['aceptada', 'en_camino', 'en_servicio'].includes(solicitud.estado),
    aviso: solicitud.estado === 'en_servicio' ? 'El trabajo ya comenzó; para cancelar habla con el prestador' : '',
  };
}

export function htmlAvisoSeguridad() {
  return '<p class="servicios-aviso" role="note">Si hay choque, humo, fuego, personas lesionadas o tu vehículo está en un carril de circulación: ponte a salvo, enciende intermitentes y coloca triángulos solo si es seguro, y llama al <a href="tel:911" class="underline font-bold">911</a>.</p>';
}
const fecha = valor => {
  const d = new Date(valor ?? '');
  return Number.isFinite(d.getTime()) ? d.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : 'Sin fecha';
};
const boton = (accion, id, texto, etiqueta = texto) => `<button type="button" class="btn-secondary px-3 py-2 rounded-xl" data-accion="${escapeHTML(accion)}" data-id="${escapeHTML(id)}" aria-label="${escapeHTML(etiqueta)}">${escapeHTML(texto)}</button>`;
const demo = dato => dato.es_demo === true ? '<span class="at-badge at-badge-demo badge badge-orange">DEMO · no verificado como negocio real</span>' : '';
const estadoSolicitud = estado => `<span class="at-badge">${escapeHTML(ETIQUETAS_ESTADO_SOLICITUD[estado] ?? String(estado ?? '—').replaceAll('_', ' '))}</span>`;
const banderas = s => `${s.en_via_rapida ? '<span class="at-badge badge">Vía rápida</span>' : ''} ${s.hay_peligro ? '<span class="at-badge badge">Peligro reportado</span>' : ''} ${demo(s)}`;

export function htmlOfertaCliente(oferta, { puedeResponder = false } = {}) {
  const e = oferta.establecimiento ?? {};
  const dinero = valor => escapeHTML(Number.isFinite(Number(valor)) ? Number(valor).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : 'Sin precio');
  // Solo presentar el desglose declarado por el servidor, sin calcular ni sumar IVA.
  const importeFiscalValido = valor => (typeof valor === 'number' || (typeof valor === 'string' && valor.trim() !== ''))
    && Number.isFinite(Number(valor)) && Number(valor) >= 0;
  const desglose = oferta.traslada_iva === true && importeFiscalValido(oferta.iva) && importeFiscalValido(oferta.importe_neto)
    ? `<p>Incluye IVA: $${dinero(oferta.iva)} (neto $${dinero(oferta.importe_neto)})</p>`
    : oferta.traslada_iva === false ? '<p>El prestador declara que no traslada IVA</p>' : '';
  return `<div class="at-card servicios-tarjeta">
    <h4 class="font-bold">${escapeHTML(e.nombre)} ${demo(e)} ${e.verificado === true && e.es_demo !== true ? '<span class="at-badge badge">Verificado</span>' : ''}</h4>
    <p>${escapeHTML(ETIQUETAS_ESTADO_OFERTA[oferta.estado] ?? oferta.estado)}</p>
    <p class="font-bold"><strong>Total a pagar al prestador: $${dinero(oferta.precio)} MXN</strong></p>
    ${desglose}<p>Importe cobrado directamente por el prestador</p>
    <p>Alcance: ${escapeHTML(oferta.alcance)}</p><p>Condiciones: ${escapeHTML(oferta.condiciones || 'Sin condiciones declaradas')}</p>
    <p>${oferta.tiempo_estimado_min != null ? `Tiempo estimado declarado por el prestador: ${escapeHTML(oferta.tiempo_estimado_min)} min` : 'El prestador no declaró tiempo estimado'}</p>
    <p>Vigencia: ${escapeHTML(fecha(oferta.expira_en))}</p>
    ${puedeResponder && oferta.estado === 'enviada' ? `<div class="servicios-acciones">${boton('aceptar', oferta.id, 'Aceptar oferta', `Aceptar oferta de ${e.nombre ?? 'prestador'}`)}${boton('rechazar', oferta.id, 'Rechazar oferta', `Rechazar oferta de ${e.nombre ?? 'prestador'}`)}</div>` : ''}
  </div>`;
}
export function htmlMisSolicitudes(solicitudes = [], { codigos = {}, nombresCategoria = {} } = {}) {
  if (!solicitudes.length) return '<p>Aún no tienes solicitudes.</p>';
  return solicitudes.map(s => {
    const acciones = accionesCliente(s);
    const codigo = acciones.verCodigo ? codigos[s.id] : null;
    return `<article class="at-card servicios-tarjeta"><h3 class="font-bold">${estadoSolicitud(s.estado)} ${demo(s)}</h3>
      <p>Categoría: ${escapeHTML(nombresCategoria[s.categoria] ?? s.categoria)} · ${escapeHTML(fecha(s.creada_en))}</p><p>${escapeHTML(s.descripcion)}</p>
      ${s.estado === 'sin_cobertura' ? `<p>${escapeHTML(s.motivo_estado === 'fuera_de_zona' ? 'La ubicación está fuera de la zona de cobertura.' : 'No hay prestadores disponibles para esta categoría y ubicación.')}</p>` : ''}
      ${(s.ofertas ?? []).map(o => htmlOfertaCliente(o, { puedeResponder: acciones.ofertas.some(a => a.id === o.id) })).join('')}
      <div class="servicios-acciones">${acciones.cancelar ? boton('cancelar', s.id, 'Cancelar solicitud') : ''}
      ${acciones.verCodigo ? boton('codigo', s.id, 'Ver código de cierre') : ''}</div>
      ${acciones.aviso ? `<p>${escapeHTML(acciones.aviso)}</p>` : ''}
      ${codigo ? `<p class="servicios-codigo">${escapeHTML(codigo)}</p><p>Dáselo al prestador solo cuando el trabajo esté terminado</p>${boton('regenerar', s.id, 'Generar otro código')}` : ''}
    ${['aceptada','en_camino','en_servicio'].includes(s.estado) ? htmlContenedorContacto(s.id, 'cliente') : ''}</article>`;
  }).join('');
}

const campo = (nombre, etiqueta, atributos = '') => `<label class="at-field">${escapeHTML(etiqueta)} <input name="${escapeHTML(nombre)}" aria-label="${escapeHTML(etiqueta)}" class="search-input w-full px-3 py-2 rounded-xl" ${atributos}></label>`;
const area = (nombre, etiqueta, max, requerido = false, min = 3) => `<label class="at-field">${escapeHTML(etiqueta)} <textarea name="${escapeHTML(nombre)}" aria-label="${escapeHTML(etiqueta)}" class="search-input w-full px-3 py-2 rounded-xl" maxlength="${escapeHTML(max)}"${requerido ? ` required minlength="${escapeHTML(min)}"` : ''}></textarea></label>`;
export function htmlBandejaProveedor(bandeja = {}, { establecimientoId, nombresCategoria = {} } = {}) {
  const disponible = bandeja.puede_ofertar === true;
  // Proyección explícita: nunca serializar abiertas, su referencia ni sus coordenadas.
  const abiertas = (bandeja.abiertas ?? []).map(s => `<article class="at-card servicios-tarjeta">
    <h4 class="font-bold">${escapeHTML(nombresCategoria[s.categoria] ?? s.categoria)} ${banderas(s)}</h4><p>${escapeHTML(s.descripcion)}</p>
    <p>≈ ${escapeHTML(s.distancia_aprox_km)} km del centro de tu cobertura</p><p>Vigencia: ${escapeHTML(fecha(s.expira_en))}</p>
    ${s.oferta?.estado === 'enviada' ? htmlOfertaCliente(s.oferta) + boton('retirar', s.oferta.id, 'Retirar') : disponible ? `<form data-formulario="oferta" data-id="${escapeHTML(s.id)}" data-establecimiento="${escapeHTML(establecimientoId)}" class="at-section at-form-grid servicios-formulario">
      ${campo('precio', 'Total que pagará el cliente (MXN)', 'type="number" min="0.01" max="100000" step="0.01" required')}
      <label>¿Trasladas IVA en este servicio? <select name="trasladaIva" aria-label="¿Trasladas IVA en este servicio?" class="search-input w-full px-3 py-2 rounded-xl" required>
        <option value="">Selecciona una opción</option><option value="si">Sí: el total ya incluye IVA</option>
        <option value="no">No traslado IVA (según mi régimen)</option></select></label>
      <p>Lo declaras tú según tu régimen fiscal; AutoTech no lo determina.</p>
      ${area('alcance', 'Alcance del servicio', 500, true)}
      ${campo('tiempo', 'Tiempo estimado en minutos (opcional)', 'type="number" min="1" max="600" step="1"')}
      ${area('condiciones', 'Condiciones', 500)}<p>El cliente paga directamente al prestador. AutoTech no procesa pagos.</p>
      <button class="btn-primary px-3 py-2 rounded-xl" type="submit">Enviar oferta</button></form>` : ''}
  </article>`).join('');
  const asignadas = (bandeja.asignadas ?? []).map(s => {
    const transiciones = Array.isArray(s.transiciones) ? s.transiciones : [];
    const activa = ['aceptada', 'en_camino', 'en_servicio'].includes(s.estado);
    const coordenadasValidas = Number.isFinite(s.latitud) && Number.isFinite(s.longitud) && Math.abs(s.latitud) <= 90 && Math.abs(s.longitud) <= 180;
    const coordenadas = activa && coordenadasValidas ? `${s.latitud},${s.longitud}` : null;
    return `<article class="at-card servicios-tarjeta"><h4 class="font-bold">${estadoSolicitud(s.estado)} · ${escapeHTML(nombresCategoria[s.categoria] ?? s.categoria)} ${banderas(s)}</h4>
      <p>${escapeHTML(s.descripcion)}</p>
      ${coordenadas ? `<p>Referencia: ${escapeHTML(s.referencia_ubicacion || 'Sin referencia')}</p>
        <a class="underline" href="geo:${escapeHTML(coordenadas)}">Abrir en la app de mapas de tu dispositivo</a>
        <button type="button" class="btn-secondary px-3 py-2 rounded-xl" data-accion="copiar-coordenadas" data-coordenadas="${escapeHTML(coordenadas)}">Copiar coordenadas</button>`
        : `<p>${activa ? 'Ubicación no disponible' : 'La ubicación ya no está disponible'}</p>`}
      ${s.oferta ? htmlOfertaCliente(s.oferta) : ''}<div class="servicios-acciones">
      ${['en_camino', 'en_servicio'].filter(t => transiciones.includes(t)).map(t => boton(t, s.id, t === 'en_camino' ? 'Voy en camino' : 'Comenzar trabajo')).join('')}</div>
      ${transiciones.includes('cancelada_proveedor') ? `<form data-formulario="cancelar-proveedor" data-id="${escapeHTML(s.id)}" class="at-section at-form-grid servicios-formulario">
      ${area('motivo', 'Motivo de cancelación (obligatorio)', 1000, true, 1)}<button type="submit" class="btn-secondary px-3 py-2 rounded-xl">Cancelar atención</button></form>` : ''}
      ${s.estado === 'en_servicio' ? `<form data-formulario="completar" data-id="${escapeHTML(s.id)}" class="at-section at-form-grid servicios-formulario">
      ${campo('codigo', 'Código del cliente', `type="text" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" autocomplete="off" required aria-describedby="servicios-codigo-ayuda-${escapeHTML(s.id)}"`)}
      <p id="servicios-codigo-ayuda-${escapeHTML(s.id)}">6 dígitos que te dicta el cliente al terminar el trabajo</p>
      <label><input name="cobro_reportado" type="checkbox" aria-label="Recibí el pago directamente del cliente"> Recibí el pago directamente del cliente</label>
      <p>AutoTech no procesa pagos. La casilla reporta si recibiste el pago; el código confirma el fin del trabajo.</p>
      <button type="submit" class="btn-primary px-3 py-2 rounded-xl">Completar servicio</button></form>` : ''}
    ${['aceptada','en_camino','en_servicio'].includes(s.estado) ? htmlContenedorContacto(s.id, 'prestador') : ''}</article>`;
  }).join('');
  return `<p>Disponible para ofertar: ${disponible ? 'sí' : 'no'}</p>${!disponible ? '<p>Debes declarar disponibilidad para enviar ofertas.</p>' : ''}
    <h3 class="font-bold">Solicitudes abiertas</h3>${abiertas || '<p>No hay solicitudes abiertas en tu cobertura.</p>'}
    <h3 class="font-bold">Asignadas</h3>${asignadas || '<p>No tienes solicitudes asignadas.</p>'}`;
}
