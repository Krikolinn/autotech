/* ============================================
   AUTOTECH PRO — ui-motion.js
   Motor_Movimiento: cierre animado de modales, pila de modales con Escape,
   foco de los diálogos nuevos y contadores animados (Fase 4, tarea 2.2).
   ============================================
   - No importa nada y no toca el DOM al evaluarse: todo ocurre al llamar
     a sus funciones.
   - Las funciones toggle existentes siguen haciendo classList.add/toggle/
     remove('hidden'). Un MutationObserver por modal intercepta la adición
     de `hidden`, la difiere DURACION_CIERRE_MS con la clase `is-closing`
     (animación de salida en styles.css) y descarta sus propias mutaciones
     con takeRecords().
   - Si otra función cambia la visibilidad durante la salida, la animación
     se cancela y se respeta el estado resultante.
   - Con prefers-reduced-motion: reduce todo es instantáneo y los contadores
     muestran directamente su valor final.
   ============================================ */

export const DURACION_CIERRE_MS = 200;

export const MODALES_ANIMADOS = Object.freeze([
  'auth-modal',
  'nuevo-modal',
  'account-modal',
  'checkout-modal',
  'erp-modal',
  'modal-editar-producto',
  'chat-modal',
  'ecosystem-map-modal',
  'resenas-modal',
  'registro-negocio-modal',
]);

/** El carrito anima su propio panel (cart.js): se observa solo para la pila de Escape. */
const ID_CARRITO = 'cart-overlay';

const CLASE_OCULTO = 'hidden';
const CLASE_CERRANDO = 'is-closing';

/**
 * Cierres predeterminados para Escape: cada entrada devuelve la función original
 * de cierre (se resuelve al pulsar Escape, cuando los módulos ya están en window).
 * Los diálogos nuevos registran el suyo con registrarCierreConEscape().
 */
const CIERRES_PREDETERMINADOS = Object.freeze({
  'auth-modal': () => window.AuthModule?.toggleAuthModal,
  'account-modal': () => window.AuthModule?.toggleAccountModal,
  'nuevo-modal': () => window.toggleNuevoModal,
  'checkout-modal': () => window.CartModule?.closeCheckout,
  'erp-modal': () => window.ERPModule?.cerrarModal,
  'modal-editar-producto': () => window.ERPModule?.cerrarModalEdicion,
  'chat-modal': () => window.toggleChat,
  'cart-overlay': () => window.CartModule?.toggleCart,
});

const SELECTOR_ENFOCABLES = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
].join(', ');

// ── ESTADO INTERNO ─────────────────────────

/** id → { id, el, animarCierre, observador, cierre, trampa, disparador } */
const estados = new Map();
/** id → función de cierre que usa Escape. */
const cierres = new Map();
/** Ids de los modales abiertos, del más antiguo al más reciente. */
const pila = [];
/** Animaciones de contador en curso: elemento → { cuadro, terminar }. */
const contadoresActivos = new WeakMap();

let tecladoRegistrado = false;
let consultaMovimiento = null;

// ── MOVIMIENTO REDUCIDO ────────────────────

/** true si el usuario pidió movimiento reducido. */
export function prefiereMovimientoReducido() {
  if (consultaMovimiento === null) {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    consultaMovimiento = window.matchMedia('(prefers-reduced-motion: reduce)');
  }
  return Boolean(consultaMovimiento.matches);
}

// ── UTILIDADES ─────────────────────────────

const hayDOM = () => typeof document !== 'undefined';

function tieneClase(valorClase, clase) {
  return String(valorClase ?? '').split(/\s+/).includes(clase);
}

function apilar(id) {
  desapilar(id);
  pila.push(id);
}

function desapilar(id) {
  const indice = pila.indexOf(id);
  if (indice !== -1) pila.splice(indice, 1);
}

/** Un modal se está cerrando si anima su salida o si su panel lateral ya se desliza fuera. */
function estaCerrandose(el) {
  return el.classList.contains(CLASE_CERRANDO) || el.querySelector(':scope > .slide-out-right') !== null;
}

function estaVisible(el) {
  return el.isConnected && !el.classList.contains(CLASE_OCULTO) && el.getClientRects().length > 0;
}

