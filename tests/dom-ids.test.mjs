/* ============================================
   AUTOTECH PRO — tests/dom-ids.test.mjs
   Pruebas estáticas de IDs del DOM (Req. 23.4)
   ============================================
   - Cada getElementById('literal') de los JS de la raíz y de index.html
     apunta a un id="…" de index.html o a un ID de la allowlist.
   - Cada ID de la allowlist se crea en algún JS (id="…" en una plantilla,
     el.id = '…' o setAttribute('id', '…')).
   - Ningún id se repite en index.html.
   Se ignoran los comentarios HTML y JS; los IDs de index.html se leen solo
   del marcado (sin el contenido de <script> ni <style>).
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { analizarFuenteJS, analizarHTML, crearLocalizadorDeLineas, escaparRegExp } from './helpers/generadores.mjs';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));

/** IDs que no están en index.html porque el JS los crea en tiempo de ejecución. */
const ALLOWLIST_IDS_DINAMICOS = Object.freeze(['notificaciones-campana', 'notificaciones-contador', 'avisos-badge-cuenta', 'cart-badge', 'modal-stock-bajo', 'modal-format-error',
  'fotos-producto-modal', 'fotos-producto-cuerpo', 'fotos-producto-enviar']);

const RE_ID_EN_MARCADO = /(?<=\s)id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
const RE_GET_ELEMENT_BY_ID_LITERAL = /\bgetElementById\s*\(\s*(?:'([^'\\\n]*)'|"([^"\\\n]*)"|`([^`\\$\n]*)`)\s*\)/g;

const html = readFileSync(join(RAIZ, 'index.html'), 'utf8');
const app = readFileSync(join(RAIZ, 'app.js'), 'utf8');
const pagina = analizarHTML(html);
const lineaHTML = crearLocalizadorDeLineas(html);

/** JS de la raíz: código sin comentarios y localizador de líneas. */
const fuentesJS = readdirSync(RAIZ)
  .filter((nombre) => nombre.endsWith('.js'))
  .sort()
  .map((archivo) => {
    const fuente = readFileSync(join(RAIZ, archivo), 'utf8');
    return { archivo, codigo: analizarFuenteJS(fuente).codigo, linea: crearLocalizadorDeLineas(fuente) };
  });

/** Scripts en línea de index.html, como fuentes JS adicionales. */
const scriptsEnLinea = pagina.scripts
  .filter((script) => script.src === null)
  .map((script) => ({ archivo: 'index.html', codigo: script.codigo, linea: (indice) => lineaHTML(script.inicio + indice) }));

/** Cada id="…" del marcado de index.html con su línea. */
const idsDeIndex = [...pagina.marcado.matchAll(RE_ID_EN_MARCADO)].map((m) => ({
  id: m[1] ?? m[2] ?? m[3],
  linea: lineaHTML(m.index),
}));

test('UX-4: pestaña de ventas tiene botón, contenido y región de resultados', () => {
  for (const id of ['erp-tab-btn-ventas', 'erp-tab-ventas', 'erp-ventas-lista']) assert.ok(idsDeIndex.some(entrada => entrada.id === id), id);
  assert.match(pagina.marcado, /id="erp-tab-btn-ventas"[^>]*switchERPTab\('ventas'\)[^>]*>Ventas y comisiones<\/button>/);
  assert.match(pagina.marcado, /id="erp-ventas-lista" aria-live="polite"/);
});

