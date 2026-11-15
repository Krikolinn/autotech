/* ============================================
   AUTOTECH PRO — ai-agent.js
   Agente IA Transaccional Autónomo 2.0 (Fase 5)
   ============================================
   Adaptador DOM / red que conecta:
   - El chat (#chat-modal, #chat-mensajes, #chat-input, #chat-send-btn)
   - La Edge Function `asesor-ia` (proveedores de IA intercambiables; el formato de mensajes y herramientas es el de generateContent)
   - Las 14 herramientas definidas en ai-agent-core.js (ejecutadas en el navegador)
   - window.LogisticsModule, window.CartModule, window.ProfileModule y window.ERPModule

   Reglas de este módulo:
   - Sin lógica pura: toda la lógica de negocio vive en ai-agent-core.js y logistics-core.js.
   - Solo named exports; el loader de index.html asigna window.AIAgentModule = namespace.
   - Ninguna clave de IA llega al navegador: el modelo se invoca a través de la Edge Function
     `asesor-ia`, que exige sesión, elige el proveedor (Groq, Gemini de respaldo) y lee las
     claves de los secrets de Supabase.
   ============================================ */

import { showToast, supabaseClient, SUPABASE_URL, SUPABASE_ANON_KEY } from './app.js';
import { currentUser } from './auth.js';
import { CONFIG_FUNCIONES } from './config-publica.js';
import {
  coordenadaValida,
  calcularDistanciaKm,
  calcularTarifaEnvio,
  escapeHTML,
  formatearMXN,
  MODALIDADES,
  precioConIva,
} from './logistics-core.js';
import {
  INSTRUCCIONES_SISTEMA,
  HERRAMIENTAS_AGENTE,
  herramientasParaGemini,
  validarArgumentosHerramienta,
  disponibilidadVoz,
  ejecutarCicloAgente,
  textoPlanoParaChat,
  quitarImagenesDelHistorial,
  recortarHistorial,
  listarCandidatosPorPieza,
  buscarVariasPiezas,
  evaluarCondicionesPrecio,
  diagnosticarFalla,
  decodificarVIN,
  construirPedidoTemporal,
  calcularDesglosePedido,
  resumenPreOrdenParaModelo,
  htmlTarjetaPreOrden,
  htmlFichasProductos,
  htmlIdentificacionVisual,
  componentesDePieza,
  SIN_COINCIDENCIAS_VISUAL,
  modalidadDeDestino,
  FUENTES_RESULTADO,
  evaluarIdentificacionVisual,
  validarImagenAsesor,
  dimensionesReducidas,
} from './ai-agent-core.js';

// ── ESTADO DE LA SESIÓN DEL CHAT ──────────
// Todo el estado del agente se descarta cuando se recarga la página (Req. 2.2).

/** Historial de contents de Gemini (role: user | model). */
let historialContents = [];

/** Última tarjeta generada en el ciclo; su HTML no se envía al modelo. */
let tarjetaDelCiclo = '';

/** Piezas encontradas en el ciclo (por Clave_Parte): se muestran en fichas con los datos del catálogo. */
const MAX_FICHAS_CICLO = 6;
let fichasDelCiclo = new Map();

/** Identificación por foto del ciclo: se muestra como inferencia con los datos de la herramienta. */
let identificacionDelCiclo = null;

/** Productos indexados por productoId (string) de la última búsqueda del agente. */
const productosConocidos = new Map();

/** Cotizaciones de servicio indexadas por uid. */
const cotizacionesServicio = new Map();

/** Pedidos temporales indexados por id. */
const pedidosTemporales = new Map();

/** true si hay una llamada en vuelo a la Edge Function. */
let procesando = false;

/** AbortController de la petición en curso; null si no hay ninguna. */
let controladorActual = null;

/** true si el botón de voz está activo. */
let escuchandoVoz = false;

// ── CONSTANTES ────────────────────────────

const MAX_PASOS_CICLO = 6;
const MAX_TURNOS_HISTORIAL = 30;
const DURACION_MS_TOAST_AVISO = 4000;

// Prefijo de mensaje del agente para la burbuja del chat.
const ROL_AGENTE = 'AutoTech AI';
const ROL_USUARIO = 'Tú';

// ── UTILIDADES DOM ────────────────────────

/** Contenedor de mensajes del chat. Null si el DOM no está listo. */
function elMensajes() { return document.getElementById('chat-mensajes'); }
/** Input de texto. */
function elInput() { return document.getElementById('chat-input'); }
/** Botón de enviar. */
function elBtnEnviar() { return document.getElementById('chat-send-btn'); }
/** Fila de input (se muestra solo con sesión). */
function elFilaInput() { return document.getElementById('chat-input-row'); }
/** Aviso de "inicia sesión". */
function elAvisoNoSesion() { return document.getElementById('chat-disabled-msg'); }
/** Botón flotante del chat. */
function elBtnFab() { return document.getElementById('btn-asesor-ia'); }

/** Hace scroll al final del área de mensajes. */
function scrollAlFinal() {
  const cont = elMensajes();
  if (cont) cont.scrollTop = cont.scrollHeight;
}

/**
 * Añade una burbuja de mensaje al área de chat.
 * @param {'usuario' | 'agente' | 'sistema'} rol
 * @param {string} texto Texto plano (se escapa antes de mostrarse).
 * @param {string} [htmlExtra] HTML adicional (ya seguro) que se añade tras el texto.
 * @returns {HTMLElement} El elemento insertado.
 */
function agregarBurbuja(rol, texto, htmlExtra = '') {
  const cont = elMensajes();
  if (!cont) return document.createElement('div');

  const esusuario = rol === 'usuario';
  const div = document.createElement('div');
  div.className = esusuario
    ? 'chat-bubble-user ml-6 text-right p-3 rounded-2xl'
    : rol === 'sistema'
    ? 'chat-bubble-sistema mx-2 p-2 rounded-xl text-center'
    : 'chat-bubble-ai mr-6 p-3 rounded-2xl';

  const remitente = esusuario ? ROL_USUARIO : (rol === 'sistema' ? '' : ROL_AGENTE);
  const claseRemitente = esusuario ? 'text-zinc-500' : 'text-orange-500';

  div.innerHTML = `
    ${remitente ? `<span class="block text-[9px] font-black uppercase tracking-wider mb-1 ${claseRemitente}">${escapeHTML(remitente)}</span>` : ''}
    <span class="text-zinc-200 leading-relaxed text-[11px] whitespace-pre-wrap">${escapeHTML(texto)}</span>
    ${htmlExtra}`;

  cont.appendChild(div);
  scrollAlFinal();
  return div;
}

/**
 * Reemplaza el contenido de texto de una burbuja existente.
 * Útil para actualizar el "indicador de carga" con la respuesta real.
 */
function actualizarBurbuja(elemento, texto, htmlExtra = '') {
  if (!elemento) return;
  const remitenteSel = elemento.querySelector('span:first-child');
  const textoSel = elemento.querySelector('span.whitespace-pre-wrap');
  if (textoSel) textoSel.textContent = texto;
  // Limpiar y volver a añadir el htmlExtra (tarjeta pre-orden, etc.)
  const htmlPrevio = elemento.querySelector(':scope > *:last-child');
  if (htmlExtra) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = htmlExtra;
    if (htmlPrevio && htmlPrevio !== remitenteSel && htmlPrevio !== textoSel) htmlPrevio.remove();
    elemento.appendChild(wrapper);
  }
  scrollAlFinal();
}

/** Muestra los tres puntos de carga del agente. Devuelve el elemento para actualizarlo luego. */
function mostrarIndicadorCarga() {
  const cont = elMensajes();
  if (!cont) return null;
  const div = document.createElement('div');
  div.className = 'chat-bubble-ai mr-6 p-3 rounded-2xl flex items-center gap-1.5';
  div.setAttribute('aria-label', 'El agente está procesando');
  div.setAttribute('role', 'status');
  div.innerHTML = `
    <span class="w-1.5 h-1.5 rounded-full bg-orange-400 animate-bounce" style="animation-delay:0ms"></span>
    <span class="w-1.5 h-1.5 rounded-full bg-orange-400 animate-bounce" style="animation-delay:150ms"></span>
    <span class="w-1.5 h-1.5 rounded-full bg-orange-400 animate-bounce" style="animation-delay:300ms"></span>`;
  cont.appendChild(div);
  scrollAlFinal();
  return div;
}

