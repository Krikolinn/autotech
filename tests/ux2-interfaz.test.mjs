import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as authCore from '../auth-core.js';
import * as comprobanteCore from '../comprobante-core.js';
import * as serviciosCore from '../servicios-core.js';
import { escapeHTML, argumentoInline } from '../logistics-core.js';

const leer = archivo => readFileSync(new URL(`../${archivo}`, import.meta.url), 'utf8');
const sinImports = archivo => leer(archivo).replace(/^import[\s\S]*?from '[^']+';\n/gm, '').replace(/^export /gm, '');

test('[UX-2] comprobante sobre los demás modales', () => {
  const html = leer('index.html');
  const capa = etiqueta => {
    const clases = etiqueta.match(/class="([^"]*)"/)?.[1] ?? '';
    const z = clases.match(/(?:^|\s)z-(?:\[(\d+)\]|(\d+))(?:\s|$)/);
    assert.ok(z, etiqueta);
    return Number(z[1] ?? z[2]);
  };
  const comprobante = capa(html.match(/<div\b[^>]*id="comprobante-modal"[^>]*>/)[0]);
  const navegacion = capa(html.match(/<nav\b[^>]*>/)[0]);
  for (const etiqueta of html.match(/<div\b[^>]*class="[^"]*modal-backdrop[^"]*"[^>]*>/g)) {
    const z = capa(etiqueta);
    assert.ok(navegacion < z, etiqueta);
    if (!etiqueta.includes('id="comprobante-modal"')) assert.ok(z < comprobante, etiqueta);
  }
});

test('[UX-4] banner en el flujo antes del nav; solo el nav permanece sticky', () => {
  const html = leer('index.html');
  const reglas = [...leer('styles.css').matchAll(/[^{}]*\.banner-demo[^{}]*\{([^}]*)\}/g)];
  assert.ok(reglas.length);
  for (const regla of reglas) assert.doesNotMatch(regla[1], /position\s*:\s*(?:sticky|fixed)/);
  const banner = html.match(/<div\b[^>]*id="banner-modo-demo"[^>]*>/)[0];
  assert.doesNotMatch(banner, /\b(?:sticky|fixed)\b/);
  assert.ok(html.indexOf(banner) < html.indexOf('<nav'));
  assert.match(html.match(/<nav\b[^>]*>/)[0], /\bsticky top-0\b/);
});

function crearDOM() {
  const nodos = new Map();
  const oyentes = new Map();
  const documento = {
    activeElement: null,
    querySelectorAll: () => [],
    getElementById(id) {
      if (!nodos.has(id)) {
        const clases = new Set(id === 'comprobante-modal' ? ['hidden'] : []);
        nodos.set(id, {
          id, isConnected: true, innerHTML: '', textContent: '', value: '', dataset: {},
          classList: {
            add: c => clases.add(c), remove: c => clases.delete(c), contains: c => clases.has(c),
          },
          focus() { documento.activeElement = this; },
          reset() {},
          replaceChildren() { this.innerHTML = ''; },
          addEventListener(tipo, fn) { oyentes.set(`${id}:${tipo}`, fn); },
        });
      }
      return nodos.get(id);
    },
    addEventListener(tipo, fn, captura) { oyentes.set(`${tipo}:${captura}`, fn); },
    removeEventListener(tipo, fn, captura) {
      if (oyentes.get(`${tipo}:${captura}`) === fn) oyentes.delete(`${tipo}:${captura}`);
    },
  };
  return { documento, nodo: id => documento.getElementById(id), oyentes };
}

function authAislado() {
  const dom = crearDOM();
  const contexto = { ...authCore, ...comprobanteCore, ...dom, document: dom.documento, escapeHTML, argumentoInline,
    console: { error() {} }, window: { dispatchEvent() {} }, CustomEvent: class {},
    supabaseClient: {
      from(tabla) {
        return { select() { return this; }, eq() { return this; },
          maybeSingle: async () => ({ data: tabla === 'profiles' ? { rol: 'cliente' } : { id: 1 } }),
          then(resolve) { resolve({ data: [] }); },
        };
      },
    },
  };
  runInNewContext(sinImports('auth.js'), contexto);
  return { ...dom, contexto };
}

test('[UX-2] la dirección solo pierde el prefijo interno inicial', () => {
  for (const [entrada, salida] of [
    ['[recoger] DEMO · Sucursal Centro', 'DEMO · Sucursal Centro'],
    ['[multi_destino]   Calle 5 [interior]', 'Calle 5 [interior]'],
    ['Calle 5 [recoger]', 'Calle 5 [recoger]'], ['[ABC] Calle 5', '[ABC] Calle 5'],
    [null, ''], [undefined, ''], ['[recoger]<img src=x>', '<img src=x>'],
  ]) assert.equal(authCore.direccionPedidoVisible(entrada), salida);
});

test('[UX-2] comprobante enfoca Cerrar, conserva el disparador al recargar y consume Escape', async () => {
  const { contexto, documento, nodo, oyentes } = authAislado();
  const disparador = nodo('ver-comprobante');
  disparador.focus();
  await contexto.abrirComprobante(1);
  assert.equal(documento.activeElement, nodo('comprobante-cerrar'));
  assert.equal(nodo('comprobante-modal').classList.contains('hidden'), false);
  await contexto.abrirComprobante(1);
  let prevenido = false, detenido = false;
  oyentes.get('keydown:true')({ key: 'Escape',
    preventDefault() { prevenido = true; }, stopPropagation() { detenido = true; },
  });
  assert.equal(prevenido, true);
  assert.equal(detenido, true, 'la pila global no debe cerrar Mi cuenta con el mismo Escape');
  assert.equal(nodo('account-modal').classList.contains('hidden'), false);
  assert.equal(nodo('comprobante-modal').classList.contains('hidden'), true);
  assert.equal(nodo('comprobante-contenido').innerHTML, '');
  assert.equal(documento.activeElement, disparador);
  assert.equal(oyentes.has('keydown:true'), false, 'sin manejador mientras está cerrado');
});

