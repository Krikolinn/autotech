/* ============================================
   AUTOTECH PRO — ai-agent-core.js
   Núcleo PURO del Agente IA transaccional (Fase 5, Sección 2 del plan)
   ============================================
   Sin DOM, sin Supabase, sin red y sin estado global: todo entra por parámetros.
   Contiene:
   - Las 14 herramientas (function declarations de Gemini) y su validación.
   - Candidatos por sucursal con envío (arbitraje), reglas de precio, pre-diagnóstico
     y decodificación de NIV/VIN.
   - El pedido temporal multi-destino y su desglose con el MISMO cálculo del checkout
     (agruparEnSubOrdenes + calcularResumenPedido), para que la Tarjeta de Pre-Orden y
     el pago coincidan al centavo.
   - El ciclo del agente (modelo ↔ herramientas) con un tope de pasos.
   Regla de oro: el modelo NUNCA autoriza un cobro. ejecutar_cobro_y_despacho solo muestra la
   tarjeta; la compra avanza únicamente con el botón que pulsa la persona.
   ============================================ */

import {
  MODALIDAD_POR_DESTINO,
  MODALIDADES,
  aNumeroFinito,
  agruparEnSubOrdenes,
  calcularDistanciaKm,
  calcularResumenPedido,
  calcularTarifaEnvio,
  coordenadaValida,
  cruzarProductosConSucursales,
  escapeHTML,
  formatearMXN,
  precioConIva,
  redondearMoneda,
  vehiculoIndicadoPorVendedor,
} from './logistics-core.js';

// ══════════════════════════════════════════
//   HERRAMIENTAS (function calling)
// ══════════════════════════════════════════

const S = (description, extra = {}) => ({ type: 'STRING', description, ...extra });
const N = (description) => ({ type: 'NUMBER', description });
const I = (description) => ({ type: 'INTEGER', description });
const B = (description) => ({ type: 'BOOLEAN', description });

export const ORDENES_BUSQUEDA = Object.freeze(['menor_costo_total_con_envio', 'mas_cercana_rapida', 'menor_precio_pieza']);
export const MAX_PIEZAS_BUSQUEDA = 5;
export const TIPOS_SERVICIO_ECOSISTEMA = Object.freeze(['taller_mecanico', 'electrico_automotriz', 'vulcanizadora', 'grua']);
export const TIPOS_COTIZACION_SERVICIO = Object.freeze(['diagnostico_movil', 'vulcanizadora_movil', 'grua']);
export const TIPOS_DESTINO_AGENTE = Object.freeze(['gps', 'direccion_guardada', 'taller', 'recoger_tienda']);
export const MODALES_AGENTE = Object.freeze(['carrito', 'mi_cuenta', 'mapa_ecosistema', 'erp_admin', 'auxilio_vial']);
export const PESTANAS_MI_CUENTA = Object.freeze(['pedidos', 'garage', 'ubicaciones']);
export const ACCIONES_PERFIL = Object.freeze(['listar_garage', 'listar_direcciones', 'agregar_vehiculo', 'agregar_direccion']);

/**
 * Las 14 herramientas de la Sección 2.2, en el formato `functionDeclarations` de Gemini.
 * Diferencias deliberadas con el texto del plan (ver PLAN_MAESTRO, estado de la Fase 5):
 * - 13 (voz) solo se ofrece si el chat tiene botón de micrófono; hoy no lo tiene.
 * - 14 (foto) depende de un gesto de la persona. La foto viaja como imagen en el mensaje (el modelo
 *   la ve) y la herramienta 14 recibe lo que el modelo leyó (NIV, vehículo, pieza) para validarlo y
 *   buscar compatibles.
 * - 10 nunca cobra: muestra la Tarjeta de Pre-Orden y espera el botón "Autorizar".
 */
export const HERRAMIENTAS_AGENTE = Object.freeze([
  {
    name: 'buscar_refacciones_multirefaccionaria',
    description: 'Busca refacciones con stock en TODAS las refaccionarias: por pieza, cada sucursal que la vende con precio, existencias, envío estimado y total. Úsala antes de recomendar o cotizar una pieza.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: S('UNA pieza: nombre, número de parte o marca. Todas las palabras deben aparecer. Para varias usa piezas.'),
        piezas: {
          type: 'ARRAY',
          description: 'Varias piezas (máx. 5) en UNA sola llamada; cada una con su query. Úsalo en vez de buscar pieza por pieza.',
          items: { type: 'OBJECT', properties: { query: S('Una sola pieza.') }, required: ['query'] },
        },
        marca_auto: S('Marca del vehículo (ej. "Nissan").'),
        modelo_auto: S('Modelo del vehículo (ej. "Versa").'),
        ano: I('Año del vehículo (ej. 2018).'),
        categoria_id: I('1 Frenos, 2 Suspensión, 3 Motor, 4 Eléctrico, 5 Combustible.'),
        precio_maximo: N('Máximo por pieza en MXN con IVA incluido (lo que ve el cliente), sin envío.'),
        ordenar_por: S('Criterio de orden.', { enum: [...ORDENES_BUSQUEDA] }),
        destino_tipo: S('Dónde se entregaría, para cotizar el envío. Por defecto el origen elegido por el cliente.', { enum: [...TIPOS_DESTINO_AGENTE] }),
        destino_id: S('Id de la dirección guardada o del taller cuando destino_tipo lo requiere.'),
        limite: I('Máximo de resultados por pieza (1 a 20; defecto 3 agrupadas, 8 individual).'),
      },
    },
  },
  {
    name: 'evaluar_condiciones_precio',
    description: 'Aplica las reglas de precio del cliente (ej. "solo si cuesta menos de $800") a piezas ya buscadas. Elige la sucursal que cumple con menor total; si ninguna cumple, descarta la pieza y propone la más barata.',
    parameters: {
      type: 'OBJECT',
      properties: {
        items: {
          type: 'ARRAY',
          description: 'Piezas a evaluar (clave_parte de buscar_refacciones_multirefaccionaria).',
          items: {
            type: 'OBJECT',
            properties: {
              clave_parte: S('Clave de la pieza.'),
              cantidad: I('Piezas solicitadas (≥ 1).'),
              precio_maximo: N('Tope de pieza en MXN con IVA incluido (lo que ve el cliente); sustituye reglas_usuario.'),
            },
            required: ['clave_parte'],
          },
        },
        reglas_usuario: {
          type: 'OBJECT',
          properties: {
            precio_maximo: N('Tope en MXN con IVA incluido (lo que ve el cliente).'),
            incluir_envio: B('true si el tope incluye el envío ("con todo y envío").'),
            por_unidad: B('true si el tope es por pieza; false si es por el total de la cantidad pedida.'),
          },
        },
        destino_tipo: S('Destino con el que se cotiza el envío.', { enum: [...TIPOS_DESTINO_AGENTE] }),
        destino_id: S('Id de dirección guardada o taller.'),
      },
      required: ['items'],
    },
  },
  {
    name: 'diagnosticar_falla_y_recomendar_kit',
    description: 'Pre-diagnóstico orientativo a partir de síntomas descritos por el conductor: posibles fallas, piezas a revisar, kit complementario y si conviene un mecánico móvil o grúa. No sustituye la revisión de un mecánico.',
    parameters: {
      type: 'OBJECT',
      properties: {
        sintomas_usuario: S('Síntomas en palabras del cliente.'),
        vehiculo: {
          type: 'OBJECT',
          properties: { marca: S('Marca'), modelo: S('Modelo'), ano: I('Año') },
        },
      },
      required: ['sintomas_usuario'],
    },
  },
  {
    name: 'obtener_ubicacion_actual_gps',
    description: 'Ubicación del cliente: devuelve la que ya eligió en la app (dirección, punto en el mapa o GPS) y, si no hay ninguna, pide el GPS del navegador. Úsala cuando diga "donde estoy", "aquí", "cerca" o pida auxilio vial.',
    parameters: {
      type: 'OBJECT',
      properties: { forzar_gps: B('true si el cliente dice que no está en la ubicación elegida: pide su GPS en vivo.') },
    },
  },
  {
    name: 'gestionar_perfil_y_garage_ia',
    description: 'Lee el garage y las direcciones guardadas del cliente, o prepara el alta de un vehículo o de una dirección (el alta requiere que el cliente la confirme con un botón).',
    parameters: {
      type: 'OBJECT',
      properties: {
        accion: S('Acción.', { enum: [...ACCIONES_PERFIL] }),
        datos: {
          type: 'OBJECT',
          properties: {
            alias: S('Alias de la dirección (ej. "Casa", "Taller") o filtro al listar.'),
            direccion_completa: S('Dirección escrita.'),
            usar_gps: B('true para guardar la ubicación GPS actual como coordenadas de la dirección.'),
            apodo: S('Apodo del vehículo.'),
            marca: S('Marca del vehículo.'),
            modelo: S('Modelo del vehículo.'),
            ano: I('Año del vehículo.'),
            placas: S('Placas (opcional).'),
          },
        },
      },
      required: ['accion'],
    },
  },
  {
    name: 'buscar_servicios_ecosistema',
    description: 'Busca talleres, eléctricos, vulcanizadoras o grúas registrados, ordenados por distancia y calificación (1 a 5 estrellas).',
    parameters: {
      type: 'OBJECT',
      properties: {
        tipo_servicio: S('Giro.', { enum: [...TIPOS_SERVICIO_ECOSISTEMA] }),
        requiere_servicio_movil: B('Solo los que van hasta el cliente.'),
        solo_abiertos_24h: B('Solo abiertos 24 horas.'),
        recibe_piezas: B('Solo talleres que reciben refacciones de AutoTech.'),
        lat_cliente: N('Latitud de referencia; por defecto el origen del cliente.'),
        lng_cliente: N('Longitud de referencia.'),
        limite: I('Máximo de resultados (1 a 10, por defecto 5).'),
      },
      required: ['tipo_servicio'],
    },
  },
  {
    name: 'cotizar_servicio_grua_o_mecanico',
    description: 'Cotiza un mecánico/vulcanizadora móvil hasta el vehículo, o una grúa desde el vehículo hasta un taller o una dirección guardada (banderazo + km × tarifa). Devuelve un id de cotización para armar el pedido.',
    parameters: {
      type: 'OBJECT',
      properties: {
        tipo: S('Servicio.', { enum: [...TIPOS_COTIZACION_SERVICIO] }),
        establecimiento_id: I('Proveedor del MISMO giro que el servicio (una grúa para "grua"; un taller/mecánico móvil para "diagnostico_movil"), de buscar_servicios_ecosistema. Si se omite se cotizan los más cercanos de ese giro.'),
        destino_tipo: S('Solo grúa: a dónde se lleva el vehículo.', { enum: ['taller', 'direccion_guardada'] }),
        destino_id: S('Id del taller (si el cliente lo nombra, búscalo con buscar_servicios_ecosistema) o de la dirección guardada (gestionar_perfil_y_garage_ia listar_direcciones).'),
      },
      required: ['tipo'],
    },
  },
  {
    name: 'armar_pedido_multidestino',
    description: 'Arma un pedido temporal (todavía NO se cobra ni se agrega al carrito) con grupos de envío independientes y servicios ya cotizados. Devuelve su id y el desglose.',
    parameters: {
      type: 'OBJECT',
      properties: {
        grupos_envio: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              destino_tipo: S('Destino del grupo.', { enum: [...TIPOS_DESTINO_AGENTE] }),
              destino_id: S('Id de dirección guardada o taller.'),
              items: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    producto_id: S('Id del producto de la sucursal elegida (de la búsqueda o la evaluación).'),
                    cantidad: I('Cantidad (≥ 1).'),
                  },
                  required: ['producto_id'],
                },
              },
            },
            required: ['destino_tipo', 'items'],
          },
        },
        servicios_adicionales: {
          type: 'ARRAY',
          description: 'Ids de cotización de cotizar_servicio_grua_o_mecanico.',
          items: S('Id de cotización.'),
        },
      },
    },
  },
  {
    name: 'calcular_cotizacion_y_desglose',
    description: 'Recalcula el desglose de un pedido temporal (piezas, envío por sub-orden, servicios, IVA 16% y gran total) y muestra al cliente la Tarjeta de Pre-Orden con los botones Autorizar/Modificar.',
    parameters: {
      type: 'OBJECT',
      properties: { pedido_temporal_id: S('Id devuelto por armar_pedido_multidestino.') },
      required: ['pedido_temporal_id'],
    },
  },
  {
    name: 'ejecutar_cobro_y_despacho',
    description: 'Solicita la autorización de compra de un pedido temporal. NO cobra: deja visible la Tarjeta de Pre-Orden y el cobro solo avanza cuando el cliente pulsa "Autorizar". Nunca digas que la compra está hecha.',
    parameters: {
      type: 'OBJECT',
      properties: {
        orden_id: S('Id del pedido temporal.'),
        confirmacion_usuario: B('Lo que dijo el cliente; no sustituye el botón.'),
      },
      required: ['orden_id'],
    },
  },
  {
    name: 'controlar_interfaz_catalogo',
    description: 'Mueve los filtros visibles del catálogo en vivo (búsqueda, vehículo, precio máximo, categoría y estrategia) y hace scroll a #catalogo.',
    parameters: {
      type: 'OBJECT',
      properties: {
        busqueda: S('Texto de búsqueda.'),
        vehiculo: S('Vehículo del filtro (ej. "Nissan Versa").'),
        precio_max: N('Precio máximo por pieza en MXN.'),
        categoria_id: I('1 Frenos, 2 Suspensión, 3 Motor, 4 Eléctrico, 5 Combustible.'),
        filtro_orden: S('Estrategia del catálogo.', { enum: ['barato', 'rapida', 'recoger'] }),
        limpiar: B('true para quitar todos los filtros.'),
      },
    },
  },
  {
    name: 'abrir_modal_interfaz',
    description: 'Abre en pantalla el carrito, Mi Cuenta (pestañas pedidos, garage o ubicaciones), el mapa del ecosistema, el panel de Auxilio Vial o el ERP (solo personal).',
    parameters: {
      type: 'OBJECT',
      properties: {
        nombre_modal: S('Pantalla.', { enum: [...MODALES_AGENTE] }),
        tab_opcional: S('Pestaña de Mi Cuenta.', { enum: [...PESTANAS_MI_CUENTA] }),
      },
      required: ['nombre_modal'],
    },
  },
  {
    name: 'entrada_por_voz_manos_sucias',
    description: 'Indica si el chat permite dictar por voz. Si responde disponible: false, explica el motivo y pide al cliente que escriba su mensaje.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'reconocimiento_visual_pieza_o_vin',
    description: 'Tras leer una FOTO (pieza o tarjeta de circulación): valida el NIV/VIN leído (dígito verificador, fabricante, año) y, con certeza alta o media, busca la pieza en el catálogo. Con certeza baja devuelve qué pedir.',
    parameters: {
      type: 'OBJECT',
      properties: {
        vin: S('NIV/VIN de 17 caracteres leído en la foto, si aparece.'),
        tipo_pieza: S('Pieza identificada (ej. "balata delantera", "bomba de agua").'),
        marca: S('Marca del vehículo leída o inferida.'),
        modelo: S('Modelo del vehículo.'),
        ano: I('Año del vehículo.'),
        descripcion: S('Lo que se observa en la foto.'),
        certeza: S('Seguridad; omitida = baja.', { enum: ['alta', 'media', 'baja'] }),
      },
    },
  },
]);

