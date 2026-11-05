/* NOTIF-1: sondeo local. Las únicas lecturas son las ya usadas por las vistas. */
import { supabaseClient, showToast } from './app.js';
import { currentUser } from './auth.js';
import { normalizarMembresias } from './erp-negocio-core.js';
import { huella, detectarEventos, sinDuplicados, tieneActivos, intervalo, puedeConsultar } from './avisos-core.js';

const FUENTES = ['negocio', 'pedidos', 'prestador', 'auxilio', 'notificaciones'];
const INTERRUMPIDA = Symbol('lectura obsoleta u oculta');

// Inyección de E/S para probar el mismo controlador sin reloj, DOM ni red reales.
export function crearGestorAvisos({ usuario, visible, consultar, presentar, limpiar = () => {},
  almacenamiento, programar = setTimeout, cancelar = clearTimeout }) {
  let uid = null, generacion = 0, avisadas = new Set();
  const tipos = Object.fromEntries(FUENTES.map(f => [f, { timer: null, vuelo: false, mapa: null, errores: 0, activos: false, despertar: false }]));
  const permitido = f => puedeConsultar({ sesion: uid, visibilidad: visible(), fuente: f, iniciado: tipos[f].mapa !== null, activos: tipos[f].activos });
  const detener = tipo => { if (tipo.timer !== null) cancelar(tipo.timer); tipo.timer = null; };
  function agendar(f, demora) {
    const tipo = tipos[f];
    detener(tipo);
    if (!permitido(f) || tipo.vuelo) return;
    tipo.timer = programar(() => { tipo.timer = null; ciclo(f); }, demora);
  }
  async function ciclo(f) {
    const tipo = tipos[f];
    detener(tipo);
    if (tipo.vuelo || !permitido(f)) return;
    const turno = generacion, id = uid;
    const vigente = () => turno === generacion && id === usuario()?.id && visible() === 'visible';
    tipo.vuelo = true;
    tipo.despertar = false;
    try {
      const filas = await consultar(f, id, vigente);
      if (!vigente()) return;
      const actual = huella(f, filas);
      const cambiaron = tipo.mapa == null || JSON.stringify(tipo.mapa) !== JSON.stringify(actual);
      const eventos = sinDuplicados(detectarEventos(f, tipo.mapa, actual), avisadas);
      tipo.mapa = actual;
      tipo.activos = tieneActivos(f, actual);
      tipo.errores = 0;
      for (const evento of eventos) {
        avisadas.add(evento.clave);
        for (const clave of evento.claves ?? []) avisadas.add(clave);
      }
      try { almacenamiento?.setItem(`autotech:avisos:${uid}`, JSON.stringify([...avisadas])); } catch { /* Sigue en memoria. */ }
      presentar(f, eventos, actual, filas, cambiaron);
    } catch (error) {
      if (vigente() && error !== INTERRUMPIDA) tipo.errores++;
    } finally {
      tipo.vuelo = false;
      // El candado sobrevive al cambio de sesión: nunca solapar la lectura vieja con la nueva.
      agendar(f, turno !== generacion || tipo.despertar ? 0 : intervalo(f, tipo.errores));
    }
  }
  function sesion() {
    const anterior = uid;
    ++generacion;
    uid = usuario()?.id ?? null;
    if (anterior && anterior !== uid) try { almacenamiento?.removeItem(`autotech:avisos:${anterior}`); } catch { /* Sigue en memoria. */ }
    if (uid !== anterior) avisadas = new Set();
    if (uid && uid !== anterior) try {
      const guardadas = JSON.parse(almacenamiento?.getItem(`autotech:avisos:${uid}`) ?? '[]');
      if (Array.isArray(guardadas)) avisadas = new Set(guardadas.filter(c => typeof c === 'string'));
    } catch { /* Almacenamiento ausente, inválido o bloqueado. */ }
    for (const f of FUENTES) {
      const tipo = tipos[f];
      detener(tipo);
      Object.assign(tipo, { mapa: null, errores: 0, activos: false, despertar: true });
    }
    limpiar();
    visibilidad();
  }
  function visibilidad() {
    for (const f of FUENTES) {
      detener(tipos[f]);
      if (visible() === 'visible') { tipos[f].despertar = true; agendar(f, 0); }
    }
  }
  function activar(f) {
    if (!uid || !tipos[f]) return;
    tipos[f].activos = true;
    tipos[f].despertar = true;
    agendar(f, 0);
  }
  return { sesion, visibilidad, activar, ciclo, estado: f => ({ ...tipos[f] }) };
}

