/* ============================================
   AUTOTECH PRO — logistics-core.js
   Núcleo logístico puro de la Fase 4
   ============================================
   Funciones deterministas sin DOM, sin red y sin dependencias.
   Lo usan app.js, cart.js, inventory-excel.js y logistics-ecosystem.js,
   y se prueba en Node con node:test (carpeta tests/).
   ============================================ */

// ── UTILIDADES INTERNAS ────────────────────

/**
 * Devuelve el valor como número finito si es un número finito o una cadena
 * numérica no vacía; en cualquier otro caso (null, '', NaN, ±Infinity,
 * booleanos, objetos) devuelve null.
 * @param {unknown} valor
 * @returns {number|null}
 */
export function aNumeroFinito(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  if (typeof valor === 'string' && valor.trim() !== '') {
    const numero = Number(valor);
    return Number.isFinite(numero) ? numero : null;
  }
  return null;
}

/**
 * Normaliza un código (numero_parte o sku): sin espacios en los extremos y en mayúsculas.
 * @param {unknown} valor
 * @returns {string} '' si el valor es null, undefined o solo espacios.
 */
function normalizarCodigo(valor) {
  if (valor === null || valor === undefined) return '';
  return String(valor).trim().toUpperCase();
}

/**
 * Primera palabra de un texto, en minúsculas ('' si no hay texto).
 * @param {unknown} valor
 * @returns {string}
 */
function primeraPalabraMinusculas(valor) {
  if (valor === null || valor === undefined) return '';
  return String(valor).trim().split(/\s+/)[0].toLowerCase();
}

// ── TEXTO SEGURO PARA HTML ─────────────────

const ENTIDADES_HTML = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
});

/**
 * Escapa un valor para insertarlo en HTML, ya sea como contenido o dentro de
 * un atributo entre comillas: convierte & < > " ' en &amp; &lt; &gt; &quot; &#39;.
 * @param {unknown} valor Texto de la base o del usuario; null y undefined producen ''.
 * @returns {string}
 * @example escapeHTML(`<b>"O'Reilly" & Hijos</b>`)
 * // '&lt;b&gt;&quot;O&#39;Reilly&quot; &amp; Hijos&lt;/b&gt;'
 */
export function escapeHTML(valor) {
  if (valor === null || valor === undefined) return '';
  return String(valor).replace(/[&<>"']/g, (caracter) => ENTIDADES_HTML[caracter]);
}

/**
 * Serializa un valor como argumento literal de un handler on* en línea:
 * su JSON (cadena entre comillas, número, objeto…) escapado con escapeHTML.
 * Uso en una plantilla: `onclick="Modulo.fn(${argumentoInline(nombre)})"`.
 * Los valores que JSON no representa (undefined, funciones) se serializan como null
 * para que la llamada siga siendo JavaScript válido.
 * @param {unknown} valor
 * @returns {string}
 * @example argumentoInline("Balatas 'Pro'") // '&quot;Balatas &#39;Pro&#39;&quot;'
 */
export function argumentoInline(valor) {
  const json = JSON.stringify(valor);
  return escapeHTML(json === undefined ? 'null' : json);
}

// ── IMPORTES EN MXN ────────────────────────

const FORMATO_MXN = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: 'always',
});

/**
 * Formatea un importe en pesos mexicanos con separador de miles y 2 decimales.
 * Redondea antes con redondearMoneda, así que el texto coincide con el importe
 * que se cobra. Un valor no numérico se muestra como $0.00.
 * @param {number} valor Importe en pesos (también acepta una cadena numérica).
 * @returns {string}
 * @example formatearMXN(1234.5) // '$1,234.50'
 */
export function formatearMXN(valor) {
  return FORMATO_MXN.format(redondearMoneda(aNumeroFinito(valor) ?? 0));
}

/**
 * Redondea un importe a centavos: Math.round((valor + Number.EPSILON) * 100) / 100.
 * El épsilon corrige casos binarios como 1.005; -0 se normaliza a 0.
 * @param {number} valor Importe en pesos.
 * @returns {number} Importe con a lo sumo 2 decimales (NaN si el valor no es numérico).
 * @example redondearMoneda(1.005) // 1.01
 */
export function redondearMoneda(valor) {
  const redondeado = Math.round((Number(valor) + Number.EPSILON) * 100) / 100;
  return redondeado === 0 ? 0 : redondeado;
}

// ── NORMALIZACIÓN DE FILAS DE PRODUCTOS ────

/**
 * Clave_Parte de una fila de `productos`: numero_parte sin espacios en los extremos
 * y en mayúsculas; si numero_parte está vacío, el sku normalizado de la misma forma.
 * Agrupa la misma pieza entre sucursales aunque su sku lleve sufijo por sucursal.
 * @param {{ numero_parte?: unknown, sku?: unknown } | null | undefined} fila
 * @returns {string} '' si ambos campos están vacíos.
 * @example claveParte({ numero_parte: ' bal-001-cer ', sku: 'BAL-001-CER-N' }) // 'BAL-001-CER'
 */
export function claveParte(fila) {
  if (!fila) return '';
  return normalizarCodigo(fila.numero_parte) || normalizarCodigo(fila.sku);
}

/**
 * Stock_Efectivo de una fila: stock_actual si es un número finito; si no, stock;
 * si ninguno lo es, 0. Acepta números y cadenas numéricas.
 * @param {{ stock_actual?: unknown, stock?: unknown } | null | undefined} fila
 * @returns {number}
 * @example stockEfectivo({ stock_actual: null, stock: 7 }) // 7
 */
export function stockEfectivo(fila) {
  if (!fila) return 0;
  return aNumeroFinito(fila.stock_actual) ?? aNumeroFinito(fila.stock) ?? 0;
}

/**
 * Precio_Efectivo de una fila: precio_venta_publico si es un número finito mayor que 0;
 * si no, precio con la misma condición; si ninguno la cumple, 0.
 * Acepta números y cadenas numéricas; nunca devuelve un precio negativo.
 * @param {{ precio_venta_publico?: unknown, precio?: unknown } | null | undefined} fila
 * @returns {number}
 * @example precioEfectivo({ precio_venta_publico: 0, precio: 450 }) // 450
 */
export function precioEfectivo(fila) {
  if (!fila) return 0;
  for (const valor of [fila.precio_venta_publico, fila.precio]) {
    const numero = aNumeroFinito(valor);
    if (numero !== null && numero > 0) return numero;
  }
  return 0;
}

// ── NIVEL DE STOCK ─────────────────────────

/** Stock con el que la barra de stock de las tarjetas se muestra llena (fraccion = 1). */
export const STOCK_REFERENCIA_BARRA = 20;

const FRACCION_MINIMA_BARRA = 0.08;

/**
 * Clasifica un Stock_Efectivo para la barra de stock de las tarjetas:
 * ≤ 0 'agotado', 1–3 'bajo' (rojo), 4–8 'medio' (ámbar) y > 8 'alto' (verde).
 * fraccion es el ancho de la barra: min(1, max(0.08, stock / STOCK_REFERENCIA_BARRA))
 * con stock > 0, y 0 si está agotado. Un valor no numérico cuenta como 0.
 * @param {number} stock
 * @returns {{ nivel: 'agotado' | 'bajo' | 'medio' | 'alto', fraccion: number }}
 * @example nivelStock(5) // { nivel: 'medio', fraccion: 0.25 }
 */
export function nivelStock(stock) {
  const piezas = aNumeroFinito(stock) ?? 0;
  if (piezas <= 0) return { nivel: 'agotado', fraccion: 0 };
  const fraccion = Math.min(1, Math.max(FRACCION_MINIMA_BARRA, piezas / STOCK_REFERENCIA_BARRA));
  if (piezas <= 3) return { nivel: 'bajo', fraccion };
  if (piezas <= 8) return { nivel: 'medio', fraccion };
  return { nivel: 'alto', fraccion };
}

// ── ESTADÍSTICAS DEL CATÁLOGO ──────────────

/**
 * Cifras reales del catálogo para los contadores del Hero.
 * totalProductos: Clave_Parte distintas no vacías.
 * totalMarcas: primeras palabras distintas de marca_vehiculo, en minúsculas y no vacías.
 * El resultado no cambia al permutar o duplicar filas.
 * @param {Array<object>} filas Filas de `productos`; cualquier otro valor cuenta como lista vacía.
 * @returns {{ totalProductos: number, totalMarcas: number }}
 * @example calcularEstadisticasCatalogo([{ numero_parte: 'A1', marca_vehiculo: 'Nissan Versa' }])
 * // { totalProductos: 1, totalMarcas: 1 }
 */
export function calcularEstadisticasCatalogo(filas) {
  const claves = new Set();
  const marcas = new Set();
  for (const fila of Array.isArray(filas) ? filas : []) {
    if (!fila) continue;
    const clave = claveParte(fila);
    if (clave) claves.add(clave);
    const marca = primeraPalabraMinusculas(fila.marca_vehiculo);
    if (marca) marcas.add(marca);
  }
  return { totalProductos: claves.size, totalMarcas: marcas.size };
}

// ══════════════════════════════════════════
//   MOTOR LOGÍSTICO (tarea 3.1)
//   Distancias, tarifas, Origen_Cliente y cascada entre sucursales
// ══════════════════════════════════════════

// ── CONSTANTES DEL MOTOR ───────────────────

/** Radio terrestre medio, en km, de la fórmula de Haversine. */
export const RADIO_TIERRA_KM = 6371;

/** Modalidades de entrega con tarifa propia. */
export const MODALIDADES = Object.freeze({
  AUXILIO: 'auxilio_vial_express',
  DIRECTO: 'envio_directo',
  RECOGER: 'recoger_tienda',
});

/**
 * Tarifa de cada Modalidad, en MXN:
 * costo = max(minimo, base + porKm × max(0, Km_Facturable − kmIncluidos)).
 * El ETA (etaMin a etaMax, en minutos) solo existe para auxilio_vial_express;
 * envio_directo no muestra tiempo para no inventar cifras.
 */
export const TARIFAS = Object.freeze({
  auxilio_vial_express: Object.freeze({ base: 150, porKm: 15, minimo: 200, kmIncluidos: 0, etaMin: 20, etaMax: 35 }),
  envio_directo: Object.freeze({ base: 80, porKm: 8, minimo: 0, kmIncluidos: 5, etaMin: null, etaMax: null }),
  recoger_tienda: Object.freeze({ base: 0, porKm: 0, minimo: 0, kmIncluidos: 0, etaMin: null, etaMax: null }),
});

/** Estrategias del selector de optimización del catálogo (#filtro-optimizacion). */
export const ESTRATEGIAS = Object.freeze({ BARATO: 'barato', RAPIDA: 'rapida', RECOGER: 'recoger' });

/** Modalidad con la que cada Estrategia cotiza el envío de sus Ofertas. */
export const MODALIDAD_POR_ESTRATEGIA = Object.freeze({
  barato: 'envio_directo',
  rapida: 'auxilio_vial_express',
  recoger: 'recoger_tienda',
});

/** Antigüedad máxima, en ms, de una posición GPS que se reutiliza sin pedir otra (5 minutos). */
export const MAX_EDAD_GPS_MS = 5 * 60 * 1000;

// ── TIPOS DEL MOTOR ────────────────────────

/**
 * Origen pendiente: no contiene coordenadas y no puede usarse para cálculos geográficos.
 * @typedef {object} OrigenPendiente
 * @property {'pendiente'} estado
 * @property {null} fuente
 * @property {'Ubicación pendiente'} etiqueta
 * @property {string} motivo
 */

/**
 * Origen GPS válido y vigente.
 * @typedef {object} OrigenGps
 * @property {'confirmada'} estado
 * @property {'gps'} fuente
 * @property {'Ubicación GPS'} etiqueta
 * @property {number} lat
 * @property {number} lng
 * @property {number|null} precisionM
 * @property {number} timestamp
 * @property {null} motivo
 */

/**
 * Dirección guardada elegida explícitamente.
 * @typedef {object} OrigenDireccion
 * @property {'confirmada'} estado
 * @property {'direccion'} fuente
 * @property {string} etiqueta
 * @property {number} direccionId
 * @property {number} lat
 * @property {number} lng
 * @property {null} precisionM
 * @property {null} motivo
 */

/**
 * Punto manual confirmado explícitamente.
 * @typedef {object} OrigenManual
 * @property {'confirmada'} estado
 * @property {'manual'} fuente
 * @property {'ubicación manual'} etiqueta
 * @property {number} lat
 * @property {number} lng
 * @property {null} precisionM
 * @property {number} confirmadoEn
 * @property {null} motivo
 */

/** @typedef {OrigenPendiente | OrigenGps | OrigenDireccion | OrigenManual} OrigenCliente */

/**
 * Cotización de envío de una Modalidad (importes en MXN con 2 decimales).
 * @typedef {object} TarifaEnvio
 * @property {string} modalidad
 * @property {number} kmFacturable Km_Facturable (1 decimal): lo que se cobra y se muestra.
 * @property {number} costo
 * @property {number | null} etaMin Minutos; solo auxilio_vial_express.
 * @property {number | null} etaMax
 * @property {{ base: number, porKm: number, kmCobrados: number, minimoAplicado: boolean }} desglose
 *   kmCobrados = max(0, Km_Facturable − km incluidos); minimoAplicado indica que rigió la tarifa mínima.
 */

/**
 * Fila de productos cruzada con su Sucursal (salida de cruzarProductosConSucursales).
 * @typedef {object} FilaCruzada
 * @property {object} fila Fila original de productos (no se copia ni se modifica).
 * @property {number | string | null} productoId
 * @property {number | string | null} refaccionariaId Id de la Sucursal; en modo degradado,
 *   la refaccionaria_id de la fila.
 * @property {object | null} sucursal Sucursal de la lista tal como se recibió; null en modo degradado.
 * @property {string} clave Clave_Parte.
 * @property {number} stock Stock_Efectivo.
 * @property {number} precio Precio_Efectivo.
 */

/**
 * Oferta: la fila (Clave_Parte, Sucursal) que el catálogo muestra para una pieza.
 * @typedef {object} Oferta
 * @property {number | string | null} productoId
 * @property {string} claveParte
 * @property {number | string | null} refaccionariaId
 * @property {string | null} sucursalNombre Sin escapar; null en modo degradado.
 * @property {number} precio Precio_Efectivo.
 * @property {number} stock Stock_Efectivo.
 * @property {number | null} distanciaKm Km exactos Sucursal → origen; null si no existe
 *   un origen explícito confirmado o si la modalidad es recoger.
 * @property {number | null} kmFacturable null si la distancia no se conoce o no se requiere.
 * @property {string} modalidad MODALIDAD_POR_ESTRATEGIA de la Estrategia.
 * @property {number | null} costoEnvio null si no se puede cotizar (recoger_tienda siempre cuesta 0).
 * @property {number | null} totalEstimado precio + costoEnvio; null si la entrega no se puede cotizar.
 * @property {number | null} etaMin
 * @property {number | null} etaMax
 * @property {boolean} agotada Ninguna fila de la Clave_Parte tiene stock.
 * @property {boolean} cascada La fila más cercana no tiene stock y la Oferta sale de otra Sucursal.
 * @property {Array<{ id: number | string, nombre: string }>} sucursalesSinStock Sucursales más
 *   cercanas que la elegida y sin stock de la pieza, de la más cercana a la más lejana.
 * @property {boolean} degradado Calculada sin Sucursales (Req. 9.7).
 * @property {object} fila Fila original de productos.
 */

// ── UTILIDADES INTERNAS DEL MOTOR ──────────

const GRADOS_A_RADIANES = Math.PI / 180;
const ETIQUETA_ORIGEN_GPS = 'Ubicación GPS';
const ETIQUETA_ORIGEN_PENDIENTE = 'Ubicación pendiente';
const ETIQUETA_ORIGEN_MANUAL = 'ubicación manual';
const ETIQUETA_DIRECCION_SIN_ALIAS = 'Dirección guardada';
// Las filas sin Clave_Parte forman cada una su propio grupo para no mezclar piezas distintas.
const PREFIJO_GRUPO_SIN_CLAVE = '\u0000producto:';

/**
 * Texto breve de un valor para los mensajes de error; nunca lanza.
 * @param {unknown} valor
 * @returns {string}
 */
function describirValor(valor) {
  try {
    return typeof valor === 'string' ? JSON.stringify(valor) : String(valor);
  } catch {
    return Object.prototype.toString.call(valor);
  }
}

/**
 * Importe en pesos → centavos enteros (redondeado con redondearMoneda).
 * @param {number} pesos
 * @returns {number}
 */
function aCentavos(pesos) {
  return Math.round(redondearMoneda(pesos) * 100);
}

/**
 * Centavos enteros → pesos con a lo sumo 2 decimales.
 * @param {number} centavos
 * @returns {number}
 */
function deCentavos(centavos) {
  return redondearMoneda(centavos / 100);
}

/**
 * Coordenadas de un objeto con lat/lng (Origen_Cliente, GPS, Sucursal normalizada) o con
 * latitud/longitud (columnas de la base). Acepta números y cadenas numéricas.
 * @param {unknown} objeto
 * @returns {{ lat: number, lng: number } | null} null si faltan o salen de rango.
 */
function leerCoordenadas(objeto) {
  if (!objeto || typeof objeto !== 'object') return null;
  const lat = aNumeroFinito(objeto.lat ?? objeto.latitud);
  const lng = aNumeroFinito(objeto.lng ?? objeto.longitud);
  return lat !== null && lng !== null && coordenadaValida(lat, lng) ? { lat, lng } : null;
}

