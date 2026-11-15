import { confirmar, solicitarTexto, conDisparador } from './dialogos.js';
/* ============================================
   AUTOTECH PRO — logistics-ecosystem.js
   Módulo logístico de la Fase 4 (window.LogisticsModule)
   ============================================
   Reexporta todo el núcleo puro (logistics-core.js) y agrega la parte que
   depende del navegador:
   - datos del ecosistema desde Supabase: Sucursales activas y
     Establecimientos_Visibles, con caché de 5 minutos y una sola petición
     compartida entre llamadas simultáneas;
   - Origen_Cliente discriminado: GPS del navegador o una dirección elegida
     explícitamente; si la fuente solicitada no es utilizable queda pendiente,
     sin seleccionar direcciones guardadas como respaldo;
   - estado que se recuerda entre recargas (localStorage): modo de origen,
     Estrategia, preferencia de recoger y Taller_Seleccionado.
   Reutiliza supabaseClient y showToast de app.js y currentUser de auth.js; no
   contiene credenciales. app.js no importa este módulo (crearía un ciclo,
   design.md D3): lo usa en tiempo de ejecución como window.LogisticsModule.
   ============================================ */

import { supabaseClient, showToast } from './app.js';
import { currentUser } from './auth.js';
import {
  ESTRATEGIAS,
  MAX_EDAD_GPS_MS,
  TIPOS_ESTABLECIMIENTO,
  coordenadaValida,
  crearFlujoBorradorManual,
  filtrarDirectorio,
  normalizarEstablecimiento,
  normalizarSucursal,
  resolverOrigen,
  escapeHTML,
  argumentoInline,
  clasificarGiro,
  cotizarServicio,
  calcularRutaRecta,
  calcularDistanciaKm,
  kmFacturable,
  telefonoParaEnlace,
  normalizarEstrellas,
  calcularPromedioOptimista,
  formatearMXN,
  construirConfigTeselas,
  construirConfigTeselasRespaldo,
  elegirConfigTeselas,
  textoReputacion,
  precioConIva,
  clasificarRespuestaTeselas,
  describirOrigen,
  etiquetaDistancia,
  compartirEnCurso,
  crearGestorUltimaSolicitud,
  detalleEventoOrigen,
  direccionElegidaInvalida,
  origenAptoParaDespacho,
  textoUbicacionAproximada,
} from './logistics-core.js';
import { AVISO_ALTA_NO_DISPONIBLE, esModuloAltaNoDisponible, validarSolicitudAlta, requiereCoberturaAlta, htmlActividadesAlta, htmlMisSolicitudesAltas, accionesAlta } from './alta-comercial-core.js';
import { CONFIG_MAPAS } from './config-publica.js';
import {
  abrirDialogo,
  cerrarDialogo,
  registrarCierreConEscape,
} from './ui-motion.js';

// Todo el núcleo forma parte de window.LogisticsModule (Req. 24.3).
// Ningún export propio de este módulo repite un nombre del núcleo.
export * from './logistics-core.js';

// ── CONSTANTES ─────────────────────────────

/** Vigencia de la caché del ecosistema y de la de direcciones guardadas: 5 minutos (Req. 22.4). */
const TTL_CACHE_MS = 5 * 60 * 1000;

/** Espera máxima de getCurrentPosition una vez concedido el permiso (Req. 8.4). */
const TIMEOUT_GPS_MS = 10 * 1000;

/**
 * Espera máxima total de una solicitud de GPS. El timeout de getCurrentPosition no corre
 * mientras el aviso de permiso del navegador sigue abierto, y algunos navegadores no llaman
 * a ningún callback si el usuario lo descarta: sin este límite la consulta quedaría pendiente.
 */
const ESPERA_MAXIMA_GPS_MS = 30 * 1000;

/** Opciones de getCurrentPosition: alta precisión, 10 s y posición en caché del navegador de hasta 5 min. */
const OPCIONES_GPS = Object.freeze({ enableHighAccuracy: true, timeout: TIMEOUT_GPS_MS, maximumAge: MAX_EDAD_GPS_MS });

/** Códigos de GeolocationPositionError (el 2, POSITION_UNAVAILABLE, cae en el caso general). */
const CODIGO_GPS_PERMISO_DENEGADO = 1;
const CODIGO_GPS_TIEMPO_AGOTADO = 3;

/** Motivos con los que Origen_Cliente.motivo explica por qué no se usó el GPS. */
const MOTIVOS_GPS = Object.freeze({
  PERMISO_PENDIENTE: 'permiso_pendiente', // permiso sin conceder y sin gesto del usuario: no se pidió
  PERMISO_DENEGADO: 'permiso_denegado', // código 1, o el navegador ya lo reporta como denegado
  NO_DISPONIBLE: 'gps_no_disponible', // código 2 o posición con coordenadas inválidas
  SIN_RESPUESTA: 'gps_sin_respuesta', // código 3 (10 s) o el navegador nunca respondió
  SIN_SOPORTE: 'gps_sin_soporte', // el navegador no tiene navigator.geolocation
  CONTEXTO_INSEGURO: 'contexto_inseguro', // la página no se sirve por https ni desde localhost
});

/** Duración de los avisos de GPS y de carga del ecosistema (textos largos). */
const DURACION_AVISO_GPS_MS = 7000;
const DURACION_AVISO_ECOSISTEMA_MS = 6000;

/** Claves de localStorage de este módulo. */
const CLAVES_ALMACEN = Object.freeze({
  ORIGEN: 'autotech_origen_v1', // { modo: 'pendiente' | 'gps' | 'dir' | 'manual', ... }
  ESTRATEGIA: 'autotech_estrategia_v1', // { estrategia }
  PREFERENCIA_RECOGER: 'autotech_preferencia_recoger_v1', // { refaccionariaId }
  TALLER: 'autotech_taller_destino_v1', // { id, nombre, lat, lng }
});

const MODO_PENDIENTE = 'pendiente';
const MODO_GPS = 'gps';
const MODO_DIRECCION = 'dir';
const MODO_MANUAL = 'manual';
const PREFIJO_MODO_DIRECCION = 'dir:';

/** Evento que emite auth.js al iniciar o restaurar la sesión y al cerrarla. */
const EVENTO_SESION = 'autotech:sesion';

const ESTRATEGIAS_VALIDAS = Object.freeze(Object.values(ESTRATEGIAS));
const ESTRATEGIA_PREDETERMINADA = ESTRATEGIAS.BARATO;
const ESTADOS_PERMISO = Object.freeze(['granted', 'prompt', 'denied']);
const LONGITUD_MAXIMA_NOMBRE_TALLER = 120;
const NOMBRE_TALLER_PREDETERMINADO = 'Taller seleccionado';
const ETIQUETA_DIRECCION_SIN_ALIAS = 'Dirección guardada';

// ── TIPOS ──────────────────────────────────

/**
 * Datos del ecosistema (salida de cargarDatosEcosistema).
 * @typedef {object} DatosEcosistema
 * @property {import('./logistics-core.js').UbicacionSucursal[]} sucursales Sucursales activas,
 *   normalizadas con normalizarSucursal y ordenadas por id.
 * @property {import('./logistics-core.js').UbicacionEstablecimiento[]} establecimientos
 *   Establecimientos_Visibles de los 4 tipos del ecosistema, normalizados con
 *   normalizarEstablecimiento y ordenados por id.
 * @property {number | null} cargadoEn Date.now() de la carga completa de la que salen los datos;
 *   null si todavía no hubo una (los datos pueden estar incompletos).
 * @property {object | null} error Error de Supabase o de red de esta consulta; null si todo cargó.
 */

/**
 * Dirección guardada (direcciones_clientes) lista para usarse como origen o destino.
 * @typedef {object} DireccionGuardada
 * @property {number} id
 * @property {string} alias
 * @property {number | null} lat null (junto con lng) si la dirección no tiene coordenadas válidas.
 * @property {number | null} lng
 * @property {string} etiqueta El alias o, si está vacío, 'Dirección guardada'. Sin escapar.
 */

/**
 * Taller_Seleccionado: destino de refacciones elegido en el Directorio o en el Panel_Auxilio.
 * @typedef {object} TallerSeleccionado
 * @property {number} id id de establecimientos_servicio.
 * @property {string} nombre Sin escapar.
 * @property {number | null} lat null (junto con lng) si el taller no tiene coordenadas válidas.
 * @property {number | null} lng
 */

// ── UTILIDADES ─────────────────────────────

/** Número finito, también desde una cadena numérica no vacía; null en cualquier otro caso. */
function numeroFinito(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  if (typeof valor === 'string' && valor.trim() !== '') {
    const numero = Number(valor);
    return Number.isFinite(numero) ? numero : null;
  }
  return null;
}