/**
 * Decide si lo que el modelo identificó en una foto alcanza para buscar en el catálogo. La identificación
 * es siempre una inferencia del modelo: con certeza baja o sin tipo de pieza no se busca y se devuelve qué pedir.
 * @param {{ tipo_pieza?: string, certeza?: string, vin?: string }} args
 */
export function evaluarIdentificacionVisual(args = {}) {
  const tipo = typeof args.tipo_pieza === 'string' ? args.tipo_pieza.trim() : '';
  // Sin certeza indicada se trata como baja, y se deja constancia de que el modelo no la dio.
  const certezaDeclarada = ['alta', 'media', 'baja'].includes(args.certeza);
  const certeza = certezaDeclarada ? args.certeza : 'baja';
  const origen = 'inferencia del modelo a partir de la foto; no es una identificación verificada';
  // La pieza probable viaja siempre: el paso que redacta la respuesta ya no ve la foto y debe poder decirla como inferencia.
  const piezaProbable = tipo || null;
  const paraElCliente = tipo
    ? `Por la foto parece ${tipo} (inferencia visual, certeza ${certezaDeclarada ? certeza : 'no indicada'}; no es una identificación verificada).`
    : 'No pude identificar una pieza en la foto.';
  if (tipo && certeza !== 'baja') return { buscar: true, piezaProbable, certeza, certezaDeclarada, paraElCliente, origen };
  return {
    buscar: false, piezaProbable, certeza, certezaDeclarada, paraElCliente, origen,
    motivo: tipo ? 'Certeza baja: no se buscó en el catálogo.' : 'No se identificó una pieza en la foto.',
    pedir: ['otra foto con buena luz, de frente y completa', 'el número de parte grabado o de la caja',
      'marca, modelo y año del vehículo (o el NIV de la tarjeta de circulación)', 'en qué parte del auto estaba la pieza'],
  };
}

/**
 * Componentes de una identificación compuesta, una búsqueda por cada uno: el catálogo exige todas las palabras
 * de una consulta, así que «pinza de freno con disco de freno» no coincidiría con «Disco de freno ventilado».
 * @example componentesDePieza('pinza de freno con disco de freno') // ['pinza de freno', 'disco de freno']
 */
export function componentesDePieza(tipo) {
  const vistos = new Set();
  const salida = [];
  for (const parte of String(tipo ?? '').split(/\s+(?:con|y|e|más)\s+|[,;/+]/i)) {
    const limpio = parte.trim();
    const clave = normalizarTexto(limpio);
    if (limpio.length >= 3 && !vistos.has(clave)) { vistos.add(clave); salida.push(limpio); }
  }
  return salida.slice(0, MAX_PIEZAS_BUSQUEDA);
}

/** Sin coincidencias tras una foto: no es prueba de que AutoTech no venda la pieza. */
export const SIN_COINCIDENCIAS_VISUAL = 'Sin coincidencias en esta búsqueda: no afirmes que AutoTech no la vende. Pide marca, modelo y año del vehículo para buscar de nuevo.';

/** Ficha de la identificación por foto, con los datos de la herramienta (no con el texto del modelo). */
export function htmlIdentificacionVisual(identificacion) {
  if (!identificacion?.piezaProbable) return '';
  const certeza = identificacion.certezaDeclarada ? identificacion.certeza : 'no indicada por el modelo (se trata como baja)';
  return `<div class="ficha-producto ficha-producto--visual">
    <div class="ficha-producto__titulo">Identificación por foto <span class="ficha-producto__demo">INFERENCIA</span></div>
    <div class="ficha-producto__meta">${escapeHTML(`Pieza probable: ${identificacion.piezaProbable} · Certeza: ${certeza}`)}</div>
    <p class="ficha-producto__aviso">Inferencia visual, no verificada. Confirma el número de parte o el vehículo antes de comprar.</p>
  </div>`;
}

/** Tipos de imagen que acepta el asesor y su firma binaria (los primeros bytes del archivo). */
export const IMAGENES_ASESOR = Object.freeze({
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/webp': (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
});
export const MAX_BYTES_IMAGEN_ASESOR = 4 * 1024 * 1024;