/**
 * Clave de texto de un id, para que ids numéricos y textuales coincidan ('' si falta).
 * @param {unknown} id
 * @returns {string}
 */
function claveId(id) {
  return id === null || id === undefined ? '' : String(id);
}

/**
 * Comparación ascendente que admite Infinity.
 * @returns {-1 | 0 | 1}
 */
function compararValores(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Orden de ids: numérico si ambos son números; si no, por su texto. */
function compararIds(a, b) {
  return typeof a === 'number' && typeof b === 'number'
    ? compararValores(a, b)
    : compararValores(claveId(a), claveId(b));
}

/**
 * Modalidad de envío de una Estrategia.
 * @param {unknown} estrategia
 * @returns {string}
 * @throws {RangeError} Si la Estrategia no es barato, rapida ni recoger.
 */
function modalidadDeEstrategia(estrategia) {
  if (typeof estrategia !== 'string' || !Object.prototype.hasOwnProperty.call(MODALIDAD_POR_ESTRATEGIA, estrategia)) {
    throw new RangeError(`Estrategia desconocida: ${describirValor(estrategia)} (se espera barato, rapida o recoger)`);
  }
  return MODALIDAD_POR_ESTRATEGIA[estrategia];
}

/**
 * Índice id → Sucursal. Omite entradas sin id y las marcadas activa = false, porque solo
 * cuentan las Sucursales activas (Req. 9.6); si un id se repite, gana la primera.
 * @param {unknown} sucursales
 * @returns {Map<string, object>}
 */
function indexarSucursales(sucursales) {
  const indice = new Map();
  for (const sucursal of Array.isArray(sucursales) ? sucursales : []) {
    if (!sucursal || typeof sucursal !== 'object' || sucursal.activa === false) continue;
    const clave = claveId(sucursal.id);
    if (clave !== '' && !indice.has(clave)) indice.set(clave, sucursal);
  }
  return indice;
}

/**
 * Nombre y coordenadas de una Sucursal, venga como fila de refaccionarias
 * (nombre_comercial, latitud, longitud) o normalizada (nombre, lat, lng).
 * @param {object} sucursal
 * @returns {{ nombre: string, coordenadas: { lat: number, lng: number } | null }}
 */
function datosSucursal(sucursal) {
  const nombre = sucursal.nombre ?? sucursal.nombre_comercial;
  return {
    nombre: nombre === null || nombre === undefined ? '' : String(nombre),
    coordenadas: leerCoordenadas(sucursal),
  };
}

/**
 * Cruza filas de productos con un índice de Sucursales (ver cruzarProductosConSucursales).
 * @param {unknown} filas
 * @param {Map<string, object>} indice
 * @returns {FilaCruzada[]}
 */
function cruzarConIndice(filas, indice) {
  const hayLista = indice.size > 0;
  const cruzadas = [];
  for (const fila of Array.isArray(filas) ? filas : []) {
    if (!fila || typeof fila !== 'object' || fila.activo === false) continue;
    const sucursal = indice.get(claveId(fila.refaccionaria_id)) ?? null;
    if (hayLista && sucursal === null) continue;
    cruzadas.push({
      fila,
      productoId: fila.id ?? null,
      refaccionariaId: sucursal ? sucursal.id : (fila.refaccionaria_id ?? null),
      sucursal,
      clave: claveParte(fila),
      stock: stockEfectivo(fila),
      precio: precioEfectivo(fila),
    });
  }
  return cruzadas;
}

/** Clave de distancia para ordenar: Km_Facturable, o Infinity si la distancia no se conoce. */
function claveKm(oferta) {
  return Number.isFinite(oferta.kmFacturable) ? oferta.kmFacturable : Infinity;
}

/** Clave de total para ordenar: totalEstimado, o Infinity si el envío no se pudo cotizar. */
function claveTotal(oferta) {
  return Number.isFinite(oferta.totalEstimado) ? oferta.totalEstimado : Infinity;
}

/** Clave de precio para ordenar. */
function clavePrecio(oferta) {
  return Number.isFinite(oferta.precio) ? oferta.precio : Infinity;
}

/**
 * Proximidad de las filas de una pieza: menor Km_Facturable; en empate, primero las que
 * tienen stock; después el menor id de producto.
 */
function compararPorCercania(a, b) {
  return compararValores(claveKm(a), claveKm(b))
    || Number(b.stock > 0) - Number(a.stock > 0)
    || compararIds(a.productoId, b.productoId);
}

/**
 * Orden de una Estrategia, con desempates fijos que terminan en el id de producto:
 * rapida (km, total, id); barato (total, km, id); recoger (precio, km, id).
 */
function compararPorEstrategia(a, b, estrategia) {
  const porKm = compararValores(claveKm(a), claveKm(b));
  const porId = compararIds(a.productoId, b.productoId);
  if (estrategia === ESTRATEGIAS.RAPIDA) return porKm || compararValores(claveTotal(a), claveTotal(b)) || porId;
  if (estrategia === ESTRATEGIAS.RECOGER) return compararValores(clavePrecio(a), clavePrecio(b)) || porKm || porId;
  return compararValores(claveTotal(a), claveTotal(b)) || porKm || porId;
}

/** Orden del catálogo: Ofertas con stock según la Estrategia; agotadas al final por km e id. */
function compararOfertas(a, b, estrategia) {
  const agotadaA = Boolean(a.agotada);
  const agotadaB = Boolean(b.agotada);
  if (agotadaA !== agotadaB) return agotadaA ? 1 : -1;
  if (agotadaA) return compararValores(claveKm(a), claveKm(b)) || compararIds(a.productoId, b.productoId);
  return compararPorEstrategia(a, b, estrategia);
}

/**
 * Distancia, envío y total de una fila cruzada con la Modalidad de la Estrategia.
 * Los valores geográficos permanecen en null sin un origen explícito confirmado. Recoger
 * no necesita medir la distancia: conserva envío cero y total igual al precio.
 * @param {FilaCruzada} cruzada
 * @param {{ lat: number, lng: number } | null} coordenadasOrigen
 * @param {string} modalidad
 */
function evaluarFila(cruzada, coordenadasOrigen, modalidad) {
  const sucursal = cruzada.sucursal ? datosSucursal(cruzada.sucursal) : null;
  const coordenadasSucursal = sucursal ? sucursal.coordenadas : null;
  const esRecoger = modalidad === MODALIDADES.RECOGER;
  const distanciaKm = !esRecoger && coordenadasOrigen && coordenadasSucursal
    ? calcularDistanciaKm(coordenadasOrigen.lat, coordenadasOrigen.lng, coordenadasSucursal.lat, coordenadasSucursal.lng)
    : null;
  const tarifa = distanciaKm !== null ? calcularTarifaEnvio(modalidad, distanciaKm) : null;
  const costoEnvio = esRecoger ? 0 : tarifa?.costo ?? null;
  return {
    productoId: cruzada.productoId,
    claveParte: cruzada.clave,
    refaccionariaId: cruzada.refaccionariaId,
    sucursalNombre: sucursal ? sucursal.nombre : null,
    conSucursal: sucursal !== null,
    precio: cruzada.precio,
    stock: cruzada.stock,
    distanciaKm,
    kmFacturable: tarifa?.kmFacturable ?? null,
    modalidad,
    costoEnvio,
    totalEstimado: costoEnvio === null ? null : deCentavos(aCentavos(cruzada.precio) + aCentavos(costoEnvio)),
    etaMin: tarifa?.etaMin ?? null,
    etaMax: tarifa?.etaMax ?? null,
    fila: cruzada.fila,
  };
}

/**
 * Oferta pública a partir de una fila evaluada, sin campos internos.
 * @returns {Oferta}
 */
function aOferta(evaluada, { agotada, cascada, sucursalesSinStock, degradado }) {
  return {
    productoId: evaluada.productoId,
    claveParte: evaluada.claveParte,
    refaccionariaId: evaluada.refaccionariaId,
    sucursalNombre: evaluada.sucursalNombre,
    precio: evaluada.precio,
    stock: evaluada.stock,
    distanciaKm: evaluada.distanciaKm,
    kmFacturable: evaluada.kmFacturable,
    modalidad: evaluada.modalidad,
    costoEnvio: evaluada.costoEnvio,
    totalEstimado: evaluada.totalEstimado,
    etaMin: evaluada.etaMin,
    etaMax: evaluada.etaMax,
    agotada,
    cascada,
    sucursalesSinStock,
    degradado,
    fila: evaluada.fila,
  };
}

/**
 * Oferta de una pieza sin lista de Sucursales (Req. 9.7): la fila con stock de menor
 * Precio_Efectivo (en empate, menor id); sin stock, la de menor precio marcada agotada.
 * Sin Sucursal no se cotiza una entrega. Recoger conserva envío cero y total igual al precio.
 * @param {FilaCruzada[]} filasDeUnaParte Al menos una fila.
 * @param {string} estrategia Estrategia ya validada.
 * @returns {Oferta}
 */
function resolverOfertaDegradada(filasDeUnaParte, estrategia) {
  const [elegida] = [...filasDeUnaParte].sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0)
    || compararValores(a.precio, b.precio)
    || compararIds(a.productoId, b.productoId));
  const modalidad = MODALIDAD_POR_ESTRATEGIA[estrategia];
  const esRecoger = modalidad === MODALIDADES.RECOGER;
  return aOferta(
    {
      productoId: elegida.productoId,
      claveParte: elegida.clave,
      refaccionariaId: elegida.refaccionariaId,
      sucursalNombre: null,
      precio: elegida.precio,
      stock: elegida.stock,
      distanciaKm: null,
      kmFacturable: null,
      modalidad,
      costoEnvio: esRecoger ? 0 : null,
      totalEstimado: esRecoger ? deCentavos(aCentavos(elegida.precio)) : null,
      etaMin: null,
      etaMax: null,
      fila: elegida.fila,
    },
    { agotada: !(elegida.stock > 0), cascada: false, sucursalesSinStock: [], degradado: true },
  );
}

/**
 * Interpreta únicamente los modos públicos del Origen_Cliente.
 * @param {unknown} modo
 * @returns {{ tipo: 'pendiente' | 'gps' | 'dir' | 'manual', direccionId: number|null } | null}
 */
function interpretarModoOrigen(modo) {
  if (modo === 'pendiente' || modo === 'gps' || modo === 'dir' || modo === 'manual') {
    return { tipo: modo, direccionId: null };
  }
  if (typeof modo !== 'string') return null;
  const coincidencia = /^dir:([1-9]\d*)$/.exec(modo);
  if (!coincidencia) return null;
  const direccionId = Number(coincidencia[1]);
  return Number.isSafeInteger(direccionId) ? { tipo: 'dir', direccionId } : null;
}

/** Milisegundos de un instante (número, cadena numérica o Date); null si no es válido. */
function instanteEnMs(valor) {
  return aNumeroFinito(valor instanceof Date ? valor.getTime() : valor);
}

