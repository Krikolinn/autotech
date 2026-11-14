/* ============================================
   AUTOTECH PRO — cart.js
   Carrito multi-destino, sub-órdenes, servicios, checkout y Modo Mecánico
   Con persistencia en localStorage y validación de stock
   ============================================ */

import { supabaseClient, showToast } from './app.js';
import { currentUser } from './auth.js';
import { setButtonLoading } from './auth.js';
import { getProductById } from './app.js';
import {
  resolverDestinoPredeterminado,
  restaurarDestinosCarrito,
  aplicarModalidadEntregaCarrito,
  agruparEnSubOrdenes,
  calcularResumenPedido,
  construirSolicitudCheckout,
  interpretarErrorCheckout,
  calcularResumenCotizacion,
  generarTextoCotizacion,
  cotizarServicio,
  formatearMXN,
  precioConIva,
  IMAGEN_SIN_FOTO,
  escapeHTML,
  argumentoInline,
  coordenadasDeFila,
  revalidarDestinos,
} from './logistics-core.js';
import {
  obtenerDireccionesVerificadas,
  listarDireccionesGuardadas,
  obtenerEstrategiaActiva,
  obtenerPreferenciaRecoger,
  obtenerModoOrigen,
  obtenerTallerSeleccionado,
  obtenerCoordenadasCliente,
  obtenerSucursales,
} from './logistics-ecosystem.js';

// ── CONSTANTS ──────────────────────────────
const CART_STORAGE_KEY = 'autotech_cart_v1';
const CART_SERVICIOS_KEY = 'autotech_cart_servicios_v1';
const CART_EXPIRY_DAYS = 7;
const CART_TIMESTAMP_KEY = 'autotech_cart_timestamp';

// ── CART STATE ─────────────────────────────
let cartItems = [];      // [{ id, nombre, precio, imagenUrl, cantidad, refaccionariaId?, sucursalNombre?, claveParte?, sku?, destino?, destinoPrevio? }]
let cartServicios = [];  // Servicios_Adicionales [{ uid, tipo, establecimientoId, nombreProveedor, origen, destino, kmFacturable, tarifaBase, costoPorKm, costoKm, total }]
let renderToken = 0;     // Descarta resultados viejos de actualizarResumenLogistico()
let cotizacionToken = 0; // Descarta cotizaciones del servidor que llegan después de una más reciente
// Última cotización del servidor para la solicitud vigente: lo único que el checkout muestra como total
// a pagar y lo que se envía como total_esperado. { firma, datos } | null.
let cotizacionServidor = null;
// Clave de idempotencia por solicitud: un doble clic o reintento no crea dos pedidos. { firma, clave } | null.
let intentoPedido = null;
let modoMecanicoCableado = false;
let cargaInicial = Promise.resolve();

const DESTINO_PENDIENTE = Object.freeze({ tipo: 'pendiente', etiqueta: 'Ubicación pendiente' });

/** Obtiene el origen elegido actualmente sin solicitar permisos y sin aplicar respaldos. */
async function obtenerOrigenExplicitoActual() {
  try {
    const origen = await obtenerCoordenadasCliente({ solicitarPermiso: false, silencioso: true });
    return origen?.estado === 'confirmada' ? origen : null;
  } catch (err) {
    return null;
  }
}

/** Destino inicial para alta/restauración: recoger, snapshot explícito o ubicación pendiente. */
async function resolverDestinoInicial() {
  let estrategia;
  let preferenciaRecoger = false;
  try {
    estrategia = obtenerEstrategiaActiva();
    preferenciaRecoger = obtenerPreferenciaRecoger();
  } catch (err) { /* se mantiene entrega pendiente */ }

  // Recoger es independiente de la ubicación y no debe iniciar ninguna resolución GPS/dirección.
  const recoger = resolverDestinoPredeterminado({ estrategia, preferenciaRecoger, origen: null });
  if (recoger.tipo === 'recoger_tienda') return recoger;

  const origen = await obtenerOrigenExplicitoActual();
  return resolverDestinoPredeterminado({ estrategia, preferenciaRecoger, origen });
}

/** Los importes dependientes pendientes se muestran como estado, nunca como $0. */
function textoImporteCalculado(valor) {
  return Number.isFinite(valor) ? formatearMXN(valor) : 'Pendiente';
}

/** Las distancias todavía no calculables tampoco se presentan como cero kilómetros. */
function textoDistanciaCalculada(valor) {
  return Number.isFinite(valor) ? `${valor} km` : 'Distancia pendiente';
}

// ── PERSISTENCIA ───────────────────────────
function cartExpirado() {
  const timestamp = localStorage.getItem(CART_TIMESTAMP_KEY);
  if (!timestamp) return false;
  const daysDiff = (Date.now() - parseInt(timestamp, 10)) / (1000 * 60 * 60 * 24);
  return daysDiff > CART_EXPIRY_DAYS;
}

async function loadCartFromStorage() {
  try {
    const stored = localStorage.getItem(CART_STORAGE_KEY);
    const timestamp = localStorage.getItem(CART_TIMESTAMP_KEY);
    if (cartExpirado()) {
      console.log('[Cart] 🗑️  Carrito expirado. Limpiando...');
      clearCartStorage();
      return;
    }
    if (stored && timestamp) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) cartItems = parsed;
    }
    const storedServicios = localStorage.getItem(CART_SERVICIOS_KEY);
    if (storedServicios) {
      const parsed = JSON.parse(storedServicios);
      if (Array.isArray(parsed)) cartServicios = parsed;
    }
    // Los carritos previos sin destino reciben recoger, un snapshot del origen explícito vigente o pendiente.
    // Los destinos ya guardados (GPS, dirección, manual o recoger) se conservan sin reinterpretarlos.
    if (cartItems.some((item) => !item?.destino || typeof item.destino !== 'object')) {
      const destinoDefecto = await resolverDestinoInicial();
      cartItems = restaurarDestinosCarrito(cartItems, destinoDefecto);
      saveCartToStorage();
    }
    console.log(`[Cart] ✅ Carrito cargado: ${cartItems.length} ítems, ${cartServicios.length} servicios`);
    updateCartBadge();
  } catch (err) {
    console.error('[Cart] ❌ Error al cargar carrito:', err);
    clearCartStorage();
  }
}

function saveCartToStorage() {
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cartItems));
    localStorage.setItem(CART_SERVICIOS_KEY, JSON.stringify(cartServicios));
    localStorage.setItem(CART_TIMESTAMP_KEY, Date.now().toString());
  } catch (err) {
    console.error('[Cart] ❌ Error al guardar carrito:', err);
    showToast('Error al guardar el carrito', 'error');
  }
}

