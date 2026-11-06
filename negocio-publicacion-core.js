import { detallesTecnicos, etiquetasEstados } from './ui-sistema-diseno.js';
// Presentación pura del estado autorizado por el servidor.
const e = valor => String(valor ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const AVISO_PUBLICACION_NO_DISPONIBLE = 'La preparación del negocio estará disponible cuando AutoTech habilite este módulo.';
export const esPublicacionNoDisponible = error => ['PGRST202', '42883'].includes(error?.code);
const etiquetas = Object.freeze({ horario: 'Horario configurado o atención 24 h', productos: 'Producto activo con existencia',
  capacidades: 'Capacidad activa', cobertura: 'Cobertura configurada', solicitud_aprobada_vigente: 'Solicitud aprobada vigente', negocio_activo: 'Negocio activo' });
export function textoFaltantesPublicacion(faltantes = []) {
  return 'Falta completar: ' + faltantes.map(k => Object.hasOwn(etiquetas, k) ? etiquetas[k] : String(k)).join(', ') + '.';
}
export function htmlPreparacionNegocio(estado) {
  if (!estado) return '';
  const campos = estado.tipo === 'refaccionaria' ? ['horario', 'productos'] : ['capacidades', 'cobertura'];
  const verificaciones = estado.es_demo === true ? 'DEMO · no verificado como negocio real' : Object.entries(estado.verificaciones ?? {})
    .map(([aspecto, valor]) => `${({ identidad:'Identidad', ubicacion:'Ubicación', actividad:'Actividad', contacto:'Contacto', domicilio:'Domicilio' })[aspecto] ?? 'Verificación'}: ${({ pendiente:'Pendiente', verificado:'Verificado', rechazado:'Rechazado', no_aplica:'No aplica' })[valor] ?? 'Sin información'}`).join(' · ') || 'Sin verificaciones registradas en este módulo';
  return `<article class="at-card servicios-tarjeta border border-white/10 rounded-xl p-4 my-3">
    <h3 class="font-bold">Preparación del negocio</h3>
    <p>${estado.publicado === true ? 'Tu negocio está publicado. La visibilidad y las ventas dependen también de su vigencia y del modo DEMO.' : 'Mientras no publiques, nadie ve tu negocio ni puede comprarte. Tu personal puede preparar los datos en privado.'}</p>
    <ul>${campos.map(k => `<li>${estado[k] === true ? '✓' : 'Pendiente:'} ${e(etiquetas[k])}</li>`).join('')}
      <li>${estado.publicado === true ? '✓ Publicado' : 'Sin publicar'}</li><li>${estado.es_demo === true ? 'DEMO · no verificado como negocio real' : 'Negocio real'}</li>
      <li>Solicitud: ${e(etiquetasEstados[estado.estado_solicitud] ?? 'Sin solicitud')}</li></ul><p>${e(verificaciones)}</p>${detallesTecnicos({verificaciones:estado.verificaciones})}
    ${Array.isArray(estado.faltantes) && estado.faltantes.length ? `<p>${e(textoFaltantesPublicacion(estado.faltantes))}</p>` : ''}
    ${estado.puede_administrar === true ? `<button type="button" class="btn-secondary px-3 py-2 rounded-xl" data-publicacion-accion="${estado.publicado === true ? 'retirar' : 'publicar'}">${estado.publicado === true ? 'Retirar de la publicación' : 'Publicar'}</button>` : '<p>Solo el administrador del negocio puede publicar o retirar la publicación.</p>'}
    <button type="button" class="btn-secondary px-3 py-2 rounded-xl" data-publicacion-accion="actualizar">Actualizar preparación</button>
    <p data-publicacion-resultado role="status"></p>
  </article>`;
}
