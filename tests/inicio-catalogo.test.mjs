import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as core from '../logistics-core.js';
import { compararOpcionesProducto, ordenarCatalogoPresentacion } from '../catalogo-core.js';
const leer = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const html = leer('index.html');
const app = leer('app.js');
const scripts = readdirSync(new URL('..', import.meta.url)).filter(x => x.endsWith('.js')).map(leer).join('\n');
const filas = [
  { id: 1, numero_parte: 'ABC', nombre: 'Balata', marca_pieza: 'Marca', marca_vehiculo: 'Nissan', precio: 300, stock: 4, refaccionaria_id: 1, es_demo: true },
  { id: 2, numero_parte: 'abc', nombre: 'Balata', precio: 100, stock: 2, refaccionaria_id: 2 },
  { id: 3, numero_parte: 'ABC', nombre: 'Balata', precio: 200, stock: 0, refaccionaria_id: 3 },
  { id: 4, numero_parte: 'OTRA', nombre: 'Otra pieza', precio: 10, stock: 1, refaccionaria_id: 2 },
];
const sucursales = [1, 2, 3].map(id => ({ id, nombre: `Tienda ${id}`, activa: true, lat: 25 + id / 100, lng: -100 }));
const comparacion = () => compararOpcionesProducto(filas, sucursales, null, 'barato', filas[0]);
function claseRefaccion() {
  const contexto = { ...core };
  runInNewContext(app.slice(app.indexOf('const RETARDO_ENTRADA_TARJETA_MS'), app.indexOf('// ── CATALOG STATE')) + '\nglobalThis.Refaccion = Refaccion;', contexto);
  return contexto.Refaccion;
}

test('marca pública, título, descripción y H1 únicos, pie y legales reales', () => {
  const portada = html.slice(0, html.indexOf('<!-- ═════════════════'));
  assert.doesNotMatch(portada, /AutoTech Pro|Autopartes Pro|Pro Parts System|Catálogo de Autopartes Pro/i);
  assert.match(html, /<title>AutoTech — Refacciones, talleres y auxilio vial<\/title>/);
  assert.match(html, /<meta name="description"/);
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.match(html, /Todo para tu vehículo, en un solo lugar/);
  const pie = html.match(/<footer\b[\s\S]*?<\/footer>/)[0];
  assert.match(pie, /AUTOTECH/); assert.match(pie, /© 2026 AutoTech/);
  assert.match(pie, /href="privacidad.html">Aviso de privacidad/);
  assert.match(pie, /href="privacidad.html\?documento=terminos">Términos/);
  assert.match(pie, /id="inicio-demo" hidden/);
});

