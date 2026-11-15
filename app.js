/* ============================================
   AUTOTECH PRO — app.js
   Core Application: Supabase, Catalog, AI Chat
   ============================================ */

// ── MODULE IMPORTS ─────────────────────────
// logistics-core.js and ui-motion.js import nothing, so these imports add no cycles.
import {
  escapeHTML,
  argumentoInline,
  formatearMXN,
  precioConIva,
  imagenDeProducto,
  vehiculoIndicadoPorVendedor,
  IMAGEN_SIN_FOTO,
  precioEfectivo,
  stockEfectivo,
  claveParte,
  nivelStock,
  calcularEstadisticasCatalogo,
  construirCatalogoOfertas,
  describirOrigen,
  etiquetaDistancia,
  resolverModoGuardado,
  crearGestorUltimaSolicitud,
  resolverVendedor,
  marcaPiezaDe,
  extraerMarcasPieza,
  filtrarPorMarcaPieza,
  telefonoParaEnlace,
} from './logistics-core.js';
import { compararOpcionesProducto, ordenarCatalogoPresentacion } from './catalogo-core.js';
import { animarContador } from './ui-motion.js';
import { CONFIG_NEGOCIO, CONFIG_SUPABASE, entorno } from './config-publica.js';
import { leerRetornoAuth } from './auth-core.js';

// ── SUPABASE INIT ──────────────────────────
export const SUPABASE_URL = CONFIG_SUPABASE.url;
export const SUPABASE_ANON_KEY = CONFIG_SUPABASE.claveAnonima;
// La clave de Gemini NO vive en el navegador: el asesor llama a la Edge Function `asesor-ia`
// (supabase/functions/asesor-ia), que la lee de los secrets de Supabase.

// ── VALIDATE KEY FORMAT ────────────────────
// A valid Supabase anon key is a JWT and must start with "eyJ".
// If you see a warning below in the console, replace SUPABASE_ANON_KEY
// with the real key from: Supabase Dashboard → Project Settings → API → anon/public
if (!SUPABASE_ANON_KEY.startsWith('eyJ')) {
  console.warn(
    '[AutoTech] ⚠️  SUPABASE_ANON_KEY does not look like a valid JWT.\n' +
    'Go to https://supabase.com/dashboard → Your Project → Project Settings → API\n' +
    'and copy the "anon / public" key (starts with eyJ...).'
  );
}

// ── RETORNO DE ENLACES DE AUTH ─────────────
// Se lee antes de crear el cliente: supabase-js consume y limpia el fragmento (#access_token…&type=recovery).
export const RETORNO_AUTH = leerRetornoAuth(window.location.hash);

// ── CREATE CLIENT ──────────────────────────
export const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Also expose globally so any inline script or module can access it as a fallback
window.supabaseClient = supabaseClient;

// ── IMPORTS (via global modules) ───────────
// auth.js and cart.js are loaded as modules and exposed on window.*

// ── TOAST SYSTEM ───────────────────────────
export function showToast(message, type = 'info', duration = 3500) {
  const container = document.getElementById('toast-container');
  const icons = {
    success: 'fa-circle-check',
    error:   'fa-circle-xmark',
    warning: 'fa-triangle-exclamation',
    info:    'fa-circle-info'
  };

  const toast = document.createElement('div');
  toast.className = `toast toast-${type} toast-in`;

  const icon = document.createElement('i');
  icon.className = `fa-solid ${icons[type] || icons.info} text-base flex-shrink-0`;
  icon.setAttribute('aria-hidden', 'true');

  // Messages include product names and database errors: always plain text, never HTML.
  const text = document.createElement('span');
  text.textContent = message ?? '';

  toast.append(icon, text);
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.remove('toast-in');
    toast.classList.add('toast-out');
    setTimeout(() => toast.remove(), 350);
  }, duration);
}

// ── PRODUCT CARD CONSTANTS ─────────────────
const RETARDO_ENTRADA_TARJETA_MS = 60;  // staggered entry: 60 ms per position (Req. 5.1)
const POSICIONES_ESCALONADAS_MAX = 12;  // positions beyond 12 share the last delay

/** Database id or foreign key as a number; null when it is empty or not numeric. */
function idONulo(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : null;
}

/** Visible text and accessible label of each stock level returned by nivelStock(). */
function describirStock(nivel, stock) {
  const piezas = Number(stock).toLocaleString('es-MX');
  const unidad = stock === 1 ? 'pieza' : 'piezas';
  switch (nivel) {
    case 'alto':  return { texto: `Existencias reportadas por la tienda: ${piezas}`, claseTexto: 'text-green-400', etiqueta: `Stock: ${piezas} ${unidad}` };
    case 'medio': return { texto: `Pocas piezas reportadas: ${piezas}`, claseTexto: 'text-amber-400', etiqueta: `Stock: ${piezas} ${unidad} (pocas piezas)` };
    case 'bajo':  return { texto: `Últimas piezas reportadas: ${piezas}`, claseTexto: 'text-red-400', etiqueta: `Stock: ${piezas} ${unidad} (últimas piezas)` };
    default:      return { texto: 'Agotado', claseTexto: 'text-red-400', etiqueta: 'Stock: agotado' };
  }
}

// ── CLASS: REFACCIÓN ───────────────────────
class Refaccion {
  constructor(data) {
    this.id              = data.id;
    this.nombre          = String(data.nombre ?? '');
    this.numeroParte     = String(data.numero_parte ?? '');
    this.sku             = data.sku ?? null;
    this.claveParte      = claveParte(data);      // Clave_Parte: groups the same part across branches
    this.refaccionariaId = idONulo(data.refaccionaria_id);
    this.precio          = precioEfectivo(data);  // Precio_Efectivo
    this.stock           = stockEfectivo(data);   // Stock_Efectivo
    this.categoriaId     = Number(data.categoria_id);
    this.marcaVehiculo   = String(data.marca_vehiculo ?? '');
    this.modeloAno       = data.modelo_ano ?? '';
    // Texto del vendedor sin los valores por defecto de la base («Universal», «2015-2025»).
    this.vehiculoIndicado = vehiculoIndicadoPorVendedor(data);
    // Sin foto real del producto se muestra «Sin foto»: nunca una imagen de stock que parezca la pieza.
    const imagen         = imagenDeProducto(data.foto_vendedor_url || data.imagen_url);
    this.imagenUrl       = imagen.src;
    this.tieneFoto       = imagen.tieneFoto;
    // Foto subida por el vendedor y aprobada en revisión (AT-CAT-10); no es una verificación de compatibilidad.
    this.fotoVendedor    = imagen.tieneFoto && Boolean(data.foto_vendedor_url);
    this.esDemo          = data.es_demo === true || data.refaccionarias?.es_demo === true;
    this.marcaPieza      = marcaPiezaDe(data);    // Brand of the part (marca_pieza), NOT the vehicle brand
    this.oferta          = null;                  // Offer of the logistics engine (branch, distance and shipping)
    this.vendedor        = null;                  // resolverVendedor(): who sells this part (set by ejecutarFiltros)
    this.origen          = null;                  // Effective customer origin used for the Offer
  }

  /** Precio final al consumidor, con IVA incluido (los precios de la base son netos). */
  getPrecioFormateado() {
    return formatearMXN(precioConIva(this.precio));
  }

  /** Stock level for the card bar: { nivel, fraccion, texto, claseTexto, etiqueta }. */
  getEstadoStock() {
    const { nivel, fraccion } = nivelStock(this.stock);
    return { nivel, fraccion, ...describirStock(nivel, this.stock) };
  }

  getCategoriaLabel() {
    const cats = { 1:'Frenos', 2:'Suspensión', 3:'Motor', 4:'Eléctrico', 5:'Combustible' };
    return cats[this.categoriaId] || 'General';
  }

  /** Row handed to the cart: id, name, price, image, branch and Clave_Parte (Req. 5.8). */
  toCartProduct() {
    return {
      id:              this.id,
      nombre:          this.nombre,
      precio:          this.precio,
      imagenUrl:       this.imagenUrl,
      refaccionariaId: this.refaccionariaId,
      sucursalNombre:  this.oferta?.sucursalNombre ?? null,
      claveParte:      this.claveParte,
      sku:             this.sku,
    };
  }

