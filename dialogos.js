// Diálogos de interfaz: una sola instancia, sin interpretar HTML recibido.
let cola = Promise.resolve();
let secuencia = 0;
const operaciones = new Set();

export async function conDisparador(clave, tarea, boton = null) {
  if (operaciones.has(clave)) return;
  operaciones.add(clave);
  const control = boton && 'disabled' in boton ? boton : null;
  const anterior = control?.disabled;
  const ocupado = control?.getAttribute('aria-busy');
  if (control) { control.disabled = true; control.setAttribute('aria-busy', 'true'); }
  try { return await tarea(); }
  finally {
    operaciones.delete(clave);
    if (control) {
      control.disabled = anterior;
      if (ocupado === null) control.removeAttribute('aria-busy');
      else control.setAttribute('aria-busy', ocupado);
      if (control.isConnected && !control.disabled) control.focus();
    }
  }
}

export function validarTexto(valor, opciones) {
  const texto = valor.trim();
  if (opciones.obligatorio && !texto) return 'Este campo es obligatorio.';
  if (valor.length > (opciones.maximo ?? 200)) return `Escribe como máximo ${opciones.maximo ?? 200} caracteres.`;
  if (texto && opciones.tipo === 'number') {
    const numero = Number(texto);
    if (!Number.isFinite(numero)) return 'Ingresa un número válido.';
    if (opciones.min !== undefined && numero < opciones.min || opciones.max !== undefined && numero > opciones.max)
      return `Ingresa un número entre ${opciones.min ?? '−∞'} y ${opciones.max ?? '∞'}.`;
  }
  const resultado = opciones.validar?.(valor);
  return typeof resultado === 'string' ? resultado : resultado === false ? 'Revisa el valor ingresado.' : '';
}

function encolar(opciones, texto) {
  const disparador = document.activeElement;
  const siguiente = cola.then(() => mostrar(opciones, texto, disparador));
  cola = siguiente.catch(() => {});
  return siguiente;
}
export function confirmar(opciones) { return encolar(opciones, false); }
export function solicitarTexto(opciones) { return encolar(opciones, true); }

function mostrar(opciones, texto, disparador) {
  return new Promise(resolve => {
    const id = `dialogo-propio-${++secuencia}`;
    const crear = (tag, clase, contenido) => {
      const nodo = document.createElement(tag);
      if (clase) nodo.className = clase;
      if (contenido !== undefined) nodo.textContent = contenido;
      return nodo;
    };
    const fondo = crear('div', 'dialogos-fondo');
    const panel = crear('form', 'glass dialogos-panel');
    panel.noValidate = true;
    panel.setAttribute('role', texto ? 'dialog' : 'alertdialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', `${id}-titulo`);
    panel.setAttribute('aria-describedby', `${id}-descripcion`);
    const titulo = crear('h2', 'text-xl font-bold', opciones.titulo ?? 'Confirmar acción');
    titulo.id = `${id}-titulo`;
    const descripcion = crear('p', 'text-zinc-200', opciones.mensaje ?? opciones.ayuda ?? 'Ingresa el valor solicitado.');
    descripcion.id = `${id}-descripcion`;
    panel.append(titulo, descripcion);
    let campo;
    const error = crear('p', 'dialogos-error');
    error.id = `${id}-error`;
    error.setAttribute('aria-live', 'polite');
    if (texto) {
      const etiqueta = crear('label', '', opciones.etiqueta ?? 'Texto');
      campo = crear('input', 'search-input');
      campo.id = `${id}-campo`;
      etiqueta.htmlFor = campo.id;
      campo.type = opciones.tipo === 'number' ? 'number' : 'text';
      campo.value = opciones.valor ?? '';
      if (Number.isFinite(opciones.maximo ?? 200)) campo.maxLength = opciones.maximo ?? 200;
      campo.required = !!opciones.obligatorio;
      if (opciones.min !== undefined) campo.min = opciones.min;
      if (opciones.max !== undefined) campo.max = opciones.max;
      if (campo.type === 'number') { campo.step = 'any'; campo.inputMode = 'decimal'; }
      campo.setAttribute('aria-describedby', `${descripcion.id} ${error.id}`);
      panel.append(etiqueta, campo, error);
    }
    const acciones = crear('div', 'dialogos-acciones');
    const cancelar = crear('button', 'btn-secondary rounded-xl', opciones.cancelar ?? 'Cancelar');
    cancelar.type = 'button';
    const aceptar = crear('button', 'btn-primary rounded-xl', opciones.aceptar ?? (texto ? 'Guardar' : 'Confirmar'));
    aceptar.type = 'submit';
    acciones.append(cancelar, aceptar);
    panel.append(acciones);
    fondo.append(panel);
    const scroll = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.body.append(fondo);
    document.documentElement.classList.add('dialogo-abierto');
    let resuelto = false;
    const cerrar = valor => {
      if (resuelto) return;
      resuelto = true;
      document.removeEventListener('keydown', teclado, true);
      document.removeEventListener('focusin', enfocar, true);
      fondo.remove();
      document.body.style.overflow = scroll;
      document.documentElement.classList.remove('dialogo-abierto');
      if (disparador?.isConnected && !disparador.disabled) disparador.focus();
      resolve(valor);
    };
    const seguro = campo ?? (opciones.peligro ? cancelar : aceptar);
    const enfocar = evento => { if (!panel.contains(evento.target)) seguro.focus(); };
    const teclado = evento => {
      if (evento.key === 'Escape') { evento.preventDefault(); evento.stopImmediatePropagation(); cerrar(texto ? null : false); }
      if (evento.key === 'Tab') {
        const controles = campo ? [campo, cancelar, aceptar] : [cancelar, aceptar];
        const indice = controles.indexOf(document.activeElement);
        evento.preventDefault();
        controles[(indice + (evento.shiftKey ? -1 : 1) + controles.length) % controles.length].focus();
      }
    };
    document.addEventListener('keydown', teclado, true);
    document.addEventListener('focusin', enfocar, true);
    cancelar.addEventListener('click', () => cerrar(texto ? null : false));
    fondo.addEventListener('click', evento => { if (evento.target === fondo && !opciones.peligro) cerrar(texto ? null : false); });
    panel.addEventListener('submit', evento => {
      evento.preventDefault();
      if (texto) {
        const mensaje = campo.validity?.badInput ? 'Ingresa un número válido.' : validarTexto(campo.value, opciones);
        error.textContent = mensaje;
        campo.setAttribute('aria-invalid', mensaje ? 'true' : 'false');
        if (mensaje) { campo.focus(); return; }
      }
      cerrar(texto ? campo.value : true);
    });
    seguro.focus();
  });
}