function clearCartStorage() {
  localStorage.removeItem(CART_STORAGE_KEY);
  localStorage.removeItem(CART_SERVICIOS_KEY);
  localStorage.removeItem(CART_TIMESTAMP_KEY);
}

// ── VALIDACIÓN DE STOCK ────────────────────
async function validateStock(productId, requestedQuantity) {
  try {
    const product = await getProductById(productId);
    if (!product) return { valid: false, reason: 'product_not_found', availableStock: 0 };
    if (product.stock < requestedQuantity) {
      return { valid: false, reason: 'insufficient_stock', availableStock: product.stock };
    }
    return { valid: true, availableStock: product.stock };
  } catch (err) {
    console.error('[Cart] ❌ Error al validar stock:', err);
    return { valid: true, availableStock: 999, warning: true };
  }
}

// ── AGREGAR AL CARRITO ─────────────────────
export async function addToCart(product) {
  // Acepta el producto como objeto o como cadena JSON.
  let prod = product;
  if (typeof product === 'string') {
    try { prod = JSON.parse(product); }
    catch (err) { console.error('[Cart] Producto JSON inválido:', err); return; }
  }
  console.log('[Cart] ➕ Agregando producto:', prod.nombre);

  const existing = cartItems.find(i => i.id === prod.id);
  const currentQuantity = existing ? existing.cantidad : 0;
  const newQuantity = currentQuantity + 1;

  const stockCheck = await validateStock(prod.id, newQuantity);
  if (!stockCheck.valid) {
    if (stockCheck.reason === 'insufficient_stock') {
      showToast(`Stock insuficiente. Solo ${stockCheck.availableStock} disponibles.`, 'warning', 4000);
    } else {
      showToast('No se pudo verificar el stock. Intenta de nuevo.', 'error');
    }
    return;
  }

  if (existing) {
    existing.cantidad++;
  } else {
    // El alta solo captura recoger o el origen explícito vigente; sin él queda Ubicación pendiente.
    const destino = await resolverDestinoInicial();
    cartItems.push({
      id: prod.id,
      nombre: prod.nombre,
      precio: prod.precio,
      imagenUrl: prod.imagenUrl || prod.imagen_url,
      cantidad: 1,
      refaccionariaId: prod.refaccionariaId ?? null,
      sucursalNombre: prod.sucursalNombre ?? null,
      claveParte: prod.claveParte ?? null,
      sku: prod.sku ?? null,
      destino,
    });
  }

  saveCartToStorage();
  updateCartBadge();
  showToast(`"${prod.nombre}" añadido al carrito`, 'success');
}

// ── QUITAR / ACTUALIZAR ────────────────────
export function removeFromCart(productId) {
  cartItems = cartItems.filter(i => i.id !== productId);
  saveCartToStorage();
  updateCartBadge();
  renderCartItems();
  showToast('Producto eliminado del carrito', 'info');
}

export async function updateQuantity(productId, delta) {
  const item = cartItems.find(i => i.id === productId);
  if (!item) return;
  const newQuantity = Math.max(1, item.cantidad + delta);
  if (delta > 0) {
    const stockCheck = await validateStock(productId, newQuantity);
    if (!stockCheck.valid) {
      showToast(`Stock máximo alcanzado (${stockCheck.availableStock} disponibles)`, 'warning');
      return;
    }
  }
  item.cantidad = newQuantity;
  saveCartToStorage();
  updateCartBadge();
  renderCartItems();
}

// ── DESTINOS Y SERVICIOS (tarea 4.3) ───────
/** Parsea el valor del <select> de destino a un objeto Destino. */
function parsearDestino(valor) {
  if (valor === 'pendiente') return { ...DESTINO_PENDIENTE };
  if (valor === 'gps') return { tipo: 'gps' };
  if (valor === 'manual') return { tipo: 'manual' };
  if (valor === 'recoger') return { tipo: 'recoger_tienda' };
  if (typeof valor === 'string' && valor.startsWith('dir:')) return { tipo: 'direccion_guardada', direccionId: valor.slice(4) };
  if (typeof valor === 'string' && valor.startsWith('taller:')) return { tipo: 'taller', establecimientoId: valor.slice(7) };
  return { ...DESTINO_PENDIENTE };
}

// ── REVALIDACIÓN DE DIRECCIONES GUARDADAS ──
/** true cuando ya se sabe quién es el usuario (sesión restaurada o evento de sesión recibido). */
let sesionConocida = false;

/** true si algún producto o servicio del carrito tiene un destino sin dirección vigente. */
function hayDestinoInvalido() {
  return cartItems.some((i) => i.destino && i.destino.invalido === true)
    || cartServicios.some((s) => s.destino && s.destino.invalido === true);
}

/**
 * Compara los destinos de dirección guardada del carrito (productos, destino previo y servicios) con las
 * direcciones VIGENTES de la sesión. Una dirección eliminada, de otra cuenta o sin coordenadas válidas
 * pierde sus coordenadas antiguas y queda marcada como inválida: el resumen bloquea el pago y el selector
 * pide elegir un destino válido. No hace nada mientras la sesión no esté restaurada (no hay forma de
 * saber qué direcciones son del usuario) ni si la consulta de direcciones falló (un error de red no
 * prueba que se hayan eliminado).
 * @returns {Promise<Array<{ motivo: string, etiqueta: string }>>} Destinos inválidos vigentes.
 */
async function revalidarDestinosGuardados() {
  if (!sesionConocida && window.__sesionVerificada !== true) return [];
  const usaDireccion = cartItems.some((i) => i.destino?.tipo === 'direccion_guardada' || i.destinoPrevio?.tipo === 'direccion_guardada')
    || cartServicios.some((s) => s.destino?.tipo === 'direccion_guardada');
  if (!usaDireccion) return [];
  let verificadas;
  try { verificadas = await obtenerDireccionesVerificadas(); } catch (err) { return []; }
  if (!verificadas.ok) return [];
  // Sin más await entre el cálculo y la asignación: un producto agregado a mitad de la consulta no se pierde.
  const r = revalidarDestinos({ items: cartItems, servicios: cartServicios, direcciones: verificadas.direcciones });
  if (r.modificado) {
    cartItems = r.items;
    cartServicios = r.servicios;
    saveCartToStorage();
  }
  if (r.nuevosInvalidos.length > 0) showToast(r.nuevosInvalidos.map((x) => x.motivo).join(' '), 'warning', 7000);
  return r.invalidos;
}

export async function asignarDestinoATodos(destino) {
  const d = typeof destino === 'string' ? parsearDestino(destino) : destino;
  // Completa coordenadas/etiqueta de una dirección guardada o taller, si hace falta.
  const resuelto = await resolverDestinoCompleto(d);
  for (const item of cartItems) item.destino = { ...resuelto };
  saveCartToStorage();
  renderCartItems();
}