  /**
   * Origin and shipping slot of the card. Without an Offer the card shows nothing here;
   * with an Offer it shows the branch the part ships from.
   */
  renderEtiquetaOrigen() {
    const vendedor = this.vendedor || resolverVendedor(this.refaccionariaId, []);
    const oferta = this.oferta;
    const origen = this.origen;

    // ── Vendedor y dirección: SIEMPRE visibles, sin inventar lo que falta ──
    let vendedorHTML;
    if (vendedor.estado === 'identificado') {
      const nombre = vendedor.nombre ?? `Refaccionaria #${vendedor.id}`;
      vendedorHTML = `
          <p class="origen-pieza__vendedor"><span aria-hidden="true">🏪</span> Vendido por <strong>${escapeHTML(nombre)}</strong></p>
          <p class="origen-pieza__direccion"><span aria-hidden="true">📍</span> ${vendedor.direccion ? escapeHTML(vendedor.direccion) : '<em>Dirección no disponible</em>'}</p>`;
    } else if (vendedor.estado === 'sin_datos') {
      vendedorHTML = `
          <p class="origen-pieza__vendedor"><span aria-hidden="true">🏪</span> Vendido por <strong>Refaccionaria #${escapeHTML(vendedor.id)}</strong></p>
          <p class="origen-pieza__direccion"><em>Dirección no disponible</em></p>`;
    } else {
      vendedorHTML = `
          <p class="origen-pieza__vendedor"><span aria-hidden="true">🏪</span> <strong>Vendedor no identificado</strong></p>`;
    }

    // ── Acción para verla en el mapa, o el porqué no se puede ──
    let accionHTML = '';
    if (vendedor.estado === 'identificado' && vendedor.tieneCoordenadas) {
      const etiqueta = `Ver ${vendedor.nombre ?? `la refaccionaria #${vendedor.id}`} en el mapa`;
      accionHTML = `
          <button type="button" class="origen-pieza__mapa" onclick="window.verSucursalEnMapa(${Number(vendedor.id)})" aria-label="${escapeHTML(etiqueta)}">
            <i class="fa-solid fa-location-dot" aria-hidden="true"></i> Ver en el mapa
          </button>`;
    } else if (vendedor.motivo) {
      accionHTML = `
          <p class="origen-pieza__nota">${escapeHTML(vendedor.motivo)}</p>`;
    }

    // ── Logística: distancia y envío según la estrategia y el origen efectivo ──
    let logisticaHTML = '';
    if (!oferta || oferta.degradado || (oferta.modalidad !== 'recoger_tienda' && !Number.isFinite(oferta.kmFacturable))) {
      logisticaHTML = `
          <p class="origen-pieza__logistica">Distancia y envío no disponibles: se calculan en el carrito.</p>`;
    } else {
      const km = Number.isFinite(oferta.kmFacturable) ? oferta.kmFacturable : null;
      const distancia = escapeHTML(etiquetaDistancia(km, origen));
      const envio = Number.isFinite(oferta.costoEnvio) ? escapeHTML(formatearMXN(precioConIva(oferta.costoEnvio))) : null;
      const descripcion = describirOrigen(origen);
      let linea;
      if (oferta.modalidad === 'recoger_tienda') {
        linea = `Recoger en mostrador · ${distancia} · $0 de envío`;
      } else if (oferta.modalidad === 'auxilio_vial_express') {
        // Sin operación de entrega que lo respalde no se anuncia tiempo de llegada.
        const nota = descripcion.expressConfirmable ? 'tiempo de entrega por confirmar' : 'requiere tu GPS real';
        linea = `Envío Express ${envio ?? 'sin cotizar'} (IVA incl.) · ${distancia} · ${nota}`;
      } else {
        linea = `Envío estimado ${envio ?? 'sin cotizar'} (IVA incl.) · ${distancia}`;
      }
      logisticaHTML = `
          <p class="origen-pieza__logistica${descripcion.distanciasEstimadas ? ' origen-pieza__logistica--estimada' : ''}">${linea}</p>`;
    }

    const avisoCascada = oferta && oferta.cascada && Array.isArray(oferta.sucursalesSinStock) && oferta.sucursalesSinStock.length > 0
      ? `
          <p class="origen-pieza__cascada">${escapeHTML(`Sin stock en ${oferta.sucursalesSinStock[0].nombre}; surtimos desde ${vendedor.nombre ?? `la refaccionaria #${vendedor.id}`}`)}</p>`
      : '';
    const avisoOtrasSucursales = this.renderComparacion();

    return `
        <div class="origen-pieza">${this.esDemo || vendedor.esDemo ? '<p class="etiqueta-demo">DEMO · no verificado como negocio real</p>' : ''}${vendedorHTML}${logisticaHTML}${avisoCascada}${avisoOtrasSucursales}${accionHTML}
        </div>`;
  }

  renderComparacion() {
    const comparacion = this.comparacion;
    if (!comparacion || comparacion.opciones.length < 2) return '';
    const aviso = comparacion.hayMasBarata
      ? `<p class="at-field-help">Hay una opción más barata: ${escapeHTML(formatearMXN(precioConIva(comparacion.masBarata.precio)))} en ${escapeHTML(comparacion.masBarata.sucursalNombre || 'Tienda sin nombre')}</p>` : '';
    return `${aviso}<details class="at-details comparacion-ofertas"><summary>Comparar ${comparacion.opciones.length} opciones</summary><ul>${comparacion.opciones.map((opcion, i) => `<li class="at-card">
      <strong>${escapeHTML(opcion.sucursalNombre || 'Tienda sin nombre')}</strong>
      ${precioConIva(opcion.precio) === precioConIva(comparacion.masBarata.precio) ? '<p class="at-badge">Precio más bajo</p>' : ''}
      ${opcion.esDemo ? '<p class="etiqueta-demo">DEMO</p>' : ''}
      <p>${escapeHTML(formatearMXN(precioConIva(opcion.precio)))} · IVA incluido</p>
      <p>Existencias reportadas por la tienda: ${escapeHTML(opcion.stock)}</p>
      <p>${Number.isFinite(opcion.kmFacturable) ? escapeHTML(etiquetaDistancia(opcion.kmFacturable, this.origen)) : 'Distancia no disponible'} · ${Number.isFinite(opcion.costoEnvio) ? 'Envío: ' + escapeHTML(formatearMXN(precioConIva(opcion.costoEnvio))) + ' (IVA incluido)' : 'Envío por calcular'}</p>
      <button type="button" class="at-btn" onclick="window.agregarOfertaCatalogo(${Number(this.id)}, ${i})" ${opcion.stock <= 0 ? 'disabled' : ''}>Añadir esta oferta</button>
      <p class="at-field-help">Se aparta al confirmar el pedido.</p>
    </li>`).join('')}</ul></details>`;
  }

  /**
   * Product card 2.0. Every database text goes through escapeHTML; `indice` (position in
   * the rendered list) staggers the entry animation through --card-delay.
   */
  generarHTML(indice = 0) {
    const posicion = Math.min(Math.max(0, Math.trunc(Number(indice)) || 0), POSICIONES_ESCALONADAS_MAX);
    const estado   = this.getEstadoStock();
    const agotado  = estado.nivel === 'agotado';
    const nombre   = escapeHTML(this.nombre);
    const etiquetaBoton = agotado ? `${this.nombre}: agotado` : `Añadir ${this.nombre} al carrito`;

    const chipMarcaPieza = this.marcaPieza ? `
              <div class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold text-orange-300"
                style="background:rgba(249,115,22,0.08);border:1px solid rgba(249,115,22,0.25);" title="Marca de la refacción">
                <i class="fa-solid fa-tag text-orange-500 text-[10px]" aria-hidden="true"></i>
                <span>${escapeHTML(this.marcaPieza)}</span>
              </div>` : '';
    const badgeParte = this.numeroParte
      ? `<span class="product-card__parte">${escapeHTML(this.numeroParte)}</span>`
      : '';
    const nivelBarra = agotado
      ? ''
      : `<span class="stock-bar__nivel stock-${estado.nivel}" style="--nivel:${estado.fraccion}"></span>`;

    return `
      <article class="product-card flex flex-col" style="--card-delay:${posicion * RETARDO_ENTRADA_TARJETA_MS}ms">
        <div class="product-card__media">
          ${this.tieneFoto ? `<img src="${escapeHTML(this.imagenUrl)}" alt="${nombre}" loading="lazy" decoding="async" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span hidden class="producto-sin-foto"><i class="fa-solid fa-image" aria-hidden="true"></i> Sin foto</span>` : '<span class="producto-sin-foto"><i class="fa-solid fa-image" aria-hidden="true"></i> Sin foto</span>'}
          <div class="product-card__velo" aria-hidden="true"></div>
          <span class="badge-flotante">${escapeHTML(this.getCategoriaLabel())}</span>
          ${this.fotoVendedor ? '<span class="foto-vendedor-sello">Foto del vendedor</span>' : ''}
          ${badgeParte}
        </div>

        <div class="p-5 flex-1 flex flex-col gap-4">
          <div>
            <h3 class="font-black text-base text-white leading-snug mb-2">${nombre}</h3>
            <p class="at-field-help">${this.vehiculoIndicado ? `Indicado por el vendedor para: ${escapeHTML(this.vehiculoIndicado)}` : 'Sin vehículo indicado por el vendedor'}</p>
            <div class="flex items-center gap-2 flex-wrap">${chipMarcaPieza}
            </div>
          </div>
          ${this.renderEtiquetaOrigen()}
          <button type="button" class="at-btn" onclick="window.verDetalleProducto(${Number(this.id)})">Ver detalle</button>
          <div class="space-y-1.5">
            <p class="text-[11px] font-bold ${estado.claseTexto}" aria-hidden="true">${escapeHTML(estado.texto)}</p>
            <div class="stock-bar" role="img" aria-label="${escapeHTML(estado.etiqueta)}">${nivelBarra}</div>
          </div>

          <div class="mt-auto pt-4 border-t border-white/6 flex items-center justify-between">
            <div>
              <div class="text-[10px] font-bold text-zinc-600 uppercase tracking-widest mb-0.5">Precio final · IVA incluido</div>
              <div class="text-2xl font-black gradient-text">${escapeHTML(this.getPrecioFormateado())}</div>
            </div>
            <button type="button"
              onclick="window.agregarAlCarritoPorId(${Number(this.id)})"
              aria-label="${escapeHTML(etiquetaBoton)}"
              ${agotado ? 'disabled' : ''}
              class="btn-primary flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold text-white disabled:opacity-50 disabled:cursor-not-allowed">
              <i class="fa-solid fa-cart-plus text-[11px]" aria-hidden="true"></i>
              ${agotado ? 'Agotado' : 'Añadir al carrito'}
            </button>
          </div>
          <p class="at-field-help">Se aparta al confirmar el pedido.</p>
        </div>
      </article>`;
  }
}