test('todos los destinos internos y manejadores inline tienen implementación', () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(x => x[1]));
  for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.has(id), `Destino inexistente: ${id}`);
  const modules = new Map([...html.matchAll(/\['(\w+Module|UIMotion)', '\.\/([^']+)'\]/g)].map(x => [x[1], leer(x[2])]));
  for (const [, handler] of html.matchAll(/onclick="([^"]+)"/g)) {
    for (const [, module, method] of handler.matchAll(/window\.(\w+Module)\??\.(\w+)\(/g)) {
      assert.ok(modules.has(module), module);
      assert.match(modules.get(module), new RegExp(`export (?:async )?function ${method}\\b|export (?:const|let) ${method}\\b`), `${module}.${method}`);
    }
    for (const [, name] of handler.matchAll(/(?:window\.)?\b(\w+)\(/g)) {
      if (['if', 'getElementById', 'remove', 'add', 'toggle', 'preventDefault', 'print', 'Number'].includes(name)) continue;
      assert.ok(new RegExp(`(?:function\\s+${name}\\b|(?:window\\.)?${name}\\s*=|(?:const|let)\\s+${name}\\s*=|(?:^|[,\\{\\n])\\s*(?:async\\s+)?${name}\\s*\\([^)]*\\)\\s*\\{)`).test(scripts + html), `Función inexistente: ${name}`);
    }
  }
});

test('comparación conserva la agrupación del motor, ordena por precio y no oculta agotadas ni la más barata', () => {
  const copia = JSON.stringify(filas);
  const c = comparacion();
  assert.deepEqual(c.opciones.map(x => x.fila.id), [2, 3, 1]);
  assert.equal(c.masBarata.fila.id, 2); assert.equal(c.hayMasBarata, true);
  assert.equal(c.opciones[1].stock, 0);
  assert.equal(JSON.stringify(filas), copia);
  assert.equal(compararOpcionesProducto(filas, sucursales, null, 'recoger', filas[1]).hayMasBarata, false);
  assert.equal(compararOpcionesProducto([], [], null, 'barato', filas[0]).opciones.length, 0);
  const sinClave = [{ id: 8, precio: 1 }, { id: 9, precio: 2 }];
  assert.equal(compararOpcionesProducto(sinClave, [], null, 'barato', sinClave[0]).opciones.length, 1);
});

test('tarjeta y detalle: IVA, datos del vendedor, foto honesta, DEMO y cada oferta seleccionable', () => {
  const Refaccion = claseRefaccion();
  const ref = new Refaccion(filas[0]);
  ref.comparacion = comparacion();
  const tarjeta = ref.generarHTML();
  assert.match(tarjeta, /Indicado por el vendedor para: Nissan/);
  assert.doesNotMatch(tarjeta, /compatible/i);
  assert.match(tarjeta, /Sin foto/); assert.doesNotMatch(tarjeta, /<img\b/);
  assert.match(tarjeta, /DEMO/); assert.match(tarjeta, /Existencias reportadas por la tienda: 4/);
  assert.match(tarjeta, /Precio final · IVA incluido/);
  assert.ok(tarjeta.includes(core.formatearMXN(core.precioConIva(300))));
  assert.match(tarjeta, /Comparar 3 opciones/); assert.match(tarjeta, /Precio más bajo/);
  assert.ok(tarjeta.includes(`Hay una opción más barata: ${core.formatearMXN(116)} en Tienda 2`));
  const listas = tarjeta.match(/<ul>[\s\S]*?<\/ul>/)[0];
  assert.ok(listas.indexOf('Tienda 2') < listas.indexOf('Tienda 3'));
  assert.ok(listas.indexOf('Tienda 3') < listas.indexOf('Tienda 1'));
  for (let i = 0; i < 3; i++) assert.ok(listas.includes(`window.agregarOfertaCatalogo(1, ${i})`));
  assert.match(listas, /agregarOfertaCatalogo\(1, 1\)" disabled/);
  assert.match(tarjeta, /Ver detalle/); assert.match(tarjeta, /Añadir al carrito/);
  assert.match(tarjeta, /Se aparta al confirmar el pedido/);
  const conFoto = new Refaccion({ ...filas[0], imagen_url: 'https://example.org/real.jpg' }).generarHTML();
  assert.match(conFoto, /onerror="this.hidden=true;this.nextElementSibling.hidden=false"/);
});

test('ordenamiento adicional usa precio final y nombre sin mutar la entrada', () => {
  const entrada = [{ precio: 300, nombre: 'Z' }, { precio: 100, nombre: 'A' }];
  assert.deepEqual(ordenarCatalogoPresentacion(entrada, 'precio-asc').map(x => x.precio), [100, 300]);
  assert.deepEqual(ordenarCatalogoPresentacion(entrada, 'precio-desc').map(x => x.precio), [300, 100]);
  assert.deepEqual(ordenarCatalogoPresentacion(entrada, 'nombre').map(x => x.nombre), ['A', 'Z']);
  assert.equal(entrada[0].precio, 300);
});

test('añadir otra oferta pasa la identidad y precio de esa fila al adaptador del carrito (DOM simulado)', () => {
  const Refaccion = claseRefaccion(); const principal = new Refaccion(filas[0]); principal.comparacion = comparacion();
  let recibido;
  const contexto = { Refaccion, refaccionesInstanciadas: [principal], window: { CartModule: { addToCart: p => { recibido = p; } } } };
  runInNewContext(app.slice(app.indexOf('window.agregarOfertaCatalogo ='), app.indexOf('window.verDetalleProducto =')), contexto);
  contexto.window.agregarOfertaCatalogo(1, 0);
  assert.equal(recibido.id, 2); assert.equal(recibido.precio, 100); assert.equal(recibido.refaccionariaId, 2);
  recibido = null; contexto.window.agregarOfertaCatalogo(1, 1); assert.equal(recibido, null);
});

function domInicio() {
  const eventos = new Map();
  const nodos = new Map();
  let documento;
  const crear = id => {
    const clases = new Set(['chip-filtro-marca', 'chip-filtro-sucursal', 'chip-filtro-precio-agente', 'banner-modo-demo'].includes(id) ? ['hidden'] : []);
    const attrs = new Map();
    const nodo = { id, isConnected: true, value: ['filtro-auto', 'filtro-precio'].includes(id) ? 'todos' : '', innerHTML: '', textContent: '', dataset: {},
      classList: { add: c => clases.add(c), remove: c => clases.delete(c), contains: c => clases.has(c) },
      addEventListener: (tipo, fn) => eventos.set(`${id}:${tipo}`, fn),
      setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k), getAttribute: k => attrs.get(k),
      focus() { documento.activeElement = nodo; }, scrollIntoView() { nodo.desplazado = true; },
      querySelectorAll: () => [],
    };
    nodos.set(id, nodo); return nodo;
  };
  documento = { activeElement: null, getElementById: id => nodos.get(id) || crear(id), querySelectorAll: () => [] };
  const rutas = documento.getElementById('inicio-rutas');
  const cerrar = documento.getElementById('inicio-menu-cerrar');
  const ultimo = crear('ultimo-enlace');
  rutas.querySelectorAll = () => [cerrar, ultimo];
  let filtros = 0, login = 0, altas = 0, mapa;
  const contexto = { ...core, document: documento, badgeUI: () => '<span>DEMO</span>',
    window: { matchMedia: () => ({ matches: true, addEventListener() {} }), addEventListener: (t, fn) => eventos.set(t, fn),
      ejecutarFiltros: () => filtros++, AuthModule: { currentUser: null, toggleAuthModal: () => login++ },
      LogisticsModule: { abrirRegistroNegocio: () => altas++, obtenerModoOrigen: () => 'pendiente',
        obtenerCoordenadasCliente: async () => ({ estado: 'pendiente' }),
        enfocarUbicacion: (entidad, id) => { mapa = { entidad, id }; } },
    },
  };
  runInNewContext(leer('inicio-catalogo.js').replace(/^import[^\n]*\n/gm, '').replace(/^export /gm, '') + '\nglobalThis.actualizarCercanos = actualizarCercanos;', contexto);
  return { contexto, documento, eventos, ultimo, get filtros() { return filtros; }, get login() { return login; }, get altas() { return altas; }, get mapa() { return mapa; } };
}

test('DOM simulado: menú único, foco circular, Escape y cierre al elegir; búsqueda y alta reales', () => {
  const d = domInicio(); const el = id => d.documento.getElementById(id);
  const boton = el('inicio-menu'); boton.focus();
  d.eventos.get('inicio-menu:click')();
  assert.equal(el('inicio-rutas').getAttribute('role'), 'dialog');
  assert.equal(el('inicio-rutas').getAttribute('aria-modal'), 'true');
  assert.equal(d.documento.activeElement, el('inicio-menu-cerrar'));
  d.eventos.get('inicio-rutas:keydown')({ key: 'Tab', shiftKey: true, preventDefault() {} });
  assert.equal(d.documento.activeElement, d.ultimo);
  d.eventos.get('inicio-rutas:keydown')({ key: 'Tab', shiftKey: false, preventDefault() {} });
  assert.equal(d.documento.activeElement, el('inicio-menu-cerrar'));
  d.eventos.get('inicio-rutas:keydown')({ key: 'Escape', preventDefault() {} });
  assert.equal(boton.getAttribute('aria-expanded'), 'false'); assert.equal(d.documento.activeElement, boton);
  d.eventos.get('inicio-menu:click')(); d.eventos.get('inicio-rutas:click')({ target: { closest: () => true } });
  assert.equal(boton.getAttribute('aria-expanded'), 'false');
  el('inicio-buscar').value = 'balatas'; d.eventos.get('inicio-busqueda:submit')({ preventDefault() {} });
  assert.equal(el('search-input').value, 'balatas'); assert.equal(d.filtros, 1); assert.ok(el('catalogo').desplazado);
  assert.equal(d.documento.activeElement, el('search-input'));
  d.contexto.window.registrarNegocioInicio(); assert.equal(d.login, 1); assert.equal(d.altas, 0);
  d.contexto.window.AuthModule.currentUser = { id: 'cliente' }; d.contexto.window.registrarNegocioInicio(); assert.equal(d.altas, 1);
  el('filtro-auto').value = 'Nissan'; d.eventos.get('autotech:catalogo-presentado')();
  assert.equal(el('catalogo-filtros-titulo').textContent, 'Filtros (1)');
});

test('DOM simulado: cercanos usa origen confirmado, distancia, DEMO y mapa existentes; sin ubicación es opcional', async () => {
  const d = domInicio(); const LM = d.contexto.window.LogisticsModule;
  const panel = d.documento.getElementById('inicio-cercanos');
  await d.contexto.actualizarCercanos(); assert.match(panel.innerHTML, /opcional/);
  LM.obtenerCoordenadasCliente = async opciones => { assert.equal(opciones.silencioso, true); return { estado: 'confirmada', fuente: 'manual', lat: 25, lng: -100 }; };
  LM.cargarDatosEcosistema = async () => ({ sucursales: [
    { id: 1, nombre: 'Lejos', lat: 26, lng: -100, entidad: 'refaccionaria' },
    { id: 2, nombre: 'Cerca', lat: 25.01, lng: -100, entidad: 'refaccionaria', esDemo: true },
  ], establecimientos: [{ id: 3, nombre: 'Taller', lat: 25.1, lng: -100, giro: 'taller', entidad: 'establecimiento' }] });
  await d.contexto.actualizarCercanos();
  assert.ok(panel.innerHTML.indexOf('Cerca') < panel.innerHTML.indexOf('Taller'));
  assert.ok(panel.innerHTML.indexOf('Taller') < panel.innerHTML.indexOf('Lejos'));
  assert.match(panel.innerHTML, /DEMO/); assert.match(panel.innerHTML, /km/); assert.match(panel.innerHTML, /Ver en el mapa/);
  // Tarjeta futurista: distancia a una décima (nunca decimales crudos), tipo legible y DEMO integrado.
  assert.match(panel.innerHTML, /<strong>1\.1 km<\/strong>/); assert.doesNotMatch(panel.innerHTML, /\d+\.\d{3,} km/);
  assert.match(panel.innerHTML, /tarjeta-negocio__tipo">Refaccionaria</); assert.match(panel.innerHTML, /tarjeta-negocio__tipo">Taller</);
  assert.match(panel.innerHTML, /class="tarjeta-negocio__demo"/); assert.match(panel.innerHTML, /class="tarjeta-negocio__accion"/);
  d.eventos.get('inicio-cercanos:click')({ target: { closest: () => ({ dataset: { entidad: 'establecimiento', negocio: '3' } }) } });
  assert.deepEqual(d.mapa, { entidad: 'establecimiento', id: '3' });
});

test('identidad animada: escenario 3D presente, animado con transform/opacity, pausable y con versión sin movimiento', () => {
  const html = leer('index.html');
  const css = leer('styles.css');
  for (const clase of ['escenario-fondo', 'cyber-grid__plano', 'cyber-grid__brillo', 'escenario-horizonte', 'escenario-haces', 'orb-orange', 'orb-cyan'])
    assert.ok(html.includes(clase), clase);
  for (const animacion of ['cyberGridMove', 'brilloAvance', 'brilloPulso', 'horizonteRespira', 'hazCruza', 'floatGlow'])
    assert.match(css, new RegExp(`@keyframes ${animacion}`), animacion);
  // Ninguna regla vuelve a aplanar la portada.
  assert.doesNotMatch(css, /#inicio \.hero-bg \{ background:var\(--at-bg\); \}/);
  assert.doesNotMatch(css, /#inicio \.product-card \{ animation:none; \}/);
  assert.match(css, /\.escena-pausada \.escenario-fondo \*/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.escenario-fondo \*/);
  assert.match(css, /\.product-card:hover \{ transform: none; \}/); // las tarjetas con botones no se mueven bajo el cursor
});