/** Id positivo entero de una dirección; null si falta o no es representable con seguridad. */
function idDireccion(valor) {
  if (typeof valor === 'string' && !/^[1-9]\d*$/.test(valor)) return null;
  const numero = typeof valor === 'number' ? valor : Number(valor);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

/** Motivo estable del estado pendiente. */
function motivoPendiente(valor, predeterminado) {
  return typeof valor === 'string' && valor.trim() !== '' ? valor.trim() : predeterminado;
}

/** Etiqueta de una dirección: su alias; si no tiene, su etiqueta; si no, 'Dirección guardada'. */
function etiquetaDireccion(direccion) {
  for (const valor of [direccion.alias, direccion.etiqueta]) {
    if (typeof valor === 'string' && valor.trim() !== '') return valor.trim();
  }
  return ETIQUETA_DIRECCION_SIN_ALIAS;
}

/** Crea el único estado de Origen_Cliente sin coordenadas. */
function origenPendiente(motivo) {
  return {
    estado: 'pendiente',
    fuente: null,
    etiqueta: ETIQUETA_ORIGEN_PENDIENTE,
    motivo,
  };
}

/** Origen_Cliente en una dirección elegida con id y coordenadas ya validados. */
function origenDeDireccion(direccion, direccionId, coordenadas) {
  return {
    estado: 'confirmada',
    fuente: 'direccion',
    etiqueta: etiquetaDireccion(direccion),
    direccionId,
    lat: coordenadas.lat,
    lng: coordenadas.lng,
    precisionM: null,
    motivo: null,
  };
}

// ── DISTANCIAS ─────────────────────────────

/**
 * Indica si (lat, lng) es una coordenada válida: dos números finitos con la latitud en
 * [−90, 90] y la longitud en [−180, 180]. No convierte cadenas ni otros tipos.
 * @param {unknown} lat
 * @param {unknown} lng
 * @returns {boolean}
 * @example coordenadaValida(25.6714, -100.309) // true
 * @example coordenadaValida(91, 0) // false
 */
export function coordenadaValida(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * Crea el estado efímero del flujo manual. El punto colocado nunca es un Origen_Cliente: solo
 * `confirmar()` puede devolver una copia válida para que el adaptador la persista y active.
 * Cancelar o cerrar son operaciones equivalentes y eliminan todo el borrador.
 * @returns {{
 *   estado: () => { activo: boolean, punto: { lat: number, lng: number } | null },
 *   iniciar: () => object,
 *   colocar: (punto: { lat?: number, lng?: number }) => boolean,
 *   reubicar: () => boolean,
 *   confirmar: () => { lat: number, lng: number } | null,
 *   cancelar: () => boolean,
 *   cerrar: () => boolean
 * }}
 */
export function crearFlujoBorradorManual() {
  let activo = false;
  let punto = null;

  const estado = () => ({ activo, punto: punto ? { ...punto } : null });
  const descartar = () => {
    const habiaFlujo = activo || punto !== null;
    activo = false;
    punto = null;
    return habiaFlujo;
  };

  return Object.freeze({
    estado,
    iniciar() {
      activo = true;
      punto = null;
      return estado();
    },
    colocar(nuevoPunto) {
      if (!activo || !coordenadaValida(nuevoPunto?.lat, nuevoPunto?.lng)) return false;
      punto = { lat: nuevoPunto.lat, lng: nuevoPunto.lng };
      return true;
    },
    reubicar() {
      if (!activo) return false;
      punto = null;
      return true;
    },
    confirmar() {
      if (!activo || !punto || !coordenadaValida(punto.lat, punto.lng)) return null;
      const confirmado = { ...punto };
      descartar();
      return confirmado;
    },
    cancelar: descartar,
    cerrar: descartar,
  });
}

/**
 * Distancia en km entre dos puntos por la fórmula de Haversine con RADIO_TIERRA_KM (6371 km).
 * Es simétrica, vale 0 para un mismo punto y está acotada por π × 6371 (antípodas).
 * @param {number} lat1 Latitud del primer punto, en grados.
 * @param {number} lng1 Longitud del primer punto, en grados.
 * @param {number} lat2 Latitud del segundo punto, en grados.
 * @param {number} lng2 Longitud del segundo punto, en grados.
 * @returns {number} Distancia exacta en km, sin redondear (para cobrar y mostrar usa kmFacturable).
 * @throws {RangeError} Si alguna coordenada no es un número finito o sale de rango.
 * @example calcularDistanciaKm(19.4326, -99.1332, 25.6714, -100.309) // ≈ 704.1 (CDMX Zócalo ↔ Monterrey)
 */
export function calcularDistanciaKm(lat1, lng1, lat2, lng2) {
  if (!coordenadaValida(lat1, lng1) || !coordenadaValida(lat2, lng2)) {
    throw new RangeError(
      `calcularDistanciaKm: coordenadas inválidas (${describirValor(lat1)}, ${describirValor(lng1)}) → `
        + `(${describirValor(lat2)}, ${describirValor(lng2)})`,
    );
  }
  const medioDeltaLat = ((lat2 - lat1) * GRADOS_A_RADIANES) / 2;
  const medioDeltaLng = ((lng2 - lng1) * GRADOS_A_RADIANES) / 2;
  const h = Math.sin(medioDeltaLat) ** 2
    + Math.cos(lat1 * GRADOS_A_RADIANES) * Math.cos(lat2 * GRADOS_A_RADIANES) * Math.sin(medioDeltaLng) ** 2;
  // Cerca de las antípodas el redondeo binario puede dejar h apenas por encima de 1.
  const hAcotado = Math.min(1, Math.max(0, h));
  return RADIO_TIERRA_KM * (2 * Math.atan2(Math.sqrt(hAcotado), Math.sqrt(1 - hAcotado)));
}

/**
 * Km_Facturable: la distancia redondeada a 1 decimal (Math.round(km × 10) / 10).
 * Es la distancia que se cobra y se muestra (design.md, D12).
 * @param {number} km Distancia en km, ≥ 0.
 * @returns {number}
 * @throws {RangeError} Si km es negativo o no es un número finito.
 * @example kmFacturable(8.6064) // 8.6
 */
export function kmFacturable(km) {
  if (!Number.isFinite(km) || km < 0) {
    throw new RangeError(`kmFacturable: distancia inválida (${describirValor(km)}); se espera un número finito ≥ 0`);
  }
  const redondeado = Math.round(km * 10) / 10;
  return redondeado === 0 ? 0 : redondeado;
}

// ── TARIFAS DE ENVÍO ───────────────────────

/**
 * Cotiza el envío de una Modalidad para una distancia. Los importes se calculan en centavos
 * enteros sobre el Km_Facturable y se devuelven con redondearMoneda:
 * - auxilio_vial_express: max(200, 150 + 15 × Km_Facturable), con ETA de 20 a 35 min;
 * - envio_directo: 80 + 8 × max(0, Km_Facturable − 5), sin ETA;
 * - recoger_tienda: 0.
 * @param {string} modalidad Una de MODALIDADES.
 * @param {number} distanciaKm Distancia exacta en km (≥ 0).
 * @returns {TarifaEnvio}
 * @throws {RangeError} Si la Modalidad es desconocida o la distancia es negativa o no finita.
 * @example calcularTarifaEnvio('envio_directo', 8.6).costo // 108.8
 * @example calcularTarifaEnvio('auxilio_vial_express', 0).desglose.minimoAplicado // true
 */
export function calcularTarifaEnvio(modalidad, distanciaKm) {
  if (typeof modalidad !== 'string' || !Object.prototype.hasOwnProperty.call(TARIFAS, modalidad)) {
    throw new RangeError(`calcularTarifaEnvio: Modalidad desconocida (${describirValor(modalidad)})`);
  }
  const tarifa = TARIFAS[modalidad];
  const km = kmFacturable(distanciaKm);
  // Décimas de km enteras: evitan restas binarias como 8.6 − 5 = 3.5999999999999996.
  const decimasCobradas = Math.max(0, Math.round(km * 10) - Math.round(tarifa.kmIncluidos * 10));
  const centavosCalculados = aCentavos(tarifa.base) + Math.round((aCentavos(tarifa.porKm) * decimasCobradas) / 10);
  const centavosMinimos = aCentavos(tarifa.minimo);
  return {
    modalidad,
    kmFacturable: km,
    costo: deCentavos(Math.max(centavosMinimos, centavosCalculados)),
    etaMin: tarifa.etaMin,
    etaMax: tarifa.etaMax,
    desglose: {
      base: tarifa.base,
      porKm: tarifa.porKm,
      kmCobrados: decimasCobradas / 10,
      minimoAplicado: centavosMinimos > centavosCalculados,
    },
  };
}

// ── ORIGEN DEL CLIENTE ─────────────────────

/**
 * Resuelve el Origen_Cliente sin efectos secundarios.
 * Solo admite `pendiente`, `gps`, `dir`/`dir:{id}` y `manual`. Una fuente
 * ausente, inválida, vencida, no elegida o no confirmada siempre produce el
 * estado pendiente, que carece estructuralmente de `lat` y `lng`.
 *
 * Las direcciones pueden venir como filas de direcciones_clientes
 * (`id`, `alias`, `latitud`, `longitud`) o normalizadas (`id`, `alias`, `lat`,
 * `lng`, `etiqueta`). Un modo `dir:{id}` exige que el id coincida con la fila
 * recibida; no se consulta ni acepta una dirección activa alternativa.
 *
 * @param {object} [opciones]
 * @param {'pendiente' | 'gps' | 'dir' | `dir:${number}` | 'manual'} [opciones.modo]
 * @param {{ lat?: number, lng?: number, timestamp?: number, precisionM?: number, motivo?: string } | null} [opciones.gps]
 * @param {object | null} [opciones.direccionSeleccionada]
 * @param {{ lat?: number, lng?: number, confirmed?: boolean, confirmadoEn?: number } | null} [opciones.puntoManual]
 * @param {number | Date} [opciones.ahora]
 * @returns {OrigenCliente}
 */
export function resolverOrigen({ modo, gps, direccionSeleccionada, puntoManual, ahora } = {}) {
  const modoInterpretado = interpretarModoOrigen(modo);
  if (!modoInterpretado) {
    return origenPendiente(modo === undefined || modo === null ? 'modo_ausente' : 'modo_invalido');
  }

  if (modoInterpretado.tipo === 'pendiente') return origenPendiente('ubicacion_pendiente');

  if (modoInterpretado.tipo === 'dir') {
    const coordenadas = leerCoordenadas(direccionSeleccionada);
    const direccionId = idDireccion(direccionSeleccionada?.id);
    const coincideConSeleccion = modoInterpretado.direccionId === null
      || modoInterpretado.direccionId === direccionId;
    if (!coordenadas || direccionId === null || !coincideConSeleccion) {
      return origenPendiente(coincideConSeleccion ? 'direccion_sin_coordenadas' : 'direccion_no_elegida');
    }
    return origenDeDireccion(direccionSeleccionada, direccionId, coordenadas);
  }

  if (modoInterpretado.tipo === 'manual') {
    const coordenadas = leerCoordenadas(puntoManual);
    const confirmadoEn = instanteEnMs(puntoManual?.confirmadoEn ?? ahora);
    if (puntoManual?.confirmed !== true || !coordenadas || confirmadoEn === null) {
      return origenPendiente(puntoManual?.confirmed === true ? 'ubicacion_manual_invalida' : 'ubicacion_manual_no_confirmada');
    }
    return {
      estado: 'confirmada',
      fuente: 'manual',
      etiqueta: ETIQUETA_ORIGEN_MANUAL,
      lat: coordenadas.lat,
      lng: coordenadas.lng,
      precisionM: null,
      confirmadoEn,
      motivo: null,
    };
  }

  const coordenadasGps = leerCoordenadas(gps);
  const instante = instanteEnMs(ahora);
  const marcaGps = coordenadasGps ? instanteEnMs(gps.timestamp) : null;
  const edadGps = instante !== null && marcaGps !== null ? instante - marcaGps : null;
  if (coordenadasGps && edadGps !== null && edadGps >= 0 && edadGps <= MAX_EDAD_GPS_MS) {
    const precisionM = Number.isFinite(gps.precisionM) && gps.precisionM >= 0 ? gps.precisionM : null;
    return {
      estado: 'confirmada',
      fuente: 'gps',
      etiqueta: ETIQUETA_ORIGEN_GPS,
      lat: coordenadasGps.lat,
      lng: coordenadasGps.lng,
      precisionM,
      timestamp: marcaGps,
      motivo: null,
    };
  }
  return origenPendiente(motivoPendiente(gps?.motivo, edadGps !== null && edadGps > MAX_EDAD_GPS_MS ? 'gps_vencido' : 'gps_no_disponible'));
}

// ── CASCADA ENTRE SUCURSALES ───────────────

/**
 * Cruza las filas de productos con su Sucursal por refaccionaria_id y calcula Clave_Parte,
 * Stock_Efectivo y Precio_Efectivo (Req. 9.1). Descarta las filas con activo = false; si la
 * lista tiene Sucursales activas, descarta también las filas cuya refaccionaria_id no está en
 * ella (Req. 9.6). Con la lista vacía (modo degradado) conserva las filas activas con sucursal null.
 * Acepta Sucursales como filas de refaccionarias o normalizadas; los ids numéricos y textuales coinciden.
 * @param {Array<object>} filas Filas de productos.
 * @param {Array<object>} sucursales Sucursales activas; cualquier otro valor cuenta como lista vacía.
 * @returns {FilaCruzada[]} En el orden de entrada; las filas originales no se copian ni se modifican.
 * @example cruzarProductosConSucursales([{ id: 7, refaccionaria_id: 2, numero_parte: 'bal-001-cer', stock: 4, precio: 680 }],
 *   [{ id: 2, nombre_comercial: 'Refaccionaria Express del Norte', latitud: 25.7485, longitud: -100.3015 }])[0].clave
 * // 'BAL-001-CER'
 */
export function cruzarProductosConSucursales(filas, sucursales) {
  return cruzarConIndice(filas, indexarSucursales(sucursales));
}

/**
 * Resuelve la Oferta de una Clave_Parte con enrutamiento en cascada (Req. 9.2, 9.4, 9.5 y 10.2 a 10.4).
 * Para una entrega, solo calcula distancia, tarifa, ETA y total cuando recibe un Origen_Cliente
 * confirmado. Con origen pendiente conserva una candidata en stock elegida de forma determinista
 * por id, sin afirmar cercanía ni menor total entregado. Recoger no calcula distancia, cuesta cero
 * y conserva un total igual al precio del producto.
 * @param {FilaCruzada[]} filasDeUnaParte Filas cruzadas (cruzarProductosConSucursales) de una misma Clave_Parte.
 * @param {OrigenCliente | null} origen Origen_Cliente resuelto explícitamente.
 * @param {'barato' | 'rapida' | 'recoger'} estrategia
 * @returns {Oferta | null} null si no hay filas.
 * @throws {RangeError} Si la Estrategia es desconocida.
 */
export function resolverOfertaEnCascada(filasDeUnaParte, origen, estrategia) {
  const modalidad = modalidadDeEstrategia(estrategia);
  const coordenadasOrigen = origen?.estado === 'confirmada' ? leerCoordenadas(origen) : null;
  const evaluadas = (Array.isArray(filasDeUnaParte) ? filasDeUnaParte : [])
    .filter((cruzada) => cruzada && typeof cruzada === 'object' && cruzada.fila && typeof cruzada.fila === 'object')
    .map((cruzada) => evaluarFila(cruzada, coordenadasOrigen, modalidad));
  if (evaluadas.length === 0) return null;

  const porCercania = [...evaluadas].sort(compararPorCercania);
  const masCercana = porCercania[0];
  const candidatas = evaluadas.filter((evaluada) => evaluada.stock > 0);
  const agotada = candidatas.length === 0;
  const elegida = agotada
    ? masCercana
    : candidatas.reduce((mejor, evaluada) => (compararPorEstrategia(evaluada, mejor, estrategia) < 0 ? evaluada : mejor));
  const cascada = !agotada
    && masCercana.stock <= 0
    && claveId(masCercana.refaccionariaId) !== claveId(elegida.refaccionariaId);

  const idsConStock = new Set(candidatas.map((candidata) => claveId(candidata.refaccionariaId)));
  const idsListados = new Set();
  const sucursalesSinStock = [];
  for (const evaluada of porCercania) {
    if (!(claveKm(evaluada) < claveKm(elegida))) break;
    const id = claveId(evaluada.refaccionariaId);
    if (!evaluada.conSucursal || idsConStock.has(id) || idsListados.has(id)) continue;
    idsListados.add(id);
    sucursalesSinStock.push({ id: evaluada.refaccionariaId, nombre: evaluada.sucursalNombre });
  }
  return aOferta(elegida, { agotada, cascada, sucursalesSinStock, degradado: false });
}

/**
 * Copia ordenada de las Ofertas (no muta la entrada). Primero las que tienen stock, según la
 * Estrategia: rapida (Km_Facturable, total, id de producto), barato (total, Km_Facturable, id) o
 * recoger (precio, Km_Facturable, id); al final las agotadas, por Km_Facturable e id de producto.
 * Una distancia o un total desconocidos ordenan como Infinity (Req. 9.4 y 10.6).
 * @param {Oferta[]} ofertas
 * @param {'barato' | 'rapida' | 'recoger'} estrategia
 * @returns {Oferta[]}
 * @throws {RangeError} Si la Estrategia es desconocida.
 */
export function ordenarOfertas(ofertas, estrategia) {
  modalidadDeEstrategia(estrategia);
  return (Array.isArray(ofertas) ? ofertas : [])
    .filter((oferta) => oferta && typeof oferta === 'object')
    .sort((a, b) => compararOfertas(a, b, estrategia));
}

/**
 * Catálogo de Ofertas: exactamente una por Clave_Parte (Req. 9.3), resuelta en cascada con
 * resolverOfertaEnCascada y ordenada con ordenarOfertas.
 * Sin Sucursales activas (lista vacía o que no pudo cargarse) entra en modo degradado (Req. 9.7):
 * por Clave_Parte, la fila con stock de menor Precio_Efectivo (o la de menor precio marcada agotada),
 * con distanciaKm y costoEnvio en null y degradado = true.
 * Las filas sin Clave_Parte (numero_parte y sku vacíos) no se agrupan: cada una es su propia Oferta.
 * @param {Array<object>} filas Filas de productos (de la base o MOCK).
 * @param {Array<object>} sucursales Sucursales activas (filas de refaccionarias o normalizadas).
 * @param {{ lat: number, lng: number } | null} origen Origen_Cliente (salida de resolverOrigen).
 * @param {'barato' | 'rapida' | 'recoger'} estrategia
 * @param {{ refaccionariaId?: number | string | null }} [opciones] refaccionariaId limita las Ofertas
 *   a esa Sucursal antes de resolver ("Ver sus piezas", Req. 9.8).
 * @returns {Oferta[]}
 * @throws {RangeError} Si la Estrategia es desconocida.
 */
export function construirCatalogoOfertas(filas, sucursales, origen, estrategia, { refaccionariaId = null } = {}) {
  modalidadDeEstrategia(estrategia);
  const indice = indexarSucursales(sucursales);
  const degradado = indice.size === 0;
  const idBuscado = refaccionariaId === null || refaccionariaId === undefined ? null : claveId(refaccionariaId);

  const grupos = new Map();
  for (const cruzada of cruzarConIndice(filas, indice)) {
    if (idBuscado !== null && claveId(cruzada.refaccionariaId) !== idBuscado) continue;
    const claveGrupo = cruzada.clave || PREFIJO_GRUPO_SIN_CLAVE + claveId(cruzada.productoId);
    const grupo = grupos.get(claveGrupo);
    if (grupo) grupo.push(cruzada);
    else grupos.set(claveGrupo, [cruzada]);
  }

  const ofertas = [];
  for (const grupo of grupos.values()) {
    ofertas.push(degradado ? resolverOfertaDegradada(grupo, estrategia) : resolverOfertaEnCascada(grupo, origen, estrategia));
  }
  return ordenarOfertas(ofertas, estrategia);
}

// ══════════════════════════════════════════
//   ECOSISTEMA (tarea 4.1)
//   Ubicaciones del mapa y del Directorio, reseñas, cotizaciones de servicio,
//   rutas en línea recta y registro de negocios
// ══════════════════════════════════════════

// ── CONSTANTES DEL ECOSISTEMA ──────────────

/**
 * Valores de la columna `tipo` de establecimientos_servicio que admite el ecosistema
 * (y el registro de negocios): taller mecánico, eléctrico automotriz, vulcanizadora y grúa.
 */
export const TIPOS_ESTABLECIMIENTO = Object.freeze(['taller_mecanico', 'electrico_automotriz', 'vulcanizadora', 'grua']);

/** Giro de cada tipo de Establecimiento: los talleres mecánicos y eléctricos comparten el giro 'taller'. */
const GIRO_POR_TIPO = Object.freeze({
  taller_mecanico: 'taller',
  electrico_automotriz: 'taller',
  vulcanizadora: 'vulcanizadora',
  grua: 'grua',
});
const GIRO_REFACCIONARIA = 'refaccionaria';
const GIRO_OTRO = 'otro';
const ENTIDAD_ESTABLECIMIENTO = 'establecimiento';
const FILTRO_TODOS_LOS_GIROS = 'todos';
const ESTRELLAS_MINIMAS = 1;
const ESTRELLAS_MAXIMAS = 5;
const DIGITOS_TELEFONO = 10;

/** Longitudes máximas del registro de negocios (los maxlength del formulario deben coincidir). */
const LIMITES_REGISTRO_NEGOCIO = Object.freeze({ nombre: 120, direccion: 250, especialidades: 300, horario: 120 });

/** Mensaje de cada campo del registro de negocios que no pasa la validación (texto plano). */
const MENSAJES_REGISTRO_NEGOCIO = Object.freeze({
  nombre: `Escribe el nombre del negocio (de 1 a ${LIMITES_REGISTRO_NEGOCIO.nombre} caracteres).`,
  tipo: 'Elige el tipo de negocio: taller mecánico, eléctrico automotriz, vulcanizadora o grúa.',
  direccion: `Escribe la dirección del negocio (de 1 a ${LIMITES_REGISTRO_NEGOCIO.direccion} caracteres).`,
  telefono: `El teléfono debe tener ${DIGITOS_TELEFONO} dígitos (sin contar espacios, guiones ni paréntesis).`,
  ubicacion: 'Fija la ubicación del negocio con tu GPS o eligiendo un punto en el mapa.',
  tarifaBase: 'La tarifa base debe ser un número mayor o igual a 0.',
  costoPorKm: 'El costo por km debe ser un número mayor o igual a 0.',
  especialidades: `Las especialidades admiten hasta ${LIMITES_REGISTRO_NEGOCIO.especialidades} caracteres.`,
  horario: `El horario admite hasta ${LIMITES_REGISTRO_NEGOCIO.horario} caracteres.`,
});

// ── TIPOS DEL ECOSISTEMA ───────────────────

/**
 * Sucursal normalizada para el mapa y el Directorio (salida de normalizarSucursal).
 * Los textos salen recortados y sin escapar: el escape lo hace quien renderiza.
 * @typedef {object} UbicacionSucursal
 * @property {'refaccionaria'} entidad
 * @property {'refaccionaria'} giro
 * @property {number | string | null} id
 * @property {string} nombre nombre_comercial ('' si falta).
 * @property {number | null} lat null (junto con lng) si la Sucursal no tiene coordenadas válidas.
 * @property {number | null} lng
 * @property {string | null} horario horario_atencion.
 * @property {boolean} abierto24h
 * @property {false} movil Las refaccionarias nunca cuentan como servicio móvil.
 * @property {number} calificacion calificacion_promedio acotada a [0, 5].
 * @property {number} totalResenas total_resenas como entero ≥ 0.
 * @property {string | null} telefono Tal como está en la base; para el enlace usa telefonoParaEnlace.
 * @property {string | null} direccion direccion_base.
 * @property {boolean} visible false si la Sucursal está inactiva (activa = false).
 */

/**
 * Establecimiento normalizado para el mapa, el Directorio y el Panel_Auxilio
 * (salida de normalizarEstablecimiento). Textos recortados y sin escapar.
 * @typedef {object} UbicacionEstablecimiento
 * @property {'establecimiento'} entidad
 * @property {'taller' | 'vulcanizadora' | 'grua' | 'otro'} giro
 * @property {string} tipo Columna tipo sin espacios en los extremos y en minúsculas ('' si falta).
 * @property {number | string | null} id
 * @property {string} nombre
 * @property {string | null} especialidades
 * @property {number | null} lat
 * @property {number | null} lng
 * @property {string | null} horario horario_atencion.
 * @property {boolean} abierto24h
 * @property {boolean} movil servicio_a_domicilio_auxilio: va hasta donde está el vehículo.
 * @property {boolean} recibePiezas recibe_piezas_autotech.
 * @property {number} tarifaBase tarifa_base_servicio (banderazo o diagnóstico), ≥ 0.
 * @property {number} costoPorKm costo_por_km, ≥ 0.
 * @property {number} calificacion
 * @property {number} totalResenas
 * @property {string | null} telefono
 * @property {string | null} direccion
 * @property {boolean} visible Establecimiento_Visible: activo !== false y verificado !== false.
 */

/**
 * Cotización de un Servicio_Adicional (importes en MXN con 2 decimales).
 * @typedef {object} CotizacionServicio
 * @property {number} banderazo tarifa_base_servicio.
 * @property {number} kmFacturable Km_Facturable (1 decimal).
 * @property {number} costoPorKm costo_por_km.
 * @property {number} costoKm Costo por distancia: Km_Facturable × costoPorKm.
 * @property {number} total banderazo + costoKm.
 */

// ── UTILIDADES INTERNAS DEL ECOSISTEMA ─────

/** El valor si es un objeto; si no, un objeto vacío (todas las columnas cuentan como ausentes). */
function comoObjeto(valor) {
  return valor && typeof valor === 'object' ? valor : {};
}

/** Texto sin espacios en los extremos; '' si el valor es null o undefined. */
function textoRecortado(valor) {
  return valor === null || valor === undefined ? '' : String(valor).trim();
}

/** Texto opcional de la base: recortado, o null si falta o queda vacío. */
function textoOpcional(valor) {
  const texto = textoRecortado(valor);
  return texto === '' ? null : texto;
}

/** Bandera booleana: solo true cuenta como verdadero (null, ausente o cualquier otro valor → false). */
function esVerdadero(valor) {
  return valor === true;
}

/** Tarifa de la base para mostrar: número finito ≥ 0; 0 si falta, es negativa o no es numérica. */
function tarifaNormalizada(valor) {
  const numero = aNumeroFinito(valor);
  return numero !== null && numero > 0 ? numero : 0;
}

/** calificacion_promedio acotada a [0, 5]; 0 si falta o no es numérica. */
function calificacionNormalizada(valor) {
  const numero = aNumeroFinito(valor);
  return numero !== null && numero > 0 ? Math.min(ESTRELLAS_MAXIMAS, numero) : 0;
}

/** total_resenas como entero ≥ 0; 0 si falta o no es numérico. */
function totalResenasNormalizado(valor) {
  const numero = aNumeroFinito(valor);
  return numero !== null && numero >= 1 ? Math.floor(numero) : 0;
}

/** { lat, lng } de una fila (latitud/longitud) o de una ubicación ya normalizada; ambos null si no son válidas. */
function coordenadasNormalizadas(datos) {
  const coordenadas = leerCoordenadas(datos);
  return coordenadas ? { lat: coordenadas.lat, lng: coordenadas.lng } : { lat: null, lng: null };
}

/** Indica si una ubicación normalizada es una Sucursal (nunca cuenta como servicio móvil). */
function esUbicacionRefaccionaria(ubicacion) {
  return ubicacion.entidad === GIRO_REFACCIONARIA || ubicacion.giro === GIRO_REFACCIONARIA;
}

/** Convierte −0 en 0 y deja igual cualquier otro número. */
function sinCeroNegativo(numero) {
  return numero === 0 ? 0 : numero;
}

/**
 * Tarifa de un Establecimiento para cotizar: ausente (null o undefined) cuenta como 0; un valor
 * presente debe ser un número finito ≥ 0 (también como cadena numérica).
 * @param {unknown} valor
 * @param {string} columna Nombre de la columna, para el mensaje de error.
 * @returns {number}
 * @throws {RangeError} Si la tarifa es negativa o no numérica.
 */
function tarifaParaCotizar(valor, columna) {
  if (valor === null || valor === undefined) return 0;
  const numero = aNumeroFinito(valor);
  if (numero === null || numero < 0) {
    throw new RangeError(`cotizarServicio: ${columna} inválida (${describirValor(valor)}); se espera un número finito ≥ 0`);
  }
  return numero;
}

// ── UBICACIONES DEL ECOSISTEMA ─────────────

/**
 * Giro visual de un tipo de Establecimiento (marcadores y filtros del mapa, Req. 11.6):
 * taller_mecanico y electrico_automotriz → 'taller'; vulcanizadora → 'vulcanizadora';
 * grua → 'grua'; cualquier otro valor → 'otro'. Ignora espacios en los extremos y mayúsculas.
 * Las Sucursales tienen siempre el giro 'refaccionaria' (normalizarSucursal); esta función no lo devuelve.
 * @param {unknown} tipo Columna tipo de establecimientos_servicio.
 * @returns {'taller' | 'vulcanizadora' | 'grua' | 'otro'}
 * @example clasificarGiro('electrico_automotriz') // 'taller'
 * @example clasificarGiro('refaccionaria') // 'otro'
 */
export function clasificarGiro(tipo) {
  const clave = typeof tipo === 'string' ? tipo.trim().toLowerCase() : '';
  return Object.prototype.hasOwnProperty.call(GIRO_POR_TIPO, clave) ? GIRO_POR_TIPO[clave] : GIRO_OTRO;
}

/**
 * Normaliza una fila de `refaccionarias` para el mapa y el Directorio. Usa las columnas en vivo
 * id, nombre_comercial, latitud, longitud, horario_atencion, abierto_24h, calificacion_promedio,
 * total_resenas, telefono, direccion_base y activa, y tolera columnas ausentes (horario null,
 * banderas false, números 0). Una Sucursal normalizada se puede volver a normalizar sin cambios
 * y la aceptan las funciones del motor (construirCatalogoOfertas).
 * @param {object | null | undefined} fila Fila de refaccionarias (o una Sucursal ya normalizada).
 * @returns {UbicacionSucursal} Textos recortados y sin escapar; movil siempre false.
 * @example normalizarSucursal({ id: 2, nombre_comercial: 'Refaccionaria Express del Norte', latitud: 25.7485,
 *   longitud: -100.3015, abierto_24h: true, calificacion_promedio: 4.9, total_resenas: 38, activa: true }).abierto24h
 * // true
 */
export function normalizarSucursal(fila) {
  const datos = comoObjeto(fila);
  return {
    entidad: GIRO_REFACCIONARIA,
    giro: GIRO_REFACCIONARIA,
    id: datos.id ?? null,
    nombre: textoRecortado(datos.nombre_comercial ?? datos.nombre),
    ...coordenadasNormalizadas(datos),
    horario: textoOpcional(datos.horario_atencion ?? datos.horario),
    abierto24h: esVerdadero(datos.abierto_24h ?? datos.abierto24h),
    movil: false,
    calificacion: calificacionNormalizada(datos.calificacion_promedio ?? datos.calificacion),
    totalResenas: totalResenasNormalizado(datos.total_resenas ?? datos.totalResenas),
    telefono: textoOpcional(datos.telefono),
    direccion: textoOpcional(datos.direccion_base ?? datos.direccion),
    visible: datos.activa !== false && datos.visible !== false,
  };
}

/**
 * Normaliza una fila de `establecimientos_servicio` para el mapa, el Directorio y el Panel_Auxilio.
 * Usa las columnas en vivo tipo, nombre, especialidades, direccion, latitud, longitud, telefono,
 * horario_atencion, abierto_24h, servicio_a_domicilio_auxilio, recibe_piezas_autotech,
 * tarifa_base_servicio, costo_por_km, calificacion_promedio, total_resenas, activo y, cuando exista
 * (Migracion_Fase4), verificado. Tolera columnas ausentes (horario null, banderas false, números 0).
 * visible = activo !== false && verificado !== false (Establecimiento_Visible, Req. 12.9): sin la
 * columna verificado, solo cuenta activo. Un Establecimiento normalizado se puede volver a normalizar sin cambios.
 * @param {object | null | undefined} fila Fila de establecimientos_servicio (o un Establecimiento ya normalizado).
 * @returns {UbicacionEstablecimiento} Textos recortados y sin escapar.
 * @example normalizarEstablecimiento({ tipo: 'grua', nombre: 'Titán 24/7', tarifa_base_servicio: 450,
 *   costo_por_km: 22, activo: true, verificado: false }).visible // false
 */
export function normalizarEstablecimiento(fila) {
  const datos = comoObjeto(fila);
  const tipo = textoRecortado(datos.tipo).toLowerCase();
  return {
    entidad: ENTIDAD_ESTABLECIMIENTO,
    giro: clasificarGiro(tipo),
    tipo,
    id: datos.id ?? null,
    nombre: textoRecortado(datos.nombre),
    especialidades: textoOpcional(datos.especialidades),
    ...coordenadasNormalizadas(datos),
    horario: textoOpcional(datos.horario_atencion ?? datos.horario),
    abierto24h: esVerdadero(datos.abierto_24h ?? datos.abierto24h),
    movil: esVerdadero(datos.servicio_a_domicilio_auxilio ?? datos.movil),
    recibePiezas: esVerdadero(datos.recibe_piezas_autotech ?? datos.recibePiezas),
    tarifaBase: tarifaNormalizada(datos.tarifa_base_servicio ?? datos.tarifaBase),
    costoPorKm: tarifaNormalizada(datos.costo_por_km ?? datos.costoPorKm),
    calificacion: calificacionNormalizada(datos.calificacion_promedio ?? datos.calificacion),
    totalResenas: totalResenasNormalizado(datos.total_resenas ?? datos.totalResenas),
    telefono: textoOpcional(datos.telefono),
    direccion: textoOpcional(datos.direccion),
    visible: datos.activo !== false && datos.verificado !== false && datos.visible !== false,
  };
}

/**
 * Ubicaciones_Ecosistema que cumplen todos los filtros activos del mapa y del Directorio, en el
 * orden de entrada (Req. 12.7 a 12.9). Excluye siempre las que tienen visible = false (Sucursales
 * inactivas y Establecimientos inactivos o pendientes de verificación).
 * - giro: exacto ('refaccionaria', 'taller', 'vulcanizadora', 'grua'…) salvo 'todos' o null;
 * - solo24h: exige abierto24h;
 * - soloMovil: exige movil; las Sucursales nunca cuentan como servicio móvil.
 * Es idempotente. Con los filtros por defecto devuelve todas las visibles: su número es el N
 * de la insignia "+N Refaccionarias y Talleres en Vivo" (Req. 4.3).
 * @param {Array<UbicacionSucursal | UbicacionEstablecimiento>} ubicaciones Ubicaciones normalizadas;
 *   cualquier otro valor cuenta como lista vacía.
 * @param {{ giro?: string | null, solo24h?: boolean, soloMovil?: boolean }} [filtros]
 * @returns {Array<UbicacionSucursal | UbicacionEstablecimiento>} Lista nueva con los mismos objetos.
 * @example filtrarDirectorio(ubicaciones, { giro: 'taller', soloMovil: true }) // talleres con servicio móvil
 */
export function filtrarDirectorio(ubicaciones, filtros = {}) {
  const { giro = FILTRO_TODOS_LOS_GIROS, solo24h = false, soloMovil = false } = comoObjeto(filtros);
  const todosLosGiros = giro === null || giro === FILTRO_TODOS_LOS_GIROS;
  return (Array.isArray(ubicaciones) ? ubicaciones : []).filter((ubicacion) => {
    if (!ubicacion || typeof ubicacion !== 'object' || ubicacion.visible === false) return false;
    if (!todosLosGiros && ubicacion.giro !== giro) return false;
    if (solo24h && ubicacion.abierto24h !== true) return false;
    if (soloMovil && (ubicacion.movil !== true || esUbicacionRefaccionaria(ubicacion))) return false;
    return true;
  });
}

// ── RESEÑAS ────────────────────────────────

/**
 * Calificación de una reseña (Req. 13.3 y 13.4): un entero de 1 a 5, como número o como cadena
 * de dígitos (el value de los radios; se permiten espacios en los extremos). Los decimales
 * (también '4.0'), los valores fuera de rango, NaN, null, booleanos, objetos y textos no
 * numéricos devuelven null.
 * @param {unknown} valor
 * @returns {1 | 2 | 3 | 4 | 5 | null}
 * @example normalizarEstrellas('4') // 4
 * @example normalizarEstrellas(4.5) // null
 */
export function normalizarEstrellas(valor) {
  let numero = null;
  if (typeof valor === 'number') numero = valor;
  else if (typeof valor === 'string' && /^\s*\d+\s*$/.test(valor)) numero = Number(valor);
  return Number.isInteger(numero) && numero >= ESTRELLAS_MINIMAS && numero <= ESTRELLAS_MAXIMAS ? numero : null;
}

/**
 * Promedio y total que se muestran justo después de publicar una reseña, sin esperar a que la base
 * los recalcule (Req. 13.6): total' = total + 1 y promedio' = (promedio × total + estrellas) / total',
 * redondeado a 2 decimales. Con total = 0 el promedio es el de la reseña nueva.
 * Un promedio o un total ausentes o no numéricos cuentan como 0; el promedio se acota a [0, 5]
 * y el total a un entero ≥ 0. Acepta cadenas numéricas.
 * @param {number} promedio calificacion_promedio vigente.
 * @param {number} total total_resenas vigente.
 * @param {number | string} estrellas Calificación de la reseña nueva (ver normalizarEstrellas).
 * @returns {{ promedio: number, total: number }}
 * @throws {RangeError} Si las estrellas no son un entero de 1 a 5.
 * @example calcularPromedioOptimista(4.95, 42, 5) // { promedio: 4.95, total: 43 }
 */
export function calcularPromedioOptimista(promedio, total, estrellas) {
  const nuevas = normalizarEstrellas(estrellas);
  if (nuevas === null) {
    throw new RangeError(`calcularPromedioOptimista: estrellas inválidas (${describirValor(estrellas)}); se espera un entero de 1 a 5`);
  }
  const totalPrevio = totalResenasNormalizado(total);
  const totalNuevo = totalPrevio + 1;
  // Con totalPrevio = 0 el promedio previo no pesa, así que el resultado es la reseña nueva.
  const suma = calificacionNormalizada(promedio) * totalPrevio + nuevas;
  // redondearMoneda redondea a 2 decimales, la misma precisión que calificacion_promedio NUMERIC(3,2).
  return { promedio: redondearMoneda(suma / totalNuevo), total: totalNuevo };
}

// ── SERVICIOS Y RUTAS ──────────────────────

/**
 * Cotiza un Servicio_Adicional (grúa, diagnóstico móvil o desponchado móvil) de un Establecimiento
 * para una distancia (Req. 7.8, 15.2 y 15.4): total = tarifa_base_servicio + Km_Facturable × costo_por_km.
 * Los importes se calculan en centavos enteros (las tarifas se redondean antes al centavo, como su
 * columna NUMERIC(10,2)), así que banderazo + costoKm = total al centavo y el desglose
 * "Banderazo $X + Y km × $Z = $T" se puede verificar a mano.
 * Acepta la fila de establecimientos_servicio (tarifa_base_servicio, costo_por_km) o el Establecimiento
 * normalizado (tarifaBase, costoPorKm); una tarifa ausente cuenta como 0.
 * @param {object} establecimiento
 * @param {number} distanciaKm Distancia exacta en km (≥ 0), por ejemplo calcularRutaRecta(…).km.
 * @returns {CotizacionServicio}
 * @throws {RangeError} Si falta el Establecimiento, si una tarifa es negativa o no numérica, o si la
 *   distancia es negativa o no finita.
 * @example cotizarServicio({ tarifa_base_servicio: 450, costo_por_km: 22 }, 10.5)
 * // { banderazo: 450, kmFacturable: 10.5, costoPorKm: 22, costoKm: 231, total: 681 } (Titán 24/7)
 */
export function cotizarServicio(establecimiento, distanciaKm) {
  if (!establecimiento || typeof establecimiento !== 'object') {
    throw new RangeError(`cotizarServicio: se espera un Establecimiento (${describirValor(establecimiento)})`);
  }
  const banderazo = tarifaParaCotizar(establecimiento.tarifa_base_servicio ?? establecimiento.tarifaBase, 'tarifa_base_servicio');
  const porKm = tarifaParaCotizar(establecimiento.costo_por_km ?? establecimiento.costoPorKm, 'costo_por_km');
  const km = kmFacturable(distanciaKm);
  const centavosBanderazo = aCentavos(banderazo);
  const centavosPorKm = aCentavos(porKm);
  // Décimas de km enteras: costo por distancia = centavos por km × décimas / 10, redondeado al centavo.
  const centavosKm = Math.round((centavosPorKm * Math.round(km * 10)) / 10);
  return {
    banderazo: deCentavos(centavosBanderazo),
    kmFacturable: km,
    costoPorKm: deCentavos(centavosPorKm),
    costoKm: deCentavos(centavosKm),
    total: deCentavos(centavosBanderazo + centavosKm),
  };
}

/**
 * Ruta en línea recta entre dos puntos para la polilínea del mapa y la cotización de una grúa
 * (Req. 15.7). Es una aproximación: la ruta real por calles puede ser mayor.
 * Acepta puntos con lat/lng (Origen_Cliente, ubicaciones normalizadas) o con latitud/longitud (filas).
 * @param {{ lat?: number, lng?: number, latitud?: number, longitud?: number }} origen
 * @param {{ lat?: number, lng?: number, latitud?: number, longitud?: number }} destino
 * @returns {{ puntos: [[number, number], [number, number]], km: number, kmFacturable: number }}
 *   puntos en el formato [lat, lng] de Leaflet; km exacto (Haversine) y su Km_Facturable.
 * @throws {RangeError} Si el origen o el destino no tienen coordenadas válidas.
 * @example calcularRutaRecta({ lat: 25.6714, lng: -100.309 }, { lat: 25.6495, lng: -100.212 }).kmFacturable // 10
 */
export function calcularRutaRecta(origen, destino) {
  const desde = leerCoordenadas(origen);
  const hasta = leerCoordenadas(destino);
  if (!desde || !hasta) {
    throw new RangeError('calcularRutaRecta: el origen y el destino necesitan coordenadas válidas (lat/lng o latitud/longitud)');
  }
  const km = calcularDistanciaKm(desde.lat, desde.lng, hasta.lat, hasta.lng);
  return { puntos: [[desde.lat, desde.lng], [hasta.lat, hasta.lng]], km, kmFacturable: kmFacturable(km) };
}

// ── REGISTRO DE NEGOCIOS Y TELÉFONOS ───────

/**
 * Valida el formulario de registro de negocios (#registro-negocio-modal, Req. 14.4) y arma el
 * payload de establecimientos_servicio con los nombres de columna de la tabla.
 * Reglas: nombre de 1 a 120 caracteres; tipo de TIPOS_ESTABLECIMIENTO (sin distinguir mayúsculas);
 * dirección de 1 a 250; teléfono de 10 dígitos tras quitar espacios, guiones y paréntesis;
 * coordenadas válidas; tarifa base y costo por km numéricos, finitos y ≥ 0; especialidades
 * (hasta 300) y horario (hasta 120) opcionales. Los textos se miden y se guardan recortados; los
 * números aceptan cadenas numéricas (el value de los inputs).
 * El payload registra el negocio sin calificación previa (calificacion_promedio 0 y total_resenas 0,
 * Req. 14.5); el módulo logístico le agrega propietario_id y el estado pendiente de verificación
 * (verificado = false, o activo = false si esa columna no existe).
 * @param {object} datos { nombre, tipo, especialidades, direccion, telefono, horario, abierto24h,
 *   movil, recibePiezas, tarifaBase, costoPorKm, lat, lng }; las banderas solo cuentan si son true.
 * @returns {{ valido: boolean, errores: Object<string, string>, payload: object | null }}
 *   errores: una llave por campo que falla (nombre, tipo, direccion, telefono, ubicacion, tarifaBase,
 *   costoPorKm, especialidades, horario) con su mensaje en texto plano; payload null si no es válido.
 * @example validarRegistroNegocio({ nombre: 'Grúas del Valle', tipo: 'grua', direccion: 'Av. Juárez 100, Monterrey',
 *   telefono: '(81) 1555-0101', lat: '25.67', lng: '-100.31', tarifaBase: '380', costoPorKm: '20' }).payload.telefono
 * // '8115550101'
 */
export function validarRegistroNegocio(datos) {
  const entrada = comoObjeto(datos);
  const errores = {};

  const nombre = textoRecortado(entrada.nombre);
  if (nombre.length < 1 || nombre.length > LIMITES_REGISTRO_NEGOCIO.nombre) errores.nombre = MENSAJES_REGISTRO_NEGOCIO.nombre;

  const tipo = textoRecortado(entrada.tipo).toLowerCase();
  if (!TIPOS_ESTABLECIMIENTO.includes(tipo)) errores.tipo = MENSAJES_REGISTRO_NEGOCIO.tipo;

  const direccion = textoRecortado(entrada.direccion);
  if (direccion.length < 1 || direccion.length > LIMITES_REGISTRO_NEGOCIO.direccion) {
    errores.direccion = MENSAJES_REGISTRO_NEGOCIO.direccion;
  }

  const telefono = textoRecortado(entrada.telefono).replace(/[\s\-()]/g, '');
  if (telefono.length !== DIGITOS_TELEFONO || /[^0-9]/.test(telefono)) errores.telefono = MENSAJES_REGISTRO_NEGOCIO.telefono;

  const lat = aNumeroFinito(entrada.lat);
  const lng = aNumeroFinito(entrada.lng);
  if (lat === null || lng === null || !coordenadaValida(lat, lng)) errores.ubicacion = MENSAJES_REGISTRO_NEGOCIO.ubicacion;

  const tarifaBase = aNumeroFinito(entrada.tarifaBase);
  if (tarifaBase === null || tarifaBase < 0) errores.tarifaBase = MENSAJES_REGISTRO_NEGOCIO.tarifaBase;
  const costoPorKm = aNumeroFinito(entrada.costoPorKm);
  if (costoPorKm === null || costoPorKm < 0) errores.costoPorKm = MENSAJES_REGISTRO_NEGOCIO.costoPorKm;

  const especialidades = textoRecortado(entrada.especialidades);
  if (especialidades.length > LIMITES_REGISTRO_NEGOCIO.especialidades) {
    errores.especialidades = MENSAJES_REGISTRO_NEGOCIO.especialidades;
  }
  const horario = textoRecortado(entrada.horario);
  if (horario.length > LIMITES_REGISTRO_NEGOCIO.horario) errores.horario = MENSAJES_REGISTRO_NEGOCIO.horario;

  const valido = Object.keys(errores).length === 0;
  return {
    valido,
    errores,
    payload: valido
      ? {
        tipo,
        nombre,
        especialidades: especialidades || null,
        direccion,
        latitud: sinCeroNegativo(lat),
        longitud: sinCeroNegativo(lng),
        telefono,
        horario_atencion: horario || null,
        abierto_24h: esVerdadero(entrada.abierto24h),
        servicio_a_domicilio_auxilio: esVerdadero(entrada.movil),
        recibe_piezas_autotech: esVerdadero(entrada.recibePiezas),
        tarifa_base_servicio: sinCeroNegativo(tarifaBase),
        costo_por_km: sinCeroNegativo(costoPorKm),
        calificacion_promedio: 0,
        total_resenas: 0,
      }
      : null,
  };
}

/**
 * Teléfono para un enlace tel: del Directorio (Req. 20.6): solo sus dígitos ASCII, con un + inicial
 * cuando el teléfono empieza con + (formato internacional). Así ningún texto de la base puede
 * inyectar otra cosa en el href.
 * @param {unknown} telefono Texto o número de la base; cualquier otro tipo no produce enlace.
 * @returns {string | null} null si no hay ningún dígito.
 * @example telefonoParaEnlace('(81) 1555-0101') // '8115550101'
 * @example telefonoParaEnlace('+52 81 1555 0101') // '+528115550101'
 */
export function telefonoParaEnlace(telefono) {
  if (typeof telefono !== 'string' && typeof telefono !== 'number' && typeof telefono !== 'bigint') return null;
  const texto = String(telefono);
  const digitos = texto.replace(/[^0-9]/g, '');
  if (digitos === '') return null;
  return /^\s*\+/.test(texto) ? `+${digitos}` : digitos;
}

// ══════════════════════════════════════════
//   PEDIDOS Y COTIZACIONES (tarea 4.2)
//   Sub-órdenes multi-destino, resumen con IVA, payloads del checkout
//   y cotización del Modo Mecánico. Todo en centavos enteros.
// ══════════════════════════════════════════

/** Tasa de IVA aplicada a refacciones, envíos y servicios (16%). */
export const TASA_IVA = 0.16;

/** Modalidad de entrega de cada tipo de destino de un ítem del carrito. */
export const MODALIDAD_POR_DESTINO = Object.freeze({
  gps: 'auxilio_vial_express',
  direccion_guardada: 'envio_directo',
  taller: 'envio_directo',
  punto_mapa: 'envio_directo',
  recoger_tienda: 'recoger_tienda',
});

/**
 * Columnas que agrega la Migracion_Fase4 y que no existen hasta aplicarla. aPayloadBase las quita
 * para que el checkout funcione en modo degradado.
 */
export const COLUMNAS_MIGRACION = Object.freeze({
  pedidos: Object.freeze(['subtotal_servicios']),
  sub_ordenes_envio: Object.freeze(['tipo_suborden', 'refaccionaria_id', 'establecimiento_id', 'origen_lat', 'origen_lng']),
  pedido_items: Object.freeze(['tipo_item', 'establecimiento_id']),
});

/** Modalidad de entrega de cada tipo de Servicio_Adicional (sub-orden propia, costo_envio 0). */
const MODALIDAD_POR_SERVICIO = Object.freeze({
  grua: 'servicio_grua',
  diagnostico_movil: 'servicio_diagnostico_movil',
  vulcanizadora_movil: 'servicio_vulcanizadora_movil',
});

/** Prefijo del SKU sintético de cada tipo de servicio en pedido_items. */
const PREFIJO_SKU_SERVICIO = Object.freeze({
  grua: 'SRV-GRUA',
  diagnostico_movil: 'SRV-DIAG',
  vulcanizadora_movil: 'SRV-VULC',
});

/** Etiqueta legible de cada tipo de servicio para el nombre del pedido_item y la cotización. */
const ETIQUETA_SERVICIO = Object.freeze({
  grua: 'Servicio de grúa',
  diagnostico_movil: 'Diagnóstico mecánico móvil',
  vulcanizadora_movil: 'Desponchado móvil',
});

/** Equivalencia de destino_tipo/modalidad hacia los valores heredados aceptados por los CHECK antiguos. */
const DESTINO_TIPO_HEREDADO = Object.freeze({ taller: 'direccion_guardada', punto_mapa: 'gps' });

// ── UTILIDADES DE PEDIDOS ──────────────────

/** Cantidad del ítem como entero ≥ 1 (1 si falta o no es válida). */
function cantidadItem(item) {
  const numero = aNumeroFinito(item && item.cantidad);
  return numero !== null && numero >= 1 ? Math.floor(numero) : 1;
}

/** Precio unitario del ítem como número finito ≥ 0 (0 si falta). */
function precioItem(item) {
  const numero = aNumeroFinito(item && item.precio);
  return numero !== null && numero > 0 ? numero : 0;
}

/** Suma exacta (en centavos) de una lista de importes en pesos; devuelve pesos. */
function sumarPesos(importes) {
  let centavos = 0;
  for (const importe of importes) centavos += aCentavos(importe);
  return deCentavos(centavos);
}

/** Texto recortado de un valor; '' si es null o undefined. */
function textoPlano(valor) {
  return valor === null || valor === undefined ? '' : String(valor).trim();
}

// ── DESTINO PREDETERMINADO ─────────────────

/** Snapshot de destino para un Origen_Cliente confirmado; null si el contrato no es válido. */
function destinoDeOrigenConfirmado(origen) {
  if (!origen || origen.estado !== 'confirmada') return null;
  const coordenadas = leerCoordenadas(origen);
  if (!coordenadas) return null;
  const base = { lat: coordenadas.lat, lng: coordenadas.lng, etiqueta: textoPlano(origen.etiqueta) };
  if (origen.fuente === 'gps') return { tipo: 'gps', ...base };
  if (origen.fuente === 'direccion' && idDireccion(origen.direccionId) !== null) {
    return { tipo: 'direccion_guardada', direccionId: idDireccion(origen.direccionId), ...base };
  }
  if (origen.fuente === 'manual') return { tipo: 'punto_mapa', ...base };
  return null;
}

/**
 * Destino que recibe un ítem al agregarse al carrito. Recoger no requiere origen. Las demás
 * estrategias solo producen un snapshot cuando `origen` es un Origen_Cliente confirmado (GPS,
 * dirección elegida o punto manual confirmado); de lo contrario devuelven ubicación pendiente.
 * Nunca consulta ni acepta una dirección activa como respaldo.
 * @param {{ estrategia?: string, preferenciaRecoger?: boolean, origen?: OrigenCliente | null }} opciones
 * @returns {{ tipo: string, direccionId?: *, lat?: number, lng?: number, etiqueta?: string }}
 * @example resolverDestinoPredeterminado({ estrategia: 'rapida', origen: origenPendiente('gps_no_disponible') })
 * // { tipo: 'pendiente', etiqueta: 'Ubicación pendiente' }
 */
export function resolverDestinoPredeterminado({ estrategia, preferenciaRecoger, origen } = {}) {
  if (estrategia === ESTRATEGIAS.RECOGER || preferenciaRecoger === true) return { tipo: 'recoger_tienda' };
  return destinoDeOrigenConfirmado(origen)
    ?? { tipo: 'pendiente', etiqueta: ETIQUETA_ORIGEN_PENDIENTE };
}

/**
 * Completa únicamente los destinos ausentes al restaurar un carrito. Los snapshots existentes se
 * copian sin cambiar tipo, coordenadas, identidad ni procedencia; nunca se reinterpretan como el
 * origen activo actual.
 * @param {Array<object>} items Ítems restaurados desde almacenamiento local.
 * @param {object | null | undefined} destinoPredeterminado Snapshot explícito o pendiente.
 * @returns {Array<object>} Copia del carrito con todos los ítems provistos de destino.
 */
export function restaurarDestinosCarrito(items, destinoPredeterminado) {
  const predeterminado = destinoPredeterminado && typeof destinoPredeterminado === 'object'
    ? destinoPredeterminado
    : { tipo: 'pendiente', etiqueta: ETIQUETA_ORIGEN_PENDIENTE };
  return (Array.isArray(items) ? items : []).map((item) => {
    if (!item || typeof item !== 'object') return item;
    const destino = item.destino && typeof item.destino === 'object'
      ? item.destino
      : predeterminado;
    return { ...item, destino: { ...destino } };
  });
}

/**
 * Cambia todo el carrito a recogida o restaura los destinos exactos que tenía antes del cambio.
 * Un ítem que ya era de recogida y no tiene destino previo permanece así.
 * @param {Array<object>} items Ítems actuales del carrito.
 * @param {'tienda' | 'domicilio'} metodo Método elegido en checkout.
 * @returns {Array<object>} Copia del carrito tras aplicar el cambio.
 */
export function aplicarModalidadEntregaCarrito(items, metodo) {
  if (metodo !== 'tienda' && metodo !== 'domicilio') {
    throw new RangeError("aplicarModalidadEntregaCarrito: método inválido; se espera 'tienda' o 'domicilio'");
  }
  return (Array.isArray(items) ? items : []).map((item) => {
    if (!item || typeof item !== 'object') return item;
    const copia = { ...item };
    if (item.destino && typeof item.destino === 'object') copia.destino = { ...item.destino };
    if (item.destinoPrevio && typeof item.destinoPrevio === 'object') copia.destinoPrevio = { ...item.destinoPrevio };

    if (metodo === 'tienda') {
      if (copia.destino?.tipo !== 'recoger_tienda') {
        copia.destinoPrevio = copia.destino ?? { tipo: 'pendiente', etiqueta: ETIQUETA_ORIGEN_PENDIENTE };
        copia.destino = { tipo: 'recoger_tienda' };
      }
      return copia;
    }

    if (copia.destino?.tipo === 'recoger_tienda' && copia.destinoPrevio) {
      copia.destino = { ...copia.destinoPrevio };
      delete copia.destinoPrevio;
    }
    return copia;
  });
}

/**
 * Clave estable de un destino, para agrupar ítems en sub-órdenes (Req. 16.4):
 * 'pendiente' | 'gps' | 'dir:{id}' | 'taller:{id}' | 'punto:{lat},{lng}' | 'recoger'.
 * @param {{ tipo: string, direccionId?: *, establecimientoId?: *, lat?: number, lng?: number }} destino
 * @returns {string}
 * @example claveDestino({ tipo: 'direccion_guardada', direccionId: 7 }) // 'dir:7'
 */
export function claveDestino(destino) {
  const d = destino && typeof destino === 'object' ? destino : { tipo: 'pendiente' };
  switch (d.tipo) {
    case 'pendiente': return 'pendiente';
    case 'recoger_tienda': return 'recoger';
    case 'direccion_guardada': return `dir:${claveId(d.direccionId)}`;
    case 'taller': return `taller:${claveId(d.establecimientoId)}`;
    case 'punto_mapa': return `punto:${claveId(d.lat)},${claveId(d.lng)}`;
    default: return 'gps';
  }
}

// ── SUB-ÓRDENES ────────────────────────────

/** Coordenadas de destino de una Sub_Orden: GPS válido actual, Sucursal (recoger) o destino explícito. */
function coordenadasDestino(destino, sucursalCoord, coordenadasGps) {
  if (destino.tipo === 'gps') return leerCoordenadas(coordenadasGps);
  if (destino.tipo === 'recoger_tienda') return sucursalCoord ? { ...sucursalCoord } : null;
  return leerCoordenadas(destino);
}

/**
 * Agrupa los ítems del carrito en Sub_Ordenes, una por par (destino, refaccionaria de origen)
 * (Req. 16.4 y 16.6). El envío de cada Sub_Orden se cobra con la distancia de la Sucursal al destino,
 * así que agregar otro ítem al mismo par no cambia el costo de envío. recoger_tienda cuesta 0; un
 * destino gps sin coordenadas marca requiereGps y costoEnvio null; un destino o una Sucursal sin
 * coordenadas deja costoEnvio null con motivoBloqueo. La salida va ordenada por (refaccionariaId, clave).
 * @param {Array<object>} items Ítems del carrito con su destino asignado.
 * @param {{ sucursales?: Array<object>, coordenadasGps?: { lat: number, lng: number } | null }} contexto
 * @returns {Array<object>} Sub_Ordenes (ver el modelo de datos de design.md).
 */
export function agruparEnSubOrdenes(items, { sucursales = [], coordenadasGps = null } = {}) {
  const indice = indexarSucursales(sucursales);
  const grupos = new Map();

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue;
    const destino = item.destino && typeof item.destino === 'object'
      ? item.destino
      : { tipo: 'pendiente', etiqueta: ETIQUETA_ORIGEN_PENDIENTE };
    const refaccionariaId = item.refaccionariaId ?? null;
    const clave = `${claveDestino(destino)}|${claveId(refaccionariaId)}`;
    if (!grupos.has(clave)) grupos.set(clave, { clave, destino, refaccionariaId, items: [] });
    grupos.get(clave).items.push(item);
  }

  const subOrdenes = [];
  for (const grupo of grupos.values()) {
    const sucursal = indice.get(claveId(grupo.refaccionariaId));
    const datos = sucursal ? datosSucursal(sucursal) : { nombre: '', coordenadas: null };
    const sucursalCoord = datos.coordenadas;
    const destinoPendiente = grupo.destino.tipo === 'pendiente';
    const modalidad = destinoPendiente
      ? null
      : (MODALIDAD_POR_DESTINO[grupo.destino.tipo] || MODALIDADES.AUXILIO);
    const destinoCoord = coordenadasDestino(grupo.destino, sucursalCoord, coordenadasGps);

    const destinoInvalido = grupo.destino.invalido === true;
    const gpsValido = leerCoordenadas(coordenadasGps) !== null;
    const requiereGps = !destinoInvalido && !destinoPendiente && grupo.destino.tipo === 'gps' && !gpsValido;
    let motivoBloqueo = null;
    let distanciaKm = null;
    let kmFact = null;
    let costoEnvio;
    let etaMin = null;
    let etaMax = null;

    if (destinoInvalido) {
      // Dirección eliminada o ajena a la sesión: se descartaron sus coordenadas y hay que elegir otro destino.
      costoEnvio = null;
      motivoBloqueo = grupo.destino.motivo || 'El destino elegido ya no es válido: elige otro destino.';
    } else if (destinoPendiente) {
      costoEnvio = null;
      motivoBloqueo = 'Ubicación pendiente: define un destino para calcular el envío.';
    } else if (modalidad === MODALIDADES.RECOGER) {
      // Recoger conserva las coordenadas comerciales para identificar la Sucursal, pero no fabrica
      // una distancia del cliente ni kilómetros facturables.
      costoEnvio = 0;
    } else if (requiereGps) {
      costoEnvio = null;
      motivoBloqueo = 'Falta tu ubicación GPS para el Auxilio Vial Express.';
    } else if (sucursalCoord && destinoCoord) {
      distanciaKm = calcularDistanciaKm(sucursalCoord.lat, sucursalCoord.lng, destinoCoord.lat, destinoCoord.lng);
      const tarifa = calcularTarifaEnvio(modalidad, distanciaKm);
      kmFact = tarifa.kmFacturable;
      costoEnvio = tarifa.costo;
      etaMin = tarifa.etaMin;
      etaMax = tarifa.etaMax;
    } else {
      costoEnvio = null;
      // Se distingue el porqué: sin refaccionaria asignada, refaccionaria desconocida, sin coordenadas
      // de origen o destino sin coordenadas. Nunca se asume la sucursal 1.
      if (grupo.refaccionariaId === null || grupo.refaccionariaId === undefined || grupo.refaccionariaId === '') {
        motivoBloqueo = 'Una pieza del carrito no tiene refaccionaria asignada: no podemos identificar al vendedor ni calcular el envío.';
      } else if (!sucursal) {
        motivoBloqueo = `No tenemos los datos de la refaccionaria #${claveId(grupo.refaccionariaId)} para calcular el envío.`;
      } else if (!sucursalCoord) {
        motivoBloqueo = `La refaccionaria «${datos.nombre || '#' + claveId(grupo.refaccionariaId)}» no tiene coordenadas para calcular el envío.`;
      } else {
        motivoBloqueo = 'El destino no tiene coordenadas para calcular el envío.';
      }
    }

    const subtotalProductos = sumarPesos(grupo.items.map((item) => deCentavos(aCentavos(precioItem(item)) * cantidadItem(item))));

    subOrdenes.push({
      clave: grupo.clave,
      destino: grupo.destino,
      refaccionariaId: grupo.refaccionariaId,
      sucursalNombre: datos.nombre,
      origen: sucursalCoord ? { lat: sucursalCoord.lat, lng: sucursalCoord.lng } : null,
      destinoCoord: destinoCoord ? { lat: destinoCoord.lat, lng: destinoCoord.lng } : null,
      modalidad,
      distanciaKm,
      kmFacturable: kmFact,
      costoEnvio,
      etaMin,
      etaMax,
      items: grupo.items,
      subtotalProductos,
      requiereGps,
      motivoBloqueo,
    });
  }

  subOrdenes.sort((a, b) => compararIds(a.refaccionariaId, b.refaccionariaId) || compararValores(a.clave, b.clave));
  return subOrdenes;
}

// ── RESUMEN DEL PEDIDO ─────────────────────

/** Total de un Servicio_Adicional como número ≥ 0 (0 si falta). */
function totalServicio(servicio) {
  const numero = aNumeroFinito(servicio && servicio.total);
  return numero !== null && numero > 0 ? numero : 0;
}

/**
 * Resumen financiero del pedido (Req. 16.5 y 16.6). Los subtotales independientes de la
 * entrega (productos y servicios) siempre se calculan. Si alguna Sub_Orden no tiene un costo de
 * envío finito, subtotalEnvios, baseGravable, IVA y Gran Total permanecen en null: lo pendiente
 * nunca se interpreta como envío de $0. Un pedido exclusivamente de recogida sí es calculable.
 * @param {Array<object>} subOrdenes Salida de agruparEnSubOrdenes.
 * @param {Array<object>} servicios Servicios_Adicionales.
 * @param {{ tasaIva?: number }} [opciones]
 * @returns {{ subtotalProductos: number, subtotalEnvios: number|null, subtotalServicios: number, baseGravable: number|null, iva: number|null, granTotal: number|null, listoParaPagar: boolean, motivos: string[] }}
 */
export function calcularResumenPedido(subOrdenes, servicios, { tasaIva = TASA_IVA } = {}) {
  const ordenes = Array.isArray(subOrdenes) ? subOrdenes : [];
  const servs = Array.isArray(servicios) ? servicios : [];

  const subtotalProductos = sumarPesos(ordenes.map((orden) => orden.subtotalProductos || 0));
  const envioPendiente = ordenes.some((orden) => !Number.isFinite(orden.costoEnvio));
  const subtotalEnvios = envioPendiente
    ? null
    : sumarPesos(ordenes.map((orden) => orden.costoEnvio));
  const subtotalServicios = sumarPesos(servs.map((servicio) => totalServicio(servicio)));

  let baseGravable = null;
  let iva = null;
  let granTotal = null;
  if (!envioPendiente) {
    const centavosBase = aCentavos(subtotalProductos) + aCentavos(subtotalEnvios) + aCentavos(subtotalServicios);
    baseGravable = deCentavos(centavosBase);
    const centavosIva = Math.round(centavosBase * tasaIva);
    iva = deCentavos(centavosIva);
    granTotal = deCentavos(centavosBase + centavosIva);
  }

  const motivos = [];
  const bloqueadas = ordenes.filter((orden) => !Number.isFinite(orden.costoEnvio));
  for (const orden of bloqueadas) {
    motivos.push(orden.motivoBloqueo || `No se pudo calcular el envío de la sub-orden ${orden.clave}.`);
  }
  for (const servicio of servs) {
    if (servicio && servicio.destino && servicio.destino.invalido === true) {
      motivos.push(servicio.destino.motivo || 'El destino de un servicio ya no es válido: quítalo o elige otro destino.');
    }
  }
  const hayItems = ordenes.some((orden) => Array.isArray(orden.items) && orden.items.length > 0);
  if (!hayItems && servs.length === 0) motivos.push('Agrega al menos una refacción o un servicio para continuar.');

  return {
    subtotalProductos,
    subtotalEnvios,
    subtotalServicios,
    baseGravable,
    iva,
    granTotal,
    listoParaPagar: motivos.length === 0,
    motivos,
  };
}

// ── RECÁLCULO DE PRECIOS ───────────────────

/**
 * Fija el precio de cada ítem en precioEfectivo de su fila de BD (Req. 17.1 y 17.2). cambios lista los
 * ítems cuyo precio difería (al centavo) con su precio anterior y nuevo; noDisponibles lista los ítems
 * sin fila, inactivos (activo === false) o sin stock efectivo (≤ 0).
 * @param {Array<object>} items Ítems del carrito.
 * @param {Array<object>} filasBD Filas de productos leídas de Supabase.
 * @returns {{ items: Array<object>, cambios: Array<{ id, antes, despues }>, noDisponibles: Array<*> }}
 */
export function recalcularPreciosDesdeBD(items, filasBD) {
  const porId = new Map();
  for (const fila of Array.isArray(filasBD) ? filasBD : []) {
    if (fila && fila.id !== null && fila.id !== undefined) porId.set(claveId(fila.id), fila);
  }

  const cambios = [];
  const noDisponibles = [];
  const nuevos = (Array.isArray(items) ? items : []).map((item) => {
    const fila = porId.get(claveId(item && item.id));
    if (!fila) { noDisponibles.push(item.id); return { ...item }; }
    if (fila.activo === false || stockEfectivo(fila) <= 0) noDisponibles.push(item.id);
    const nuevoPrecio = precioEfectivo(fila);
    const antes = precioItem(item);
    if (aCentavos(nuevoPrecio) !== aCentavos(antes)) cambios.push({ id: item.id, antes, despues: nuevoPrecio });
    return { ...item, precio: nuevoPrecio };
  });

  return { items: nuevos, cambios, noDisponibles };
}

// ── PAYLOAD DEL PEDIDO ─────────────────────

/** destino_texto legible de una Sub_Orden de refacciones. */
function textoDestinoSubOrden(subOrden) {
  const etiqueta = subOrden.destino && subOrden.destino.etiqueta ? String(subOrden.destino.etiqueta) : '';
  switch (subOrden.destino ? subOrden.destino.tipo : '') {
    case 'recoger_tienda': return `[recoger] ${subOrden.sucursalNombre || 'Mostrador'}`.trim();
    case 'gps': return '[gps] Mi ubicación GPS (Auxilio Vial Express)';
    case 'taller': return `[taller] ${etiqueta || 'Taller seleccionado'}`;
    case 'punto_mapa': return `[punto_mapa] ${etiqueta || 'Punto en el mapa'}`;
    default: return `[direccion] ${etiqueta || 'Dirección guardada'}`;
  }
}

/** metodo_entrega del pedido según sus sub-órdenes y servicios. */
function metodoEntrega(subOrdenes, hayServicios) {
  const hayProductos = subOrdenes.some((orden) => Array.isArray(orden.items) && orden.items.length > 0);
  if (!hayProductos) return 'solo_servicios';
  const todasRecoger = subOrdenes.every((orden) => !orden.items.length || orden.modalidad === MODALIDADES.RECOGER);
  if (todasRecoger && !hayServicios) return 'tienda';
  return 'multi_destino';
}

/** Resumen de destinos para la columna direccion del pedido (≤ 500 caracteres). */
function resumenDestinos(subOrdenes, servicios) {
  const partes = subOrdenes.map((orden) => textoDestinoSubOrden(orden));
  for (const servicio of servicios) partes.push(`[servicio] ${ETIQUETA_SERVICIO[servicio.tipo] || 'Servicio'} — ${textoPlano(servicio.nombreProveedor)}`);
  return partes.join(' · ').slice(0, 500);
}

const CAMPOS_MONETARIOS_RESUMEN = Object.freeze([
  'subtotalProductos',
  'subtotalEnvios',
  'subtotalServicios',
  'baseGravable',
  'iva',
  'granTotal',
]);

/**
 * Impide crear filas persistibles con un pedido bloqueado o un resumen contablemente inconsistente.
 * La comprobación ocurre antes de construir grupos para que un costo pendiente nunca se convierta en 0.
 */
function validarResumenPagable(resumen, subOrdenes, servicios) {
  if (!resumen || resumen.listoParaPagar !== true) {
    throw new RangeError('No se puede construir el payload pagable: el resumen del pedido no está listo para pagar.');
  }

  const esperado = calcularResumenPedido(subOrdenes, servicios);
  if (!esperado.listoParaPagar) {
    throw new RangeError('No se puede construir el payload pagable: el pedido contiene envíos o destinos pendientes.');
  }

  for (const campo of CAMPOS_MONETARIOS_RESUMEN) {
    const valor = resumen[campo];
    if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0) {
      throw new RangeError(`No se puede construir el payload pagable: ${campo} debe ser un importe finito y no negativo.`);
    }
    if (aCentavos(valor) !== aCentavos(esperado[campo])) {
      throw new RangeError(`No se puede construir el payload pagable: ${campo} no coincide con el resumen calculado.`);
    }
  }

  const centavosBase = aCentavos(resumen.subtotalProductos)
    + aCentavos(resumen.subtotalEnvios)
    + aCentavos(resumen.subtotalServicios);
  if (aCentavos(resumen.baseGravable) !== centavosBase
      || aCentavos(resumen.granTotal) !== centavosBase + aCentavos(resumen.iva)) {
    throw new RangeError('No se puede construir el payload pagable: los importes del resumen no cuadran.');
  }
}

