// ============================================
// AUTOTECH PRO — asesor-ia / consumo.js
// Control comercial del consumo de IA (AT-SEC-7): reserva en PostgreSQL ANTES de llamar al proveedor y cierre con
// el consumo real después (migración 20261205_consumo_ia.sql).
// ============================================
// JavaScript puro (sin Deno.*): index.ts lo usa con fetch real y tests/asesor-ia-consumo.test.mjs con fetch simulado.
// Las RPC se llaman con la clave service_role del servidor; el usuario ya fue autenticado por index.ts.
// Si el control no responde, la solicitud se rechaza (falla cerrada): sin control no hay gasto.
// ============================================

/** Caracteres por token para estimar la reserva: bajo a propósito (el español real ronda 3.5–4), así se sobreestima. */
export const CARACTERES_POR_TOKEN = 3;

/** Clave de idempotencia válida (la misma regla que la tabla ia_reservas). */
export const IDEMPOTENCIA_VALIDA = /^[A-Za-z0-9_-]{8,64}$/;

/** Tokens de texto estimados de la solicitud completa: instrucciones, historial, resultados de herramientas y declaraciones. */
export function estimarTokensTexto({ systemInstruction, contents, tools } = {}) {
  let caracteres = JSON.stringify(tools ?? []).length;
  for (const parte of [...(systemInstruction?.parts ?? []), ...(contents ?? []).flatMap((t) => t?.parts ?? [])]) {
    if (typeof parte?.text === 'string') caracteres += parte.text.length;
    else if (parte?.functionCall) caracteres += JSON.stringify(parte.functionCall).length;
    else if (parte?.functionResponse) caracteres += JSON.stringify(parte.functionResponse).length;
  }
  return Math.ceil(caracteres / CARACTERES_POR_TOKEN);
}

export function contarImagenes({ contents } = {}) {
  return (contents ?? []).reduce((n, t) => n + (t?.parts ?? []).filter((p) => p?.inlineData).length, 0);
}

/**
 * Fallos en los que el proveedor respondió con un rechazo definitivo (o no se le llamó): no consumen tokens.
 * Todo lo demás —timeout, red, 5xx, respuesta ilegible o llamada a herramienta inválida tras un 200— es incierto.
 */
const SIN_CONSUMO = new Set(['rate_limit', 'auth', 'modelo_no_disponible', 'solicitud_rechazada', 'demasiado_grande', 'imagen_no_soportada']);

/** Intentos para ia_finalizar_consumo a partir de las métricas de ejecutarConRespaldo (sin contenido ni claves). */
export function intentosDesdeMetricas(metricas) {
  return metricas.filter((m) => m?.evento === 'asesor_ia.intento').map((m) => ({
    proveedor: m.proveedor,
    modelo: m.modelo,
    resultado: m.ok ? 'ok' : SIN_CONSUMO.has(m.codigo) ? 'sin_consumo' : 'incierto',
    ...(m.ok ? { tokens_entrada: m.tokens_entrada ?? null, tokens_salida: m.tokens_salida ?? null } : {}),
  }));
}

/** Respuesta a la persona por cada rechazo del control: [estado HTTP, mensaje]. Sin datos internos. */
export const RESPUESTA_CONTROL = Object.freeze({
  limite_usuario_minuto: [429, 'Hiciste muchas consultas seguidas. Espera un momento.'],
  limite_usuario_simultaneas: [429, 'Ya tienes una consulta en curso. Espera a que termine.'],
  limite_usuario_dia: [429, 'Alcanzaste tu límite diario de consultas al asesor IA. Vuelve mañana.'],
  limite_usuario_tokens: [429, 'Alcanzaste tu límite diario de consultas al asesor IA. Vuelve mañana.'],
  limite_usuario_visual: [429, 'Alcanzaste tu límite diario de análisis de fotos. Puedes describir la pieza con texto.'],
  presupuesto_global: [503, 'El asesor IA alcanzó su capacidad disponible por hoy. Inténtalo más tarde.'],
  capacidad_global: [503, 'El asesor IA está atendiendo muchas consultas. Inténtalo en unos segundos.'],
  ia_desactivada: [503, 'El asesor IA está en pausa por mantenimiento.'],
  solicitud_en_curso: [409, 'Esta consulta ya se está procesando.'],
  solicitud_repetida: [409, 'Esta consulta ya se procesó. Envía un mensaje nuevo.'],
  solicitud_demasiado_grande: [413, 'La conversación es demasiado larga. Empieza una nueva.'],
  control_no_disponible: [503, 'El asesor IA no está disponible en este momento. Inténtalo más tarde.'],
});

export class ErrorControl extends Error {
  constructor(detalle) {
    super(`control_no_disponible: ${detalle}`);
    this.name = 'ErrorControl';
    this.codigo = 'control_no_disponible';
  }
}

/**
 * Cliente de las RPC de consumo.
 * @param {{ url: string, claveServicio: string, fetch: typeof fetch, timeoutMs?: number }} opciones
 */
export function crearControlConsumo({ url, claveServicio, fetch: fetchFn, timeoutMs = 5000 }) {
  async function rpc(nombre, cuerpo) {
    if (!url || !claveServicio) throw new ErrorControl('sin configuración');
    let respuesta;
    try {
      respuesta = await fetchFn(`${url}/rest/v1/rpc/${nombre}`, {
        method: 'POST',
        headers: { apikey: claveServicio, Authorization: `Bearer ${claveServicio}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ErrorControl('red');
    }
    if (!respuesta.ok) throw new ErrorControl(`HTTP ${respuesta.status}`);
    const datos = await respuesta.json().catch(() => null);
    if (!datos || typeof datos !== 'object') throw new ErrorControl('respuesta');
    return datos;
  }
  return {
    /** @returns {Promise<{ ok: true, reserva: string } | { ok: false, codigo: string, reintentar_s?: number }>} */
    reservar: ({ usuario, idempotencia, candidatos, tokensTexto, imagenes, maxSalida }) => rpc('ia_reservar_consumo', {
      p_usuario: usuario, p_idempotencia: idempotencia,
      p_candidatos: candidatos.map(({ proveedor, modelo }) => ({ proveedor, modelo })),   // nunca la clave del proveedor
      p_tokens_texto: tokensTexto, p_imagenes: imagenes, p_max_salida: maxSalida,
    }),
    /** Un intento más (respaldo tras un intento que pudo consumir); { ok: false, codigo } si no cabe en el presupuesto. */
    ampliar: (reserva, { proveedor, modelo }) => rpc('ia_ampliar_reserva', { p_reserva: reserva, p_proveedor: proveedor, p_modelo: modelo }),
    finalizar: (reserva, intentos) => rpc('ia_finalizar_consumo', { p_reserva: reserva, p_intentos: intentos }),
  };
}
