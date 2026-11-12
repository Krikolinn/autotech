/* NOTIF-3: bandeja sin temporizadores. El sondeo y la deduplicación son de avisos.js. */
import { supabaseClient } from './app.js';
import { currentUser } from './auth.js';
import { EVENTOS_NOTIFICACION, crearPlantilla, destinoNotificacion, escaparHTML } from './notificaciones-core.js';
import { abrirDialogo, cerrarDialogo, registrarCierreConEscape } from './ui-motion.js';

const el = id => document.getElementById(id);
const leidasLocales = new Set();
let consultaPendientes = 0, negocioPendientes = null;
let filas = [], disponible = true, version = 0, marcando = false;
const esAusente = error => ['PGRST202', '42883'].includes(error?.code);
function pintar() {
  const noLeidas = filas.filter(n => !n.leida_en).length;
  const contador = el('notificaciones-contador');
  if (contador) { contador.textContent = String(noLeidas); contador.hidden = !noLeidas; }
  el('notificaciones-campana')?.setAttribute('aria-label', `Notificaciones: ${noLeidas} sin leer${filas.length === 200 ? ' en los últimos 200 avisos' : ''}`);
  if (el('notificaciones-marcar')) el('notificaciones-marcar').disabled = !disponible || !noLeidas || marcando;
  if (!el('notificaciones-lista')) return;
  el('notificaciones-lista').innerHTML = filas.map(n => {
    if (!Object.hasOwn(EVENTOS_NOTIFICACION, n.evento)) return '';
    const plantilla = crearPlantilla(n.evento, n.datos, window.location.href, n);
    return `<li class="glass-card p-3 rounded-xl"><strong>${escaparHTML(plantilla.asunto)}</strong>${n.leida_en ? '' : ' · Sin leer'}<p>${escaparHTML(plantilla.cuerpo)}</p><a href="#avisos=${destinoNotificacion(n)}" data-notificacion="${escaparHTML(n.id)}">Ver en AutoTech</a>${n.leida_en ? '' : `<button type="button" data-leida="${escaparHTML(n.id)}">Marcar leída</button>`}</li>`;
  }).join('');
  el('notificaciones-estado').textContent = !disponible ? 'La bandeja todavía no está disponible. Puedes consultar tus vistas de AutoTech.' : !filas.length ? 'No tienes notificaciones.' : `Mostrando ${filas.length} avisos recientes; ${noLeidas} sin leer.`;
}
export function actualizar(datos, activa = true) { filas = (Array.isArray(datos) ? datos : []).map(n => leidasLocales.has(String(n.id)) ? { ...n, leida_en: n.leida_en || new Date().toISOString() } : n); disponible = activa; pintar(); }
export function limpiar() { ++version; leidasLocales.clear(); actualizarPendientes(null); filas = []; disponible = true; marcando = false; cerrar(); pintar(); }
export function abrir() {
  if (!currentUser) return;
  pintar(); abrirDialogo('notificaciones-modal');
  window.dispatchEvent(new CustomEvent('autotech:avisos-activar', { detail: { fuente: 'notificaciones' } }));
}
export function cerrar() { cerrarDialogo('notificaciones-modal'); }
export async function marcarLeidas(ids = filas.filter(n => !n.leida_en).map(n => n.id)) {
  if (!currentUser || marcando || !disponible || !ids.length) return;
  const turno = version, uid = currentUser.id;
  const permitidas = filas.filter(n => !n.leida_en && ids.some(id => String(id) === String(n.id))).map(n => n.id);
  if (!permitidas.length) return;
  marcando = true; pintar();
  try {
    const { error } = await supabaseClient.rpc('marcar_notificaciones_leidas', { p_ids: permitidas });
    if (turno !== version || uid !== currentUser?.id) return;
    if (error) {
      if (esAusente(error)) disponible = false;
      else { el('notificaciones-estado').textContent = 'No se pudo guardar la lectura. Inténtalo de nuevo.'; return; }
    } else { permitidas.forEach(id => leidasLocales.add(String(id))); filas = filas.map(n => permitidas.includes(n.id) ? { ...n, leida_en: new Date().toISOString() } : n); }
    pintar();
  } catch { if (turno === version) el('notificaciones-estado').textContent = 'No se pudo guardar la lectura. Inténtalo de nuevo.'; }
  finally { if (turno === version) { marcando = false; if (el('notificaciones-marcar')) el('notificaciones-marcar').disabled = !disponible || !filas.some(n => !n.leida_en); } }
}
export function navegar(destino) {
  cerrar();
  if (destino === 'erp') {
    el('erp-modal')?.classList.remove('hidden'); window.ERPModule?.registrarAperturaERP(); window.ERPModule?.switchERPTab('pedidos');
  } else if (destino === 'notificaciones') abrir();
  else if (destino === 'auxilio') {
    el('servicios-cliente')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.ServiciosModule?.actualizarMisSolicitudes();
  } else if (destino === 'prestador') el('servicios-panel')?.click();
  else if (destino === 'repartidor') el('repartidor-abrir')?.click();
  else if (destino === 'mi-negocio') window.LogisticsModule?.abrirRegistroNegocio();
  else if (destino === 'pedidos') {
    el('account-modal')?.classList.remove('hidden'); window.ProfileModule?.switchProfileTab('pedidos'); window.AuthModule?.loadOrderHistory();
  }
}
function ruta() {
  const destino = new URLSearchParams(window.location.hash.slice(1)).get('avisos');
  if (currentUser && ['pedidos', 'erp', 'prestador', 'mi-negocio', 'auxilio', 'notificaciones', 'repartidor'].includes(destino)) navegar(destino);
}
function iniciar() {
  registrarCierreConEscape('notificaciones-modal', cerrar);
  el('notificaciones-lista')?.addEventListener('click', evento => {
    const enlace = evento.target.closest('[data-notificacion]');
    if (enlace) {
      evento.preventDefault();
      const fila = filas.find(n => String(n.id) === enlace.dataset.notificacion);
      if (fila) { marcarLeidas([fila.id]); navegar(destinoNotificacion(fila)); }
    }
    const boton = evento.target.closest('[data-leida]');
    if (boton) marcarLeidas([boton.dataset.leida]);
  });
  pintar(); ruta();
}
window.addEventListener('hashchange', ruta);
window.addEventListener('autotech:sesion', () => { limpiar(); ruta(); });
if (window.__modulosListos) iniciar();
else window.addEventListener('autotech:modulos-listos', iniciar, { once: true });