export async function cambiarDestinoItem(productId, valor) {
  const item = cartItems.find(i => i.id === productId);
  if (!item || !valor) return; // un valor vacío es el aviso de elegir un destino válido
  item.destino = await resolverDestinoCompleto(parsearDestino(valor));
  saveCartToStorage();
  renderCartItems();
}

/**
 * Completa un Destino con coordenadas y etiqueta desde las direcciones guardadas o el taller seleccionado.
 * Las coordenadas se validan sin convertir datos ausentes: un null/'' de la base NO es la posición 0,0,
 * así que una dirección sin coordenadas válidas queda sin lat/lng y el resumen bloquea el pago con motivo.
 */
async function resolverDestinoCompleto(destino) {
  if (!destino || typeof destino !== 'object') return { ...DESTINO_PENDIENTE };
  if (destino.tipo === 'manual') {
    const origen = await obtenerOrigenExplicitoActual();
    if (origen?.fuente !== 'manual') return { ...DESTINO_PENDIENTE };
    return resolverDestinoPredeterminado({ origen });
  }
  if (destino.tipo === 'direccion_guardada') {
    let verificadas;
    try { verificadas = await obtenerDireccionesVerificadas(); } catch (err) { verificadas = { ok: false, direcciones: [] }; }
    if (!verificadas.ok) {
      // No se pudo consultar: no se reutilizan coordenadas viejas ni se supone que la dirección sigue existiendo.
      return {
        tipo: 'direccion_guardada', direccionId: destino.direccionId, etiqueta: destino.etiqueta, invalido: true,
        motivo: 'No pudimos verificar tus direcciones guardadas. Inténtalo de nuevo.',
      };
    }
    return revalidarDestinos({ items: [{ destino }], direcciones: verificadas.direcciones }).items[0].destino;
  }
  if (destino.tipo === 'taller') {
    const taller = obtenerTallerSeleccionado();
    if (taller && (!destino.establecimientoId || String(taller.id) === String(destino.establecimientoId))) {
      const base = { tipo: 'taller', establecimientoId: taller.id, etiqueta: taller.nombre };
      const coords = coordenadasDeFila(taller);
      return coords ? { ...base, ...coords } : base;
    }
  }
  return destino;
}