/** Actualiza el UI del botón de enviar según el estado de procesamiento. */
function actualizarEstadoBoton() {
  const btn = elBtnEnviar();
  if (!btn) return;
  if (procesando) {
    btn.disabled = false;
    btn.title = 'Cancelar';
    btn.innerHTML = '<i class="fa-solid fa-stop text-red-400"></i>';
    btn.onclick = cancelarRespuesta;
  } else {
    btn.disabled = false;
    btn.title = 'Enviar';
    btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i>';
    btn.onclick = enviarMensajeAgente;
  }
}

// ── SESIÓN ────────────────────────────────

/**
 * Actualiza la visibilidad del input y del aviso de sesión.
 * Se llama al abrir el chat y cuando cambia la autenticación.
 */
// Staging se empaqueta con el asesor apagado hasta tener su propia clave y tope de gasto (CONFIG_FUNCIONES).
const ASESOR_DISPONIBLE = CONFIG_FUNCIONES?.asesorIA !== false;
const AVISO_NO_DISPONIBLE = 'El Asesor IA no está disponible temporalmente en este entorno. El catálogo, el carrito, los talleres y el auxilio vial funcionan con normalidad.';

function sincronizarEstadoSesion() {
  if (!ASESOR_DISPONIBLE) {
    elFilaInput()?.classList.add('hidden');
    elAvisoNoSesion()?.classList.add('hidden');
    return;
  }
  const usuario = typeof currentUser !== 'undefined' ? currentUser : window.AuthModule?.currentUser;
  const tieneSesion = Boolean(usuario);
  elFilaInput()?.classList.toggle('hidden', !tieneSesion);
  elAvisoNoSesion()?.classList.toggle('hidden', tieneSesion);
  actualizarEstadoBoton();
}

// ── LLAMADA AL MODELO (Edge Function `asesor-ia`) ────

/** Error de la Edge Function con mensaje apto para la persona y el estado HTTP para diagnóstico. */
class ErrorAsesorIA extends Error {
  constructor(mensajeUsuario, estado) {
    super(mensajeUsuario);
    this.name = 'ErrorAsesorIA';
    this.estado = estado;
  }
}

/** Espera máxima (s) que el navegador acepta para reintentar una vez tras un rate limit del proveedor. */
const ESPERA_MAX_REINTENTO_S = 30;

/** Aviso visible mientras se espera cupo del proveedor (lo fija enviarMensajeAgente). */
let alEsperarCupo = () => {};

/** setTimeout que se corta si la persona cancela la respuesta. */
function esperarCancelable(ms, signal) {
  return new Promise((resolver, rechazar) => {
    if (signal?.aborted) return rechazar(new DOMException('Cancelado', 'AbortError'));
    const t = setTimeout(resolver, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); rechazar(new DOMException('Cancelado', 'AbortError')); }, { once: true });
  });
}

const MENSAJES_ESTADO_ASESOR = Object.freeze({
  401: 'Tu sesión expiró. Vuelve a iniciar sesión para usar el Agente IA.',
  403: 'El Agente IA no acepta solicitudes desde este sitio.',
  404: 'El Agente IA todavía no está desplegado en el servidor.',
  413: 'El mensaje o la imagen son demasiado grandes.',
  422: 'El análisis de fotos no está disponible por ahora. Describe la pieza con texto.',
  429: 'El Agente IA está saturado o hiciste muchas consultas seguidas. Espera un momento.',
  500: 'El Agente IA no está configurado en el servidor.',
  502: 'El servicio de IA no respondió. Intenta de nuevo en unos momentos.',
  504: 'El Agente IA tardó demasiado en responder. Intenta de nuevo.',
});

/**
 * Envía el historial y las herramientas a la Edge Function `asesor-ia`, que actúa
 * como proxy autenticado hacia el proveedor de IA configurado en el servidor. Se usa fetch (y no functions.invoke) para
 * poder cancelar con AbortSignal cuando la persona pulsa "detener".
 * @param {Array<object>} contents Historial completo de la conversación.
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ role: string, parts: Array<object> }>}
 */
async function llamarModelo(contents, signal, { reintento = false } = {}) {
  if (!ASESOR_DISPONIBLE) throw new ErrorAsesorIA(AVISO_NO_DISPONIBLE, 503);
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session?.access_token) throw new ErrorAsesorIA(MENSAJES_ESTADO_ASESOR[401], 401);

  const respuesta = await fetch(`${SUPABASE_URL}/functions/v1/asesor-ia`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: SUPABASE_ANON_KEY,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: INSTRUCCIONES_SISTEMA }] },
      contents,
      tools: herramientasParaGemini(),
    }),
    signal,
  });

  let cuerpo = null;
  try {
    cuerpo = await respuesta.json();
  } catch (err) {
    console.error('[AgenteIA] Respuesta no JSON de asesor-ia', respuesta.status, err);
  }
  if (!respuesta.ok) {
    console.error('[AgenteIA] asesor-ia respondió', respuesta.status, cuerpo);
    const espera = Math.ceil(Number(cuerpo?.reintentar_s));
    // Cuota por minuto del proveedor con espera corta: se reintenta una vez para no perder un ciclo de
    // varios pasos a la mitad (el límite propio por usuario, codigo limite_usuario, no se reintenta).
    if (respuesta.status === 429 && !reintento && cuerpo?.codigo === 'rate_limit' && espera > 0 && espera <= ESPERA_MAX_REINTENTO_S) {
      alEsperarCupo(espera);
      await esperarCancelable(espera * 1000 + 250, signal);
      return llamarModelo(contents, signal, { reintento: true });
    }
    const mensaje = respuesta.status === 429 && espera > 0
      ? `El Agente IA alcanzó su límite de uso por minuto. Intenta de nuevo en ${espera} ${espera === 1 ? 'segundo' : 'segundos'}.`
      : MENSAJES_ESTADO_ASESOR[respuesta.status] ?? 'El Agente IA no está disponible en este momento.';
    throw new ErrorAsesorIA(mensaje, respuesta.status);
  }
  const contenido = cuerpo?.content;
  if (!contenido) throw new ErrorAsesorIA('La IA no devolvió una respuesta.', 502);
  return {
    role: contenido.role ?? 'model',
    parts: Array.isArray(contenido.parts) ? contenido.parts : [],
  };
}

// ── IMPLEMENTACIONES DE LAS 14 HERRAMIENTAS ──

/**
 * Ejecuta una herramienta por nombre con los argumentos ya validados.
 * Cada implementación accede a los módulos de la Fase 4 a través de window.*.
 * @param {string} nombre
 * @param {object} args
 * @returns {Promise<unknown>}
 */