const lecturas = new Map();
let versionLecturas = 0;
export function lecturaCompartida(clave, tarea) {
  const uid = currentUser?.id;
  const anterior = lecturas.get(clave);
  if (anterior && anterior.uid === uid && anterior.version === versionLecturas) return anterior.promesa;
  const registro = { uid, version: versionLecturas };
  registro.promesa = Promise.resolve(anterior?.promesa).catch(() => {}).then(() => {
    if (!uid || uid !== currentUser?.id || registro.version !== versionLecturas) throw INTERRUMPIDA;
    return tarea();
  }).finally(() => {
    if (lecturas.get(clave) === registro) lecturas.delete(clave);
  });
  lecturas.set(clave, registro);
  return registro.promesa;
}

async function consultar(fuente, uid, vigente) {
  if (fuente === 'notificaciones') {
    const respuesta = await lecturaCompartida('notificaciones', () => supabaseClient.rpc('mis_notificaciones', { p_limite: 200, p_solo_no_leidas: false }));
    if (!vigente()) throw INTERRUMPIDA;
    if (['PGRST202', '42883'].includes(respuesta.error?.code)) {
      return Object.assign([], { noDisponible: true });
    }
    if (respuesta.error) throw respuesta.error;
    return respuesta.data ?? [];
  }
  const leer = async (clave, consulta) => {
    if (!vigente()) throw INTERRUMPIDA;
    const { data, error } = await lecturaCompartida(clave, () => {
      if (!vigente()) throw INTERRUMPIDA;
      return consulta();
    });
    if (!vigente()) throw INTERRUMPIDA;
    if (error) throw error;
    return data ?? [];
  };
  if (fuente === 'negocio') {
    const membresias = await leer('membresias-negocio', () => supabaseClient.from('personal_refaccionaria')
      .select('refaccionaria_id, rol_negocio, activo, usuario_id, refaccionarias(nombre_comercial)')
      .eq('usuario_id', uid).eq('activo', true));
    const permitidos = [...new Set(normalizarMembresias(membresias, uid).map(m => String(m.refaccionariaId)))];
    const activo = window.ERPModule?.negocioParaAvisosERP();
    const ids = activo != null ? permitidos.filter(id => id === String(activo)) : permitidos;
    if (activo != null) window.NotificacionesModule?.actualizarPendientes(activo);
    const filas = [];
    for (const id of ids) {
      const datos = await leer(`negocio:${id}`, () => supabaseClient.rpc('negocio_bandeja_pedidos', { p_refaccionaria_id: id, p_limite: 50 }));
      // Defensa adicional: ni la presentación ni las huellas conservan filas de otro negocio.
      filas.push(...datos.filter(f => String(f.refaccionaria_id) === id));
    }
    return filas;
  }
  if (fuente === 'pedidos') {
    const pedidos = await leer('pedidos', () => supabaseClient.from('pedidos').select('*').eq('user_id', uid)
      .order('created_at', { ascending: false }).limit(20));
    if (!pedidos.length) return { pedidos, subordenes: [] };
    const ids = pedidos.map(p => p.id);
    const filas = await leer('subordenes-cliente', () => supabaseClient.from('sub_ordenes_envio').select('id,pedido_id,estado').in('pedido_id', ids).eq('tipo_suborden', 'refacciones'));
    return { pedidos, subordenes: filas.filter(f => ids.some(id => String(id) === String(f.pedido_id))) };
  }
  if (fuente === 'auxilio') return leer('auxilio-cliente', () => supabaseClient.rpc('cliente_mis_solicitudes', { p_limite: 20 }));
  const personal = await leer('membresias-prestador', () => supabaseClient.from('personal_establecimiento')
    .select('establecimiento_id').eq('usuario_id', uid).eq('activo', true));
  const bandejas = [];
  for (const id of new Set(personal.map(p => p.establecimiento_id).filter(id => id != null))) {
    const bandeja = await leer(`prestador:${id}`, () => supabaseClient.rpc('proveedor_bandeja_solicitudes', { p_establecimiento_id: id }));
    bandejas.push({ ...bandeja, establecimiento_id: id });
  }
  return bandejas;
}