/** Elementos enfocables y visibles dentro de `contenedor`, en orden de documento. */
function enfocables(contenedor) {
  const candidatos = [...contenedor.querySelectorAll(SELECTOR_ENFOCABLES)].filter((nodo) => (
    nodo.tabIndex >= 0
    && !nodo.hasAttribute('disabled')
    && !nodo.closest('[inert]')
    && nodo.getClientRects().length > 0
    && window.getComputedStyle(nodo).visibility !== 'hidden'
  ));
  // De cada grupo de radios solo entra en el ciclo de Tab el marcado (o el primero si ninguno lo está).
  const radiosPorGrupo = new Map();
  for (const nodo of candidatos) {
    if (nodo instanceof HTMLInputElement && nodo.type === 'radio' && nodo.name) {
      const grupo = radiosPorGrupo.get(nodo.name) ?? [];
      grupo.push(nodo);
      radiosPorGrupo.set(nodo.name, grupo);
    }
  }
  return candidatos.filter((nodo) => {
    if (!(nodo instanceof HTMLInputElement) || nodo.type !== 'radio' || !nodo.name) return true;
    const grupo = radiosPorGrupo.get(nodo.name);
    const marcado = grupo.find((radio) => radio.checked);
    return marcado ? nodo === marcado : nodo === grupo[0];
  });
}

function enfocarContenedor(el) {
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
}

// ── OBSERVADOR DE CIERRE ───────────────────

/**
 * Empieza a observar un modal (idempotente). Devuelve su estado o null si el
 * elemento no existe.
 */