/**
 * Construye las filas extendidas del pedido para Supabase (Req. 17.3 a 17.5): la fila de pedidos,
 * y un grupo { subOrden, items } por cada Sub_Orden de refacciones y uno por cada Servicio_Adicional.
 * Las columnas de la Migracion_Fase4 se incluyen aquí; aPayloadBase las retira si no está aplicada.
 * Solo acepta un resumen pagable, finito y consistente; nunca convierte importes pendientes en cero.
 * total = resumen.granTotal. La mano de obra del Modo_Mecanico nunca entra al pedido.
 * @param {{ userId: *, subOrdenes: Array<object>, servicios: Array<object>, resumen: object, referencias?: string }} datos
 * @returns {{ pedido: object, grupos: Array<{ subOrden: object, items: Array<object> }> }}
 * @throws {RangeError} Si el pedido está bloqueado o el resumen no es finito/consistente.
 */
export function construirPayloadPedido({ userId, subOrdenes, servicios = [], resumen, referencias = '' }) {
  const ordenes = Array.isArray(subOrdenes) ? subOrdenes : [];
  const servs = Array.isArray(servicios) ? servicios : [];
  validarResumenPagable(resumen, ordenes, servs);
  const grupos = [];

  for (const orden of ordenes) {
    const destino = orden.destino || { tipo: 'gps' };
    const subOrden = {
      destino_tipo: destino.tipo,
      destino_direccion_id: destino.direccionId ?? null,
      destino_gps_lat: orden.destinoCoord ? orden.destinoCoord.lat : null,
      destino_gps_lng: orden.destinoCoord ? orden.destinoCoord.lng : null,
      destino_texto: textoDestinoSubOrden(orden),
      modalidad_entrega: orden.modalidad,
      costo_envio: orden.costoEnvio,
      distancia_km: Number.isFinite(orden.kmFacturable) ? orden.kmFacturable : null,
      estado: 'Pendiente',
      tipo_suborden: 'refacciones',
      refaccionaria_id: orden.refaccionariaId ?? null,
      establecimiento_id: destino.tipo === 'taller' ? (destino.establecimientoId ?? null) : null,
      origen_lat: orden.origen ? orden.origen.lat : null,
      origen_lng: orden.origen ? orden.origen.lng : null,
    };
    const items = orden.items.map((item) => {
      const cantidad = cantidadItem(item);
      const precioUnitario = precioItem(item);
      return {
        producto_id: item.id ?? null,
        nombre_producto: textoPlano(item.nombre),
        sku: item.sku ?? item.claveParte ?? null,
        cantidad,
        precio_unitario: precioUnitario,
        subtotal: deCentavos(aCentavos(precioUnitario) * cantidad),
        tipo_item: 'refaccion',
        establecimiento_id: null,
      };
    });
    grupos.push({ subOrden, items });
  }

  for (const servicio of servs) {
    const total = totalServicio(servicio);
    const km = Number.isFinite(servicio.kmFacturable) ? servicio.kmFacturable : 0;
    const destino = servicio.destino || { tipo: 'gps' };
    const etiqueta = ETIQUETA_SERVICIO[servicio.tipo] || 'Servicio';
    const subOrden = {
      destino_tipo: destino.tipo,
      destino_direccion_id: destino.direccionId ?? null,
      destino_gps_lat: leerCoordenadas(destino) ? destino.lat : null,
      destino_gps_lng: leerCoordenadas(destino) ? destino.lng : null,
      destino_texto: `[servicio] ${etiqueta} — ${textoPlano(servicio.nombreProveedor)}`,
      modalidad_entrega: MODALIDAD_POR_SERVICIO[servicio.tipo] || 'servicio_grua',
      costo_envio: 0,
      distancia_km: km,
      estado: 'Pendiente',
      tipo_suborden: 'servicio',
      refaccionaria_id: null,
      establecimiento_id: servicio.establecimientoId ?? null,
      origen_lat: servicio.origen ? servicio.origen.lat : null,
      origen_lng: servicio.origen ? servicio.origen.lng : null,
    };
    const prefijo = PREFIJO_SKU_SERVICIO[servicio.tipo] || 'SRV';
    const items = [{
      producto_id: null,
      nombre_producto: `${etiqueta} — ${textoPlano(servicio.nombreProveedor)} (${km} km)`,
      sku: `${prefijo}-${claveId(servicio.establecimientoId)}`,
      cantidad: 1,
      precio_unitario: total,
      subtotal: total,
      tipo_item: 'servicio',
      establecimiento_id: servicio.establecimientoId ?? null,
    }];
    grupos.push({ subOrden, items });
  }

  const hayServicios = servs.length > 0;
  const pedido = {
    user_id: userId ?? null,
    estado: 'Confirmado',
    metodo_entrega: metodoEntrega(ordenes, hayServicios),
    direccion: resumenDestinos(ordenes, servs),
    notas_cliente: textoPlano(referencias).slice(0, 500),
    subtotal_productos: resumen.subtotalProductos,
    subtotal_envios: resumen.subtotalEnvios,
    subtotal_servicios: resumen.subtotalServicios,
    impuestos: resumen.iva,
    total: resumen.granTotal,
    items: {
      version: 'fase4-v1',
      productos: ordenes.flatMap((orden) => orden.items.map((item) => ({
        id: item.id ?? null, nombre: textoPlano(item.nombre), cantidad: cantidadItem(item), precio: precioItem(item),
      }))),
      servicios: servs.map((servicio) => ({
        tipo: servicio.tipo, establecimientoId: servicio.establecimientoId ?? null,
        nombreProveedor: textoPlano(servicio.nombreProveedor), total: totalServicio(servicio),
      })),
      subOrdenes: ordenes.map((orden) => ({
        clave: orden.clave, modalidad: orden.modalidad, costoEnvio: orden.costoEnvio,
        kmFacturable: orden.kmFacturable, sucursalNombre: orden.sucursalNombre,
      })),
      resumen,
    },
  };

  return { pedido, grupos };
}

