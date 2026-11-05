/* ============================================
   AUTOTECH PRO — auth-core.js
   Reglas puras de autenticación (sin DOM ni red): retorno de enlaces de
   Supabase Auth, validación de contraseña nueva y mensajes de error.
   ============================================ */

/** Longitud mínima de una contraseña nueva. Supabase Auth debe exigir lo mismo en su panel. */
export const LONGITUD_MINIMA_CONTRASENA = 8;

/** Expresión de correo deliberadamente simple: la validación real la hace Supabase Auth. */
const PATRON_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Quita la clave interna de entrega solo al presentar la dirección del pedido. */
export function direccionPedidoVisible(direccion) {
  return String(direccion ?? '').replace(/^\[[a-z_]+\]\s*/, '');
}

/**
 * Lee el fragmento (#…) con el que Supabase Auth regresa a la app tras un enlace de correo.
 * Debe leerse ANTES de crear el cliente de Supabase, que consume y limpia el fragmento.
 * - `#access_token=…&type=recovery` → { tipo: 'recuperacion' }
 * - `#error=…&error_code=otp_expired&error_description=…` → { tipo: 'error', codigo, mensaje }
 * - cualquier otro → { tipo: null }
 * @param {string} hash location.hash
 * @returns {{ tipo: 'recuperacion' | 'error' | null, codigo?: string, mensaje?: string }}
 */
export function leerRetornoAuth(hash) {
  const texto = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
  if (!texto) return { tipo: null };
  let parametros;
  try {
    parametros = new URLSearchParams(texto);
  } catch {
    return { tipo: null };
  }
  if (parametros.get('error') || parametros.get('error_code')) {
    const codigo = parametros.get('error_code') || parametros.get('error') || 'desconocido';
    return { tipo: 'error', codigo, mensaje: mensajeErrorEnlace(codigo) };
  }
  if (parametros.get('type') === 'recovery' && parametros.get('access_token')) return { tipo: 'recuperacion' };
  return { tipo: null };
}

/** Mensaje para la persona según el error con el que regresa un enlace de Auth. */
function mensajeErrorEnlace(codigo) {
  if (codigo === 'otp_expired') return 'El enlace ya expiró o ya se usó. Solicita uno nuevo desde «¿Olvidaste tu contraseña?».';
  if (codigo === 'access_denied') return 'El enlace no es válido. Solicita uno nuevo desde «¿Olvidaste tu contraseña?».';
  return 'No pudimos validar el enlace. Solicita uno nuevo desde «¿Olvidaste tu contraseña?».';
}

/**
 * Valida el correo de «Olvidé mi contraseña».
 * @param {unknown} correo
 * @returns {string | null} Mensaje de error o null si es válido.
 */
export function validarCorreo(correo) {
  const texto = typeof correo === 'string' ? correo.trim() : '';
  if (!texto) return 'Escribe el correo de tu cuenta.';
  if (!PATRON_CORREO.test(texto) || texto.length > 254) return 'Ese correo no parece válido.';
  return null;
}

/**
 * Valida la contraseña nueva y su confirmación. No recorta espacios: forman parte de la contraseña.
 * @param {unknown} nueva
 * @param {unknown} confirmacion
 * @returns {string | null} Mensaje de error o null si es válida.
 */
export function validarNuevaContrasena(nueva, confirmacion) {
  if (typeof nueva !== 'string' || nueva.length === 0) return 'Escribe tu nueva contraseña.';
  if (nueva.length < LONGITUD_MINIMA_CONTRASENA) return `La contraseña debe tener al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres.`;
  if (nueva.length > 72) return 'La contraseña no puede tener más de 72 caracteres.';
  if (nueva.trim().length === 0) return 'La contraseña no puede ser solo espacios.';
  if (nueva !== confirmacion) return 'Las contraseñas no coinciden.';
  return null;
}

/**
 * Traduce un error de supabase.auth a un mensaje comprensible, sin texto técnico ni datos que
 * revelen si un correo tiene cuenta.
 * @param {unknown} error AuthError de supabase-js u otro.
 * @returns {string}
 */
export function mensajeErrorAuth(error) {
  const codigo = error && typeof error === 'object' ? String(error.code ?? '') : '';
  const mensaje = error && typeof error === 'object' ? String(error.message ?? '') : String(error ?? '');
  const estado = error && typeof error === 'object' ? Number(error.status) : NaN;
  if (codigo === 'invalid_credentials' || /invalid login credentials/i.test(mensaje)) return 'Correo o contraseña incorrectos.';
  if (codigo === 'email_not_confirmed' || /email not confirmed/i.test(mensaje)) return 'Confirma tu correo con el enlace que te enviamos antes de entrar.';
  if (codigo === 'same_password' || /should be different/i.test(mensaje)) return 'La nueva contraseña debe ser distinta de la anterior.';
  if (codigo === 'weak_password' || /password should be|weak/i.test(mensaje)) return 'Esa contraseña es demasiado débil o aparece en filtraciones conocidas. Elige otra.';
  if (codigo === 'over_email_send_rate_limit' || codigo === 'over_request_rate_limit' || estado === 429) {
    return 'Hiciste demasiados intentos. Espera unos minutos y vuelve a intentarlo.';
  }
  if (error && typeof error === 'object' && (error.name === 'AuthSessionMissingError' || /session missing/i.test(mensaje))) {
    return 'Tu enlace de recuperación expiró. Solicita uno nuevo desde «¿Olvidaste tu contraseña?».';
  }
  if (error instanceof TypeError || /failed to fetch|network/i.test(mensaje)) return 'No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.';
  return 'No pudimos completar la operación. Inténtalo de nuevo en unos momentos.';
}
