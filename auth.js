import { confirmar, solicitarTexto, conDisparador } from './dialogos.js';
/* ============================================
   AUTOTECH PRO — auth.js
   Authentication & Role Management
   ============================================ */

import { supabaseClient } from './app.js';
import { showToast } from './app.js';
import { escapeHTML, argumentoInline } from './logistics-core.js';
import { RETORNO_AUTH } from './app.js';
import { validarCorreo, validarNuevaContrasena, mensajeErrorAuth, direccionPedidoVisible } from './auth-core.js';
import { modeloComprobante, htmlComprobante } from './comprobante-core.js';

const leerAvisos = (clave, tarea) => window.AvisosModule?.lecturaCompartida(clave, tarea) ?? tarea();

// ── STATE ──────────────────────────────────
export let currentUser  = null;
export let currentRole  = null; // 'empleado' | 'cliente' | null

// ── SESSION EVENT ──────────────────────────
/**
 * Tells the other modules that the session changed (login, restored session or logout):
 * window 'autotech:sesion' with detail { autenticado, rol }. logistics-ecosystem.js and the
 * catalog listen to it to reload the saved addresses and the origin selector.
 */
function emitirEventoSesion() {
  window.dispatchEvent(new CustomEvent('autotech:sesion', {
    detail: { autenticado: currentUser !== null, rol: currentRole },
  }));
}

// ── SYNC WITH PROFILES TABLE ───────────────
async function syncUserProfile(user) {
  console.log('[Auth] 🔄 Sincronizando perfil en tabla profiles...');
  
  try {
    const profileData = {
      id: user.id,
      email: user.email,
      full_name: user.user_metadata?.full_name || user.email.split('@')[0],
      // `rol` no se envía: lo asigna y protege la base (trigger trg_proteger_rol_perfil).
      updated_at: new Date().toISOString()
    };
    
    // Upsert: si existe actualiza, si no existe crea
    const { error } = await supabaseClient
      .from('profiles')
      .upsert(profileData, { onConflict: 'id' });
    
    if (error) {
      console.error('[Auth] ❌ Error al sincronizar perfil:', error);
      // No lanzar error, solo loguear (no es crítico)
      return false;
    }
    
    console.log('[Auth] ✅ Perfil sincronizado en tabla profiles');
    return true;
  } catch (err) {
    console.error('[Auth] ❌ Excepción al sincronizar perfil:', err);
    return false;
  }
}

// ── MODAL TOGGLES ──────────────────────────
export function toggleAuthModal(forceTab) {
  const modal = document.getElementById('auth-modal');
  modal.classList.toggle('hidden');
  if (forceTab) switchAuthTab(forceTab);
}

export function switchAuthTab(tab) {
  const loginTab    = document.getElementById('tab-login');
  const registerTab = document.getElementById('tab-register');
  const loginForm   = document.getElementById('form-login');
  const registerForm= document.getElementById('form-register');

  document.getElementById('form-recuperar')?.classList.add('hidden');
  if (tab === 'login') {
    loginTab.classList.add('active-tab');
    registerTab.classList.remove('active-tab');
    loginForm.classList.remove('hidden');
    registerForm.classList.add('hidden');
  } else {
    registerTab.classList.add('active-tab');
    loginTab.classList.remove('active-tab');
    registerForm.classList.remove('hidden');
    loginForm.classList.add('hidden');
  }
}

// ── LOGIN ──────────────────────────────────
export async function login() {
  const email    = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-pass').value.trim();
  const btn      = document.getElementById('login-btn-submit');

  if (!email || !password) { showToast('Ingresa correo y contraseña', 'warning'); return; }

  setButtonLoading(btn, true, 'Verificando...');

  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) throw error;

    await resolveUserRole(data.user);
    await syncUserProfile(data.user);
    toggleAuthModal();
    showToast(`¡Bienvenido de vuelta, ${data.user.email.split('@')[0]}!`, 'success');
  } catch (err) {
    console.error('[Auth] Inicio de sesión fallido:', err);
    showToast(mensajeErrorAuth(err), 'error');
  } finally {
    setButtonLoading(btn, false, '<i class="fa-solid fa-right-to-bracket"></i> Entrar al Sistema');
  }
}

