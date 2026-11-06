import { confirmar, solicitarTexto, conDisparador } from './dialogos.js';
/* ============================================
   AUTOTECH PRO — customer-profile.js
   Customer Profile: Garage & Locations
   ============================================ */

import { supabaseClient, showToast } from './app.js';
import { currentUser } from './auth.js';
import { escapeHTML, argumentoInline, coordenadasDeFila } from './logistics-core.js';

// ── ESTADO DEL MÓDULO ──────────────────────
let garageVehiculos = [];
let direccionesCliente = [];

/** Avisa a catálogo, carrito y mapa de que las direcciones guardadas cambiaron (selector de origen, distancias). */
function avisarCambioDirecciones() {
  window.dispatchEvent(new CustomEvent('autotech:direcciones'));
}

/**
 * Al cerrar sesión se descartan el garage y las ubicaciones de la cuenta que salió, tanto de la memoria
 * como de la pantalla (el modal de Mi Cuenta sigue en el DOM aunque esté oculto).
 */
function limpiarDatosPrivados() {
  garageVehiculos = [];
  direccionesCliente = [];
  for (const id of ['garage-list', 'ubicaciones-list', 'order-history-list']) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  }
}

window.addEventListener('autotech:sesion', (evento) => {
  if (evento?.detail?.autenticado === false) limpiarDatosPrivados();
});

// ── NAVEGACIÓN DE PESTAÑAS ─────────────────
export function switchProfileTab(tabName) {
  // Pestañas: 'pedidos', 'garage', 'ubicaciones'
  const tabs = ['pedidos', 'garage', 'ubicaciones'];
  
  tabs.forEach(tab => {
    const btn = document.getElementById(`tab-btn-${tab}`);
    const content = document.getElementById(`tab-content-${tab}`);
    
    if (btn && content) {
      if (tab === tabName) {
        btn.classList.add('active-profile-tab');
        content.classList.remove('hidden');
      } else {
        btn.classList.remove('active-profile-tab');
        content.classList.add('hidden');
      }
    }
  });
  
  // Cargar datos de la pestaña activa
  if (tabName === 'pedidos') window.dispatchEvent(new CustomEvent('autotech:avisos-vista', { detail: { fuente: 'pedidos' } }));
  if (tabName === 'garage') loadGarage();
  if (tabName === 'ubicaciones') loadUbicaciones();
}

// ══════════════════════════════════════════════
// GARAGE DE VEHÍCULOS
// ══════════════════════════════════════════════

export async function loadGarage() {
  console.log('[Profile] 🚗 Cargando garage...');
  
  if (!currentUser) {
    console.warn('[Profile] ⚠️  Usuario no autenticado');
    return;
  }
  
  const container = document.getElementById('garage-list');
  if (!container) return;
  
  container.innerHTML = '<div class="text-center py-4 text-zinc-500 text-xs">Cargando...</div>';
  
  try {
    const { data, error } = await supabaseClient
      .from('garage_vehiculos')
      .select('*')
      .eq('user_id', currentUser.id)
      .order('id', { ascending: false });
    
    if (error) throw error;
    
    garageVehiculos = data || [];
    console.log(`[Profile] ✅ ${garageVehiculos.length} vehículos cargados`);
    
    renderGarage();
  } catch (err) {
    console.error('[Profile] ❌ Error al cargar garage:', err);
    container.innerHTML = `<div class="text-red-400 text-xs text-center py-4">Error: ${escapeHTML(err.message)}</div>`;
  }
}

