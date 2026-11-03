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
import {
  coordenadaValida,
  calcularDistanciaKm,
  calcularTarifaEnvio,
  escapeHTML,
  formatearMXN,
  MODALIDADES,
} from './logistics-core.js';
import {
  INSTRUCCIONES_SISTEMA,
  HERRAMIENTAS_AGENTE,
  herramientasParaGemini,
  validarArgumentosHerramienta,
  ejecutarCicloAgente,
  recortarHistorial,
  listarCandidatosPorPieza,
  evaluarCondicionesPrecio,
  diagnosticarFalla,
  decodificarVIN,
  construirPedidoTemporal,
  calcularDesglosePedido,
  htmlTarjetaPreOrden,
} from './ai-agent-core.js';

// ── ESTADO DE LA SESIÓN DEL CHAT ──────────
// Todo el estado del agente se descarta cuando se recarga la página (Req. 2.2).

/** Historial de contents de Gemini (role: user | model). */
let historialContents = [];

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
function sincronizarEstadoSesion() {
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
async function llamarModelo(contents, signal) {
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
    const mensaje = MENSAJES_ESTADO_ASESOR[respuesta.status] ?? 'El Agente IA no está disponible en este momento.';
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
      const origenActual = LM.obtenerOrigenActual?.() ?? null;
      const destino = resolverDestinoParaAgente(args.destino_tipo, args.destino_id, origenActual);
      const modalidad = modalidadParaTipo(args.destino_tipo ?? 'gps');

      const resultado = listarCandidatosPorPieza({
        filas,
        sucursales,
        destino: destino?.lat !== undefined ? { lat: destino.lat, lng: destino.lng } : (origenActual?.estado === 'confirmada' ? { lat: origenActual.lat, lng: origenActual.lng } : null),
        modalidad,
        filtros: {
          query: args.query,
          marca_auto: args.marca_auto,
          modelo_auto: args.modelo_auto,
          ano: args.ano,
          categoria_id: args.categoria_id,
          precio_maximo: args.precio_maximo,
        },
        ordenarPor: args.ordenar_por ?? 'menor_costo_total_con_envio',
        limite: args.limite ?? 8,
      });

      // Indexar los candidatos para armar_pedido_multidestino.
      for (const pieza of resultado) {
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
      }

      return { piezas: resultado.map((p) => ({
        claveParte: p.claveParte,
        nombre: p.nombre,
        marcaVehiculo: p.marcaVehiculo,
        modeloAno: p.modeloAno,
        categoriaId: p.categoriaId,
        candidatos: p.candidatos,
      })) };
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
      // Pide la ubicación GPS al adaptador del ecosistema.
      const resultado = await LM.solicitarUbicacionGps?.({ solicitarPermiso: true });
      if (resultado?.estado !== 'confirmada') {
        return {
          obtenido: false,
          motivo: resultado?.motivo ?? 'No se pudo obtener la ubicación GPS.',
          instruccion: 'El cliente debe activar el GPS en la configuración del navegador o elegir una dirección guardada.',
        };
      }
      return {
        obtenido: true,
        lat: resultado.lat,
        lng: resultado.lng,
        precisionM: resultado.precisionM ?? null,
        etiqueta: resultado.etiqueta,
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
      const origenActual = LM.obtenerOrigenActual?.() ?? null;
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

      const origenActual = LM.obtenerOrigenActual?.() ?? null;
      if (!origenActual || origenActual.estado !== 'confirmada') {
        return { error: 'Se necesita la ubicación GPS del vehículo para cotizar. Pídele al cliente que la active.' };
      }
      const origenCoord = { lat: origenActual.lat, lng: origenActual.lng };

      const { establecimientos } = await window.LogisticsModule.cargarDatosEcosistema?.() ?? { establecimientos: [] };
      let candidatos = establecimientos.filter((e) => {
        if (args.establecimiento_id && e.id !== args.establecimiento_id) return false;
        const giro = tipoAGiro(args.tipo === 'grua' ? 'grua' : 'taller_mecanico');
        return e.giro === giro && e.visible !== false;
      });
      if (candidatos.length === 0) return { error: `No se encontró ningún proveedor disponible para "${args.tipo}".` };

      const cotizaciones = [];
      for (const est of candidatos.slice(0, 5)) {
        if (est.lat === null || est.lng === null) continue;
        const distExacta = calcularDistanciaKm(origenCoord.lat, origenCoord.lng, est.lat, est.lng);
        const tarifa = LM.cotizarServicio?.(est, distExacta) ?? null;
        if (!tarifa) continue;
        const uid = `cot-${args.tipo}-${est.id}-${Date.now()}`;
        const cotizacion = {
          uid,
          tipo: args.tipo,
          establecimientoId: est.id,
          nombreProveedor: est.nombre,
          tarifaBase: est.tarifaBase,
          costoPorKm: est.costoPorKm,
          kmFacturable: tarifa.kmFacturable,
          total: tarifa.total,
          distanciaKm: Math.round(distExacta * 10) / 10,
        };
        cotizacionesServicio.set(uid, cotizacion);
        cotizaciones.push(cotizacion);
      }
      cotizaciones.sort((a, b) => a.total - b.total);
      return { cotizaciones };
    }

    // ── 8. armar_pedido_multidestino ──────────────────────────────────────
    case 'armar_pedido_multidestino': {
      const LM = window.LogisticsModule;
      if (!LM) throw new Error('El motor logístico no está disponible.');
      const origenActual = LM.obtenerOrigenActual?.() ?? null;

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

      return { pedido_temporal_id: id, resumen: desglose.resumen, advertencias: errores };
    }

    // ── 9. calcular_cotizacion_y_desglose ─────────────────────────────────
    case 'calcular_cotizacion_y_desglose': {
      const pedido = pedidosTemporales.get(args.pedido_temporal_id);
      if (!pedido) return { error: `No se encontró el pedido ${args.pedido_temporal_id}. Vuelve a armarlo.` };

      const LM = window.LogisticsModule;
      const origenActual = LM?.obtenerOrigenActual?.() ?? null;
      const { sucursales } = await window.LogisticsModule?.cargarDatosEcosistema?.() ?? { sucursales: [] };
      const coordGps = origenActual?.estado === 'confirmada' ? { lat: origenActual.lat, lng: origenActual.lng } : null;

      // Recalcular con la ubicación más reciente.
      const desglose = calcularDesglosePedido({ items: pedido.items, servicios: pedido.servicios }, { sucursales, coordenadasGps: coordGps });
      pedido.desglose = desglose;

      // Renderizar la Tarjeta de Pre-Orden dentro del chat.
      const htmlTarjeta = htmlTarjetaPreOrden({ id: pedido.id, pedido, desglose, evaluacion: pedido.evaluacion, estado: pedido.estado });

      return { pedido_temporal_id: pedido.id, resumen: desglose.resumen, htmlTarjeta, listoParaPagar: desglose.resumen.listoParaPagar };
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
      const htmlTarjeta = htmlTarjetaPreOrden({ id: pedido.id, pedido, desglose: pedido.desglose, evaluacion: pedido.evaluacion, estado: 'pendiente' });
      return {
        pedido_temporal_id: pedido.id,
        accion: 'esperando_autorizacion',
        mensaje: 'La tarjeta de pre-orden está lista. Solo avanza cuando el cliente pulsa "Autorizar".',
        htmlTarjeta,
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
      const disponible = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
      const seguro = window.isSecureContext === true;
      if (!disponible || !seguro) {
        return {
          disponible: false,
          motivo: !seguro
            ? 'El reconocimiento de voz requiere una conexión segura (HTTPS).'
            : 'El navegador no soporta reconocimiento de voz.',
        };
      }
      return {
        disponible: true,
        instruccion: 'El botón de micrófono está activo. Cuando el cliente lo pulse podrá dictar su mensaje.',
      };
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
      return resultado;
    }

    default:
      throw new Error(`Herramienta no implementada: ${nombre}`);
  }
}

// ── HELPERS DE HERRAMIENTAS ───────────────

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

/** Modalidad de envío según el tipo de destino del agente. */
function modalidadParaTipo(tipo) {
  if (tipo === 'recoger_tienda') return MODALIDADES.RECOGER;
  if (tipo === 'gps') return MODALIDADES.AUXILIO;
  return MODALIDADES.DIRECTO;
}

/**
 * Resuelve un destino de agente a un objeto de destino del carrito.
 * @returns {object | null}
 */
function resolverDestinoParaAgente(tipo, id, origenActual) {
  switch (tipo) {
    case 'gps':
      if (origenActual?.estado === 'confirmada' && origenActual.fuente === 'gps') {
        return { tipo: 'gps', lat: origenActual.lat, lng: origenActual.lng, etiqueta: 'Ubicación GPS' };
      }
      return null;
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
  const texto = (input?.value ?? '').trim();
  if (!texto || procesando) return;

  const usuario = typeof currentUser !== 'undefined' ? currentUser : window.AuthModule?.currentUser;
  if (!usuario) {
    showToast('Inicia sesión para usar el Asesor IA', 'warning', DURACION_MS_TOAST_AVISO);
    return;
  }

  input.value = '';
  agregarBurbuja('usuario', texto);

  procesando = true;
  actualizarEstadoBoton();

  const indicador = mostrarIndicadorCarga();
  controladorActual = new AbortController();
  const signal = controladorActual.signal;

  try {
    // Añadir el turno del usuario al historial.
    historialContents.push({ role: 'user', parts: [{ text: texto }] });
    historialContents = recortarHistorial(historialContents, MAX_TURNOS_HISTORIAL);

    const { texto: respuesta, contents: nuevoHistorial, llamadas, agotado } = await ejecutarCicloAgente({
      contents: historialContents,
      llamarModelo: (c) => llamarModelo(c, signal),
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

    historialContents = nuevoHistorial;

    // Buscar si el último resultado de herramienta incluye htmlTarjeta.
    let htmlTarjeta = '';
    for (const llamada of llamadas) {
      // El htmlTarjeta se extrae del resultado de calcular_cotizacion_y_desglose o ejecutar_cobro_y_despacho.
      const resultado = extraerResultadoHerramienta(nuevoHistorial, llamada.nombre);
      if (resultado?.htmlTarjeta) { htmlTarjeta = resultado.htmlTarjeta; break; }
    }

    if (indicador) {
      indicador.className = 'chat-bubble-ai mr-6 p-3 rounded-2xl';
      indicador.innerHTML = `
        <span class="block text-[9px] font-black uppercase tracking-wider mb-1 text-orange-500">${escapeHTML(ROL_AGENTE)}</span>
        <span class="text-zinc-200 leading-relaxed text-[11px] whitespace-pre-wrap">${escapeHTML(respuesta)}</span>
        ${htmlTarjeta}`;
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
    actualizarEstadoBoton();
  }
}

/** Extrae el resultado de la última herramienta con ese nombre del historial. */
function extraerResultadoHerramienta(contents, nombre) {
  for (let i = contents.length - 1; i >= 0; i--) {
    const turno = contents[i];
    if (turno?.role !== 'user') continue;
    for (const part of turno.parts ?? []) {
      if (part?.functionResponse?.name === nombre) return part.functionResponse.response?.resultado ?? null;
    }
  }
  return null;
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
    // Vaciar carrito y añadir los ítems del pedido temporal.
    CM.vaciarCarrito?.();
    for (const item of pedido.items ?? []) {
      await CM.addToCart?.({ ...item, destino: item.destino });
    }
    // Añadir servicios.
    for (const servicio of pedido.servicios ?? []) {
      CM.agregarServicio?.(servicio);
    }

    pedido.estado = 'autorizada';
    // Actualizar la tarjeta en el DOM.
    actualizarTarjetaPreOrdenEnDOM(idPedido, 'autorizada');

    CM.toggleCart?.();
    agregarBurbuja('sistema', '✅ Pedido movido al carrito. Revisa el resumen y confirma el pago.');
  } catch (err) {
    console.error('[AIAgent] Error al autorizar pre-orden:', err);
    showToast('No se pudo mover el pedido al carrito: ' + (err?.message ?? err), 'error', DURACION_MS_TOAST_AVISO);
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
        <div class="text-center py-6">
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

export function adjuntarImagen(file) {
  if (!file || !file.type.startsWith('image/')) {
    showToast('Solo se admiten imágenes (PNG, JPEG, WebP).', 'warning', DURACION_MS_TOAST_AVISO);
    return;
  }
  if (file.size > 4 * 1024 * 1024) {
    showToast('La imagen no debe superar 4 MB.', 'warning', DURACION_MS_TOAST_AVISO);
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const base64 = reader.result?.split(',')[1];
    if (base64) {
      imagenPendiente = { mimeType: file.type, data: base64, nombre: file.name };
      showToast(`Imagen "${file.name}" lista. Escribe tu mensaje y envía.`, 'info', DURACION_MS_TOAST_AVISO);
    }
  };
  reader.readAsDataURL(file);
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
  }
}

window.addEventListener('autotech:sesion', onCambioSesion);

// ── RE-EXPORTAR EL NÚCLEO PARA TESTS ──────
// Las pruebas pueden importar directamente desde ai-agent-core.js; aquí solo re-exportamos
// las constantes que el test de contratos verifica como parte de window.AIAgentModule.
export { HERRAMIENTAS_AGENTE, herramientasParaGemini, validarArgumentosHerramienta, ejecutarCicloAgente, recortarHistorial };