// ── REGISTER ───────────────────────────────
export async function register() {
  const name     = document.getElementById('reg-name').value.trim();
  const email    = document.getElementById('reg-email').value.trim();
  // Sin trim(): los espacios son parte de la contraseña.
  const password = document.getElementById('reg-pass').value;
  const btn      = document.getElementById('reg-btn-submit');

  if (!name || !email || !password) { showToast('Completa todos los campos', 'warning'); return; }
  const errorCorreo = validarCorreo(email);
  if (errorCorreo) { showToast(errorCorreo, 'warning'); return; }
  const errorContrasena = validarNuevaContrasena(password, password);
  if (errorContrasena) { showToast(errorContrasena, 'warning'); return; }

  setButtonLoading(btn, true, 'Creando cuenta...');

  try {
    const { data, error } = await supabaseClient.auth.signUp({
      email,
      password,
      options: { data: { full_name: name } }
    });
    if (error) throw error;

    if (data.user) {
      await syncUserProfile(data.user);
    }

    showToast('¡Cuenta creada! Revisa tu correo para confirmar.', 'success');
    toggleAuthModal();
  } catch (err) {
    console.error('[Auth] Registro fallido:', err);
    showToast(mensajeErrorAuth(err), 'error');
  } finally {
    setButtonLoading(btn, false, '<i class="fa-solid fa-user-plus"></i> Crear Cuenta');
  }
}

// ── LOGOUT ─────────────────────────────────
const CLAVE_AVISO_SESION = 'autotech:aviso-sesion';

/**
 * Deja la pestaña sin rastro de la sesión: oculta ERP y chat, avisa a los módulos y recarga.
 * La recarga es deliberada: el ERP guarda productos con costos y márgenes en memoria
 * (inventory-excel.js) y el agente su historial; ocultarlos no basta en un equipo compartido.
 * @param {string} aviso Mensaje que se muestra tras recargar.
 */
function cerrarSesionLocal(aviso) {
  currentUser = null;
  currentRole = null;
  updateNavUI(null, null);
  updateAdminPanel(null);
  document.getElementById('erp-modal')?.classList.add('hidden');
  document.getElementById('chat-disabled-msg')?.classList.remove('hidden');
  document.getElementById('chat-input-row')?.classList.add('hidden');
  emitirEventoSesion();
  try {
    sessionStorage.setItem(CLAVE_AVISO_SESION, aviso);
  } catch (err) {
    console.warn('[Auth] No se pudo guardar el aviso de sesión:', err);
  }
  window.location.reload();
}

export async function logout() {
  const { error } = await supabaseClient.auth.signOut();
  if (error) console.error('[Auth] signOut devolvió un error; se limpia la sesión local de todas formas:', error);
  cerrarSesionLocal('Sesión cerrada correctamente');
}

// ── RECUPERACIÓN DE CONTRASEÑA ─────────────
/** Muestra u oculta, dentro del modal de acceso, el formulario «¿Olvidaste tu contraseña?». */
export function mostrarRecuperacion(mostrar = true) {
  document.getElementById('form-login')?.classList.toggle('hidden', mostrar);
  document.getElementById('form-recuperar')?.classList.toggle('hidden', !mostrar);
  const correoLogin = document.getElementById('login-email')?.value.trim();
  const correoRecuperar = document.getElementById('recuperar-email');
  if (mostrar && correoRecuperar && correoLogin && !correoRecuperar.value) correoRecuperar.value = correoLogin;
  if (mostrar) correoRecuperar?.focus();
}

/**
 * Envía el enlace de recuperación. La respuesta es la misma exista o no la cuenta, para no revelar
 * qué correos están registrados. El enlace regresa a esta misma página (debe estar en las
 * Redirect URLs de Supabase Auth).
 */