// ── CATALOG STATE ──────────────────────────
let refaccionesInstanciadas = [];
// Motor logístico (tarea 3.4): filas crudas, sucursales, origen del cliente y filtro por sucursal.
let filasProductos         = [];
let sucursalesCatalogo     = [];
let origenCliente          = null;
let filtroSucursalId       = null;
let filtroMarcaPieza       = null;   // clave de marca_pieza (extraerMarcasPieza().clave)
let catalogoCargado        = false;
// Solo la última consulta de origen puede aplicar su resultado: una respuesta antigua del GPS que
// llega tarde no debe revertir una selección más reciente (pendiente, dirección, otra sesión).
const gestorOrigen         = crearGestorUltimaSolicitud();
let categoriaSeleccionada   = 'todas';
// Precio máximo exacto fijado por el Agente IA (controlar_interfaz_catalogo); null = sin tope.
let precioMaximoAgente      = null;


// ── HERO COUNTERS ──────────────────────────
// Real catalog figures (Req. 4.5): distinct Clave_Parte and distinct vehicle brands.
// animarContador writes the final value to #{id}-sr for screen readers before animating.
function actualizarContadoresCatalogo(filas) {
  const { totalProductos, totalMarcas } = calcularEstadisticasCatalogo(filas);
  animarContador(document.getElementById('stat-productos'), totalProductos);
  animarContador(document.getElementById('stat-marcas'), totalMarcas);
}

// ── SKELETON LOADER ────────────────────────
const TARJETAS_ESQUELETO = 6;

/** Skeleton card with the same structure as the six static ones inside #loader (index.html). */
function htmlTarjetaEsqueleto() {
  return `
      <div class="skeleton-card" aria-hidden="true">
        <div class="skeleton-bloque skeleton-card__media"></div>
        <div class="p-5 space-y-3">
          <div class="skeleton-bloque h-4 w-3/4"></div>
          <div class="skeleton-bloque h-3 w-1/2"></div>
          <div class="skeleton-bloque h-1.5 w-full"></div>
          <div class="flex items-center justify-between pt-3">
            <div class="skeleton-bloque h-7 w-24"></div>
            <div class="skeleton-bloque h-9 w-24"></div>
          </div>
        </div>
      </div>`;
}

/**
 * Keeps the skeleton cards in #loader while products are still loading and shows `mensaje`
 * in its status line. The existing role="status" element is updated in place so screen
 * readers announce the change; the skeleton is rebuilt only if #loader no longer has it.
 */
function mostrarEsqueletoCatalogo(loader, mensaje) {
  if (!loader.querySelector('.skeleton-card') || !loader.querySelector('[role="status"]')) {
    loader.innerHTML = `
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 w-full">
      ${Array.from({ length: TARJETAS_ESQUELETO }, htmlTarjetaEsqueleto).join('')}
    </div>
    <p role="status"></p>`;
  }
  const estado = loader.querySelector('[role="status"]');
  estado.className = 'text-zinc-500 text-xs font-medium';
  estado.textContent = mensaje;
}

// ── VALIDATE SUPABASE CONNECTION ───────────
async function validarConexionSupabase() {
  console.log('[AutoTech] 🔍 Validando conexión a Supabase...');
  console.log('[AutoTech] 📍 URL:', SUPABASE_URL);
  console.log('[AutoTech] 🔑 Anon Key:', SUPABASE_ANON_KEY.substring(0, 20) + '...');
  
  try {
    // Test basic connectivity
    const { data, error } = await supabaseClient
      .from('productos')
      .select('count', { count: 'exact', head: true });
    
    if (error) {
      console.error('[AutoTech] ❌ Error de conexión:', error);
      
      // Diagnose specific errors
      if (error.code === '42P01') {
        console.error('[AutoTech] 🔧 DIAGNÓSTICO: La tabla "productos" no existe en Supabase.');
        console.error('[AutoTech] 📝 SOLUCIÓN: Ejecuta el archivo supabase_schema.sql en el SQL Editor de Supabase.');
        return { success: false, reason: 'table_not_found', error };
      }
      
      if (error.code === 'PGRST116' || error.message.includes('JWT')) {
        console.error('[AutoTech] 🔧 DIAGNÓSTICO: Credenciales inválidas o expiradas.');
        console.error('[AutoTech] 📝 SOLUCIÓN: Verifica SUPABASE_ANON_KEY en app.js desde el Dashboard de Supabase.');
        return { success: false, reason: 'invalid_credentials', error };
      }
      
      if (error.code === '42501' || error.message.includes('permission')) {
        console.error('[AutoTech] 🔧 DIAGNÓSTICO: Políticas RLS bloqueando el acceso.');
        console.error('[AutoTech] 📝 SOLUCIÓN: Verifica que las políticas RLS permitan acceso anónimo a productos.');
        return { success: false, reason: 'rls_blocked', error };
      }
      
      return { success: false, reason: 'unknown', error };
    }
    
    console.log('[AutoTech] ✅ Conexión a Supabase exitosa');
    return { success: true };
    
  } catch (err) {
    console.error('[AutoTech] ❌ Error de red al conectar con Supabase:', err);
    
    if (err.message.includes('Failed to fetch') || err.message.includes('NetworkError')) {
      console.error('[AutoTech] 🔧 DIAGNÓSTICO: Error de red - verifica tu conexión a internet.');
      return { success: false, reason: 'network_error', error: err };
    }
    
    return { success: false, reason: 'unknown', error: err };
  }
}