export function agregarServicio(servicio) {
  if (!servicio || typeof servicio !== 'object' || !servicio.tipo) {
    console.error('[Cart] Servicio inválido:', servicio);
    return;
  }
  const uid = servicio.uid || `srv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  cartServicios.push({ ...servicio, uid });
  saveCartToStorage();
  updateCartBadge();
  renderCartItems();
  showToast(`Servicio agregado: ${servicio.nombreProveedor || servicio.tipo}`, 'success');
}

export function quitarServicio(uid) {
  cartServicios = cartServicios.filter((s) => s.uid !== uid);
  saveCartToStorage();
  updateCartBadge();
  renderCartItems();
}

// ── CONTEXTO Y RESUMEN ─────────────────────
/** Reúne sucursales, GPS (solo si algún destino es gps) y arma el resumen con el núcleo. */
export async function obtenerResumenCarrito() {
  await revalidarDestinosGuardados();
  let sucursales = [];
  try { sucursales = await obtenerSucursales(); } catch (err) { sucursales = []; }

  const necesitaGps = cartItems.some((i) => i.destino && i.destino.tipo === 'gps');
  let coordenadasGps = null;
  let gpsAproximado = false;
  if (necesitaGps) {
    try {
      // El Express exige GPS REAL: se consulta siempre en modo 'gps' (no el origen elegido en el catálogo) y
      // sin pedir permiso. Ningún otro origen explícito sustituye al GPS.
      const origen = await obtenerCoordenadasCliente({ solicitarPermiso: false, silencioso: true, modo: 'gps' });
      if (origen && origen.fuente === 'gps' && !origen.aproximada) coordenadasGps = { lat: origen.lat, lng: origen.lng };
      gpsAproximado = Boolean(origen?.aproximada);
    } catch (err) { coordenadasGps = null; }
  }

  const subOrdenes = agruparEnSubOrdenes(cartItems, { sucursales, coordenadasGps });
  const resumen = calcularResumenPedido(subOrdenes, cartServicios);
  const avisos = [];
  if (!coordenadasGps && necesitaGps) {
    avisos.push(gpsAproximado
      ? 'Tu GPS es aproximado (margen mayor a 1 km): el Auxilio Vial Express necesita una ubicación precisa. Prueba desde tu celular o elige otra entrega.'
      : 'Activa tu GPS para cotizar el Auxilio Vial Express.');
  }
  return { subOrdenes, servicios: cartServicios, resumen, avisos, coordenadasGps };
}

// ── BADGE ──────────────────────────────────
function getCartCount() {
  return cartItems.reduce((sum, i) => sum + i.cantidad, 0) + cartServicios.length;
}

export function updateCartBadge() {
  const badge = document.getElementById('cart-badge');
  if (!badge) return;
  const count = getCartCount();
  if (count > 0) {
    badge.classList.remove('hidden');
    badge.textContent = count > 99 ? '99+' : count;
  } else {
    badge.classList.add('hidden');
  }
}

// ── OFFCANVAS ──────────────────────────────
export function toggleCart() {
  const overlay = document.getElementById('cart-overlay');
  const panel   = document.getElementById('cart-panel');
  if (overlay.classList.contains('hidden')) {
    overlay.classList.remove('hidden');
    panel.classList.remove('slide-out-right');
    panel.classList.add('slide-in-right');
    renderCartItems();
  } else {
    panel.classList.remove('slide-in-right');
    panel.classList.add('slide-out-right');
    setTimeout(() => overlay.classList.add('hidden'), 300);
  }
}

// ── OPCIONES DE DESTINO POR ÍTEM ───────────
async function opcionesDestino(item, origenActivo) {
  const invalido = item.destino?.invalido === true;
  const valorActual = invalido ? '' : destinoAValor(item.destino);
  const opts = invalido ? ['<option value="" selected disabled>⚠ Elige un destino válido</option>'] : [];
  if (valorActual === 'pendiente') {
    opts.push('<option value="pendiente" selected>⚠ Ubicación pendiente</option>');
  }
  opts.push(`<option value="gps"${valorActual === 'gps' ? ' selected' : ''}>📍 Mi GPS (Auxilio Vial Express)</option>`);

  // La ubicación manual solo se ofrece si fue confirmada o si el ítem ya conserva ese snapshot.
  const manualActivo = origenActivo?.fuente === 'manual'
    ? resolverDestinoPredeterminado({ origen: origenActivo })
    : null;
  const manualItem = item.destino?.tipo === 'punto_mapa' ? item.destino : null;
  const manual = manualItem ?? (manualActivo?.tipo === 'punto_mapa' ? manualActivo : null);
  if (manual) {
    opts.push(`<option value="manual"${valorActual === 'manual' ? ' selected' : ''}>${escapeHTML(`🧭 ${manual.etiqueta || 'ubicación manual'}`)}</option>`);
  }

  // Direcciones guardadas con coordenadas.
  let direcciones = [];
  try { direcciones = await listarDireccionesGuardadas(); } catch (err) { direcciones = []; }
  for (const dir of direcciones) {
    const tieneCoord = dir.lat !== null && dir.lng !== null;
    const alias = (dir.alias || '').toLowerCase();
    const icono = alias.includes('taller') || alias.includes('mecánico') || alias.includes('mecanico') ? '🔧' : '🏠';
    const valor = `dir:${Number(dir.id)}`;
    opts.push(`<option value="${valor}"${valorActual === valor ? ' selected' : ''}${tieneCoord ? '' : ' disabled'}>${escapeHTML(`${icono} ${dir.etiqueta || 'Dirección'}${tieneCoord ? '' : ' (sin coordenadas)'}`)}</option>`);
  }
  // Taller seleccionado del mapa.
  const taller = obtenerTallerSeleccionado();
  if (taller) {
    const valor = `taller:${Number(taller.id)}`;
    opts.push(`<option value="${valor}"${valorActual === valor ? ' selected' : ''}>${escapeHTML(`🏭 ${taller.nombre || 'Taller seleccionado'}`)}</option>`);
  }
  opts.push(`<option value="recoger"${valorActual === 'recoger' ? ' selected' : ''}>🏪 Recoger en Mostrador $0</option>`);
  return opts.join('');
}

function destinoAValor(destino) {
  if (!destino || typeof destino !== 'object') return 'pendiente';
  switch (destino.tipo) {
    case 'pendiente': return 'pendiente';
    case 'recoger_tienda': return 'recoger';
    case 'direccion_guardada': return `dir:${destino.direccionId ?? ''}`;
    case 'punto_mapa': return 'manual';
    case 'taller': return `taller:${destino.establecimientoId ?? ''}`;
    case 'gps': return 'gps';
    default: return 'pendiente';
  }
}

// ── RENDER CARRITO ─────────────────────────
async function renderCartItems() {
  await revalidarDestinosGuardados();
  const container = document.getElementById('cart-items-list');
  const emptyEl   = document.getElementById('cart-empty');
  const footerEl  = document.getElementById('cart-footer');
  if (!container) return;

  const hayContenido = cartItems.length > 0 || cartServicios.length > 0;
  if (!hayContenido) {
    container.innerHTML = '';
    if (emptyEl) emptyEl.classList.remove('hidden');
    if (footerEl) footerEl.classList.add('hidden');
    const totalEl = document.getElementById('cart-total');
    if (totalEl) totalEl.textContent = '$0.00';
    return;
  }
  if (emptyEl) emptyEl.classList.add('hidden');
  if (footerEl) footerEl.classList.remove('hidden');

  // Render de ítems con su selector de destino. El origen se resuelve una sola vez para ofrecer
  // la ubicación manual confirmada sin repetir lecturas ni solicitudes por cada producto.
  const origenActivo = obtenerModoOrigen() === 'manual'
    ? await obtenerOrigenExplicitoActual()
    : null;
  const bloques = await Promise.all(cartItems.map(async (item) => {
    const subtotal = formatearMXN(precioConIva(item.precio * item.cantidad));
    const opciones = await opcionesDestino(item, origenActivo);
    return `
      <div class="cart-item rounded-2xl p-3 flex flex-col gap-2">
        <div class="flex gap-3 items-start">
          <img src="${escapeHTML(item.imagenUrl || IMAGEN_SIN_FOTO)}" alt="${escapeHTML(item.nombre || '')}"
            class="w-16 h-16 rounded-xl object-cover flex-shrink-0"
            onerror="this.onerror=null;this.src=${argumentoInline(IMAGEN_SIN_FOTO)}">
          <div class="flex-1 min-w-0">
            <p class="text-white text-xs font-bold leading-snug truncate">${escapeHTML(item.nombre || '')}</p>
            <p class="text-zinc-500 text-[10px] mt-0.5">${escapeHTML(formatearMXN(precioConIva(item.precio)))} c/u · IVA incl.</p>
            <div class="flex items-center gap-2 mt-2">
              <button onclick="window.CartModule.updateQuantity(${Number(item.id)}, -1)" class="w-6 h-6 rounded-lg bg-white/5 hover:bg-white/10 text-white text-xs font-bold flex items-center justify-center transition">−</button>
              <span class="text-white text-xs font-black w-5 text-center">${item.cantidad}</span>
              <button onclick="window.CartModule.updateQuantity(${Number(item.id)}, 1)" class="w-6 h-6 rounded-lg bg-white/5 hover:bg-white/10 text-white text-xs font-bold flex items-center justify-center transition">+</button>
            </div>
          </div>
          <div class="flex flex-col items-end gap-2 flex-shrink-0">
            <span class="text-sm font-black gradient-text">${escapeHTML(subtotal)}</span>
            <button type="button" onclick="window.CartModule.removeFromCart(${Number(item.id)})" aria-label="Quitar ${escapeHTML(item.nombre || 'producto')} del carrito" class="w-6 h-6 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 text-xs flex items-center justify-center transition">
              <i class="fa-solid fa-trash-can text-[10px]" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        <div>
          <label class="sr-only" for="destino-item-${Number(item.id)}">Destino de ${escapeHTML(item.nombre || '')}</label>
          <select id="destino-item-${Number(item.id)}" onchange="window.CartModule.cambiarDestinoItem(${Number(item.id)}, this.value)"
            class="select-control w-full px-3 py-2 rounded-lg text-[11px] font-semibold cursor-pointer"${item.destino?.invalido ? ' aria-invalid="true"' : ''}>
            ${opciones}
          </select>
          ${item.destino?.invalido ? `<p class="text-[10px] text-red-300 mt-1" role="alert">${escapeHTML(item.destino.motivo || 'Elige un destino válido.')}</p>` : ''}
        </div>
      </div>`;
  }));
  container.innerHTML = bloques.join('');

  await actualizarResumenLogistico();
}

/** Recalcula sub-órdenes y resumen, y pinta el footer. Protegida por renderToken. */
async function actualizarResumenLogistico() {
  const token = ++renderToken;
  const { subOrdenes, resumen, avisos } = await obtenerResumenCarrito();
  if (token !== renderToken) return; // llegó un render más nuevo

  // Lista de servicios.
  const serviciosList = document.getElementById('cart-servicios-list');
  if (serviciosList) {
    serviciosList.innerHTML = cartServicios.map((s) => `
      <div class="flex justify-between items-center py-2 border-b border-white/5">
        <div class="flex-1 min-w-0">
          <p class="text-white text-[11px] font-semibold truncate">${escapeHTML(etiquetaServicio(s.tipo))} — ${escapeHTML(s.nombreProveedor || '')}</p>
          <p class="text-zinc-500 text-[10px]">${escapeHTML(textoDistanciaCalculada(s.kmFacturable))}</p>
          ${s.destino?.invalido ? `<p class="text-[10px] text-red-300" role="alert">${escapeHTML(s.destino.motivo || 'Su destino ya no es válido: quita el servicio.')}</p>` : ''}
        </div>
        <span class="text-[11px] font-black text-orange-400 mr-2">${escapeHTML(formatearMXN(precioConIva(s.total)))}</span>
        <button onclick="window.CartModule.quitarServicio(${argumentoInline(s.uid)})" class="w-6 h-6 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 text-xs flex items-center justify-center transition">
          <i class="fa-solid fa-xmark text-[10px]"></i>
        </button>
      </div>`).join('');
  }

  // Resumen de sub-órdenes.
  const subOrdersEl = document.getElementById('cart-suborders-summary');
  if (subOrdersEl) {
    subOrdersEl.innerHTML = subOrdenes.map((o) => {
      const envio = Number.isFinite(o.costoEnvio) ? formatearMXN(precioConIva(o.costoEnvio)) : '⚠ Envío pendiente';
      const km = o.modalidad === 'recoger_tienda'
        ? ''
        : ` · ${textoDistanciaCalculada(o.kmFacturable).toLowerCase()}`;
      return `<div class="flex justify-between items-center text-[10px] text-zinc-400 py-1">
        <span class="truncate">${escapeHTML(`${o.sucursalNombre || 'Origen'} → ${textoDestino(o.destino)}${km}`)}</span>
        <span class="font-bold">${escapeHTML(envio)}</span>
      </div>`;
    }).join('');
  }

  // Subtotales.
  setTexto('cart-subtotal-productos', formatearMXN(resumen.subtotalProductos));
  setTexto('cart-subtotal-envios', textoImporteCalculado(resumen.subtotalEnvios));
  setTexto('cart-subtotal-servicios', formatearMXN(resumen.subtotalServicios));
  setTexto('cart-iva', textoImporteCalculado(resumen.iva));
  setTexto('cart-total', textoImporteCalculado(resumen.granTotal));

  const avisoEl = document.getElementById('cart-aviso-destinos');
  if (avisoEl) {
    const motivos = [...new Set([...resumen.motivos, ...avisos])];
    avisoEl.textContent = motivos.length > 0 ? motivos.join(' ') : '';
  }

  // Si algún destino es "Mi GPS" y todavía no hay GPS real, se ofrece obtenerlo con un gesto explícito.
  const botonGps = document.getElementById('btn-cart-usar-gps');
  if (botonGps) botonGps.classList.toggle('hidden', !subOrdenes.some((o) => o.requiereGps));
}

/** true si el panel del carrito está visible. */
function carritoAbierto() {
  const overlay = document.getElementById('cart-overlay');
  return Boolean(overlay) && !overlay.classList.contains('hidden');
}

/** true si el modal de checkout está visible. */
function checkoutAbierto() {
  const modal = document.getElementById('checkout-modal');
  return Boolean(modal) && !modal.classList.contains('hidden');
}

/**
 * autotech:origen (llegó un GPS real, cambió el modo o las direcciones): si el carrito o el checkout
 * están abiertos se recalcula su resumen con el origen vigente.
 */
function alCambiarOrigen() {
  if (carritoAbierto()) renderCartItems();
  if (checkoutAbierto()) renderCheckoutSummary();
}

/**
 * Cierre de sesión: los destinos que apuntan a una dirección guardada son datos privados de la cuenta
 * que salió. Los productos vuelven al destino predeterminado, y los servicios hacia esa dirección
 * (p. ej. grúa a casa) se retiran del carrito.
 */
async function descartarDestinosPrivados() {
  let defecto = { ...DESTINO_PENDIENTE };
  try {
    defecto = resolverDestinoPredeterminado({
      estrategia: obtenerEstrategiaActiva(),
      preferenciaRecoger: obtenerPreferenciaRecoger(),
      origen: null,
    });
  } catch (err) { /* se mantiene ubicación pendiente */ }
  let cambios = 0;
  for (const item of cartItems) {
    if (item.destino && item.destino.tipo === 'direccion_guardada') { item.destino = { ...defecto }; cambios += 1; }
    if (item.destinoPrevio && item.destinoPrevio.tipo === 'direccion_guardada') { delete item.destinoPrevio; cambios += 1; }
  }
  const antes = cartServicios.length;
  cartServicios = cartServicios.filter((s) => !(s.destino && s.destino.tipo === 'direccion_guardada'));
  cambios += antes - cartServicios.length;
  if (cambios > 0) {
    saveCartToStorage();
    updateCartBadge();
    showToast('Cerraste sesión: quitamos del carrito los destinos de tus direcciones guardadas.', 'info', 5000);
  }
}

/** autotech:sesion: sesión iniciada o cerrada. */
async function alCambiarSesion(evento) {
  sesionConocida = true;
  const autenticado = typeof evento?.detail?.autenticado === 'boolean' ? evento.detail.autenticado : Boolean(window.AuthModule?.currentUser);
  if (!autenticado) await descartarDestinosPrivados();
  renderCartItems();
  if (checkoutAbierto()) renderCheckoutSummary();
}

function setTexto(id, texto) {
  const el = document.getElementById(id);
  if (el) el.textContent = texto;
}

function etiquetaServicio(tipo) {
  return ({ grua: 'Servicio de grúa', diagnostico_movil: 'Diagnóstico móvil', vulcanizadora_movil: 'Desponchado móvil' })[tipo] || 'Servicio';
}

function textoDestino(destino) {
  if (!destino || typeof destino !== 'object') return 'Ubicación pendiente';
  switch (destino.tipo) {
    case 'pendiente': return 'Ubicación pendiente';
    case 'recoger_tienda': return 'Recoger en mostrador';
    case 'gps': return 'Mi GPS';
    case 'punto_mapa': return destino.etiqueta || 'ubicación manual';
    case 'taller': return destino.etiqueta || 'Taller';
    default: return destino.etiqueta || 'Dirección';
  }
}

// ── CHECKOUT (tarea 4.4) ───────────────────
export async function openCheckout() {
  const hayContenido = cartItems.length > 0 || cartServicios.length > 0;
  if (!hayContenido) { showToast('Tu carrito está vacío', 'warning'); return; }
  const { currentUser: liveUser } = window.AuthModule;
  if (!liveUser) { showToast('Inicia sesión para continuar', 'warning'); return; }
  // Antes de abrir el pago se vuelven a comprobar las direcciones guardadas contra la sesión vigente.
  await revalidarDestinosGuardados();
  if (hayDestinoInvalido()) {
    showToast('Una dirección de tu carrito ya no está disponible. Elige un destino válido antes de confirmar el pedido.', 'warning', 7000);
    renderCartItems();
    return;
  }

  const overlay = document.getElementById('cart-overlay');
  if (overlay && !overlay.classList.contains('hidden')) toggleCart();
  const modal = document.getElementById('checkout-modal');
  modal.dataset.modo = 'normal';
  modal.classList.remove('hidden');
  const avisoServicios = document.getElementById('checkout-modo-servicios');
  if (avisoServicios) avisoServicios.classList.add('hidden');
  renderCheckoutSummary();
  selectDeliveryMethod('domicilio');
}

export async function abrirCheckoutSoloServicios() {
  const { currentUser: liveUser } = window.AuthModule;
  if (!liveUser) { showToast('Inicia sesión para continuar', 'warning'); return; }
  if (cartServicios.length === 0) { showToast('No hay servicios para contratar', 'warning'); return; }
  await revalidarDestinosGuardados();
  if (cartServicios.some((s) => s.destino?.invalido === true)) {
    showToast('El destino de un servicio ya no es válido. Quítalo o elige otro antes de confirmar el pedido.', 'warning', 7000);
    renderCartItems();
    return;
  }
  const overlay = document.getElementById('cart-overlay');
  if (overlay && !overlay.classList.contains('hidden')) toggleCart();
  const modal = document.getElementById('checkout-modal');
  modal.dataset.modo = 'servicios';
  modal.classList.remove('hidden');
  const avisoServicios = document.getElementById('checkout-modo-servicios');
  if (avisoServicios) avisoServicios.classList.remove('hidden');
  renderCheckoutSummary();
}

export function closeCheckout() {
  const modal = document.getElementById('checkout-modal');
  modal.classList.add('hidden');
  delete modal.dataset.modo;
}

/** Modo del checkout abierto: 'servicios' paga solo los servicios; 'normal', todo el carrito. */
function modoCheckout() {
  return document.getElementById('checkout-modal')?.dataset.modo || 'normal';
}

/** Ítems que entran al pedido según el modo del checkout. */
function itemsDelCheckout(modo = modoCheckout()) {
  return modo === 'servicios' ? [] : cartItems;
}

/**
 * Solicitud para el servidor con el carrito vigente: solo ids, cantidades y destinos.
 * Devuelve null si algún destino todavía no es pagable (el resumen local ya explica por qué).
 */
function solicitudVigente(coordenadasGps, modo = modoCheckout()) {
  try {
    return construirSolicitudCheckout({
      items: itemsDelCheckout(modo),
      servicios: cartServicios,
      coordenadasGps,
      referencias: document.getElementById('addr-calle')?.value || '',
    });
  } catch (err) {
    console.warn('[Cart] El carrito todavía no forma una solicitud pagable:', err.message);
    return null;
  }
}

/** Firma estable de una solicitud (sin referencias): identifica qué cotización corresponde a qué carrito. */
function firmaSolicitud(solicitud) {
  return JSON.stringify({ partidas: solicitud.partidas, servicios: solicitud.servicios });
}

function filaImporte(etiqueta, valor) {
  return `<div class="flex justify-between text-[11px] text-zinc-400 py-0.5"><span>${escapeHTML(etiqueta)}</span><span>${escapeHTML(valor)}</span></div>`;
}

function mostrarAvisoCheckout(texto) {
  const aviso = document.getElementById('checkout-aviso-pendiente');
  if (!aviso) return;
  aviso.textContent = texto || '';
  aviso.classList.toggle('hidden', !texto);
}

function habilitarConfirmar(habilitado, motivo = '') {
  const btn = document.getElementById('btn-confirm-checkout');
  if (!btn) return;
  btn.disabled = !habilitado;
  btn.setAttribute('aria-disabled', String(!habilitado));
  btn.title = habilitado ? '' : motivo;
}

/**
 * Pinta el checkout. El resumen local solo sirve para explicar destinos pendientes; los importes que se
 * muestran como definitivos y el botón de confirmar dependen de checkout_cotizar (servidor).
 */
async function renderCheckoutSummary() {
  const token = ++cotizacionToken;
  const modo = modoCheckout();
  const items = itemsDelCheckout(modo);
  const { subOrdenes: todas, resumen: resumenLocal, coordenadasGps } = await obtenerResumenCarrito();
  if (token !== cotizacionToken) return;
  const subOrdenes = modo === 'servicios' ? [] : todas;
  const list = document.getElementById('checkout-items-list');
  const total = document.getElementById('checkout-total');
  const desglose = document.getElementById('checkout-desglose');
  const subOrdersEl = document.getElementById('checkout-suborders');

  const pintarLineas = (precios) => {
    if (!list) return;
    const filasProd = items.map((item, i) => {
      const precio = precios ? precios[i] : null;
      return `
      <div class="flex justify-between items-center py-2 border-b border-white/5">
        <div class="flex-1 min-w-0">
          <p class="text-white text-xs font-semibold truncate">${escapeHTML(item.nombre || '')}</p>
          <p class="text-zinc-500 text-[10px]">x${item.cantidad} · ${escapeHTML(textoDestino(item.destino))}</p>
        </div>
        <span class="text-xs font-black text-orange-400 ml-3">${escapeHTML(precio === null ? 'Por confirmar' : formatearMXN(precioConIva(precio)))}</span>
      </div>`;
    });
    const filasServ = cartServicios.map((s, i) => `
      <div class="flex justify-between items-center py-2 border-b border-white/5">
        <div class="flex-1 min-w-0">
          <p class="text-white text-xs font-semibold truncate">${escapeHTML(etiquetaServicio(s.tipo))} — ${escapeHTML(s.nombreProveedor || '')}</p>
          <p class="text-zinc-500 text-[10px]">${escapeHTML(textoDistanciaCalculada(precios?.servicios?.[i]?.km ?? s.kmFacturable))}</p>
        </div>
        <span class="text-xs font-black text-orange-400 ml-3">${escapeHTML(precios?.servicios ? formatearMXN(precioConIva(precios.servicios[i].total)) : 'Por confirmar')}</span>
      </div>`);
    list.innerHTML = filasProd.join('') + filasServ.join('');
  };

  // 1) Destinos pendientes: se explica el motivo con el resumen local y no se consulta al servidor.
  const solicitud = resumenLocal.listoParaPagar ? solicitudVigente(coordenadasGps, modo) : null;
  if (!solicitud) {
    cotizacionServidor = null;
    pintarLineas(null);
    if (subOrdersEl) {
      subOrdersEl.innerHTML = subOrdenes.map((o) => `<div class="flex justify-between text-[10px] text-zinc-400 py-1">
        <span class="truncate">${escapeHTML(`${o.sucursalNombre || 'Origen'} → ${textoDestino(o.destino)}`)}</span>
        <span class="font-bold">${escapeHTML(Number.isFinite(o.costoEnvio) ? 'Por confirmar' : '⚠ Envío pendiente')}</span>
      </div>`).join('');
    }
    if (desglose) desglose.innerHTML = filaImporte('Refacciones, envíos, servicios e IVA', 'Pendiente');
    if (total) total.textContent = 'Pendiente';
    const motivo = resumenLocal.motivos[0] || 'Ubicación pendiente: define los destinos de entrega antes de confirmar el pedido.';
    mostrarAvisoCheckout(motivo);
    habilitarConfirmar(false, 'Define todos los destinos de entrega antes de confirmar el pedido');
    return;
  }

  // 2) Cotización autoritativa del servidor.
  habilitarConfirmar(false, 'Confirmando precios con AutoTech…');
  if (total) total.textContent = 'Calculando…';
  const firma = firmaSolicitud(solicitud);
  let respuesta;
  try {
    respuesta = await supabaseClient.rpc('checkout_cotizar', { p_solicitud: solicitud });
  } catch (err) {
    respuesta = { data: null, error: err };
  }
  if (token !== cotizacionToken) return; // llegó una cotización más reciente

  if (respuesta.error || !respuesta.data?.resumen) {
    const fallo = interpretarErrorCheckout(respuesta.error ?? new Error('inesperado'));
    console.error('[Cart] checkout_cotizar falló:', respuesta.error);
    cotizacionServidor = null;
    pintarLineas(null);
    if (subOrdersEl) subOrdersEl.innerHTML = '';
    if (desglose) desglose.innerHTML = '';
    if (total) total.textContent = 'No disponible';
    mostrarAvisoCheckout(fallo.mensaje);
    habilitarConfirmar(false, fallo.mensaje);
    return;
  }

  const datos = respuesta.data;
  cotizacionServidor = { firma, datos };
  // Subtotal de cada partida en el mismo orden que la solicitud, y total/km de cada servicio.
  const precios = Object.assign(datos.partidas.map((p) => Number(p.subtotal)), {
    servicios: datos.servicios.map((sv) => ({ total: Number(sv.total), km: Number(sv.km_facturable) })),
  });
  pintarLineas(precios);
  if (subOrdersEl) {
    subOrdersEl.innerHTML = datos.sub_ordenes.map((o) => `<div class="flex justify-between text-[10px] text-zinc-400 py-1">
      <span class="truncate">${escapeHTML(`${o.sucursal_nombre || 'Origen'} → ${o.destino?.tipo === 'recoger_tienda' ? 'Recoger en mostrador' : (o.destino?.etiqueta || 'Destino')}`)}${o.km_facturable !== null ? escapeHTML(` · ${o.km_facturable} km`) : ''}</span>
      <span class="font-bold">${escapeHTML(formatearMXN(precioConIva(Number(o.costo_envio))))}</span>
    </div>`).join('');
  }
  const r = datos.resumen;
  if (desglose) {
    // Desglose fiscal: bases sin IVA + IVA = total. Las líneas de arriba ya muestran importes con IVA.
    desglose.innerHTML = '<p class="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-1">Desglose fiscal</p>'
      + filaImporte('Refacciones (sin IVA)', formatearMXN(Number(r.subtotal_productos)))
      + filaImporte('Envíos (sin IVA)', formatearMXN(Number(r.subtotal_envios)))
      + filaImporte('Servicios (sin IVA)', formatearMXN(Number(r.subtotal_servicios)))
      + filaImporte('IVA (16%)', formatearMXN(Number(r.iva)));
  }
  if (total) total.textContent = formatearMXN(Number(r.total));
  mostrarAvisoCheckout('');
  habilitarConfirmar(true);
}

export function selectDeliveryMethod(method) {
  const domicilioOpt = document.getElementById('opt-domicilio');
  const tiendaOpt    = document.getElementById('opt-tienda');
  const addressForm  = document.getElementById('address-form');
  if (domicilioOpt) {
    domicilioOpt.classList.toggle('selected', method === 'domicilio');
    domicilioOpt.setAttribute('aria-pressed', String(method === 'domicilio'));
  }
  if (tiendaOpt) {
    tiendaOpt.classList.toggle('selected', method === 'tienda');
    tiendaOpt.setAttribute('aria-pressed', String(method === 'tienda'));
  }

  cartItems = aplicarModalidadEntregaCarrito(cartItems, method);
  if (addressForm) addressForm.classList.toggle('hidden', method === 'tienda');
  saveCartToStorage();
  const modal = document.getElementById('checkout-modal');
  if (modal) modal.dataset.method = method;
  renderCheckoutSummary();
}

/** Aplica al carrito lo que el servidor reportó (stock, productos retirados) y avisa a la persona. */
function aplicarCorreccionesDelServidor(fallo) {
  const productos = Array.isArray(fallo.detalle?.productos) ? fallo.detalle.productos : [];
  if (fallo.codigo === 'stock_insuficiente') {
    for (const p of productos) {
      const item = cartItems.find((i) => String(i.id) === String(p.producto_id));
      if (!item) continue;
      const disponible = Number(p.disponible);
      if (Number.isInteger(disponible) && disponible > 0) item.cantidad = Math.min(item.cantidad, disponible);
      else cartItems = cartItems.filter((i) => i !== item);
    }
  } else if (fallo.codigo === 'producto_no_disponible') {
    const ids = new Set(productos.map((p) => String(p.producto_id)));
    cartItems = cartItems.filter((i) => !ids.has(String(i.id)));
  } else {
    return false;
  }
  saveCartToStorage();
  updateCartBadge();
  renderCartItems();
  return true;
}

/**
 * Confirma el pedido con checkout_crear_pedido. El navegador solo envía la intención (ids, cantidades,
 * destinos), el total que la persona vio y una clave de idempotencia; el servidor relee precios y stock,
 * recalcula y crea pedido, sub-órdenes, partidas y descuento de stock en una sola transacción.
 */
let confirmando = false;

export async function confirmCheckout() {
  // Un doble clic llega antes de que setButtonLoading deshabilite el botón (hay awaits previos):
  // sin este cerrojo síncrono se enviaban dos solicitudes y se mostraban dos avisos de éxito.
  if (confirmando) return;
  confirmando = true;
  try {
    await confirmarPedido();
  } finally {
    confirmando = false;
  }
}

async function confirmarPedido() {
  const modal = document.getElementById('checkout-modal');
  const modo = modoCheckout();
  const btn = document.getElementById('btn-confirm-checkout');

  const { currentUser: liveUser } = window.AuthModule;
  if (!liveUser) { showToast('Inicia sesión para confirmar', 'warning'); return; }

  // Bloqueo temprano: una entrega pendiente no llega al servidor.
  const estado = await obtenerResumenCarrito();
  if (!estado.resumen.listoParaPagar) {
    showToast(estado.resumen.motivos[0] || 'Ubicación pendiente: define los destinos antes de confirmar el pedido.', 'warning', 6000);
    await renderCheckoutSummary();
    return;
  }
  const solicitud = solicitudVigente(estado.coordenadasGps, modo);
  if (!solicitud) {
    showToast('Revisa los destinos de entrega antes de confirmar.', 'warning', 6000);
    await renderCheckoutSummary();
    return;
  }
  const firma = firmaSolicitud(solicitud);
  if (!cotizacionServidor || cotizacionServidor.firma !== firma) {
    // El carrito cambió desde la última cotización: primero se muestra el total vigente.
    await renderCheckoutSummary();
    showToast('Actualizamos el total con los precios vigentes. Revísalo y confirma.', 'info', 5000);
    return;
  }
  if (!intentoPedido || intentoPedido.firma !== firma) intentoPedido = { firma, clave: crypto.randomUUID() };

  setButtonLoading(btn, true, 'Procesando pedido...');
  try {
    const { data, error } = await supabaseClient.rpc('checkout_crear_pedido', {
      p_solicitud: {
        ...solicitud,
        total_esperado: Number(cotizacionServidor.datos.resumen.total),
        clave_idempotencia: intentoPedido.clave,
      },
    });
    if (error) throw error;

    intentoPedido = null;
    cotizacionServidor = null;
    if (modo === 'servicios') {
      cartServicios = [];
    } else {
      cartItems = [];
      cartServicios = [];
    }
    delete modal.dataset.modo;
    saveCartToStorage();
    if (cartItems.length === 0 && cartServicios.length === 0) clearCartStorage();
    updateCartBadge();
    closeCheckout();
    // Aún no hay cobro en línea: el pedido queda registrado como Pendiente.
    showToast(`Pedido #${data.pedido_id} registrado por ${formatearMXN(Number(data.resumen.total))}. Consulta su estado en Mi cuenta → Pedidos.`, 'success', 7000);
  } catch (err) {
    const fallo = interpretarErrorCheckout(err);
    console.error('[Cart] checkout_crear_pedido falló:', err);
    // Un error de negocio no consumió la clave (todo se revirtió); uno de red podría haber creado el
    // pedido, así que se conserva la clave para que el reintento lo recupere sin duplicarlo.
    if (fallo.codigo !== 'red' && fallo.codigo !== 'inesperado') intentoPedido = null;
    aplicarCorreccionesDelServidor(fallo);
    showToast(fallo.mensaje, fallo.codigo === 'precio_cambiado' ? 'warning' : 'error', 8000);
  } finally {
    setButtonLoading(btn, false, '<i class="fa-solid fa-check-circle mr-2"></i>Confirmar Pedido');
    // setButtonLoading rehabilita el botón; la nueva cotización decide si puede confirmarse.
    if (checkoutAbierto()) await renderCheckoutSummary();
  }
}