export async function solicitarRecuperacion() {
  const email = document.getElementById('recuperar-email')?.value.trim() ?? '';
  const btn = document.getElementById('recuperar-btn-submit');
  const aviso = document.getElementById('recuperar-aviso');
  const errorCorreo = validarCorreo(email);
  if (errorCorreo) { showToast(errorCorreo, 'warning'); return; }

  setButtonLoading(btn, true, 'Enviando...');
  try {
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}${window.location.pathname}`,
    });
    if (error) throw error;
    if (aviso) {
      aviso.textContent = 'Si existe una cuenta con ese correo, te enviamos un enlace para crear una nueva contraseña. Revisa también tu carpeta de spam.';
      aviso.classList.remove('hidden');
    }
  } catch (err) {
    console.error('[Auth] No se pudo solicitar la recuperación:', err);
    showToast(mensajeErrorAuth(err), 'error', 6000);
  } finally {
    setButtonLoading(btn, false, '<i class="fa-solid fa-paper-plane"></i> Enviar enlace');
  }
}

function abrirNuevaContrasena() {
  document.getElementById('auth-modal')?.classList.add('hidden');
  document.getElementById('nueva-contrasena-modal')?.classList.remove('hidden');
  document.getElementById('nueva-contrasena')?.focus();
}

export function cerrarNuevaContrasena() {
  document.getElementById('nueva-contrasena-modal')?.classList.add('hidden');
  for (const id of ['nueva-contrasena', 'nueva-contrasena-confirmar']) {
    const campo = document.getElementById(id);
    if (campo) campo.value = '';
  }
}

/** Guarda la contraseña nueva con la sesión de recuperación y cierra las demás sesiones abiertas. */
export async function guardarNuevaContrasena() {
  const nueva = document.getElementById('nueva-contrasena')?.value ?? '';
  const confirmacion = document.getElementById('nueva-contrasena-confirmar')?.value ?? '';
  const btn = document.getElementById('nueva-contrasena-btn');
  const errorValidacion = validarNuevaContrasena(nueva, confirmacion);
  if (errorValidacion) { showToast(errorValidacion, 'warning'); return; }

  setButtonLoading(btn, true, 'Guardando...');
  try {
    const { error } = await supabaseClient.auth.updateUser({ password: nueva });
    if (error) throw error;
    // Quien tenga la contraseña anterior no debe seguir dentro en otro dispositivo.
    const { error: errorOtras } = await supabaseClient.auth.signOut({ scope: 'others' });
    if (errorOtras) console.warn('[Auth] No se pudieron cerrar las otras sesiones:', errorOtras);
    cerrarNuevaContrasena();
    showToast('Tu contraseña se actualizó. Ya puedes usar tu cuenta.', 'success', 6000);
  } catch (err) {
    console.error('[Auth] No se pudo actualizar la contraseña:', err);
    showToast(mensajeErrorAuth(err), 'error', 7000);
  } finally {
    setButtonLoading(btn, false, '<i class="fa-solid fa-key"></i> Guardar contraseña');
  }
}

// ── RESOLVE ROLE ───────────────────────────
// Rol autorizado = public.profiles.rol (RLS + trigger impiden autoasignarlo).
// user_metadata lo escribe el propio usuario al registrarse, así que NO es fuente de verdad.
async function leerRolAutorizado(user) {
  const { data, error } = await supabaseClient
    .from('profiles')
    .select('rol')
    .eq('id', user.id)
    .maybeSingle();
  if (error) {
    console.error('[Auth] No se pudo leer el rol del perfil; se trata como cliente:', error);
    return 'cliente';
  }
  return data?.rol || 'cliente';
}

export async function resolveUserRole(user) {
  currentUser = user;
  currentRole = 'cliente';
  const rol = await leerRolAutorizado(user);
  // Otra sesión pudo empezar o terminar mientras se leía el perfil.
  if (currentUser?.id !== user.id) return;
  currentRole = rol;
  updateNavUI(user, currentRole);
  updateAdminPanel(currentRole);
  enableChat();
  emitirEventoSesion();
}

// ── UPDATE NAV ─────────────────────────────
function updateNavUI(user, role) {
  const controls = document.getElementById('auth-controls');

  if (!user) {
    controls.innerHTML = `
      <button onclick="window.AuthModule.toggleAuthModal('login')"
        class="btn-primary text-white font-bold px-4 py-2.5 rounded-xl text-sm flex items-center gap-2">
        <i class="fa-solid fa-user-shield text-xs"></i>
        <span class="hidden sm:inline">Iniciar Sesión</span>
        <span class="sm:hidden">Entrar</span>
      </button>`;
    return;
  }

  const roleLabel = role === 'superadmin' ? 'Superadmin' : role === 'admin_refaccionaria' ? 'Admin negocio' : role === 'empleado' ? 'Empleado' : 'Cliente';
  const esPersonal = ['superadmin', 'admin_refaccionaria', 'empleado'].includes(role);
  const roleClass = esPersonal ? 'role-chip-employee' : 'role-chip-client';
  const roleIcon = esPersonal ? 'fa-screwdriver-wrench' : 'fa-user';

  controls.innerHTML = `
    <button onclick="window.CartModule.toggleCart()" aria-label="Carrito"
      class="relative btn-secondary text-zinc-300 text-xs font-bold px-3 py-2.5 rounded-xl flex items-center gap-2">
      <i class="fa-solid fa-cart-shopping" aria-hidden="true"></i>
      <span id="cart-badge" class="hidden absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full text-[10px] font-black text-white flex items-center justify-center"
        style="background:linear-gradient(135deg,#f97316,#ea580c);">0</span>
    </button>
    <button id="notificaciones-campana" type="button" onclick="window.NotificacionesModule?.abrir()" aria-label="Notificaciones" aria-haspopup="dialog" aria-controls="notificaciones-modal"
      class="relative btn-secondary px-3 py-2.5 rounded-xl">
      <i class="fa-solid fa-bell" aria-hidden="true"></i><span id="notificaciones-contador" class="avisos-badge" hidden></span>
    </button>
    <button onclick="window.AuthModule.toggleAccountModal()" aria-label="Mi cuenta"
      class="${roleClass} px-3 py-2 rounded-xl text-xs font-mono font-bold flex items-center gap-2">
      <i class="fa-solid ${roleIcon} text-[10px]" aria-hidden="true"></i>
      <span id="avisos-badge-cuenta" class="avisos-badge" hidden></span>
      <span class="hidden sm:inline cuenta-nombre" title="${escapeHTML(user.email.split('@')[0])}">${escapeHTML(user.email.split('@')[0])}</span>
      <span class="hidden sm:inline badge ${roleClass} ml-1">${roleLabel}</span>
    </button>
    <button onclick="window.AuthModule.logout()" aria-label="Cerrar sesión"
      class="btn-secondary text-zinc-400 text-xs font-bold px-3 py-2 rounded-xl flex items-center gap-1.5">
      <i class="fa-solid fa-right-from-bracket text-[10px]" aria-hidden="true"></i>
      <span class="hidden sm:inline">Salir</span>
    </button>`;
}

// ── UPDATE ADMIN PANEL ─────────────────────
function updateAdminPanel(role) {
  // Get reference to admin panel element
  const panel = document.getElementById('admin-panel');
  const display = document.getElementById('admin-user-display');
  
  // Check if role is 'empleado' or 'admin_refaccionaria'
  if (role === 'empleado' || role === 'admin_refaccionaria' || role === 'superadmin') {
    // If authorized: remove 'hidden' class from panel
    panel.classList.remove('hidden');
    if (display) display.innerText = currentUser?.email || '';
    
    // If authorized: auto-load ERP dashboard if window.ERPModule exists
    if (window.ERPModule) {
      console.log('[Auth] 🔄 Auto-loading ERP dashboard for authorized role');
      window.ERPModule.loadDashboard();
    }
  } else {
    // If unauthorized: add 'hidden' class to panel
    panel.classList.add('hidden');
  }
}

// ── ENABLE CHAT ────────────────────────────
function enableChat() {
  document.getElementById('chat-disabled-msg')?.classList.add('hidden');
  document.getElementById('chat-input-row')?.classList.remove('hidden');
}

// ── ACCOUNT MODAL ──────────────────────────
export function toggleAccountModal() {
  const modal = document.getElementById('account-modal');
  modal.classList.toggle('hidden');
  if (!modal.classList.contains('hidden')) {
    // Inicializar en pestaña de pedidos
    window.ProfileModule?.switchProfileTab('pedidos');
    loadOrderHistory();
    window.dispatchEvent(new CustomEvent('autotech:avisos-vista', { detail: { fuente: 'pedidos' } }));
  }
}

/**
 * Icono y etiqueta del método de entrega de un pedido para el historial.
 * @param {string} metodo metodo_entrega del pedido.
 * @returns {{ icono: string, etiqueta: string }}
 */
function etiquetaMetodoEntrega(metodo) {
  switch (metodo) {
    case 'domicilio': return { icono: 'fa-truck-fast', etiqueta: 'Envío a Domicilio' };
    case 'tienda': return { icono: 'fa-store', etiqueta: 'Recoger en Tienda' };
    case 'multi_destino': return { icono: 'fa-route', etiqueta: 'Entrega Multi-destino' };
    case 'solo_servicios': return { icono: 'fa-truck-ramp-box', etiqueta: 'Servicios de Auxilio Vial' };
    default: return { icono: 'fa-store', etiqueta: 'Recoger en Tienda' };
  }
}

let consultaHistorial = 0;
if (typeof window.addEventListener === 'function') window.addEventListener('autotech:sesion', () => { ++consultaHistorial; });
export async function loadOrderHistory(datosAvisos) {
  if (!currentUser) return;
  const usuarioId = currentUser.id;
  const consulta = ++consultaHistorial;
  const vigente = () => consulta === consultaHistorial && usuarioId === currentUser?.id;
  const container = document.getElementById('order-history-list');
  container.innerHTML = `<div class="text-center py-6 text-zinc-500 text-xs">Cargando historial...</div>`;

  try {
    const { data, error } = datosAvisos ? { data: datosAvisos } : await leerAvisos('pedidos', () => supabaseClient
      .from('pedidos')
      .select('*')
      .eq('user_id', currentUser.id)
      .order('created_at', { ascending: false })
      .limit(20));

    if (!vigente()) return;
    if (error) throw error;

    if (!data || data.length === 0) {
      container.innerHTML = `
        <div class="text-center py-10 flex flex-col items-center gap-3">
          <div class="w-12 h-12 rounded-2xl glass-card flex items-center justify-center">
            <i class="fa-solid fa-box-open text-zinc-600 text-xl"></i>
          </div>
          <p class="text-zinc-500 text-xs font-medium">Aún no tienes pedidos</p>
        </div>`;
      return;
    }

    container.innerHTML = data.map(order => {
      const date = new Date(order.created_at).toLocaleDateString('es-MX', { day:'2-digit', month:'short', year:'numeric' });
      const total = Number(order.total).toLocaleString('es-MX', { minimumFractionDigits: 2 });
      const { icono: methodIcon, etiqueta: methodLabel } = etiquetaMetodoEntrega(order.metodo_entrega);
      return `
        <div class="order-item">
          <div class="flex justify-between items-start mb-2">
            <div>
              <div class="text-xs font-black text-white">#${order.id.toString().slice(-6).toUpperCase()}</div>
              <div class="text-[10px] text-zinc-500 mt-0.5">${date}</div>
            </div>
            <span class="badge ${order.estado === 'Cancelado' ? 'badge-red' : order.estado === 'Completado' ? 'badge-green' : 'badge-orange'}">${escapeHTML(order.estado || 'Confirmado')}</span>
          </div>
          <div class="flex justify-between items-center">
            <div class="flex items-center gap-1.5 text-[10px] text-zinc-400">
              <i class="fa-solid ${methodIcon} text-orange-500"></i> ${methodLabel}
            </div>
            <div class="text-sm font-black gradient-text">$${total}</div>
          </div>
          ${order.direccion ? `<div class="mt-2 text-[10px] text-zinc-600 truncate"><i class="fa-solid fa-location-dot mr-1"></i>${escapeHTML(direccionPedidoVisible(order.direccion))}</div>` : ''}
          <button type="button" onclick="window.AuthModule.abrirComprobante(${Number(order.id)})"
            class="mt-2 text-[11px] font-bold text-orange-300 hover:text-white underline underline-offset-2">Ver comprobante</button>
        </div>`;
    }).join('');
  } catch (err) {
    if (!vigente()) return;
    container.innerHTML = `<div class="text-red-400 text-xs text-center py-4">Error: ${escapeHTML(err.message)}</div>`;
  }
}

// ── COMPROBANTE DE PEDIDO ──────────────────
/**
 * Abre el comprobante de un pedido propio. RLS solo deja leer pedidos, sub-órdenes y partidas del
 * usuario con sesión, así que un id ajeno devuelve «no encontrado».
 */
let pedidoComprobanteActual = null;
let focoAnteriorComprobante = null;

function tecladoComprobante(evento) {
  const modal = document.getElementById('comprobante-modal');
  if (evento.key !== 'Escape' || !modal || modal.classList.contains('hidden')) return;
  evento.preventDefault();
  evento.stopPropagation();
  cerrarComprobante();
}

export async function abrirComprobante(pedidoId) {
  const contenedor = document.getElementById('comprobante-contenido');
  const modal = document.getElementById('comprobante-modal');
  if (!contenedor || !modal) return;
  if (modal.classList.contains('hidden')) {
    focoAnteriorComprobante = document.activeElement;
  }
  pedidoComprobanteActual = pedidoId;
  contenedor.innerHTML = '<p class="text-zinc-400 text-xs py-6 text-center">Cargando comprobante…</p>';
  modal.classList.remove('hidden');
  // Captura Escape antes de la pila global para conservar abierto «Mi cuenta».
  document.addEventListener('keydown', tecladoComprobante, true);
  document.getElementById('comprobante-cerrar')?.focus();
  try {
    const [pedido, subOrdenes, items] = await Promise.all([
      supabaseClient.from('pedidos').select('*').eq('id', pedidoId).maybeSingle(),
      supabaseClient.from('sub_ordenes_envio').select('*').eq('pedido_id', pedidoId),
      supabaseClient.from('pedido_items').select('*').eq('pedido_id', pedidoId),
    ]);
    if (pedidoId !== pedidoComprobanteActual) return;
    const error = pedido.error || subOrdenes.error || items.error;
    if (error) throw error;
    if (!pedido.data) {
      contenedor.innerHTML = '<p class="text-red-300 text-xs py-6 text-center">No encontramos ese pedido en tu cuenta.</p>';
      return;
    }
    contenedor.innerHTML = htmlComprobante(modeloComprobante({ pedido: pedido.data, subOrdenes: subOrdenes.data ?? [], items: items.data ?? [] }));
    const usuarioDelivery = currentUser?.id;
    const resumenes = await Promise.all((subOrdenes.data ?? []).map(async sub => {
      const { data, error } = await supabaseClient.rpc('cliente_seguimiento_entrega', { p_sub_orden_id: sub.id });
      return { sub, data, error };
    }));
    if (pedidoId !== pedidoComprobanteActual || usuarioDelivery !== currentUser?.id) return;
    for (const { sub, data, error } of resumenes) {
      if (!data || error) continue;
      const bloque = document.createElement('section'); bloque.className = 'at-card';
      const texto = document.createElement('p'); texto.textContent = `Parte #${sub.id} · Delivery: ${data.estado} · ${data.nombre_publico}`; bloque.append(texto);
      if (data.estado === 'recogida') {
        const boton = document.createElement('button'); boton.type = 'button'; boton.className = 'at-btn'; boton.style.minHeight = '44px'; boton.textContent = 'Ver repartidor en el mapa';
        boton.addEventListener('click', async () => {
          if (usuarioDelivery !== currentUser?.id) return;
          const { mostrarSeguimientoCliente } = await import('./repartidor.js'); await mostrarSeguimientoCliente(sub.id);
        }); bloque.append(boton);
      }
      contenedor.append(bloque);
    }
  } catch (err) {
    if (pedidoId !== pedidoComprobanteActual) return;
    console.error('[Auth] No se pudo cargar el comprobante:', err);
    contenedor.innerHTML = '<p class="text-red-300 text-xs py-6 text-center">No pudimos cargar el comprobante. Inténtalo de nuevo.</p>';
  }
}