/**
 * Quita de una fila las columnas de la Migracion_Fase4 (Req. 17.5). En pedidos, subtotal_envios
 * absorbe subtotal_servicios para conservar subtotal_productos + subtotal_envios + impuestos = total.
 * @param {string} tabla 'pedidos' | 'sub_ordenes_envio' | 'pedido_items'.
 * @param {object} fila
 * @returns {object} Copia sin las columnas nuevas.
 */
export function aPayloadBase(tabla, fila) {
  const copia = { ...fila };
  const columnas = COLUMNAS_MIGRACION[tabla] || [];
  if (tabla === 'pedidos' && 'subtotal_servicios' in copia) {
    copia.subtotal_envios = deCentavos(aCentavos(copia.subtotal_envios || 0) + aCentavos(copia.subtotal_servicios || 0));
  }
  for (const columna of columnas) delete copia[columna];
  return copia;
}

/**
 * Payload base con valores heredados aceptados por los CHECK antiguos (Req. 17.5): destino_tipo
 * taller/punto_mapa → direccion_guardada/gps; modalidad_entrega servicio_* → envio_directo;
 * el valor real se antepone en destino_texto para no perderlo.
 * @param {string} tabla
 * @param {object} fila
 * @returns {object}
 */
export function aPayloadConservador(tabla, fila) {
  const copia = aPayloadBase(tabla, fila);
  if (tabla === 'sub_ordenes_envio') {
    if (DESTINO_TIPO_HEREDADO[copia.destino_tipo]) copia.destino_tipo = DESTINO_TIPO_HEREDADO[copia.destino_tipo];
    if (typeof copia.modalidad_entrega === 'string' && copia.modalidad_entrega.startsWith('servicio_')) {
      copia.modalidad_entrega = 'envio_directo';
    }
  }
  return copia;
}