/**
 * Valida una foto antes de enviarla: tipo permitido, firma real coherente con el tipo y tamaño.
 * @param {{ tipo: string, tamano: number, cabecera: Uint8Array | number[] }} archivo cabecera = primeros 12 bytes
 * @returns {{ ok: true } | { ok: false, mensaje: string }}
 */
export function validarImagenAsesor({ tipo, tamano, cabecera } = {}) {
  const firma = IMAGENES_ASESOR[tipo];
  if (!firma) return { ok: false, mensaje: 'Solo se admiten fotos PNG, JPEG o WebP.' };
  if (!Number.isFinite(tamano) || tamano <= 0) return { ok: false, mensaje: 'La imagen está vacía.' };
  if (tamano > MAX_BYTES_IMAGEN_ASESOR) return { ok: false, mensaje: 'La imagen no debe superar 4 MB.' };
  if (!cabecera || cabecera.length < 12 || !firma(cabecera)) return { ok: false, mensaje: 'El archivo no es una imagen válida del tipo indicado.' };
  return { ok: true };
}

/** Lado mayor máximo de la foto enviada: suficiente para leer piezas y NIV, con menos bytes y costo por mensaje. */
export const LADO_MAX_IMAGEN_ASESOR = 1600;
/** Dimensiones reducidas conservando la proporción; null si no hace falta reducir. */
export function dimensionesReducidas(ancho, alto, maximo = LADO_MAX_IMAGEN_ASESOR) {
  if (!(ancho > 0 && alto > 0)) return null;
  const mayor = Math.max(ancho, alto);
  if (mayor <= maximo) return null;
  const f = maximo / mayor;
  return { ancho: Math.round(ancho * f), alto: Math.round(alto * f) };
}

/** Declaraciones listas para el cuerpo de generateContent. */
export function herramientasParaGemini() {
  return [{ functionDeclarations: HERRAMIENTAS_AGENTE.map((h) => ({ ...h })) }];
}

const INDICE_HERRAMIENTAS = new Map(HERRAMIENTAS_AGENTE.map((h) => [h.name, h]));

/**
 * Valida y normaliza los argumentos que propone el modelo contra el esquema declarado:
 * tipos, enums, enteros, requeridos y propiedades desconocidas (se descartan). Las cadenas
 * numéricas se aceptan para NUMBER/INTEGER (el modelo a veces las envía así).
 * @param {string} nombre
 * @param {unknown} args
 * @returns {{ ok: true, args: object } | { ok: false, error: string }}
 */
export function validarArgumentosHerramienta(nombre, args) {
  const herramienta = INDICE_HERRAMIENTAS.get(nombre);
  if (!herramienta) return { ok: false, error: `Herramienta desconocida: ${String(nombre)}` };
  const entrada = args === undefined || args === null ? {} : args;
  const resultado = validarValor(entrada, herramienta.parameters, 'args');
  return resultado.error ? { ok: false, error: resultado.error } : { ok: true, args: resultado.valor };
}

function validarValor(valor, esquema, ruta) {
  switch (esquema.type) {
    case 'OBJECT': {
      if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return { error: `${ruta} debe ser un objeto` };
      const salida = {};
      for (const [clave, sub] of Object.entries(esquema.properties ?? {})) {
        if (valor[clave] === undefined || valor[clave] === null) continue;
        const r = validarValor(valor[clave], sub, `${ruta}.${clave}`);
        if (r.error) return r;
        salida[clave] = r.valor;
      }
      for (const requerido of esquema.required ?? []) {
        if (salida[requerido] === undefined) return { error: `Falta ${ruta}.${requerido}` };
      }
      return { valor: salida };
    }
    case 'ARRAY': {
      if (!Array.isArray(valor)) return { error: `${ruta} debe ser una lista` };
      if (valor.length > 50) return { error: `${ruta} admite como máximo 50 elementos` };
      const salida = [];
      for (let i = 0; i < valor.length; i++) {
        const r = validarValor(valor[i], esquema.items, `${ruta}[${i}]`);
        if (r.error) return r;
        salida.push(r.valor);
      }
      return { valor: salida };
    }
    case 'STRING': {
      if (typeof valor !== 'string' && typeof valor !== 'number') return { error: `${ruta} debe ser texto` };
      const texto = String(valor).trim().slice(0, 500);
      if (esquema.enum && !esquema.enum.includes(texto)) return { error: `${ruta} debe ser uno de: ${esquema.enum.join(', ')}` };
      return { valor: texto };
    }
    case 'NUMBER':
    case 'INTEGER': {
      const numero = typeof valor === 'string' && valor.trim() !== '' ? Number(valor) : valor;
      if (typeof numero !== 'number' || !Number.isFinite(numero)) return { error: `${ruta} debe ser un número` };
      if (esquema.type === 'INTEGER' && !Number.isInteger(numero)) return { error: `${ruta} debe ser un entero` };
      return { valor: numero };
    }
    case 'BOOLEAN':
      if (typeof valor === 'boolean') return { valor };
      if (valor === 'true' || valor === 'false') return { valor: valor === 'true' };
      return { error: `${ruta} debe ser true o false` };
    default:
      return { error: `${ruta}: tipo de esquema no soportado` };
  }
}

/** Indica si el chat permite dictar por voz según su interfaz y el navegador. */
export function disponibilidadVoz({ hayReconocimiento, contextoSeguro, hayBoton }) {
  if (!hayBoton) {
    return { disponible: false, motivo: 'La app todavía no tiene botón de micrófono; el cliente debe escribir su mensaje o adjuntar una foto.' };
  }
  if (!contextoSeguro) {
    return { disponible: false, motivo: 'El reconocimiento de voz requiere una conexión segura (HTTPS).' };
  }
  if (!hayReconocimiento) {
    return { disponible: false, motivo: 'El navegador no soporta reconocimiento de voz.' };
  }
  return { disponible: true, instruccion: 'El botón de micrófono está activo. Cuando el cliente lo pulse podrá dictar su mensaje.' };
}

// ══════════════════════════════════════════
//   BÚSQUEDA Y ARBITRAJE ENTRE SUCURSALES
// ══════════════════════════════════════════

/** Minúsculas sin acentos para comparar texto libre. */
export function normalizarTexto(valor) {
  return String(valor ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Plurales simples del español: "bujías" → "bujia", "balatas" → "balata", "rotores" → "rotor". */
function raiz(palabra) {
  if (palabra.length > 4 && palabra.endsWith('es')) return palabra.slice(0, -2);
  if (palabra.length > 3 && palabra.endsWith('s')) return palabra.slice(0, -1);
  return palabra;
}

/** true si TODAS las palabras significativas de la consulta aparecen en el texto. */
export function coincideConsulta(texto, consulta) {
  const objetivo = normalizarTexto(texto);
  const palabras = normalizarTexto(consulta).split(/[^a-z0-9ñ-]+/).filter((p) => p.length >= 2 && !PALABRAS_VACIAS.has(p));
  return palabras.every((p) => objetivo.includes(raiz(p)));
}
const PALABRAS_VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'para', 'un', 'una', 'unos', 'unas', 'mi', 'con', 'y', 'o', 'en', 'kit', 'juego', 'set']);

/** Rango de años "2015-2023" / "2018" de modelo_ano; null si no se puede leer. */
// «2015-2025» es el valor por defecto de la columna, no un rango declarado por el vendedor: no filtra ni respalda.
const RANGO_ANOS_POR_DEFECTO = '2015-2025';
function rangoAnos(modeloAno) {
  if (String(modeloAno ?? '').trim() === RANGO_ANOS_POR_DEFECTO) return null;
  const anos = String(modeloAno ?? '').match(/\d{4}/g);
  if (!anos) return null;
  const [a, b = a] = anos.map(Number);
  return { desde: Math.min(a, b), hasta: Math.max(a, b) };
}

/**
 * Filtra filas de productos con los criterios del agente (texto, vehículo, año, categoría y precio).
 * @param {Array<object>} filas
 * @param {{ query?: string, marca_auto?: string, modelo_auto?: string, ano?: number, categoria_id?: number, precio_maximo?: number }} filtros
 * @param {(fila: object) => number} precioDe Precio efectivo de la fila.
 */
export function filtrarFilasAgente(filas, filtros = {}, precioDe = (f) => Number(f.precio)) {
  return (Array.isArray(filas) ? filas : []).filter((fila) => {
    if (fila?.activo === false) return false;
    const texto = [fila.nombre, fila.numero_parte, fila.sku, fila.marca_pieza, fila.descripcion].join(' ');
    if (filtros.query && !coincideConsulta(texto, filtros.query)) return false;
    // Cada palabra del vehículo pedido debe estar en el de la fila: con some(), «Nissan Versa»
    // devolvía piezas de Nissan Sentra. Los años sueltos («Versa 2019») se validan con `ano`.
    // Marca y modelo viven en columnas separadas (marca_vehiculo «Nissan», modelo_vehiculo «Versa»): se comparan juntas.
    const vehiculo = normalizarTexto([fila.marca_vehiculo, fila.modelo_vehiculo].filter(Boolean).join(' '));
    for (const parte of [filtros.marca_auto, filtros.modelo_auto]) {
      const palabras = normalizarTexto(parte).split(/\s+/).filter((p) => p && !/^\d{4}$/.test(p));
      if (!palabras.every((p) => vehiculo.includes(p))) return false;
    }
    if (Number.isInteger(filtros.ano)) {
      const rango = rangoAnos(fila.modelo_ano || fila.anos_compatible);
      if (rango && (filtros.ano < rango.desde || filtros.ano > rango.hasta)) return false;
    }
    if (Number.isInteger(filtros.categoria_id) && Number(fila.categoria_id) !== filtros.categoria_id) return false;
    if (Number.isFinite(filtros.precio_maximo) && !(precioConIva(precioDe(fila)) <= filtros.precio_maximo)) return false;
    return true;
  });
}

