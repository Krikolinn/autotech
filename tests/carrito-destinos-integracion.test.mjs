/* ============================================
   AUTOTECH PRO — integración catálogo/carrito (tarea 3.8)
   Toda coordenada de esta suite es [coordenadas simuladas].
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const CLAVE_CARRITO = 'autotech_cart_v1';
const CLAVE_TIMESTAMP = 'autotech_cart_timestamp';

function reemplazarGlobal(nombre, valor) {
  const anterior = Object.getOwnPropertyDescriptor(globalThis, nombre);
  Object.defineProperty(globalThis, nombre, { configurable: true, writable: true, value: valor });
  return () => {
    if (anterior) Object.defineProperty(globalThis, nombre, anterior);
    else delete globalThis[nombre];
  };
}

function crearElemento(id) {
  const clases = new Set(['checkout-modal', 'cart-overlay', 'checkout-aviso-pendiente', 'address-form'].includes(id) ? ['hidden'] : []);
  return {
    id,
    dataset: {},
    textContent: '',
    innerHTML: '',
    disabled: false,
    title: '',
    value: '',
    checked: true,
    classList: {
      add(...nombres) { for (const nombre of nombres) clases.add(nombre); },
      remove(...nombres) { for (const nombre of nombres) clases.delete(nombre); },
      contains(nombre) { return clases.has(nombre); },
      toggle(nombre, forzar) {
        const activar = forzar === undefined ? !clases.has(nombre) : Boolean(forzar);
        if (activar) clases.add(nombre); else clases.delete(nombre);
        return activar;
      },
    },
    setAttribute(nombre, valor) { this[nombre] = String(valor); },
    addEventListener() {},
  };
}

async function conCarritoAislado({ items = [], origenInicial = null }, verificar) {
  const temporal = await mkdtemp(join(tmpdir(), 'autotech-carrito-destinos-'));
  const [fuenteCarrito, fuenteNucleo] = await Promise.all([
    readFile(join(RAIZ, 'cart.js'), 'utf8'),
    readFile(join(RAIZ, 'logistics-core.js'), 'utf8'),
  ]);
  const carritoMjs = fuenteCarrito.replace(
    /\.\/(app|auth|logistics-core|logistics-ecosystem)\.js/g,
    './$1.mjs',
  );

  await Promise.all([
    writeFile(join(temporal, 'cart.mjs'), carritoMjs),
    writeFile(join(temporal, 'logistics-core.mjs'), fuenteNucleo),
    writeFile(join(temporal, 'app.mjs'), [
      'export const observaciones = { supabase: 0, toasts: [] };',
      "export const supabaseClient = { from() { observaciones.supabase += 1; throw new Error('Supabase no debe usarse en esta integración'); } };",
      'export function showToast(mensaje, tipo) { observaciones.toasts.push({ mensaje, tipo }); }',
      'export async function getProductById(id) { return { id, stock: 20 }; }',
    ].join('\n')),
    writeFile(join(temporal, 'auth.mjs'), [
      "export let currentUser = { id: 'cliente-prueba' };",
      'export function setButtonLoading(boton, cargando) { if (boton) boton.disabled = cargando; }',
    ].join('\n')),
    writeFile(join(temporal, 'logistics-ecosystem.mjs'), [
      'let origenActual = globalThis.__carritoOrigenActual;',
      'export function __establecerOrigen(origen) { origenActual = origen; globalThis.__carritoOrigenActual = origen; }',
      'export async function obtenerDireccionesVerificadas() { return { ok: true, direcciones: [] }; }',
      'export async function listarDireccionesGuardadas() { return []; }',
      "export function obtenerEstrategiaActiva() { return 'barato'; }",
      'export function obtenerPreferenciaRecoger() { return false; }',
      "export function obtenerModoOrigen() { if (origenActual?.fuente === 'manual') return 'manual'; if (origenActual?.fuente === 'gps') return 'gps'; if (origenActual?.fuente === 'direccion') return `dir:${origenActual.direccionId}`; return 'pendiente'; }",
      'export function obtenerTallerSeleccionado() { return null; }',
      "export async function obtenerCoordenadasCliente() { return origenActual ?? { estado: 'pendiente', fuente: null, etiqueta: 'Ubicación pendiente', motivo: 'ubicacion_pendiente' }; }",
      "export async function obtenerSucursales() { return [{ id: 1, nombre_comercial: 'Sucursal simulada', latitud: 25.67, longitud: -100.31, activa: true }]; }",
    ].join('\n')),
  ]);

  const almacenamiento = new Map([
    [CLAVE_CARRITO, JSON.stringify(items)],
    [CLAVE_TIMESTAMP, String(Date.now())],
  ]);
  const elementos = new Map();
  const elemento = (id) => {
    if (!elementos.has(id)) elementos.set(id, crearElemento(id));
    return elementos.get(id);
  };
  const windowSimulado = {
    AuthModule: { currentUser: { id: 'cliente-prueba' } },
    addEventListener() {},
    print() {},
  };
  const restaurar = [
    reemplazarGlobal('__carritoOrigenActual', origenInicial),
    reemplazarGlobal('window', windowSimulado),
    reemplazarGlobal('document', {
      readyState: 'complete',
      getElementById: elemento,
      addEventListener() {},
      createElement() { return crearElemento('creado'); },
      body: { appendChild() {}, removeChild() {} },
    }),
    reemplazarGlobal('localStorage', {
      getItem(clave) { return almacenamiento.get(clave) ?? null; },
      setItem(clave, valor) { almacenamiento.set(clave, String(valor)); },
      removeItem(clave) { almacenamiento.delete(clave); },
    }),
    reemplazarGlobal('navigator', { clipboard: { async writeText() {} } }),
  ];

  try {
    const sufijo = `?caso=${Date.now()}-${Math.random()}`;
    const modulo = await import(`${pathToFileURL(join(temporal, 'cart.mjs')).href}${sufijo}`);
    const ecosistema = await import(pathToFileURL(join(temporal, 'logistics-ecosystem.mjs')).href);
    const nucleo = await import(pathToFileURL(join(temporal, 'logistics-core.mjs')).href);
    const app = await import(pathToFileURL(join(temporal, 'app.mjs')).href);
    await modulo.esperarCarritoListo();
    await verificar({
      modulo,
      ecosistema,
      nucleo,
      app,
      almacenamiento,
      elemento,
      leerItems: () => JSON.parse(almacenamiento.get(CLAVE_CARRITO) || '[]'),
      esperarRender: async () => {
        await new Promise((resolver) => setImmediate(resolver));
        await new Promise((resolver) => setImmediate(resolver));
      },
    });
  } finally {
    for (const restaurarGlobal of restaurar.reverse()) restaurarGlobal();
    await rm(temporal, { recursive: true, force: true });
  }
}

// **Validates: Requirements 2.2, 3.2, 3.3, 3.4**
test('[coordenadas simuladas] integración catálogo/carrito: restauración y alta solo capturan destinos explícitos', async () => {
  const gpsGuardado = { tipo: 'gps', lat: 25.61, lng: -100.21, etiqueta: 'Ubicación GPS' };
  const direccionGuardada = { tipo: 'direccion_guardada', direccionId: 7, lat: 25.62, lng: -100.22, etiqueta: 'Casa elegida' };
  const manualGuardado = { tipo: 'punto_mapa', lat: 25.63, lng: -100.23, etiqueta: 'ubicación manual' };
  const recogerGuardado = { tipo: 'recoger_tienda' };
  const restaurados = [
    { id: 1, nombre: 'Sin destino', precio: 100, cantidad: 1, refaccionariaId: 1 },
    { id: 2, nombre: 'GPS previo', precio: 100, cantidad: 1, refaccionariaId: 1, destino: gpsGuardado },
    { id: 3, nombre: 'Dirección previa', precio: 100, cantidad: 1, refaccionariaId: 1, destino: direccionGuardada },
    { id: 4, nombre: 'Manual previo', precio: 100, cantidad: 1, refaccionariaId: 1, destino: manualGuardado },
    { id: 5, nombre: 'Recogida previa', precio: 100, cantidad: 1, refaccionariaId: 1, destino: recogerGuardado },
  ];

  await conCarritoAislado({ items: restaurados }, async ({ modulo, ecosistema, almacenamiento, leerItems }) => {
    const trasRestaurar = leerItems();
    assert.deepEqual(trasRestaurar.map((item) => item.destino), [
      { tipo: 'pendiente', etiqueta: 'Ubicación pendiente' },
      gpsGuardado,
      direccionGuardada,
      manualGuardado,
      recogerGuardado,
    ]);

    const appFuente = await readFile(join(RAIZ, 'app.js'), 'utf8');
    assert.match(appFuente, /window\.CartModule\.addToCart\(refaccion\.toCartProduct\(\)\)/, 'el catálogo debe delegar el alta al carrito');

    const producto = (id, nombre) => ({ id, nombre, precio: 150, stock: 20, refaccionariaId: 1, sku: `SKU-${id}` });
    await modulo.addToCart(producto(10, 'Alta pendiente desde catálogo'));

    ecosistema.__establecerOrigen({
      estado: 'confirmada', fuente: 'gps', etiqueta: 'Ubicación GPS', lat: 25.7, lng: -100.3,
      precisionM: 34, timestamp: Date.now(), motivo: null,
    });
    await modulo.addToCart(producto(11, 'Alta GPS desde catálogo'));

    ecosistema.__establecerOrigen({
      estado: 'confirmada', fuente: 'direccion', etiqueta: 'Oficina elegida', direccionId: 22,
      lat: 25.71, lng: -100.29, precisionM: null, motivo: null,
    });
    await modulo.addToCart(producto(12, 'Alta dirección desde catálogo'));

    ecosistema.__establecerOrigen({
      estado: 'confirmada', fuente: 'manual', etiqueta: 'ubicación manual', lat: 25.72, lng: -100.28,
      precisionM: null, confirmadoEn: Date.now(), motivo: null,
    });
    await modulo.addToCart(producto(13, 'Alta manual desde catálogo'));

    const porId = new Map(leerItems().map((item) => [item.id, item.destino]));
    assert.deepEqual(porId.get(10), { tipo: 'pendiente', etiqueta: 'Ubicación pendiente' });
    assert.deepEqual(porId.get(11), { tipo: 'gps', lat: 25.7, lng: -100.3, etiqueta: 'Ubicación GPS' });
    assert.deepEqual(porId.get(12), {
      tipo: 'direccion_guardada', direccionId: 22, lat: 25.71, lng: -100.29, etiqueta: 'Oficina elegida',
    });
    assert.deepEqual(porId.get(13), { tipo: 'punto_mapa', lat: 25.72, lng: -100.28, etiqueta: 'ubicación manual' });
    assert.doesNotMatch(await readFile(join(RAIZ, 'cart.js'), 'utf8'), /obtenerDireccionActiva/, 'alta/restauración no deben consultar una dirección activa');
    assert.ok(almacenamiento.has(CLAVE_TIMESTAMP));
  });
});

// **Validates: Requirements 2.2, 3.2, 3.3, 3.4**
test('[coordenadas simuladas] integración carrito: mixtos bloquean pago y recoger todo queda finalizable a $0', async () => {
  const items = [
    { id: 21, nombre: 'Entrega pendiente', precio: 100, cantidad: 1, refaccionariaId: 1, destino: { tipo: 'pendiente', etiqueta: 'Ubicación pendiente' } },
    { id: 22, nombre: 'Manual explícito', precio: 200, cantidad: 1, refaccionariaId: 1, destino: { tipo: 'punto_mapa', lat: 25.68, lng: -100.3, etiqueta: 'ubicación manual' } },
    { id: 23, nombre: 'Recogida explícita', precio: 300, cantidad: 1, refaccionariaId: 1, destino: { tipo: 'recoger_tienda' } },
  ];

  await conCarritoAislado({ items }, async ({ modulo, nucleo, app, leerItems, elemento, esperarRender }) => {
    const pendiente = await modulo.obtenerResumenCarrito();
    assert.ok(pendiente.subOrdenes.some((orden) => orden.destino.tipo === 'pendiente'));
    assert.deepEqual(
      [pendiente.resumen.subtotalEnvios, pendiente.resumen.baseGravable, pendiente.resumen.iva, pendiente.resumen.granTotal],
      [null, null, null, null],
    );
    assert.equal(pendiente.resumen.listoParaPagar, false);

    await modulo.openCheckout();
    await esperarRender();
    assert.equal(elemento('checkout-modal').classList.contains('hidden'), false, 'checkout debe permitir cambiar a recoger');
    assert.equal(elemento('btn-confirm-checkout').disabled, true, 'una entrega pendiente debe bloquear confirmar');
    assert.equal(elemento('checkout-total').textContent, 'Pendiente');
    assert.match(elemento('checkout-desglose').innerHTML, /Envíos[\s\S]*Pendiente/);
    assert.match(elemento('checkout-desglose').innerHTML, /IVA \(16%\)[\s\S]*Pendiente/);
    assert.match(elemento('checkout-aviso-pendiente').textContent, /Ubicación pendiente/);
    await modulo.confirmCheckout();
    assert.equal(app.observaciones.supabase, 0, 'el bloqueo debe ocurrir antes de cualquier operación de pedido');

    modulo.selectDeliveryMethod('tienda');
    await esperarRender();
    assert.ok(leerItems().every((item) => item.destino.tipo === 'recoger_tienda'));
    const recogida = await modulo.obtenerResumenCarrito();
    assert.ok(recogida.subOrdenes.every((orden) => orden.distanciaKm === null && orden.kmFacturable === null));
    assert.ok(recogida.subOrdenes.every((orden) => orden.costoEnvio === 0));
    assert.equal(recogida.resumen.subtotalEnvios, 0);
    assert.equal(recogida.resumen.listoParaPagar, true);
    assert.equal(elemento('btn-confirm-checkout').disabled, false);
    assert.notEqual(elemento('checkout-total').textContent, 'Pendiente');

    const { pedido } = nucleo.construirPayloadPedido({
      userId: 'cliente-prueba',
      subOrdenes: recogida.subOrdenes,
      resumen: recogida.resumen,
    });
    assert.equal(pedido.metodo_entrega, 'tienda');
    assert.equal(pedido.subtotal_envios, 0);
    assert.ok(Number.isFinite(pedido.total));
    assert.equal(app.observaciones.supabase, 0, 'la integración no debe escribir ni consultar Supabase');

    modulo.selectDeliveryMethod('domicilio');
    await esperarRender();
    assert.deepEqual(leerItems().map((item) => item.destino), items.map((item) => item.destino));
  });
});