// ── COTIZACIÓN DEL MODO MECÁNICO ───────────

/** Mano de obra validada: número finito ≥ 0. Lanza RangeError si es negativa o no finita. */
function manoObraValida(manoObra) {
  const numero = aNumeroFinito(manoObra);
  if (numero === null || numero < 0) {
    throw new RangeError(`mano de obra inválida (${describirValor(manoObra)}); se espera un número finito ≥ 0`);
  }
  return numero;
}

/**
 * Resumen de una cotización del Modo_Mecanico (Req. 18.2 y 18.7): refacciones + envíos + servicios,
 * más la mano de obra. El IVA 16% cubre siempre refacciones, envíos y servicios, y además la mano de
 * obra cuando ivaSobreManoObra es verdadero. Todo exacto al centavo.
 * @param {{ items?, subOrdenes?, servicios?, manoObra?: number, ivaSobreManoObra?: boolean, tasaIva?: number }} datos
 * @returns {{ subtotalProductos, subtotalEnvios, subtotalServicios, manoObra, baseGravable, iva, total }}
 * @throws {RangeError} Si la mano de obra es negativa o no finita.
 */
export function calcularResumenCotizacion({ subOrdenes = [], servicios = [], manoObra = 0, ivaSobreManoObra = true, tasaIva = TASA_IVA } = {}) {
  const manoObraNum = manoObraValida(manoObra);
  const resumen = calcularResumenPedido(subOrdenes, servicios, { tasaIva });
  const centavosGravable = aCentavos(resumen.baseGravable) + (ivaSobreManoObra ? aCentavos(manoObraNum) : 0);
  const centavosIva = Math.round(centavosGravable * tasaIva);
  const centavosTotal = aCentavos(resumen.baseGravable) + aCentavos(manoObraNum) + centavosIva;
  return {
    subtotalProductos: resumen.subtotalProductos,
    subtotalEnvios: resumen.subtotalEnvios,
    subtotalServicios: resumen.subtotalServicios,
    manoObra: manoObraNum,
    baseGravable: deCentavos(centavosGravable),
    iva: deCentavos(centavosIva),
    total: deCentavos(centavosTotal),
  };
}

