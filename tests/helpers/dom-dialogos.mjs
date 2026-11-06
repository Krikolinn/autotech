export function crearDOMDialogos() {
  const documento = new EventTarget();
  class Nodo extends EventTarget {
    constructor(tag) {
      super(); this.tagName = tag; this.children = []; this.attrs = new Map(); this.style = {}; this.value = ''; this.disabled = false;
      const clases = new Set();
      this.classList = { add: c => clases.add(c), remove: c => clases.delete(c), contains: c => clases.has(c), toggle(c, si) { if (si) clases.add(c); else clases.delete(c); } };
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.get(k) ?? null; }
    removeAttribute(k) { this.attrs.delete(k); }
    append(...nodos) { for (const n of nodos) { n.parent = this; this.children.push(n); } }
    contains(n) { return n === this || this.children.some(c => c.contains(n)); }
    get isConnected() { return this === documento.body || this === documento.documentElement || !!this.parent?.isConnected; }
    remove() { this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
    focus() { if (!this.disabled) documento.activeElement = this; }
    closest(selector) { return selector.startsWith('input,') && ['input', 'textarea', 'select', 'contenteditable'].includes(this.tagName) ? this : null; }
    click() { this.dispatchEvent(new Event('click')); }
  }
  documento.body = new Nodo('body'); documento.body.style.overflow = '';
  documento.documentElement = new Nodo('html');
  documento.createElement = tag => new Nodo(tag);
  documento.removeEventListener = documento.removeEventListener.bind(documento);
  documento.activeElement = new Nodo('button'); documento.body.append(documento.activeElement);
  return documento;
}
export function tecla(documento, key, shiftKey = false) {
  const evento = new Event('keydown', { cancelable: true }); Object.assign(evento, { key, shiftKey }); documento.dispatchEvent(evento);
}
export const abrirTurno = async () => { await Promise.resolve(); await Promise.resolve(); };