export async function verCodigoEntrega(id, regenerar = false) {
  return conDisparador('verCodigoEntrega', async () => {
  const contenedor = document.getElementById(`codigo-entrega-${id}`);
  const usuarioId = currentUser?.id;
  if (!contenedor || !usuarioId) return;
  if (regenerar && !await confirmar({ titulo: 'Confirmar acción', mensaje: '¿Generar otro código? El anterior dejará de funcionar.', peligro: true })) return;
  try {
    const { data, error } = await supabaseClient.rpc('cliente_codigo_entrega', {
      p_sub_orden_id: id, p_regenerar: regenerar,
    });
    if (usuarioId !== currentUser?.id || contenedor !== document.getElementById(`codigo-entrega-${id}`)) return;
    if (error) throw error;
    contenedor.innerHTML = `<p class="text-3xl font-bold">${escapeHTML(data)}</p>
      <button type="button" class="btn-secondary px-3 py-2 rounded-xl" onclick="window.AuthModule?.verCodigoEntrega(${argumentoInline(id)}, true)">Generar otro código</button>`;
  } catch (error) {
    if (usuarioId === currentUser?.id) showToast(error.message, 'error');
  }

  }, document.activeElement);
}

export async function cancelarSubordenCliente(id) {
  return conDisparador('cancelarSubordenCliente', async () => {
  const usuarioId = currentUser?.id;
  const pedidoId = pedidoComprobanteActual;
  if (!usuarioId || pedidoId == null) return;
  if (!await confirmar({ titulo: 'Confirmar acción', mensaje: '¿Cancelar esta parte del pedido? Se cancelarán los productos de esta parte del pedido.', peligro: true })) return;
  try {
    const { error } = await supabaseClient.rpc('cliente_cancelar_suborden', {
      p_sub_orden_id: id, p_motivo: null,
    });
    if (usuarioId !== currentUser?.id) return;
    if (error) throw error;
    showToast('Esta parte del pedido fue cancelada', 'success');
    if (pedidoId === pedidoComprobanteActual) await abrirComprobante(pedidoId);
    await loadOrderHistory();
  } catch (error) {
    if (usuarioId === currentUser?.id) showToast(error.message, 'error');
  }

  }, document.activeElement);
}