/** Id de la base (BIGSERIAL) como entero positivo; acepta su texto ('12', como en 'dir:12'). null si no lo es. */
function idEntero(valor) {
  const numero = typeof valor === 'string' && /^\s*\d+\s*$/.test(valor) ? Number(valor) : valor;
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

/** { lat, lng } de un objeto con lat/lng o latitud/longitud; null si faltan o salen de rango. */
function coordenadasDe(objeto) {
  if (!objeto || typeof objeto !== 'object') return null;
  const lat = numeroFinito(objeto.lat ?? objeto.latitud);
  const lng = numeroFinito(objeto.lng ?? objeto.longitud);
  return lat !== null && lng !== null && coordenadaValida(lat, lng) ? { lat, lng } : null;
}

/** Muestra un toast (texto plano) sin dejar que un fallo del DOM interrumpa a quien lo pidió. */
function avisar(mensaje, tipo, duracionMs) {
  try {
    showToast(mensaje, tipo, duracionMs);
  } catch (err) {
    console.warn('[Ecosistema] ⚠️ No se pudo mostrar el aviso:', mensaje, err);
  }
}

// ── ESTADO PERSISTIDO (localStorage) ───────

/** Valor JSON de una clave; null si no existe, no se puede leer o está dañado. */
function leerAlmacen(clave) {
  try {
    const texto = localStorage.getItem(clave);
    return texto === null ? null : JSON.parse(texto);
  } catch {
    return null;
  }
}

/** Guarda un valor JSON (null borra la clave). Si el navegador lo impide, el estado sigue en memoria. */
function escribirAlmacen(clave, valor) {
  try {
    if (valor === null) localStorage.removeItem(clave);
    else localStorage.setItem(clave, JSON.stringify(valor));
  } catch (err) {
    console.warn(`[Ecosistema] ⚠️ No se pudo guardar ${clave}; el valor se conserva solo en esta pestaña.`, err);
  }
}

/**
 * Modo de origen normalizado a partir del valor usado por el selector.
 * @param {unknown} valor
 * @returns {{ modo: 'pendiente' | 'gps' | 'dir' | 'manual', direccionId: number | null } | null}
 *   null si no es válido.
 */
function interpretarModoOrigen(valor) {
  if (valor === MODO_PENDIENTE || valor === MODO_GPS || valor === MODO_MANUAL) {
    return { modo: valor, direccionId: null };
  }
  if (typeof valor === 'string' && valor.startsWith(PREFIJO_MODO_DIRECCION)) {
    const direccionId = idEntero(valor.slice(PREFIJO_MODO_DIRECCION.length));
    if (direccionId !== null) return { modo: MODO_DIRECCION, direccionId };
  }
  return null;
}

/** Punto manual confirmado con la forma persistida; null si está incompleto o fuera de rango. */
function normalizarManualGuardado(manual) {
  const coordenadas = coordenadasDe(manual);
  const confirmadoEn = numeroFinito(manual?.confirmadoEn);
  if (!coordenadas || confirmadoEn === null || confirmadoEn < 0) return null;
  return { ...coordenadas, confirmadoEn };
}

/** Resultado pendiente de una restauración, sin confundir saneamiento genérico con la migración ref. */
function restauracionPendiente({ migrado = false, motivo = null } = {}) {
  return { modo: MODO_PENDIENTE, migrado, motivo };
}

/**
 * Restaura y normaliza únicamente `autotech_origen_v1`.
 * `ref` es una entrada heredada: se migra a pendiente y no conserva `direccionId`. Las preferencias
 * válidas mantienen su modo; las desconocidas se sanean a pendiente sin usar `ref_retirada`.
 * @returns {{ modo: 'pendiente' | 'gps' | 'dir' | 'manual', direccionId?: number,
 *   manual?: { lat: number, lng: number, confirmadoEn: number }, migrado: boolean, motivo: string | null }}
 */
function leerEstadoOrigen() {
  let texto;
  try {
    texto = localStorage.getItem(CLAVES_ALMACEN.ORIGEN);
  } catch {
    return restauracionPendiente({ motivo: 'almacen_no_disponible' });
  }
  if (texto === null) return restauracionPendiente();

  let guardado;
  try {
    guardado = JSON.parse(texto);
  } catch {
    escribirAlmacen(CLAVES_ALMACEN.ORIGEN, { modo: MODO_PENDIENTE });
    return restauracionPendiente({ motivo: 'preferencia_invalida' });
  }

  if (guardado?.modo === 'ref') {
    escribirAlmacen(CLAVES_ALMACEN.ORIGEN, { modo: MODO_PENDIENTE });
    return restauracionPendiente({ migrado: true, motivo: 'ref_retirada' });
  }

  let normalizado = null;
  if (guardado?.modo === MODO_PENDIENTE) normalizado = { modo: MODO_PENDIENTE };
  else if (guardado?.modo === MODO_GPS) normalizado = { modo: MODO_GPS };
  else if (guardado?.modo === MODO_DIRECCION) {
    const direccionId = idEntero(guardado.direccionId);
    if (direccionId !== null) normalizado = { modo: MODO_DIRECCION, direccionId };
  } else if (guardado?.modo === MODO_MANUAL) {
    const manual = normalizarManualGuardado(guardado.manual);
    if (manual) normalizado = { modo: MODO_MANUAL, manual };
  }

  if (!normalizado) {
    escribirAlmacen(CLAVES_ALMACEN.ORIGEN, { modo: MODO_PENDIENTE });
    return restauracionPendiente({ motivo: 'preferencia_invalida' });
  }

  const textoNormalizado = JSON.stringify(normalizado);
  if (texto !== textoNormalizado) escribirAlmacen(CLAVES_ALMACEN.ORIGEN, normalizado);
  return { ...normalizado, migrado: false, motivo: null };
}

/** Estrategia guardada; 'barato' si falta o no es válida. */
function leerEstrategia() {
  const estrategia = leerAlmacen(CLAVES_ALMACEN.ESTRATEGIA)?.estrategia;
  return ESTRATEGIAS_VALIDAS.includes(estrategia) ? estrategia : ESTRATEGIA_PREDETERMINADA;
}

/**
 * Taller con la forma persistida { id, nombre, lat, lng }; acepta un Establecimiento normalizado
 * (lat/lng) o una fila de establecimientos_servicio (latitud/longitud).
 * @param {unknown} taller
 * @returns {TallerSeleccionado | null} null si no tiene un id entero positivo.
 */
function normalizarTaller(taller) {
  if (!taller || typeof taller !== 'object') return null;
  const id = idEntero(taller.id);
  if (id === null) return null;
  const nombre = typeof taller.nombre === 'string'
    ? Array.from(taller.nombre.trim()).slice(0, LONGITUD_MAXIMA_NOMBRE_TALLER).join('').trim()
    : '';
  const coordenadas = coordenadasDe(taller);
  return {
    id,
    nombre: nombre || NOMBRE_TALLER_PREDETERMINADO,
    lat: coordenadas ? coordenadas.lat : null,
    lng: coordenadas ? coordenadas.lng : null,
  };
}

/** Estado en memoria, inicializado desde la preferencia de origen ya normalizada. */
const resultadoRestauracionOrigen = leerEstadoOrigen();
const { migrado: _origenMigrado, motivo: _motivoRestauracion, ...estadoOrigenInicial } = resultadoRestauracionOrigen;
let estadoOrigen = estadoOrigenInicial;
/** Sube con cada elección de origen: una respuesta GPS tardía no sustituye lo que la persona eligió mientras tanto. */
let versionEleccionOrigen = 0;
let estrategiaActiva = leerEstrategia();
let preferenciaRecoger = idEntero(leerAlmacen(CLAVES_ALMACEN.PREFERENCIA_RECOGER)?.refaccionariaId);
let tallerSeleccionado = normalizarTaller(leerAlmacen(CLAVES_ALMACEN.TALLER));

/**
 * Reemplaza el estado de origen y lo persiste. Cualquier cambio de modo invalida primero un
 * borrador manual abierto para que una confirmación tardía no pueda sobrescribir la nueva elección.
 */
function guardarEstadoOrigen(estado) {
  descartarBorradorManual({ causa: 'cambio_modo' });
  versionEleccionOrigen++;
  estadoOrigen = estado;
  escribirAlmacen(CLAVES_ALMACEN.ORIGEN, estado);
}

// ── DATOS DEL ECOSISTEMA ───────────────────

/** Última carga completa: { sucursales, establecimientos, cargadoEn }. */
let cacheEcosistema = null;
/** Consulta en curso, compartida por las llamadas simultáneas. */
let cargaEcosistemaEnCurso = null;
/** El aviso de error del ecosistema se muestra una sola vez por sesión de página. */
let avisoErrorEcosistemaMostrado = false;

/** true si la caché del ecosistema tiene menos de 5 minutos. */
function cacheEcosistemaVigente() {
  if (!cacheEcosistema) return false;
  // Los negocios DEMO se filtran al consultar: si el modo demo se conoce o cambia después, la caché ya no vale.
  if (cacheEcosistema.modoDemo !== (globalThis.window?.AUTOTECH_MODO_DEMO === true)) return false;
  const edad = Date.now() - cacheEcosistema.cargadoEn;
  return edad >= 0 && edad < TTL_CACHE_MS;
}

/** Copia con listas nuevas (mismos objetos) para que nadie reordene ni recorte la caché. */
function copiarDatosEcosistema({ sucursales, establecimientos, cargadoEn, error }) {
  return { sucursales: [...sucursales], establecimientos: [...establecimientos], cargadoEn, error };
}

/** Sucursales activas normalizadas (con id). */
function prepararSucursales(filas) {
  return (Array.isArray(filas) ? filas : [])
    .map(normalizarSucursal)
    .filter((sucursal) => sucursal.id !== null && sucursal.visible);
}

/**
 * Establecimientos_Visibles normalizados. `verificado` se filtra aquí y no en la consulta: sin
 * la Migracion_Fase4 la columna no existe y `.eq('verificado', true)` fallaría con 42703.
 * Descarta también los tipos que el ecosistema no reconoce (no tienen Giro ni tarjeta).
 */
function prepararEstablecimientos(filas) {
  const normalizados = (Array.isArray(filas) ? filas : []).map(normalizarEstablecimiento);
  const pendientes = normalizados.filter((establecimiento) => !establecimiento.visible).length;
  if (pendientes > 0) {
    console.info(`[Ecosistema] ℹ️ ${pendientes} establecimiento(s) pendiente(s) de verificación no se muestran.`);
  }
  const desconocidos = normalizados.filter(
    (establecimiento) => establecimiento.visible && !TIPOS_ESTABLECIMIENTO.includes(establecimiento.tipo),
  );
  if (desconocidos.length > 0) {
    console.warn('[Ecosistema] ⚠️ Establecimientos omitidos por tipo desconocido:', desconocidos.map(({ id, tipo }) => ({ id, tipo })));
  }
  return normalizados.filter((establecimiento) => establecimiento.id !== null
    && establecimiento.visible
    && TIPOS_ESTABLECIMIENTO.includes(establecimiento.tipo));
}

/** select('*') de las filas activas de una tabla; nunca lanza. */
async function consultarTabla(tabla, columnaActiva) {
  try {
    const { data, error } = await supabaseClient
      .from(tabla)
      .select('*')
      .eq(columnaActiva, true)
      .order('id', { ascending: true });
    return error ? { filas: null, error } : { filas: (data ?? []).filter(f => f.publicado_en !== null
      && (f.es_demo !== true || globalThis.window?.AUTOTECH_MODO_DEMO === true)), error: null };
  } catch (error) {
    return { filas: null, error };
  }
}

/** Aviso único por sesión cuando el ecosistema no carga. */
function avisarErrorEcosistema(hayDatosAnteriores) {
  if (avisoErrorEcosistemaMostrado) return;
  avisoErrorEcosistemaMostrado = true;
  avisar(
    hayDatosAnteriores
      ? 'No pudimos actualizar las refaccionarias y talleres en vivo; mostramos los últimos datos cargados.'
      : 'No pudimos cargar las refaccionarias y talleres en vivo. Puedes seguir comprando: el envío se calculará en el carrito.',
    'warning',
    DURACION_AVISO_ECOSISTEMA_MS,
  );
}

/** Consulta ambas tablas en paralelo; actualiza la caché solo si las dos responden. Nunca lanza. */
async function consultarEcosistema() {
  const anterior = cacheEcosistema;
  const [respuestaSucursales, respuestaEstablecimientos] = await Promise.all([
    consultarTabla('refaccionarias', 'activa'),
    consultarTabla('establecimientos_servicio', 'activo'),
  ]);
  const sucursales = respuestaSucursales.error
    ? (anterior?.sucursales ?? [])
    : prepararSucursales(respuestaSucursales.filas);
  const establecimientos = respuestaEstablecimientos.error
    ? (anterior?.establecimientos ?? [])
    : prepararEstablecimientos(respuestaEstablecimientos.filas);

  const error = respuestaSucursales.error ?? respuestaEstablecimientos.error;
  if (!error) {
    cacheEcosistema = { sucursales, establecimientos, cargadoEn: Date.now(), modoDemo: globalThis.window?.AUTOTECH_MODO_DEMO === true };
    console.log(`[Ecosistema] ✅ ${sucursales.length} sucursales y ${establecimientos.length} establecimientos cargados`);
    return { ...cacheEcosistema, error: null };
  }

  if (respuestaSucursales.error) console.error('[Ecosistema] ❌ Error al cargar refaccionarias:', respuestaSucursales.error);
  if (respuestaEstablecimientos.error) {
    console.error('[Ecosistema] ❌ Error al cargar establecimientos_servicio:', respuestaEstablecimientos.error);
  }
  avisarErrorEcosistema(anterior !== null);
  return { sucursales, establecimientos, cargadoEn: anterior?.cargadoEn ?? null, error };
}

/**
 * Sucursales activas (refaccionarias con activa = true) y Establecimientos_Visibles
 * (establecimientos_servicio con activo = true y verificado distinto de false) desde Supabase,
 * normalizados con normalizarSucursal / normalizarEstablecimiento (Req. 12.9).
 * - Caché en memoria de 5 minutos y una sola petición en curso compartida entre llamadas
 *   simultáneas (Req. 22.4). `forzar` ignora la caché, pero se une a una petición ya en curso.
 * - `verificado` se filtra en el cliente: sin la Migracion_Fase4 la columna no existe.
 * - Si una consulta falla, devuelve por lista los datos de la caché anterior (o una lista vacía)
 *   junto con `error`, y no actualiza la caché: la siguiente llamada reintenta. El aviso de error
 *   se muestra una sola vez por sesión. Nunca lanza.
 * @param {{ forzar?: boolean }} [opciones]
 * @returns {Promise<DatosEcosistema>} Listas nuevas en cada llamada; sus objetos se comparten con la
 *   caché y deben tratarse como de solo lectura.
 * @example const { sucursales, establecimientos, error } = await cargarDatosEcosistema();
 */
export async function cargarDatosEcosistema({ forzar = false } = {}) {
  if (!forzar && cacheEcosistemaVigente()) return copiarDatosEcosistema({ ...cacheEcosistema, error: null });
  if (!cargaEcosistemaEnCurso) {
    cargaEcosistemaEnCurso = consultarEcosistema().finally(() => {
      cargaEcosistemaEnCurso = null;
    });
  }
  return copiarDatosEcosistema(await cargaEcosistemaEnCurso);
}

/**
 * Sucursales activas normalizadas, listas para el motor del catálogo (construirCatalogoOfertas
 * acepta la forma normalizada: nombre, lat, lng). Usa la caché de cargarDatosEcosistema.
 * @returns {Promise<import('./logistics-core.js').UbicacionSucursal[]>} Lista vacía si el ecosistema no
 *   pudo cargarse: el catálogo entra en modo degradado (Req. 9.7).
 */
export async function obtenerSucursales() {
  const { sucursales } = await cargarDatosEcosistema();
  return sucursales;
}

/**
 * N de la insignia "🏭 +N Refaccionarias y Talleres en Vivo" y del contador "Puntos en Vivo":
 * Sucursales activas + Establecimientos_Visibles (Req. 4.3).
 * @returns {Promise<number>} Entero mayor que 0.
 * @throws {Error} Si no hay datos: la consulta falló sin una carga completa previa, o no hay
 *   ubicaciones visibles. El Hero muestra entonces la insignia sin número (Req. 4.4).
 */
export async function contarRedEnVivo() {
  const { sucursales, establecimientos, cargadoEn, error } = await cargarDatosEcosistema();
  if (error && cargadoEn === null) {
    throw new Error('[Ecosistema] No se pudo obtener el ecosistema para contar la red en vivo.', { cause: error });
  }
  const total = filtrarDirectorio([...sucursales, ...establecimientos]).length;
  if (total === 0) throw new Error('[Ecosistema] El ecosistema no tiene ubicaciones visibles.');
  return total;
}

// ── DIRECCIONES GUARDADAS ──────────────────

/** Direcciones del usuario en sesión: { usuarioId, direcciones, cargadoEn }. */
let cacheDirecciones = null;
/** Consulta de direcciones en curso: { usuarioId, promesa }. */
let cargaDireccionesEnCurso = null;

/** id del Usuario_Autenticado (currentUser de auth.js); null sin sesión. */
function usuarioActualId() {
  return currentUser?.id ?? null;
}

/** true si la caché de direcciones es del usuario actual y tiene menos de 5 minutos. */
function cacheDireccionesVigente() {
  const usuarioId = usuarioActualId();
  if (usuarioId === null || !cacheDirecciones || cacheDirecciones.usuarioId !== usuarioId) return false;
  const edad = Date.now() - cacheDirecciones.cargadoEn;
  return edad >= 0 && edad < TTL_CACHE_MS;
}

/**
 * Fila de direcciones_clientes → DireccionGuardada.
 * @returns {DireccionGuardada | null} null si la fila no tiene un id válido.
 */
function normalizarDireccion(fila) {
  const id = idEntero(fila?.id);
  if (id === null) return null;
  const alias = typeof fila.alias === 'string' ? fila.alias.trim() : '';
  const coordenadas = coordenadasDe(fila);
  return {
    id,
    alias,
    lat: coordenadas ? coordenadas.lat : null,
    lng: coordenadas ? coordenadas.lng : null,
    etiqueta: alias || ETIQUETA_DIRECCION_SIN_ALIAS,
  };
}

/** Consulta las direcciones con window.ProfileModule.obtenerDireccionesUsuario(); nunca lanza. */
/**
 * true si la ÚLTIMA consulta de direcciones falló (módulo ausente, error de red o sesión cambiada a mitad):
 * entonces una lista vacía NO significa que las direcciones se hayan eliminado.
 */
let ultimaConsultaDireccionesFallo = false;

async function consultarDirecciones(usuarioId) {
  let filas;
  try {
    if (typeof window.ProfileModule?.obtenerDireccionesUsuario !== 'function') {
      ultimaConsultaDireccionesFallo = true;
      console.warn('[Ecosistema] ⚠️ window.ProfileModule.obtenerDireccionesUsuario no está disponible; se omiten las direcciones guardadas.');
      return [];
    }
    filas = await window.ProfileModule.obtenerDireccionesUsuario();
  } catch (err) {
    console.error('[Ecosistema] ❌ Error al obtener las direcciones guardadas:', err);
    ultimaConsultaDireccionesFallo = true;
    return [];
  }
  // Si la sesión cambió durante la consulta, el resultado pertenece a otra cuenta: se descarta.
  if (usuarioActualId() !== usuarioId) { ultimaConsultaDireccionesFallo = true; return []; }
  ultimaConsultaDireccionesFallo = false;
  const direcciones = (Array.isArray(filas) ? filas : []).map(normalizarDireccion).filter(Boolean);
  cacheDirecciones = { usuarioId, direcciones, cargadoEn: Date.now() };
  return direcciones;
}

/**
 * Direcciones guardadas del Usuario_Autenticado (caché por sesión de 5 min, una consulta en curso
 * por usuario). Sin sesión devuelve una lista vacía sin consultar.
 * @param {{ forzar?: boolean }} [opciones]
 * @returns {Promise<DireccionGuardada[]>}
 */
async function obtenerDireccionesGuardadas({ forzar = false } = {}) {
  const usuarioId = usuarioActualId();
  if (usuarioId === null) return [];
  if (!forzar && cacheDireccionesVigente()) return cacheDirecciones.direcciones;
  if (cargaDireccionesEnCurso?.usuarioId !== usuarioId) {
    const promesa = consultarDirecciones(usuarioId).finally(() => {
      if (cargaDireccionesEnCurso?.promesa === promesa) cargaDireccionesEnCurso = null;
    });
    cargaDireccionesEnCurso = { usuarioId, promesa };
  }
  return cargaDireccionesEnCurso.promesa;
}

/**
 * Dirección elegida en #selector-origen ('dir:{id}'). Si no aparece en la caché, consulta de nuevo
 * una vez: pudo agregarse en "Mis ubicaciones" después de la última consulta.
 * @param {number} direccionId
 * @returns {Promise<DireccionGuardada | null>}
 */
async function buscarDireccionSeleccionada(direccionId) {
  const desdeCache = cacheDireccionesVigente();
  let encontrada = (await obtenerDireccionesGuardadas()).find((direccion) => direccion.id === direccionId);
  if (!encontrada && desdeCache) {
    encontrada = (await obtenerDireccionesGuardadas({ forzar: true })).find((direccion) => direccion.id === direccionId);
  }
  return encontrada ? { ...encontrada } : null;
}

/** Evento que avisa al catálogo, al carrito y al mapa de que el origen efectivo pudo cambiar. */
export const EVENTO_ORIGEN = 'autotech:origen';

/**
 * Origen vigente resuelto SOLO con lo que ya está en memoria (sin GPS, sin consultas): el punto
 * manual confirmado, el fix GPS vigente o la dirección elegida si está en la caché de la sesión.
 * Lo que no se conoce sin consultar queda pendiente; los consumidores vuelven a leer el origen.
 */
function origenConocidoSinConsultar() {
  switch (estadoOrigen.modo) {
    case MODO_MANUAL:
      return resolverOrigen({ modo: MODO_MANUAL, puntoManual: { ...estadoOrigen.manual, confirmed: true } });
    case MODO_GPS:
      return resolverOrigen({ modo: MODO_GPS, gps: fixGpsVigente(), ahora: Date.now() });
    case MODO_DIRECCION: {
      const enCache = cacheDireccionesVigente()
        ? cacheDirecciones.direcciones.find((direccion) => direccion.id === estadoOrigen.direccionId)
        : null;
      return resolverOrigen({ modo: obtenerModoOrigen(), direccionSeleccionada: enCache ? { ...enCache } : null });
    }
    default:
      return resolverOrigen({ modo: MODO_PENDIENTE });
  }
}

/**
 * Avisa a los demás módulos (sin acoplarlos) de que hay que recalcular con el origen vigente.
 * El detalle es siempre { motivo, estado, fuente } y nunca incluye coordenadas ni precisión.
 * @param {string} motivo
 * @param {object} [origen] Origen ya resuelto; por defecto, el conocido sin consultar.
 */
function emitirCambioOrigen(motivo, origen = origenConocidoSinConsultar()) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(EVENTO_ORIGEN, { detail: detalleEventoOrigen(motivo, origen) }));
}

/**
 * Direcciones vigentes de la sesión actual con un indicador de fiabilidad, para REVALIDAR destinos:
 * `ok` es false cuando la consulta falló (red, perfil no cargado, sesión cambiada a mitad). Entonces
 * `direcciones` no es concluyente y no debe usarse para dar por eliminada ninguna dirección.
 * Sin sesión devuelve { ok: true, direcciones: [] }: ninguna dirección pertenece a nadie.
 * @returns {Promise<{ ok: boolean, direcciones: Array<{ id: number, alias: string, lat: number | null, lng: number | null, etiqueta: string }> }>}
 */
export async function obtenerDireccionesVerificadas() {
  const usuarioId = usuarioActualId();
  if (usuarioId === null) return { ok: true, direcciones: [] };
  const lista = await obtenerDireccionesGuardadas();
  const ok = !ultimaConsultaDireccionesFallo || cacheDireccionesVigente();
  return { ok, direcciones: lista.map((direccion) => ({ ...direccion })) };
}

/**
 * Direcciones guardadas del Usuario_Autenticado, normalizadas: lat/lng son null cuando la fila no
 * tiene coordenadas válidas (un null de la base NO se convierte en 0). Sin sesión devuelve [].
 * Copias nuevas: modificarlas no altera la caché.
 * @returns {Promise<Array<{ id: number, alias: string, lat: number | null, lng: number | null, etiqueta: string }>>}
 */
export async function listarDireccionesGuardadas() {
  return (await obtenerDireccionesGuardadas()).map((direccion) => ({ ...direccion }));
}

// ── ORIGEN DEL CLIENTE (GPS) ───────────────

const EVIDENCIA_DETECCION_REAL = 'detección real';
const EVIDENCIA_COORDENADAS_SIMULADAS = '[coordenadas simuladas]';
const PERMISO_NO_DISPONIBLE = 'no_disponible';
const ORIGEN_PAGINA_NO_DISPONIBLE = 'no_disponible';
const ALCANCE_CONECTIVIDAD = 'indicador del navegador; no prueba el proveedor';
const PROVEEDOR_GEOLOCALIZACION = 'no expuesto por la Web Geolocation API';

/** Última posición GPS recibida: { lat, lng, timestamp, precisionM }. */
let ultimoFixGps = null;
/** Solicitud de GPS en curso, compartida para que el navegador muestre un solo aviso de permiso. */
let solicitudGpsEnCurso = null;
/** true si el usuario negó el permiso en esta sesión de página: no se vuelve a pedir sin un gesto. */
let permisoDenegadoEnSesion = false;
/** Historial local y efímero: nunca se persiste ni se envía a Supabase. */
const diagnosticosGeolocalizacion = [];
let secuenciaIntentosGeolocalizacion = 0;

/** Última posición si tiene 5 minutos o menos (Req. 8.7); null si no hay o ya venció. */
function fixGpsVigente() {
  if (!ultimoFixGps) return null;
  const edad = Date.now() - ultimoFixGps.timestamp;
  return edad >= 0 && edad <= MAX_EDAD_GPS_MS ? ultimoFixGps : null;
}

/**
 * Posición del navegador → fix GPS. maximumAge deja que el navegador entregue su propia posición
 * en caché (de hasta 5 min); la vigencia de AutoTech se cuenta desde que la recibe.
 * @returns {{ lat: number, lng: number, timestamp: number, precisionM: number | null } | null}
 */
function aFixGps(posicion) {
  const coords = posicion?.coords;
  const lat = coords?.latitude;
  const lng = coords?.longitude;
  if (!coordenadaValida(lat, lng)) return null;
  const precisionM = Number.isFinite(coords.accuracy) && coords.accuracy >= 0 ? coords.accuracy : null;
  return { lat, lng, timestamp: Date.now(), precisionM };
}

function navegadorTieneGeolocalizacion() {
  return typeof navigator !== 'undefined' && typeof navigator.geolocation?.getCurrentPosition === 'function';
}

/** Los navegadores solo comparten la ubicación en contextos seguros (https o localhost). */
function contextoInseguro() {
  return typeof window !== 'undefined' && window.isSecureContext === false;
}