/** Fecha dd/mm/aaaa de un valor (Date, número o cadena); fecha actual si no es válido. */
function fechaCotizacion(valor) {
  const fecha = valor instanceof Date ? valor : valor === undefined ? new Date() : new Date(valor);
  const d = Number.isNaN(fecha.getTime()) ? new Date() : fecha;
  const dia = String(d.getDate()).padStart(2, '0');
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  return `${dia}/${mes}/${d.getFullYear()}`;
}

/**
 * Texto plano de la cotización para WhatsApp o impresión (Req. 18.2 y 18.7). Incluye cada refacción y
 * cada proveedor de servicio, una sección de mano de obra solo si es > 0, la línea de IVA que nombra
 * los conceptos gravados (con o sin mano de obra según ivaSobreManoObra) y el total con formatearMXN.
 * @param {{ fecha?, items?, subOrdenes?, servicios?, manoObra?: number, ivaSobreManoObra?: boolean, tasaIva?: number }} datos
 * @returns {string}
 * @throws {RangeError} Si la mano de obra es negativa o no finita.
 */
export function generarTextoCotizacion({ fecha, subOrdenes = [], servicios = [], manoObra = 0, ivaSobreManoObra = true, tasaIva = TASA_IVA } = {}) {
  const resumen = calcularResumenCotizacion({ subOrdenes, servicios, manoObra, ivaSobreManoObra, tasaIva });
  const lineas = [];
  lineas.push('*COTIZACIÓN AUTOTECH PRO*');
  lineas.push(`Fecha: ${fechaCotizacion(fecha)}`);
  lineas.push('');

  lineas.push('*REFACCIONES*');
  const productos = (Array.isArray(subOrdenes) ? subOrdenes : []).flatMap((orden) => (orden.items || []));
  if (productos.length === 0) {
    lineas.push('  (sin refacciones)');
  } else {
    for (const item of productos) {
      const cantidad = cantidadItem(item);
      const importe = deCentavos(aCentavos(precioItem(item)) * cantidad);
      lineas.push(`  • ${textoPlano(item.nombre)} x${cantidad} — ${formatearMXN(importe)}`);
    }
  }
  lineas.push(`  Subtotal refacciones: ${formatearMXN(resumen.subtotalProductos)}`);
  lineas.push('');

  lineas.push('*ENVÍOS*');
  lineas.push(`  Subtotal envíos: ${formatearMXN(resumen.subtotalEnvios)}`);
  lineas.push('');

  if ((Array.isArray(servicios) ? servicios : []).length > 0) {
    lineas.push('*SERVICIOS*');
    for (const servicio of servicios) {
      const etiqueta = ETIQUETA_SERVICIO[servicio.tipo] || 'Servicio';
      lineas.push(`  • ${etiqueta} — ${textoPlano(servicio.nombreProveedor)}: ${formatearMXN(totalServicio(servicio))}`);
    }
    lineas.push(`  Subtotal servicios: ${formatearMXN(resumen.subtotalServicios)}`);
    lineas.push('');
  }

  if (resumen.manoObra > 0) {
    lineas.push('*MANO DE OBRA*');
    lineas.push(`  ${formatearMXN(resumen.manoObra)}`);
    lineas.push('');
  }

  const conceptos = ['refacciones', 'envíos', 'servicios'];
  if (ivaSobreManoObra && resumen.manoObra > 0) conceptos.push('mano de obra');
  const notaIva = ivaSobreManoObra ? '' : ' (mano de obra sin IVA)';
  lineas.push(`IVA (16%) aplicado a: ${conceptos.join(', ')}${notaIva}`);
  lineas.push(`  IVA: ${formatearMXN(resumen.iva)}`);
  lineas.push(`*TOTAL: ${formatearMXN(resumen.total)} MXN*`);
  lineas.push('');
  lineas.push('Precios sujetos a disponibilidad de inventario.');

  return lineas.join('\n');
}

// ══════════════════════════════════════════
//   CORRECCIONES POST-FASE 4: ORIGEN, VENDEDOR, MARCAS Y MAPA BASE
//   Funciones puras (sin DOM ni red) para poder probarlas en Node.
// ══════════════════════════════════════════

// ── COORDENADAS DE FILAS DE BD ─────────────

/**
 * Coordenadas válidas de una fila de BD o de una ubicación ya normalizada, SIN convertir datos ausentes.
 * Number(null) y Number('') valen 0, que es una coordenada válida (Golfo de Guinea): aquí null,
 * undefined, '', cadenas en blanco, booleanos y arreglos NO son posiciones. Solo cuentan números
 * finitos (o cadenas numéricas no vacías) dentro de rango. Acepta lat/lng o latitud/longitud.
 * @param {{ lat?: *, lng?: *, latitud?: *, longitud?: * } | null | undefined} fila
 * @returns {{ lat: number, lng: number } | null} null si falta algún componente o sale de rango.
 * @example coordenadasDeFila({ latitud: null, longitud: null }) // null
 * @example coordenadasDeFila({ latitud: '25.67', longitud: '-100.31' }) // { lat: 25.67, lng: -100.31 }
 */
export function coordenadasDeFila(fila) {
  return leerCoordenadas(fila);
}

// ── ORIGEN EFECTIVO ────────────────────────

/** Texto de cada motivo por el que no se usó la fuente de ubicación pedida. */
const TEXTO_MOTIVO_ORIGEN = Object.freeze({
  permiso_pendiente: 'todavía no nos das permiso de ubicación',
  permiso_denegado: 'el permiso de ubicación está denegado',
  gps_no_disponible: 'tu GPS no está disponible',
  gps_sin_respuesta: 'tu GPS no respondió a tiempo',
  gps_sin_soporte: 'tu navegador no permite obtener la ubicación',
  contexto_inseguro: 'la página no se sirve por https',
  direccion_sin_coordenadas: 'la dirección elegida no tiene coordenadas válidas',
});

/**
 * Descripción persistente del origen efectivo desde el que se calculan distancias y envíos.
 * Mantiene explícita la procedencia y, para GPS, presenta la precisión que informó el navegador.
 * @param {{ estado?: string, fuente?: string | null, etiqueta?: string, motivo?: string | null,
 *   precisionM?: number | null } | null | undefined} origen
 * @returns {{ fuente: 'pendiente' | 'gps' | 'direccion' | 'manual' | 'desconocido', titulo: string,
 *   detalle: string, precisionTexto: string | null, esReferencia: boolean,
 *   distanciasEstimadas: boolean, expressConfirmable: boolean }}
 */
export function describirOrigen(origen) {
  const base = { esReferencia: false, distanciasEstimadas: false, expressConfirmable: false };
  if (origen?.estado === 'pendiente') {
    const razon = origen.motivo ? TEXTO_MOTIVO_ORIGEN[origen.motivo] ?? 'falta una ubicación válida' : null;
    return {
      ...base,
      fuente: 'pendiente',
      titulo: ETIQUETA_ORIGEN_PENDIENTE,
      detalle: razon
        ? `No calculamos distancias ni envío porque ${razon}.`
        : 'No calculamos distancias ni envío hasta que definas una ubicación.',
      precisionTexto: null,
    };
  }
  if (!origen || typeof origen !== 'object' || !origen.fuente) {
    return {
      ...base,
      fuente: 'desconocido',
      titulo: 'Origen sin determinar',
      detalle: 'Aún no calculamos tu ubicación; las distancias no están disponibles.',
      precisionTexto: null,
    };
  }
  const etiqueta = textoPlano(origen.etiqueta);
  if (origen.fuente === 'gps') {
    const precisionM = Number.isFinite(origen.precisionM) && origen.precisionM >= 0 ? origen.precisionM : null;
    const precisionTexto = precisionM === null
      ? null
      : `Precisión informada por el navegador: ±${new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 }).format(precisionM)} m`;
    return {
      fuente: 'gps',
      titulo: 'Tu ubicación GPS',
      detalle: `Distancias calculadas desde tu GPS.${precisionTexto ? ` ${precisionTexto}` : ''}`,
      precisionTexto,
      esReferencia: false,
      distanciasEstimadas: false,
      expressConfirmable: true,
    };
  }
  if (origen.fuente === 'direccion') {
    return {
      fuente: 'direccion',
      titulo: `Dirección: ${etiqueta || 'guardada'}`,
      detalle: 'Distancias calculadas desde tu dirección elegida.',
      precisionTexto: null,
      esReferencia: false,
      distanciasEstimadas: false,
      // El Express exige GPS real en el carrito: una dirección guardada no lo confirma.
      expressConfirmable: false,
    };
  }
  if (origen.fuente === 'manual') {
    return {
      fuente: 'manual',
      titulo: ETIQUETA_ORIGEN_MANUAL,
      detalle: 'Distancias calculadas desde el punto manual que confirmaste.',
      precisionTexto: null,
      esReferencia: false,
      distanciasEstimadas: false,
      expressConfirmable: false,
    };
  }
  return {
    ...base,
    fuente: 'desconocido',
    titulo: etiqueta || 'Origen sin determinar',
    detalle: 'La procedencia de esta ubicación no es válida; las distancias no están disponibles.',
    precisionTexto: null,
  };
}

/**
 * Texto de una distancia según el origen. GPS, dirección y manual son fuentes explícitas;
 * cualquier otro origen carece de una distancia confirmada.
 * @param {number | null | undefined} km Km facturable; null/undefined/no finito → "Distancia no disponible".
 * @param {{ fuente?: string } | null | undefined} origen
 * @returns {string}
 */
export function etiquetaDistancia(km, origen) {
  if (!Number.isFinite(km) || km < 0) return 'Distancia no disponible';
  const fuente = origen && origen.fuente;
  if (fuente === 'gps' || fuente === 'direccion' || fuente === 'manual') return `${km} km`;
  return 'Distancia no disponible';
}

/**
 * Modo que debe quedar seleccionado después de restaurar la preferencia y validar direcciones.
 * `ref` solo se reconoce como legado para migrarlo a pendiente; nunca vuelve a seleccionarse.
 * @param {string | null | undefined} modoGuardado `pendiente` | `gps` | `manual` | `dir:{id}` | `ref` heredado.
 * @param {Array<{ id: *, lat?: *, lng?: * }>} direcciones Direcciones disponibles ahora.
 * @returns {{ modo: string, recuperado: boolean, migrado?: boolean, motivo?: string }}
 */
export function resolverModoGuardado(modoGuardado, direcciones) {
  if (modoGuardado === 'ref') {
    return { modo: 'pendiente', recuperado: false, migrado: true, motivo: 'ref_retirada' };
  }
  if (modoGuardado === 'pendiente' || modoGuardado === 'gps' || modoGuardado === 'manual') {
    return { modo: modoGuardado, recuperado: true };
  }
  if (typeof modoGuardado === 'string' && modoGuardado.startsWith('dir:')) {
    const id = modoGuardado.slice(4);
    const existe = (Array.isArray(direcciones) ? direcciones : []).some(
      (d) => d && claveId(d.id) === id && leerCoordenadas(d) !== null,
    );
    if (existe) return { modo: modoGuardado, recuperado: true };
    return { modo: 'pendiente', recuperado: false };
  }
  return { modo: 'pendiente', recuperado: modoGuardado === undefined || modoGuardado === null };
}

