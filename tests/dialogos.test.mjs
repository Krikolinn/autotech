import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { confirmar, solicitarTexto, conDisparador } from '../dialogos.js';
import { crearDOMDialogos, tecla, abrirTurno } from './helpers/dom-dialogos.mjs';

function entorno() {
  globalThis.document = crearDOMDialogos();
  const disparador = document.activeElement;
  const panel = () => document.body.children.at(-1).children[0];
  const botones = () => panel().children.at(-1).children;
  const campo = () => panel().children.find(n => n.tagName === 'input');
  const enviar = () => panel().dispatchEvent(new Event('submit', { cancelable: true }));
  return { disparador, panel, botones, campo, enviar };
}
test('confirmación: aria, foco seguro, Tab, Escape, scroll y devolución del foco', async () => {
  const e = entorno();
  const p = confirmar({ titulo: 'Eliminar', mensaje: '¿Eliminar?', peligro: true }); await abrirTurno();
  assert.equal(e.panel().getAttribute('role'), 'alertdialog');
  assert.equal(e.panel().getAttribute('aria-modal'), 'true');
  assert.equal(e.panel().getAttribute('aria-labelledby'), e.panel().children[0].id);
  assert.equal(e.panel().getAttribute('aria-describedby'), e.panel().children[1].id);
  assert.equal(document.activeElement, e.botones()[0]);
  assert.equal(document.body.style.overflow, 'hidden');
  tecla(document, 'Tab', true); assert.equal(document.activeElement, e.botones()[1]);
  tecla(document, 'Tab'); assert.equal(document.activeElement, e.botones()[0]);
  document.body.children.at(-1).click(); assert.equal(document.body.children.length, 2);
  tecla(document, 'Escape'); assert.equal(await p, false);
  assert.equal(document.activeElement, e.disparador); assert.equal(document.body.style.overflow, '');
});
test('texto: rol, foco inicial, obligatorio, límites numéricos, validación personalizada', async () => {
  const e = entorno();
  const p = solicitarTexto({ titulo: 'Horas', etiqueta: 'Plazo', tipo: 'number', min: 1, max: 72, obligatorio: true, validar: v => v === '2' ? 'Elige otro plazo.' : '' }); await abrirTurno();
  assert.equal(e.panel().getAttribute('role'), 'dialog'); assert.equal(document.activeElement, e.campo());
  for (const valor of ['', '0', '73', 'NaN', '2']) {
    e.campo().value = valor; e.enviar(); assert.equal(e.campo().getAttribute('aria-invalid'), 'true');
    assert.ok(e.panel().children.find(n => n.className === 'dialogos-error').textContent);
  }
  e.campo().value = '1.5'; e.enviar(); assert.equal(await p, '1.5');
  const opcional = solicitarTexto({ titulo: 'Horas', tipo: 'number', min: 1, max: 72 }); await abrirTurno();
  e.enviar(); assert.equal(await opcional, '');
});
test('cola, cancelación con fondo, textos escapados y resolución única', async () => {
  const e = entorno(); let resoluciones = 0;
  const primero = confirmar({ titulo: '<img onerror=ataque()>', mensaje: '<script>ataque()</script>' }).then(v => { resoluciones++; return v; });
  const segundo = solicitarTexto({ etiqueta: 'Motivo', maximo: 3 }); await abrirTurno();
  assert.equal(document.body.children.length, 2);
  assert.equal(e.panel().children[0].textContent, '<img onerror=ataque()>');
  assert.equal(e.panel().children[0].children.length, 0);
  const panel = e.panel(); e.enviar(); panel.dispatchEvent(new Event('submit', { cancelable: true }));
  assert.equal(await primero, true); await abrirTurno(); assert.equal(resoluciones, 1);
  assert.equal(e.panel().getAttribute('role'), 'dialog');
  e.campo().value = 'abcd'; e.enviar(); assert.equal(e.campo().getAttribute('aria-invalid'), 'true');
  document.body.children.at(-1).click(); assert.equal(await segundo, null);
});
test('disparador permanece bloqueado hasta completar la escritura y se restaura incluso con error', async () => {
  const e = entorno(); let liberar; let llamadas = 0;
  const tarea = () => { llamadas++; return new Promise(r => { liberar = r; }); };
  const p = conDisparador('escritura', tarea, e.disparador);
  assert.equal(e.disparador.disabled, true); assert.equal(e.disparador.getAttribute('aria-busy'), 'true');
  await conDisparador('escritura', tarea, e.disparador); assert.equal(llamadas, 1);
  liberar(); await p; assert.equal(e.disparador.disabled, false); assert.equal(e.disparador.getAttribute('aria-busy'), null);
  await assert.rejects(conDisparador('escritura', async () => { throw Error('fallo'); }, e.disparador));
  assert.equal(e.disparador.disabled, false);
});
test('ningún módulo frontend permite diálogos nativos', () => {
  for (const archivo of readdirSync(new URL('..', import.meta.url)).filter(n => n.endsWith('.js'))) {
    assert.doesNotMatch(readFileSync(new URL('../' + archivo, import.meta.url), 'utf8'), /\b(?:confirm|prompt|alert)\s*\(/, archivo);
  }
});