/** Estado observado del permiso; `no_disponible` si Permissions API no lo expone o falla. */
async function consultarEstadoPermisoGps() {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.permissions?.query !== 'function') return PERMISO_NO_DISPONIBLE;
    const permiso = await navigator.permissions.query({ name: 'geolocation' });
    return ESTADOS_PERMISO.includes(permiso?.state) ? permiso.state : PERMISO_NO_DISPONIBLE;
  } catch {
    return PERMISO_NO_DISPONIBLE;
  }
}

/** Marca de procedencia del intento; el valor simulado solo lo pasan adaptadores automatizados. */
function normalizarEvidenciaGeolocalizacion(evidencia) {
  if (evidencia === undefined || evidencia === EVIDENCIA_DETECCION_REAL) return EVIDENCIA_DETECCION_REAL;
  if (evidencia === EVIDENCIA_COORDENADAS_SIMULADAS) return EVIDENCIA_COORDENADAS_SIMULADAS;
  throw new RangeError(`Evidencia de geolocalización inválida: ${String(evidencia)}`);
}

/** Copia defensiva de un diagnóstico, incluidas sus estructuras anidadas. */
function copiarDiagnosticoGeolocalizacion(diagnostico) {
  return {
    ...diagnostico,
    opcionesEfectivas: { ...diagnostico.opcionesEfectivas },
    conectividadObservada: { ...diagnostico.conectividadObservada },
    proveedor: { ...diagnostico.proveedor },
    error: diagnostico.error ? { ...diagnostico.error } : null,
  };
}

/** Observaciones iniciales que no consultan servicios ni contienen coordenadas. */
function crearDiagnosticoGeolocalizacion({ evidencia, iniciadoEn, permisoAntes }) {
  const origenPagina = typeof window !== 'undefined' && typeof window.location?.origin === 'string'
    ? window.location.origin
    : ORIGEN_PAGINA_NO_DISPONIBLE;
  const contextoSeguro = typeof window !== 'undefined' && typeof window.isSecureContext === 'boolean'
    ? window.isSecureContext
    : null;
  const navigatorOnLine = typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
    ? navigator.onLine
    : null;
  secuenciaIntentosGeolocalizacion += 1;
  return {
    evidencia,
    intentoId: `geo-${iniciadoEn}-${secuenciaIntentosGeolocalizacion}`,
    iniciadoEn,
    terminadoEn: null,
    origenPagina,
    contextoSeguro,
    apiGeolocalizacionDisponible: navegadorTieneGeolocalizacion(),
    permisoAntes,
    permisoDespues: PERMISO_NO_DISPONIBLE,
    opcionesEfectivas: { ...OPCIONES_GPS },
    conectividadObservada: { navigatorOnLine, alcance: ALCANCE_CONECTIVIDAD },
    proveedor: { estado: PROVEEDOR_GEOLOCALIZACION },
    resultado: null,
    error: null,
    coordenadasValidas: false,
    precisionM: null,
    causa: 'pendiente',
  };
}

/** Conserva solo el código y mensaje del error; nunca añade posición ni configuración de mapas. */
function errorParaDiagnostico(error, mensajePredeterminado = '') {
  const code = Number.isFinite(error?.code) ? Number(error.code) : null;
  const message = typeof error?.message === 'string' && error.message.trim() !== ''
    ? error.message
    : mensajePredeterminado;
  return { code, message };
}

/** Completa y registra localmente un snapshot factual. */
async function finalizarDiagnosticoGeolocalizacion(diagnostico, observaciones) {
  const permisoDespues = await consultarEstadoPermisoGps();
  const terminadoEn = Math.max(Date.now(), diagnostico.iniciadoEn);
  const snapshot = Object.freeze({
    ...diagnostico,
    ...observaciones,
    terminadoEn,
    permisoDespues,
    opcionesEfectivas: Object.freeze({ ...diagnostico.opcionesEfectivas }),
    conectividadObservada: Object.freeze({ ...diagnostico.conectividadObservada }),
    proveedor: Object.freeze({ ...diagnostico.proveedor }),
    error: observaciones.error ? Object.freeze({ ...observaciones.error }) : null,
  });
  diagnosticosGeolocalizacion.push(snapshot);
  console.info('[Geolocalización] Diagnóstico factual:', copiarDiagnosticoGeolocalizacion(snapshot));
  return snapshot;
}

/**
 * Devuelve copias del historial de esta pestaña. No incluye estado MapTiler ni coordenadas exactas.
 * @returns {Array<object>}
 */
export function obtenerDiagnosticosGeolocalizacion() {
  return diagnosticosGeolocalizacion.map(copiarDiagnosticoGeolocalizacion);
}

/** Motivo de un GeolocationPositionError. */
function motivoDeErrorGps(error) {
  if (error?.code === CODIGO_GPS_PERMISO_DENEGADO) return MOTIVOS_GPS.PERMISO_DENEGADO;
  if (error?.code === CODIGO_GPS_TIEMPO_AGOTADO) return MOTIVOS_GPS.SIN_RESPUESTA;
  return MOTIVOS_GPS.NO_DISPONIBLE;
}

/**
 * Aviso pendiente de un intento de GPS fallido. Lo comparten las llamadas que esperan la misma
 * solicitud; `mostrado` evita repetir el toast.
 */
function crearAviso(motivo, { vencido = false } = {}) {
  return { motivo, vencido, mostrado: false };
}

/**
 * Llama a getCurrentPosition una sola vez para todas las llamadas simultáneas y registra un solo
 * diagnóstico por intento efectivo del navegador.
 * @returns {Promise<{ fix: object | null, motivo: string | null, aviso: object | null }>} Nunca rechaza.
 */
function pedirPosicionAlNavegador({ evidencia, iniciadoEn, permisoAntes }) {
  if (solicitudGpsEnCurso) return solicitudGpsEnCurso;
  const diagnostico = crearDiagnosticoGeolocalizacion({ evidencia, iniciadoEn, permisoAntes });
  solicitudGpsEnCurso = new Promise((resolver) => {
    let resuelta = false;
    let vigilante = null;
    const terminar = async (resultado, observaciones) => {
      if (resuelta) return;
      resuelta = true;
      clearTimeout(vigilante);
      const diagnosticoFinal = await finalizarDiagnosticoGeolocalizacion(diagnostico, observaciones);
      resolver({ ...resultado, diagnostico: diagnosticoFinal });
    };
    vigilante = setTimeout(() => {
      console.warn('[Ecosistema] ⚠️ El navegador no respondió a la solicitud de GPS.');
      terminar(
        { fix: null, motivo: MOTIVOS_GPS.SIN_RESPUESTA, aviso: crearAviso(MOTIVOS_GPS.SIN_RESPUESTA, { vencido: true }) },
        {
          resultado: 'sin_respuesta',
          error: { code: null, message: 'El navegador no invocó callbacks dentro del tiempo máximo.' },
          coordenadasValidas: false,
          precisionM: null,
          causa: 'pendiente',
        },
      );
    }, ESPERA_MAXIMA_GPS_MS);
    try {
      navigator.geolocation.getCurrentPosition(
        (posicion) => {
          const fix = aFixGps(posicion);
          if (!fix) {
            terminar(
              { fix: null, motivo: MOTIVOS_GPS.NO_DISPONIBLE, aviso: crearAviso(MOTIVOS_GPS.NO_DISPONIBLE) },
              {
                resultado: 'error',
                error: { code: null, message: 'La posición recibida no contiene coordenadas válidas.' },
                coordenadasValidas: false,
                precisionM: null,
                causa: 'pendiente',
              },
            );
            return;
          }
          // Una respuesta tardía (después del límite de espera) también queda para la siguiente consulta.
          ultimoFixGps = fix;
          permisoDenegadoEnSesion = false;
          terminar(
            { fix, motivo: null, aviso: null },
            {
              resultado: 'exito',
              error: null,
              coordenadasValidas: true,
              precisionM: fix.precisionM,
              causa: null,
            },
          );
          // El carrito abierto y el mapa recalculan con la posición real recién llegada. Si el
          // usuario ya eligió otro modo (pendiente, dirección o manual), el callback tardío solo
          // guarda el fix: no avisa ni reemplaza esa elección posterior.
          if (estadoOrigen.modo === MODO_GPS) emitirCambioOrigen('gps');
        },
        (error) => {
          const motivo = motivoDeErrorGps(error);
          if (motivo === MOTIVOS_GPS.PERMISO_DENEGADO) permisoDenegadoEnSesion = true;
          console.warn(`[Ecosistema] ⚠️ GPS no disponible (código ${error?.code ?? 'desconocido'}):`, error?.message ?? '');
          terminar(
            { fix: null, motivo, aviso: crearAviso(motivo) },
            {
              resultado: 'error',
              error: errorParaDiagnostico(error, 'El navegador informó un error de geolocalización.'),
              coordenadasValidas: false,
              precisionM: null,
              causa: 'pendiente',
            },
          );
        },
        OPCIONES_GPS,
      );
    } catch (error) {
      console.warn('[Ecosistema] ⚠️ getCurrentPosition lanzó un error:', error);
      terminar(
        { fix: null, motivo: MOTIVOS_GPS.NO_DISPONIBLE, aviso: crearAviso(MOTIVOS_GPS.NO_DISPONIBLE) },
        {
          resultado: 'excepcion',
          error: errorParaDiagnostico(error, 'getCurrentPosition lanzó una excepción.'),
          coordenadasValidas: false,
          precisionM: null,
          causa: 'pendiente',
        },
      );
    }
  }).finally(() => {
    solicitudGpsEnCurso = null;
  });
  return solicitudGpsEnCurso;
}

/** Registra un fallo previo a getCurrentPosition sin atribuir una causa ambiental no demostrada. */
async function registrarFalloPrevioGps({ evidencia, iniciadoEn, permisoAntes, resultado, mensaje }) {
  const diagnostico = crearDiagnosticoGeolocalizacion({ evidencia, iniciadoEn, permisoAntes });
  return finalizarDiagnosticoGeolocalizacion(diagnostico, {
    resultado,
    error: { code: null, message: mensaje },
    coordenadasValidas: false,
    precisionM: null,
    causa: 'pendiente',
  });
}

/**
 * Intento de obtener el GPS. Sin `solicitarPermiso` solo se llama al navegador si el permiso ya
 * está concedido, de modo que su aviso de permiso nunca aparece sin un gesto del usuario (D6).
 * @param {{ solicitarPermiso: boolean, evidencia: 'detección real' | '[coordenadas simuladas]' }} opciones
 * @returns {Promise<{ fix: object | null, motivo: string | null, aviso: object | null }>}
 */
async function obtenerPosicionGps({ solicitarPermiso, evidencia }) {
  const vigente = fixGpsVigente();
  if (vigente) return { fix: vigente, motivo: null, aviso: null };

  const iniciadoEn = Date.now();
  const permisoAntes = await consultarEstadoPermisoGps();
  if (!navegadorTieneGeolocalizacion()) {
    const motivo = MOTIVOS_GPS.SIN_SOPORTE;
    const diagnostico = await registrarFalloPrevioGps({
      evidencia,
      iniciadoEn,
      permisoAntes,
      resultado: 'error',
      mensaje: 'La Web Geolocation API no está disponible en este navegador.',
    });
    return { fix: null, motivo, aviso: solicitarPermiso ? crearAviso(motivo) : null, diagnostico };
  }
  if (contextoInseguro()) {
    const motivo = MOTIVOS_GPS.CONTEXTO_INSEGURO;
    const diagnostico = await registrarFalloPrevioGps({
      evidencia,
      iniciadoEn,
      permisoAntes,
      resultado: 'error',
      mensaje: 'La página no se encuentra en un contexto seguro para solicitar geolocalización.',
    });
    return { fix: null, motivo, aviso: solicitarPermiso ? crearAviso(motivo) : null, diagnostico };
  }
  if (permisoAntes !== 'granted' && !solicitarPermiso) {
    const denegado = permisoAntes === 'denied' || permisoDenegadoEnSesion;
    return { fix: null, motivo: denegado ? MOTIVOS_GPS.PERMISO_DENEGADO : MOTIVOS_GPS.PERMISO_PENDIENTE, aviso: null };
  }
  return pedirPosicionAlNavegador({ evidencia, iniciadoEn, permisoAntes });
}

/** Texto del aviso de GPS fallido: el origen queda pendiente, sin respaldo automático. */
function textoAvisoGps(aviso) {
  const pendiente = 'Ubicación pendiente. Elige una dirección guardada o vuelve a intentar el GPS para calcular distancias y envío.';
  switch (aviso.motivo) {
    case MOTIVOS_GPS.PERMISO_DENEGADO:
      return {
        tipo: 'warning',
        texto: `Permiso de ubicación denegado. ${pendiente} Para usar tu GPS, actívalo en la configuración del sitio de tu navegador.`,
      };
    case MOTIVOS_GPS.SIN_RESPUESTA:
      return {
        tipo: 'warning',
        texto: aviso.vencido
          ? `No recibimos tu ubicación a tiempo. ${pendiente}`
          : `Tu GPS no respondió en ${TIMEOUT_GPS_MS / 1000} segundos. ${pendiente}`,
      };
    case MOTIVOS_GPS.SIN_SOPORTE:
      return { tipo: 'info', texto: `Tu navegador no permite obtener tu ubicación. ${pendiente}` };
    case MOTIVOS_GPS.CONTEXTO_INSEGURO:
      return { tipo: 'warning', texto: `Tu navegador solo comparte la ubicación en páginas seguras (https). ${pendiente}` };
    default:
      return { tipo: 'warning', texto: `Tu GPS no está disponible en este momento. ${pendiente}` };
  }
}

/** Muestra una sola vez el aviso de un intento de GPS fallido. */
function avisarFallaGps(aviso) {
  if (!aviso || aviso.mostrado) return;
  aviso.mostrado = true;
  const { texto, tipo } = textoAvisoGps(aviso);
  avisar(texto, tipo, DURACION_AVISO_GPS_MS);
}

/**
 * Resuelve el Origen_Cliente con el contrato discriminado del núcleo.
 * - Modo `dir:{id}`: lee las direcciones de la sesión únicamente para validar esa fila exacta.
 * - Modo `manual`: restaura solo un punto confirmado y validado que ya exista en la preferencia.
 * - Modo `gps`: intenta obtener una posición real; cualquier ausencia o fallo devuelve pendiente
 *   sin leer direcciones guardadas.
 * - Modo `pendiente`: no solicita ni fabrica coordenadas.
 * @param {object} [opciones]
 * @param {boolean} [opciones.solicitarPermiso=false]
 * @param {boolean} [opciones.silencioso=false]
 * @param {string} [opciones.modo] `pendiente`, `gps`, `dir:{id}` o `manual` confirmado.
 * @param {'detección real'|'[coordenadas simuladas]'} [opciones.evidencia]
 *   Las pruebas deben pasar explícitamente `[coordenadas simuladas]`; producción usa `detección real`.
 * @returns {Promise<import('./logistics-core.js').OrigenCliente>}
 * @throws {RangeError} Si `modo` o `evidencia` no pertenecen a sus contratos.
 */
export async function obtenerCoordenadasCliente({ solicitarPermiso = false, silencioso = false, modo, evidencia } = {}) {
  const valorModo = modo ?? (solicitarPermiso ? MODO_GPS : obtenerModoOrigen());
  const consulta = interpretarModoOrigen(valorModo);
  if (!consulta) {
    throw new RangeError(`obtenerCoordenadasCliente: modo de origen inválido (${String(valorModo)}); se espera 'pendiente', 'gps', 'manual' o 'dir:{id}'`);
  }
  if (consulta.modo === MODO_PENDIENTE) return resolverOrigen({ modo: MODO_PENDIENTE });
  if (consulta.modo === MODO_MANUAL) {
    return resolverOrigen({
      modo: MODO_MANUAL,
      puntoManual: estadoOrigen.modo === MODO_MANUAL
        ? { ...estadoOrigen.manual, confirmed: true }
        : null,
    });
  }
  if (consulta.modo === MODO_DIRECCION) {
    const direccionSeleccionada = await buscarDireccionSeleccionada(consulta.direccionId);
    return resolverOrigen({ modo: `${PREFIJO_MODO_DIRECCION}${consulta.direccionId}`, direccionSeleccionada });
  }

  const evidenciaNormalizada = normalizarEvidenciaGeolocalizacion(evidencia);
  const eleccionAntes = versionEleccionOrigen;
  const intento = await obtenerPosicionGps({
    solicitarPermiso: solicitarPermiso === true,
    evidencia: evidenciaNormalizada,
  });
  // Si mientras el navegador respondía la persona eligió otro origen (punto en el mapa o dirección), manda ese.
  if (versionEleccionOrigen !== eleccionAntes && obtenerModoOrigen() !== MODO_GPS) {
    return obtenerCoordenadasCliente({ silencioso: true, modo: obtenerModoOrigen() });
  }
  const origen = resolverOrigen({
    modo: MODO_GPS,
    gps: intento.fix ?? { motivo: intento.motivo },
    ahora: Date.now(),
  });
  if (!silencioso) avisarFallaGps(intento.aviso);
  return origen;
}

// ── MODO DE ORIGEN, ESTRATEGIA, RECOGER Y TALLER ──

/**
 * Fija y persiste un modo normalizado. Cambiar de modo reemplaza el payload completo para impedir
 * que una dirección o un punto manual obsoletos actúen después como respaldo.
 * @param {string} valor `pendiente`, `gps`, `dir:{id}` o `manual` ya confirmado.
 * @returns {string} El modo guardado, con la forma de obtenerModoOrigen().
 * @throws {RangeError} Si el modo no es válido o se pide `manual` sin un punto confirmado guardado.
 */
export function establecerModoOrigen(valor) {
  const interpretado = interpretarModoOrigen(valor);
  if (!interpretado) {
    throw new RangeError(`establecerModoOrigen: modo de origen inválido (${String(valor)}); se espera 'pendiente', 'gps', 'manual' o 'dir:{id}'`);
  }
  if (interpretado.modo === MODO_MANUAL && estadoOrigen.modo !== MODO_MANUAL) {
    throw new RangeError('establecerModoOrigen: no hay una ubicación manual confirmada para restaurar');
  }

  const modoAnterior = obtenerModoOrigen();
  if (interpretado.modo === MODO_DIRECCION) {
    guardarEstadoOrigen({ modo: MODO_DIRECCION, direccionId: interpretado.direccionId });
  } else if (interpretado.modo === MODO_MANUAL) {
    guardarEstadoOrigen({ modo: MODO_MANUAL, manual: { ...estadoOrigen.manual } });
  } else {
    guardarEstadoOrigen({ modo: interpretado.modo });
  }
  const modoNuevo = obtenerModoOrigen();
  if (modoNuevo !== modoAnterior) emitirCambioOrigen('modo');
  return modoNuevo;
}