// ── MODO MECÁNICO (tarea 4.4) ──────────────
export function alternarModoMecanico() {
  const btn = document.getElementById('btn-modo-mecanico');
  const panel = document.getElementById('modo-mecanico-panel');
  if (!panel) return;
  const abierto = !panel.classList.contains('hidden');
  panel.classList.toggle('hidden', abierto);
  if (btn) btn.setAttribute('aria-expanded', String(!abierto));
}

async function construirCotizacionActual() {
  const { subOrdenes, servicios } = await obtenerResumenCarrito();
  const manoObra = Number(document.getElementById('mano-obra-input')?.value) || 0;
  const ivaSobreManoObra = document.getElementById('mano-obra-iva')?.checked !== false;
  return { subOrdenes, servicios, manoObra, ivaSobreManoObra };
}

export async function generarCotizacionCliente() {
  const estado = document.getElementById('cotizacion-estado');
  try {
    const datos = await construirCotizacionActual();
    const texto = generarTextoCotizacion(datos);
    let copiado = false;
    try {
      await navigator.clipboard.writeText(texto);
      copiado = true;
    } catch (err) {
      // Fallback execCommand
      try {
        const ta = document.createElement('textarea');
        ta.value = texto;
        ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus(); ta.select();
        copiado = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (err2) { copiado = false; }
    }
    if (!copiado) {
      const preview = document.getElementById('cotizacion-preview');
      if (preview) {
        preview.classList.remove('hidden');
        preview.value = texto;
        preview.focus();
        preview.select();
      }
    }
    if (estado) estado.textContent = copiado ? 'Cotización copiada al portapapeles.' : 'Selecciona y copia el texto de la cotización.';
  } catch (err) {
    if (estado) estado.textContent = 'Revisa la mano de obra (debe ser un número ≥ 0).';
  }
}

export async function imprimirCotizacion() {
  try {
    const datos = await construirCotizacionActual();
    const texto = generarTextoCotizacion(datos);
    const print = document.getElementById('cotizacion-print');
    if (print) print.textContent = texto;
    window.print();
  } catch (err) {
    const estado = document.getElementById('cotizacion-estado');
    if (estado) estado.textContent = 'Revisa la mano de obra (debe ser un número ≥ 0).';
  }
}

function cablearModoMecanico() {
  if (modoMecanicoCableado) return;
  const btn = document.getElementById('btn-modo-mecanico');
  const copiar = document.getElementById('btn-copiar-cotizacion');
  const imprimir = document.getElementById('btn-imprimir-cotizacion');
  if (btn) { btn.classList.remove('hidden'); btn.addEventListener('click', alternarModoMecanico); }
  if (copiar) copiar.addEventListener('click', generarCotizacionCliente);
  if (imprimir) imprimir.addEventListener('click', imprimirCotizacion);
  modoMecanicoCableado = true;
}

// ── INIT ───────────────────────────────────
export function initCart() {
  console.log('[Cart] 🚀 Inicializando carrito...');
  cargaInicial = loadCartFromStorage();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', cablearModoMecanico);
  } else {
    cablearModoMecanico();
  }
  // Sesión (opciones de dirección y limpieza privada) y origen (GPS real recién llegado).
  window.addEventListener('autotech:sesion', alCambiarSesion);
  window.addEventListener('autotech:origen', alCambiarOrigen);
  window.addEventListener('autotech:direcciones', () => { if (carritoAbierto()) renderCartItems(); });
  console.log('[Cart] ✅ Carrito inicializado');
  return cargaInicial;
}

/** Permite esperar la restauración asíncrona antes de consumir el carrito. */
export function esperarCarritoListo() {
  return cargaInicial;
}

initCart();
