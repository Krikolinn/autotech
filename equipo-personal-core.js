import { escapeHTML } from './logistics-core.js';

export const EQUIPO_NO_DISPONIBLE = 'La gestión de equipo todavía no está disponible. Inténtalo más adelante.';
export const equipoNoDisponible = error => ['PGRST202', '42883'].includes(error?.code);
export function mensajeEquipo(error) {
  if (equipoNoDisponible(error)) return EQUIPO_NO_DISPONIBLE;
  const texto = String(error?.message ?? '');
  const mensajes = [
    [/Inicia sesión/, 'Inicia sesión con el correo invitado para continuar.'],
    [/ya usada/, 'Esta invitación ya fue usada.'],
    [/revocada.*invitación|Invitación revocada/i, 'Esta invitación fue revocada. Pide un enlace nuevo.'],
    [/vencida/, 'Esta invitación venció. Pide un enlace nuevo.'],
    [/correo.*distinto/, 'El correo de tu cuenta es distinto. Inicia sesión con la cuenta invitada.'],
    [/Confirma tu correo/, 'Tu correo no está confirmado. Confírmalo y vuelve a intentar.'],
    [/Negocio suspendido o revocado/, 'El negocio está suspendido o revocado y no admite invitaciones.'],
    [/Invitación inválida/, 'El enlace de invitación no es válido.'],
    [/personal activo/, 'Ese correo ya pertenece al personal activo del negocio.'],
    [/20 invitaciones/, 'El negocio ya tiene 20 invitaciones vigentes. Revoca alguna antes de invitar.'],
    [/50 invitaciones/, 'Se alcanzó el límite de 50 invitaciones por día. Inténtalo mañana.'],
    [/admin activo/, 'El negocio debe conservar al menos un administrador activo.'],
    [/superadmin/, 'No se puede modificar a un superadmin.'],
    [/Correo, rol o días/, 'Revisa el correo, el rol y los días de vigencia (1 a 14).'],
  ];
  const conocido = mensajes.find(([patron]) => patron.test(texto))?.[1];
  if (conocido) return conocido;
  if (error?.code === '42501') return 'Solo el administrador de ese negocio puede gestionar el equipo.';
  return 'No se pudo completar la operación. Vuelve a intentarlo.';
}
export function enlaceInvitacion(token, origen) {
  const url = new URL(origen);
  url.search = ''; url.hash = '';
  url.searchParams.set('invitacion', token);
  return url.href;
}
export function fechaEquipo(valor) {
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? 'fecha no disponible' : fecha.toLocaleString('es-MX');
}
const boton = (accion, texto, atributo = '') => `<button type="button" class="btn-secondary px-3 py-2 rounded-xl" data-equipo-accion="${accion}" ${atributo}>${texto}</button>`;
const accionesEquipo = {
  invitar_personal: 'Invitación creada', aceptar_invitacion: 'Invitación aceptada', revocar_invitacion: 'Invitación revocada',
  cambiar_rol_personal_negocio: 'Rol del equipo cambiado', revocar_personal_negocio: 'Acceso al negocio revocado',
  asignar_personal: 'Personal asignado', revocar_personal: 'Personal revocado',
  asignar_personal_establecimiento: 'Personal asignado', revocar_personal_establecimiento: 'Personal revocado',
  publicar_negocio: 'Negocio publicado', despublicar_negocio: 'Publicación retirada', importar_inventario: 'Inventario importado',
};
export function htmlEquipo(datos = {}, auditoria = [], enlace = null) {
  const e = valor => escapeHTML(String(valor ?? ''));
  return `<h3 class="text-lg font-bold">Equipo</h3>
    <p>Invita a una persona para trabajar en este negocio. AutoTech todavía no envía correos.</p>
    <form data-equipo-form class="flex flex-wrap gap-2 my-3">
      <label>Correo <input name="correo" type="email" autocomplete="off" required maxlength="254" class="search-input px-3 py-2 rounded-xl"></label>
      <label>Rol <select name="rol" class="search-input px-3 py-2 rounded-xl"><option value="empleado">Empleado</option><option value="admin">Administrador</option></select></label>
      <label>Días <input name="dias" type="number" min="1" max="14" step="1" value="7" required class="search-input px-3 py-2 rounded-xl w-20"></label>
      <button type="submit" class="btn-primary px-3 py-2 rounded-xl">Invitar</button>
    </form>
    ${enlace ? `<div class="my-3"><p>Enlace de invitación (solo se muestra ahora):</p><output data-equipo-enlace class="break-all">${e(enlace.url)}</output>
      ${boton('copiar', 'Copiar')}<p>Compártelo directamente con la persona; vence el ${e(fechaEquipo(enlace.expira_en))}.</p></div>` : ''}
    <p data-equipo-resultado role="status"></p>
    ${boton('actualizar', 'Actualizar equipo')}
    <h4 class="font-bold mt-4">Personal</h4>
    <ul>${(datos.miembros ?? []).map(m => `<li class="my-3">${e(m.nombre)} · ${e(m.correo)} · ${e(m.rol_negocio)} · ${m.activo ? 'Activo' : 'Inactivo'} · Desde ${e(fechaEquipo(m.desde))}
      ${m.activo && !m.protegido ? boton('rol', m.rol_negocio === 'admin' ? 'Cambiar a empleado' : 'Cambiar a administrador', `data-equipo-usuario="${e(m.usuario_id)}"`) + ' ' + boton('revocar-personal', 'Revocar acceso', `data-equipo-usuario="${e(m.usuario_id)}"`) : ''}</li>`).join('') || '<li>Aún no hay personal.</li>'}</ul>
    <h4 class="font-bold mt-4">Invitaciones</h4>
    <ul>${(datos.invitaciones ?? []).map(i => `<li class="my-3">${e(i.correo)} · ${e(i.rol_negocio)} · ${e(i.estado)} · Vence el ${e(fechaEquipo(i.expira_en))}
      ${i.estado === 'vigente' ? boton('revocar-invitacion', 'Revocar invitación', `data-equipo-invitacion="${e(i.invitacion_id)}"`) : ''}</li>`).join('') || '<li>No hay invitaciones.</li>'}</ul>
    <h4 class="font-bold mt-4">Auditoría del negocio</h4>
    <ul>${auditoria.map(a => `<li>${e(fechaEquipo(a.ocurrido_en))} · ${e(accionesEquipo[a.accion] ?? a.accion)}${a.rol_negocio ? ' · ' + e(a.rol_negocio) : ''}</li>`).join('') || '<li>No hay acciones registradas.</li>'}</ul>`;
}
export async function copiarEnlaceInvitacion(enlace, portapapeles) {
  try { await portapapeles.writeText(enlace); return 'Enlace copiado.'; }
  catch { return 'No se pudo copiar. Selecciona el enlace y cópialo manualmente.'; }
}