/** Resultado de la restauración inicial; permite distinguir la migración exclusiva de `ref`. */
export function obtenerResultadoRestauracionOrigen() {
  return { ...resultadoRestauracionOrigen };
}

/**
 * Modo de origen guardado y normalizado.
 * @returns {string} `pendiente`, `gps`, `manual` o `dir:{id}`.
 */
export function obtenerModoOrigen() {
  return estadoOrigen.modo === MODO_DIRECCION
    ? `${PREFIJO_MODO_DIRECCION}${estadoOrigen.direccionId}`
    : estadoOrigen.modo;
}

/**
 * Fija la Estrategia del catálogo (#filtro-optimizacion) y la recuerda entre recargas. No limpia
 * la preferencia de recoger: quien cambia la Estrategia decide si llamar a establecerPreferenciaRecoger(null).
 * @param {'barato' | 'rapida' | 'recoger'} estrategia Uno de ESTRATEGIAS.
 * @returns {string} La Estrategia guardada.
 * @throws {RangeError} Si la Estrategia es desconocida.
 */
export function establecerEstrategiaActiva(estrategia) {
  if (!ESTRATEGIAS_VALIDAS.includes(estrategia)) {
    throw new RangeError(`establecerEstrategiaActiva: Estrategia desconocida (${String(estrategia)}); se espera barato, rapida o recoger`);
  }
  estrategiaActiva = estrategia;
  escribirAlmacen(CLAVES_ALMACEN.ESTRATEGIA, { estrategia });
  return estrategia;
}

/**
 * Estrategia guardada del catálogo.
 * @returns {'barato' | 'rapida' | 'recoger'} 'barato' si el usuario no eligió otra.
 */
export function obtenerEstrategiaActiva() {
  return estrategiaActiva;
}

/**
 * Recuerda la Sucursal en la que el usuario eligió "Recoger aquí $0": los productos que agregue
 * después reciben el destino recoger_tienda (Req. 16.3). null o undefined la limpia.
 * @param {number | string | null} refaccionariaId id de refaccionarias.
 * @returns {number | null} El id guardado, o null si se limpió.
 * @throws {RangeError} Si el id no es un entero positivo.
 */
export function establecerPreferenciaRecoger(refaccionariaId) {
  if (refaccionariaId === null || refaccionariaId === undefined) {
    preferenciaRecoger = null;
    escribirAlmacen(CLAVES_ALMACEN.PREFERENCIA_RECOGER, null);
    return null;
  }
  const id = idEntero(refaccionariaId);
  if (id === null) {
    throw new RangeError(`establecerPreferenciaRecoger: id de Sucursal inválido (${String(refaccionariaId)})`);
  }
  preferenciaRecoger = id;
  escribirAlmacen(CLAVES_ALMACEN.PREFERENCIA_RECOGER, { refaccionariaId: id });
  return id;
}

/**
 * Sucursal de la preferencia de recoger.
 * @returns {number | null} id de refaccionarias, o null si no hay preferencia.
 */
export function obtenerPreferenciaRecoger() {
  return preferenciaRecoger;
}

/**
 * Fija el Taller_Seleccionado (destino de refacciones) y lo recuerda entre recargas. Acepta
 * { id, nombre, lat, lng }, un Establecimiento normalizado o una fila con latitud/longitud; guarda
 * solo esos 4 campos (lat/lng en null si no son válidas). null o undefined lo limpia.
 * @param {{ id: number | string, nombre?: string, lat?: number, lng?: number } | null} taller
 * @returns {TallerSeleccionado | null} Copia de lo guardado, o null si se limpió.
 * @throws {RangeError} Si el taller no tiene un id entero positivo.
 */
export function establecerTallerSeleccionado(taller) {
  if (taller === null || taller === undefined) {
    tallerSeleccionado = null;
    escribirAlmacen(CLAVES_ALMACEN.TALLER, null);
    return null;
  }
  const normalizado = normalizarTaller(taller);
  if (!normalizado) {
    throw new RangeError('establecerTallerSeleccionado: se espera un taller con id entero positivo ({ id, nombre, lat, lng })');
  }
  tallerSeleccionado = normalizado;
  escribirAlmacen(CLAVES_ALMACEN.TALLER, normalizado);
  return { ...normalizado };
}

/**
 * Taller_Seleccionado guardado.
 * @returns {TallerSeleccionado | null} Copia nueva, o null si no hay taller seleccionado.
 */
export function obtenerTallerSeleccionado() {
  return tallerSeleccionado ? { ...tallerSeleccionado } : null;
}

// ── SESIÓN ─────────────────────────────────

/**
 * autotech:sesion (auth.js): las direcciones guardadas se vuelven a consultar. Al cerrar sesión,
 * una dirección elegida deja de pertenecer al contexto actual y el origen pasa a pendiente.
 */
/** Solo la última revalidación de la dirección elegida puede invalidarla (última solicitud gana). */
const gestorRevalidacionDireccion = crearGestorUltimaSolicitud();

/**
 * Si el modo es `dir:{id}`, comprueba con una consulta concluyente que esa fila exacta sigue en la
 * sesión con coordenadas; si no, el origen pasa a pendiente SIN elegir otra dirección. Un fallo de
 * consulta no invalida, y una revalidación superada por otra o por un cambio de modo no aplica.
 */
async function revalidarDireccionElegida() {
  const token = gestorRevalidacionDireccion.iniciar();
  if (estadoOrigen.modo !== MODO_DIRECCION) return;
  const modoRevisado = obtenerModoOrigen();
  let consulta = null;
  try {
    consulta = await obtenerDireccionesVerificadas();
  } catch (err) {
    console.warn('[Ecosistema] ⚠️ No se pudo revalidar la dirección elegida:', err?.message ?? err);
  }
  if (!gestorRevalidacionDireccion.esVigente(token) || obtenerModoOrigen() !== modoRevisado) return;
  if (direccionElegidaInvalida(modoRevisado, consulta)) guardarEstadoOrigen({ modo: MODO_PENDIENTE });
}

/**
 * autotech:sesion (auth.js): las direcciones guardadas se vuelven a consultar. Al cerrar sesión, una
 * dirección elegida deja de pertenecer al contexto actual y el origen pasa a pendiente; al iniciar
 * otra sesión, la dirección elegida se revalida contra la cuenta nueva. Emite un solo aviso.
 */
async function manejarCambioSesion(evento) {
  if (usuarioFormularioAlta !== (currentUser?.id ?? null)) limpiarSesionAlta();
  cacheDirecciones = null;
  cargaDireccionesEnCurso = null;
  const detalle = evento?.detail;
  const autenticado = typeof detalle?.autenticado === 'boolean' ? detalle.autenticado : usuarioActualId() !== null;
  if (!autenticado) {
    gestorRevalidacionDireccion.invalidar();
    if (estadoOrigen.modo === MODO_DIRECCION) guardarEstadoOrigen({ modo: MODO_PENDIENTE });
    // Las ubicaciones del mapa y la de la dirección privada de la cuenta que salió ya no aplican.
    ubicacionRegistro = null;
  } else {
    await revalidarDireccionElegida();
  }
  emitirCambioOrigen('sesion');
}

/**
 * autotech:direcciones (customer-profile.js): se agregó o eliminó una ubicación → consultar de nuevo.
 * Si la dirección elegida desapareció o perdió sus coordenadas, el origen pasa a pendiente.
 */
async function manejarCambioDirecciones() {
  cacheDirecciones = null;
  cargaDireccionesEnCurso = null;
  await revalidarDireccionElegida();
  emitirCambioOrigen('direcciones');
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener(EVENTO_SESION, manejarCambioSesion);
  window.addEventListener('autotech:direcciones', manejarCambioDirecciones);
}

// ══════════════════════════════════════════
//   MAPA EN VIVO Y DIRECTORIO (tarea 4.5)
// ══════════════════════════════════════════

// Mapa base: MapTiler (raster XYZ), configurado en config-publica.js. Ver construirConfigTeselas().
const EMOJI_GIRO = Object.freeze({ refaccionaria: '🟠', taller: '🔵', vulcanizadora: '🟢', grua: '🟣', otro: '⚪' });
const NOMBRE_GIRO = Object.freeze({ refaccionaria: 'Refaccionaria', taller: 'Taller', vulcanizadora: 'Vulcanizadora', grua: 'Grúa', otro: 'Servicio' });

let mapa = null;
let capaMarcadores = null;
let capaRuta = null;
let marcadorOrigen = null;
let circuloPrecisionOrigen = null;
/** Marcador efímero de un punto manual todavía no confirmado; nunca representa el origen activo. */
let marcadorBorradorManual = null;
/** Estado manual aislado de origenMapa y del selector genérico de negocios/grúa. */
const flujoBorradorManual = crearFlujoBorradorManual();
let ubicacionesMapa = [];
let origenMapa = null;
const filtrosMapa = { giro: 'todos', solo24h: false, soloMovil: false };
/** Promesa pendiente exclusiva del selector genérico usado por negocios y destinos de grúa. */
let seleccionPendiente = null;
/** Marcadores por clave de ubicación ('refaccionaria:1'), para abrir su popup desde la tarjeta o el catálogo. */
const marcadoresPorClave = new Map();
/** Estado del mapa base para mostrar un solo aviso (no uno por tesela). */
// Capa base y logotipo vigentes: si MapTiler rechaza la clave fuera de producción se cambian por el respaldo.
let capaBase = null, controlLogoMapa = null;
const estadoMapaBase = { sondeado: false, huboErrorTesela: false, avisoMostrado: false, tipo: 'ok', ultimoDiagnostico: null, ultimoEstado: null, ultimoSondeoEn: 0 };
/** Un diagnóstico reciente se reutiliza en vez de sondear otra vez por cada ráfaga de errores de tesela. */
const VIGENCIA_SONDEO_MAPA_MS = 30 * 1000;

/** Clave única de una ubicación del ecosistema ('refaccionaria:1', 'establecimiento:4'). */
function claveUbicacion(u) {
  return `${u.entidad}:${u.id}`;
}

/** Busca una ubicación cargada por entidad e id. */
function buscarUbicacion(entidad, id) {
  return ubicacionesMapa.find((u) => u.entidad === entidad && String(u.id) === String(id)) || null;
}

/** true cuando el origen confirmado contiene coordenadas de cliente válidas. */
function origenConfirmadoEnMapa(origen) {
  return origen?.estado === 'confirmada' && coordenadaValida(origen.lat, origen.lng);
}

/** Km facturable desde el origen del mapa; null si falta alguna coordenada. */
function kmDesdeOrigen(u) {
  if (!origenConfirmadoEnMapa(origenMapa) || u.lat === null || u.lng === null) return null;
  return kmFacturable(calcularDistanciaKm(origenMapa.lat, origenMapa.lng, u.lat, u.lng));
}

/** Texto de calificación "⭐ 4.80 (12)". */
function textoCalificacion(u) {
  return textoReputacion(u);
}

/** Texto persistente del origen efectivo dentro del modal del mapa. */
function pintarOrigenMapa() {
  const el = document.getElementById('ecosystem-origen-texto');
  if (!el) return;
  const d = describirOrigen(origenMapa);
  el.textContent = d.fuente === 'pendiente'
    ? d.titulo
    : `📍 Origen: ${d.titulo}. ${d.detalle}`;
}

/** Resuelve el origen vigente (sin pedir permisos ni mostrar avisos) para el mapa. */
async function actualizarOrigenMapa() {
  try {
    origenMapa = await obtenerCoordenadasCliente({ silencioso: true, modo: obtenerModoOrigen() });
  } catch (err) {
    origenMapa = resolverOrigen({ modo: MODO_PENDIENTE });
  }
  pintarOrigenMapa();
}

/** Abre el modal del mapa, carga datos, pinta el Directorio y crea Leaflet de forma perezosa. */
export async function abrirMapaEcosistema() {
  abrirDialogo('ecosystem-map-modal');
  const { sucursales, establecimientos, error } = await cargarDatosEcosistema();
  ubicacionesMapa = [...sucursales, ...establecimientos];
  await actualizarOrigenMapa();
  if (error && ubicacionesMapa.length === 0) {
    showToast('No se pudo cargar el ecosistema. Intenta de nuevo más tarde.', 'error');
  }
  inicializarMapa();
  renderDirectorio();
}

/**
 * Abre el mapa para comprobar el origen explícito vigente y centra exactamente sus coordenadas.
 * El marcador conserva su procedencia; GPS puede incluir un círculo con la precisión informada.
 * Con ubicación pendiente se conserva el directorio comercial, pero no se crea marcador de cliente.
 * @returns {Promise<boolean>} true si se pudo centrar un origen confirmado.
 */
export async function comprobarOrigenEnMapa() {
  await abrirMapaEcosistema();
  if (!origenConfirmadoEnMapa(origenMapa) || !mapa) return false;
  mapa.setView([origenMapa.lat, origenMapa.lng], Math.max(mapa.getZoom(), 16), { animate: false });
  if (marcadorOrigen && typeof marcadorOrigen.openPopup === 'function') marcadorOrigen.openPopup();
  return true;
}

/** Retira únicamente el marcador provisional; los marcadores del origen y comercios permanecen. */
function retirarMarcadorBorradorManual() {
  if (marcadorBorradorManual && typeof marcadorBorradorManual.remove === 'function') marcadorBorradorManual.remove();
  marcadorBorradorManual = null;
}

/** Refleja el borrador en su región accesible sin tocar el texto ni el marcador del origen activo. */
function actualizarPanelBorradorManual() {
  const estado = flujoBorradorManual.estado();
  if (typeof document === 'undefined') return;
  const panel = document.getElementById('manual-location-review');
  const coordenadas = document.getElementById('manual-location-coordinates');
  const confirmar = document.getElementById('btn-confirmar-ubicacion-manual');
  const reubicar = document.getElementById('btn-reubicar-ubicacion-manual');
  const puntoValido = estado.activo && coordenadaValida(estado.punto?.lat, estado.punto?.lng);

  if (panel) {
    panel.classList.toggle('hidden', !estado.activo);
    panel.setAttribute('aria-hidden', String(!estado.activo));
  }
  if (coordenadas) {
    coordenadas.textContent = puntoValido
      ? `Coordenadas provisionales: ${estado.punto.lat.toFixed(6)}, ${estado.punto.lng.toFixed(6)}`
      : 'Toca el mapa o usa su centro para colocar un punto provisional.';
  }
  if (confirmar) confirmar.disabled = !puntoValido;
  if (reubicar) reubicar.disabled = !puntoValido;
}

/** Dibuja un punto manual revisable en una capa independiente del origen confirmado. */
function pintarMarcadorBorradorManual(punto) {
  retirarMarcadorBorradorManual();
  const L = globalThis.L;
  if (!L || !mapa || !coordenadaValida(punto?.lat, punto?.lng)) return;
  marcadorBorradorManual = L.marker([punto.lat, punto.lng], {
    icon: L.divIcon({
      className: 'marcador-giro marcador-borrador-manual',
      html: '<span aria-hidden="true">📌</span>',
      iconSize: [34, 34],
      iconAnchor: [17, 34],
    }),
    title: 'Punto provisional: ubicación manual',
    keyboard: true,
    zIndexOffset: 700,
  }).bindPopup('<div class="popup-ecosistema popup-borrador-manual"><strong>ubicación manual</strong><br><span>Punto provisional sin confirmar</span></div>')
    .addTo(mapa);
}

/** Estado observable del borrador, siempre como copia y nunca como Origen_Cliente. */
export function obtenerBorradorUbicacionManual() {
  return flujoBorradorManual.estado();
}

/**
 * Descarta estado, marcador y revisión sin persistir ni emitir eventos.
 * @param {{ causa?: 'cancelar' | 'cerrar' | 'cambio_modo' | 'seleccion_generica' }} [opciones]
 */
function descartarBorradorManual({ causa = 'cancelar' } = {}) {
  const descartado = causa === 'cerrar' ? flujoBorradorManual.cerrar() : flujoBorradorManual.cancelar();
  retirarMarcadorBorradorManual();
  actualizarPanelBorradorManual();
  return descartado;
}

/** Abre el mapa e inicia un borrador vacío sin cambiar ni recalcular el origen activo. */
export async function iniciarUbicacionManual() {
  if (seleccionPendiente) finalizarSeleccion(null);
  await abrirMapaEcosistema();
  if (!mapa) {
    showToast('El mapa interactivo no está disponible para colocar una ubicación manual.', 'warning');
    return false;
  }
  retirarMarcadorBorradorManual();
  flujoBorradorManual.iniciar();
  actualizarPanelBorradorManual();
  document.getElementById('manual-location-review')?.focus({ preventScroll: true });
  return true;
}

/** Coloca o reemplaza el punto provisional; no persiste, emite ni modifica origenMapa. */
export function colocarBorradorUbicacionManual(punto) {
  const colocado = flujoBorradorManual.colocar(punto);
  if (!colocado) {
    actualizarPanelBorradorManual();
    return false;
  }
  const actual = flujoBorradorManual.estado().punto;
  pintarMarcadorBorradorManual(actual);
  actualizarPanelBorradorManual();
  return true;
}

/** Alternativa accesible al clic: coloca el centro visible como borrador, sin confirmarlo. */
export function usarCentroParaUbicacionManual() {
  if (!flujoBorradorManual.estado().activo || !mapa) return false;
  const centro = mapa.getCenter();
  return colocarBorradorUbicacionManual({ lat: centro?.lat, lng: centro?.lng });
}

/** Vuelve a la fase de colocación y elimina el punto provisional anterior. */
export function reubicarUbicacionManual() {
  if (!flujoBorradorManual.reubicar()) return false;
  retirarMarcadorBorradorManual();
  actualizarPanelBorradorManual();
  return true;
}