function renderGarage() {
  const container = document.getElementById('garage-list');
  if (!container) return;
  
  if (garageVehiculos.length === 0) {
    container.innerHTML = `
      <div class="text-center py-10 flex flex-col items-center gap-3">
        <div class="w-14 h-14 rounded-2xl glass-card flex items-center justify-center">
          <i class="fa-solid fa-car text-zinc-600 text-2xl"></i>
        </div>
        <p class="text-zinc-500 text-xs font-medium">Aún no has agregado vehículos</p>
        <p class="text-zinc-600 text-[10px]">Agrega tus autos para encontrar refacciones compatibles</p>
      </div>`;
    return;
  }
  
  container.innerHTML = garageVehiculos.map(vehiculo => `
    <div class="garage-item rounded-2xl p-4 glass-card border border-white/5 hover:border-orange-500/30 transition-all">
      <div class="flex items-start justify-between mb-3">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl btn-primary flex items-center justify-center flex-shrink-0">
            <i class="fa-solid fa-car-side text-white text-sm"></i>
          </div>
          <div>
            <div class="text-white text-sm font-black">${escapeHTML(vehiculo.apodo || 'Mi Carro')}</div>
            <div class="text-zinc-400 text-xs font-semibold mt-0.5">
              ${escapeHTML(vehiculo.marca || '')} ${escapeHTML(vehiculo.modelo || '')} ${escapeHTML(String(vehiculo.ano ?? ''))}
            </div>
          </div>
        </div>
        <button onclick="window.ProfileModule.eliminarVehiculo(${vehiculo.id})"
          class="w-7 h-7 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 text-xs flex items-center justify-center transition">
          <i class="fa-solid fa-trash text-[10px]"></i>
        </button>
      </div>
      ${vehiculo.placas ? `<div class="text-zinc-600 text-[10px] mb-3"><i class="fa-solid fa-id-card mr-1"></i>Placas: ${escapeHTML(vehiculo.placas || '')}</div>` : ''}
      <button onclick="window.ProfileModule.buscarRefaccionesCompatibles(${argumentoInline(vehiculo.marca || '')}, ${argumentoInline(vehiculo.modelo || '')}, ${Number(vehiculo.ano) || 0})"
        class="btn-primary w-full text-white font-bold py-2 rounded-xl text-xs flex items-center justify-center gap-2">
        <i class="fa-solid fa-magnifying-glass text-[10px]"></i>
        Ver Refacciones Compatibles
      </button>
    </div>
  `).join('');
}

export async function agregarVehiculo(e) {
  e.preventDefault();
  
  if (!currentUser) {
    showToast('Inicia sesión para agregar vehículos', 'warning');
    return;
  }
  
  const apodo = document.getElementById('garage-apodo').value.trim();
  const marca = document.getElementById('garage-marca').value.trim();
  const modelo = document.getElementById('garage-modelo').value.trim();
  const ano = parseInt(document.getElementById('garage-ano').value);
  const placas = document.getElementById('garage-placas').value.trim().toUpperCase();
  
  if (!marca || !modelo || !ano) {
    showToast('Completa los campos obligatorios', 'warning');
    return;
  }
  
  console.log('[Profile] ➕ Agregando vehículo...');
  
  try {
    const { error } = await supabaseClient
      .from('garage_vehiculos')
      .insert([{
        user_id: currentUser.id,
        apodo: apodo || `${marca} ${modelo}`,
        marca,
        modelo,
        ano,
        placas: placas || null
      }]);
    
    if (error) throw error;
    
    console.log('[Profile] ✅ Vehículo agregado');
    showToast(`${marca} ${modelo} agregado a tu garage`, 'success');
    
    // Reset form
    document.getElementById('form-agregar-vehiculo').reset();
    
    // Reload garage
    await loadGarage();
  } catch (err) {
    console.error('[Profile] ❌ Error al agregar vehículo:', err);
    showToast('Error al agregar vehículo: ' + err.message, 'error');
  }
}

export async function eliminarVehiculo(vehiculoId) {
  return conDisparador('eliminarVehiculo', async () => {
  if (!await confirmar({ titulo: 'Confirmar acción', mensaje: '¿Eliminar este vehículo de tu garage? Se borrará de tu lista de vehículos.', peligro: true })) return;
  
  console.log(`[Profile] 🗑️  Eliminando vehículo ${vehiculoId}...`);
  
  try {
    const { error } = await supabaseClient
      .from('garage_vehiculos')
      .delete()
      .eq('id', vehiculoId)
      .eq('user_id', currentUser.id);
    
    if (error) throw error;
    
    console.log('[Profile] ✅ Vehículo eliminado');
    showToast('Vehículo eliminado', 'info');
    
    await loadGarage();
  } catch (err) {
    console.error('[Profile] ❌ Error al eliminar vehículo:', err);
    showToast('Error al eliminar: ' + err.message, 'error');
  }

  }, document.activeElement);
}

