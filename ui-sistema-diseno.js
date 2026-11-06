/* Presentación compartida. No consulta datos ni cambia operaciones. */
export const etiquetasPermisos = Object.freeze({ revisar_negocios:'Revisar negocios', revisar_prestadores:'Revisar prestadores', soporte_pedidos:'Soporte de pedidos', disputas:'Atender disputas', supervisor_operaciones:'Supervisar operaciones', atender_arco:'Atender derechos ARCO' });
export const etiquetasReglas = Object.freeze({ correo_confirmado:'Correo confirmado', telefono_formato_valido:'Teléfono con formato válido', campos_completos:'Datos completos', en_zona_piloto:'Dentro de la zona piloto', duplicado_probable:'Posible duplicado', duplicado_prohibido:'Duplicado no permitido', actividad_regulada:'Actividad regulada', suspensiones_previas:'Suspensiones anteriores', revocaciones_previas:'Revocaciones anteriores', solicitudes_recientes:'Solicitudes recientes', revisar:'Revisión necesaria', bloquear:'Bloquear solicitud', autoaprobar:'Aprobación automática' });
export const etiquetasAcciones = Object.freeze({ importar_inventario:'Inventario importado', asignar_personal:'Personal asignado', revocar_personal:'Personal revocado', otorgar_permiso:'Permiso otorgado', revocar_permiso:'Permiso revocado', otorgar_permiso_interno:'Permiso otorgado', revocar_permiso_interno:'Permiso revocado', invitar_personal:'Invitación creada', aceptar_invitacion:'Invitación aceptada', revocar_invitacion:'Invitación revocada', cambiar_rol_personal_negocio:'Rol del equipo cambiado', revocar_personal_negocio:'Acceso al negocio revocado', publicar_negocio:'Negocio publicado', despublicar_negocio:'Publicación retirada', crear_regla:'Regla creada', crear_version_regla:'Versión de regla creada', enviar:'Solicitud enviada', tomar:'Revisión iniciada', aprobar:'Solicitud aprobada', rechazar:'Solicitud rechazada', suspender:'Negocio suspendido', reactivar:'Negocio reactivado', revocar:'Acceso revocado' });
export const etiquetasEstados = Object.freeze({ admin:'Administrador', empleado:'Empleado', superadmin:'Superadministrador', activo:'Activo', revocado:'Revocado', vigente:'Vigente', borrador:'Borrador', pendiente:'Pendiente', confirmada:'Confirmada', lista:'Lista para recoger', en_ruta:'En ruta', entregada:'Entregada', rechazada:'Rechazada', cancelada:'Cancelada', expirada:'Expirada', demo:'DEMO', enviada:'Enviada', en_revision:'En revisión', aprobada:'Aprobada', suspendida:'Suspendida', revocada:'Revocada', en_proceso:'En proceso', completado:'Completado', cancelado:'Cancelado' });
// Un estado sin etiqueta se muestra legible tal cual: nunca se oculta información del negocio.
export const textoLegible = valor => { const t = String(valor ?? '').trim().replaceAll('_', ' '); return t ? t.charAt(0).toUpperCase() + t.slice(1) : '—'; };
const escapar = valor => String(valor ?? '—').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function fechaUI(valor) {
 if (!valor) return '—';
 const fecha = new Date(valor);
 return Number.isFinite(fecha.getTime()) ? new Intl.DateTimeFormat('es-MX', { dateStyle:'medium', timeStyle:'short' }).format(fecha) : '—';
}
export function detallesTecnicos(datos) { return `<details class="at-details"><summary>Detalles técnicos</summary><pre>${escapar(JSON.stringify(datos ?? {}, null, 2))}</pre></details>`; }
export function badgeUI(valor) {
 const clave = String(valor ?? '').toLowerCase().replaceAll(' ', '_');
 const texto = etiquetasEstados[clave] ?? ({'lista_para_recoger':'Lista para recoger'})[clave] ?? textoLegible(valor);
 return `<span class="at-badge at-badge-${escapar(clave.replaceAll('_','-'))}">${escapar(texto)}</span>`;
}
export function auditoriaUI(filas = []) {
 return filas.map(f => `<article class="at-card"><strong>${escapar(etiquetasAcciones[f.accion] ?? 'Acción administrativa')}</strong><p>${escapar(fechaUI(f.ocurrido_en ?? f.creada_en))}</p><p>Actor: ${escapar(f.actor_nombre ?? f.actor_correo ?? f.correo_actor ?? 'Administración')}</p><p>Objetivo: ${escapar(f.email ?? f.correo ?? f.refaccionaria ?? '—')}</p>${detallesTecnicos(f)}</article>`).join('') || '<p class="at-empty">No hay acciones registradas.</p>';
}
/** Etiqueta todas las celdas, incluidas las columnas de acciones. Conserva HTML y controles. */
export function disenarHTML(html) {
 return html.replace(/<table\b([^>]*)>([\s\S]*?)<\/table>/g, (_, attrs, contenido) => {
  const encabezados = [...contenido.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map(m => m[1].replace(/<[^>]*>/g,'').trim());
  const filas = contenido.replace(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g, (fila, a, c) => {
   let indice = 0;
   return `<tr${a}>${c.replace(/<td\b([^>]*)>/g, (_, b) => `<td data-label="${escapar(encabezados[indice++] || 'Información')}"${b}>`)}</tr>`;
  });
  const atributos = /class=/.test(attrs) ? attrs.replace(/class="/, 'class="at-table ') : `${attrs} class="at-table"`;
  return `<div class="at-table-scroll" tabindex="0" role="region" aria-label="Tabla con desplazamiento">${`<table${atributos}>${filas}</table>`}</div>`;
 });
}