async function ejecutarHerramienta(nombre, args) {
  switch (nombre) {

    // ── 1. buscar_refacciones_multirefaccionaria ───────────────────────────
    case 'buscar_refacciones_multirefaccionaria': {
      const LM = window.LogisticsModule;
      if (!LM) throw new Error('El motor logístico no está disponible.');

      const { filas, sucursales } = await obtenerFilasYSucursales();
      const origenActual = await origenDelCliente();
      // Sin destino explícito se cotiza a la ubicación elegida, con la misma modalidad que usará el
      // carrito (GPS → Express; dirección o punto del mapa → envío directo).
      const destino = resolverDestinoParaAgente(args.destino_tipo ?? 'gps', args.destino_id, origenActual);
      const modalidad = destino ? modalidadDeDestino(destino.tipo) : MODALIDADES.DIRECTO;

      // Sin piezas se conserva la búsqueda individual; query es opcional (p. ej. todo lo de un vehículo o categoría).
      const agrupada = Array.isArray(args.piezas) && args.piezas.length > 0;
      const entrada = {
        filas,
        sucursales,
        destino: destino?.lat !== undefined ? { lat: destino.lat, lng: destino.lng } : null,
        modalidad,
        ordenarPor: args.ordenar_por ?? 'menor_costo_total_con_envio',
      };
      const filtrosComunes = {
        marca_auto: args.marca_auto,
        modelo_auto: args.modelo_auto,
        ano: args.ano,
        categoria_id: args.categoria_id,
        precio_maximo: args.precio_maximo,
      };
      const fotoPorProducto = new Map(filas.filter((f) => f.foto_vendedor_url).map((f) => [String(f.id), f.foto_vendedor_url]));
      // Compactar e indexar todos los candidatos para armar_pedido_multidestino.
      const compactarPieza = (pieza) => {
        // La URL firmada de la foto aprobada solo va a la ficha, nunca al modelo.
        const fotoVendedorUrl = pieza.candidatos.map((c) => fotoPorProducto.get(String(c.productoId))).find(Boolean) ?? null;
        if (fichasDelCiclo.size < MAX_FICHAS_CICLO || fichasDelCiclo.has(pieza.claveParte)) fichasDelCiclo.set(pieza.claveParte, { ...pieza, fotoVendedorUrl });
        for (const c of pieza.candidatos) {
          productosConocidos.set(String(c.productoId), {
            productoId: c.productoId,
            nombre: pieza.nombre,
            precio: c.precio,
            stock: c.stock,
            refaccionariaId: c.refaccionariaId,
            sucursalNombre: c.sucursalNombre,
            claveParte: pieza.claveParte,
          });
        }
        return {
          claveParte: pieza.claveParte,
          nombre: pieza.nombre,
          vehiculoIndicadoPorVendedor: pieza.vehiculoIndicadoPorVendedor,
          esDemo: pieza.esDemo,
          fotoVendedorAprobada: pieza.fotoVendedorAprobada,
          compatibilidad: pieza.compatibilidad,
          categoriaId: pieza.categoriaId,
          candidatos: pieza.candidatos,
        };
      };
      if (agrupada) {
        const { resultados, avisos } = buscarVariasPiezas({
          ...entrada,
          consultas: args.piezas.map((p) => p?.query),
          filtrosComunes,
          limitePorPieza: args.limite ?? 3,
        });
        if (!resultados.length) return { error: 'Indica al menos una pieza en piezas[].query.' };
        return { fuentes: FUENTES_RESULTADO, fichas: 'mostradas_en_chat', resultados: resultados.map((r) => ({ ...r, piezas: r.piezas.map(compactarPieza) })), avisos };
      }
      const resultado = listarCandidatosPorPieza({
        ...entrada,
        filtros: { ...filtrosComunes, query: args.query },
        limite: args.limite ?? 8,
      });
      return { fuentes: FUENTES_RESULTADO, ...(resultado.length ? { fichas: 'mostradas_en_chat' } : {}), piezas: resultado.map(compactarPieza) };
    }

    // ── 2. evaluar_condiciones_precio ─────────────────────────────────────
    case 'evaluar_condiciones_precio': {
      const piezas = (args.items ?? []).map((it) => {
        const clave = String(it.clave_parte ?? '');
        // Tomar todos los candidatos conocidos de esta clave.
        const candidatos = [...productosConocidos.values()].filter((p) => p.claveParte === clave);
        return {
          claveParte: clave,
          nombre: candidatos[0]?.nombre ?? clave,
          candidatos: candidatos.map((c) => ({
            ...c,
            costoEnvio: null, // Se recalcula con la evaluación si hace falta.
            totalConEnvio: null,
          })),
          cantidad: it.cantidad ?? 1,
          precioMaximo: it.precio_maximo,
        };
      });
      return evaluarCondicionesPrecio(piezas, args.reglas_usuario ?? {});
    }

    // ── 3. diagnosticar_falla_y_recomendar_kit ────────────────────────────
    case 'diagnosticar_falla_y_recomendar_kit': {
      return diagnosticarFalla(args.sintomas_usuario ?? '', args.vehiculo ?? {});
    }

    // ── 4. obtener_ubicacion_actual_gps ───────────────────────────────────
    case 'obtener_ubicacion_actual_gps': {
      const LM = window.LogisticsModule;
      if (!LM) throw new Error('El motor logístico no está disponible.');
      // Primero el origen que el cliente ya eligió (dirección, punto manual o GPS vigente): pedir el
      // GPS sin necesidad cambiaría su elección y, si el permiso está negado, lo dejaría sin origen.
      const elegido = await origenDelCliente();
      if (elegido?.estado === 'confirmada' && !(args.forzar_gps === true && elegido.fuente !== 'gps')) {
        return {
          obtenido: true,
          fuente: elegido.fuente,
          lat: elegido.lat,
          lng: elegido.lng,
          precisionM: elegido.precisionM ?? null,
          etiqueta: elegido.etiqueta,
          ...(elegido.aproximada ? { aproximada: true, advertencia: 'Ubicación aproximada (margen mayor a 1 km): sirve para distancias, no para enviar grúa o mecánico. Pide al cliente elegir su punto en el mapa.' } : {}),
          ...(elegido.fuente !== 'gps' ? { confirmar_con_cliente: 'Es la ubicación que el cliente eligió en la app, no su GPS en vivo. Si el cliente todavía no dijo que el vehículo está ahí, pregúntaselo antes de cotizar grúa o servicio móvil; si dice que no, vuelve a llamar con forzar_gps.' } : {}),
        };
      }
      // Igual que el botón «Usar mi GPS»: fija el modo GPS, pide el permiso y actualiza el catálogo.
      if (typeof window.usarMiGPS === 'function') await window.usarMiGPS();
      else LM.establecerModoOrigen?.('gps');
      const resultado = await origenDelCliente();
      if (resultado?.estado !== 'confirmada') {
        return {
          obtenido: false,
          motivo: resultado?.motivo ?? 'No se pudo obtener la ubicación GPS.',
          instruccion: 'El cliente debe activar el GPS en la configuración del navegador, elegir una dirección guardada o marcar su ubicación en el mapa.',
        };
      }
      return {
        obtenido: true,
        fuente: resultado.fuente,
        lat: resultado.lat,
        lng: resultado.lng,
        precisionM: resultado.precisionM ?? null,
        etiqueta: resultado.etiqueta,
        ...(resultado.aproximada ? { aproximada: true, advertencia: 'Ubicación aproximada (margen mayor a 1 km): sirve para distancias, no para enviar grúa o mecánico. Pide al cliente elegir su punto en el mapa.' } : {}),
      };
    }

    // ── 5. gestionar_perfil_y_garage_ia ──────────────────────────────────
    case 'gestionar_perfil_y_garage_ia': {
      const PM = window.ProfileModule;
      if (!PM) throw new Error('El módulo de perfil no está disponible.');
      const usuario = typeof currentUser !== 'undefined' ? currentUser : window.AuthModule?.currentUser;
      if (!usuario) throw new Error('El cliente debe iniciar sesión para gestionar su perfil.');

      switch (args.accion) {
        case 'listar_garage': {
          const garage = await PM.obtenerGarageUsuario?.() ?? [];
          return { vehiculos: garage };
        }
        case 'listar_direcciones': {
          const dirs = await PM.obtenerDireccionesUsuario?.(args.datos?.alias ?? null) ?? [];
          return { direcciones: dirs };
        }
        case 'agregar_vehiculo':
          // Propone el alta; el usuario confirma pulsando el botón en la UI de perfil.
          return {
            accion: 'pendiente_confirmacion',
            tipo: 'vehiculo',
            datos: args.datos ?? {},
            instruccion: 'Muestro el formulario de Mi Garage para que el cliente confirme el alta.',
          };
        case 'agregar_direccion':
          return {
            accion: 'pendiente_confirmacion',
            tipo: 'direccion',
            datos: args.datos ?? {},
            instruccion: 'Muestro el formulario de Mis Ubicaciones para que el cliente confirme el alta.',
          };
        default:
          throw new Error(`Acción de perfil desconocida: ${args.accion}`);
      }
    }

    // ── 6. buscar_servicios_ecosistema ────────────────────────────────────
    case 'buscar_servicios_ecosistema': {
      const LM = window.LogisticsModule;
      if (!LM) throw new Error('El motor logístico no está disponible.');
      const { establecimientos } = await window.LogisticsModule.cargarDatosEcosistema?.() ?? { establecimientos: [] };
      const filtros = {
        giro: tipoAGiro(args.tipo_servicio),
        solo24h: args.solo_abiertos_24h === true,
        soloMovil: args.requiere_servicio_movil === true,
      };
      let lista = LM.filtrarDirectorio(establecimientos, filtros);
      // Filtro recibe_piezas (solo talleres).
      if (args.recibe_piezas === true) lista = lista.filter((e) => e.recibePiezas === true);

      // Orden por distancia si hay coordenadas.
      const origenActual = await origenDelCliente();
      const refLat = args.lat_cliente ?? (origenActual?.estado === 'confirmada' ? origenActual.lat : null);
      const refLng = args.lng_cliente ?? (origenActual?.estado === 'confirmada' ? origenActual.lng : null);
      if (coordenadaValida(refLat, refLng)) {
        lista = lista.map((e) => ({
          ...e,
          _distKm: e.lat !== null && e.lng !== null ? calcularDistanciaKm(refLat, refLng, e.lat, e.lng) : Infinity,
        })).sort((a, b) => a._distKm - b._distKm);
      }

      const limite = Math.max(1, Math.min(10, args.limite ?? 5));
      return { servicios: lista.slice(0, limite).map((e) => ({
        id: e.id,
        nombre: e.nombre,
        tipo: e.tipo,
        giro: e.giro,
        distanciaKm: Number.isFinite(e._distKm) ? Math.round(e._distKm * 10) / 10 : null,
        distancia: Number.isFinite(e._distKm) ? `${(Math.round(e._distKm * 10) / 10)} km` : 'sin distancia',
        movil: e.movil,
        abierto24h: e.abierto24h,
        tarifaBase: e.tarifaBase,
        costoPorKm: e.costoPorKm,
        calificacion: e.calificacion,
        totalResenas: e.totalResenas,
        telefono: e.telefono,
        direccion: e.direccion,
      })) };
    }

    // ── 7. cotizar_servicio_grua_o_mecanico ───────────────────────────────
    case 'cotizar_servicio_grua_o_mecanico': {
      const LM = window.LogisticsModule;
      if (!LM) throw new Error('El motor logístico no está disponible.');

      const origenActual = await origenDelCliente();
      if (!origenActual || origenActual.estado !== 'confirmada') {
        return { error: 'Se necesita la ubicación GPS del vehículo para cotizar. Pídele al cliente que la active.' };
      }
      if (origenActual.aproximada) {
        return { error: 'La ubicación GPS es aproximada (margen mayor a 1 km) y no sirve para enviar una grúa o un mecánico. Pídele al cliente que elija su punto exacto con «Elegir en el mapa» o una dirección guardada.' };
      }
      const vehiculo = { lat: origenActual.lat, lng: origenActual.lng, etiqueta: origenActual.etiqueta || 'Ubicación del vehículo' };

      // Mismas reglas que los caminos de Auxilio Vial (cotizarCamino1/2/3), para que el agente y la
      // pantalla den el mismo precio: un servicio móvil cobra del proveedor al vehículo; una grúa,
      // del vehículo al destino. El destino de la grúa es obligatorio.
      const { establecimientos } = await LM.cargarDatosEcosistema?.() ?? { establecimientos: [] };
      const giro = args.tipo === 'grua' ? 'grua' : args.tipo === 'vulcanizadora_movil' ? 'vulcanizadora' : 'taller';
      let proveedores = establecimientos.filter((e) => e.giro === giro && e.visible !== false && coordenadaValida(e.lat, e.lng)
        && (args.tipo === 'grua' || e.movil === true));
      // Un id de otro giro (p. ej. el taller destino pasado como grúa) no detiene la cotización: se
      // cotizan los del giro correcto y se avisa, para no gastar otro paso del ciclo en corregirlo.
      let nota = null;
      if (args.establecimiento_id) {
        const elegido = proveedores.filter((e) => e.id === args.establecimiento_id);
        if (elegido.length > 0) proveedores = elegido;
        else nota = `El establecimiento ${args.establecimiento_id} no ofrece "${args.tipo}"${args.tipo === 'grua' ? '' : ' a domicilio'}; se cotizan los que sí lo ofrecen.`;
      }
      if (proveedores.length === 0) return { error: `No hay proveedores registrados para "${args.tipo}".` };

      let destino = { tipo: 'gps', lat: vehiculo.lat, lng: vehiculo.lng, etiqueta: vehiculo.etiqueta };
      let kmServicio = null;
      if (args.tipo === 'grua') {
        if (args.destino_tipo === 'taller') {
          const taller = establecimientos.find((e) => String(e.id) === String(args.destino_id) && e.giro === 'taller');
          if (!taller || !coordenadaValida(taller.lat, taller.lng)) return { error: 'Indica un taller registrado (id de buscar_servicios_ecosistema) como destino de la grúa.' };
          destino = { tipo: 'taller', establecimientoId: Number(taller.id), lat: taller.lat, lng: taller.lng, etiqueta: taller.nombre };
        } else if (args.destino_tipo === 'direccion_guardada') {
          const dirs = await window.ProfileModule?.obtenerDireccionesUsuario?.() ?? [];
          const dir = dirs.find((d) => String(d.id) === String(args.destino_id));
          const lat = Number(dir?.latitud ?? dir?.lat);
          const lng = Number(dir?.longitud ?? dir?.lng);
          if (!dir || !coordenadaValida(lat, lng)) return { error: 'La dirección guardada no existe o no tiene coordenadas; pide al cliente elegir otra.' };
          destino = { tipo: 'direccion_guardada', direccionId: dir.id, lat, lng, etiqueta: dir.alias ?? 'Dirección guardada' };
        } else {
          return { error: 'Para cotizar una grúa falta el destino: pregunta si va a un taller o a una dirección guardada.' };
        }
        kmServicio = LM.calcularRutaRecta(vehiculo, destino).km;
      }

      const cotizaciones = proveedores.map((est) => {
        const km = kmServicio ?? LM.calcularRutaRecta(est, vehiculo).km;
        const cot = LM.cotizarServicio(est, km);
        const servicio = {
          uid: `cot-${args.tipo}-${est.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          tipo: args.tipo,
          establecimientoId: Number(est.id),
          nombreProveedor: est.nombre,
          origen: args.tipo === 'grua' ? { lat: vehiculo.lat, lng: vehiculo.lng, etiqueta: vehiculo.etiqueta } : { lat: est.lat, lng: est.lng, etiqueta: 'Base del proveedor' },
          destino,
          kmFacturable: cot.kmFacturable,
          tarifaBase: cot.banderazo,
          costoPorKm: cot.costoPorKm,
          costoKm: cot.costoKm,
          total: cot.total,
          creadoEn: new Date().toISOString(),
        };
        cotizacionesServicio.set(servicio.uid, servicio);
        return servicio;
      }).sort((a, b) => a.total - b.total || a.kmFacturable - b.kmFacturable).slice(0, 5);

      return {
        aviso: 'Distancia en línea recta (la ruta real puede ser mayor). Al cliente dile totalConIva.',
        ...(nota ? { nota } : {}),
        cotizaciones: cotizaciones.map(({ uid, nombreProveedor, establecimientoId, kmFacturable, tarifaBase, costoPorKm, total, destino: d }) => ({
          id_cotizacion: uid, nombreProveedor, establecimientoId, kmFacturable, tarifaBase, costoPorKm, total, totalConIva: precioConIva(total), destino: d.etiqueta,
        })),
      };
    }

    // ── 8. armar_pedido_multidestino ──────────────────────────────────────
    case 'armar_pedido_multidestino': {
      const LM = window.LogisticsModule;
      if (!LM) throw new Error('El motor logístico no está disponible.');
      const origenActual = await origenDelCliente();

      const { items, servicios, errores } = construirPedidoTemporal({
        grupos: args.grupos_envio ?? [],
        productos: productosConocidos,
        resolverDestino: (tipo, id) => resolverDestinoParaAgente(tipo, id, origenActual),
        servicios: args.servicios_adicionales ?? [],
        cotizaciones: cotizacionesServicio,
      });

      if (errores.length > 0 && items.length === 0) {
        return { error: `No se pudo armar el pedido: ${errores.join('; ')}` };
      }

      const { sucursales } = await window.LogisticsModule.cargarDatosEcosistema?.() ?? { sucursales: [] };
      const coordGps = origenActual?.estado === 'confirmada' ? { lat: origenActual.lat, lng: origenActual.lng } : null;
      const desglose = calcularDesglosePedido({ items, servicios }, { sucursales, coordenadasGps: coordGps });

      const id = `po-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      pedidosTemporales.set(id, { id, items, servicios, desglose, estado: 'pendiente', evaluacion: null });

      return { ...resumenPreOrdenParaModelo({ id, pedido: { items, servicios }, desglose }), advertencias: errores };
    }

    // ── 9. calcular_cotizacion_y_desglose ─────────────────────────────────
    case 'calcular_cotizacion_y_desglose': {
      const pedido = pedidosTemporales.get(args.pedido_temporal_id);
      if (!pedido) return { error: `No se encontró el pedido ${args.pedido_temporal_id}. Vuelve a armarlo.` };

      const LM = window.LogisticsModule;
      const origenActual = await origenDelCliente();
      const { sucursales } = await window.LogisticsModule?.cargarDatosEcosistema?.() ?? { sucursales: [] };
      const coordGps = origenActual?.estado === 'confirmada' ? { lat: origenActual.lat, lng: origenActual.lng } : null;

      // Recalcular con la ubicación más reciente.
      const desglose = calcularDesglosePedido({ items: pedido.items, servicios: pedido.servicios }, { sucursales, coordenadasGps: coordGps });
      pedido.desglose = desglose;

      // Renderizar la Tarjeta de Pre-Orden dentro del chat.
      tarjetaDelCiclo = htmlTarjetaPreOrden({ id: pedido.id, pedido, desglose, evaluacion: pedido.evaluacion, estado: pedido.estado });

      return { ...resumenPreOrdenParaModelo({ id: pedido.id, pedido, desglose }), tarjeta: 'mostrada_en_chat' };
    }

    // ── 10. ejecutar_cobro_y_despacho ─────────────────────────────────────
    case 'ejecutar_cobro_y_despacho': {
      // Esta herramienta NUNCA cobra. Solo muestra la tarjeta y espera el botón.
      const pedido = pedidosTemporales.get(args.orden_id);
      if (!pedido) return { error: `No se encontró el pedido ${args.orden_id}. Vuelve a armarlo.` };
      if (pedido.estado !== 'pendiente') {
        return {
          estado: pedido.estado,
          mensaje: pedido.estado === 'autorizada' ? 'La orden ya fue autorizada; revisa el carrito para confirmar el pago.' : 'La orden está en modificación.',
        };
      }
      // Recalcular para asegurar que la tarjeta esté actualizada.
      tarjetaDelCiclo = htmlTarjetaPreOrden({ id: pedido.id, pedido, desglose: pedido.desglose, evaluacion: pedido.evaluacion, estado: 'pendiente' });
      return {
        pedido_temporal_id: pedido.id,
        accion: 'esperando_autorizacion',
        mensaje: 'La tarjeta de pre-orden está lista. Solo avanza cuando el cliente pulsa "Autorizar".',
        tarjeta: 'mostrada_en_chat',
        listoParaPagar: pedido.desglose?.resumen?.listoParaPagar ?? false,
      };
    }

    // ── 11. controlar_interfaz_catalogo ───────────────────────────────────
    case 'controlar_interfaz_catalogo': {
      if (args.limpiar) {
        const limpiar = (id) => { const el = document.getElementById(id); if (el) el.value = ''; };
        ['search-input', 'filtro-precio', 'filtro-auto'].forEach(limpiar);
        const sel = document.getElementById('filtro-optimizacion');
        if (sel) sel.value = 'barato';
      } else {
        if (args.busqueda !== undefined) {
          const inp = document.getElementById('search-input');
          if (inp) { inp.value = args.busqueda; inp.dispatchEvent(new Event('input', { bubbles: true })); }
        }
        if (args.vehiculo !== undefined) {
          const inp = document.getElementById('filtro-auto');
          if (inp) { inp.value = args.vehiculo; inp.dispatchEvent(new Event('change', { bubbles: true })); }
        }
        if (args.precio_max !== undefined) {
          const inp = document.getElementById('filtro-precio');
          if (inp) { inp.value = String(args.precio_max); inp.dispatchEvent(new Event('change', { bubbles: true })); }
        }
        if (args.categoria_id !== undefined) {
          window.seleccionarCategoria?.(args.categoria_id);
        }
        if (args.filtro_orden !== undefined) {
          const sel = document.getElementById('filtro-optimizacion');
          if (sel) { sel.value = args.filtro_orden; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        }
      }
      window.ejecutarFiltros?.();
      document.getElementById('catalogo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return { ok: true, accion: args.limpiar ? 'filtros_limpiados' : 'filtros_aplicados' };
    }

    // ── 12. abrir_modal_interfaz ──────────────────────────────────────────
    case 'abrir_modal_interfaz': {
      switch (args.nombre_modal) {
        case 'carrito':
          window.CartModule?.toggleCart?.();
          break;
        case 'mi_cuenta':
          window.AuthModule?.toggleAccountModal?.();
          if (args.tab_opcional) window.ProfileModule?.switchProfileTab?.(args.tab_opcional);
          break;
        case 'mapa_ecosistema':
          await window.LogisticsModule?.abrirMapaEcosistema?.();
          break;
        case 'auxilio_vial':
          document.getElementById('auxilio-vial')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          break;
        case 'erp_admin': {
          const usuario = typeof currentUser !== 'undefined' ? currentUser : window.AuthModule?.currentUser;
          const rolActual = window.AuthModule?.currentRole ?? usuario?.rol;
          const rolPermitido = ['empleado', 'admin_refaccionaria', 'superadmin'].includes(rolActual);
          if (!rolPermitido) return { error: 'El ERP solo está disponible para empleados y administradores.' };
          // Mostrar el modal ERP quitando la clase hidden (no hay export abrirModal en inventory-excel.js).
          const modalERP = document.getElementById('erp-modal');
          if (modalERP) {
            modalERP.classList.remove('hidden');
            window.ERPModule?.switchERPTab?.('dashboard');
          }
          break;
        }
        default:
          return { error: `Modal desconocido: ${args.nombre_modal}` };
      }
      return { ok: true, abierto: args.nombre_modal };
    }

    // ── 13. entrada_por_voz_manos_sucias ──────────────────────────────────
    case 'entrada_por_voz_manos_sucias': {
      return disponibilidadVoz({
        hayReconocimiento: Boolean(window.SpeechRecognition || window.webkitSpeechRecognition),
        contextoSeguro: window.isSecureContext === true,
        hayBoton: Boolean(document.querySelector('.chat-voice-btn')),
      });
    }

    // ── 14. reconocimiento_visual_pieza_o_vin ─────────────────────────────
    case 'reconocimiento_visual_pieza_o_vin': {
      // El modelo ya leyó la imagen y nos da el NIV/pieza. Decodificamos el VIN si existe.
      const resultado = {};
      if (args.vin) {
        resultado.vin = decodificarVIN(args.vin);
      }
      if (args.tipo_pieza || args.marca || args.modelo || args.ano) {
        resultado.vehiculoIdentificado = {
          marca: args.marca ?? null,
          modelo: args.modelo ?? null,
          ano: args.ano ?? null,
          tipoPieza: args.tipo_pieza ?? null,
          descripcion: args.descripcion ?? null,
        };
      }
      // Lo leído en la foto es una inferencia del modelo: con certeza baja no se busca y se indica qué pedir.
      const identificacion = evaluarIdentificacionVisual(args);
      resultado.identificacion = identificacion;
      identificacionDelCiclo = identificacion;
      // Lo leído en la foto se contrasta con el catálogo real: el modelo no puede afirmar que existe.
      if (identificacion.buscar) {
        // El año del NIV es probable, no seguro (ciclo de 30 años): no se usa para filtrar.
        const vehiculo = { marca_auto: args.marca, modelo_auto: args.modelo, ano: args.ano };
        // Una foto con varios componentes («pinza con disco») se busca componente por componente.
        const componentes = componentesDePieza(args.tipo_pieza);
        const piezas = componentes.length > 1
          ? ((await ejecutarHerramienta('buscar_refacciones_multirefaccionaria', { piezas: componentes.map((query) => ({ query })), ...vehiculo, limite: 3 })).resultados ?? []).flatMap((r) => r.piezas)
          : (await ejecutarHerramienta('buscar_refacciones_multirefaccionaria', { query: args.tipo_pieza, ...vehiculo, limite: 5 })).piezas;
        resultado.catalogo = { busquedas: componentes, piezas, encontrada: piezas.length > 0 };
        // Lo leído en una caja suele traer marca y número de parte que el catálogo no repite: si no hay
        // coincidencia exacta, se busca solo el tipo de pieza y se marca como similar, no como la misma.
        const generico = String(args.tipo_pieza).trim().split(/\s+/)[0];
        if (piezas.length === 0 && componentes.length <= 1 && generico && generico.length >= 4 && generico !== args.tipo_pieza.trim()) {
          const similares = await ejecutarHerramienta('buscar_refacciones_multirefaccionaria', {
            query: generico, marca_auto: args.marca, modelo_auto: args.modelo, ano: args.ano, limite: 5,
          });
          if (similares.piezas.length > 0) {
            resultado.catalogo.similares = similares.piezas;
            resultado.catalogo.aviso = `No hay coincidencia exacta con "${args.tipo_pieza}". Las similares son del mismo tipo de pieza, no necesariamente el mismo número de parte: dilo y pide confirmar la equivalencia.`;
          }
        }
        if (!resultado.catalogo.encontrada && !resultado.catalogo.similares) resultado.catalogo.aviso = SIN_COINCIDENCIAS_VISUAL;
      }
      return resultado;
    }

    default:
      throw new Error(`Herramienta no implementada: ${nombre}`);
  }
}

// ── HELPERS DE HERRAMIENTAS ───────────────

/**
 * Origen del cliente según el modo elegido en la app (GPS, dirección guardada o punto manual),
 * sin pedir permisos. El módulo logístico no tiene un getter síncrono: antes se llamaba a
 * obtenerOrigenActual(), que no existe, y el agente nunca veía la ubicación.
 * @returns {Promise<{ estado: string, lat?: number, lng?: number, etiqueta?: string, motivo?: string } | null>}
 */
async function origenDelCliente() {
  try {
    return await window.LogisticsModule?.obtenerCoordenadasCliente?.({ silencioso: true }) ?? null;
  } catch {
    return null;
  }
}

/** Obtiene las filas de productos y sucursales del catálogo actual. */
async function obtenerFilasYSucursales() {
  const LM = window.LogisticsModule;
  const filas = window._filasProductos ?? window.filasProductosCatalogo ?? [];
  const sucursales = LM ? await LM.obtenerSucursales() : [];
  return { filas, sucursales };
}

/** Mapeo de tipo de servicio a giro del ecosistema. */
function tipoAGiro(tipo) {
  if (tipo === 'grua') return 'grua';
  if (tipo === 'vulcanizadora') return 'vulcanizadora';
  return 'taller'; // taller_mecanico y electrico_automotriz
}

/**
 * Resuelve un destino de agente a un objeto de destino del carrito.
 * @returns {object | null}
 */
function resolverDestinoParaAgente(tipo, id, origenActual) {
  switch (tipo) {
    case 'gps': {
      // «Mi ubicación» = el origen confirmado, con el mismo snapshot que crea el carrito
      // (gps, direccion_guardada o punto_mapa).
      const d = window.LogisticsModule?.resolverDestinoPredeterminado?.({ origen: origenActual });
      return d && d.tipo !== 'pendiente' ? d : null;
    }
    case 'recoger_tienda':
      return { tipo: 'recoger_tienda' };
    case 'taller':
      return id ? { tipo: 'taller', establecimientoId: id, etiqueta: 'Taller seleccionado' } : null;
    case 'direccion_guardada': {
      if (!id) return null;
      // La dirección se resolverá en tiempo de checkout; aquí solo guardamos el id.
      return { tipo: 'direccion_guardada', direccionId: Number(id) || id, etiqueta: 'Dirección guardada' };
    }
    default:
      return null;
  }
}

// ── RENDERIZADO DE HERRAMIENTA EN CURSO ───

/** Texto legible del indicador mientras se ejecuta una herramienta. */
function etiquetaHerramienta(nombre) {
  const etiquetas = {
    buscar_refacciones_multirefaccionaria: '🔍 Buscando refacciones…',
    evaluar_condiciones_precio: '⚖️ Evaluando precios…',
    diagnosticar_falla_y_recomendar_kit: '🩺 Pre-diagnosticando…',
    obtener_ubicacion_actual_gps: '📍 Obteniendo ubicación GPS…',
    gestionar_perfil_y_garage_ia: '👤 Consultando tu perfil…',
    buscar_servicios_ecosistema: '🗺️ Buscando servicios cercanos…',
    cotizar_servicio_grua_o_mecanico: '💲 Cotizando servicio…',
    armar_pedido_multidestino: '🛒 Armando pedido…',
    calcular_cotizacion_y_desglose: '🧾 Calculando desglose…',
    ejecutar_cobro_y_despacho: '✅ Preparando orden…',
    controlar_interfaz_catalogo: '🔎 Aplicando filtros…',
    abrir_modal_interfaz: '📂 Abriendo pantalla…',
    entrada_por_voz_manos_sucias: '🎙️ Activando voz…',
    reconocimiento_visual_pieza_o_vin: '🔬 Analizando imagen…',
  };
  return etiquetas[nombre] ?? `⚙️ ${nombre}…`;
}

// ── CICLO PRINCIPAL DE ENVÍO ──────────────

/**
 * Envía el mensaje del input, ejecuta el ciclo agente ↔ herramientas y muestra la respuesta.
 * Exportado para que app.js lo delegue desde window.enviarMensaje.
 */
export async function enviarMensajeAgente() {
  const input = elInput();
  if (!ASESOR_DISPONIBLE) {
    showToast(AVISO_NO_DISPONIBLE, 'warning', DURACION_MS_TOAST_AVISO);
    return;
  }
  const texto = (input?.value ?? '').trim();
  if (!texto || procesando) return;
  tarjetaDelCiclo = '';
  fichasDelCiclo = new Map();
  identificacionDelCiclo = null;

  const usuario = typeof currentUser !== 'undefined' ? currentUser : window.AuthModule?.currentUser;
  if (!usuario) {
    showToast('Inicia sesión para usar el Asesor IA', 'warning', DURACION_MS_TOAST_AVISO);
    return;
  }

  input.value = '';
  // La foto adjunta viaja en este turno junto al texto (el modelo la ve) y después se quita del historial.
  const foto = imagenPendiente;
  let fotoEnviada = false;
  imagenPendiente = null;
  actualizarAvisoFoto();
  agregarBurbuja('usuario', foto ? `📷 ${texto}` : texto);

  procesando = true;
  actualizarEstadoBoton();

  const indicador = mostrarIndicadorCarga();
  controladorActual = new AbortController();
  const signal = controladorActual.signal;
  alEsperarCupo = (segundos) => {
    if (!indicador) return;
    indicador.className = 'chat-bubble-ai mr-6 p-3 rounded-2xl';
    indicador.innerHTML = `<span class="block text-[9px] font-black uppercase tracking-wider mb-1 text-orange-500">${escapeHTML(ROL_AGENTE)}</span><span class="text-zinc-400 text-[11px] italic">${escapeHTML(`El servicio de IA está ocupado; continúo en ${segundos} s…`)}</span>`;
    scrollAlFinal();
  };

  try {
    // Añadir el turno del usuario al historial.
    historialContents.push({ role: 'user', parts: foto ? [{ text: texto }, { inlineData: { mimeType: foto.mimeType, data: foto.data } }] : [{ text: texto }] });
    historialContents = recortarHistorial(historialContents, MAX_TURNOS_HISTORIAL);

    const { texto: respuesta, contents: nuevoHistorial, agotado } = await ejecutarCicloAgente({
      contents: historialContents,
      // La foto solo viaja en la primera llamada del ciclo: el modelo ya la leyó y la pasó a la
      // herramienta; reenviarla en cada paso cuesta miles de tokens y obliga a usar el modelo con visión.
      llamarModelo: (c) => {
        const enviar = foto && fotoEnviada ? quitarImagenesDelHistorial(c) : c;
        fotoEnviada = true;
        return llamarModelo(enviar, signal);
      },
      ejecutarHerramienta,
      maxPasos: MAX_PASOS_CICLO,
      alLlamarHerramienta: (nombre) => {
        if (indicador) {
          const etiqueta = etiquetaHerramienta(nombre);
          const textoEl = indicador.querySelector('span.whitespace-pre-wrap');
          if (textoEl) {
            textoEl.textContent = etiqueta;
            indicador.className = 'chat-bubble-ai mr-6 p-3 rounded-2xl';
            indicador.innerHTML = `<span class="block text-[9px] font-black uppercase tracking-wider mb-1 text-orange-500">${escapeHTML(ROL_AGENTE)}</span><span class="text-zinc-400 text-[11px] italic">${escapeHTML(etiqueta)}</span>`;
            scrollAlFinal();
          }
        }
      },
    });

    historialContents = quitarImagenesDelHistorial(nuevoHistorial);

    if (indicador) {
      indicador.className = 'chat-bubble-ai mr-6 p-3 rounded-2xl';
      indicador.innerHTML = `
        <span class="block text-[9px] font-black uppercase tracking-wider mb-1 text-orange-500">${escapeHTML(ROL_AGENTE)}</span>
        <span class="text-zinc-200 leading-relaxed text-[11px] whitespace-pre-wrap">${escapeHTML(textoPlanoParaChat(respuesta))}</span>
        ${htmlIdentificacionVisual(identificacionDelCiclo)}
        ${htmlFichasProductos([...fichasDelCiclo.values()])}
        ${tarjetaDelCiclo}`;
      scrollAlFinal();
    }

    if (agotado) {
      showToast('El agente usó demasiados pasos. Prueba con una solicitud más simple.', 'warning', DURACION_MS_TOAST_AVISO);
    }
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (indicador) indicador.remove();
      agregarBurbuja('sistema', 'Respuesta cancelada.');
    } else {
      const mensaje = mensajeErrorAmigable(err);
      if (indicador) {
        indicador.className = 'chat-bubble-ai mr-6 p-3 rounded-2xl';
        indicador.innerHTML = `<span class="block text-[9px] font-black uppercase tracking-wider mb-1 text-orange-500">${escapeHTML(ROL_AGENTE)}</span><span class="text-red-400 text-[11px]">${escapeHTML(mensaje)}</span>`;
        scrollAlFinal();
      } else {
        agregarBurbuja('agente', mensaje);
      }
      console.error('[AIAgent] ❌', err);
    }
  } finally {
    procesando = false;
    controladorActual = null;
    alEsperarCupo = () => {};
    actualizarEstadoBoton();
  }
}

/** Muestra el error técnico exacto para que el usuario sepa qué pasó. */
function mensajeErrorAmigable(err) {
  if (err?.name === 'AbortError') return 'Respuesta cancelada.';
  // ErrorAsesorIA ya trae un mensaje para la persona; el detalle técnico va a la consola.
  if (err instanceof ErrorAsesorIA) return err.message;
  if (err instanceof TypeError) return 'No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.';
  return 'Ocurrió un error inesperado en el Agente IA. Intenta de nuevo.';
}

// ── CANCELAR ──────────────────────────────

/** Cancela la respuesta en curso. Exportado para el botón de stop. */
export function cancelarRespuesta() {
  if (!procesando || !controladorActual) return;
  controladorActual.abort();
}

// ── ACCIONES DE LA TARJETA DE PRE-ORDEN ───

/**
 * El cliente pulsó "Autorizar Compra y Envíos" en la tarjeta.
 * Mueve los ítems al carrito real y lo abre para que el cliente confirme el pago.
 * @param {string} idPedido
 */
export async function autorizarPreOrden(idPedido) {
  const pedido = pedidosTemporales.get(String(idPedido));
  if (!pedido || pedido.estado !== 'pendiente') {
    showToast('Esta orden ya fue procesada o no existe.', 'warning', DURACION_MS_TOAST_AVISO);
    return;
  }
  if (!pedido.desglose?.resumen?.listoParaPagar) {
    showToast('La orden tiene envíos pendientes. Elige un destino válido antes de continuar.', 'warning', DURACION_MS_TOAST_AVISO);
    return;
  }

  const CM = window.CartModule;
  if (!CM) {
    showToast('El carrito no está disponible.', 'error', DURACION_MS_TOAST_AVISO);
    return;
  }

  try {
    // Lo que ya estaba en el carrito se conserva (vaciarlo sin preguntar borraría la elección del cliente).
    // addToCart suma una unidad y asigna el destino inicial, así que la cantidad y el destino del
    // pedido se aplican después; ambos pasos vuelven a validar stock y dirección en el carrito.
    for (const item of pedido.items ?? []) {
      await CM.addToCart?.(item);
      const cantidad = Number(item.cantidad) || 1;
      if (cantidad > 1) await CM.updateQuantity?.(item.id, cantidad - 1);
      const valorDestino = valorDestinoCarrito(item.destino);
      if (valorDestino) await CM.cambiarDestinoItem?.(item.id, valorDestino);
    }
    // Añadir servicios.
    for (const servicio of pedido.servicios ?? []) {
      CM.agregarServicio?.(servicio);
    }

    pedido.estado = 'autorizada';
    // Actualizar la tarjeta en el DOM.
    actualizarTarjetaPreOrdenEnDOM(idPedido, 'autorizada');

    CM.toggleCart?.();
    agregarBurbuja('sistema', '✅ Pedido movido al carrito (lo que ya tenías se conserva). Revisa el resumen y pulsa «Confirmar Pedido»; todavía no hay cobro en línea.');
  } catch (err) {
    console.error('[AIAgent] Error al autorizar pre-orden:', err);
    showToast('No se pudo mover el pedido al carrito: ' + (err?.message ?? err), 'error', DURACION_MS_TOAST_AVISO);
  }
}

/** Destino del pedido temporal → valor del selector de destino del carrito (parsearDestino). */
function valorDestinoCarrito(destino) {
  switch (destino?.tipo) {
    case 'gps': return 'gps';
    case 'punto_mapa': return 'manual';
    case 'recoger_tienda': return 'recoger';
    case 'direccion_guardada': return destino.direccionId ? `dir:${destino.direccionId}` : null;
    case 'taller': return destino.establecimientoId ? `taller:${destino.establecimientoId}` : null;
    default: return null;
  }
}

/** El cliente pulsó "Modificar Pedido". */
export function modificarPreOrden(idPedido) {
  const pedido = pedidosTemporales.get(String(idPedido));
  if (!pedido) return;
  pedido.estado = 'modificando';
  actualizarTarjetaPreOrdenEnDOM(idPedido, 'modificando');
  agregarBurbuja('agente', '¿Qué quieres cambiar? Puedo ajustar destinos, quitar piezas o cambiar cantidades.');
}

/**
 * El cliente aceptó la alternativa de una pieza descartada.
 * @param {string} idPedido
 * @param {string} claveParte
 */
export function aceptarAlternativa(idPedido, claveParte) {
  const pedido = pedidosTemporales.get(String(idPedido));
  if (!pedido) return;
  const descartado = pedido.evaluacion?.descartados?.find((d) => d.claveParte === String(claveParte));
  if (!descartado?.alternativa) {
    showToast('No hay alternativa disponible para esta pieza.', 'info', DURACION_MS_TOAST_AVISO);
    return;
  }
  // Mover la alternativa a aprobados.
  const alt = descartado.alternativa;
  pedido.evaluacion.descartados = pedido.evaluacion.descartados.filter((d) => d.claveParte !== String(claveParte));
  pedido.evaluacion.aprobados ??= [];
  pedido.evaluacion.aprobados.push({
    claveParte: descartado.claveParte,
    nombre: descartado.nombre,
    cantidad: descartado.cantidad ?? 1,
    elegido: alt,
    motivo: `Alternativa aceptada por el cliente (${formatearMXN(alt.precio)}).`,
    ahorro: 0,
  });
  // Añadir el ítem al pedido temporal.
  pedido.items ??= [];
  pedido.items.push({
    id: alt.productoId,
    nombre: descartado.nombre,
    precio: alt.precio,
    cantidad: descartado.cantidad ?? 1,
    refaccionariaId: alt.refaccionariaId,
    sucursalNombre: alt.sucursalNombre,
    claveParte: descartado.claveParte,
    destino: pedido.items[0]?.destino ?? null,
  });
  actualizarTarjetaPreOrdenEnDOM(idPedido, 'pendiente');
  showToast('Alternativa añadida al pedido.', 'success', DURACION_MS_TOAST_AVISO);
}

/** Actualiza el estado visual de la tarjeta de pre-orden en el DOM del chat. */
function actualizarTarjetaPreOrdenEnDOM(idPedido, estado) {
  const pedido = pedidosTemporales.get(String(idPedido));
  if (!pedido) return;
  const tarjetaEl = elMensajes()?.querySelector(`[data-preorden="${CSS.escape(String(idPedido))}"]`);
  if (!tarjetaEl) return;
  const htmlNuevo = htmlTarjetaPreOrden({ id: pedido.id, pedido, desglose: pedido.desglose, evaluacion: pedido.evaluacion, estado });
  const wrapper = document.createElement('div');
  wrapper.innerHTML = htmlNuevo;
  tarjetaEl.replaceWith(wrapper.firstElementChild);
}

// ── VOLVER A ABRIR EL CHAT ────────────────

/**
 * Se llama cuando se abre el #chat-modal.
 * Sincroniza el estado de sesión y, si no hay historial, muestra el saludo inicial.
 */
export function alAbrirChat() {
  sincronizarEstadoSesion();
  const cont = elMensajes();
  if (!cont) return;
  if (!ASESOR_DISPONIBLE) {
    if (!cont.querySelector('[data-asesor-no-disponible]')) {
      cont.innerHTML = `
        <div class="text-center py-6" data-asesor-no-disponible role="status">
          <div class="w-10 h-10 rounded-2xl btn-primary flex items-center justify-center mx-auto mb-3">
            <i class="fa-solid fa-robot text-white text-sm"></i>
          </div>
          <p class="text-zinc-300 text-xs font-semibold">Asesor IA temporalmente no disponible</p>
          <p class="text-zinc-500 text-xs mt-1">${AVISO_NO_DISPONIBLE}</p>
        </div>`;
    }
    return;
  }

  if (cont.childElementCount === 0) {
    const usuario = typeof currentUser !== 'undefined' ? currentUser : window.AuthModule?.currentUser;
    if (usuario) {
      // Saludo inicial del agente (sin llamar a la Edge Function).
      const nombre = usuario.user_metadata?.full_name ?? usuario.email?.split('@')[0] ?? '';
      agregarBurbuja(
        'agente',
        `Hola${nombre ? ` ${nombre}` : ''}! Soy el Asesor IA de AutoTech.\n\nPuedo ayudarte a:\n• Buscar refacciones y comparar precios entre sucursales\n• Cotizar envío o auxilio vial\n• Diagnosticar fallas por síntomas\n• Armar un pedido multi-destino\n\n¿En qué te ayudo?`,
      );
    } else {
      cont.innerHTML = `
        <div class="text-center py-6" data-aviso-sin-sesion>
          <div class="w-10 h-10 rounded-2xl btn-primary flex items-center justify-center mx-auto mb-3">
            <i class="fa-solid fa-robot text-white text-sm"></i>
          </div>
          <p class="text-zinc-400 text-xs font-semibold">¡Hola! Soy el asesor de AutoTech.</p>
          <p class="text-zinc-600 text-xs mt-1">Inicia sesión para usar el chat con IA.</p>
        </div>`;
    }
  }
  elInput()?.focus();
}

// ── VOZ ───────────────────────────────────

/** Reconocimiento de voz (Req. 3.13 / 6.1 / 6.2). Solo disponible en contexto seguro. */
export function activarMicrofono() {
  if (!window.isSecureContext) {
    showToast('El micrófono requiere HTTPS.', 'warning', DURACION_MS_TOAST_AVISO);
    return;
  }
  const SR = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (!SR) {
    showToast('Tu navegador no soporta reconocimiento de voz.', 'warning', DURACION_MS_TOAST_AVISO);
    return;
  }
  if (escuchandoVoz) return;

  const rec = new SR();
  rec.lang = 'es-MX';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  escuchandoVoz = true;

  const btnVoz = document.querySelector('.chat-voice-btn');
  btnVoz?.classList.add('chat-voice-btn--activo');

  rec.onresult = (e) => {
    const transcripcion = e.results[0]?.[0]?.transcript?.trim() ?? '';
    if (transcripcion) {
      const inp = elInput();
      if (inp) inp.value = transcripcion;
      // No se envía automáticamente: el usuario revisa (Req. 6.2).
      inp?.focus();
    }
  };
  rec.onerror = (e) => {
    console.warn('[AIAgent] Voz error:', e.error);
    if (e.error !== 'no-speech') showToast('No pude reconocer el audio. Inténtalo de nuevo.', 'warning', DURACION_MS_TOAST_AVISO);
  };
  rec.onend = () => {
    escuchandoVoz = false;
    btnVoz?.classList.remove('chat-voice-btn--activo');
  };
  rec.start();
}

// ── IMAGEN ────────────────────────────────

/**
 * Adjunta una imagen al siguiente mensaje del chat (Req. 3.14).
 * Convierte el File a base64 y lo almacena para incluirlo en el próximo turno.
 */
let imagenPendiente = null;

export async function adjuntarImagen(file) {
  if (!file) return;
  // Tipo, firma real del archivo y tamaño (no basta el tipo que declara el navegador).
  const cabecera = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const validacion = validarImagenAsesor({ tipo: file.type, tamano: file.size, cabecera });
  if (!validacion.ok) {
    showToast(validacion.mensaje, 'warning', DURACION_MS_TOAST_AVISO);
    return;
  }
  try {
    imagenPendiente = { ...(await prepararImagen(file)), nombre: file.name };
    actualizarAvisoFoto();
    showToast(`Imagen "${file.name}" lista. Escribe tu mensaje y envía.`, 'info', DURACION_MS_TOAST_AVISO);
  } catch {
    showToast('No se pudo leer la imagen. Prueba con otra foto.', 'warning', DURACION_MS_TOAST_AVISO);
  }
}

/** Base64 de la foto; si es grande se reduce a LADO_MAX_IMAGEN_ASESOR px (JPEG) para enviar menos bytes y gastar menos. */
async function prepararImagen(file) {
  const bmp = await createImageBitmap(file);
  const reducidas = dimensionesReducidas(bmp.width, bmp.height);
  let blob = file, tipo = file.type;
  if (reducidas) {
    const lienzo = document.createElement('canvas');
    lienzo.width = reducidas.ancho; lienzo.height = reducidas.alto;
    lienzo.getContext('2d').drawImage(bmp, 0, 0, reducidas.ancho, reducidas.alto);
    blob = await new Promise((ok, mal) => lienzo.toBlob((b) => (b ? ok(b) : mal(new Error('sin imagen'))), 'image/jpeg', 0.85));
    tipo = 'image/jpeg';
  }
  bmp.close?.();
  const data = await new Promise((ok, mal) => {
    const lector = new FileReader();
    lector.onload = () => { const b64 = String(lector.result ?? '').split(',')[1]; b64 ? ok(b64) : mal(new Error('vacía')); };
    lector.onerror = () => mal(lector.error);
    lector.readAsDataURL(blob);
  });
  return { mimeType: tipo, data };
}

/** Marca el botón de foto mientras hay una imagen lista para el siguiente mensaje. */
function actualizarAvisoFoto() {
  const btn = document.getElementById('chat-foto-btn');
  if (!btn) return;
  btn.classList.toggle('text-orange-400', Boolean(imagenPendiente));
  btn.setAttribute('aria-label', imagenPendiente ? `Foto lista: ${imagenPendiente.nombre}. Pulsa para cambiarla` : 'Adjuntar foto de la pieza o de la tarjeta de circulación');
}

// ── INICIALIZACIÓN ────────────────────────

/** Se llama una sola vez cuando auth.js emite el evento de sesión. */
function onCambioSesion() {
  sincronizarEstadoSesion();
  // Al cerrar sesión, limpiar el historial y los pedidos temporales.
  const usuario = typeof currentUser !== 'undefined' ? currentUser : window.AuthModule?.currentUser;
  if (!usuario) {
    historialContents = [];
    productosConocidos.clear();
    cotizacionesServicio.clear();
    pedidosTemporales.clear();
    imagenPendiente = null;
    const cont = elMensajes();
    if (cont) cont.innerHTML = '';
    return;
  }
  // La sesión puede restaurarse después de abrir el chat: el aviso «Inicia sesión» se reemplaza por el saludo.
  const aviso = elMensajes()?.querySelector('[data-aviso-sin-sesion]');
  if (!aviso) return;
  aviso.remove();
  if (!document.getElementById('chat-modal')?.classList.contains('hidden')) alAbrirChat();
}

window.addEventListener('autotech:sesion', onCambioSesion);

// ── RE-EXPORTAR EL NÚCLEO PARA TESTS ──────
// Las pruebas pueden importar directamente desde ai-agent-core.js; aquí solo re-exportamos
// las constantes que el test de contratos verifica como parte de window.AIAgentModule.
export { HERRAMIENTAS_AGENTE, herramientasParaGemini, validarArgumentosHerramienta, ejecutarCicloAgente, recortarHistorial };