// ── LOAD PRODUCTS WITH RETRY LOGIC ─────────
async function cargarProductos(retryCount = 0) {
  const MAX_RETRIES = 3;
  const RETRY_DELAY = [1000, 2000, 4000]; // Exponential backoff
  
  const loader = document.getElementById('loader');
  const grid   = document.getElementById('grid-productos');

  console.log(`[AutoTech] 📦 Cargando productos... (Intento ${retryCount + 1}/${MAX_RETRIES + 1})`);

  try {
    let { data, error } = await supabaseClient
      .from('productos')
      .select('*, refaccionarias(publicado_en,es_demo)')
      // El escaparate solo muestra piezas activas aunque quien mira sea personal (RLS les deja ver
      // las inactivas para el ERP); no depender de RLS para una regla de presentación.
      .eq('activo', true)
      .order('id', { ascending: true });

    if (['42703', 'PGRST204'].includes(error?.code)) {
      ({ data, error } = await supabaseClient.from('productos').select('*').eq('activo', true).order('id', { ascending: true }));
    }
    if (error) {
      console.error('[AutoTech] ❌ Error al cargar productos:', error);
      throw error;
    }

    if (!data || data.length === 0) {
      console.warn('[AutoTech] ⚠️  La tabla productos está vacía. Carga datos de muestra desde supabase_schema.sql');
      showToast('La base de datos está vacía. Contacta al administrador.', 'warning', 5000);
    }

    const filas = (data || []).filter(f => (!Object.hasOwn(f, 'refaccionarias') || f.refaccionarias?.publicado_en != null)
      && (!(f.es_demo === true || f.refaccionarias?.es_demo === true) || window.AUTOTECH_MODO_DEMO === true));
    // Fotos aprobadas del vendedor (URL firmadas del bucket privado); sin ellas se conserva «Sin foto».
    await (await import('./catalogo-fotos.js')).adjuntarFotosAprobadas(filas);
    filasProductos = filas;
    window._filasProductos = filas;  // Fase 6: catálogo en vivo para el Agente IA (ai-agent.js).
    console.log(`[AutoTech] ✅ ${filas.length} productos cargados desde Supabase`);

    await prepararOfertas();
    catalogoCargado = true;
    loader.classList.add('hidden');
    grid.classList.remove('hidden');
    renderMarcas();
    actualizarChipMarca();
    window.ejecutarFiltros();
    actualizarContadoresCatalogo(filas);

    return true;
    
  } catch (err) {
    console.error(`[AutoTech] ❌ Error en intento ${retryCount + 1}:`, err);
    
    // Retry logic
    if (retryCount < MAX_RETRIES) {
      const delay = RETRY_DELAY[retryCount];
      console.log(`[AutoTech] 🔄 Reintentando en ${delay}ms...`);
      
      // Still loading from Supabase: keep the skeleton cards (Req. 5.7) and report the retry.
      mostrarEsqueletoCatalogo(loader, `Reintentando conexión... Intento ${retryCount + 1} de ${MAX_RETRIES}`);
      
      await new Promise(resolve => setTimeout(resolve, delay));
      return cargarProductos(retryCount + 1);
    }
    
    // Sin datos reales no se inventa catálogo: el agente y los filtros ven un catálogo vacío.
    console.error('[AutoTech] ❌ Todos los intentos de cargar el catálogo fallaron:', err);
    filasProductos = [];
    window._filasProductos = [];
    sucursalesCatalogo = [];
    origenCliente = null;
    catalogoCargado = true;
    renderMarcas();
    actualizarChipMarca();
    window.ejecutarFiltros();
    actualizarContadoresCatalogo([]);
    
    loader.innerHTML = `
      <div class="flex flex-col items-center gap-4 p-6 my-16 rounded-2xl glass-card max-w-md mx-auto">
        <div class="w-16 h-16 rounded-2xl bg-amber-500/10 flex items-center justify-center">
          <i class="fa-solid fa-triangle-exclamation text-amber-400 text-2xl" aria-hidden="true"></i>
        </div>
        <div class="text-center">
          <p class="text-amber-400 text-sm font-bold mb-2">No pudimos cargar el catálogo</p>
          <p class="text-zinc-400 text-xs leading-relaxed">
            Revisa tu conexión a internet e intenta de nuevo. Si el problema continúa, el servicio puede estar en mantenimiento.
          </p>
        </div>
        <button type="button" onclick="location.reload()" class="btn-primary text-white text-xs font-bold px-5 py-2.5 rounded-xl flex items-center gap-2">
          <i class="fa-solid fa-rotate-right" aria-hidden="true"></i>
          Reintentar Conexión
        </button>
      </div>`;
    
    loader.classList.remove('hidden');
    grid.classList.add('hidden');
    
    showToast('No se pudo cargar el catálogo.', 'error', 5000);
    
    return false;
  }
}

// ── GET PRODUCT BY ID (for cart validation) ─
export async function getProductById(productId) {
  try {
    const { data, error } = await supabaseClient
      .from('productos')
      .select('*')
      .eq('id', productId)
      .single();
    
    if (error) {
      console.error('[AutoTech] Error al obtener producto:', error);
      // Fallback to local cache
      return refaccionesInstanciadas.find(p => p.id === productId);
    }
    
    return data ? new Refaccion(data) : null;
  } catch (err) {
    console.error('[AutoTech] Error en getProductById:', err);
    // Fallback to local cache
    return refaccionesInstanciadas.find(p => p.id === productId);
  }
}