test('[UX-2] otras teclas conservan el comprobante; cierre por botón devuelve el foco una sola vez', async () => {
  const { contexto, documento, nodo, oyentes } = authAislado();
  const disparador = nodo('ver-comprobante');
  disparador.focus();
  await contexto.abrirComprobante(1);
  oyentes.get('keydown:true')({ key: 'Enter', preventDefault() { assert.fail(); } });
  assert.equal(nodo('comprobante-modal').classList.contains('hidden'), false);
  contexto.cerrarComprobante();
  assert.equal(documento.activeElement, disparador);
  nodo('otro-control').focus();
  contexto.cerrarComprobante();
  assert.equal(documento.activeElement, nodo('otro-control'));
});

test('[UX-2] navegación autenticada nombra los botones y oculta sus iconos', async () => {
  const { contexto, nodo } = authAislado();
  await contexto.resolveUserRole({ id: 'cliente', email: 'cliente@ejemplo.mx' });
  const html = nodo('auth-controls').innerHTML;
  for (const [accion, nombre] of [['CartModule.toggleCart', 'Carrito'],
    ['AuthModule.toggleAccountModal', 'Mi cuenta'], ['AuthModule.logout', 'Cerrar sesión']]) {
    const boton = html.match(new RegExp(`<button onclick="window\\.${accion.replace('.', '\\.')}\\(\\)"[\\s\\S]*?</button>`))?.[0];
    assert.ok(boton, accion);
    assert.ok(boton.includes(`aria-label="${nombre}"`));
    assert.match(boton, /<i [^>]*aria-hidden="true"/);
  }
});

test('[UX-2] auxilio muestra categorías publicadas y mensajes propios de cada acción', async () => {
  const { documento, nodo, oyentes } = crearDOM();
  const llamadas = [];
  const usuario = { id: 'cliente' };
  const solicitud = { id: 1, categoria: 'bateria', estado: 'aceptada' };
  const contexto = { ...serviciosCore, escapeHTML, document: documento,
    currentUser: usuario, currentRole: 'cliente', window: { addEventListener() {} }, console,
    showToast(mensaje) { assert.fail(mensaje); },
    FormData: class {
      constructor(formulario) { this.datos = new Map(Object.entries(formulario.datos)); }
      [Symbol.iterator]() { return this.datos.entries(); }
      get(k) { return this.datos.get(k); } has(k) { return this.datos.has(k); }
    },
    supabaseClient: {
      auth: { onAuthStateChange() {}, getSession: async () => ({ data: { session: { user: usuario } } }) },
      from(tabla) {
        return { select() { return this; }, eq() { return this; }, order() { return this; },
          then(resolve) { resolve({ data: tabla === 'categorias_servicio'
            ? [{ clave: 'bateria', nombre: 'Batería', activa: true }]
            : [{ establecimiento_id: 7, establecimientos_servicio: { nombre: 'Auxilio' } }] }); },
        };
      },
      async rpc(nombre, args) {
        llamadas.push({ nombre, args });
        return { data: nombre === 'cliente_mis_solicitudes' ? [solicitud]
          : nombre === 'proveedor_bandeja_solicitudes' ? { abiertas: [solicitud], asignadas: [solicitud] }
          : nombre === 'proveedor_completar_servicio' ? { ok: true } : null };
      },
    },
  };
  runInNewContext(sinImports('servicios-solicitud.js'), contexto);
  await contexto.inicializarServicios();
  nodo('servicios-establecimiento').value = '7';
  await contexto.actualizarMisSolicitudes();
  await contexto.actualizarBandeja();
  assert.match(nodo('servicios-mis-solicitudes').innerHTML, /Categoría: Batería/);
  assert.equal(nodo('servicios-bandeja').innerHTML.split('Batería').length - 1, 2);
  for (const [tipo, datos, mensaje] of [
    ['oferta', { precio: '100', trasladaIva: 'si', alcance: 'Paso de corriente', tiempo: '', condiciones: '' }, 'Oferta enviada.'],
    ['completar', { codigo: '123456' }, 'Servicio completado.'],
    ['cancelar-proveedor', { motivo: 'Avería' }, 'Cambio registrado.'],
  ]) {
    await contexto.formularioProveedor({ dataset: { formulario: tipo, id: '1', establecimiento: '7' }, datos });
    assert.equal(nodo('servicios-proveedor-resultado').textContent, mensaje);
  }
  for (const accion of ['retirar', 'en_camino', 'en_servicio']) {
    const boton = { dataset: { accion, id: '1' } };
    oyentes.get('servicios-bandeja:click')({ target: { closest: () => boton } });
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(nodo('servicios-proveedor-resultado').textContent, accion === 'retirar' ? 'Oferta retirada.' : 'Estado actualizado.');
  }
  assert.ok(llamadas.some(c => c.nombre === 'proveedor_enviar_oferta'));
  assert.ok(llamadas.some(c => c.nombre === 'proveedor_retirar_oferta'));
});