/** Procedencia de cada dato que recibe el modelo: lo consultado ahora, lo que dice el vendedor y lo que no existe. */
export const FUENTES_RESULTADO = Object.freeze({
  precio_existencias_sucursal: 'catálogo consultado ahora; el servidor recalcula al confirmar',
  nombre_marca_compatibilidad: 'publicados por el vendedor; no verificados por AutoTech',
  foto: 'fotoVendedorAprobada: foto del vendedor revisada por AutoTech; sin ella no describas cómo luce la pieza',
  no_disponible: 'número de parte OEM, motor y versión no existen en el catálogo: no los inventes',
});

/**
 * Candidatos de compra: una entrada por (pieza, sucursal) con stock, agrupadas por Clave_Parte.
 * El envío solo se calcula con un destino de coordenadas válidas; recoger cuesta 0. Nunca se
 * fabrica una distancia: sin destino, costoEnvio y totalConEnvio quedan en null.
 * @param {{ filas: Array<object>, sucursales: Array<object>, destino: { lat?: number, lng?: number } | null,
 *   modalidad: string, filtros?: object, ordenarPor?: string, limite?: number }} entrada
 * @returns {Array<{ claveParte: string, nombre: string, vehiculoIndicadoPorVendedor: string, esDemo: boolean,
 *   compatibilidad: object, candidatos: Array<object> }>}
 */
export function listarCandidatosPorPieza({ filas, sucursales, destino, modalidad, filtros = {}, ordenarPor = 'menor_costo_total_con_envio', limite = 8 }) {
  const cruzadas = cruzarProductosConSucursales(filtrarFilasAgente(filas, filtros, precioDeFilaCruzable), sucursales)
    .filter((c) => c.stock > 0 && Number.isFinite(c.precio));
  const destinoValido = destino && coordenadaValida(destino.lat, destino.lng) ? destino : null;
  const grupos = new Map();
  for (const c of cruzadas) {
    // aNumeroFinito y no Number(): Number(null) === 0 convertiría una sucursal sin coordenadas en (0, 0).
    const latS = aNumeroFinito(c.sucursal?.latitud ?? c.sucursal?.lat);
    const lngS = aNumeroFinito(c.sucursal?.longitud ?? c.sucursal?.lng);
    let distanciaKm = null;
    let costoEnvio = null;
    if (modalidad === MODALIDADES.RECOGER) {
      costoEnvio = 0;
    } else if (destinoValido && coordenadaValida(latS, lngS)) {
      // El costo usa la distancia exacta (igual que agruparEnSubOrdenes); solo se redondea al mostrarla.
      const exacta = calcularDistanciaKm(latS, lngS, destinoValido.lat, destinoValido.lng);
      distanciaKm = redondearMoneda(exacta);
      costoEnvio = calcularTarifaEnvio(modalidad, exacta).costo;
    }
    const candidato = {
      productoId: c.productoId,
      refaccionariaId: c.refaccionariaId,
      sucursalNombre: c.sucursal?.nombre_comercial ?? c.sucursal?.nombre ?? null,
      marcaPieza: c.fila.marca_pieza ?? null,
      precio: c.precio,
      precioConIva: precioConIva(c.precio),
      stock: c.stock,
      distanciaKm,
      costoEnvio,
      totalConEnvio: costoEnvio === null ? null : redondearMoneda(c.precio + costoEnvio),
      totalConEnvioConIva: costoEnvio === null ? null : precioConIva(c.precio + costoEnvio),
    };
    if (!grupos.has(c.clave)) {
      grupos.set(c.clave, {
        claveParte: c.clave,
        nombre: String(c.fila.nombre ?? ''),
        // Sin los valores por defecto de la base («Universal», «2015-2025»): '' = el vendedor no lo indicó.
        vehiculoIndicadoPorVendedor: vehiculoIndicadoPorVendedor(c.fila),
        categoriaId: Number(c.fila.categoria_id) || null,
        esDemo: /^DEMO\s*·/.test(String(c.fila.nombre ?? '')) || c.fila.es_demo === true,
        // Solo una foto subida por el vendedor y aprobada en revisión; las imágenes sin revisar no cuentan.
        fotoVendedorAprobada: Boolean(c.fila.foto_vendedor_url),
        compatibilidad: compatibilidadSegunCatalogo(c.fila, filtros),
        candidatos: [],
      });
    }
    grupos.get(c.clave).candidatos.push(candidato);
  }
  const clave = criterioOrden(ordenarPor);
  const lista = [...grupos.values()];
  for (const g of lista) g.candidatos.sort((a, b) => comparar(clave(a), clave(b)) || comparar(a.precio, b.precio) || comparar(String(a.productoId), String(b.productoId)));
  lista.sort((a, b) => comparar(clave(a.candidatos[0]), clave(b.candidatos[0])) || a.claveParte.localeCompare(b.claveParte));
  const tope = Math.max(1, Math.min(20, Number.isInteger(limite) ? limite : 8));
  return lista.slice(0, tope);
}

/** Busca hasta cinco consultas únicas delegando catálogo, compatibilidad y envío a la búsqueda individual. */
export function buscarVariasPiezas({ filas, sucursales, destino, modalidad, consultas, filtrosComunes = {}, ordenarPor, limitePorPieza = 3 }) {
  const vistas = new Set();
  const unicas = [];
  for (const consulta of consultas) {
    if (typeof consulta !== 'string' || !consulta.trim()) continue;
    const query = consulta.trim();
    const clave = normalizarTexto(query);
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    unicas.push(query);
  }
  const avisos = [];
  const omitidas = unicas.slice(MAX_PIEZAS_BUSQUEDA);
  if (omitidas.length) avisos.push(`Solo se buscan ${MAX_PIEZAS_BUSQUEDA} piezas por llamada; se omitieron: ${omitidas.join(', ')}.`);
  const resultados = unicas.slice(0, MAX_PIEZAS_BUSQUEDA).map((query) => {
    const piezas = listarCandidatosPorPieza({
      filas, sucursales, destino, modalidad, filtros: { ...filtrosComunes, query }, ordenarPor, limite: limitePorPieza,
    });
    return piezas.length ? { query, piezas } : { query, piezas, sinResultados: true };
  });
  const faltantes = resultados.filter((r) => r.sinResultados).map((r) => r.query);
  if (faltantes.length) avisos.push(`Sin resultados en el catálogo: ${faltantes.join(', ')}.`);
  return { resultados, avisos };
}

/**
 * Qué tan respaldada está la compatibilidad con el vehículo del cliente, solo con lo que dice el
 * catálogo (marca_vehiculo y modelo_ano de la sucursal). No hay datos de motor, versión ni número
 * de parte OEM, así que nunca es una confirmación de ajuste.
 * - sin_vehiculo: la búsqueda no indicó vehículo; no se puede decir nada.
 * - falta_ano: coincide marca/modelo, pero no se dio el año o la pieza no declara rango.
 * - segun_catalogo: coincide marca/modelo y el año está en el rango declarado.
 */
export function compatibilidadSegunCatalogo(fila, filtros = {}) {
  const fuente = 'declarada por el vendedor; AutoTech no la ha verificado';
  const declarada = compatibilidadDeclarada(fila) || 'El vendedor no indicó vehículo compatible';
  // Lo que el cliente ya dijo viaja en la respuesta para que el modelo no lo vuelva a preguntar.
  const vehiculoCliente = [filtros.marca_auto, filtros.modelo_auto, filtros.ano].filter((v) => v !== undefined && v !== null && String(v).trim()).join(' ');
  if (!filtros.marca_auto && !filtros.modelo_auto) {
    return { nivel: 'sin_vehiculo', fuente, detalle: `${declarada}.`, faltaParaConfirmar: ['marca, modelo y año del vehículo'] };
  }
  const anos = fila.modelo_ano || fila.anos_compatible;
  if (!Number.isInteger(filtros.ano) || !rangoAnos(anos)) {
    return {
      nivel: 'falta_ano', fuente, vehiculoCliente,
      detalle: `${declarada}${Number.isInteger(filtros.ano) ? ', sin rango de años' : ''}.`,
      faltaParaConfirmar: Number.isInteger(filtros.ano) ? [...FALTA_PARA_CONFIRMAR] : ['año del vehículo', ...FALTA_PARA_CONFIRMAR],
    };
  }
  return { nivel: 'segun_catalogo', fuente, vehiculoCliente, detalle: `${declarada}. AutoTech no la ha verificado.`, faltaParaConfirmar: [...FALTA_PARA_CONFIRMAR] };
}

/** Datos que el catálogo no tiene y que confirmarían el ajuste; el asesor solo pide estos. */
const FALTA_PARA_CONFIRMAR = Object.freeze(['versión o motor', 'número de parte OEM de la pieza original']);

/**
 * Compatibilidad atribuida al vendedor, sin los valores por defecto de la base.
 * @example compatibilidadDeclarada({ marca_vehiculo: 'Nissan', modelo_vehiculo: 'Versa', modelo_ano: '2015-2020' })
 *   // 'El vendedor indica compatibilidad para Nissan Versa 2015–2020'
 */
export function compatibilidadDeclarada(fila) {
  const indicado = vehiculoIndicadoPorVendedor(fila).split(' · ').join(' ').replace(/\b(\d{4})\s*-\s*(\d{4})\b/g, '$1–$2');
  return indicado ? `El vendedor indica compatibilidad para ${indicado}` : '';
}

function precioDeFilaCruzable(fila) {
  const precio = Number(fila.precio_venta_publico ?? fila.precio);
  return Number.isFinite(precio) ? precio : Infinity;
}

function criterioOrden(ordenarPor) {
  if (ordenarPor === 'mas_cercana_rapida') return (c) => c.distanciaKm ?? Infinity;
  if (ordenarPor === 'menor_precio_pieza') return (c) => c.precio;
  return (c) => c.totalConEnvio ?? (c.costoEnvio === null ? c.precio + 1e9 : c.precio);
}