function observarModal(id, { animarCierre }) {
  if (!hayDOM()) return null;
  const clave = String(id);
  const existente = estados.get(clave);
  if (existente && existente.el.isConnected) return existente;
  const el = document.getElementById(clave);
  if (!el) return null;

  const estado = { id: clave, el, animarCierre, observador: null, cierre: null, trampa: false, disparador: null };
  if (existente) {
    existente.observador?.disconnect();
    if (existente.cierre) clearTimeout(existente.cierre.temporizador);
    estado.trampa = existente.trampa;
    estado.disparador = existente.disparador;
  }
  if (typeof MutationObserver === 'function') {
    estado.observador = new MutationObserver((registros) => alCambiarClase(estado, registros));
    estado.observador.observe(el, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  }
  estados.set(clave, estado);
  if (el.classList.contains(CLASE_OCULTO)) desapilar(clave);
  else apilar(clave);
  return estado;
}

/** Reacciona a las mutaciones de `class` hechas por otras funciones (las propias se descartan). */
function alCambiarClase(estado, registros) {
  if (registros.length === 0) return;
  const { el } = estado;

  if (estado.cierre) {
    // Cambio ajeno durante la animación de salida: cancelarla y respetar el estado resultante.
    cancelarCierre(estado);
    if (el.classList.contains(CLASE_OCULTO)) finalizarOculto(estado);
    else apilar(estado.id);
    return;
  }

  const ocultoAntes = tieneClase(registros[0].oldValue, CLASE_OCULTO);
  const ocultoAhora = el.classList.contains(CLASE_OCULTO);
  if (!ocultoAntes && ocultoAhora) {
    if (estado.animarCierre && !prefiereMovimientoReducido()) iniciarCierre(estado);
    else finalizarOculto(estado);
  } else if (ocultoAntes && !ocultoAhora) {
    apilar(estado.id);
  }
}

/** Revierte la ocultación, reproduce la salida y deja el modal oculto al terminar. */
function iniciarCierre(estado) {
  const { el, observador } = estado;
  el.classList.remove(CLASE_OCULTO);
  el.classList.add(CLASE_CERRANDO);
  observador?.takeRecords();
  estado.cierre = { temporizador: setTimeout(() => terminarCierre(estado), DURACION_CIERRE_MS) };
}

function terminarCierre(estado) {
  const { el, observador } = estado;
  estado.cierre = null;
  el.classList.remove(CLASE_CERRANDO);
  el.classList.add(CLASE_OCULTO);
  observador?.takeRecords();
  finalizarOculto(estado);
}

function cancelarCierre(estado) {
  const { el, observador } = estado;
  clearTimeout(estado.cierre.temporizador);
  estado.cierre = null;
  el.classList.remove(CLASE_CERRANDO);
  observador?.takeRecords();
}

/** El modal quedó oculto: sale de la pila y, si es un diálogo nuevo, devuelve el foco. */
function finalizarOculto(estado) {
  desapilar(estado.id);
  if (estado.trampa) devolverFoco(estado);
}

/**
 * Devuelve el foco al disparador del diálogo si sigue en el documento y es
 * visible, y solo si el foco quedó perdido (en <body> o dentro del diálogo
 * oculto); así no se lo quita a otro diálogo que se abrió mientras tanto.
 */
function devolverFoco(estado) {
  const destino = estado.disparador;
  estado.disparador = null;
  if (!(destino instanceof HTMLElement) || !destino.isConnected) return;
  const activo = document.activeElement;
  const focoPerdido = !activo || activo === document.body || activo === document.documentElement || estado.el.contains(activo);
  if (!focoPerdido || destino.getClientRects().length === 0) return;
  destino.focus();
}

// ── TECLADO: ESCAPE Y TAB ──────────────────

/** El modal visible más reciente que no se está cerrando. */
function modalSuperior() {
  for (let i = pila.length - 1; i >= 0; i--) {
    const estado = estados.get(pila[i]);
    if (!estado || !estado.el.isConnected || estado.el.classList.contains(CLASE_OCULTO)) {
      pila.splice(i, 1);
      continue;
    }
    if (!estaCerrandose(estado.el)) return estado;
  }
  return null;
}

function cerrarConEscape(estado) {
  const cerrar = cierres.get(estado.id);
  try {
    if (typeof cerrar === 'function') {
      cerrar();
      return;
    }
  } catch (err) {
    console.error(`[UI] ❌ Error al cerrar #${estado.id} con Escape:`, err);
  }
  if (estado.trampa) cerrarDialogo(estado.id);
  else estado.el.classList.add(CLASE_OCULTO);
}

function manejarEscape(evento) {
  const estado = modalSuperior();
  if (!estado) return;
  evento.preventDefault();
  cerrarConEscape(estado);
}

/** Mantiene Tab y Shift+Tab dentro del diálogo nuevo que esté encima. */
function manejarTab(evento) {
  const estado = modalSuperior();
  if (!estado || !estado.trampa) return;
  const { el } = estado;
  const lista = enfocables(el);
  if (lista.length === 0) {
    evento.preventDefault();
    enfocarContenedor(el);
    return;
  }
  const primero = lista[0];
  const ultimo = lista[lista.length - 1];
  const activo = document.activeElement;
  const dentro = activo instanceof Node && el.contains(activo);
  if (evento.shiftKey) {
    if (!dentro || activo === primero || activo === el) {
      evento.preventDefault();
      ultimo.focus();
    }
  } else if (!dentro || activo === ultimo) {
    evento.preventDefault();
    primero.focus();
  }
}

function manejarTeclado(evento) {
  if (evento.defaultPrevented || evento.isComposing) return;
  if (evento.key === 'Escape' || evento.key === 'Esc') manejarEscape(evento);
  else if (evento.key === 'Tab') manejarTab(evento);
}

function asegurarTeclado() {
  if (tecladoRegistrado || !hayDOM()) return;
  document.addEventListener('keydown', manejarTeclado);
  tecladoRegistrado = true;
}

// ── API PÚBLICA ────────────────────────────

/** Observa cada id existente de la lista y anima su cierre; registra Escape global. Idempotente. */
export function inicializarTransicionesModales(ids = MODALES_ANIMADOS) {
  if (!hayDOM()) return;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => inicializarTransicionesModales(ids), { once: true });
    return;
  }
  for (const id of ids) observarModal(id, { animarCierre: true });
  observarModal(ID_CARRITO, { animarCierre: false });
  for (const [id, obtenerCierre] of Object.entries(CIERRES_PREDETERMINADOS)) {
    if (cierres.has(id)) continue;
    registrarCierreConEscape(id, () => {
      const cerrar = obtenerCierre();
      if (typeof cerrar === 'function') cerrar();
      else document.getElementById(id)?.classList.add(CLASE_OCULTO);
    });
  }
  asegurarTeclado();
}

