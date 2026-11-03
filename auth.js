/* ============================================
   AUTOTECH PRO — auth.js
   Authentication & Role Management
   ============================================ */

import { supabaseClient } from './app.js';
import { showToast } from './app.js';
import { escapeHTML } from './logistics-core.js';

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
    showToast('Credenciales incorrectas: ' + err.message, 'error');
  } finally {
    setButtonLoading(btn, false, '<i class="fa-solid fa-right-to-bracket"></i> Entrar al Sistema');
  }
}

// ── REGISTER ───────────────────────────────
export async function register() {
  const name     = document.getElementById('reg-name').value.trim();
  const email    = document.getElementById('reg-email').value.trim();
  const password = document.getElementById('reg-pass').value.trim();
  const btn      = document.getElementById('reg-btn-submit');

  if (!name || !email || !password) { showToast('Completa todos los campos', 'warning'); return; }
  if (password.length < 6) { showToast('La contraseña debe tener al menos 6 caracteres', 'warning'); return; }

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
    showToast('Error al registrar: ' + err.message, 'error');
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

  const roleLabel = role === 'empleado' ? 'Empleado' : 'Cliente';
  const roleClass = role === 'empleado' ? 'role-chip-employee' : 'role-chip-client';
  const roleIcon  = role === 'empleado' ? 'fa-screwdriver-wrench' : 'fa-user';

  controls.innerHTML = `
    <button onclick="window.CartModule.toggleCart()"
      class="relative btn-secondary text-zinc-300 text-xs font-bold px-3 py-2.5 rounded-xl flex items-center gap-2">
      <i class="fa-solid fa-cart-shopping"></i>
      <span id="cart-badge" class="hidden absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full text-[10px] font-black text-white flex items-center justify-center"
        style="background:linear-gradient(135deg,#f97316,#ea580c);">0</span>
    </button>
    <button onclick="window.AuthModule.toggleAccountModal()"
      class="${roleClass} px-3 py-2 rounded-xl text-xs font-mono font-bold flex items-center gap-2">
      <i class="fa-solid ${roleIcon} text-[10px]"></i>
      <span class="hidden sm:inline">${escapeHTML(user.email.split('@')[0])}</span>
      <span class="hidden sm:inline badge ${roleClass} ml-1">${roleLabel}</span>
    </button>
    <button onclick="window.AuthModule.logout()"
      class="btn-secondary text-zinc-400 text-xs font-bold px-3 py-2 rounded-xl flex items-center gap-1.5">
      <i class="fa-solid fa-right-from-bracket text-[10px]"></i>
      <span class="hidden sm:inline">Salir</span>
    </button>`;
}

// ── UPDATE ADMIN PANEL ─────────────────────
function updateAdminPanel(role) {
  // Get reference to admin panel element
  const panel = document.getElementById('admin-panel');
  const display = document.getElementById('admin-user-display');
  
  // Check if role is 'empleado' or 'admin_refaccionaria'
  if (role === 'empleado' || role === 'admin_refaccionaria') {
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

async function loadOrderHistory() {
  if (!currentUser) return;
  const container = document.getElementById('order-history-list');
  container.innerHTML = `<div class="text-center py-6 text-zinc-500 text-xs">Cargando historial...</div>`;

  try {
    const { data, error } = await supabaseClient
      .from('pedidos')
      .select('*')
      .eq('user_id', currentUser.id)
      .order('created_at', { ascending: false })
      .limit(20);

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
            <span class="badge badge-green">${escapeHTML(order.estado || 'Confirmado')}</span>
          </div>
          <div class="flex justify-between items-center">
            <div class="flex items-center gap-1.5 text-[10px] text-zinc-400">
              <i class="fa-solid ${methodIcon} text-orange-500"></i> ${methodLabel}
            </div>
            <div class="text-sm font-black gradient-text">$${total}</div>
          </div>
          ${order.direccion ? `<div class="mt-2 text-[10px] text-zinc-600 truncate"><i class="fa-solid fa-location-dot mr-1"></i>${escapeHTML(order.direccion)}</div>` : ''}
        </div>`;
    }).join('');
  } catch (err) {
    container.innerHTML = `<div class="text-red-400 text-xs text-center py-4">Error: ${escapeHTML(err.message)}</div>`;
  }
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
  });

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