/**
 * Única transición que activa la ubicación manual: valida, persiste y emite un solo cambio.
 * El evento no expone coordenadas; sus consumidores vuelven a leer el origen confirmado.
 */
export function confirmarUbicacionManual() {
  const punto = flujoBorradorManual.confirmar();
  if (!punto || !coordenadaValida(punto.lat, punto.lng)) {
    actualizarPanelBorradorManual();
    return false;
  }
  const confirmadoEn = Date.now();
  guardarEstadoOrigen({ modo: MODO_MANUAL, manual: { ...punto, confirmadoEn } });
  const origen = resolverOrigen({
    modo: MODO_MANUAL,
    puntoManual: { ...punto, confirmed: true, confirmadoEn },
    ahora: confirmadoEn,
  });
  origenMapa = origen;
  pintarOrigenMapa();
  emitirCambioOrigen('manual_confirmada', origen);
  cerrarDialogo('ecosystem-map-modal');
  return true;
}

/** Cancela el flujo manual y cierra el mapa sin alterar el origen activo. */
export function cancelarUbicacionManual() {
  const descartado = descartarBorradorManual({ causa: 'cancelar' });
  cerrarDialogo('ecosystem-map-modal');
  return descartado;
}

/** Cierra el modal y descarta cualquier selección o borrador todavía no confirmado. */
export function cerrarMapaEcosistema() {
  if (seleccionPendiente) finalizarSeleccion(null);
  descartarBorradorManual({ causa: 'cerrar' });
  cerrarDialogo('ecosystem-map-modal');
}

/** true si el modal del mapa está visible. */
function mapaVisible() {
  const modal = document.getElementById('ecosystem-map-modal');
  return Boolean(modal) && !modal.classList.contains('hidden');
}

// ── MAPA BASE (MapTiler) ───────────────────

/** Muestra (o limpia) el estado del mapa base en un solo aviso accesible dentro del mapa. */
/** Vista esquemática (retícula compacta) cuando no hay mapa base o sus teselas fallan; se retira al recuperarse. */
function vistaEsquematica(activa) {
  const contenedor = document.getElementById('ecosystem-map');
  if (!contenedor || contenedor.classList.contains('ecosystem-map--sin-base') === activa) return;
  contenedor.classList.toggle('ecosystem-map--sin-base', activa);
  if (mapa && mapaVisible()) mapa.invalidateSize();
}

function mostrarEstadoMapaBase(mensaje) {
  const el = document.getElementById('ecosystem-map-estado');
  if (!el) return;
  el.textContent = mensaje || '';
  el.classList.toggle('hidden', !mensaje);
}

/**
 * Sondeo único en curso: todos los 'tileerror' (puede haber decenas a la vez) y el sondeo inicial comparten
 * la MISMA promesa en vez de lanzar una petición por tesela. Al terminar, el siguiente fallo puede sondear de nuevo.
 */
const sondearMapaBaseCompartido = compartirEnCurso((config) => sondearMapaBase(config));

/**
 * Sondea UNA tesela para distinguir clave/origen rechazados (403), límite (429) y caída del servicio.
 * MapTiler responde 403 con una imagen PNG válida, por lo que Leaflet no dispara 'tileerror' en ese
 * caso: el estado HTTP solo se conoce con una petición explícita. Nunca imprime la clave.
 */
async function sondearMapaBase(config) {
  let estado = null;
  try {
    const respuesta = await fetch(config.urlPrueba, { mode: 'cors' });
    estado = respuesta.status;
  } catch (err) {
    estado = null; // sin respuesta legible: red, bloqueo del navegador o CORS
  }
  const diagnostico = clasificarRespuestaTeselas(estado);
  estadoMapaBase.sondeado = true;
  estadoMapaBase.tipo = diagnostico.tipo;
  estadoMapaBase.ultimoDiagnostico = diagnostico;
  estadoMapaBase.ultimoEstado = estado;
  estadoMapaBase.ultimoSondeoEn = Date.now();
  aplicarDiagnosticoMapaBase(diagnostico, estado);
  return diagnostico;
}

/** Muestra (una sola vez) el aviso que corresponde a un diagnóstico del mapa base. */
function aplicarDiagnosticoMapaBase(diagnostico, estado) {
  if (diagnostico.tipo === 'clave_o_origen_rechazados' && cambiarAMapaRespaldo()) return;
  if (diagnostico.tipo === 'ok') {
    mostrarEstadoMapaBase('');
    vistaEsquematica(false);
    return;
  }
  // Una caída de red sin ningún error de tesela puede ser solo el sondeo: se avisa si las teselas fallaron.
  if (diagnostico.tipo === 'red' && !estadoMapaBase.huboErrorTesela) return;
  vistaEsquematica(true);
  if (!estadoMapaBase.avisoMostrado) {
    estadoMapaBase.avisoMostrado = true;
    console.warn(`[Mapa] ⚠ Mapa base no disponible (${diagnostico.tipo}, HTTP ${estado ?? 'sin respuesta'}).`);
  }
  mostrarEstadoMapaBase(`${diagnostico.mensaje} El directorio sigue disponible.`);
}

/** Sustituye la capa de MapTiler por el respaldo del entorno (nunca en producción). */
function cambiarAMapaRespaldo() {
  const respaldo = construirConfigTeselasRespaldo(CONFIG_MAPAS);
  if (!respaldo.disponible || !mapa || !globalThis.L || capaBase?.options?.className === 'teselas-respaldo') return false;
  capaBase?.remove(); controlLogoMapa?.remove(); controlLogoMapa = null;
  console.warn('[Mapa] MapTiler rechazó la clave u origen; se usa el mapa de respaldo de desarrollo.');
  agregarMapaBase(globalThis.L, { ...respaldo, motivoPrincipal: 'clave_rechazada' });
  return true;
}

/** Control de Leaflet con el logotipo de MapTiler que exige el proveedor. */
function crearControlLogoMapTiler(L) {
  const Control = L.Control.extend({
    options: { position: 'bottomleft' },
    onAdd() {
      const enlace = L.DomUtil.create('a', 'maptiler-logo');
      enlace.href = 'https://www.maptiler.com';
      enlace.target = '_blank';
      enlace.rel = 'noopener';
      enlace.setAttribute('aria-label', 'MapTiler');
      const imagen = L.DomUtil.create('img', '', enlace);
      imagen.src = 'https://api.maptiler.com/resources/logo.svg';
      imagen.alt = 'MapTiler logo';
      imagen.width = 80;
      L.DomEvent.disableClickPropagation(enlace);
      return enlace;
    },
  });
  return new Control();
}

/** Agrega la capa de teselas de MapTiler, o el respaldo de desarrollo, o explica por qué no hay mapa base. */
function agregarMapaBase(L, config = elegirConfigTeselas(CONFIG_MAPAS)) {
  if (!config.disponible) {
    // Sin mapa base: vista esquemática compacta (posiciones relativas sobre una retícula) y el directorio completo.
    vistaEsquematica(true);
    const motivo = config.motivo === 'sin_clave'
      ? 'Vista esquemática: el mapa de calles no está activo en este entorno.'
      : `Vista esquemática: el mapa de calles no está disponible (configuración inválida: ${config.motivo}).`;
    mostrarEstadoMapaBase(`${motivo} Los puntos muestran la posición relativa de cada negocio; el directorio de abajo tiene distancias, reseñas y acciones.`);
    return;
  }
  const capa = L.tileLayer(config.url, { ...config.opciones, attribution: config.atribucion });
  // Un fallo de red genera un 'tileerror' por cada tesela: se avisa una sola vez y se diagnostica el motivo.
  capa.on('tileerror', () => {
    estadoMapaBase.huboErrorTesela = true;
    if (config.respaldo) {
      if (!estadoMapaBase.avisoMostrado) { estadoMapaBase.avisoMostrado = true; mostrarEstadoMapaBase('No se pudieron cargar las teselas del mapa de respaldo. El directorio sigue disponible.'); }
      return;
    }
    if (estadoMapaBase.avisoMostrado) return;
    const reciente = estadoMapaBase.ultimoDiagnostico && Date.now() - estadoMapaBase.ultimoSondeoEn < VIGENCIA_SONDEO_MAPA_MS;
    if (reciente) {
      aplicarDiagnosticoMapaBase(estadoMapaBase.ultimoDiagnostico, estadoMapaBase.ultimoEstado);
      return;
    }
    sondearMapaBaseCompartido(config);
  });
  capa.on('tileload', () => {
    if (estadoMapaBase.avisoMostrado && estadoMapaBase.tipo === 'red') {
      estadoMapaBase.avisoMostrado = false;
      mostrarEstadoMapaBase('');
      vistaEsquematica(false);
    }
  });
  capa.addTo(mapa);
  capaBase = capa;
  if (config.respaldo) {
    vistaEsquematica(false);
    mostrarEstadoMapaBase(config.motivoPrincipal === 'clave_rechazada'
      ? 'Mapa de respaldo para desarrollo (OpenStreetMap): MapTiler rechazó la clave o el origen en este entorno.'
      : 'Mapa de respaldo para desarrollo (OpenStreetMap): este entorno no tiene clave de MapTiler.');
    return;
  }
  controlLogoMapa = crearControlLogoMapTiler(L).addTo(mapa);
  // Las teselas con clave rechazada llegan como imagen 403 válida: se comprueba el estado una vez.
  if (!estadoMapaBase.sondeado) sondearMapaBaseCompartido(config);
}

/** Crea la instancia de Leaflet una sola vez; sin Leaflet deja un aviso y el Directorio sigue completo. */
function inicializarMapa() {
  const contenedor = document.getElementById('ecosystem-map');
  if (!contenedor) return;
  const L = globalThis.L;
  if (!L) {
    contenedor.innerHTML = '<p class="mapa-sin-leaflet">No se pudo cargar el mapa. Usa el directorio de abajo.</p>';
    return;
  }
  if (!mapa) {
    const puntosComerciales = ubicacionesMapa
      .filter((ubicacion) => coordenadaValida(ubicacion.lat, ubicacion.lng))
      .map((ubicacion) => [ubicacion.lat, ubicacion.lng]);
    const hayOrigen = origenConfirmadoEnMapa(origenMapa);
    const centroInicial = hayOrigen
      ? [origenMapa.lat, origenMapa.lng]
      : (puntosComerciales.length === 1 ? puntosComerciales[0] : [0, 0]);
    const zoomInicial = hayOrigen || puntosComerciales.length === 1 ? 12 : 2;
    // En móvil el zoom va abajo a la derecha: los popups se abren hacia arriba y no lo tapan.
    const movil = Boolean(globalThis.matchMedia?.('(max-width: 767px)')?.matches);
    mapa = L.map(contenedor, { zoomControl: !movil, attributionControl: true }).setView(centroInicial, zoomInicial);
    if (movil) L.control?.zoom?.({ position: 'bottomright' })?.addTo(mapa);
    agregarMapaBase(L);
    capaMarcadores = L.layerGroup().addTo(mapa);
    capaRuta = L.layerGroup().addTo(mapa);
    if (!hayOrigen && puntosComerciales.length > 1) mapa.fitBounds(puntosComerciales, { padding: [40, 40] });
    mapa.on('click', (evento) => {
      const punto = { lat: evento?.latlng?.lat, lng: evento?.latlng?.lng };
      if (flujoBorradorManual.estado().activo) {
        colocarBorradorUbicacionManual(punto);
        return;
      }
      if (seleccionPendiente) finalizarSeleccion(punto);
    });
  }
  // El contenedor solo tiene tamaño cuando el modal ya es visible: se recalcula después de mostrarlo
  // y otra vez al terminar la animación de apertura. Las aperturas siguientes reutilizan la instancia.
  const recalcular = () => { if (mapa && mapaVisible()) mapa.invalidateSize(); };
  requestAnimationFrame(recalcular);
  setTimeout(recalcular, 450);
}

/** Opciones de popup: ancho acotado a la pantalla y márgenes para que el desplazamiento no lo deje bajo los controles. */
function opcionesPopup() {
  const ancho = globalThis.innerWidth || 1024;
  return {
    maxWidth: Math.min(260, Math.max(180, ancho - 120)),
    autoPanPaddingTopLeft: [16, 64],
    autoPanPaddingBottomRight: [64, 24],
    keepInView: true,
  };
}

/** Popup HTML (todo el texto de BD escapado). */
function htmlPopup(u) {
  const km = kmDesdeOrigen(u);
  const entidad = argumentoInline(u.entidad);
  return `<div class="popup-ecosistema">
    <strong>${escapeHTML(u.nombre)}</strong>${u.esDemo ? '<br>DEMO · no verificado como negocio real' : ''}<br>
    <span>${escapeHTML(NOMBRE_GIRO[u.giro] || 'Servicio')}${km !== null ? ` · ${escapeHTML(etiquetaDistancia(km, origenMapa))}` : ''}</span><br>
    <span>${escapeHTML(textoCalificacion(u))}</span><br>
    <button type="button" class="popup-btn" onclick="window.LogisticsModule.abrirResenas(${entidad}, ${Number(u.id)})">💬 Reseñas</button>
  </div>`;
}

/** Repinta marcadores comerciales y, en una capa independiente, el origen confirmado del cliente. */
function renderMarcadores(lista) {
  const L = globalThis.L;
  if (!L || !mapa || !capaMarcadores) return;
  capaMarcadores.clearLayers();
  marcadoresPorClave.clear();
  for (const u of lista) {
    if (u.lat === null || u.lng === null) continue;
    const icono = L.divIcon({
      className: `marcador-giro marcador-${u.giro}`,
      html: `<span aria-hidden="true">${EMOJI_GIRO[u.giro] || '⚪'}</span>`,
      iconSize: [34, 34],
      iconAnchor: [17, 34],
    });
    const marcador = L.marker([u.lat, u.lng], { icon: icono, title: u.nombre, keyboard: true })
      .bindPopup(htmlPopup(u), opcionesPopup())
      .addTo(capaMarcadores);
    marcadoresPorClave.set(claveUbicacion(u), marcador);
  }

  if (marcadorOrigen) marcadorOrigen.remove();
  if (circuloPrecisionOrigen) circuloPrecisionOrigen.remove();
  marcadorOrigen = null;
  circuloPrecisionOrigen = null;
  if (!origenConfirmadoEnMapa(origenMapa)) return;

  const descripcion = describirOrigen(origenMapa);
  const claseFuente = ['gps', 'direccion', 'manual'].includes(origenMapa.fuente) ? origenMapa.fuente : 'desconocido';
  const coordenadasTexto = `${origenMapa.lat.toFixed(6)}, ${origenMapa.lng.toFixed(6)}`;
  const popup = `<div class="popup-ecosistema popup-origen popup-origen--${claseFuente}">
    <strong>${escapeHTML(descripcion.titulo)}</strong><br>
    <span>Procedencia: ${escapeHTML(origenMapa.etiqueta)}</span><br>
    <span>Coordenadas: ${escapeHTML(coordenadasTexto)}</span>
    ${descripcion.precisionTexto ? `<br><span>${escapeHTML(descripcion.precisionTexto)}</span>` : ''}
  </div>`;
  marcadorOrigen = L.marker([origenMapa.lat, origenMapa.lng], {
    icon: L.divIcon({
      className: `marcador-giro marcador-origen marcador-origen--${claseFuente}`,
      html: '<span aria-hidden="true">📍</span>',
      iconSize: [34, 34],
      iconAnchor: [17, 34],
    }),
    title: `Origen: ${origenMapa.etiqueta}`,
    keyboard: true,
  }).bindPopup(popup, opcionesPopup()).addTo(mapa);

  if (origenMapa.fuente === 'gps' && Number.isFinite(origenMapa.precisionM) && origenMapa.precisionM > 0) {
    circuloPrecisionOrigen = L.circle([origenMapa.lat, origenMapa.lng], {
      radius: origenMapa.precisionM,
      color: '#06b6d4',
      fillColor: '#06b6d4',
      fillOpacity: 0.12,
      weight: 1.5,
      interactive: false,
    }).addTo(mapa);
  }
}

/** Botones de acción de una tarjeta del Directorio según su giro. */
function botonesTarjeta(u) {
  const id = Number(u.id);
  const entidad = argumentoInline(u.entidad);
  const botones = [`<button type="button" class="dir-btn" onclick="window.LogisticsModule.abrirResenas(${entidad}, ${id})">💬 Reseñas</button>`];
  if (u.giro === 'refaccionaria') {
    botones.push(`<button type="button" class="dir-btn" onclick="window.LogisticsModule.verPiezasDeSucursal(${id})">Ver sus piezas</button>`);
    botones.push(`<button type="button" class="dir-btn dir-btn--verde" onclick="window.LogisticsModule.recogerEnSucursal(${id})">Recoger aquí $0</button>`);
  }
  if (u.giro === 'taller') {
    if (u.recibePiezas) {
      botones.push(`<button type="button" class="dir-btn" onclick="window.LogisticsModule.enviarRefaccionesATaller(${id})">📦 Enviar mis refacciones a este Taller</button>`);
      botones.push(`<button type="button" class="dir-btn" onclick="window.LogisticsModule.seleccionarCamino(2, { tallerId: ${id} })">🛻 Grúa + refacciones a este taller</button>`);
    }
    if (u.movil) botones.push(`<button type="button" class="dir-btn dir-btn--verde" onclick="window.LogisticsModule.solicitarServicioMovil(${id})">🩺 Pedir diagnóstico móvil</button>`);
  }
  if (u.giro === 'vulcanizadora') {
    if (u.movil) {
      botones.push(`<button type="button" class="dir-btn dir-btn--verde" onclick="window.LogisticsModule.solicitarServicioMovil(${id})">🚐 Pedir desponchado móvil</button>`);
    } else {
      const tel = telefonoParaEnlace(u.telefono);
      if (tel) botones.push(`<a class="dir-btn" href="tel:${tel}">📞 Llamar</a>`);
    }
  }
  if (u.giro === 'grua') {
    botones.push(`<button type="button" class="dir-btn" onclick="window.LogisticsModule.trazarRutaGrua(${id})">🗺️ Ver ruta</button>`);
    botones.push(`<button type="button" class="dir-btn" onclick="window.LogisticsModule.seleccionarCamino(3, { gruaId: ${id} })">🏠 Llevar a casa</button>`);
    botones.push(`<button type="button" class="dir-btn" onclick="window.LogisticsModule.seleccionarCamino(2, { gruaId: ${id} })">🔧 Llevar al taller</button>`);
  }
  return botones.join('');
}

