import { confirmar, solicitarTexto, conDisparador } from './dialogos.js';
import { supabaseClient } from './app.js';
import { currentUser, currentRole, resolveUserRole, toggleAuthModal } from './auth.js';
import { htmlEquipo, mensajeEquipo, enlaceInvitacion, copiarEnlaceInvitacion, equipoNoDisponible } from './equipo-personal-core.js';

const tarjetas = new Map();
let tokenPendiente = window.consumirInvitacionInicial?.() ?? null;
let aceptando = false;
let generacionSesion = 0;
const aviso = () => document.getElementById('invitacion-aviso');
const textoAceptacion = texto => { const nodo = document.getElementById('invitacion-resultado'); if (nodo) nodo.textContent = texto; };

export function limpiarEquipo(contenedorId) {
  tarjetas.delete(contenedorId);
  const nodo = document.getElementById(contenedorId);
  if (nodo) { nodo.textContent = ''; nodo.onclick = null; nodo.onsubmit = null; }
}
export async function cargarEquipo(contenedorId, tipo, id, autorizado = true) {
  const nodo = document.getElementById(contenedorId);
  if (!nodo) return;
  const anterior = tarjetas.get(contenedorId);
  if (!autorizado || !currentUser?.id || !id) { limpiarEquipo(contenedorId); return; }
  if (anterior && anterior.id === id && anterior.tipo === tipo && anterior.usuario === currentUser.id && anterior.rol === currentRole) return;
  limpiarEquipo(contenedorId);
  const tarjeta = { tipo, id, usuario: currentUser.id, rol: currentRole, ocupado: false, datos: {}, auditoria: [], enlace: null };
  tarjetas.set(contenedorId, tarjeta);
  const vigente = () => tarjetas.get(contenedorId) === tarjeta && tarjeta.usuario === currentUser?.id && tarjeta.rol === currentRole;
  const resultado = texto => { if (vigente()) { const r = nodo.querySelector('[data-equipo-resultado]'); if (r) r.textContent = texto; else nodo.textContent = texto; } };
  const bloquear = valor => { tarjeta.ocupado = valor; if (vigente()) nodo.querySelectorAll('button,input,select').forEach(b => { b.disabled = valor; if (valor) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy'); }); };
  const parametros = { p_tipo: tipo, p_negocio_id: id };
  const pintar = () => { if (vigente()) nodo.innerHTML = htmlEquipo(tarjeta.datos, tarjeta.auditoria, tarjeta.enlace); };
  const rpc = async (nombre, params) => {
    const { data, error } = await supabaseClient.rpc(nombre, params);
    if (error) throw error;
    return data;
  };
  const consultar = async () => {
    const [datos, auditoria] = await Promise.all([rpc('negocio_personal', parametros), rpc('negocio_auditoria', { ...parametros, p_limite: 50 })]);
    if (!vigente()) return;
    tarjeta.datos = datos ?? {}; tarjeta.auditoria = auditoria ?? []; pintar();
  };
  const ejecutar = async tarea => {
    if (!vigente() || tarjeta.ocupado) return;
    bloquear(true);
    try { await tarea(); }
    catch (error) {
      if (!vigente()) return;
      if (equipoNoDisponible(error) || error?.code === '42501') {
        tarjeta.enlace = null; nodo.textContent = mensajeEquipo(error);
      } else resultado(mensajeEquipo(error));
    } finally { bloquear(false); }
  };
  nodo.onsubmit = evento => {
    const form = evento.target.closest('[data-equipo-form]');
    if (!form) return;
    evento.preventDefault();
    if (!form.reportValidity()) return;
    const correo = form.elements.correo.value.trim();
    const rol = form.elements.rol.value;
    const dias = Number(form.elements.dias.value);
    if (!Number.isInteger(dias) || dias < 1 || dias > 14) return;
    return ejecutar(async () => {
      const invitacion = await rpc('negocio_invitar', { ...parametros, p_correo: correo, p_rol: rol, p_dias: dias });
      if (!vigente()) return;
      tarjeta.enlace = { url: enlaceInvitacion(invitacion.token, window.location.href), expira_en: invitacion.expira_en };
      // Se muestra aunque la actualización posterior de la lista falle: el token solo se devuelve una vez.
      pintar(); await consultar();
    });
  };
  nodo.onclick = evento => {
    const boton = evento.target.closest('[data-equipo-accion]');
    if (!boton) return;
    return ejecutar(async () => {
      const accion = boton.dataset.equipoAccion;
      if (accion === 'copiar' && tarjeta.enlace) {
        resultado(await copiarEnlaceInvitacion(tarjeta.enlace.url, navigator.clipboard)); return;
      }
      if (accion === 'actualizar') { tarjeta.enlace = null; await consultar(); return; }
      let nombre, params;
      if (accion === 'revocar-invitacion') {
        const i = tarjeta.datos.invitaciones?.find(i => i.invitacion_id === boton.dataset.equipoInvitacion && i.estado === 'vigente');
        if (!i || !await confirmar({ titulo: 'Confirmar acción', mensaje: `¿Revocar la invitación para ${i.correo}? El enlace dejará de permitir el acceso.`, peligro: true })) return;
        nombre = 'negocio_revocar_invitacion'; params = { p_invitacion_id: i.invitacion_id };
      } else if (['rol', 'revocar-personal'].includes(accion)) {
        const m = tarjeta.datos.miembros?.find(m => m.usuario_id === boton.dataset.equipoUsuario && m.activo && !m.protegido);
        if (!m) return;
        const nuevo = m.rol_negocio === 'admin' ? 'empleado' : 'admin';
        if (!await confirmar({ titulo: 'Confirmar acción', mensaje: accion === 'rol' ? `¿Cambiar a ${m.correo} al rol ${nuevo}?` : `¿Revocar el acceso de ${m.correo} a este negocio? Ya no podrá operar en este negocio.`, peligro: true })) return;
        nombre = accion === 'rol' ? 'negocio_cambiar_rol_personal' : 'negocio_revocar_personal';
        params = { ...parametros, p_usuario_id: m.usuario_id, ...(accion === 'rol' ? { p_rol: nuevo } : {}) };
      } else return;
      await rpc(nombre, params);
      if (!vigente()) return;
      window.dispatchEvent(new CustomEvent('autotech:equipo'));
      tarjeta.enlace = null; await consultar(); resultado('Equipo actualizado.');
    });
  };
  nodo.textContent = 'Cargando equipo…';
  await ejecutar(consultar);
}

export async function aceptarInvitacionPendiente() {
  if (!tokenPendiente || aceptando) return;
  if (!currentUser?.id) { textoAceptacion('Inicia sesión con el correo invitado para continuar.'); return; }
  aceptando = true;
  const disparador = document.getElementById('invitacion-continuar');
  if (disparador) { disparador.disabled = true; disparador.setAttribute('aria-busy', 'true'); }
  const usuario = currentUser.id, generacion = generacionSesion;
  const vigente = () => usuario === currentUser?.id && generacion === generacionSesion;
  const rpc = async nombre => {
    const { data, error } = await supabaseClient.rpc(nombre, { p_token: tokenPendiente });
    if (error) throw error;
    return data;
  };
  try {
    textoAceptacion('Consultando invitación…');
    const datos = await rpc('invitacion_consultar');
    if (!vigente()) return;
    const confirma = await confirmar({ titulo: 'Confirmar acción', mensaje: `Te invitaron a «${datos.negocio}» como ${datos.rol_negocio === 'admin' ? 'administrador' : 'empleado'} de ese negocio. ¿Aceptar la invitación?`, peligro: true });
    if (!confirma) { textoAceptacion('Invitación pendiente. Puedes continuar o descartarla.'); return; }
    if (!vigente()) return;
    await rpc('invitacion_aceptar');
    if (!vigente()) return;
    tokenPendiente = null;
    textoAceptacion(`Invitación aceptada. Ya formas parte de ${datos.negocio}.`);
    document.getElementById('invitacion-continuar').hidden = true;
    // Actualiza el binding de empleado y las membresías sin volver a iniciar sesión.
    await resolveUserRole(currentUser);
    window.dispatchEvent(new CustomEvent('autotech:equipo'));
  } catch (error) { if (vigente()) textoAceptacion(mensajeEquipo(error)); }
  finally { aceptando = false; if (disparador) { disparador.disabled = false; disparador.removeAttribute('aria-busy'); disparador.focus?.(); } }
}
function prepararAceptacion() {
  if (!tokenPendiente || !aviso()) return;
  aviso().hidden = false;
  document.getElementById('invitacion-continuar').onclick = () => {
    if (!currentUser?.id) toggleAuthModal('login');
    else aceptarInvitacionPendiente();
  };
  document.getElementById('invitacion-descartar').onclick = () => {
    if (aceptando) return;
    tokenPendiente = null; aviso().hidden = true;
  };
  aceptarInvitacionPendiente();
}
window.addEventListener('autotech:sesion', () => {
  generacionSesion++;
  for (const id of tarjetas.keys()) limpiarEquipo(id);
  // Fuera del callback Auth; las consultas no bloquean el SDK.
  setTimeout(() => prepararAceptacion(), 0);
});
if (window.__modulosListos) prepararAceptacion();
else window.addEventListener('autotech:modulos-listos', prepararAceptacion, { once: true });