/** Registra la función de cierre que Escape debe usar para un modal. */
export function registrarCierreConEscape(id, fnCerrar) {
  if (typeof fnCerrar !== 'function') {
    throw new TypeError(`registrarCierreConEscape('${id}'): fnCerrar debe ser una función`);
  }
  const clave = String(id);
  cierres.set(clave, fnCerrar);
  if (hayDOM() && document.readyState !== 'loading') {
    observarModal(clave, { animarCierre: MODALES_ANIMADOS.includes(clave) });
  }
  asegurarTeclado();
}

/** Muestra un Dialogo_Nuevo, guarda el disparador, enfoca el primer control y atrapa Tab. */
export function abrirDialogo(id, { disparador = globalThis.document?.activeElement ?? null } = {}) {
  const estado = observarModal(id, { animarCierre: true });
  if (!estado) {
    console.warn(`[UI] ⚠️  abrirDialogo: no existe #${id}`);
    return false;
  }
  const { el, observador } = estado;
  const disparadorValido = disparador instanceof HTMLElement
    && disparador !== document.body
    && disparador.isConnected
    && !el.contains(disparador);
  if (disparadorValido) estado.disparador = disparador;
  estado.trampa = true;

  if (estado.cierre) cancelarCierre(estado);
  el.classList.remove(CLASE_OCULTO);
  observador?.takeRecords();
  apilar(estado.id);
  asegurarTeclado();

  requestAnimationFrame(() => {
    if (!estaVisible(el) || estaCerrandose(el)) return;
    const activo = document.activeElement;
    if (activo instanceof Node && activo !== el && el.contains(activo)) return;
    const lista = enfocables(el);
    const preferido = el.querySelector('[data-autofocus]');
    const objetivo = preferido && lista.includes(preferido) ? preferido : lista[0];
    if (objetivo) objetivo.focus({ preventScroll: true });
    else enfocarContenedor(el);
  });
  return true;
}

/** Oculta un Dialogo_Nuevo (el observador anima) y devuelve el foco al disparador. */
export function cerrarDialogo(id) {
  const estado = observarModal(id, { animarCierre: true });
  if (!estado) return false;
  const { el } = estado;
  if (estado.cierre || el.classList.contains(CLASE_OCULTO)) return true;
  el.classList.add(CLASE_OCULTO);
  // Sin MutationObserver no hay animación: se cierra en el acto.
  if (!estado.observador) finalizarOculto(estado);
  return true;
}

/** Anima un número de 0 a valorFinal (easeOutCubic); escribe el valor final en `#${el.id}-sr` al iniciar. */
export function animarContador(el, valorFinal, { duracionMs = 1200, formato = (n) => n.toLocaleString('es-MX') } = {}) {
  if (!el || !hayDOM()) return Promise.resolve();
  const numero = Number(valorFinal);
  const objetivo = Number.isFinite(numero) ? numero : 0;
  const decimales = Number.isInteger(objetivo) ? 0 : 2;
  const redondear = (valor) => Number(valor.toFixed(decimales));

  contadoresActivos.get(el)?.terminar();

  const lector = el.id ? document.getElementById(`${el.id}-sr`) : null;
  if (lector) {
    lector.textContent = formato(objetivo);
    el.setAttribute('aria-hidden', 'true');
  }

  const duracion = Number(duracionMs);
  if (prefiereMovimientoReducido() || !Number.isFinite(duracion) || duracion <= 0 || objetivo === 0) {
    el.textContent = formato(objetivo);
    return Promise.resolve();
  }

  return new Promise((resolver) => {
    const animacion = { cuadro: 0, terminar: null };
    animacion.terminar = () => {
      cancelAnimationFrame(animacion.cuadro);
      if (contadoresActivos.get(el) === animacion) contadoresActivos.delete(el);
      resolver();
    };
    contadoresActivos.set(el, animacion);

    let inicio = null;
    const paso = (ahora) => {
      if (inicio === null) inicio = ahora;
      const progreso = Math.min(1, (ahora - inicio) / duracion);
      const suavizado = 1 - (1 - progreso) ** 3;
      if (progreso < 1) {
        el.textContent = formato(redondear(objetivo * suavizado));
        animacion.cuadro = requestAnimationFrame(paso);
        return;
      }
      el.textContent = formato(objetivo);
      animacion.terminar();
    };
    el.textContent = formato(0);
    animacion.cuadro = requestAnimationFrame(paso);
  });
}
