import { disenarHTML, fechaUI, etiquetasAcciones, detallesTecnicos, etiquetasPermisos, etiquetasReglas } from './ui-sistema-diseno.js';
// Presentación del alta comercial. Sin DOM, red ni estado de sesión.
export const AVISO_ALTA_NO_DISPONIBLE = 'El alta comercial estará disponible cuando AutoTech habilite este módulo.';
export const ESTADOS_ALTA = Object.freeze({
  borrador: 'Borrador', enviada: 'Enviada', en_revision: 'En revisión', aprobada: 'Aprobada',
  rechazada: 'Rechazada', suspendida: 'Suspendida', revocada: 'Revocada',
});
const RELACIONES = Object.freeze({ propietario: 'Propietario', representante_legal: 'Representante legal', encargado_autorizado: 'Encargado autorizado' });
const ASPECTOS = Object.freeze({ identidad: 'Identidad', relacion_negocio: 'Relación con el negocio', ubicacion: 'Ubicación', actividades: 'Actividades', cobertura: 'Cobertura', documentacion: 'Documentación', permisos_especiales: 'Permisos especiales' });
const VERIFICACIONES = Object.freeze({ pendiente: 'Pendiente', verificado: 'Verificado', no_aplica: 'No aplica', rechazado: 'Rechazado' });
const texto = valor => typeof valor === 'string' ? valor.trim() : '';
const lista = valor => Array.isArray(valor) ? valor : [];
const e = valor => String(valor ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const etiqueta = (mapa, clave, alternativa) => Object.hasOwn(mapa, clave) ? mapa[clave] : alternativa;
export const etiquetaEstadoAlta = estado => etiqueta(ESTADOS_ALTA, estado, 'Estado desconocido');
export const esModuloAltaNoDisponible = error => ['PGRST202', 'PGRST205', '42883', '42P01'].includes(error?.code);
export const requiereCoberturaAlta = (claves, catalogo) => lista(catalogo).some(a => lista(claves).includes(a.clave) && a.destino === 'establecimiento');
export function accionesAlta(estado, admin = false) {
  const acciones = admin
    ? { enviada: ['tomar'], en_revision: ['verificar', 'aprobar', 'rechazar'], aprobada: ['suspender'], suspendida: ['reactivar', 'revocar'] }
    : { borrador: ['editar', 'enviar'], enviada: ['retirar'] };
  return Object.hasOwn(acciones, estado) ? [...acciones[estado]] : [];
}
const numero = valor => (typeof valor === 'number' || typeof valor === 'string' && valor.trim() !== '') && Number.isFinite(Number(valor)) ? Number(valor) : null;

// Un borrador puede estar incompleto; los valores presentes siempre se validan.
export function validarSolicitudAlta(datos = {}, catalogo = [], { borrador = false } = {}) {
  const d = datos ?? {};
  const errores = {};
  const payload = {};
  for (const [campo, maximo, mensaje] of [
    ['nombre_comercial', 120, 'Escribe el nombre comercial (hasta 120 caracteres).'],
    ['direccion', 300, 'Escribe la dirección (hasta 300 caracteres).'],
    ['descripcion', 1000, 'La descripción admite hasta 1000 caracteres.'],
  ]) {
    const valor = texto(d[campo]);
    if (valor.length > maximo || !borrador && campo !== 'descripcion' && !valor) errores[campo] = mensaje;
    payload[campo] = valor || null;
  }
  payload.actividades = lista(d.actividades);
  if (!borrador && !payload.actividades.length) errores.actividades = 'Selecciona al menos una actividad.';
  if (new Set(payload.actividades).size !== payload.actividades.length || payload.actividades.some(clave => !lista(catalogo).some(a => a.clave === clave && a.activa !== false))) errores.actividades = 'Selecciona actividades vigentes del catálogo.';
  payload.relacion_negocio = texto(d.relacion_negocio) || null;
  if ((!borrador || payload.relacion_negocio) && !Object.hasOwn(RELACIONES, payload.relacion_negocio)) errores.relacion_negocio = 'Selecciona tu relación con el negocio.';
  payload.telefono_contacto = texto(d.telefono_contacto).replace(/[\s()\-]/g, '') || null;
  if ((!borrador || payload.telefono_contacto) && !/^[0-9]{10}$/.test(payload.telefono_contacto ?? '')) errores.telefono_contacto = 'El teléfono debe tener 10 dígitos.';
  payload.latitud = numero(d.latitud);
  payload.longitud = numero(d.longitud);
  if ((!borrador || d.latitud != null || d.longitud != null) &&
      (payload.latitud === null || payload.longitud === null || Math.abs(payload.latitud) > 90 || Math.abs(payload.longitud) > 180)) errores.ubicacion = 'Fija la ubicación con GPS o en el mapa.';
  const cobertura = requiereCoberturaAlta(payload.actividades, catalogo);
  payload.radio_cobertura_km = cobertura ? numero(d.radio_cobertura_km) : null;
  if (cobertura && ((!borrador || texto(String(d.radio_cobertura_km ?? ''))) &&
      (payload.radio_cobertura_km === null || payload.radio_cobertura_km < 1 || payload.radio_cobertura_km > 100))) errores.radio_cobertura_km = 'Indica un radio de cobertura de 1 a 100 km.';
  return { valido: !Object.keys(errores).length, errores, payload: Object.keys(errores).length ? null : payload };
}
export function htmlActividadesAlta(catalogo, seleccionadas = []) {
  return lista(catalogo).map(a => `<label class="block mb-3"><input type="checkbox" name="alta-actividad" value="${e(a.clave)}" ${lista(seleccionadas).includes(a.clave) ? 'checked' : ''}> ${e(a.nombre)}${a.regulada ? ' — requiere permisos específicos' : ''}${a.destino === 'ninguno' ? ' — se registra; aún no se activa en AutoTech' : ''}${a.requisitos ? `<small class="block text-zinc-400">${e(a.requisitos)}</small>` : ''}</label>`).join('');
}
function actividades(claves, catalogo, rotulo) {
  return lista(claves).map(clave => `${e(lista(catalogo).find(a => a.clave === clave)?.nombre ?? clave)} (${rotulo})`).join(', ') || 'Ninguna';
}
function fecha(valor) { return e(fechaUI(valor)); }

function historialHTML(historial) {
  return `<details class="at-details"><summary>Historial</summary><ol>${lista(historial).map(h => `<li>${e(etiquetasAcciones[h.accion] ?? 'Acción administrativa')} · ${fecha(h.ocurrido_en)} · ${h.estado_anterior ? `${e(etiquetaEstadoAlta(h.estado_anterior))} → ` : ''}${e(etiquetaEstadoAlta(h.estado_nuevo))}${h.motivo ? ` · ${e(h.motivo)}` : ''}${h.accion || h.detalle ? detallesTecnicos({accion:h.accion,detalle:h.detalle}) : ''}</li>`).join('') || '<li>Sin movimientos.</li>'}</ol></details>`;
}
const boton = (accion, rotulo) => `<button type="button" class="btn-secondary px-3 py-2 rounded-xl m-1" data-alta-accion="${accion}">${rotulo}</button>`;
function datosSolicitud(s, catalogo) {
  return `<h3 class="font-bold">${e(s.nombre_comercial || 'Sin nombre')} · ${e(etiquetaEstadoAlta(s.estado))}</h3>
    <p>Actividades declaradas: ${actividades(s.actividades, catalogo, 'declarada')}</p>
    <p>Actividades aprobadas: ${actividades(s.actividades_aprobadas, catalogo, 'aprobada')}</p>
    ${s.motivo_resolucion ? `<p>Motivo de resolución: ${e(s.motivo_resolucion)}</p>` : ''}`;
}
function renderhtmlMisSolicitudesAltas(solicitudes, catalogo = []) {
  return lista(solicitudes).map(s => `<article class="border border-white/10 rounded-xl p-4 my-3" data-alta-id="${e(s.id)}">${datosSolicitud(s, catalogo)}
    ${historialHTML(s.historial)}${accionesAlta(s.estado).map(a => boton(a, { editar: 'Editar', enviar: 'Enviar a revisión', retirar: 'Retirar para corregir' }[a])).join('')}</article>`).join('') || '<p>Aún no tienes solicitudes.</p>';
}
export function resumenAprobacionAlta(claves, catalogo) {
  const seleccion = lista(catalogo).filter(a => lista(claves).includes(a.clave));
  const destinos = [];
  if (seleccion.some(a => a.destino === 'refaccionaria')) destinos.push('una refaccionaria y su acceso de administración');
  if (seleccion.some(a => a.destino === 'establecimiento')) destinos.push('un establecimiento, su acceso de administración, capacidades y cobertura');
  return `Actividades: ${seleccion.map(a => a.nombre).join(', ')}. Se creará ${destinos.join(' y ')}. Los negocios nacerán sin publicar para preparar sus datos en privado. El servidor comprobará las verificaciones requeridas. ¿Aprobar seleccionadas?`;
}
export function htmlHechosAlta(hechos = {}) {
  const niveles = { formato: 'formato', declaracion: 'declarado', verificacion_independiente: 'verificado independiente' };
  return `<dl>${Object.entries(hechos ?? {}).map(([clave, hecho]) => `<div><dt>${e(clave === 'telefono_formato_valido' ? 'Teléfono con formato válido (no verificado)' : clave.replaceAll('_', ' '))}</dt><dd>${e(typeof hecho?.valor === 'object' ? 'Información adicional en detalles técnicos' : hecho?.valor ?? 'Sin dato')} · ${e(etiqueta(niveles, hecho?.nivel, 'Nivel desconocido'))}${typeof hecho?.valor === 'object' ? detallesTecnicos(hecho.valor) : ''}</dd></div>`).join('')}</dl>`;
}
export function htmlMotorAlta(s) {
  const aprobaciones = lista(s.aprobaciones);
  return `<section aria-label="Motor de verificación"><p>${s.autoaprobacion_activa === true ? 'La ejecución automática sigue inhabilitada en esta versión' : 'La autoaprobación está desactivada'}</p>
    ${s.restriccion_autoaprobacion ? `<p>${e(s.restriccion_autoaprobacion)}</p>` : ''}
    <p>Motor: ${e(s.motor?.mensaje ?? s.motor?.resultado ?? 'Sin evaluación')} · Riesgo: ${e(s.riesgo ?? 'Sin evaluar')}</p>
    ${htmlHechosAlta(s.hechos)}
    <details><summary>Reglas aplicadas y versiones</summary><ul>${lista(s.decisiones).map(d => `<li>${e(d.regla_clave)} · v${e(d.regla_version)} · ${e(d.resultado)}</li>`).join('') || '<li>Sin reglas aplicadas.</li>'}</ul></details>
    ${aprobaciones.length ? `<p>${s.estado === 'en_revision' ? 'Falta segunda aprobación' : 'Aprobaciones registradas'}</p><ul>${aprobaciones.map(a => `<li>${e(lista(a.actividades).join(', '))} · ${fecha(a.creada_en)}</li>`).join('')}</ul>` : ''}</section>`;
}
export const PERMISOS_INTERNOS = Object.freeze(['revisar_negocios', 'revisar_prestadores', 'soporte_pedidos', 'disputas', 'supervisor_operaciones']);
function renderhtmlOperadoresInternos(operadores = [], reglas = []) {
  return `<h4>Permisos internos</h4><ul>${lista(operadores).map(o => `<li class="at-card">${e(o.correo)} · ${e(etiquetasPermisos[o.permiso] ?? 'Permiso interno')}${detallesTecnicos({ permiso: o.permiso })} · ${o.revocado_en ? 'Revocado' : 'Vigente'}</li>`).join('') || '<li>Sin operadores.</li>'}</ul>
    <h4>Reglas activas (última versión)</h4><ul>${lista(reglas).map(r => `<li class="at-card">${e(etiquetasReglas[r.clave] ?? 'Regla de revisión')} · v${e(r.version)} · ${e(r.descripcion)} · ${e(etiquetasReglas[r.resultado] ?? 'Resultado de revisión')} · ${r.es_riesgo === false ? 'Sin señal de riesgo alto' : 'Señal de riesgo'}${detallesTecnicos(r)}</li>`).join('') || '<li>Sin reglas activas.</li>'}</ul>`;
}
function renderhtmlPanelAltas(solicitudes, catalogo = []) {
  return lista(solicitudes).map(s => {
    const acciones = accionesAlta(s.estado, true).filter(a => ['suspender', 'reactivar', 'revocar'].includes(a) ? s.puede_cambiar_vigencia !== false : s.puede_revisar !== false);
    const lat = numero(s.latitud), lng = numero(s.longitud);
    const mapa = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
      ? `<a href="https://www.openstreetmap.org/?mlat=${lat}&amp;mlon=${lng}#map=17/${lat}/${lng}" target="_blank" rel="noopener noreferrer" class="underline">Ver punto en OpenStreetMap</a>` : '';
    const verificaciones = lista(s.verificaciones).map(v => {
      const nombre = e(etiqueta(ASPECTOS, v.aspecto, v.aspecto));
      return acciones.includes('verificar') ? `<div data-alta-aspecto="${e(v.aspecto)}" class="my-3">
        <label>${nombre} <select class="select-control" data-verificacion-estado aria-label="Estado de ${nombre}">${Object.entries(VERIFICACIONES).map(([clave, rotulo]) => `<option value="${clave}" ${v.estado === clave ? 'selected' : ''}>${rotulo}</option>`).join('')}</select></label>
        <label>Nota para ${nombre}<input class="search-input" data-verificacion-nota maxlength="500" placeholder="Sin datos personales sensibles" value="${e(v.nota)}"></label>${boton('verificar', 'Guardar')}</div>`
        : `<p>${nombre}: ${e(etiqueta(VERIFICACIONES, v.estado, 'Estado desconocido'))} · ${e(v.nota)} ${fecha(v.verificado_en)}</p>`;
    }).join('');
    const aprobacion = acciones.includes('aprobar') ? `<fieldset><legend>Actividades para aprobar</legend>${lista(s.actividades).map(clave => {
      const a = lista(catalogo).find(a => a.clave === clave);
      const habilitada = a && a.activa !== false && a.destino !== 'ninguno';
      return `<label class="block"><input type="checkbox" data-aprobar-actividad value="${e(clave)}" ${habilitada ? '' : 'disabled data-no-operativa'}> ${e(a?.nombre ?? clave)} (declarada)${!habilitada ? ' — sin módulo operativo o actividad inactiva; no se puede aprobar' : ''}</label>`;
    }).join('')}</fieldset>` : '';
    return `<article class="border border-white/10 rounded-xl p-4 my-4" data-alta-id="${e(s.id)}">${datosSolicitud(s, catalogo)}
      ${s.puede_revisar !== false && ['borrador','enviada','en_revision'].includes(s.estado) ? `<label class="block"><input type="checkbox" data-alta-demo ${s.es_demo === true ? 'checked' : ''}> Solicitud de prueba (DEMO)</label>${boton('demo','Guardar marca DEMO')}` : s.es_demo === true ? '<p>DEMO · no verificado como negocio real</p>' : ''}
      <p>Solicitante: ${e(s.correo_solicitante)}</p><p>Relación: ${e(etiqueta(RELACIONES, s.relacion_negocio, s.relacion_negocio))}</p>
      <p>Teléfono: ${e(s.telefono_contacto)}</p><p>Dirección: ${e(s.direccion)}</p><p>Ubicación: ${e(s.latitud)}, ${e(s.longitud)} ${mapa}</p>
      <p>Cobertura: ${e(s.radio_cobertura_km ?? 'Sin radio declarado')} ${s.radio_cobertura_km != null ? 'km' : ''}</p><p>${e(s.descripcion)}</p>
      <p>Creada: ${fecha(s.creada_en)} · Enviada: ${fecha(s.enviada_en)} · Resuelta: ${fecha(s.resuelta_en)}</p>
      ${htmlMotorAlta(s)}${historialHTML(s.historial)}<div>${verificaciones}</div>${aprobacion}
      ${s.puede_revisar !== false && ['enviada','en_revision'].includes(s.estado) ? boton('evaluar', 'Evaluar reglas') : ''}${acciones.filter(a => a !== 'verificar').map(a => boton(a, { tomar: 'Tomar para revisión', aprobar: 'Aprobar seleccionadas', rechazar: 'Rechazar', suspender: 'Suspender', reactivar: 'Reactivar', revocar: 'Revocar' }[a])).join('')}</article>`;
  }).join('') || '<p>No hay solicitudes en este filtro.</p>';
}

export function htmlPanelAltas(...args) { return disenarHTML(renderhtmlPanelAltas(...args)); }

export function htmlMisSolicitudesAltas(...args) { return disenarHTML(renderhtmlMisSolicitudesAltas(...args)); }

export function htmlOperadoresInternos(...args) { return disenarHTML(renderhtmlOperadoresInternos(...args)); }