export function buscarRefaccionesCompatibles(marca, modelo, ano) {
  console.log(`[Profile] 🔍 Buscando refacciones para ${marca} ${modelo} ${ano}`);
  
  // Cerrar modal
  window.AuthModule.toggleAccountModal();
  
  // Aplicar filtro en el catálogo principal
  const filtroAuto = document.getElementById('filtro-auto');
  if (filtroAuto) {
    // Set marca in dropdown if exists
    const option = Array.from(filtroAuto.options).find(opt => opt.value.includes(marca));
    if (option) {
      filtroAuto.value = option.value;
    }
  }
  
  // Set search input
  const searchInput = document.getElementById('search-input');
  if (searchInput) {
    searchInput.value = `${marca} ${modelo}`;
  }
  
  // Execute filters
  if (window.ejecutarFiltros) {
    window.ejecutarFiltros();
  }
  
  // Scroll to catalog
  document.getElementById('grid-productos')?.scrollIntoView({ behavior: 'smooth' });
  
  showToast(`Mostrando refacciones para ${marca} ${modelo}`, 'info', 4000);
}

// ══════════════════════════════════════════════
// UBICACIONES GPS
// ══════════════════════════════════════════════

export async function loadUbicaciones() {
  console.log('[Profile] 📍 Cargando ubicaciones...');
  
  if (!currentUser) {
    console.warn('[Profile] ⚠️  Usuario no autenticado');
    return;
  }
  
  const container = document.getElementById('ubicaciones-list');
  if (!container) return;
  
  container.innerHTML = '<div class="text-center py-4 text-zinc-500 text-xs">Cargando...</div>';
  
  try {
    const { data, error } = await supabaseClient
      .from('direcciones_clientes')
      .select('*')
      .eq('user_id', currentUser.id)
      .order('id', { ascending: false });
    
    if (error) throw error;
    
    direccionesCliente = data || [];
    console.log(`[Profile] ✅ ${direccionesCliente.length} ubicaciones cargadas`);
    
    renderUbicaciones();
  } catch (err) {
    console.error('[Profile] ❌ Error al cargar ubicaciones:', err);
    container.innerHTML = `<div class="text-red-400 text-xs text-center py-4">Error: ${escapeHTML(err.message)}</div>`;
  }
}

function renderUbicaciones() {
  const container = document.getElementById('ubicaciones-list');
  if (!container) return;
  
  if (direccionesCliente.length === 0) {
    container.innerHTML = `
      <div class="text-center py-10 flex flex-col items-center gap-3">
        <div class="w-14 h-14 rounded-2xl glass-card flex items-center justify-center">
          <i class="fa-solid fa-map-marker-alt text-zinc-600 text-2xl"></i>
        </div>
        <p class="text-zinc-500 text-xs font-medium">Aún no has guardado ubicaciones</p>
        <p class="text-zinc-600 text-[10px]">Agrega direcciones frecuentes para envíos rápidos</p>
      </div>`;
    return;
  }
  
  container.innerHTML = direccionesCliente.map(ubicacion => `
    <div class="ubicacion-item rounded-2xl p-4 glass-card border border-white/5 hover:border-orange-500/30 transition-all">
      <div class="flex items-start justify-between mb-3">
        <div class="flex items-center gap-3 flex-1">
          <div class="w-10 h-10 rounded-xl bg-orange-500/10 flex items-center justify-center flex-shrink-0">
            <i class="fa-solid fa-location-dot text-orange-400 text-sm"></i>
          </div>
          <div class="flex-1 min-w-0">
            <div class="text-white text-sm font-black">${escapeHTML(ubicacion.alias || '')}</div>
            <div class="text-zinc-400 text-[10px] mt-1 leading-relaxed">${escapeHTML(ubicacion.direccion_completa || '')}</div>
            ${ubicacion.codigo_postal ? `<div class="text-zinc-600 text-[10px] mt-1">CP: ${escapeHTML(ubicacion.codigo_postal || '')}</div>` : ''}
          </div>
        </div>
        <button onclick="window.ProfileModule.eliminarUbicacion(${ubicacion.id})"
          class="w-7 h-7 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 text-xs flex items-center justify-center transition">
          <i class="fa-solid fa-trash text-[10px]"></i>
        </button>
      </div>
      ${ubicacion.notas ? `<div class="text-zinc-500 text-[10px] mb-3 italic"><i class="fa-solid fa-note-sticky mr-1"></i>${escapeHTML(ubicacion.notas || '')}</div>` : ''}
      <div class="flex gap-2">
        ${coordenadasDeFila(ubicacion) ? `
          <button onclick="window.ProfileModule.abrirEnMapa(${coordenadasDeFila(ubicacion).lat}, ${coordenadasDeFila(ubicacion).lng})"
            class="btn-secondary flex-1 text-zinc-300 font-semibold py-2 rounded-xl text-xs flex items-center justify-center gap-2">
            <i class="fa-solid fa-map text-[10px]"></i>
            Ver en Mapa
          </button>
        ` : ''}
      </div>
    </div>
  `).join('');
}