// ── RENDER CATALOG ─────────────────────────
function renderCatalogo(lista) {
  const grid     = document.getElementById('grid-productos');
  const contador = document.getElementById('contador-productos');
  contador.innerText = `${lista.length} refacciones`;

  if (lista.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full text-center py-20 flex flex-col items-center gap-4">
        <div class="w-16 h-16 rounded-3xl glass-card flex items-center justify-center">
          <i class="fa-solid fa-magnifying-glass text-zinc-600 text-2xl"></i>
        </div>
        <div>
          <p class="text-zinc-400 font-semibold text-sm">Sin resultados</p>
          <p class="text-zinc-600 text-xs mt-1">Intenta con otros filtros o términos de búsqueda</p>
        </div>
      </div>`;
    return;
  }

  // The position staggers each card's entry animation (--card-delay).
  grid.innerHTML = lista.map((ref, indice) => ref.generarHTML(indice)).join('');
}

// ── CATEGORY FILTER ────────────────────────
window.seleccionarCategoria = function(catId) {
  categoriaSeleccionada = catId;
  document.querySelectorAll('.cat-pill').forEach(btn => {
    const target = btn.getAttribute('data-cat');
    if (target === String(catId)) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });
  ejecutarFiltros();
};

// ── MOTOR LOGÍSTICO: ofertas y origen ──────
/** Lee la Estrategia activa del selector (#filtro-optimizacion); 'barato' por defecto. */
function estrategiaActiva() {
  const sel = document.getElementById('filtro-optimizacion');
  const valor = sel ? sel.value : 'barato';
  return ['barato', 'rapida', 'recoger'].includes(valor) ? valor : 'barato';
}

/**
 * Carga las sucursales y resuelve el origen efectivo respetando el modo elegido en #selector-origen.
 * Solo la ÚLTIMA consulta puede aplicar su resultado (gestorOrigen): si el GPS tarda y mientras tanto
 * el usuario elige otra cosa, esa respuesta antigua se descarta y no revierte la elección.
 * @param {{ solicitarPermiso?: boolean }} [opciones] true solo dentro de un gesto explícito del usuario.
 * @returns {Promise<boolean>} true si este resultado quedó aplicado; false si lo reemplazó una consulta más reciente.
 */
async function prepararOfertas({ solicitarPermiso = false } = {}) {
  const token = gestorOrigen.iniciar();
  const LM = window.LogisticsModule;
  if (!LM) {
    if (!gestorOrigen.esVigente(token)) return false;
    sucursalesCatalogo = [];
    origenCliente = null;
    actualizarUbicacionOrigenTexto();
    return true;
  }
  let sucursales = sucursalesCatalogo;
  try {
    sucursales = await LM.obtenerSucursales();
  } catch (err) {
    console.warn('[AutoTech] No se pudieron cargar las sucursales:', err?.message ?? err);
    sucursales = [];
  }
  let origen = null;
  try {
    // El modo del selector manda: pedir permiso solo afecta al modo 'gps'.
    origen = await LM.obtenerCoordenadasCliente({ solicitarPermiso, modo: LM.obtenerModoOrigen() });
  } catch (err) {
    console.warn('[AutoTech] No se pudo resolver el origen del cliente:', err?.message ?? err);
  }
  if (!gestorOrigen.esVigente(token)) return false;
  sucursalesCatalogo = sucursales;
  origenCliente = origen;
  actualizarUbicacionOrigenTexto();
  actualizarInsigniaRed();
  return true;
}

/** Presenta el origen explícito y habilita su comprobación visual cuando tiene coordenadas. */
function actualizarUbicacionOrigenTexto() {
  const titulo = document.getElementById('ubicacion-origen-texto');
  const detalle = document.getElementById('ubicacion-origen-detalle');
  const botonMapa = document.getElementById('btn-comprobar-origen');
  const d = describirOrigen(origenCliente);
  const confirmado = origenCliente?.estado === 'confirmada';
  if (titulo) {
    titulo.textContent = d.fuente === 'pendiente' ? d.titulo : `📍 Origen: ${d.titulo}`;
    titulo.classList.toggle('origen-referencia', d.esReferencia);
  }
  if (detalle) detalle.textContent = d.detalle;
  if (botonMapa) {
    botonMapa.disabled = !confirmado;
    botonMapa.classList.toggle('hidden', !confirmado);
    botonMapa.setAttribute('aria-hidden', String(!confirmado));
    botonMapa.setAttribute('aria-label', confirmado
      ? `Comprobar en el mapa: ${d.titulo}`
      : 'Comprobar en el mapa: ubicación pendiente');
  }
}

/** Anima #stat-red y el texto de #hero-badge-red con los negocios del mapa. */
async function actualizarInsigniaRed() {
  if (!window.LogisticsModule) return;
  const badge = document.getElementById('hero-badge-red');
  const badgeTexto = badge ? badge.querySelector('.hero-badge__texto') : null;
  try {
    const n = await window.LogisticsModule.contarRedEnVivo();
    const tieneConteo = Number.isInteger(n) && n >= 0;
    const statRed = document.getElementById('stat-red');
    if (statRed && tieneConteo) animarContador(statRed, n);
    if (badgeTexto) badgeTexto.textContent = tieneConteo ? `Ver ${n} negocios en el mapa` : 'Ver negocios en el mapa';
  } catch (err) {
    if (badgeTexto) badgeTexto.textContent = 'Ver negocios en el mapa';
  }
}

// ── EXECUTE FILTERS ────────────────────────
window.ejecutarFiltros = function() {
  const texto  = document.getElementById('search-input').value.toLowerCase().trim();
  const auto   = document.getElementById('filtro-auto').value;
  const precio = document.getElementById('filtro-precio').value;

  // Marca de refacción (marca_pieza) antes de la cascada: la oferta elegida es de esa marca.
  const filasFiltradas = filtrarPorMarcaPieza(filasProductos, filtroMarcaPieza);

  // Una Oferta por Clave_Parte, ya ordenada según la Estrategia y el origen.
  const ofertas = construirCatalogoOfertas(
    filasFiltradas, sucursalesCatalogo, origenCliente, estrategiaActiva(),
    { refaccionariaId: filtroSucursalId },
  );
  refaccionesInstanciadas = ofertas.map((oferta) => {
    const ref = new Refaccion(oferta.fila);
    ref.oferta = oferta;
    ref.comparacion = compararOpcionesProducto(filasFiltradas, sucursalesCatalogo, origenCliente, estrategiaActiva(), ref);
    ref.origen = origenCliente;
    // El vendedor sale de productos.refaccionaria_id y de las sucursales YA cargadas (sin consultas por tarjeta).
    ref.vendedor = resolverVendedor(ref.refaccionariaId, sucursalesCatalogo);
    ref.precio = Number.isFinite(oferta.precio) ? oferta.precio : ref.precio;
    return ref;
  });

  const resultados = refaccionesInstanciadas.filter(ref => {
    const coincideCat    = categoriaSeleccionada === 'todas' || ref.categoriaId === Number(categoriaSeleccionada);
    const coincideAuto   = auto === 'todos' || ref.marcaVehiculo.includes(auto);

    let coincidePrecio = true;
    // Los rangos y el tope del agente se comparan con el precio que ve la persona (IVA incluido).
    const precioFinal = precioConIva(ref.precio);
    if (precio === 'economico') coincidePrecio = precioFinal < 800;
    else if (precio === 'medio') coincidePrecio = precioFinal >= 800 && precioFinal <= 1500;
    else if (precio === 'premium') coincidePrecio = precioFinal > 1500;
    if (precioMaximoAgente !== null && !(precioFinal <= precioMaximoAgente)) coincidePrecio = false;

    const coincideTexto = !texto ||
      ref.nombre.toLowerCase().includes(texto) ||
      ref.numeroParte.toLowerCase().includes(texto) ||
      ref.marcaVehiculo.toLowerCase().includes(texto) ||
      ref.marcaPieza.toLowerCase().includes(texto);

    return coincideCat && coincideAuto && coincidePrecio && coincideTexto;
  });

  renderCatalogo(ordenarCatalogoPresentacion(resultados, document.getElementById('filtro-optimizacion').value));
  actualizarChipPrecioAgente();
  window.dispatchEvent(new CustomEvent('autotech:catalogo-presentado'));
};

function actualizarChipPrecioAgente() {
  const chip = document.getElementById('chip-filtro-precio-agente');
  const valor = document.getElementById('chip-filtro-precio-agente-valor');
  if (chip) chip.classList.toggle('hidden', precioMaximoAgente === null);
  if (valor) valor.textContent = precioMaximoAgente === null ? '' : formatearMXN(precioMaximoAgente);
}

/**
 * Acceso del Agente IA (ai-agent.js) al catálogo: lecturas en copia y control de los filtros visibles.
 * No expone setters de datos: el agente solo mueve filtros como lo haría la persona.
 */
window.AutoTechCatalogo = Object.freeze({
  filas: () => filasProductos.map((f) => ({ ...f })),
  sucursales: () => sucursalesCatalogo.map((s) => ({ ...s })),
  origen: () => (origenCliente ? { ...origenCliente } : null),
  /** Aplica filtros en pantalla. Devuelve lo que aplicó y lo que no pudo aplicar. */
  aplicarFiltrosAgente: async function({ busqueda, vehiculo, precio_max, categoria_id, filtro_orden, limpiar } = {}) {
    const aplicado = {};
    const noAplicado = [];
    const buscador = document.getElementById('search-input');
    const selAuto = document.getElementById('filtro-auto');
    const selPrecio = document.getElementById('filtro-precio');
    if (limpiar) {
      if (buscador) buscador.value = '';
      if (selAuto) selAuto.value = 'todos';
      if (selPrecio) selPrecio.value = 'todos';
      precioMaximoAgente = null;
      filtroMarcaPieza = null;
      if (filtroSucursalId !== null) window.limpiarFiltroSucursal();
      categoriaSeleccionada = 'todas';
      aplicado.limpiar = true;
    }
    if (typeof busqueda === 'string' && buscador) { buscador.value = busqueda; aplicado.busqueda = busqueda; }
    if (typeof vehiculo === 'string' && selAuto) {
      const objetivo = vehiculo.toLowerCase();
      const opcion = [...selAuto.options].find((o) => o.value !== 'todos'
        && (objetivo.includes(o.value.toLowerCase()) || o.textContent.toLowerCase().split(/\s+/).some((p) => p.length > 3 && objetivo.includes(p))));
      if (opcion) { selAuto.value = opcion.value; aplicado.vehiculo = opcion.textContent.trim(); }
      else noAplicado.push(`El filtro de vehículos no tiene "${vehiculo}"`);
    }
    if (Number.isFinite(precio_max) && precio_max > 0) {
      precioMaximoAgente = precio_max;
      if (selPrecio) selPrecio.value = 'todos';
      aplicado.precio_max = precio_max;
    }
    if (Number.isInteger(categoria_id)) {
      const existe = document.querySelector(`.cat-pill[data-cat="${categoria_id}"]`);
      if (existe) { categoriaSeleccionada = categoria_id; aplicado.categoria_id = categoria_id; }
      else noAplicado.push(`No existe la categoría ${categoria_id}`);
    }
    if (filtro_orden && ['barato', 'rapida', 'recoger'].includes(filtro_orden)) {
      const sel = document.getElementById('filtro-optimizacion');
      if (sel) sel.value = filtro_orden;
      await window.cambiarEstrategiaCatalogo(filtro_orden);
      aplicado.filtro_orden = filtro_orden;
    }
    if (aplicado.categoria_id !== undefined) window.seleccionarCategoria(aplicado.categoria_id);
    else if (limpiar) window.seleccionarCategoria('todas');
    else window.ejecutarFiltros();
    renderMarcas();
    actualizarChipMarca();
    document.getElementById('catalogo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const visibles = document.getElementById('contador-productos')?.innerText ?? '';
    return { aplicado, noAplicado, resultadosVisibles: visibles };
  },
  limpiarPrecioAgente() {
    precioMaximoAgente = null;
    window.ejecutarFiltros();
  },
});

// ── SELECTOR DE OPTIMIZACIÓN Y ORIGEN ──────
window.cambiarEstrategiaCatalogo = async function(valor) {
  if (['precio-asc', 'precio-desc', 'nombre'].includes(valor)) { window.ejecutarFiltros(); return; }
  const LM = window.LogisticsModule;
  if (LM && LM.establecerEstrategiaActiva) {
    LM.establecerEstrategiaActiva(valor);
    if (valor !== 'recoger' && LM.establecerPreferenciaRecoger) LM.establecerPreferenciaRecoger(null);
  }
  // 'rapida' es un gesto explícito: pide el GPS, pero solo si el origen elegido es 'gps'.
  if (valor === 'rapida') await prepararOfertas({ solicitarPermiso: true });
  window.ejecutarFiltros();
};

window.cambiarOrigenCatalogo = async function(valor) {
  const LM = window.LogisticsModule;
  try {
    if (LM && LM.establecerModoOrigen) LM.establecerModoOrigen(valor);
  } catch (err) {
    showToast('Origen no válido.', 'error');
    await window.poblarSelectorOrigen();
    return;
  }
  // Elegir "Mi ubicación GPS" en el selector es una acción explícita.
  await prepararOfertas({ solicitarPermiso: valor === 'gps' });
  window.ejecutarFiltros();
};

/** Botones "Usar mi GPS" (catálogo, mapa y carrito): progreso visible y sin lanzar peticiones duplicadas. */
let gpsEnProgreso = false;
window.usarMiGPS = async function() {
  if (gpsEnProgreso) return; // el navegador solo muestra un aviso de permiso; no se duplica la petición
  gpsEnProgreso = true;
  const LM = window.LogisticsModule;
  const botones = [...document.querySelectorAll('[data-usar-gps]')];
  const textos = botones.map((b) => b.innerHTML);
  botones.forEach((b) => {
    b.disabled = true;
    b.setAttribute('aria-busy', 'true');
    b.innerHTML = '<i class="fa-solid fa-spinner fa-spin text-[10px]" aria-hidden="true"></i> Obteniendo ubicación…';
  });
  const titulo = document.getElementById('ubicacion-origen-texto');
  if (titulo) titulo.textContent = '📍 Obteniendo tu ubicación… acepta el permiso del navegador si te lo pide.';
  try {
    if (LM && LM.establecerModoOrigen) LM.establecerModoOrigen('gps');
    const sel = document.getElementById('selector-origen');
    if (sel) sel.value = 'gps';
    await prepararOfertas({ solicitarPermiso: true });
    window.ejecutarFiltros();
    // GPS por red (laptop sin GPS): se avisa y se ofrece elegir el punto; las distancias siguen siendo aproximadas.
    const aproximada = LM?.textoUbicacionAproximada?.(origenCliente);
    if (aproximada) showToast(`${aproximada} Usa «Elegir en el mapa».`, 'warning', 9000);
  } finally {
    botones.forEach((b, i) => {
      b.disabled = false;
      b.removeAttribute('aria-busy');
      b.innerHTML = textos[i];
    });
    gpsEnProgreso = false;
    actualizarUbicacionOrigenTexto();
  }
};

window.filtrarCatalogoPorSucursal = function(refaccionariaId) {
  filtroSucursalId = refaccionariaId ?? null;
  const chip = document.getElementById('chip-filtro-sucursal');
  const nombreEl = document.getElementById('chip-filtro-sucursal-nombre');
  const sucursal = sucursalesCatalogo.find((su) => String(su.id) === String(refaccionariaId));
  if (chip) chip.classList.remove('hidden');
  if (nombreEl) nombreEl.textContent = sucursal ? (sucursal.nombre || sucursal.nombre_comercial || `Sucursal ${refaccionariaId}`) : `Sucursal ${refaccionariaId}`;
  window.ejecutarFiltros();
};

window.limpiarFiltroSucursal = function() {
  filtroSucursalId = null;
  const chip = document.getElementById('chip-filtro-sucursal');
  if (chip) chip.classList.add('hidden');
  window.ejecutarFiltros();
};

/** "Ver en el mapa" de cada pieza: abre el mapa enfocado en la sucursal que la vende. */
window.verSucursalEnMapa = async function(refaccionariaId) {
  if (typeof window.LogisticsModule?.enfocarUbicacion !== 'function') {
    showToast('El mapa no está disponible. Recarga la página.', 'error');
    return;
  }
  await window.LogisticsModule.enfocarUbicacion('refaccionaria', refaccionariaId);
};

/**
 * Llena #selector-origen con ubicación pendiente, GPS, la preferencia manual confirmada (si existe)
 * y direcciones guardadas con coordenadas válidas. Si una dirección elegida ya no existe, vuelve
 * a pendiente sin activar otra dirección.
 */
window.poblarSelectorOrigen = async function() {
  const sel = document.getElementById('selector-origen');
  if (!sel) return;
  const LM = window.LogisticsModule;
  let direcciones = [];
  try {
    if (LM && LM.listarDireccionesGuardadas) direcciones = await LM.listarDireccionesGuardadas();
  } catch (err) {
    console.warn('[AutoTech] No se pudieron leer las direcciones guardadas:', err?.message ?? err);
  }
  const validas = direcciones.filter((d) => d.lat !== null && d.lng !== null);
  const guardado = LM && LM.obtenerModoOrigen ? LM.obtenerModoOrigen() : 'pendiente';
  const { modo } = resolverModoGuardado(guardado, validas);
  if (LM && LM.establecerModoOrigen && modo !== guardado) LM.establecerModoOrigen(modo);

  const opciones = [
    '<option value="pendiente">Ubicación pendiente</option>',
    '<option value="gps">📍 Mi ubicación GPS</option>',
  ];
  if (modo === 'manual') opciones.push('<option value="manual">ubicación manual</option>');
  for (const dir of validas) {
    opciones.push(`<option value="dir:${Number(dir.id)}">${escapeHTML(dir.etiqueta || 'Dirección')}</option>`);
  }
  sel.innerHTML = opciones.join('');
  sel.value = modo;
};

// ── MARCAS DE REFACCIÓN (marca_pieza) ──────
/** Pinta la sección #marcas con las marcas de refacción presentes en los productos cargados. */
function renderMarcas() {
  const lista = document.getElementById('marcas-lista');
  const vacio = document.getElementById('marcas-vacio');
  if (!lista) return;
  const marcas = extraerMarcasPieza(filasProductos);
  if (vacio) vacio.classList.toggle('hidden', marcas.length > 0);
  lista.innerHTML = marcas.map((m) => {
    const activa = filtroMarcaPieza === m.clave;
    return `<button type="button" role="listitem" class="marca-chip${activa ? ' marca-chip--activa' : ''}" aria-pressed="${activa}"
        onclick="window.filtrarPorMarca(${argumentoInline(m.clave)})"
        aria-label="${escapeHTML(`${m.nombre}: ${m.piezas} ${m.piezas === 1 ? 'pieza' : 'piezas'}. Ver sus piezas`)}">
        <span class="marca-chip__nombre">${escapeHTML(m.nombre)}</span>
        <span class="marca-chip__cuenta">${m.piezas} ${m.piezas === 1 ? 'pieza' : 'piezas'}</span>
      </button>`;
  }).join('');
}

function actualizarChipMarca() {
  const chip = document.getElementById('chip-filtro-marca');
  const nombre = document.getElementById('chip-filtro-marca-nombre');
  const marca = extraerMarcasPieza(filasProductos).find((m) => m.clave === filtroMarcaPieza);
  if (chip) chip.classList.toggle('hidden', !filtroMarcaPieza);
  if (nombre) nombre.textContent = marca ? marca.nombre : '';
}

/** Filtra el catálogo por la marca de la refacción y lleva al inventario. */
window.filtrarPorMarca = function(claveMarca) {
  filtroMarcaPieza = filtroMarcaPieza === claveMarca ? null : (claveMarca || null);
  renderMarcas();
  actualizarChipMarca();
  window.ejecutarFiltros();
  if (filtroMarcaPieza) document.getElementById('catalogo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

window.limpiarFiltroMarca = function() {
  filtroMarcaPieza = null;
  renderMarcas();
  actualizarChipMarca();
  window.ejecutarFiltros();
};

// ── SECCIONES DE NEGOCIO (garantías, contacto, legales) ──
// Todo lo comercial sale de CONFIG_NEGOCIO (config-publica.js). Si el propietario no lo ha
// configurado, la página lo dice con claridad: no inventa políticas, plazos, contactos ni documentos.
function renderSeccionesNegocio() {
  const garantia = document.getElementById('garantias-contenido');
  if (garantia) {
    const p = CONFIG_NEGOCIO.politicaGarantia;
    if (p && typeof p === 'object') {
      const condiciones = Array.isArray(p.condiciones) ? p.condiciones : [];
      garantia.innerHTML = `
        ${p.resumen ? `<p class="seccion-texto">${escapeHTML(p.resumen)}</p>` : ''}
        ${Number.isFinite(p.plazoDias) ? `<p class="seccion-texto"><strong>Plazo:</strong> ${escapeHTML(p.plazoDias)} días.</p>` : ''}
        ${condiciones.length ? `<ul class="seccion-lista">${condiciones.map((c) => `<li>${escapeHTML(c)}</li>`).join('')}</ul>` : ''}`;
    } else {
      garantia.innerHTML = `
        <p class="nota-pendiente" role="note"><strong>Política de garantía pendiente.</strong> AutoTech todavía no ha publicado una política de garantía validada, así que aquí no mostramos plazos ni condiciones para no prometer algo que no esté confirmado.</p>
        <h3 class="seccion-subtitulo">Qué puedes hacer hoy</h3>
        <ul class="seccion-lista">
          <li><strong>Verifica la compatibilidad antes de comprar:</strong> compara el número de parte de la tarjeta y usa los filtros de vehículo o tu Garage en Mi Cuenta.</li>
          <li><strong>Revisa quién vende la pieza:</strong> cada tarjeta indica la refaccionaria y su dirección disponible; consúltale directamente sus condiciones.</li>
          <li><strong>Conserva tu comprobante:</strong> tus pedidos quedan en Mi Cuenta → Pedidos.</li>
        </ul>`;
    }
  }

  const contacto = document.getElementById('contacto-contenido');
  if (contacto) {
    const c = CONFIG_NEGOCIO.contacto || {};
    const items = [];
    const tel = telefonoParaEnlace(c.telefono);
    if (c.telefono) items.push(tel ? `<li>📞 <a href="tel:${escapeHTML(tel)}">${escapeHTML(c.telefono)}</a></li>` : `<li>📞 ${escapeHTML(c.telefono)}</li>`);
    if (c.whatsapp) items.push(`<li>💬 WhatsApp: ${escapeHTML(c.whatsapp)}</li>`);
    if (c.correo) items.push(`<li>✉️ ${escapeHTML(c.correo)}</li>`);
    if (c.direccion) items.push(`<li>📍 ${escapeHTML(c.direccion)}</li>`);
    if (c.horario) items.push(`<li>🕒 ${escapeHTML(c.horario)}</li>`);
    contacto.innerHTML = items.length
      ? `<ul class="seccion-lista seccion-lista--contacto">${items.join('')}</ul>`
      : `<p class="nota-pendiente" role="note"><strong>Canales de contacto pendientes.</strong> AutoTech todavía no ha configurado un teléfono, WhatsApp ni correo de atención. No mostramos datos de ejemplo.</p>`;
    contacto.insertAdjacentHTML('beforeend', `
      <h3 class="seccion-subtitulo">Mientras tanto</h3>
      <ul class="seccion-lista">
        <li>Consulta la <button type="button" class="enlace-boton" onclick="window.LogisticsModule?.abrirMapaEcosistema()">ubicación de refaccionarias, talleres y grúas</button> para tratar con cada negocio.</li>
        <li>¿Se te quedó el carro? Cotiza en <a href="#auxilio-vial">Auxilio Vial</a>.</li>
        <li>Si ya compraste, revisa el estado de tu pedido en Mi Cuenta → Pedidos.</li>
      </ul>`);
  }

  const legal = (id, url, pendiente) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = url
      ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener">Abrir documento</a>`
      : `<p class="nota-pendiente" role="note">${escapeHTML(pendiente)}</p>`;
  };
  legal('legal-privacidad-contenido', CONFIG_NEGOCIO.urlPrivacidad, 'El aviso de privacidad de AutoTech todavía no está publicado.');
  // En el registro: los datos se recaban ahí, así que ahí mismo se dice dónde está el aviso (o que falta).
  const avisoRegistro = document.getElementById('reg-aviso-privacidad');
  if (avisoRegistro) {
    avisoRegistro.innerHTML = CONFIG_NEGOCIO.urlPrivacidad
      ? `Al crear tu cuenta tratamos tus datos conforme al <a href="${escapeHTML(CONFIG_NEGOCIO.urlPrivacidad)}" target="_blank" rel="noopener" class="underline">Aviso de privacidad</a>.`
      : 'El aviso de privacidad de AutoTech todavía no está publicado.';
  }
  legal('legal-terminos-contenido', CONFIG_NEGOCIO.urlTerminos, 'Los términos y condiciones de AutoTech todavía no están publicados.');
}