export function cerrarComprobante() {
  const modal = document.getElementById('comprobante-modal');
  if (!modal || modal.classList.contains('hidden')) return;
  pedidoComprobanteActual = null;
  document.getElementById('comprobante-contenido')?.replaceChildren();
  modal.classList.add('hidden');
  document.removeEventListener('keydown', tecladoComprobante, true);
  if (focoAnteriorComprobante?.isConnected) focoAnteriorComprobante.focus();
  focoAnteriorComprobante = null;
}

// ── VERIFY INITIAL SESSION ─────────────────
export async function verificarSesionInicial() {
  try {
    const aviso = sessionStorage.getItem(CLAVE_AVISO_SESION);
    if (aviso) {
      sessionStorage.removeItem(CLAVE_AVISO_SESION);
      showToast(aviso, 'info');
    }
  } catch (err) {
    console.warn('[Auth] No se pudo leer el aviso de sesión:', err);
  }

  // Sesión que expira sin poder renovarse o cierre en otra pestaña: esta pestaña no debe seguir
  // mostrando ERP ni datos de la cuenta.
  supabaseClient.auth.onAuthStateChange((evento) => {
    if (evento === 'SIGNED_OUT' && currentUser) cerrarSesionLocal('Tu sesión terminó. Inicia sesión de nuevo para continuar.');
    if (evento === 'PASSWORD_RECOVERY') abrirNuevaContrasena();
  });

  // Enlace de correo: supabase-js ya consumió el fragmento al crearse (RETORNO_AUTH se leyó antes).
  if (RETORNO_AUTH.tipo === 'error') {
    history.replaceState(null, '', window.location.pathname + window.location.search);
    toggleAuthModal('login');
    mostrarRecuperacion(true);
    showToast(RETORNO_AUTH.mensaje, 'warning', 8000);
  }

  try {
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session) return;
    // getSession() solo lee localStorage. Un token revocado, corrupto o de un usuario borrado hace que
    // PostgREST rechace TODAS las peticiones (también el catálogo público), así que se confirma con Auth
    // y, si lo rechaza, se descarta localmente para seguir como visitante.
    const { data: { user }, error } = await supabaseClient.auth.getUser();
    if (error && [400, 401, 403].includes(error.status)) {
      console.warn('[Auth] La sesión guardada no es válida; se descarta y se continúa sin sesión:', error.message);
      await supabaseClient.auth.signOut({ scope: 'local' });
      showToast('Tu sesión ya no era válida. Inicia sesión de nuevo.', 'info');
      return;
    }
    // Sin red no se puede confirmar: se conserva la sesión y el servidor decidirá en cada petición.
    await resolveUserRole(user ?? session.user);
    await syncUserProfile(user ?? session.user);
    if (RETORNO_AUTH.tipo === 'recuperacion') abrirNuevaContrasena();
  } catch (err) {
    console.warn('Session check failed:', err);
  }
}

// ── HELPER: BUTTON LOADING STATE ───────────
export function setButtonLoading(btn, loading, html) {
  if (!btn) return;
  btn.disabled = loading;
  if (loading) {
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>' + html;
  } else {
    btn.innerHTML = html;
  }
}