export async function agregarUbicacion(e) {
  e.preventDefault();
  
  if (!currentUser) {
    showToast('Inicia sesión para agregar ubicaciones', 'warning');
    return;
  }
  
  const alias = document.getElementById('ubicacion-alias').value.trim();
  const direccion = document.getElementById('ubicacion-direccion').value.trim();
  const cp = document.getElementById('ubicacion-cp').value.trim();
  const notas = document.getElementById('ubicacion-notas').value.trim();
  const latInput = document.getElementById('ubicacion-lat');
  const lngInput = document.getElementById('ubicacion-lng');
  
  const lat = latInput.value ? parseFloat(latInput.value) : null;
  const lng = lngInput.value ? parseFloat(lngInput.value) : null;
  
  if (!alias || !direccion) {
    showToast('Completa el alias y la dirección', 'warning');
    return;
  }
  
  console.log('[Profile] ➕ Agregando ubicación...');
  
  try {
    const { error } = await supabaseClient
      .from('direcciones_clientes')
      .insert([{
        user_id: currentUser.id,
        alias,
        direccion_completa: direccion,
        latitud: lat,
        longitud: lng,
        codigo_postal: cp || null,
        notas: notas || null
      }]);
    
    if (error) throw error;
    
    console.log('[Profile] ✅ Ubicación agregada');
    showToast(`${alias} agregado a tus ubicaciones`, 'success');
    
    // Reset form
    document.getElementById('form-agregar-ubicacion').reset();
    
    // Reload ubicaciones
    await loadUbicaciones();
    avisarCambioDirecciones();
  } catch (err) {
    console.error('[Profile] ❌ Error al agregar ubicación:', err);
    showToast('Error al agregar ubicación: ' + err.message, 'error');
  }
}

export async function eliminarUbicacion(ubicacionId) {
  return conDisparador('eliminarUbicacion', async () => {
  if (!await confirmar({ titulo: 'Confirmar acción', mensaje: '¿Eliminar esta ubicación? Se borrará de tus direcciones guardadas.', peligro: true })) return;
  
  console.log(`[Profile] 🗑️  Eliminando ubicación ${ubicacionId}...`);
  
  try {
    const { error } = await supabaseClient
      .from('direcciones_clientes')
      .delete()
      .eq('id', ubicacionId)
      .eq('user_id', currentUser.id);
    
    if (error) throw error;
    
    console.log('[Profile] ✅ Ubicación eliminada');
    showToast('Ubicación eliminada', 'info');
    
    await loadUbicaciones();
    avisarCambioDirecciones();
  } catch (err) {
    console.error('[Profile] ❌ Error al eliminar ubicación:', err);
    showToast('Error al eliminar: ' + err.message, 'error');
  }

  }, document.activeElement);
}