// ── MODO DEMOSTRACIÓN ──
/**
 * Lee configuracion_publica.modo_demo. Encendido: banner permanente y aviso en el checkout. Los datos
 * demo los filtra el servidor (RLS y checkout); aquí solo se avisa. Un fallo de lectura no oculta nada
 * ni enciende nada: se registra y la página sigue (el servidor sigue decidiendo qué se ve).
 */
async function aplicarModoDemo() {
  const { data, error } = await supabaseClient
    .from('configuracion_publica')
    .select('valor')
    .eq('clave', 'modo_demo')
    .maybeSingle();
  if (error) {
    console.error('[AutoTech] No se pudo leer el modo demostración:', error);
    return;
  }
  const activo = data?.valor === true;
  window.AUTOTECH_MODO_DEMO = activo;
  document.getElementById('banner-modo-demo')?.classList.toggle('hidden', !activo);
  document.getElementById('checkout-aviso-demo')?.classList.toggle('hidden', !activo);
}

// ── CAMBIOS DE SESIÓN, DIRECCIONES Y ORIGEN ──
/**
 * Sesión iniciada/cerrada: descarta lo que estaba en vuelo de la cuenta anterior, vuelve a validar el
 * selector (una dirección privada deja de ser válida al cerrar sesión) y recalcula el catálogo.
 */