/** Insignias de una tarjeta del Directorio. */
function insigniasTarjeta(u) {
  const insignias = [];
  if (u.esDemo) insignias.push('<span class="dir-insignia etiqueta-demo">DEMO · no verificado como negocio real</span>');
  if (u.abierto24h) insignias.push('<span class="dir-insignia dir-insignia--fuego">🔥 Abierto 24 Horas</span>');
  if (u.giro === 'taller') {
    insignias.push(u.movil
      ? '<span class="dir-insignia dir-insignia--movil">🚐 Servicio Móvil: Va hasta donde se te quedó el carro</span>'
      : '<span class="dir-insignia">🏭 Llevar al Taller</span>');
  }
  if (u.giro === 'vulcanizadora') {
    insignias.push(u.movil
      ? '<span class="dir-insignia dir-insignia--movil">🚐 Desponchado Móvil a tu GPS</span>'
      : '<span class="dir-insignia">🏭 En Local</span>');
  }
  return insignias.join('');
}

/** Línea de tarifas por giro. */
function tarifasTarjeta(u) {
  if (u.giro === 'taller') return `Diagnóstico desde ${formatearMXN(u.tarifaBase)}${u.costoPorKm > 0 ? ` + ${formatearMXN(u.costoPorKm)}/km` : ''}`;
  if (u.giro === 'grua') return `Banderazo base ${formatearMXN(u.tarifaBase)} + ${formatearMXN(u.costoPorKm)}/km`;
  if (u.giro === 'vulcanizadora') return `Desde ${formatearMXN(u.tarifaBase)}${u.costoPorKm > 0 ? ` + ${formatearMXN(u.costoPorKm)}/km` : ''}`;
  return '';
}

/** Pinta el Directorio (alternativa accesible al mapa) y los marcadores con los filtros activos. */
export function renderDirectorio() {
  const contenedor = document.getElementById('ecosystem-directory');
  const conteo = document.getElementById('ecosystem-conteo');
  const lista = filtrarDirectorio(ubicacionesMapa, filtrosMapa)
    .slice()
    .sort((a, b) => (kmDesdeOrigen(a) ?? Infinity) - (kmDesdeOrigen(b) ?? Infinity));
  if (conteo) conteo.textContent = `${lista.length} ubicaciones`;
  if (contenedor) {
    contenedor.innerHTML = lista.length === 0
      ? '<p class="dir-vacio">No hay ubicaciones con estos filtros.</p>'
      : lista.map((u) => {
        const km = kmDesdeOrigen(u);
        const tarifas = tarifasTarjeta(u);
        return `<article class="dir-tarjeta dir-tarjeta--${u.giro}" role="listitem" data-clave="${escapeHTML(claveUbicacion(u))}">
          <header class="dir-tarjeta__cabecera">
            <span aria-hidden="true">${EMOJI_GIRO[u.giro] || '⚪'}</span>
            <h4 class="dir-tarjeta__nombre">${escapeHTML(u.nombre)}</h4>
          </header>
          <p class="dir-tarjeta__meta">${escapeHTML(NOMBRE_GIRO[u.giro] || 'Servicio')}${km !== null ? ` · ${escapeHTML(etiquetaDistancia(km, origenMapa))}` : ' · Distancia no disponible'} · <span class="dir-calificacion">${escapeHTML(textoCalificacion(u))}</span></p>
          ${u.horario ? `<p class="dir-tarjeta__meta">🕒 ${escapeHTML(u.horario)}</p>` : ''}
          ${u.especialidades ? `<p class="dir-tarjeta__meta">🔧 ${escapeHTML(u.especialidades)}</p>` : ''}
          ${tarifas ? `<p class="dir-tarjeta__tarifa">${escapeHTML(tarifas)}</p>` : ''}
          <div class="dir-tarjeta__insignias">${insigniasTarjeta(u)}</div>
          <div class="dir-tarjeta__acciones">${botonesTarjeta(u)}</div>
        </article>`;
      }).join('');
  }
  renderMarcadores(lista);
}

/** Cambia el filtro de giro ('todos', 'refaccionaria', 'taller', 'vulcanizadora', 'grua'). */
export function filtrarGiroMapa(giro) {
  filtrosMapa.giro = giro || 'todos';
  document.querySelectorAll('[data-filtro-giro]').forEach((boton) => {
    boton.setAttribute('aria-pressed', String(boton.getAttribute('data-filtro-giro') === filtrosMapa.giro));
  });
  renderDirectorio();
}

/** Alterna las píldoras "Solo 24 h" ('solo24h') y "Solo servicio móvil" ('soloMovil'). */
export function alternarFiltroMapa(nombre) {
  if (nombre !== 'solo24h' && nombre !== 'soloMovil') return;
  filtrosMapa[nombre] = !filtrosMapa[nombre];
  const boton = document.querySelector(`[data-filtro-pildora="${nombre}"]`);
  if (boton) boton.setAttribute('aria-pressed', String(filtrosMapa[nombre]));
  renderDirectorio();
}

/**
 * Abre el mapa y enfoca una ubicación concreta: centra el mapa en ella, abre su popup y resalta su
 * tarjeta del directorio. Se usa desde "Ver en el mapa" de cada pieza del catálogo (vendedor).
 * Si la ubicación no existe o no tiene coordenadas, lo explica en lugar de abrir un mapa vacío.
 * @param {'refaccionaria' | 'establecimiento'} entidad
 * @param {number|string} id
 * @returns {Promise<boolean>} true si se pudo mostrar en el mapa.
 */