// **Validates: Requirements 2.3, 3.6**
test('dom-origen: selector estático y población dinámica omiten ref y toda copia de Monterrey Centro', () => {
  const selectorEstatico = pagina.marcado.match(
    /<select\b[^>]*\bid=["']selector-origen["'][^>]*>([\s\S]*?)<\/select>/i,
  )?.[1];
  const inicioDinamico = app.indexOf('window.poblarSelectorOrigen = async function');
  const finDinamico = app.indexOf('// ── MARCAS DE REFACCIÓN', inicioDinamico);
  const poblacionDinamica = app.slice(inicioDinamico, finDinamico);

  assert.ok(selectorEstatico, 'no se encontró #selector-origen en index.html');
  assert.ok(inicioDinamico >= 0 && finDinamico > inicioDinamico, 'no se encontró poblarSelectorOrigen en app.js');
  for (const [nombre, fuente] of [['selector estático', selectorEstatico], ['población dinámica', poblacionDinamica]]) {
    assert.doesNotMatch(fuente, /value\s*=\s*\\?["']ref\\?["']/i, nombre);
    assert.doesNotMatch(fuente, /Monterrey\s+Centro/i, nombre);
    assert.doesNotMatch(fuente, />[^<]*(?:referencia|punto\s+de\s+referencia)[^<]*</i, nombre);
    assert.match(fuente, /value\s*=\s*\\?["']pendiente\\?["']/i, `${nombre}: falta pendiente`);
    assert.match(fuente, /Ubicación pendiente/i, `${nombre}: falta la copia pendiente`);
    assert.match(fuente, /value\s*=\s*\\?["']gps\\?["']/i, `${nombre}: falta GPS`);
  }
});

// **Validates: Requirements 2.4, 3.1, 3.5, 3.8**
test('[coordenadas simuladas] DOM 3.5: precisión y comprobación del origen tienen controles accesibles', () => {
  const boton = pagina.marcado.match(/<button\b[^>]*\bid=["']btn-comprobar-origen["'][^>]*>[\s\S]*?<\/button>/i)?.[0];
  const inicioPresentacion = app.indexOf('function actualizarUbicacionOrigenTexto()');
  const finPresentacion = app.indexOf('/** Anima #stat-red', inicioPresentacion);
  const presentacion = app.slice(inicioPresentacion, finPresentacion);
  const nucleo = readFileSync(join(RAIZ, 'logistics-core.js'), 'utf8');

  assert.ok(boton, 'falta #btn-comprobar-origen');
  assert.match(boton, />\s*(?:<[^>]+>[^<]*<\/[^>]+>\s*)?Comprobar en el mapa\s*</i);
  assert.match(boton, /aria-haspopup=["']dialog["']/i);
  assert.match(boton, /aria-controls=["']ecosystem-map-modal["']/i);
  assert.match(boton, /\bdisabled\b/i, 'pendiente debe iniciar sin una acción de origen habilitada');
  assert.match(boton, /window\.LogisticsModule\.comprobarOrigenEnMapa\(\)/);
  assert.ok(inicioPresentacion >= 0 && finPresentacion > inicioPresentacion);
  assert.match(presentacion, /origenCliente\?\.estado\s*===\s*["']confirmada["']/);
  assert.match(presentacion, /btn-comprobar-origen/);
  assert.match(nucleo, /Precisión informada por el navegador: ±/);
});

test('dom-ids: cada getElementById(\'literal\') de los JS de la raíz y de index.html existe en index.html o en la allowlist', () => {
  const legales = analizarHTML(readFileSync(join(RAIZ, 'privacidad.html'), 'utf8')).marcado;
  const idsLegales = [...legales.matchAll(RE_ID_EN_MARCADO)].map(m => m[1] ?? m[2] ?? m[3]);
  const conocidos = new Set([...idsDeIndex.map(({ id }) => id), ...idsLegales, ...ALLOWLIST_IDS_DINAMICOS]);
  const fuentes = [...fuentesJS, { archivo: 'index.html', codigo: pagina.completo, linea: lineaHTML }];
  let consultas = 0;
  const faltantes = [];
  for (const { archivo, codigo, linea } of fuentes) {
    for (const m of codigo.matchAll(RE_GET_ELEMENT_BY_ID_LITERAL)) {
      consultas++;
      const id = m[1] ?? m[2] ?? m[3];
      if (!conocidos.has(id)) faltantes.push(`${archivo}:${linea(m.index)} → getElementById('${id}')`);
    }
  }
  assert.ok(consultas > 0, 'no se encontró ningún getElementById literal: revisa el analizador');
  assert.deepEqual(faltantes, [], 'IDs consultados que no existen en index.html ni en ALLOWLIST_IDS_DINAMICOS');
});

test('dom-ids: cada ID de la allowlist se crea en algún JS', () => {
  const codigos = [...fuentesJS, ...scriptsEnLinea];
  const sinCrear = ALLOWLIST_IDS_DINAMICOS.filter((id) => {
    const literal = escaparRegExp(id);
    const patrones = [
      new RegExp('(?<![\\w-])id\\s*=\\s*(["\'`])' + literal + '\\1'),
      new RegExp('\\bsetAttribute\\s*\\(\\s*(["\'`])id\\1\\s*,\\s*(["\'`])' + literal + '\\2'),
    ];
    return !codigos.some(({ codigo }) => patrones.some((patron) => patron.test(codigo)));
  });
  assert.deepEqual(sinCrear, [], 'IDs de la allowlist que ningún JS crea: quítalos de la allowlist o agrégalos a index.html');
});

test('dom-ids: los IDs de index.html son únicos', () => {
  assert.ok(idsDeIndex.length > 0, 'no se encontró ningún id en index.html: revisa el analizador');
  const lineasPorId = new Map();
  for (const { id, linea } of idsDeIndex) lineasPorId.set(id, [...(lineasPorId.get(id) ?? []), linea]);
  const repetidos = [...lineasPorId]
    .filter(([, lineas]) => lineas.length > 1)
    .map(([id, lineas]) => `id="${id}" en las líneas ${lineas.join(', ')}`);
  assert.deepEqual(repetidos, []);
});

test('ALTA-2: accesos, formulario accesible y pestaña de revisión comparten los IDs vigentes', () => {
  for (const id of ['btn-mi-negocio', 'alta-form-campos', 'reg-neg-actividades', 'reg-neg-relacion', 'reg-neg-radio', 'alta-solicitudes-lista', 'erp-tab-btn-altas', 'erp-tab-altas', 'erp-altas-estado', 'erp-altas-lista']) assert.ok(idsDeIndex.some(entrada => entrada.id === id), id);
  assert.match(pagina.marcado, /id="erp-tab-btn-altas" aria-pressed="false" class="erp-tab hidden"/);
  assert.match(pagina.marcado, /id="btn-mi-negocio"[^>]*abrirRegistroNegocio\(\)/);
  for (const campo of ['nombre_comercial', 'actividades', 'relacion_negocio', 'telefono_contacto', 'direccion', 'ubicacion', 'radio_cobertura_km', 'descripcion']) {
    assert.ok(pagina.marcado.includes(`aria-describedby="alta-error-${campo}"`), campo);
    assert.ok(idsDeIndex.some(entrada => entrada.id === `alta-error-${campo}`), campo);
  }
  for (const retirado of ['reg-neg-tipo', 'reg-neg-especialidades', 'reg-neg-horario', 'reg-neg-24h', 'reg-neg-movil', 'reg-neg-piezas', 'reg-neg-tarifa', 'reg-neg-costo-km']) assert.ok(!idsDeIndex.some(entrada => entrada.id === retirado), retirado);
});

test('NOTIF-1: avisos accesibles, insignias y alcance honesto en las cuatro vistas', () => {
  for (const id of ['avisos-live', 'avisos-badge-erp', 'avisos-badge-prestador']) assert.ok(idsDeIndex.some(e => e.id === id), id);
  assert.match(pagina.marcado, /id="avisos-live"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
  const nota = 'Los avisos llegan mientras AutoTech está abierto en esta pestaña. Con la pestaña cerrada no recibirás avisos.';
  assert.equal(html.split(nota).length - 1, 4);
  assert.match(html, /\['AvisosModule', '\.\/avisos.js'\]/);
  const avisos = readFileSync(join(RAIZ, 'avisos.js'), 'utf8');
  assert.doesNotMatch(avisos, /\bNotification\b|\.channel\s*\(|\.subscribe\s*\(/);
});