async function alCambiarSesion() {
  gestorOrigen.invalidar();
  try { await window.poblarSelectorOrigen(); } catch (err) { console.error('[AutoTech] ❌ Selector de origen:', err); }
  await prepararOfertas();
  if (catalogoCargado) window.ejecutarFiltros();
}

/** Se agregó o eliminó una ubicación en Mi Cuenta: el selector y las distancias se actualizan. */
async function alCambiarDirecciones() {
  try { await window.poblarSelectorOrigen(); } catch (err) { console.error('[AutoTech] ❌ Selector de origen:', err); }
  await prepararOfertas();
  if (catalogoCargado) window.ejecutarFiltros();
}

/** El origen cambió desde otro módulo (GPS recibido en el mapa o el carrito): el catálogo lo refleja. */
async function alCambiarOrigen(evento) {
  const motivo = evento?.detail?.motivo;
  // Sesión y direcciones ya recalculan por su cuenta; modo y GPS vienen de acciones ya aplicadas aquí o en otro módulo.
  if (motivo === 'sesion' || motivo === 'direcciones' || gpsEnProgreso) return;
  if (motivo === 'manual_confirmada' || motivo === 'modo') {
    // La opción manual existe únicamente mientras la preferencia confirmada siga activa.
    await window.poblarSelectorOrigen();
  } else {
    const sel = document.getElementById('selector-origen');
    const modoActual = window.LogisticsModule?.obtenerModoOrigen?.();
    if (sel && modoActual && sel.value !== modoActual) sel.value = modoActual;
  }
  await prepararOfertas();
  if (catalogoCargado) window.ejecutarFiltros();
}

// ── NEW PRODUCT (Employee) ─────────────────
window.toggleNuevoModal = function() {
  document.getElementById('nuevo-modal').classList.toggle('hidden');
};

// Redirect to ERP version which handles wholesale costs
window.guardarNuevaRefaccion = async function(e) {
  // El alta vive en el ERP (inventory-excel.js): guarda producto y costo mayorista. No hay una segunda
  // implementación aquí para que las reglas de alta no diverjan.
  if (window.ERPModule?.guardarNuevaRefaccionERP) return window.ERPModule.guardarNuevaRefaccionERP(e);
  e?.preventDefault?.();
  console.error('[AutoTech] El módulo ERP no está cargado; no se puede dar de alta la refacción.');
  showToast('El módulo de inventario no cargó. Recarga la página e inténtalo de nuevo.', 'error');
};

// ── AI CHAT ────────────────────────────────
window.toggleChat = function() {
  const modal = document.getElementById('chat-modal');
  modal.classList.toggle('hidden');
  // Read synchronously: ui-motion.js defers the actual hiding only to animate the exit.
  const abierto = !modal.classList.contains('hidden');
  document.getElementById('btn-asesor-ia')?.setAttribute('aria-expanded', String(abierto));
  if (abierto) (window.AIAgentModule?.alAbrirChat ?? cargarMensajes)();
};

let historialChatRespaldo = [];
let titularChatRespaldo = null;
let versionChatRespaldo = 0;
window.addEventListener('autotech:sesion', () => { versionChatRespaldo++; historialChatRespaldo = []; titularChatRespaldo = null; });
async function cargarMensajes() {
  const cont = document.getElementById('chat-mensajes');
  const { currentUser } = window.AuthModule;

  if (!currentUser) {
    cont.innerHTML = `
      <div class="text-center py-6">
        <i class="fa-solid fa-lock text-zinc-600 text-2xl mb-2"></i>
        <p class="text-zinc-500 text-xs">Inicia sesión para usar el chat</p>
      </div>`;
    return;
  }

  try {
    if (titularChatRespaldo !== currentUser.id) { historialChatRespaldo = []; titularChatRespaldo = currentUser.id; }
    const data = historialChatRespaldo;

    if (!data || data.length === 0) {
      cont.innerHTML = `
        <div class="text-center py-6">
          <div class="w-10 h-10 rounded-2xl btn-primary flex items-center justify-center mx-auto mb-3">
            <i class="fa-solid fa-robot text-white text-sm"></i>
          </div>
          <p class="text-zinc-400 text-xs font-semibold">¡Hola! Soy el asesor de AutoTech.</p>
          <p class="text-zinc-600 text-xs mt-1">Pregúntame por precios, stock o compatibilidad.</p>
        </div>`;
      return;
    }

    // Sender and message come from the database (user and AI text): always escaped.
    cont.innerHTML = data.map(m => `
      <div class="${m.remitente === 'Cliente' ? 'chat-bubble-user ml-6 text-right' : 'chat-bubble-ai mr-6'} p-3 rounded-2xl">
        <span class="block text-[9px] font-black uppercase tracking-wider mb-1 ${m.remitente === 'Cliente' ? 'text-zinc-500' : 'text-orange-500'}">${escapeHTML(m.remitente)}</span>
        <span class="text-zinc-200 leading-relaxed text-[11px]">${escapeHTML(m.mensaje)}</span>
      </div>`).join('');
    cont.scrollTop = cont.scrollHeight;
  } catch (err) {
    cont.innerHTML = `<div class="text-red-400 text-xs text-center py-4">Error: ${escapeHTML(err?.message ?? err)}</div>`;
  }
}

