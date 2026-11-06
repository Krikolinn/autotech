// Oculta únicamente el disparador; el asistente conserva su estado.
export function actualizarFAB(documento = document) {
  const campo = documento.activeElement?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
  const modal = [...documento.querySelectorAll('[aria-modal="true"], .modal-backdrop, .offcanvas-overlay')]
    .some(nodo => !nodo.hidden && !nodo.classList.contains('hidden') && getComputedStyle(nodo).display !== 'none' && getComputedStyle(nodo).visibility !== 'hidden');
  const oculto = !!campo || modal || documento.documentElement.classList.contains('dialogo-abierto');
  const fab = documento.querySelector('.ai-fab');
  if (fab && fab.classList.contains('ai-fab--oculto') !== oculto) fab.classList.toggle('ai-fab--oculto', oculto);
}
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', () => actualizarFAB());
  document.addEventListener('focusout', () => queueMicrotask(() => actualizarFAB()));
  // Un recálculo por cuadro: el observador ve todo el documento y las mutaciones llegan en ráfagas.
  let pendiente = false;
  const programar = () => {
    if (pendiente) return;
    pendiente = true;
    requestAnimationFrame(() => { pendiente = false; actualizarFAB(); });
  };
  new MutationObserver(programar).observe(document.documentElement, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'style', 'aria-modal'],
  });
  actualizarFAB();
}