// ── EVENTO DE ORIGEN E INVALIDACIÓN ────────

const FUENTES_ORIGEN_CONFIRMADO = Object.freeze(['gps', 'direccion', 'manual']);

/**
 * Detalle público de `autotech:origen`: solo discriminantes, NUNCA coordenadas ni precisión.
 * Un origen ausente, no confirmado o con una fuente desconocida se publica como pendiente.
 * Los consumidores deben volver a leer el origen y validar `estado === 'confirmada'` antes de calcular.
 * @param {string} motivo Causa del aviso (`gps`, `modo`, `sesion`, `direcciones`, `manual_confirmada`…).
 * @param {object | null} [origen] Origen_Cliente vigente conocido por quien emite.
 * @returns {{ motivo: string, estado: 'confirmada' | 'pendiente', fuente: 'gps' | 'direccion' | 'manual' | null }}
 * @example detalleEventoOrigen('modo', null) // { motivo: 'modo', estado: 'pendiente', fuente: null }
 */
export function detalleEventoOrigen(motivo, origen = null) {
  const confirmado = origen?.estado === 'confirmada'
    && FUENTES_ORIGEN_CONFIRMADO.includes(origen.fuente)
    && leerCoordenadas(origen) !== null;
  return confirmado
    ? { motivo: String(motivo), estado: 'confirmada', fuente: origen.fuente }
    : { motivo: String(motivo), estado: 'pendiente', fuente: null };
}

/**
 * ¿Hay que invalidar a pendiente el modo `dir:{id}` guardado? Solo cuando la consulta de direcciones
 * es concluyente (`ok`) y esa fila exacta ya no existe o perdió sus coordenadas. Un fallo de consulta
 * nunca se interpreta como "dirección borrada", y jamás se elige otra dirección en su lugar.
 * @param {string} modoGuardado `pendiente`, `gps`, `manual` o `dir:{id}`.
 * @param {{ ok: boolean, direcciones: Array<{ id: *, lat?: number, lng?: number }> } | null} consulta
 * @returns {boolean}
 * @example direccionElegidaInvalida('dir:3', { ok: true, direcciones: [] }) // true
 */
export function direccionElegidaInvalida(modoGuardado, consulta) {
  if (typeof modoGuardado !== 'string' || !modoGuardado.startsWith('dir:')) return false;
  if (!consulta || consulta.ok !== true) return false;
  const id = modoGuardado.slice(4);
  const lista = Array.isArray(consulta.direcciones) ? consulta.direcciones : [];
  return !lista.some((d) => d && claveId(d.id) === id && leerCoordenadas(d) !== null);
}

// ── ÚLTIMA SOLICITUD GANA ──────────────────

/**
 * Gestor para operaciones asíncronas superpuestas (GPS, consultas de origen): solo la última
 * solicitud iniciada puede aplicar su resultado. Una respuesta antigua que llega tarde no
 * sobrescribe una selección más reciente.
 * @returns {{ iniciar: () => number, esVigente: (token: number) => boolean, invalidar: () => void }}
 * @example const g = crearGestorUltimaSolicitud(); const t = g.iniciar(); g.iniciar(); g.esVigente(t) // false
 */
export function crearGestorUltimaSolicitud() {
  let ultimo = 0;
  return {
    iniciar() { ultimo += 1; return ultimo; },
    esVigente(token) { return token === ultimo; },
    invalidar() { ultimo += 1; },
  };
}

// ── VENDEDOR DE CADA PIEZA ─────────────────

/**
 * Identifica la refaccionaria que vende una pieza con refaccionaria_id y las sucursales YA cargadas
 * (sin consultas por tarjeta y sin asumir la sucursal 1). Nunca inventa nombre, dirección,
 * coordenadas ni distancias: lo que falta se informa con un motivo.
 * @param {*} refaccionariaId productos.refaccionaria_id.
 * @param {Array<object>} sucursales Sucursales normalizadas o filas de refaccionarias.
 * @returns {{ estado: 'identificado' | 'sin_id' | 'sin_datos', id: number | string | null, nombre: string | null,
 *   direccion: string | null, tieneCoordenadas: boolean, motivo: string | null }}
 * @example resolverVendedor(null, []).estado // 'sin_id'
 */
export function resolverVendedor(refaccionariaId, sucursales) {
  const id = refaccionariaId === null || refaccionariaId === undefined || refaccionariaId === '' ? null : refaccionariaId;
  if (id === null) {
    return {
      estado: 'sin_id', id: null, nombre: null, direccion: null, tieneCoordenadas: false,
      motivo: 'Esta pieza no tiene refaccionaria asignada, así que no podemos identificar al vendedor ni su ubicación.',
    };
  }
  const sucursal = (Array.isArray(sucursales) ? sucursales : []).find((s) => s && claveId(s.id) === claveId(id));
  if (!sucursal) {
    return {
      estado: 'sin_datos', id, nombre: null, direccion: null, tieneCoordenadas: false,
      motivo: `No tenemos los datos de la refaccionaria #${claveId(id)} (no está activa o no se pudo cargar).`,
    };
  }
  const nombre = textoPlano(sucursal.nombre ?? sucursal.nombre_comercial);
  const direccion = textoPlano(sucursal.direccion ?? sucursal.direccion_base);
  const tieneCoordenadas = leerCoordenadas(sucursal) !== null;
  return {
    estado: 'identificado',
    id,
    nombre: nombre || null,
    direccion: direccion || null,
    tieneCoordenadas,
    motivo: tieneCoordenadas ? null : 'Esta refaccionaria no tiene coordenadas registradas, así que no se puede mostrar en el mapa.',
  };
}

// ── MARCAS DE REFACCIÓN (marca_pieza) ──────

/** Nombre de la marca de la pieza (productos.marca_pieza), sin espacios; '' si falta. NO es marca_vehiculo. */
export function marcaPiezaDe(fila) {
  return fila && typeof fila === 'object' ? textoPlano(fila.marca_pieza) : '';
}

/**
 * Marcas de refacción presentes en las filas cargadas, con su número de piezas distintas (Clave_Parte)
 * y de ofertas. Ordenadas por piezas descendente y luego por nombre. Compara sin distinguir mayúsculas
 * ni espacios extra, y conserva la grafía de la primera fila vista. Las filas inactivas se ignoran.
 * @param {Array<object>} filas Filas de productos.
 * @returns {Array<{ clave: string, nombre: string, piezas: number, ofertas: number }>}
 */
export function extraerMarcasPieza(filas) {
  const grupos = new Map();
  for (const fila of Array.isArray(filas) ? filas : []) {
    if (!fila || fila.activo === false) continue;
    const nombre = marcaPiezaDe(fila).replace(/\s+/g, ' ');
    if (!nombre) continue;
    const clave = nombre.toLowerCase();
    if (!grupos.has(clave)) grupos.set(clave, { clave, nombre, partes: new Set(), ofertas: 0 });
    const grupo = grupos.get(clave);
    grupo.ofertas += 1;
    grupo.partes.add(claveParte(fila) || `fila:${claveId(fila.id)}`);
  }
  return [...grupos.values()]
    .map(({ clave, nombre, partes, ofertas }) => ({ clave, nombre, piezas: partes.size, ofertas }))
    .sort((a, b) => b.piezas - a.piezas || a.nombre.localeCompare(b.nombre, 'es'));
}

/**
 * Filas cuya marca de refacción coincide con la clave pedida (de extraerMarcasPieza). Con clave vacía
 * o null devuelve todas. No toca marca_vehiculo.
 * @param {Array<object>} filas
 * @param {string | null | undefined} claveMarca
 * @returns {Array<object>}
 */
export function filtrarPorMarcaPieza(filas, claveMarca) {
  const lista = Array.isArray(filas) ? filas : [];
  const clave = textoPlano(claveMarca).replace(/\s+/g, ' ').toLowerCase();
  if (!clave) return lista;
  return lista.filter((fila) => marcaPiezaDe(fila).replace(/\s+/g, ' ').toLowerCase() === clave);
}

// ── MAPA BASE (MapTiler) ───────────────────

/**
 * Configuración de la capa de teselas raster XYZ para L.tileLayer a partir de CONFIG_MAPAS.
 * MapTiler sirve 512 px por defecto: tileSize 512 con zoomOffset -1 (y minZoom 1); la variante
 * /256/ usa tileSize 256 y zoomOffset 0. No mezcla opciones de un tamaño con el endpoint del otro.
 * Sin clave devuelve { disponible: false, motivo: 'sin_clave' } y NO construye ninguna URL.
 * @param {{ proveedor?: string, claveApi?: string, estilo?: string, tamanoTesela?: number, zoomMinimo?: number, zoomMaximo?: number } | null} config
 * @returns {{ disponible: false, motivo: string } | { disponible: true, url: string, urlPrueba: string, opciones: object, atribucion: string }}
 */
export function construirConfigTeselas(config) {
  const c = config && typeof config === 'object' ? config : {};
  const clave = textoPlano(c.claveApi);
  const estilo = textoPlano(c.estilo);
  if (!clave) return { disponible: false, motivo: 'sin_clave' };
  if (!estilo || !/^[A-Za-z0-9_.-]+$/.test(estilo)) return { disponible: false, motivo: 'estilo_invalido' };
  if (c.tamanoTesela !== 256 && c.tamanoTesela !== 512) return { disponible: false, motivo: 'tamano_invalido' };
  const es512 = c.tamanoTesela === 512;
  const ruta = es512 ? `${estilo}` : `${estilo}/256`;
  const claveUrl = encodeURIComponent(clave);
  const zoomMinimo = Number.isFinite(c.zoomMinimo) ? c.zoomMinimo : 1;
  const zoomMaximo = Number.isFinite(c.zoomMaximo) ? c.zoomMaximo : 20;
  return {
    disponible: true,
    url: `https://api.maptiler.com/maps/${ruta}/{z}/{x}/{y}.png?key=${claveUrl}`,
    // Una tesela concreta (z0) para sondear el estado HTTP cuando falla la carga.
    urlPrueba: `https://api.maptiler.com/maps/${ruta}/0/0/0.png?key=${claveUrl}`,
    opciones: {
      tileSize: c.tamanoTesela,
      zoomOffset: es512 ? -1 : 0,
      minZoom: Math.max(es512 ? 1 : 0, zoomMinimo),
      maxZoom: zoomMaximo,
      crossOrigin: true,
    },
    atribucion: '<a href="https://www.maptiler.com/copyright/" target="_blank" rel="noopener">&copy; MapTiler</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">&copy; OpenStreetMap contributors</a>',
  };
}

/**
 * Diagnóstico del mapa base según el estado HTTP de una tesela de prueba (o según el fallo de red).
 * MapTiler responde 403 con una imagen válida cuando la clave falta o se rechaza, por lo que Leaflet
 * NO dispara tileerror en ese caso: hay que sondear el estado explícitamente.
 * @param {number | null | undefined} estado Código HTTP; null/undefined si la petición falló sin respuesta legible.
 * @returns {{ tipo: 'ok' | 'clave_o_origen_rechazados' | 'limite' | 'servicio' | 'red', mensaje: string }}
 */
export function clasificarRespuestaTeselas(estado) {
  if (estado === 200) return { tipo: 'ok', mensaje: '' };
  if (estado === 401 || estado === 403) {
    return { tipo: 'clave_o_origen_rechazados', mensaje: 'MapTiler rechazó la clave o el origen de esta página. Revisa la clave y sus orígenes autorizados.' };
  }
  if (estado === 429) return { tipo: 'limite', mensaje: 'Se alcanzó el límite de uso del servicio de mapas. Inténtalo más tarde.' };
  if (Number.isFinite(estado) && estado >= 500) return { tipo: 'servicio', mensaje: 'El servicio de mapas no está disponible por ahora.' };
  return { tipo: 'red', mensaje: 'No se pudieron cargar las teselas del mapa (red, bloqueo del navegador o servicio).' };
}


// ══════════════════════════════════════════
//   REVALIDACIÓN DE DESTINOS Y SONDEOS COMPARTIDOS
// ══════════════════════════════════════════

/**
 * Comparte UNA sola ejecución en curso de una función asíncrona: mientras la primera llamada no
 * termina, las demás reciben la misma promesa en lugar de lanzar otra operación (por ejemplo un sondeo
 * HTTP por cada tesela fallida). Al terminar —con éxito o error— la siguiente llamada vuelve a ejecutar.
 * @template T
 * @param {(...args: any[]) => Promise<T> | T} fn
 * @returns {(...args: any[]) => Promise<T>}
 * @example const sondear = compartirEnCurso(consultar); await Promise.all([sondear(), sondear()]); // consultar 1 vez
 */
export function compartirEnCurso(fn) {
  let enCurso = null;
  return (...args) => {
    if (enCurso) return enCurso;
    enCurso = Promise.resolve()
      .then(() => fn(...args))
      .finally(() => { enCurso = null; });
    return enCurso;
  };
}

/** Destino de dirección guardada contra las direcciones vigentes de la sesión. */
function revalidarDestinoGuardado(destino, direcciones) {
  if (!destino || typeof destino !== 'object' || destino.tipo !== 'direccion_guardada') return destino;
  const id = destino.direccionId;
  const vigente = (Array.isArray(direcciones) ? direcciones : []).find((d) => d && claveId(d.id) === claveId(id));
  const nombre = textoPlano(destino.etiqueta) || 'guardada';
  if (!vigente) {
    // Se descartan las coordenadas antiguas: no se reutilizan datos de una dirección que ya no es de esta sesión.
    return {
      tipo: 'direccion_guardada',
      direccionId: id,
      etiqueta: destino.etiqueta,
      invalido: true,
      motivo: `La dirección «${nombre}» ya no está disponible en tu cuenta. Elige otro destino.`,
    };
  }
  const coords = leerCoordenadas(vigente);
  const etiqueta = textoPlano(vigente.alias) || textoPlano(vigente.etiqueta) || destino.etiqueta;
  if (!coords) {
    return {
      tipo: 'direccion_guardada',
      direccionId: id,
      etiqueta,
      invalido: true,
      motivo: `La dirección «${textoPlano(etiqueta) || 'guardada'}» no tiene coordenadas válidas. Elige otro destino.`,
    };
  }
  // Vigente y con coordenadas: se refrescan desde la dirección actual (ediciones y datos de la sesión vigente).
  return { tipo: 'direccion_guardada', direccionId: id, etiqueta, lat: coords.lat, lng: coords.lng };
}

/**
 * Revalida los destinos de dirección guardada del carrito (productos, su destino previo y servicios)
 * contra las direcciones VIGENTES de la sesión. Una dirección eliminada o que ya no pertenece a la sesión
 * pierde sus coordenadas y queda marcada `invalido: true` con un motivo: el resumen la bloquea y el
 * usuario debe elegir un destino válido. Una dirección vigente refresca sus coordenadas. No muta la entrada.
 * @param {{ items?: Array<object>, servicios?: Array<object>, direcciones?: Array<object> }} datos
 *   direcciones: las de la sesión actual, normalizadas (id, alias/etiqueta, lat, lng).
 * @returns {{ items: Array<object>, servicios: Array<object>, invalidos: Array<{ motivo: string, etiqueta: string }>,
 *   nuevosInvalidos: Array<{ motivo: string, etiqueta: string }>, modificado: boolean }}
 *   nuevosInvalidos: los que no estaban marcados antes (para avisar una sola vez).
 */
export function revalidarDestinos({ items = [], servicios = [], direcciones = [] } = {}) {
  const invalidos = [];
  const nuevosInvalidos = [];
  let modificado = false;

  const revisar = (destino) => {
    if (!destino || destino.tipo !== 'direccion_guardada') return destino;
    const nuevo = revalidarDestinoGuardado(destino, direcciones);
    if (nuevo.invalido) {
      const registro = { motivo: nuevo.motivo, etiqueta: textoPlano(nuevo.etiqueta) };
      if (!invalidos.some((x) => x.motivo === registro.motivo)) invalidos.push(registro);
      if (destino.invalido !== true && !nuevosInvalidos.some((x) => x.motivo === registro.motivo)) nuevosInvalidos.push(registro);
    }
    if (JSON.stringify(nuevo) !== JSON.stringify(destino)) modificado = true;
    return nuevo;
  };

  const itemsNuevos = (Array.isArray(items) ? items : []).map((item) => {
    if (!item || typeof item !== 'object') return item;
    const copia = { ...item, destino: revisar(item.destino) };
    if (item.destinoPrevio && item.destinoPrevio.tipo === 'direccion_guardada') {
      const previo = revalidarDestinoGuardado(item.destinoPrevio, direcciones);
      if (previo.invalido) { delete copia.destinoPrevio; modificado = true; } else {
        copia.destinoPrevio = previo;
        if (JSON.stringify(previo) !== JSON.stringify(item.destinoPrevio)) modificado = true;
      }
    }
    return copia;
  });
  const serviciosNuevos = (Array.isArray(servicios) ? servicios : []).map((servicio) => (
    servicio && typeof servicio === 'object' ? { ...servicio, destino: revisar(servicio.destino) } : servicio
  ));

  return { items: itemsNuevos, servicios: serviciosNuevos, invalidos, nuevosInvalidos, modificado };
}