async function consultarIA(preguntaCliente) {
  const inventarioInfo = refaccionesInstanciadas.map(p =>
    `- ${p.nombre} (${p.numeroParte}) | Auto: ${p.marcaVehiculo} ${p.modeloAno} | Precio: ${p.getPrecioFormateado()} MXN | Stock: ${p.stock}`
  ).join('\n');

  const systemPrompt = `Eres el asesor técnico de "Refaccionaria AutoTech".
Responde breve, amable y profesional (máximo 2 oraciones).
Inventario actual:
${inventarioInfo}

Instrucciones:
1. Recomienda piezas exactas, su precio y stock.
2. Si preguntan por compatibilidad para Versa, Aveo, Jetta, Focus o Corolla, usa los datos de la lista.
3. Si la pieza no está en catálogo, ofrece cotizarla sobre pedido amablemente.`;

  try {
    const { data, error } = await supabaseClient.functions.invoke('asesor-ia', {
      body: {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: preguntaCliente }] }],
      },
    });
    if (error) throw error;
    const texto = (data?.content?.parts ?? []).map((parte) => parte.text ?? '').join('').trim();
    if (texto) return texto;
  } catch (err) {
    console.warn('[AutoTech] Asesor IA no disponible:', err?.message ?? err);
  }
  return 'Lo siento, no pude procesar la consulta en este momento. Contáctanos directamente.';
}

window.enviarMensaje = async function() {
  // Fase 5: el Agente IA (ai-agent.js) atiende el chat cuando está cargado.
  if (window.AIAgentModule?.enviarMensajeAgente) return window.AIAgentModule.enviarMensajeAgente();
  const input = document.getElementById('chat-input');
  const btn   = document.getElementById('chat-send-btn');
  const msg   = input.value.trim();
  const { currentUser } = window.AuthModule;

  if (!msg) return;
  if (!currentUser) { showToast('Inicia sesión para usar el chat', 'warning'); return; }

  input.value = '';
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';

  const versionChat = versionChatRespaldo;
  if (titularChatRespaldo !== currentUser.id) { historialChatRespaldo = []; titularChatRespaldo = currentUser.id; }
  try {
    historialChatRespaldo.push({
      remitente: 'Cliente',
      mensaje: msg,
      user_id: currentUser.id
    });
    await cargarMensajes();

    const respuestaIA = await consultarIA(msg);
    if (versionChat !== versionChatRespaldo || window.AuthModule.currentUser?.id !== currentUser.id) return;

    historialChatRespaldo.push({
      remitente: 'AutoTech AI',
      mensaje: respuestaIA,
      user_id: currentUser.id
    });
    await cargarMensajes();
  } catch (err) {
    showToast('Error en el chat: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i>';
  }
};

// ── EXPOSE cargarProductos GLOBALLY ────────
// inventory-excel.js reloads the public catalog after editing, creating or importing products
window.cargarProductos = cargarProductos;

// ── EXPOSE addToCart GLOBALLY ──────────────
// Bridges HTML onclick with CartModule. Accepts the product as a JSON string or as an
// object (the logic of the addToCart override removed from index.html, which threw
// TypeError because module namespaces are read-only).
window._addToCartFromHTML = function(producto) {
  if (typeof producto !== 'string') {
    return window.CartModule.addToCart(producto);
  }
  let product;
  try {
    product = JSON.parse(producto);
  } catch (err) {
    console.error('[AutoTech] ❌ Producto inválido para el carrito (JSON mal formado):', err);
    return undefined;
  }
  return window.CartModule.addToCart(product);
};

// ── ADD TO CART FROM A PRODUCT CARD ────────
// The "Añadir" button only passes the numeric id (no JSON inside the onclick attribute):
// the product is looked up among the rendered instances and handed to the cart.
window.agregarAlCarritoPorId = function(id) {
  const productoId = Number(id);
  const refaccion = refaccionesInstanciadas.find(ref => Number(ref.id) === productoId);

  if (!refaccion) {
    console.warn(`[Catalogo] ⚠️  Producto ${id} no encontrado en el catálogo cargado`);
    showToast('Esta refacción ya no está en el catálogo. Recarga la página.', 'warning');
    return undefined;
  }
  if (refaccion.stock <= 0) {
    showToast(`"${refaccion.nombre}" está agotado.`, 'warning');
    return undefined;
  }
  if (typeof window.CartModule?.addToCart !== 'function') {
    console.error('[Catalogo] ❌ window.CartModule.addToCart no está disponible');
    showToast('El carrito no está disponible. Recarga la página.', 'error');
    return undefined;
  }
  return window.CartModule.addToCart(refaccion.toCartProduct());
};

// Acciones de presentación: delegan al mismo adaptador del carrito.
window.agregarOfertaCatalogo = function(id, indice) {
  const principal = refaccionesInstanciadas.find(ref => Number(ref.id) === Number(id));
  const oferta = principal?.comparacion?.opciones[indice];
  if (!oferta || oferta.stock <= 0) return;
  const ref = new Refaccion(oferta.fila);
  ref.oferta = oferta;
  ref.precio = oferta.precio;
  return window.CartModule?.addToCart(ref.toCartProduct());
};
window.verDetalleProducto = function(id) {
  const ref = refaccionesInstanciadas.find(ref => Number(ref.id) === Number(id));
  if (!ref) return;
  const panel = document.getElementById('producto-detalle');
  document.getElementById('producto-detalle-contenido').innerHTML = ref.generarHTML().replace(/<button[^>]*onclick="window.verDetalleProducto[^>]*>Ver detalle<\/button>/, '');
  panel.showModal();
};
window.cerrarDetalleProducto = function() { document.getElementById('producto-detalle').close(); };

// ── BOOT ───────────────────────────────────
/** Resolves once the inline module script has exposed window.*Module (max 10 s). */
function esperarModulos() {
  if (window.__modulosListos) return Promise.resolve();
  return new Promise((resolve) => {
    const listo = () => { clearTimeout(limite); resolve(); };
    const limite = setTimeout(() => {
      window.removeEventListener('autotech:modulos-listos', listo);
      console.error('[AutoTech] ⚠  Los módulos no terminaron de cargar en 10 s; se continúa sin ellos.');
      resolve();
    }, 10000);
    window.addEventListener('autotech:modulos-listos', listo, { once: true });
  });
}

async function init() {
  console.log('[AutoTech] 🚀 Iniciando aplicación...');

  // Los listeners se registran ANTES de restaurar la sesión: así el primer autotech:sesion
  // (login restaurado) ya recalcula selector, origen y catálogo en lugar de perderse.
  window.addEventListener('autotech:sesion', alCambiarSesion);
  window.addEventListener('autotech:publicacion', async () => {
    await window.LogisticsModule?.cargarDatosEcosistema({ forzar: true });
    await cargarProductos();
  });
  window.addEventListener('autotech:direcciones', alCambiarDirecciones);
  window.addEventListener('autotech:origen', alCambiarOrigen);

  renderSeccionesNegocio();

  // Validate connection first
  const connectionResult = await validarConexionSupabase();
  if (connectionResult.success) {
    console.log('[AutoTech] ✅ Conexión validada. Cargando inventario...');
  } else {
    console.warn('[AutoTech] ⚠️  Problema de conexión detectado. Se usará lógica de reintentos.');
  }

  // The inline module script loads the modules with dynamic import(): wait for them.
  await esperarModulos();

  await aplicarModoDemo();

  // 1) Sesión primero: las direcciones privadas y el origen dependen de quién es el usuario.
  if (window.AuthModule && typeof window.AuthModule.verificarSesionInicial === 'function') {
    try {
      await window.AuthModule.verificarSesionInicial();
    } catch (err) {
      console.error('[AutoTech] ❌ No se pudo restaurar la sesión:', err);
    }
  } else {
    console.error('[AutoTech] ❌ AuthModule no está disponible: no se verificó la sesión.');
  }

  // Desde aquí se sabe quién es el usuario (o que no hay sesión): el carrito ya puede revalidar sus
  // direcciones guardadas sin confundir «sesión aún sin restaurar» con «dirección eliminada».
  window.__sesionVerificada = true;

  // 2) Selector de origen con la selección guardada (si sigue siendo válida) y 3) catálogo.
  try {
    await window.poblarSelectorOrigen();
  } catch (err) {
    console.error('[AutoTech] ❌ No se pudo poblar el selector de origen:', err);
  }
  await cargarProductos();

  console.log('[AutoTech] ✅ Aplicación iniciada');
}

document.addEventListener('DOMContentLoaded', init);

if (entorno === 'staging') {
  const distintivo = document.createElement('div');
  distintivo.textContent = 'STAGING · entorno de pruebas';
  distintivo.setAttribute('role', 'status');
  // Franja en el flujo del documento (no flotante): no tapa el aviso DEMO, la navegación ni los modales.
  distintivo.className = 'distintivo-staging';
  document.body.prepend(distintivo);
}
