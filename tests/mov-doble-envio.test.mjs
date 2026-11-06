import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { conDisparador } from '../dialogos.js';
import { crearDOMDialogos, abrirTurno } from './helpers/dom-dialogos.mjs';
const leer = n => readFileSync(new URL('../' + n, import.meta.url), 'utf8');
function diferida() { let resolver; return { promesa: new Promise(r => { resolver = r; }), resolver: v => resolver(v) }; }
test('ERP: doble cambio de estado abre un diálogo y envía una RPC; liberar al terminar', async () => {
  const fuente = leer('inventory-excel.js').split('export async function cambiarEstadoSubordenERP')[1].split('export async function confirmarEntregaERP')[0];
  const documento = crearDOMDialogos(), dialogo = diferida(), rpc = diferida(); let dialogos = 0, llamadas = 0;
  const contexto = { document: documento, currentUser: { id: 'u' }, escriturasERP: 0, conDisparador,
    confirmar: () => { dialogos++; return dialogo.promesa; }, guardarAccionSubordenERP: () => { llamadas++; return rpc.promesa; } };
  runInNewContext('async function cambiarEstadoSubordenERP' + fuente + '\nglobalThis.accion = cambiarEstadoSubordenERP;', contexto);
  const primera = contexto.accion(1, 'En ruta');
  await contexto.accion(1, 'En ruta'); assert.equal(dialogos, 1); assert.equal(llamadas, 0);
  assert.equal(documento.activeElement.disabled, true); assert.equal(documento.activeElement.getAttribute('aria-busy'), 'true');
  dialogo.resolver(true); await abrirTurno(); await contexto.accion(1, 'En ruta'); assert.equal(llamadas, 1);
  assert.equal(documento.activeElement.disabled, true); rpc.resolver(); await primera; assert.equal(documento.activeElement.disabled, false);
});
test('auxilio: aceptar oferta bloquea desde el diálogo hasta la RPC', async () => {
  const s = leer('servicios-solicitud.js');
  const ejecutar = s.slice(s.indexOf('async function ejecutar('), s.indexOf('function hayPeligro('));
  const accion = s.slice(s.indexOf('async function accionCliente('), s.indexOf('async function formularioProveedor('));
  const documento = crearDOMDialogos(), boton = documento.activeElement, selector = { disabled: false };
  boton.dataset = { accion: 'aceptar', id: '42' };
  const dialogo = diferida(), escritura = diferida(); let dialogos = 0, llamadas = 0;
  const contexto = { ocupado: false, noActivado: false, operacion: 0, versionSesion: 0, el: () => selector,
    confirmar: () => { dialogos++; return dialogo.promesa; }, rpc: () => { llamadas++; return escritura.promesa; },
    actualizarMisSolicitudes: async () => {}, actualizarSeguridad() {}, fallo(e) { throw e; } };
  runInNewContext(ejecutar + accion + '\nglobalThis.hacer = b => ejecutar(() => accionCliente(b), "resultado", b);', contexto);
  const primera = contexto.hacer(boton); await contexto.hacer(boton);
  assert.equal(dialogos, 1); assert.equal(llamadas, 0); assert.equal(boton.disabled, true); assert.equal(boton.getAttribute('aria-busy'), 'true');
  dialogo.resolver(true); await abrirTurno(); await contexto.hacer(boton); assert.equal(llamadas, 1); assert.equal(boton.disabled, true);
  escritura.resolver(); await primera; assert.equal(boton.disabled, false); assert.equal(boton.getAttribute('aria-busy'), null);
});