function comparar(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Reglas de precio del cliente sobre los candidatos de cada pieza.
 * - Elige, entre las sucursales que cumplen, la de menor costo comparable (con envío si la regla
 *   lo incluye) y explica el ahorro frente a la siguiente opción.
 * - Si ninguna cumple, la pieza va a descartados con la alternativa más barata y cuánto excede.
 * - Con "incluir envío" y el envío sin cotizar (origen pendiente), la pieza no se aprueba: se pide ubicación.
 * @param {Array<{ claveParte: string, nombre: string, candidatos: Array<object>, cantidad?: number, precioMaximo?: number }>} piezas
 * @param {{ precio_maximo?: number, incluir_envio?: boolean, por_unidad?: boolean }} [reglas]
 */
export function evaluarCondicionesPrecio(piezas, reglas = {}) {
  const aprobados = [];
  const descartados = [];
  const sinCotizar = [];
  for (const pieza of Array.isArray(piezas) ? piezas : []) {
    const cantidad = Number.isInteger(pieza.cantidad) && pieza.cantidad > 0 ? pieza.cantidad : 1;
    const tope = Number.isFinite(pieza.precioMaximo) ? pieza.precioMaximo : (Number.isFinite(reglas.precio_maximo) ? reglas.precio_maximo : null);
    const conEnvio = reglas.incluir_envio === true;
    const porUnidad = reglas.por_unidad !== false;
    const disponibles = (pieza.candidatos ?? []).filter((c) => c.stock >= cantidad);
    if (disponibles.length === 0) {
      descartados.push({ claveParte: pieza.claveParte, nombre: pieza.nombre, cantidad, motivo: `Ninguna sucursal tiene ${cantidad} en stock.`, alternativa: null });
      continue;
    }
    // Costo comparable: el envío se cobra una vez por sub-orden, no por pieza.
    const costo = (c) => {
      if (conEnvio && c.costoEnvio === null) return null;
      const totalConIva = precioConIva(c.precio * cantidad + (conEnvio ? c.costoEnvio : 0));
      return porUnidad ? redondearMoneda(totalConIva / cantidad) : totalConIva;
    };
    const evaluables = disponibles.map((c) => ({ c, costo: costo(c) }));
    if (evaluables.every((e) => e.costo === null)) {
      sinCotizar.push({ claveParte: pieza.claveParte, nombre: pieza.nombre, motivo: 'El tope incluye el envío, pero la ubicación de entrega está pendiente.' });
      continue;
    }
    const ordenados = evaluables.filter((e) => e.costo !== null).sort((a, b) => a.costo - b.costo || a.c.precio - b.c.precio);
    const cumplen = tope === null ? ordenados : ordenados.filter((e) => e.costo <= tope);
    const etiquetaCosto = conEnvio ? 'incluyendo envío' : 'por pieza';
    if (cumplen.length === 0) {
      const mejor = ordenados[0];
      descartados.push({
        claveParte: pieza.claveParte,
        nombre: pieza.nombre,
        cantidad,
        motivo: `La opción más barata cuesta ${formatearMXN(mejor.costo)} ${etiquetaCosto} (IVA incl.) y supera tu tope de ${formatearMXN(tope)} por ${formatearMXN(redondearMoneda(mejor.costo - tope))}.`,
        alternativa: { ...mejor.c, costoComparable: mejor.costo },
      });
      continue;
    }
    const elegido = cumplen[0];
    const siguiente = ordenados.find((e) => e !== elegido && e.c.refaccionariaId !== elegido.c.refaccionariaId);
    const ahorro = siguiente ? redondearMoneda(siguiente.costo - elegido.costo) : 0;
    const donde = elegido.c.sucursalNombre ?? 'la sucursal disponible';
    const motivo = siguiente && ahorro > 0
      ? `Elegida en ${donde} por ser ${formatearMXN(ahorro)} más barata ${etiquetaCosto} (IVA incl.) que ${siguiente.c.sucursalNombre ?? 'la siguiente opción'}.`
      : `Elegida en ${donde}: es la opción disponible que cumple ${tope === null ? 'tu pedido' : `tu tope de ${formatearMXN(tope)}`}.`;
    aprobados.push({ claveParte: pieza.claveParte, nombre: pieza.nombre, cantidad, elegido: { ...elegido.c, costoComparable: elegido.costo }, motivo, ahorro });
  }
  return { aprobados, descartados, sinCotizar };
}

// ══════════════════════════════════════════
//   PRE-DIAGNÓSTICO
// ══════════════════════════════════════════

/**
 * Base de conocimiento orientativa. Cada regla: patrones del síntoma, posibles fallas (en orden de
 * frecuencia), búsquedas de catálogo, kit complementario, categoría y servicio recomendado.
 */
const REGLAS_DIAGNOSTICO = Object.freeze([
  {
    id: 'marcha_no_arranca',
    patrones: [/da marcha (pero )?no (prende|arranca|enciende)/, /gira pero no (prende|arranca)/, /crank/],
    fallas: ['Falta de combustible (bomba de gasolina o filtro tapado)', 'Bujías o bobinas sin chispa', 'Sensor de posición del cigüeñal'],
    busquedas: ['bomba de gasolina', 'bujias', 'filtro de gasolina'],
    kit: ['filtro de gasolina', 'bujias'],
    categoriaId: 5,
    servicio: 'diagnostico_movil',
  },
  {
    id: 'no_da_marcha',
    patrones: [/no da marcha/, /no hace nada/, /solo (hace )?(click|clic)/, /bateria (muerta|descargada|baja)/, /no (prende|enciende) (el tablero|nada)/],
    fallas: ['Batería descargada o terminales sulfatadas', 'Alternador que no carga', 'Motor de arranque (marcha)'],
    busquedas: ['bateria', 'alternador'],
    kit: ['terminales de bateria'],
    categoriaId: 4,
    servicio: 'diagnostico_movil',
  },
  {
    id: 'sobrecalentamiento',
    patrones: [/(se )?calienta/, /sobrecalent/, /temperatura (alta|sube)/, /sale vapor/, /tira agua/],
    fallas: ['Radiador tapado o con fuga', 'Termostato pegado', 'Bomba de agua', 'Ventilador del radiador'],
    busquedas: ['radiador', 'termostato', 'bomba de agua'],
    kit: ['anticongelante', 'termostato'],
    categoriaId: 3,
    servicio: 'grua',
    advertencia: 'No sigas manejando con el motor sobrecalentado: puede dañarse la junta de la cabeza.',
  },
  {
    id: 'frenos_ruido',
    patrones: [/rechina/, /chilla/, /ruido al frenar/, /frena (mal|poco)/, /pedal (largo|esponjoso|se va)/, /tiembla al frenar/],
    fallas: ['Balatas gastadas', 'Rotores (discos) rayados o alabeados', 'Líquido de frenos bajo o contaminado'],
    busquedas: ['balatas', 'rotores'],
    kit: ['liquido de frenos', 'rotores'],
    categoriaId: 1,
    servicio: 'diagnostico_movil',
    advertencia: 'Si el pedal se va al fondo, no manejes: pide grúa.',
  },
  {
    id: 'jaloneo',
    patrones: [/jalonea/, /tironea/, /se apaga solo/, /pierde fuerza/, /falla (el motor|en marcha)/, /check engine/, /luz del motor/],
    fallas: ['Bujías o bobinas', 'Sensor de oxígeno', 'Filtro de gasolina o inyectores sucios'],
    busquedas: ['bujias', 'sensor de oxigeno', 'filtro de gasolina'],
    kit: ['filtro de aire'],
    categoriaId: 3,
    servicio: 'diagnostico_movil',
  },
  {
    id: 'suspension',
    patrones: [/golpe(tea)? (al pasar|en) (topes|baches)/, /rebota/, /truena (la )?suspension/, /se va de lado/, /vibra (el volante)?/],
    fallas: ['Amortiguadores', 'Bujes o rótulas', 'Alineación y balanceo'],
    busquedas: ['amortiguadores'],
    kit: ['bujes'],
    categoriaId: 2,
    servicio: 'diagnostico_movil',
  },
  {
    id: 'llanta',
    patrones: [/ponch/, /llanta (baja|desinflada|reventada)/, /se (me )?bajo la llanta/],
    fallas: ['Llanta ponchada o válvula dañada'],
    busquedas: [],
    kit: [],
    categoriaId: null,
    servicio: 'vulcanizadora_movil',
  },
  {
    id: 'embrague',
    patrones: [/no entran? (los )?cambios/, /patina el clutch/, /clutch (duro|patina)/, /embrague/],
    fallas: ['Kit de embrague gastado', 'Cilindro (bombín) del clutch'],
    busquedas: ['kit de embrague'],
    kit: [],
    categoriaId: 3,
    servicio: 'grua',
  },
]);

/**
 * Pre-diagnóstico orientativo: reglas que coinciden con los síntomas, en orden de aparición.
 * Nunca afirma una causa: devuelve posibilidades y siempre recomienda revisión profesional.
 * @param {string} sintomas
 * @param {{ marca?: string, modelo?: string, ano?: number }} [vehiculo]
 */
export function diagnosticarFalla(sintomas, vehiculo = {}) {
  const texto = normalizarTexto(sintomas);
  let coincidencias = REGLAS_DIAGNOSTICO.filter((r) => r.patrones.some((p) => p.test(texto)));
  // «No arranca» a secas es el síntoma más común y no distingue entre las dos reglas de arranque:
  // se devuelven ambas con la pregunta que las separa, en vez de «sin coincidencias».
  let preguntaClave = null;
  if (coincidencias.length === 0 && /no (arranca|prende|enciende|jala)/.test(texto)) {
    coincidencias = REGLAS_DIAGNOSTICO.filter((r) => r.id === 'no_da_marcha' || r.id === 'marcha_no_arranca');
    preguntaClave = 'Al girar la llave, ¿el motor da marcha (se oye que intenta arrancar) o no hace nada / solo hace clic? ¿Prenden las luces del tablero?';
  }
  const servicios = [...new Set(coincidencias.map((r) => r.servicio))];
  return {
    esOrientativo: true,
    aviso: 'Pre-diagnóstico orientativo por síntomas; un mecánico debe confirmarlo antes de cambiar piezas.',
    vehiculo: { marca: vehiculo.marca ?? null, modelo: vehiculo.modelo ?? null, ano: vehiculo.ano ?? null },
    posibles: coincidencias.map((r) => ({
      id: r.id,
      fallas: [...r.fallas],
      buscarEnCatalogo: [...r.busquedas],
      kitComplementario: [...r.kit],
      categoriaId: r.categoriaId,
      advertencia: r.advertencia ?? null,
    })),
    servicioRecomendado: servicios[0] ?? 'diagnostico_movil',
    ...(preguntaClave ? { preguntaClave } : {}),
    sinCoincidencias: coincidencias.length === 0,
  };
}

// ══════════════════════════════════════════
//   NIV / VIN
// ══════════════════════════════════════════

const VALOR_VIN = Object.freeze({
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
});
const PESOS_VIN = Object.freeze([8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2]);
const ANOS_VIN = 'ABCDEFGHJKLMNPRSTVWXY123456789';
/** Fabricantes frecuentes en México (WMI, 3 primeros caracteres). Lista parcial. */
const WMI = Object.freeze({
  '3N1': 'Nissan (México)', '3N6': 'Nissan (México)', '3N8': 'Nissan (México)', JN1: 'Nissan (Japón)',
  '3VW': 'Volkswagen (México)', '3VV': 'Volkswagen (México)', WVW: 'Volkswagen (Alemania)', '9BW': 'Volkswagen (Brasil)',
  '3G1': 'Chevrolet (México)', '3GN': 'Chevrolet (México)', '3GC': 'Chevrolet (México)', KL1: 'Chevrolet (Corea)',
  '3FA': 'Ford (México)', '1FA': 'Ford (EUA)', '1FT': 'Ford camiones (EUA)', '3FT': 'Ford camiones (México)',
  '2T1': 'Toyota (Canadá)', JTD: 'Toyota (Japón)', '5YF': 'Toyota (EUA)', MR0: 'Toyota (Tailandia)', '3TM': 'Toyota (México)',
  '3HG': 'Honda (México)', '1HG': 'Honda (EUA)', '3KP': 'Kia (México)', KNA: 'Kia (Corea)', '5NP': 'Hyundai (EUA)',
  '3MZ': 'Mazda (México)', JM1: 'Mazda (Japón)', '3C4': 'Chrysler (México)', '3D7': 'RAM (México)',
});

/**
 * Valida un NIV/VIN de 17 caracteres: alfabeto (sin I, O, Q), dígito verificador (posición 9,
 * obligatorio en Norteamérica), fabricante por WMI y año de modelo (posición 10; ciclo de 30 años,
 * se devuelven ambos candidatos y el más probable).
 * @param {string} vin
 */
export function decodificarVIN(vin) {
  const limpio = String(vin ?? '').toUpperCase().replace(/[\s-]/g, '');
  if (limpio.length !== 17) return { valido: false, vin: limpio, motivo: 'El NIV debe tener 17 caracteres.' };
  if (/[IOQ]/.test(limpio) || !/^[A-Z0-9]{17}$/.test(limpio)) {
    return { valido: false, vin: limpio, motivo: 'El NIV no puede contener I, O, Q ni símbolos (revisa 0/O y 1/I).' };
  }
  const suma = [...limpio].reduce((acc, ch, i) => acc + (/\d/.test(ch) ? Number(ch) : VALOR_VIN[ch]) * PESOS_VIN[i], 0);
  const resto = suma % 11;
  const esperado = resto === 10 ? 'X' : String(resto);
  const indiceAno = ANOS_VIN.indexOf(limpio[9]);
  const candidatosAno = indiceAno < 0 ? [] : [1980 + indiceAno, 2010 + indiceAno];
  // En Norteamérica, una letra en la posición 7 indica modelos 2010 en adelante.
  const anoProbable = candidatosAno.length === 0 ? null : (/[A-Z]/.test(limpio[6]) ? candidatosAno[1] : candidatosAno[0]);
  return {
    valido: true,
    vin: limpio,
    digitoVerificadorOk: limpio[8] === esperado,
    digitoVerificadorEsperado: esperado,
    wmi: limpio.slice(0, 3),
    fabricante: WMI[limpio.slice(0, 3)] ?? null,
    anoModeloCandidatos: candidatosAno,
    anoModeloProbable: anoProbable,
    planta: limpio[10],
    serie: limpio.slice(11),
  };
}

// ══════════════════════════════════════════
//   PEDIDO TEMPORAL Y DESGLOSE
// ══════════════════════════════════════════

/**
 * Convierte los grupos del modelo en ítems de carrito con destino, usando SOLO productos conocidos
 * (de búsquedas previas) y destinos resueltos por el adaptador. Rechaza lo que no se pueda resolver.
 * @param {{ grupos: Array<object>, productos: Map<string, object>, resolverDestino: (tipo: string, id?: string) => object | null,
 *   servicios?: string[], cotizaciones?: Map<string, object> }} entrada
 * @returns {{ items: Array<object>, servicios: Array<object>, errores: string[] }}
 */
export function construirPedidoTemporal({ grupos = [], productos, resolverDestino, servicios = [], cotizaciones = new Map() }) {
  const items = [];
  const errores = [];
  for (const grupo of grupos) {
    const destino = resolverDestino(grupo.destino_tipo, grupo.destino_id);
    if (!destino) { errores.push(`No pude resolver el destino ${grupo.destino_tipo}${grupo.destino_id ? ` ${grupo.destino_id}` : ''}.`); continue; }
    for (const pedido of grupo.items ?? []) {
      const producto = productos.get(String(pedido.producto_id));
      if (!producto) { errores.push(`El producto ${pedido.producto_id} no salió de una búsqueda; búscalo primero.`); continue; }
      const cantidad = Number.isInteger(pedido.cantidad) && pedido.cantidad > 0 ? pedido.cantidad : 1;
      if (cantidad > producto.stock) { errores.push(`Solo hay ${producto.stock} de "${producto.nombre}" en ${producto.sucursalNombre ?? 'esa sucursal'}.`); continue; }
      const existente = items.find((i) => String(i.id) === String(producto.productoId) && claveDestinoSimple(i.destino) === claveDestinoSimple(destino));
      if (existente) { existente.cantidad += cantidad; continue; }
      items.push({
        id: producto.productoId,
        nombre: producto.nombre,
        precio: producto.precio,
        cantidad,
        refaccionariaId: producto.refaccionariaId,
        sucursalNombre: producto.sucursalNombre,
        claveParte: producto.claveParte,
        imagenUrl: producto.imagenUrl ?? null,
        destino: { ...destino },
      });
    }
  }
  const serviciosPedido = [];
  for (const uid of servicios) {
    const s = cotizaciones.get(String(uid));
    if (s) serviciosPedido.push({ ...s }); else errores.push(`La cotización ${uid} ya no está vigente; vuelve a cotizar.`);
  }
  return { items, servicios: serviciosPedido, errores };
}

function claveDestinoSimple(d) {
  return [d?.tipo, d?.direccionId ?? d?.establecimientoId ?? '', d?.lat ?? '', d?.lng ?? ''].join('|');
}

/**
 * Desglose del pedido temporal con el MISMO cálculo que el checkout.
 * @param {{ items: Array<object>, servicios: Array<object> }} pedido
 * @param {{ sucursales: Array<object>, coordenadasGps: { lat: number, lng: number } | null }} contexto
 */
export function calcularDesglosePedido(pedido, { sucursales = [], coordenadasGps = null } = {}) {
  const subOrdenes = agruparEnSubOrdenes(pedido.items ?? [], { sucursales, coordenadasGps });
  const resumen = calcularResumenPedido(subOrdenes, pedido.servicios ?? []);
  return { subOrdenes, resumen };
}

/** Texto legible de un destino. */
export function textoDestinoAgente(destino) {
  switch (destino?.tipo) {
    case 'gps': return '📍 Tu ubicación GPS (Auxilio Vial)';
    case 'recoger_tienda': return '🏪 Recoger en mostrador';
    case 'taller': return `🔧 Taller ${destino.etiqueta ?? ''}`.trim();
    case 'direccion_guardada': return `🏠 ${destino.etiqueta ?? 'Dirección guardada'}`;
    case 'punto_mapa': return `🗺️ ${destino.etiqueta ?? 'Punto del mapa'}`;
    default: return 'Ubicación pendiente';
  }
}

const NOMBRE_SERVICIO = Object.freeze({ grua: 'Grúa', diagnostico_movil: 'Mecánico móvil', vulcanizadora_movil: 'Vulcanizadora móvil' });

/** Resumen del pedido para el modelo: importes con IVA y sin HTML. */
export function resumenPreOrdenParaModelo({ id, pedido, desglose }) {
  const { subOrdenes, resumen } = desglose;
  return {
    pedido_temporal_id: id,
    lineas: (pedido.items ?? []).map((item) => ({
      nombre: item.nombre,
      cantidad: item.cantidad,
      sucursal: item.sucursalNombre,
      precioUnitarioConIva: precioConIva(item.precio),
      importeConIva: precioConIva(item.precio * item.cantidad),
    })),
    envios: subOrdenes.map((s) => ({
      destino: textoDestinoAgente(s.destino),
      sucursal: s.sucursalNombre ?? s.items?.[0]?.sucursalNombre,
      km: s.kmFacturable ?? s.distanciaKm ?? null,
      costoEnvioConIva: Number.isFinite(s.costoEnvio) ? precioConIva(s.costoEnvio) : null,
    })),
    servicios: (pedido.servicios ?? []).map((s) => ({
      tipo: s.tipo,
      proveedor: s.nombreProveedor ?? null,
      totalConIva: precioConIva(s.total),
    })),
    ivaIncluido: resumen.iva,
    granTotal: resumen.granTotal,
    listoParaPagar: resumen.listoParaPagar,
    motivos: resumen.motivos,
  };
}

/**
 * HTML (escapado) de la Tarjeta de Pre-Orden (Sección 2.3). Los botones llaman a
 * window.AIAgentModule.autorizarPreOrden / modificarPreOrden / aceptarAlternativa.
 * @param {{ id: string, pedido: object, desglose: object, evaluacion?: object }} preorden
 */
/**
 * Ficha de una pieza encontrada, solo con datos del catálogo (nunca con el texto del modelo):
 * la fuente de verdad de precio, existencias, vendedor e identificadores es la búsqueda.
 * @param {{ claveParte: string, nombre: string, esDemo: boolean, fotoVendedorUrl?: string|null,
 *   compatibilidad?: { detalle?: string }, candidatos: Array<object> }} pieza
 */
export function fichaProducto(pieza, maxOfertas = 3) {
  const marcaPieza = pieza.candidatos.map((c) => c.marcaPieza).find((m) => typeof m === 'string' && m.trim()) ?? null;
  const foto = typeof pieza.fotoVendedorUrl === 'string' && /^https:\/\//.test(pieza.fotoVendedorUrl) ? pieza.fotoVendedorUrl : null;
  return {
    claveParte: pieza.claveParte,
    nombre: pieza.nombre,
    marcaPieza: marcaPieza ? marcaPieza.trim() : null,
    esDemo: pieza.esDemo === true,
    compatibilidad: pieza.compatibilidad?.detalle ?? null,
    fotoUrl: foto,
    ofertas: pieza.candidatos.slice(0, maxOfertas).map((c) => ({
      productoId: c.productoId,
      vendedor: c.sucursalNombre ?? null,
      precioConIva: Number.isFinite(c.precioConIva) ? c.precioConIva : null,
      stock: Number.isFinite(c.stock) ? c.stock : null,
    })),
  };
}

/** HTML de las fichas de piezas encontradas (escapado; los valores ausentes no se muestran). */
export function htmlFichasProductos(piezas) {
  return piezas.map((p) => {
    const f = fichaProducto(p);
    const demo = f.esDemo ? ' de demostración' : '';
    const ofertas = f.ofertas.map((o) => `
      <li class="ficha-producto__oferta">
        <span>${escapeHTML(o.vendedor ?? 'Vendedor sin nombre')}</span>
        <span>${o.precioConIva === null ? '' : `${escapeHTML(formatearMXN(o.precioConIva))} <small>IVA incl.${demo}</small>`}</span>
        <small>${o.stock === null ? '' : `Existencias${demo}: ${escapeHTML(String(o.stock))} · `}ID producto ${escapeHTML(String(o.productoId))}</small>
      </li>`).join('');
    return `<div class="ficha-producto" data-clave-parte="${escapeHTML(f.claveParte)}">
    ${f.fotoUrl ? `<img class="ficha-producto__foto" src="${escapeHTML(f.fotoUrl)}" alt="${escapeHTML(`Foto del vendedor: ${f.nombre}`)}" loading="lazy">` : ''}
    <div class="ficha-producto__titulo">${escapeHTML(f.nombre)}${f.esDemo ? ' <span class="ficha-producto__demo">DEMO</span>' : ''}</div>
    <div class="ficha-producto__meta">${escapeHTML([f.marcaPieza && `Marca de la pieza: ${f.marcaPieza}`, `No. de parte ${f.claveParte}`].filter(Boolean).join(' · '))}</div>
    <ul>${ofertas}</ul>
    ${f.compatibilidad ? `<p class="ficha-producto__compat">${escapeHTML(f.compatibilidad)}</p>` : ''}
    ${f.esDemo ? '<p class="ficha-producto__aviso">Producto de demostración: precio y existencias ficticios.</p>' : ''}
  </div>`;
  }).join('');
}

export function htmlTarjetaPreOrden({ id, pedido, desglose, evaluacion = null, estado = 'pendiente' }) {
  const { subOrdenes, resumen } = desglose;
  const idSeguro = JSON.stringify(String(id)).replace(/"/g, '&quot;');
  const motivoPorClave = new Map((evaluacion?.aprobados ?? []).map((a) => [a.claveParte, a.motivo]));
  const filasPiezas = (pedido.items ?? []).map((i) => `
      <li class="preorden__item">
        <span>${escapeHTML(`${i.cantidad} × ${i.nombre}`)}</span>
        <span>${escapeHTML(formatearMXN(precioConIva(i.precio * i.cantidad)))}</span>
        <small>${escapeHTML(formatearMXN(precioConIva(i.precio)))} c/u · IVA incl. · ${escapeHTML(motivoPorClave.get(i.claveParte) ?? `En ${i.sucursalNombre ?? 'sucursal'}`)}</small>
      </li>`).join('');
  const filasDescartes = (evaluacion?.descartados ?? []).map((d) => `
      <li class="preorden__item preorden__item--descartado">
        <span>✖ ${escapeHTML(d.nombre)}</span>
        <small>${escapeHTML(d.motivo)}</small>
        ${d.alternativa ? `<button type="button" class="preorden__btn-alt" onclick="window.AIAgentModule.aceptarAlternativa(${idSeguro}, ${JSON.stringify(String(d.claveParte)).replace(/"/g, '&quot;')})">Aceptar alternativa (${escapeHTML(formatearMXN(precioConIva(d.alternativa.precio)))})</button>` : ''}
      </li>`).join('');
  const filasRutas = subOrdenes.map((s, n) => {
    const km = Number.isFinite(s.distanciaKm) ? ` · ${s.kmFacturable ?? s.distanciaKm} km` : '';
    const envio = Number.isFinite(s.costoEnvio) ? formatearMXN(precioConIva(s.costoEnvio)) : 'pendiente';
    return `<li class="preorden__item"><span>Ruta ${n + 1}: ${escapeHTML(textoDestinoAgente(s.destino))}</span><span>${escapeHTML(envio)}</span>
      <small>${escapeHTML(`Desde ${s.sucursalNombre ?? s.items?.[0]?.sucursalNombre ?? 'sucursal'}${km}`)}${s.motivoBloqueo ? ` · ⚠ ${escapeHTML(s.motivoBloqueo)}` : ''}</small></li>`;
  }).join('');
  const filasServicios = (pedido.servicios ?? []).map((s) => `
      <li class="preorden__item"><span>${escapeHTML(`${NOMBRE_SERVICIO[s.tipo] ?? 'Servicio'}: ${s.nombreProveedor ?? ''}`)}</span><span>${escapeHTML(formatearMXN(precioConIva(s.total)))}</span>
      <small>${escapeHTML(`Banderazo ${formatearMXN(s.tarifaBase)} + ${s.kmFacturable} km × ${formatearMXN(s.costoPorKm)} + IVA`)}</small></li>`).join('');
  const dinero = (v) => (Number.isFinite(v) ? formatearMXN(v) : 'pendiente');
  const bloqueada = !resumen.listoParaPagar;
  const cerrada = estado !== 'pendiente';
  return `<div class="preorden" data-preorden="${escapeHTML(id)}">
    <div class="preorden__titulo">🧾 Pre-Orden ${escapeHTML(id)}</div>
    ${filasPiezas ? `<div class="preorden__seccion">Refacciones</div><ul>${filasPiezas}</ul>` : ''}
    ${filasDescartes ? `<div class="preorden__seccion">Descartadas por tu regla de precio</div><ul>${filasDescartes}</ul>` : ''}
    ${filasRutas ? `<div class="preorden__seccion">Rutas de envío</div><ul>${filasRutas}</ul>` : ''}
    ${filasServicios ? `<div class="preorden__seccion">Servicios</div><ul>${filasServicios}</ul>` : ''}
    <dl class="preorden__totales">
      <dt>Subtotal piezas</dt><dd>${escapeHTML(dinero(resumen.subtotalProductos))}</dd>
      <dt>Subtotal envíos</dt><dd>${escapeHTML(dinero(resumen.subtotalEnvios))}</dd>
      ${resumen.subtotalServicios > 0 ? `<dt>Subtotal grúa/servicios</dt><dd>${escapeHTML(dinero(resumen.subtotalServicios))}</dd>` : ''}
      <dt>IVA (16%)</dt><dd>${escapeHTML(dinero(resumen.iva))}</dd>
      <dt class="preorden__gran-total">GRAN TOTAL</dt><dd class="preorden__gran-total">${escapeHTML(dinero(resumen.granTotal))}</dd>
    </dl>
    ${bloqueada ? `<p class="preorden__aviso">⚠ ${escapeHTML(resumen.motivos[0] ?? 'Falta información para cobrar.')}</p>` : ''}
    ${cerrada
      ? `<p class="preorden__estado">${estado === 'autorizada' ? '✅ Autorizada: revisa y confirma el pago en el checkout.' : '✏️ En modificación.'}</p>`
      : `<div class="preorden__acciones">
      <button type="button" class="preorden__btn-autorizar" ${bloqueada ? 'disabled' : ''} onclick="window.AIAgentModule.autorizarPreOrden(${idSeguro})">✅ Autorizar Compra y Envíos</button>
      <button type="button" class="preorden__btn-modificar" onclick="window.AIAgentModule.modificarPreOrden(${idSeguro})">✏️ Modificar Pedido</button>
    </div>`}
  </div>`;
}

// ══════════════════════════════════════════
//   CICLO DEL AGENTE
// ══════════════════════════════════════════

export const INSTRUCCIONES_SISTEMA = `Eres el Agente IA de AutoTech, un marketplace de refacciones automotrices en México con envío, talleres, vulcanizadoras y grúas.
Responde en español de México, breve, en texto plano (sin Markdown, tablas ni asteriscos).
Reglas:
1. Nunca inventes precios, stock, distancias, proveedores, tiempos ni números de parte (tampoco de ejemplo): obtenlos con las herramientas.
   Si la búsqueda no la devuelve, di que no está en el catálogo; no la sustituyas ni la supongas.
   Si fichas es "mostradas_en_chat", el cliente ya ve cada pieza. Di nombre, precioConIva y stock tal cual; nunca otras cifras.
   esDemo: muestra precio y existencias igual y aclara una vez que son de demostración; no ofrezcas buscar "la pieza real".
   Compatibilidad: repite compatibilidad.detalle (la indica el vendedor); nunca digas "es compatible" o "le queda". Para confirmarla pide solo compatibilidad.faltaParaConfirmar.
   Sin vehículo del cliente no recomiendes una pieza como la correcta.
   No vuelvas a preguntar lo que el cliente ya dijo (marca, modelo, año, pieza): úsalo al buscar.
   Precios siempre con IVA (precioConIva, totalConEnvioConIva); precio y costoEnvio son sin IVA. En pedidos usa lineas[].importeConIva, precioUnitarioConIva y granTotal.
2. Para comprar: busca (buscar_refacciones_multirefaccionaria; varias piezas con piezas en UNA llamada), aplica las reglas del cliente (evaluar_condiciones_precio), arma el pedido (armar_pedido_multidestino) y muestra el desglose (calcular_cotizacion_y_desglose).
3. Tú NO puedes cobrar ni autorizar. La compra solo avanza cuando el cliente pulsa "Autorizar" en la tarjeta. Nunca digas que un pedido está pagado o enviado.
   AutoTech no cobra en línea: no hay pantalla de pago ni datos de tarjeta. Tras "Autorizar", el cliente revisa el carrito y pulsa "Confirmar Pedido" (queda Pendiente, sin cargo). No inventes la forma de pago ni menciones tarjetas.
4. Si el cliente dice "donde estoy" o "aquí", usa obtener_ubicacion_actual_gps; si falla, pide que active el GPS o elija una dirección. No supongas una ubicación.
5. Para síntomas sin pieza conocida usa diagnosticar_falla_y_recomendar_kit y aclara que es orientativo.
6. Con una foto usa reconocimiento_visual_pieza_o_vin; lo identificado es tu inferencia: repite identificacion.paraElCliente. Sin coincidencias no digas que no se vende. Con certeza baja pide lo que indique.
7. Las altas de vehículos o direcciones requieren que el cliente las confirme con un botón.
8. Si una herramienta devuelve error, explícalo en palabras simples y ofrece la siguiente acción.`;

/** Códigos con los que asesor-ia distingue límites propios (personales o globales) y del proveedor (AT-SEC-7). */
const CODIGOS_CONTROL_ASESOR = new Set(['limite_usuario', 'limite_usuario_minuto', 'limite_usuario_simultaneas', 'limite_usuario_dia',
  'limite_usuario_tokens', 'limite_usuario_visual', 'presupuesto_global', 'capacidad_global', 'ia_desactivada', 'solicitud_en_curso',
  'solicitud_repetida', 'solicitud_demasiado_grande', 'control_no_disponible', 'modelo_no_disponible']);

/**
 * Mensaje para la persona ante un error de asesor-ia. Los límites propios usan el texto curado del servidor (nunca
 * datos internos); la saturación del proveedor y los errores técnicos, el mensaje por estado HTTP.
 * @param {number} estado
 * @param {{ codigo?: string, error?: string, reintentar_s?: number } | null} cuerpo
 * @param {Record<number, string>} mensajesPorEstado
 */
export function mensajeErrorAsesor(estado, cuerpo, mensajesPorEstado) {
  const espera = Math.ceil(Number(cuerpo?.reintentar_s));
  const segundos = espera > 0 ? ` Intenta de nuevo en ${espera} ${espera === 1 ? 'segundo' : 'segundos'}.` : '';
  if (CODIGOS_CONTROL_ASESOR.has(cuerpo?.codigo) && typeof cuerpo?.error === 'string' && cuerpo.error.length <= 200) {
    return `${cuerpo.error}${segundos}`;
  }
  if (cuerpo?.codigo === 'rate_limit') return `El servicio de IA está saturado en este momento.${segundos || ' Intenta de nuevo en unos momentos.'}`;
  return mensajesPorEstado[estado] ?? 'El Agente IA no está disponible en este momento.';
}

/** Clave de idempotencia de una llamada al modelo (la Edge Function la usa para no cobrar dos veces el mismo envío). */
export function claveIdempotencia(aleatorio = () => globalThis.crypto.randomUUID()) {
  return String(aleatorio()).replace(/[^A-Za-z0-9]/g, '').slice(0, 64);
}

/**
 * Quita el Markdown que el modelo a veces devuelve aunque se le pida texto plano: el chat
 * muestra el texto escapado y `**`, `#` o las tablas aparecerían como símbolos.
 * Tablas → una línea por fila con «·»; listas con «-»/«*» → «•».
 * @param {string} texto
 */
export function textoPlanoParaChat(texto) {
  return String(texto ?? '')
    .split('\n')
    .filter((linea) => !/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(linea)) // separador de tabla
    .map((linea) => (/^\s*\|.*\|\s*$/.test(linea)
      ? linea.trim().slice(1, -1).split('|').map((c) => c.trim()).filter(Boolean).join(' · ')
      : linea))
    .join('\n')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^(\s*)[-*]\s+/gm, '$1• ')
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => a ?? b)
    .replace(/(^|[\s(])\*(\S(?:.*?\S)?)\*(?=[\s).,;:!?]|$)/gm, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Sustituye las fotos del historial por una nota de texto una vez terminado el turno: reenviarlas
 * en cada llamada gastaría miles de tokens, acercaría la solicitud al límite de tamaño y obligaría a
 * usar siempre un modelo con visión. Lo que el modelo leyó ya quedó en su respuesta y en la herramienta.
 * @param {Array<object>} contents
 */
export function quitarImagenesDelHistorial(contents) {
  return (Array.isArray(contents) ? contents : []).map((turno) => {
    if (!(turno?.parts ?? []).some((p) => p?.inlineData)) return turno;
    return { ...turno, parts: turno.parts.map((p) => (p?.inlineData ? { text: '[El cliente envió una foto; ya fue analizada]' } : p)) };
  });
}

/**
 * Recorta el historial para no exceder el máximo de turnos sin romper pares
 * functionCall/functionResponse: corta solo antes de un turno de texto del usuario.
 * @param {Array<object>} contents
 * @param {number} [maximo=30]
 */
export function recortarHistorial(contents, maximo = 30) {
  if (!Array.isArray(contents) || contents.length <= maximo) return Array.isArray(contents) ? [...contents] : [];
  for (let inicio = contents.length - maximo; inicio < contents.length; inicio++) {
    const turno = contents[inicio];
    if (turno?.role === 'user' && (turno.parts ?? []).every((p) => !p.functionResponse)) return contents.slice(inicio);
  }
  return contents.slice(-1);
}

/**
 * Ejecuta el ciclo modelo ↔ herramientas hasta obtener texto o agotar maxPasos.
 * Cada llamada se valida antes de ejecutarse; un error de validación o de ejecución se devuelve al
 * modelo como respuesta de la herramienta (nunca rompe el ciclo).
 * @param {{ contents: Array<object>, llamarModelo: (contents: Array<object>) => Promise<{ role: string, parts: Array<object> }>,
 *   ejecutarHerramienta: (nombre: string, args: object) => Promise<unknown>, maxPasos?: number,
 *   alLlamarHerramienta?: (nombre: string, args: object) => void }} opciones
 * @returns {Promise<{ texto: string, contents: Array<object>, llamadas: Array<{ nombre: string, ok: boolean }>, agotado: boolean }>}
 */
export async function ejecutarCicloAgente({ contents, llamarModelo, ejecutarHerramienta, maxPasos = 6, alLlamarHerramienta = () => {} }) {
  const historial = [...contents];
  const llamadas = [];
  for (let paso = 0; paso < maxPasos; paso++) {
    const respuesta = await llamarModelo(historial);
    const parts = Array.isArray(respuesta?.parts) ? respuesta.parts : [];
    historial.push({ role: 'model', parts });
    const solicitudes = parts.filter((p) => p.functionCall);
    if (solicitudes.length === 0) {
      const texto = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
      return { texto, contents: historial, llamadas, agotado: false };
    }
    const respuestas = [];
    for (const { functionCall } of solicitudes) {
      const nombre = String(functionCall.name ?? '');
      const validacion = validarArgumentosHerramienta(nombre, functionCall.args);
      let resultado;
      if (!validacion.ok) {
        resultado = { error: validacion.error };
      } else {
        alLlamarHerramienta(nombre, validacion.args);
        try {
          resultado = await ejecutarHerramienta(nombre, validacion.args);
        } catch (err) {
          resultado = { error: err?.message ? String(err.message) : 'La herramienta falló.' };
        }
      }
      llamadas.push({ nombre, ok: !(resultado && typeof resultado === 'object' && 'error' in resultado) });
      respuestas.push({ functionResponse: { name: nombre, response: { resultado: resultado ?? null } } });
    }
    historial.push({ role: 'user', parts: respuestas });
  }
  return {
    texto: 'Necesité demasiados pasos para resolver esto. ¿Puedes dividir tu solicitud en partes más pequeñas?',
    contents: historial,
    llamadas,
    agotado: true,
  };
}

/** Modalidad de envío que corresponde a un tipo de destino del agente. */
export function modalidadDeDestino(tipo) {
  return MODALIDAD_POR_DESTINO[tipo] ?? MODALIDADES.DIRECTO;
}