export async function enfocarUbicacion(entidad, id) {
  // Se muestran todas las ubicaciones: un filtro activo no debe esconder la que se pidió.
  filtrosMapa.giro = 'todos';
  filtrosMapa.solo24h = false;
  filtrosMapa.soloMovil = false;
  document.querySelectorAll('[data-filtro-giro]').forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-filtro-giro') === 'todos')));
  document.querySelectorAll('[data-filtro-pildora]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
  await abrirMapaEcosistema();
  const u = buscarUbicacion(entidad, id);
  if (!u) {
    showToast('No encontramos esa ubicación entre las refaccionarias y servicios cargados.', 'warning', 5000);
    return false;
  }
  const tarjeta = document.querySelector(`[data-clave="${claveUbicacion(u)}"]`);
  if (tarjeta) {
    tarjeta.classList.add('dir-tarjeta--resaltada');
    tarjeta.setAttribute('tabindex', '-1');
    tarjeta.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    setTimeout(() => tarjeta.classList.remove('dir-tarjeta--resaltada'), 3500);
  }
  if (u.lat === null || u.lng === null) {
    showToast(`«${u.nombre}» no tiene coordenadas registradas, por eso no aparece en el mapa. Su ficha está resaltada en el directorio.`, 'warning', 6000);
    tarjeta?.focus({ preventScroll: true });
    return false;
  }
  if (!mapa) {
    showToast('El mapa no está disponible; consulta la ficha en el directorio.', 'info', 5000);
    tarjeta?.focus({ preventScroll: true });
    return false;
  }
  mapa.setView([u.lat, u.lng], Math.max(mapa.getZoom(), 14));
  const marcador = marcadoresPorClave.get(claveUbicacion(u));
  if (marcador) marcador.openPopup();
  return true;
}

/**
 * autotech:origen (GPS nuevo, cambio de modo, sesión o direcciones): el mapa recalcula distancias y
 * marcadores si está abierto, para que catálogo y mapa muestren siempre el mismo origen efectivo.
 */
async function manejarCambioOrigenMapa() {
  if (!mapaVisible()) return;
  await actualizarOrigenMapa();
  renderDirectorio();
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener(EVENTO_ORIGEN, manejarCambioOrigenMapa);
}

/** "Ver sus piezas": cierra el mapa y filtra el catálogo por la sucursal. */
export function verPiezasDeSucursal(refaccionariaId) {
  cerrarMapaEcosistema();
  if (typeof window.filtrarCatalogoPorSucursal === 'function') window.filtrarCatalogoPorSucursal(Number(refaccionariaId));
  document.getElementById('grid-productos')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** "Recoger aquí $0": Estrategia recoger, preferencia de la sucursal y filtro del catálogo. */
export function recogerEnSucursal(refaccionariaId) {
  const id = Number(refaccionariaId);
  cerrarMapaEcosistema();
  const selector = document.getElementById('filtro-optimizacion');
  if (selector) selector.value = 'recoger';
  establecerPreferenciaRecoger(id);
  if (typeof window.cambiarEstrategiaCatalogo === 'function') window.cambiarEstrategiaCatalogo('recoger');
  establecerPreferenciaRecoger(id);
  if (typeof window.filtrarCatalogoPorSucursal === 'function') window.filtrarCatalogoPorSucursal(id);
  showToast('Tus piezas se apartarán para recoger en mostrador ($0 de envío).', 'success');
}

/** "Enviar mis refacciones a este Taller": lo fija como destino de todo el carrito. */
export async function enviarRefaccionesATaller(establecimientoId) {
  const u = buscarUbicacion('establecimiento', establecimientoId);
  if (!u) { showToast('No encontramos ese taller.', 'error'); return; }
  establecerTallerSeleccionado({ id: Number(u.id), nombre: u.nombre, lat: u.lat, lng: u.lng });
  if (window.CartModule && window.CartModule.asignarDestinoATodos) {
    await window.CartModule.asignarDestinoATodos({ tipo: 'taller', establecimientoId: Number(u.id) });
  }
  showToast(`Tus refacciones se enviarán a ${u.nombre}.`, 'success');
}

/** Pide un servicio móvil (diagnóstico o desponchado) al GPS del cliente y lo agrega al carrito. */
export async function solicitarServicioMovil(establecimientoId) {
  return conDisparador('solicitarServicioMovil', async () => {
  const u = buscarUbicacion('establecimiento', establecimientoId);
  if (!u || u.lat === null) { showToast('No encontramos ese servicio.', 'error'); return; }
  const origen = await obtenerCoordenadasCliente({ solicitarPermiso: true });
  if (!origen || origen.fuente === 'referencia') {
    showToast('Necesitamos tu ubicación real (GPS o dirección guardada) para enviar el servicio.', 'warning', 5000);
    return;
  }
  if (!origenAptoParaDespacho(origen)) {
    showToast(textoUbicacionAproximada(origen) ?? 'Confirma tu ubicación con GPS o en el mapa.', 'warning', 8000);
    return;
  }
  if (origen.fuente !== 'gps' && !await confirmar({ titulo: 'Confirmar acción', mensaje: `No tenemos tu GPS. ¿Enviamos el servicio a "${origen.etiqueta}"? Se compartirá esta ubicación como destino del servicio.`, peligro: true })) return;
  const ruta = calcularRutaRecta(u, origen);
  const cot = cotizarServicio(u, ruta.km);
  const tipo = u.giro === 'vulcanizadora' ? 'vulcanizadora_movil' : 'diagnostico_movil';
  window.CartModule?.agregarServicio({
    tipo,
    establecimientoId: Number(u.id),
    nombreProveedor: u.nombre,
    origen: { lat: u.lat, lng: u.lng, etiqueta: 'Base del proveedor' },
    destino: { tipo: 'gps', lat: origen.lat, lng: origen.lng, etiqueta: origen.etiqueta || 'Mi ubicación' },
    kmFacturable: cot.kmFacturable,
    tarifaBase: cot.banderazo,
    costoPorKm: cot.costoPorKm,
    costoKm: cot.costoKm,
    total: cot.total,
    creadoEn: new Date().toISOString(),
  });

  }, document.activeElement);
}

/** Traza una polilínea en línea recta entre dos puntos (con aviso de que es aproximada). */
export function trazarRuta(origen, destino, etiqueta = 'Ruta') {
  const L = globalThis.L;
  if (!L || !mapa || !capaRuta) return null;
  const ruta = calcularRutaRecta(origen, destino);
  capaRuta.clearLayers();
  L.polyline(ruta.puntos, { color: '#a855f7', weight: 4, dashArray: '8 6' })
    .bindTooltip(`${escapeHTML(etiqueta)} · ${ruta.kmFacturable} km (línea recta)`, { sticky: true })
    .addTo(capaRuta);
  mapa.fitBounds(ruta.puntos, { padding: [40, 40] });
  showToast('Ruta en línea recta: el trayecto real por calles puede ser mayor.', 'info', 4000);
  return ruta;
}

/** Ruta de la base de la grúa al origen del cliente. */
export async function trazarRutaGrua(establecimientoId) {
  const u = buscarUbicacion('establecimiento', establecimientoId);
  if (!u || u.lat === null) { showToast('Esta grúa no tiene ubicación registrada.', 'warning'); return; }
  const origen = origenMapa || await obtenerCoordenadasCliente({ silencioso: true });
  if (!origen) return;
  trazarRuta(u, origen, u.nombre);
}

/** Termina una selección de punto pendiente. */
function finalizarSeleccion(punto) {
  const banner = document.getElementById('map-seleccion-banner');
  if (banner) banner.classList.add('hidden');
  const pendiente = seleccionPendiente;
  seleccionPendiente = null;
  if (pendiente) pendiente(punto);
}

/**
 * Pide al usuario un punto para negocios/grúa. Conserva su contrato histórico: el primer clic o
 * "Usar el centro" resuelve inmediatamente; nunca entra al panel de confirmación manual.
 */
export function seleccionarPuntoEnMapa({ titulo = 'Elige un punto en el mapa' } = {}) {
  descartarBorradorManual({ causa: 'seleccion_generica' });
  if (seleccionPendiente) finalizarSeleccion(null);
  const banner = document.getElementById('map-seleccion-banner');
  const texto = document.getElementById('map-seleccion-texto');
  if (texto) texto.textContent = titulo;
  if (banner) banner.classList.remove('hidden');
  return new Promise((resolve) => { seleccionPendiente = resolve; });
}

/** Alternativa de teclado: usa el centro actual del mapa como punto elegido. */
export function usarCentroDelMapa() {
  if (flujoBorradorManual.estado().activo) {
    const centro = mapa ? mapa.getCenter() : null;
    colocarBorradorUbicacionManual({ lat: centro?.lat, lng: centro?.lng });
    return;
  }
  if (!seleccionPendiente) return;
  const centro = mapa ? mapa.getCenter() : null;
  finalizarSeleccion(centro ? { lat: centro.lat, lng: centro.lng } : (origenMapa ? { lat: origenMapa.lat, lng: origenMapa.lng } : null));
}

/** Cancela la selección de punto. */
export function cancelarSeleccionMapa() {
  finalizarSeleccion(null);
}

registrarCierreConEscape('ecosystem-map-modal', cerrarMapaEcosistema);

// ══════════════════════════════════════════
//   RESEÑAS 1–5 ⭐ Y REGISTRO DE NEGOCIOS (tarea 4.6)
// ══════════════════════════════════════════

const MAX_COMENTARIO = 500;
const MAX_SERVICIO = 120;
let resenaDestino = null; // { entidad, id }
let ubicacionRegistro = null; // { lat, lng }

/** Mensaje claro para errores de permisos (RLS) mientras la migración de la Fase 4 no se aplique. */
function esErrorPermisos(error) {
  return Boolean(error) && (error.code === '42501' || error.status === 401 || error.status === 403);
}

/** Muestra el formulario o el aviso de sesión en un diálogo. */
function prepararFormularioSesion(idFormulario, idAviso) {
  const form = document.getElementById(idFormulario);
  const aviso = document.getElementById(idAviso);
  const conSesion = Boolean(currentUser);
  if (form) form.classList.toggle('hidden', !conSesion);
  if (aviso) aviso.classList.toggle('hidden', conSesion);
}

/** Pinta el promedio en el modal, la tarjeta del Directorio y el popup. */
function pintarPromedio(u) {
  const el = document.getElementById('resenas-promedio');
  if (el) el.textContent = textoCalificacion(u);
  document.querySelectorAll(`[data-clave="${claveUbicacion(u)}"] .dir-calificacion`).forEach((span) => {
    span.textContent = textoCalificacion(u);
  });
  renderMarcadores(filtrarDirectorio(ubicacionesMapa, filtrosMapa));
}

/** HTML de una reseña (escapado). */
function htmlResena(r) {
  const estrellas = normalizarEstrellas(r.estrellas) ?? 0;
  const fecha = r.created_at ? new Date(r.created_at).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
  return `<li class="resena">
    <div class="resena__cabecera">
      <strong>${escapeHTML(r.autor_nombre || 'Cliente')}${r.es_demo ? ' <span class="etiqueta-demo">Reseña ficticia de demostración</span>' : ''}</strong>
      <span aria-label="${estrellas} de 5 estrellas">${'★'.repeat(estrellas)}${'☆'.repeat(5 - estrellas)}</span>
    </div>
    ${r.comentario ? `<p class="resena__texto">${escapeHTML(r.comentario)}</p>` : ''}
    <p class="resena__meta">${r.servicio_utilizado ? `${escapeHTML(r.servicio_utilizado)} · ` : ''}${escapeHTML(fecha)}</p>
  </li>`;
}

/** Abre las reseñas de una ubicación ('refaccionaria' | 'establecimiento'). */
export async function abrirResenas(entidad, id) {
  if (ubicacionesMapa.length === 0) {
    const { sucursales, establecimientos } = await cargarDatosEcosistema();
    ubicacionesMapa = [...sucursales, ...establecimientos];
  }
  const u = buscarUbicacion(entidad, id);
  if (!u) { showToast('No encontramos esa ubicación.', 'error'); return; }
  resenaDestino = { entidad: u.entidad, id: Number(u.id) };
  const titulo = document.getElementById('resenas-titulo');
  if (titulo) titulo.textContent = `Reseñas · ${u.nombre}`;
  pintarPromedio(u);
  prepararFormularioSesion('form-resena', 'resena-aviso-sesion');
  const form = document.getElementById('form-resena');
  if (form) form.reset();
  const grupo = document.getElementById('resena-estrellas');
  if (grupo) grupo.dataset.valor = '0';
  const lista = document.getElementById('resenas-lista');
  if (lista) lista.innerHTML = '<li class="resena resena--cargando">Cargando reseñas...</li>';
  abrirDialogo('resenas-modal');

  const columna = u.entidad === 'refaccionaria' ? 'refaccionaria_id' : 'establecimiento_id';
  const { data, error } = await supabaseClient
    .from('resenas_ecosistema')
    .select('id, autor_nombre, estrellas, comentario, servicio_utilizado, created_at, es_demo')
    .eq(columna, Number(u.id))
    .order('created_at', { ascending: false })
    .limit(20);
  if (!lista) return;
  if (error) {
    lista.innerHTML = `<li class="resena">No se pudieron cargar las reseñas: ${escapeHTML(error.message)}</li>`;
    return;
  }
  lista.innerHTML = (data || []).length === 0
    ? '<li class="resena">Todavía no hay reseñas. ¡Sé el primero!</li>'
    : data.map(htmlResena).join('');
}

/** Cierra el modal de reseñas. */
export function cerrarResenas() {
  cerrarDialogo('resenas-modal');
}

/** Publica una reseña: INSERT sin .select(), promedio optimista y relectura a los 1.5 s. */
export async function publicarResena(event) {
  if (event && event.preventDefault) event.preventDefault();
  if (!currentUser) { showToast('Inicia sesión para publicar una reseña.', 'warning'); return; }
  if (!resenaDestino) return;
  const u = buscarUbicacion(resenaDestino.entidad, resenaDestino.id);
  if (!u) return;

  const marcada = document.querySelector('input[name="resena-estrellas"]:checked');
  const estrellas = normalizarEstrellas(marcada ? marcada.value : null);
  if (estrellas === null) { showToast('Elige de 1 a 5 estrellas.', 'warning'); return; }
  const comentario = (document.getElementById('resena-comentario')?.value || '').trim();
  const servicio = (document.getElementById('resena-servicio')?.value || '').trim();
  if (comentario.length > MAX_COMENTARIO) { showToast(`El comentario admite hasta ${MAX_COMENTARIO} caracteres.`, 'warning'); return; }
  if (servicio.length > MAX_SERVICIO) { showToast(`El servicio admite hasta ${MAX_SERVICIO} caracteres.`, 'warning'); return; }

  const autor = (currentUser.user_metadata?.full_name || (currentUser.email || 'Cliente').split('@')[0]).slice(0, 60);
  const payload = {
    user_id: currentUser.id,
    autor_nombre: autor,
    destino_tipo: u.entidad === 'refaccionaria' ? 'refaccionaria' : u.tipo,
    estrellas,
    comentario: comentario || null,
    servicio_utilizado: servicio || null,
  };
  if (u.entidad === 'refaccionaria') payload.refaccionaria_id = Number(u.id);
  else payload.establecimiento_id = Number(u.id);

  const boton = document.getElementById('btn-publicar-resena');
  if (boton) boton.disabled = true;
  const { error } = await supabaseClient.from('resenas_ecosistema').insert([payload]);
  if (boton) boton.disabled = false;
  if (error) {
    showToast(esErrorPermisos(error)
      ? 'Las reseñas se habilitan al aplicar la migración de la Fase 4.'
      : `No se pudo publicar la reseña: ${error.message}`, 'error', 6000);
    return;
  }

  // Promedio optimista en modal, Directorio y popup.
  const optimista = calcularPromedioOptimista(u.calificacion, u.totalResenas, estrellas);
  u.calificacion = optimista.promedio;
  u.totalResenas = optimista.total;
  pintarPromedio(u);
  const lista = document.getElementById('resenas-lista');
  if (lista) lista.insertAdjacentHTML('afterbegin', htmlResena({ ...payload, created_at: new Date().toISOString() }));
  document.getElementById('form-resena')?.reset();
  showToast('¡Gracias por tu reseña!', 'success');

  // Relectura del promedio persistido (lo recalcula el trigger de la migración).
  setTimeout(async () => {
    const tabla = u.entidad === 'refaccionaria' ? 'refaccionarias' : 'establecimientos_servicio';
    const { data } = await supabaseClient.from(tabla).select('calificacion_promedio, total_resenas').eq('id', Number(u.id)).maybeSingle();
    if (!data) return;
    const persistido = Number(data.calificacion_promedio);
    const total = Number(data.total_resenas);
    if (total === u.totalResenas && persistido === u.calificacion) return;
    if (total < u.totalResenas) {
      console.warn('[Logística] ⚠ El promedio persistido no cambió: falta aplicar la migración de la Fase 4. Se conserva el optimista.');
      return;
    }
    u.calificacion = persistido;
    u.totalResenas = total;
    pintarPromedio(u);
  }, 1500);
}

/** Abre la solicitud y consulta los datos de la sesión vigente. */
export async function abrirRegistroNegocio() {
  if (usuarioFormularioAlta !== (currentUser?.id ?? null)) limpiarSesionAlta();
  prepararFormularioSesion('form-registro-negocio', 'registro-negocio-aviso');
  actualizarTextoUbicacionRegistro();
  abrirDialogo('registro-negocio-modal');
  await cargarSolicitudesAlta();
}

export function cerrarRegistroNegocio() {
  cerrarDialogo('registro-negocio-modal');
}

let consultaAltasUsuario = 0;
let generacionSesionAlta = 0;
let usuarioFormularioAlta = null;
let catalogoAltasUsuario = [];
let solicitudesAltaUsuario = [];
let borradorAltaId = null;
let versionEditorAlta = 0;
let escrituraAltaUsuario = null;
let cargandoAltasUsuario = false;
let moduloAltaDisponible = false;
const CAMPOS_ALTA = {
  nombre_comercial: 'reg-neg-nombre', actividades: 'reg-neg-actividades', relacion_negocio: 'reg-neg-relacion',
  telefono_contacto: 'reg-neg-telefono', direccion: 'reg-neg-direccion', ubicacion: 'reg-neg-ubicacion',
  radio_cobertura_km: 'reg-neg-radio', descripcion: 'reg-neg-descripcion',
};
const COLUMNAS_SOLICITUD_ALTA = 'id,solicitante_id,estado,nombre_comercial,actividades,descripcion,relacion_negocio,telefono_contacto,direccion,latitud,longitud,radio_cobertura_km,actividades_aprobadas,motivo_resolucion,refaccionaria_id,establecimiento_id,creada_en,actualizada_en,enviada_en,resuelta_en';

function bloquearControlesAlta() {
  const bloqueado = !moduloAltaDisponible || cargandoAltasUsuario || Boolean(escrituraAltaUsuario);
  const campos = document.getElementById('alta-form-campos');
  if (campos) campos.disabled = bloqueado;
  // Sin el módulo en el servidor no se muestra un formulario que no puede guardarse.
  const formulario = document.getElementById('form-registro-negocio');
  if (formulario) formulario.hidden = !moduloAltaDisponible;
  document.querySelectorAll('#alta-mis-solicitudes button').forEach(b => {
    b.disabled = b.id === 'alta-actualizar' ? cargandoAltasUsuario || Boolean(escrituraAltaUsuario) : bloqueado;
  });
}
function reiniciarEditorAlta() {
  versionEditorAlta++;
  borradorAltaId = null;
  ubicacionRegistro = null;
  document.getElementById('form-registro-negocio')?.reset();
  const actividades = document.getElementById('alta-actividades-lista');
  if (actividades) actividades.innerHTML = htmlActividadesAlta(catalogoAltasUsuario);
  const titulo = document.getElementById('alta-editor-titulo');
  if (titulo) titulo.textContent = 'Nueva solicitud';
  mostrarErroresRegistro({});
  actualizarTextoUbicacionRegistro();
  actualizarCoberturaAlta();
}
function limpiarSesionAlta() {
  consultaAltasUsuario++;
  generacionSesionAlta++;
  usuarioFormularioAlta = currentUser?.id ?? null;
  catalogoAltasUsuario = [];
  solicitudesAltaUsuario = [];
  moduloAltaDisponible = false;
  cargandoAltasUsuario = false;
  escrituraAltaUsuario = null;
  for (const id of ['alta-actividades-lista', 'alta-solicitudes-lista', 'alta-modulo-aviso']) {
    const el = document.getElementById(id);
    if (el) el.textContent = '';
  }
  reiniciarEditorAlta();
  prepararFormularioSesion('form-registro-negocio', 'registro-negocio-aviso');
  document.getElementById('alta-mis-solicitudes')?.classList.toggle('hidden', !currentUser?.id);
  bloquearControlesAlta();
}
function errorAltaUsuario(error) {
  if (esModuloAltaNoDisponible(error)) {
    moduloAltaDisponible = false;
    document.getElementById('alta-modulo-aviso').textContent = AVISO_ALTA_NO_DISPONIBLE;
    document.getElementById('alta-solicitudes-lista').textContent = '';
    solicitudesAltaUsuario = [];
    bloquearControlesAlta();
  } else {
    const mensaje = error?.message || 'No se pudo completar la solicitud. Intenta de nuevo.';
    document.getElementById('registro-negocio-errores').textContent = mensaje;
    showToast(mensaje, 'warning');
  }
}
export async function cargarSolicitudesAlta() {
  if (usuarioFormularioAlta !== (currentUser?.id ?? null)) limpiarSesionAlta();
  const usuarioId = currentUser?.id ?? null;
  const generacion = generacionSesionAlta;
  const consulta = ++consultaAltasUsuario;
  const vigente = () => consulta === consultaAltasUsuario && generacion === generacionSesionAlta && usuarioId === (currentUser?.id ?? null);
  cargandoAltasUsuario = true;
  bloquearControlesAlta();
  document.getElementById('alta-modulo-aviso').textContent = 'Cargando solicitudes…';
  const contenedor = document.getElementById('alta-solicitudes-lista');
  contenedor.onclick = manejarAccionAltaUsuario;
  document.getElementById('alta-mis-solicitudes')?.classList.toggle('hidden', !usuarioId);
  try {
    const consultas = [supabaseClient.from('actividades_comerciales')
      .select('clave,nombre,destino,regulada,requisitos,activa,orden').eq('activa', true).order('orden').order('clave')];
    if (usuarioId) consultas.push(supabaseClient.from('solicitudes_alta_comercial')
      .select(COLUMNAS_SOLICITUD_ALTA).eq('solicitante_id', usuarioId).order('creada_en', { ascending: false }));
    const resultados = await Promise.allSettled(consultas);
    if (!vigente()) return;
    const errores = resultados.map(r => r.status === 'rejected' ? r.reason : r.value.error).filter(Boolean);
    if (errores.length) throw errores.find(esModuloAltaNoDisponible) ?? errores[0];
    const catalogo = resultados[0].value.data ?? [];
    const solicitudes = resultados[1]?.value.data ?? [];
    let historial = [];
    if (solicitudes.length) {
      const resultado = await supabaseClient.from('historial_alta_comercial')
        .select('id,solicitud_id,estado_anterior,estado_nuevo,motivo,ocurrido_en')
        .in('solicitud_id', solicitudes.map(s => s.id)).order('id');
      if (!vigente()) return;
      if (resultado.error) throw resultado.error;
      historial = resultado.data ?? [];
    }
    const seleccionadas = actividadesMarcadasAlta();
    catalogoAltasUsuario = catalogo;
    solicitudesAltaUsuario = solicitudes.map(s => ({ ...s, historial: historial.filter(h => String(h.solicitud_id) === String(s.id)) }));
    document.getElementById('alta-actividades-lista').innerHTML = htmlActividadesAlta(catalogo, seleccionadas);
    contenedor.innerHTML = htmlMisSolicitudesAltas(solicitudesAltaUsuario, catalogo);
    document.getElementById('alta-modulo-aviso').textContent = '';
    moduloAltaDisponible = true;
    actualizarCoberturaAlta();
  } catch (error) {
    if (!vigente()) return;
    moduloAltaDisponible = false;
    contenedor.textContent = '';
    document.getElementById('alta-modulo-aviso').textContent = '';
    errorAltaUsuario(error);
  } finally {
    if (vigente()) { cargandoAltasUsuario = false; bloquearControlesAlta(); }
  }
}
function actividadesMarcadasAlta() {
  return [...document.querySelectorAll('#reg-neg-actividades input:checked')].map(input => input.value);
}
export function actualizarCoberturaAlta() {
  const requiere = requiereCoberturaAlta(actividadesMarcadasAlta(), catalogoAltasUsuario);
  const contenedor = document.getElementById('alta-radio-contenedor');
  if (contenedor) contenedor.hidden = !requiere;
  const input = document.getElementById('reg-neg-radio');
  if (input) { input.required = requiere; input.disabled = !requiere; }
}
function actualizarTextoUbicacionRegistro() {
  const el = document.getElementById('reg-neg-ubicacion-texto');
  if (el) el.textContent = ubicacionRegistro
    ? `📍 ${ubicacionRegistro.lat.toFixed(5)}, ${ubicacionRegistro.lng.toFixed(5)}`
    : 'Sin ubicación: usa tu GPS o elige un punto en el mapa.';
}
export async function usarGPSRegistroNegocio() {
  if (!currentUser?.id || escrituraAltaUsuario || !moduloAltaDisponible) return;
  const usuarioId = currentUser.id, generacion = generacionSesionAlta, editor = versionEditorAlta;
  const origen = await obtenerCoordenadasCliente({ solicitarPermiso: true });
  if (generacion !== generacionSesionAlta || usuarioId !== currentUser?.id || editor !== versionEditorAlta) return;
  if (!origen || origen.fuente !== 'gps') {
    showToast('No pudimos obtener tu GPS. Elige el punto en el mapa.', 'warning');
    return;
  }
  if (origen.aproximada) {
    showToast('Tu ubicación GPS es aproximada. Elige el punto exacto del negocio en el mapa.', 'warning', 6000);
    return;
  }
  ubicacionRegistro = { lat: origen.lat, lng: origen.lng };
  actualizarTextoUbicacionRegistro();
}
export async function elegirUbicacionNegocioEnMapa() {
  if (!currentUser?.id || escrituraAltaUsuario || !moduloAltaDisponible) return;
  const usuarioId = currentUser.id, generacion = generacionSesionAlta, editor = versionEditorAlta;
  cerrarDialogo('registro-negocio-modal');
  await abrirMapaEcosistema();
  if (generacion !== generacionSesionAlta || usuarioId !== currentUser?.id || editor !== versionEditorAlta) return;
  const punto = await seleccionarPuntoEnMapa({ titulo: 'Toca la ubicación de tu negocio' });
  if (generacion !== generacionSesionAlta || usuarioId !== currentUser?.id || editor !== versionEditorAlta) return;
  cerrarDialogo('ecosystem-map-modal');
  if (punto) ubicacionRegistro = punto;
  actualizarTextoUbicacionRegistro();
  abrirDialogo('registro-negocio-modal');
}
function leerFormularioRegistro() {
  const datos = {};
  for (const [campo, id] of Object.entries(CAMPOS_ALTA)) datos[campo] = document.getElementById(id)?.value ?? '';
  return { ...datos, actividades: actividadesMarcadasAlta(), latitud: ubicacionRegistro?.lat ?? null, longitud: ubicacionRegistro?.lng ?? null };
}
function mostrarErroresRegistro(errores) {
  for (const [campo, id] of Object.entries(CAMPOS_ALTA)) {
    document.getElementById(id)?.setAttribute('aria-invalid', String(Boolean(errores[campo])));
    const mensaje = document.getElementById(`alta-error-${campo}`);
    if (mensaje) mensaje.textContent = errores[campo] ?? '';
  }
  const resumen = document.getElementById('registro-negocio-errores');
  if (resumen) resumen.textContent = Object.keys(errores).length ? 'Revisa los campos marcados.' : '';
}
export function nuevaSolicitudAlta() {
  if (escrituraAltaUsuario || cargandoAltasUsuario || !moduloAltaDisponible) return;
  reiniciarEditorAlta();
  document.getElementById('reg-neg-nombre')?.focus();
}
function editarSolicitudAlta(s) {
  versionEditorAlta++;
  borradorAltaId = s.id;
  for (const [campo, id] of Object.entries(CAMPOS_ALTA)) {
    if (['actividades', 'ubicacion'].includes(campo)) continue;
    document.getElementById(id).value = s[campo] ?? '';
  }
  document.getElementById('alta-actividades-lista').innerHTML = htmlActividadesAlta(catalogoAltasUsuario, s.actividades);
  ubicacionRegistro = s.latitud != null && s.longitud != null ? { lat: Number(s.latitud), lng: Number(s.longitud) } : null;
  document.getElementById('alta-editor-titulo').textContent = `Editar borrador #${s.id}`;
  actualizarCoberturaAlta();
  actualizarTextoUbicacionRegistro();
  mostrarErroresRegistro({});
  document.getElementById('reg-neg-nombre')?.focus();
}
async function manejarAccionAltaUsuario(event) {
  if (!currentUser?.id || escrituraAltaUsuario || cargandoAltasUsuario || !moduloAltaDisponible) return;
  const boton = event.target.closest('[data-alta-accion]');
  const tarjeta = boton?.closest('[data-alta-id]');
  const s = solicitudesAltaUsuario.find(s => String(s.id) === tarjeta?.dataset.altaId);
  const accion = boton?.dataset.altaAccion;
  if (!s || !accionesAlta(s.estado).includes(accion)) return;
  if (accion === 'editar' || accion === 'enviar') {
    editarSolicitudAlta(s);
    if (accion === 'enviar') await registrarNegocio(event);
    return;
  }
  const usuarioId = currentUser.id, generacion = generacionSesionAlta;
  const escritura = escrituraAltaUsuario = Symbol();
  bloquearControlesAlta();
  try {
    const { error } = await supabaseClient.rpc('alta_retirar', { p_id: s.id });
    if (generacion !== generacionSesionAlta || usuarioId !== currentUser?.id) return;
    if (error) throw error;
    await cargarSolicitudesAlta();
  } catch (error) {
    if (generacion === generacionSesionAlta && usuarioId === currentUser?.id) errorAltaUsuario(error);
  } finally {
    if (escrituraAltaUsuario === escritura) { escrituraAltaUsuario = null; bloquearControlesAlta(); }
  }
}
export async function registrarNegocio(event, borrador = false) {
  event?.preventDefault();
  if (!currentUser?.id) { prepararFormularioSesion('form-registro-negocio', 'registro-negocio-aviso'); return; }
  if (escrituraAltaUsuario || cargandoAltasUsuario || !moduloAltaDisponible) return;
  const { valido, errores, payload } = validarSolicitudAlta(leerFormularioRegistro(), catalogoAltasUsuario, { borrador });
  mostrarErroresRegistro(errores);
  if (!valido) {
    document.getElementById(CAMPOS_ALTA[Object.keys(errores)[0]])?.focus();
    return;
  }
  const usuarioId = currentUser.id, generacion = generacionSesionAlta;
  const vigente = () => generacion === generacionSesionAlta && usuarioId === currentUser?.id;
  const escritura = escrituraAltaUsuario = Symbol();
  bloquearControlesAlta();
  let guardado = false;
  try {
    const { data, error } = await supabaseClient.rpc('alta_guardar_borrador', { p_id: borradorAltaId, p_datos: payload });
    if (!vigente()) return;
    if (error) throw error;
    borradorAltaId = data;
    guardado = true;
    document.getElementById('alta-editor-titulo').textContent = `Editar borrador #${data}`;
    if (!borrador) {
      const resultado = await supabaseClient.rpc('alta_enviar', { p_id: data });
      if (!vigente()) return;
      if (resultado.error) throw resultado.error;
      reiniciarEditorAlta();
    }
    showToast(borrador ? 'Borrador guardado.' : 'Solicitud enviada a revisión.', 'success');
    await cargarSolicitudesAlta();
  } catch (error) {
    if (!vigente()) return;
    // Si enviar falla, el ID guardado permite corregir y reintentar sin crear otra solicitud.
    if (guardado && !esModuloAltaNoDisponible(error)) await cargarSolicitudesAlta();
    if (vigente()) errorAltaUsuario(error);
  } finally {
    if (escrituraAltaUsuario === escritura) { escrituraAltaUsuario = null; bloquearControlesAlta(); }
  }
}

/** Copia el valor de la estrella marcada a data-valor para el resaltado visual. */
function cablearEstrellas() {
  const grupo = document.getElementById('resena-estrellas');
  if (!grupo || grupo.dataset.cableado) return;
  grupo.addEventListener('change', (evento) => {
    if (evento.target && evento.target.name === 'resena-estrellas') grupo.dataset.valor = evento.target.value;
  });
  grupo.dataset.cableado = '1';
}

registrarCierreConEscape('resenas-modal', cerrarResenas);
registrarCierreConEscape('registro-negocio-modal', cerrarRegistroNegocio);
if (globalThis.document) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', cablearEstrellas);
  else cablearEstrellas();
}

// ══════════════════════════════════════════
//   LOS 3 CAMINOS DEL CONDUCTOR VARADO (tarea 4.7)
// ══════════════════════════════════════════

const cotizacionesCaminos = new Map(); // uid → Servicio_Adicional listo para el carrito
let ubicacionVehiculo = null;           // { lat, lng, etiqueta, fuente }

/** Carga las ubicaciones del ecosistema si todavía no están en memoria. */
async function asegurarUbicaciones() {
  if (ubicacionesMapa.length === 0) {
    const { sucursales, establecimientos } = await cargarDatosEcosistema();
    ubicacionesMapa = [...sucursales, ...establecimientos];
  }
  return ubicacionesMapa;
}

/** Establecimientos visibles de un giro. */
function establecimientosDeGiro(giro) {
  return filtrarDirectorio(ubicacionesMapa, { giro }).filter((u) => u.entidad === 'establecimiento' && u.lat !== null);
}

/** Resuelve la ubicación del vehículo; bloquea contratar con la referencia. */
async function resolverUbicacionVehiculo() {
  const origen = await obtenerCoordenadasCliente({ solicitarPermiso: true });
  ubicacionVehiculo = origen || null;
  const texto = document.getElementById('auxilio-ubicacion-texto');
  if (texto) {
    texto.textContent = !origen
      ? 'Sin ubicación.'
      : origen.aproximada
        ? `⚠ Ubicación aproximada. ${textoUbicacionAproximada(origen)}`
      : origen.fuente === 'gps'
        ? '📍 Usando tu ubicación GPS actual.'
        : origen.fuente === 'direccion'
          ? `📍 Usando tu dirección guardada "${origen.etiqueta}".`
          : '⚠ Sin GPS: usamos Monterrey Centro solo como referencia. Activa tu GPS o elige el punto en el mapa para contratar.';
  }
  return ubicacionVehiculo;
}

/** true si la ubicación del vehículo permite contratar (no es la referencia). */
function ubicacionContratable() {
  return Boolean(ubicacionVehiculo) && ubicacionVehiculo.fuente !== 'referencia' && ubicacionVehiculo.aproximada !== true;
}

/** Arma un Servicio_Adicional y lo guarda para contratarlo con su uid. */
function registrarCotizacion(tipo, proveedor, origen, destino, cot) {
  const uid = `cam-${tipo}-${proveedor.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const servicio = {
    uid,
    tipo,
    establecimientoId: Number(proveedor.id),
    nombreProveedor: proveedor.nombre,
    origen,
    destino,
    kmFacturable: cot.kmFacturable,
    tarifaBase: cot.banderazo,
    costoPorKm: cot.costoPorKm,
    costoKm: cot.costoKm,
    total: cot.total,
    creadoEn: new Date().toISOString(),
  };
  cotizacionesCaminos.set(uid, servicio);
  return { establecimiento: proveedor, cotizacion: cot, servicio };
}

/** Ordena cotizaciones por total y, en empate, por km. */
function ordenarCotizaciones(lista) {
  return lista.sort((a, b) => a.cotizacion.total - b.cotizacion.total || a.cotizacion.kmFacturable - b.cotizacion.kmFacturable);
}

/** Camino 1: mecánicos y eléctricos móviles que van al vehículo (diagnóstico con escáner). */
export async function cotizarCamino1(vehiculo) {
  await asegurarUbicaciones();
  const talleres = establecimientosDeGiro('taller').filter((u) => u.movil);
  const destino = { tipo: 'gps', lat: vehiculo.lat, lng: vehiculo.lng, etiqueta: vehiculo.etiqueta || 'Ubicación del vehículo' };
  return ordenarCotizaciones(talleres.map((u) => {
    const cot = cotizarServicio(u, calcularRutaRecta(u, vehiculo).km);
    return registrarCotizacion('diagnostico_movil', u, { lat: u.lat, lng: u.lng, etiqueta: 'Base del proveedor' }, destino, cot);
  }));
}

/** Camino 2: grúas del vehículo al taller elegido (que recibe piezas de AutoTech). */
export async function cotizarCamino2(vehiculo, tallerId) {
  await asegurarUbicaciones();
  const taller = buscarUbicacion('establecimiento', tallerId);
  if (!taller || taller.lat === null) return [];
  const destino = { tipo: 'taller', establecimientoId: Number(taller.id), lat: taller.lat, lng: taller.lng, etiqueta: taller.nombre };
  const km = calcularRutaRecta(vehiculo, taller).km;
  return ordenarCotizaciones(establecimientosDeGiro('grua').map((g) => {
    const cot = cotizarServicio(g, km);
    return registrarCotizacion('grua', g, { lat: vehiculo.lat, lng: vehiculo.lng, etiqueta: 'Ubicación del vehículo' }, destino, cot);
  }));
}

/** Camino 3: solo grúa del vehículo a un destino (casa, dirección guardada o punto del mapa). */
export async function cotizarCamino3(vehiculo, destino) {
  await asegurarUbicaciones();
  if (!destino || !Number.isFinite(destino.lat) || !Number.isFinite(destino.lng)) return [];
  const km = calcularRutaRecta(vehiculo, destino).km;
  return ordenarCotizaciones(establecimientosDeGiro('grua').map((g) => {
    const cot = cotizarServicio(g, km);
    return registrarCotizacion('grua', g, { lat: vehiculo.lat, lng: vehiculo.lng, etiqueta: 'Ubicación del vehículo' }, destino, cot);
  }));
}

/** HTML de una lista de cotizaciones con desglose y botones. */
function htmlCotizaciones(resultados, { pagarSolo = false } = {}) {
  if (resultados.length === 0) return '<p class="camino-vacio">No hay proveedores disponibles para este camino.</p>';
  const bloqueado = !ubicacionContratable();
  return resultados.map(({ establecimiento: u, cotizacion: c, servicio }) => {
    const uid = argumentoInline(servicio.uid);
    const desglose = `Banderazo ${formatearMXN(c.banderazo)} + ${c.kmFacturable} km × ${formatearMXN(c.costoPorKm)} = ${formatearMXN(c.total)} sin IVA`;
    return `<div class="camino-proveedor">
      <div class="camino-proveedor__info">
        <strong>${escapeHTML(u.nombre)}</strong>
        <span>${escapeHTML(textoCalificacion(u))}${u.abierto24h ? ' · 🔥 24 h' : ''}</span>
        <span class="camino-proveedor__desglose">${escapeHTML(desglose)}</span>
      </div>
      <div class="camino-proveedor__acciones">
        <span class="camino-proveedor__total" title="IVA incluido">${escapeHTML(formatearMXN(precioConIva(c.total)))}</span>
        <button type="button" class="dir-btn" onclick="window.LogisticsModule.verRutaCotizacion(${uid})">🗺️ Ver ruta</button>
        <button type="button" class="dir-btn dir-btn--verde" ${bloqueado ? 'disabled title="Activa tu GPS o elige el punto en el mapa"' : ''}
          onclick="window.LogisticsModule.contratarServicio(${uid}, { pagarSolo: ${pagarSolo ? 'true' : 'false'} })">Contratar</button>
      </div>
    </div>`;
  }).join('');
}

/** Opciones de destino del Camino 3: direcciones con coordenadas (Casa primero) y punto del mapa. */
async function poblarDestinosCamino3() {
  const select = document.getElementById('camino-3-destino');
  if (!select) return [];
  const direcciones = (await obtenerDireccionesGuardadas()).filter((d) => d.lat !== null && d.lng !== null);
  direcciones.sort((a, b) => Number(/casa/i.test(b.alias || '')) - Number(/casa/i.test(a.alias || '')));
  select.innerHTML = direcciones.map((d) => `<option value="dir:${Number(d.id)}">${escapeHTML(`🏠 ${d.alias || 'Dirección guardada'}`)}</option>`).join('')
    + '<option value="mapa">🗺️ Elegir un punto en el mapa</option>';
  return direcciones;
}

/** Pinta en el panel el resultado de un camino. */
function pintarCamino(numero, html) {
  const el = document.getElementById(`camino-${numero}-resultados`);
  if (el) el.innerHTML = html;
}

/** Abre un camino: expande su tarjeta, resuelve la ubicación y cotiza. */
export async function seleccionarCamino(numero, { tallerId = null, gruaId = null } = {}) {
  const n = Number(numero);
  if (![1, 2, 3].includes(n)) return;
  if (document.getElementById('ecosystem-map-modal') && !document.getElementById('ecosystem-map-modal').classList.contains('hidden')) {
    cerrarMapaEcosistema();
  }
  irAAuxilioVial(n);
  for (const k of [1, 2, 3]) {
    document.getElementById(`btn-camino-${k}`)?.setAttribute('aria-expanded', String(k === n));
    document.getElementById(`camino-${k}-panel`)?.classList.toggle('hidden', k !== n);
  }
  pintarCamino(n, '<p class="camino-cargando">Calculando cotizaciones...</p>');
  const vehiculo = await resolverUbicacionVehiculo();
  if (!vehiculo) { pintarCamino(n, '<p class="camino-vacio">No pudimos ubicar tu vehículo.</p>'); return; }
  await asegurarUbicaciones();

  if (n === 1) {
    pintarCamino(1, htmlCotizaciones(await cotizarCamino1(vehiculo)));
    return;
  }

  if (n === 2) {
    const talleres = establecimientosDeGiro('taller').filter((u) => u.recibePiezas)
      .sort((a, b) => calcularDistanciaKm(vehiculo.lat, vehiculo.lng, a.lat, a.lng) - calcularDistanciaKm(vehiculo.lat, vehiculo.lng, b.lat, b.lng));
    const elegido = tallerId !== null ? buscarUbicacion('establecimiento', tallerId) : (obtenerTallerSeleccionado() ? buscarUbicacion('establecimiento', obtenerTallerSeleccionado().id) : talleres[0]);
    if (!elegido) { pintarCamino(2, '<p class="camino-vacio">No hay talleres que reciban refacciones cerca.</p>'); return; }
    establecerTallerSeleccionado({ id: Number(elegido.id), nombre: elegido.nombre, lat: elegido.lat, lng: elegido.lng });
    if (window.CartModule && window.CartModule.asignarDestinoATodos) {
      await window.CartModule.asignarDestinoATodos({ tipo: 'taller', establecimientoId: Number(elegido.id) });
    }
    let resultados = await cotizarCamino2(vehiculo, elegido.id);
    if (gruaId !== null) resultados = resultados.filter((r) => String(r.establecimiento.id) === String(gruaId)).concat(resultados.filter((r) => String(r.establecimiento.id) !== String(gruaId)));
    const opciones = talleres.map((t) => `<option value="${Number(t.id)}"${String(t.id) === String(elegido.id) ? ' selected' : ''}>${escapeHTML(t.nombre)}</option>`).join('');
    pintarCamino(2, `<label class="camino-label" for="camino-2-taller">Taller destino (tus refacciones se envían ahí)</label>
      <select id="camino-2-taller" class="select-control w-full px-3 py-2 rounded-lg text-xs" onchange="window.LogisticsModule.seleccionarCamino(2, { tallerId: Number(this.value) })">${opciones}</select>
      ${htmlCotizaciones(resultados)}`);
    return;
  }

  // Camino 3: solo grúa a casa.
  const direcciones = await poblarDestinosCamino3();
  await cotizarDestinoCamino3(direcciones[0] ? `dir:${direcciones[0].id}` : 'mapa', { gruaId });
}

/** Recalcula el Camino 3 con el destino elegido en #camino-3-destino. */
export async function cotizarDestinoCamino3(valor, { gruaId = null } = {}) {
  const select = document.getElementById('camino-3-destino');
  if (select && valor) select.value = valor;
  const vehiculo = ubicacionVehiculo || await resolverUbicacionVehiculo();
  if (!vehiculo) return;
  let destino = null;
  if (valor === 'mapa') {
    await abrirMapaEcosistema();
    const punto = await seleccionarPuntoEnMapa({ titulo: 'Toca el destino de la grúa' });
    cerrarDialogo('ecosystem-map-modal');
    if (!punto) { pintarCamino(3, '<p class="camino-vacio">Elige un destino para cotizar la grúa.</p>'); return; }
    destino = { tipo: 'punto_mapa', lat: punto.lat, lng: punto.lng, etiqueta: 'Punto del mapa' };
  } else if (typeof valor === 'string' && valor.startsWith('dir:')) {
    const dir = (await obtenerDireccionesGuardadas()).find((d) => String(d.id) === valor.slice(4));
    if (dir) destino = { tipo: 'direccion_guardada', direccionId: dir.id, lat: dir.lat, lng: dir.lng, etiqueta: dir.alias || 'Casa' };
  }
  if (!destino) { pintarCamino(3, '<p class="camino-vacio">Guarda tu dirección de Casa en Mi Cuenta o elige un punto en el mapa.</p>'); return; }
  let resultados = await cotizarCamino3(vehiculo, destino);
  if (gruaId !== null) resultados = resultados.filter((r) => String(r.establecimiento.id) === String(gruaId)).concat(resultados.filter((r) => String(r.establecimiento.id) !== String(gruaId)));
  pintarCamino(3, htmlCotizaciones(resultados, { pagarSolo: true }));
}

/** Contrata una cotización: la agrega al carrito; con pagarSolo abre el checkout solo de servicios. */
export async function contratarServicio(uidCotizacion, { pagarSolo = false } = {}) {
  const servicio = cotizacionesCaminos.get(uidCotizacion);
  if (!servicio) { showToast('Esta cotización ya no está vigente. Vuelve a cotizar.', 'warning'); return; }
  if (!ubicacionContratable()) {
    showToast('Activa tu GPS o elige el punto en el mapa antes de contratar.', 'warning', 5000);
    return;
  }
  if (!window.CartModule) return;
  window.CartModule.agregarServicio({ ...servicio });
  cotizacionesCaminos.delete(uidCotizacion);
  if (pagarSolo && window.CartModule.abrirCheckoutSoloServicios) window.CartModule.abrirCheckoutSoloServicios();
}

/** "🗺️ Ver ruta" de una cotización: abre el mapa y traza origen → destino. */
export async function verRutaCotizacion(uidCotizacion) {
  const servicio = cotizacionesCaminos.get(uidCotizacion);
  if (!servicio) return;
  await abrirMapaEcosistema();
  trazarRuta(servicio.origen, servicio.destino, servicio.nombreProveedor);
}

/** Desplaza a la sección de Auxilio Vial (cerrando mapa o carrito) y enfoca su título. */
export function irAAuxilioVial(camino = null) {
  const mapaModal = document.getElementById('ecosystem-map-modal');
  if (mapaModal && !mapaModal.classList.contains('hidden') && !seleccionPendiente) cerrarMapaEcosistema();
  const overlay = document.getElementById('cart-overlay');
  if (overlay && !overlay.classList.contains('hidden') && window.CartModule) window.CartModule.toggleCart();
  const seccion = document.getElementById('auxilio-vial');
  if (seccion) seccion.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const titulo = document.getElementById('auxilio-vial-titulo');
  if (titulo) setTimeout(() => titulo.focus({ preventScroll: true }), 350);
  if (camino !== null && ![1, 2, 3].includes(Number(camino))) return;
}
