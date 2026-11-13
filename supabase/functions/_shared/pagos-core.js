// Adaptador exclusivamente de prueba. No contiene transporte ni confirma dinero.
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
const texto = v => typeof v === 'string' && v.trim().length > 0;
export async function verificarWebhook({ cuerpo, firma, secreto } = {}) {
  if (typeof cuerpo !== 'string' || !texto(secreto) || typeof firma !== 'string' || !/^[a-f0-9]{64}$/i.test(firma)) return false;
  const key = await globalThis.crypto.subtle.importKey('raw', encoder.encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const esperado = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(cuerpo)));
  // Compara siempre los 32 bytes, sin salida anticipada por diferencias.
  let diferencia = 0;
  for (let i = 0; i < esperado.length; i++) diferencia |= esperado[i] ^ Number.parseInt(firma.slice(i * 2, i * 2 + 2), 16);
  return diferencia === 0;
}
export function interpretarEvento(cuerpo) {
  const evento = typeof cuerpo === 'string' ? JSON.parse(cuerpo) : cuerpo;
  if (!evento || !texto(evento.idExterno) || !['confirmado', 'fallido'].includes(evento.estado)) throw new TypeError('Evento inválido');
  return { idExterno: evento.idExterno, estado: evento.estado };
}
export function seleccionarProveedorPagos(env = {}, { fetch: transporte } = {}) {
  // Se acepta fetch por contrato; nunca se invoca en este proveedor.
  void transporte;
  const valor = clave => typeof env.get === 'function' ? env.get(clave) : env[clave];
  if (valor('PAGOS_PROVEEDOR') !== 'prueba' || valor('PAGOS_PERMITIR_PRUEBA') !== 'true') return { activo: false, motivo: 'sin_proveedor' };
  const solicitudes = new Map();
  return {
    activo: true,
    async crearReembolso({ idempotencia, importeCentavos, moneda, referencia } = {}) {
      if (!texto(idempotencia) || !Number.isSafeInteger(importeCentavos) || importeCentavos <= 0 || moneda !== 'MXN' || !texto(referencia)) return { estado: 'rechazado', idExterno: null, error: 'solicitud_invalida' };
      const datos = JSON.stringify([importeCentavos, moneda, referencia]);
      if (solicitudes.has(idempotencia) && solicitudes.get(idempotencia) !== datos) return { estado: 'rechazado', idExterno: null, error: 'idempotencia_incompatible' };
      solicitudes.set(idempotencia, datos);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(idempotencia));
      return { estado: 'pendiente', idExterno: `prueba-${hex(digest)}`, error: null };
    },
    verificarWebhook,
    interpretarEvento,
  };
}