const el = id => document.getElementById(id);
const abierto = id => Boolean(el(id) && !el(id).hidden && !el(id).classList.contains('hidden'));
let pendientes = Object.create(null);
const pendientesVistos = new Set();
const noVistos = new Map();
const tituloOriginal = document.title;
function solicitudesVisibles() {
  const nodo = el('servicios-mis-solicitudes');
  if (!nodo || document.visibilityState !== 'visible') return false;
  const rect = nodo.getBoundingClientRect();
  return rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
}
function vistaAbierta(fuente) {
  if (document.visibilityState !== 'visible') return false;
  if (fuente === 'notificaciones') return abierto('notificaciones-modal');
  if (fuente === 'negocio') return abierto('erp-modal') && abierto('erp-tab-pedidos');
  if (fuente === 'prestador') return abierto('servicios-proveedor-modal');
  if (fuente === 'pedidos') return abierto('account-modal') && abierto('tab-content-pedidos');
  return solicitudesVisibles();
}
function pintarContadores() {
  const contar = fuentes => [...noVistos.values()].filter(e => fuentes.includes(e.fuente)).reduce((n, e) => n + e.cantidad, 0);
  const negocio = Object.values(pendientes).filter(f => f.estado === 'Pendiente' && !pendientesVistos.has(f.id)).length;
  for (const [id, cantidad] of [['avisos-badge-erp', negocio], ['avisos-badge-prestador', contar(['prestador'])], ['avisos-badge-cuenta', contar(['pedidos', 'auxilio'])]]) {
    const nodo = el(id);
    if (nodo) { nodo.textContent = String(cantidad); nodo.hidden = !cantidad; nodo.setAttribute('aria-label', `${cantidad} avisos sin ver`); }
  }
  const total = contar(['prestador', 'pedidos', 'auxilio']) + Math.max(negocio, contar(['negocio']));
  document.title = total ? `(${total}) ${tituloOriginal}` : tituloOriginal;
}
export function marcarVistaVista(fuente) {
  for (const [clave, evento] of noVistos) if (evento.fuente === fuente) noVistos.delete(clave);
  if (fuente === 'negocio') for (const f of Object.values(pendientes)) pendientesVistos.add(f.id);
  pintarContadores();
}
function presentar(fuente, eventos, mapa, filas, cambiaron) {
  if (fuente === 'notificaciones') {
    window.NotificacionesModule?.actualizar(filas, !filas.noDisponible);
  }
  if (fuente === 'negocio') pendientes = mapa;
  const vista = vistaAbierta(fuente);
  if (!vista) for (const evento of eventos) noVistos.set(evento.clave, evento);
  // Máximo tres toasts en una lectura, incluyendo el resumen de los restantes.
  const textos = eventos.length > 3 ? [...eventos.slice(0, 2).map(e => e.texto), `Tienes ${eventos.length - 2} cambios más por revisar`] : eventos.map(e => e.texto);
  for (const texto of textos) { showToast(texto, 'info', 7000); if (el('avisos-live')) el('avisos-live').textContent = texto; }
  if (vista) {
    marcarVistaVista(fuente);
    // Los cargadores reciben el resultado leído. No repintar formularios sin cambios.
    if (!cambiaron) return;
    if (fuente === 'negocio') window.ERPModule?.cargarBandejaPedidosERP(filas);
    if (fuente === 'pedidos') window.AuthModule?.loadOrderHistory(filas.pedidos);
    if (fuente === 'prestador') window.ServiciosModule?.actualizarBandeja(filas);
    if (fuente === 'auxilio') window.ServiciosModule?.actualizarMisSolicitudes(filas);
  }
  pintarContadores();
}
let almacenamiento;
try { almacenamiento = window.sessionStorage; } catch { /* El controlador conserva las claves en memoria. */ }
export const gestorAvisos = crearGestorAvisos({ usuario: () => currentUser, visible: () => document.visibilityState,
  consultar, presentar, almacenamiento, limpiar() {
    window.NotificacionesModule?.limpiar();
    pendientes = Object.create(null); pendientesVistos.clear(); noVistos.clear();
    if (el('avisos-live')) el('avisos-live').textContent = '';
    pintarContadores();
  } });
window.addEventListener('autotech:sesion', () => { ++versionLecturas; gestorAvisos.sesion(); });
document.addEventListener('visibilitychange', () => gestorAvisos.visibilidad());
window.addEventListener('autotech:avisos-vista', evento => {
  const fuente = evento.detail?.fuente;
  if (FUENTES.includes(fuente)) marcarVistaVista(fuente);
});
window.addEventListener('autotech:avisos-activar', evento => gestorAvisos.activar(evento.detail?.fuente));

function iniciar() {
  gestorAvisos.sesion();
  // La creación de pedidos ya anuncia su éxito con este toast. Observarlo permite reactivar
  // al cliente inactivo sin modificar checkout ni consultar de forma periódica sin pedidos.
  if (typeof MutationObserver !== 'undefined' && el('toast-container')) {
    new MutationObserver(cambios => {
      for (const cambio of cambios) for (const nodo of cambio.addedNodes) {
        if (/^Pedido #\d+ registrado por /.test(nodo.textContent ?? '')) gestorAvisos.activar('pedidos');
      }
    }).observe(el('toast-container'), { childList: true });
  }
  if (typeof IntersectionObserver !== 'undefined' && el('servicios-mis-solicitudes')) {
    new IntersectionObserver(entradas => {
      if (entradas.some(e => e.isIntersecting) && vistaAbierta('auxilio')) marcarVistaVista('auxilio');
    }).observe(el('servicios-mis-solicitudes'));
  }
}
if (window.__modulosListos) iniciar();
else window.addEventListener('autotech:modulos-listos', iniciar, { once: true });