export async function obtenerUbicacionGPS() {
  console.log('[Profile] 📡 Obteniendo ubicación GPS...');
  
  if (!navigator.geolocation) {
    showToast('Tu navegador no soporta geolocalización', 'error');
    return;
  }
  
  const btn = document.getElementById('btn-gps');
  if (!btn) return;
  
  const originalHTML = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>Obteniendo GPS...';
  
  navigator.geolocation.getCurrentPosition(
    async (position) => {
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;
      
      console.log(`[Profile] ✅ GPS obtenido: ${lat}, ${lng}`);
      
      // Set lat/lng in hidden inputs
      const latInput = document.getElementById('ubicacion-lat');
      const lngInput = document.getElementById('ubicacion-lng');
      if (latInput) latInput.value = lat;
      if (lngInput) lngInput.value = lng;
      
      // Reverse geocoding with OpenStreetMap Nominatim
      try {
        showToast('Obteniendo dirección...', 'info', 2000);
        
        const response = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
          {
            headers: {
              'User-Agent': 'AutoTech-Pro-App/1.0'
            }
          }
        );
        
        if (!response.ok) throw new Error('Error en geocodificación');
        
        const data = await response.json();
        console.log('[Profile] 🗺️  Geocodificación exitosa:', data);
        
        // Extract address components
        const address = data.address || {};
        const road = address.road || address.street || '';
        const houseNumber = address.house_number || '';
        const suburb = address.suburb || address.neighbourhood || '';
        const city = address.city || address.town || address.village || '';
        const postcode = address.postcode || '';
        
        // Build full address
        let fullAddress = '';
        if (road) fullAddress += road;
        if (houseNumber) fullAddress += ` ${houseNumber}`;
        if (suburb) fullAddress += `, ${suburb}`;
        if (city) fullAddress += `, ${city}`;
        
        // Auto-fill form
        const direccionInput = document.getElementById('ubicacion-direccion');
        const cpInput = document.getElementById('ubicacion-cp');
        
        if (fullAddress && direccionInput) {
          direccionInput.value = fullAddress.trim();
        }
        if (postcode && cpInput) {
          cpInput.value = postcode;
        }
        
        showToast('¡Ubicación detectada! Verifica los datos.', 'success', 4000);
        
      } catch (err) {
        console.error('[Profile] ❌ Error en geocodificación:', err);
        showToast('GPS obtenido, pero no se pudo obtener la dirección. Ingrésala manualmente.', 'warning', 4000);
      }
      
      btn.disabled = false;
      btn.innerHTML = originalHTML;
    },
    (error) => {
      console.error('[Profile] ❌ Error GPS:', error);
      
      let message = 'No se pudo obtener tu ubicación';
      if (error.code === 1) message = 'Permiso de ubicación denegado';
      if (error.code === 2) message = 'Ubicación no disponible';
      if (error.code === 3) message = 'Timeout al obtener ubicación';
      
      showToast(message, 'error');
      
      btn.disabled = false;
      btn.innerHTML = originalHTML;
    },
    {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 0
    }
  );
}

export function abrirEnMapa(lat, lng) {
  const url = `https://www.google.com/maps?q=${lat},${lng}`;
  window.open(url, '_blank');
  console.log(`[Profile] 🗺️  Abriendo mapa: ${url}`);
}

// ── EXPORTACIÓN PARA AGENTE IA Y CARRITO ───
export async function obtenerGarageUsuario() {
  if (!currentUser) return [];
  
  try {
    const { data, error } = await supabaseClient
      .from('garage_vehiculos')
      .select('*')
      .eq('user_id', currentUser.id);
    
    if (error) throw error;
    return data || [];
  } catch (err) {
    console.error('[Profile] Error al obtener garage:', err);
    return [];
  }
}

export async function obtenerDireccionesUsuario(alias = null) {
  if (!currentUser) return [];
  
  try {
    let query = supabaseClient
      .from('direcciones_clientes')
      .select('*')
      .eq('user_id', currentUser.id);
    
    if (alias) {
      query = query.ilike('alias', `%${alias}%`);
    }
    
    const { data, error } = await query;
    
    if (error) throw error;
    return data || [];
  } catch (err) {
    console.error('[Profile] Error al obtener direcciones:', err);
    return [];
  }
}
