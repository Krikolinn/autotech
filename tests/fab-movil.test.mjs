import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { crearDOMDialogos } from './helpers/dom-dialogos.mjs';
const fuente = readFileSync(new URL('../fab-movil.js', import.meta.url), 'utf8').replace(/^export /gm, '');
test('FAB se oculta con teclado/campos y modales y conserva el estado del asistente', () => {
  const documento = crearDOMDialogos(), fab = documento.createElement('button'), modal = documento.createElement('div');
  let modales = [];
  documento.querySelector = () => fab; documento.querySelectorAll = () => modales;
  const contexto = { getComputedStyle: () => ({ display: 'flex', visibility: 'visible' }) };
  runInNewContext(fuente + '\nglobalThis.actualizar = actualizarFAB;', contexto);
  const actualizar = () => contexto.actualizar(documento);
  actualizar(); assert.equal(fab.classList.contains('ai-fab--oculto'), false);
  for (const tipo of ['input', 'textarea', 'select', 'contenteditable']) {
    documento.activeElement = documento.createElement(tipo); actualizar(); assert.equal(fab.classList.contains('ai-fab--oculto'), true);
  }
  documento.activeElement = fab; actualizar(); assert.equal(fab.classList.contains('ai-fab--oculto'), false);
  modales = [modal]; actualizar(); assert.equal(fab.classList.contains('ai-fab--oculto'), true);
  modal.classList.add('hidden'); actualizar(); assert.equal(fab.classList.contains('ai-fab--oculto'), false);
  documento.documentElement.classList.add('dialogo-abierto'); actualizar(); assert.equal(fab.classList.contains('ai-fab--oculto'), true);
  documento.documentElement.classList.remove('dialogo-abierto'); actualizar(); assert.equal(fab.classList.contains('ai-fab--oculto'), false);
  assert.equal(modal.classList.contains('hidden'), true);
});