export async function actualizarPendientes(id) {
  const consulta = ++consultaPendientes, uid = currentUser?.id;
  negocioPendientes = id;
  const nodo = el('erp-pendientes-resumen');
  if (!nodo) return;
  const panel = el('erp-pendientes');
  const visible = window.ERPModule?.mostrarPendientesERP?.() ?? false;
  if (panel) panel.hidden = !visible;
  if (!visible) { nodo.textContent = ''; return; }
  nodo.textContent = 'Consultando pendientes…';
  if (!uid || id == null) { nodo.textContent = 'Selecciona un negocio para consultar sus pendientes.'; return; }
  try {
    const { data, error } = await (window.AvisosModule?.lecturaCompartida(`resumen-pendientes:${id}`, () => supabaseClient.rpc('negocio_resumen_pendientes', { p_tipo: 'refaccionaria', p_id: id })) ?? supabaseClient.rpc('negocio_resumen_pendientes', { p_tipo: 'refaccionaria', p_id: id }));
    if (consulta !== consultaPendientes || uid !== currentUser?.id || negocioPendientes !== id) return;
    if (error) { nodo.textContent = esAusente(error) ? 'El resumen de pendientes todavía no está disponible.' : 'No se pudieron consultar los pendientes.'; return; }
    const cantidad = Number(data?.pedidos_pendientes ?? 0) + Number(data?.solicitudes_pendientes ?? 0);
    const fecha = data?.responder_antes ? new Date(data.responder_antes) : null;
    nodo.textContent = `${cantidad} pendientes de responder${fecha && Number.isFinite(fecha.getTime()) ? ` · Plazo más próximo: ${fecha.toLocaleString('es-MX')}` : ''}.`;
  } catch { if (consulta === consultaPendientes && uid === currentUser?.id) nodo.textContent = 'No se pudieron consultar los pendientes.'; }
}
