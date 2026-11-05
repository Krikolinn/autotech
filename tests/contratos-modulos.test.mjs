/* ============================================
   AUTOTECH PRO — tests/contratos-modulos.test.mjs
   Pruebas estáticas de contratos entre módulos (Req. 23.5, 24.4)
   ============================================
   - Cada window.<Modulo>.<fn> (o ?.) de index.html y de los JS de la raíz
     es un export de su módulo, siguiendo export * de forma recursiva, y
     nadie reasigna miembros de un namespace (son de solo lectura).
   - Cada módulo referenciado se importa (import * as) y se asigna en window
     dentro del script de módulo en línea de index.html.
   - Cada import con nombre (y cada re-export) entre módulos locales nombra
     exports existentes.
   - Cada función global invocada en un handler on* (index.html y plantillas
     de los JS) o como window.fn() tiene una asignación window.fn = … .
   Se ignoran los comentarios HTML y JS.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  analizarFuenteJS,
  analizarHTML,
  crearLocalizadorDeLineas,
  decodificar,
  escaparRegExp,
} from './helpers/generadores.mjs';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));

/** Namespace expuesto en window → archivo del módulo en la raíz. */
const MODULOS = Object.freeze({
  AuthModule: 'auth.js',
  CartModule: 'cart.js',
  ProfileModule: 'customer-profile.js',
  ERPModule: 'inventory-excel.js',
  LogisticsModule: 'logistics-ecosystem.js',
  ServiciosModule: 'servicios-solicitud.js',
  AvisosModule: 'avisos.js',
  NotificacionesModule: 'notificaciones.js',
});

/** Palabras clave y globales del navegador o de JavaScript: no requieren `window.fn = …`. */
const GLOBALES_IGNORADOS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'instanceof', 'new', 'void', 'delete',
  'await', 'async', 'yield', 'else', 'do', 'in', 'of', 'with', 'super', 'import', 'class', 'this', 'event',
  'window', 'self', 'globalThis', 'document', 'location', 'history', 'navigator', 'console', 'localStorage',
  'sessionStorage', 'alert', 'confirm', 'prompt', 'open', 'close', 'print', 'focus', 'blur', 'scroll', 'scrollTo',
  'scrollBy', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame',
  'cancelAnimationFrame', 'queueMicrotask', 'structuredClone', 'fetch', 'matchMedia', 'getComputedStyle',
  'getSelection', 'addEventListener', 'removeEventListener', 'dispatchEvent', 'postMessage', 'atob', 'btoa',
  'Number', 'String', 'Boolean', 'Object', 'Array', 'JSON', 'Math', 'Date', 'RegExp', 'Promise', 'Symbol', 'BigInt',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Error', 'TypeError', 'RangeError', 'Intl', 'parseInt', 'parseFloat', 'isNaN',
  'isFinite', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'CustomEvent', 'Event', 'URL',
  'URLSearchParams', 'FormData', 'Blob', 'Image',
]);

const ID = '[A-Za-z_$][\\w$]*';
const NOMBRES_MODULO = Object.keys(MODULOS).join('|');
const RE_REFERENCIA_MODULO = new RegExp(`\\bwindow\\s*\\.\\s*(${NOMBRES_MODULO})\\b(?:\\s*(?:\\?\\.|\\.)\\s*(${ID}))?`, 'g');
const RE_DESESTRUCTURACION_MODULO = new RegExp(`\\{([^{}]*)\\}\\s*=\\s*window\\s*\\.\\s*(${NOMBRES_MODULO})\\b(?!\\s*(?:\\?\\.|\\.))`, 'g');
// `const LM = window.LogisticsModule;` → los `LM.fn` / `LM?.fn` del mismo archivo también son referencias
// (así se coló LM.obtenerOrigenActual, que no existía y dejaba al agente IA sin ubicación).
const RE_ALIAS_MODULO = new RegExp(`\\b(?:const|let|var)\\s+(${ID})\\s*=\\s*window\\s*\\.\\s*(${NOMBRES_MODULO})\\b(?!\\s*(?:\\?\\.|\\.))`, 'g');
const RE_ASIGNACION_WINDOW = new RegExp(`\\bwindow\\s*\\.\\s*(${ID})\\s*=(?!=)`, 'g');
const RE_LLAMADA_WINDOW = new RegExp(`\\bwindow\\s*\\.\\s*(${ID})\\s*(?:\\?\\.\\s*)?\\(`, 'g');
const RE_HANDLER_MARCADO = /(?<=\s)on([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
// En cadenas y plantillas de JS el valor puede quedar abierto si el HTML se arma por concatenación.
const RE_HANDLER_TEXTO = /(?<=^|\s)on([a-z]+)\s*=\s*(?:"([^"]*)"?|'([^']*)'?)/gi;

// ── ANÁLISIS ESTÁTICO ──────────────────────

const leerSiExiste = (ruta) => (existsSync(ruta) ? readFileSync(ruta, 'utf8') : null);
const esEspecificadorLocal = (especificador) => especificador.startsWith('./') || especificador.startsWith('../');

/** `a, b as c, default as d` → [{ original: 'a', alias: 'a' }, { original: 'b', alias: 'c' }, …] */
function especificadoresDeLista(lista) {
  return lista
    .split(',')
    .map((parte) => parte.trim())
    .filter(Boolean)
    .map((parte) => {
      const [original, alias] = parte.split(/\s+as\s+/);
      return { original: original.trim(), alias: (alias ?? original).trim() };
    });
}

/** Nombres que declara un módulo (código sin comentarios) y rutas absolutas de sus `export *`. */
function declaracionesDeExport(codigo, ruta) {
  const propios = new Set();
  const estrellas = [];
  for (const m of codigo.matchAll(new RegExp(`\\bexport\\s+(?:async\\s+)?function\\s*\\*?\\s*(${ID})`, 'g'))) propios.add(m[1]);
  for (const m of codigo.matchAll(new RegExp(`\\bexport\\s+(?:const|let|var|class)\\s+(${ID})`, 'g'))) propios.add(m[1]);
  if (/\bexport\s+default\b/.test(codigo)) propios.add('default');
  for (const m of codigo.matchAll(/\bexport\s*\{([^}]*)\}/g)) {
    for (const { alias } of especificadoresDeLista(m[1])) propios.add(alias);
  }
  for (const m of codigo.matchAll(new RegExp(`\\bexport\\s*\\*\\s*as\\s+(${ID})\\s*from\\b`, 'g'))) propios.add(m[1]);
  for (const m of codigo.matchAll(/\bexport\s*\*\s*from\s*(['"])([^'"\n]+)\1/g)) estrellas.push(resolve(dirname(ruta), m[2]));
  return { propios, estrellas };
}

/**
 * Resolutor de exports con `export *` recursivo (sin `default`, tolera ciclos).
 * @param {(ruta: string) => string | null} leer Devuelve el fuente o null si el archivo no existe.
 * @returns {(ruta: string) => Set<string> | null} null si el módulo no existe.
 */
function crearResolutorDeExports(leer) {
  const declaraciones = new Map();
  const resultados = new Map();
  const declaracionesDe = (ruta) => {
    if (!declaraciones.has(ruta)) {
      const fuente = leer(ruta);
      declaraciones.set(ruta, fuente === null ? null : declaracionesDeExport(analizarFuenteJS(fuente).codigo, ruta));
    }
    return declaraciones.get(ruta);
  };
  return function exportsDe(ruta) {
    if (resultados.has(ruta)) return resultados.get(ruta);
    const raiz = declaracionesDe(ruta);
    let nombres = null;
    if (raiz !== null) {
      nombres = new Set(raiz.propios);
      const visitados = new Set([ruta]);
      const pendientes = [...raiz.estrellas];
      while (pendientes.length > 0) {
        const destino = pendientes.pop();
        if (visitados.has(destino)) continue;
        visitados.add(destino);
        const info = declaracionesDe(destino);
        if (info === null) continue; // el destino ausente lo reporta la prueba de imports
        for (const nombre of info.propios) if (nombre !== 'default') nombres.add(nombre);
        pendientes.push(...info.estrellas);
      }
    }
    resultados.set(ruta, nombres);
    return nombres;
  };
}

/** Imports, re-exports y sus nombres importados en un código sin comentarios. */
function declaracionesDeImport(codigo) {
  const declaraciones = [];
  const reImport = new RegExp(`\\bimport\\s*(?:(${ID})\\s*,?\\s*)?(?:\\{([^}]*)\\}|\\*\\s*as\\s+${ID})?\\s*from\\s*(['"])([^'"\\n]+)\\3`, 'g');
  for (const m of codigo.matchAll(reImport)) {
    const nombres = m[1] ? ['default'] : [];
    if (m[2] !== undefined) nombres.push(...especificadoresDeLista(m[2]).map(({ original }) => original));
    declaraciones.push({ tipo: 'import', especificador: m[4], nombres, indice: m.index });
  }
  for (const m of codigo.matchAll(/\bimport\s*(['"])([^'"\n]+)\1/g)) {
    declaraciones.push({ tipo: 'import', especificador: m[2], nombres: [], indice: m.index });
  }
  for (const m of codigo.matchAll(/\bexport\s*\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\2/g)) {
    declaraciones.push({ tipo: 'export … from', especificador: m[3], nombres: especificadoresDeLista(m[1]).map(({ original }) => original), indice: m.index });
  }
  for (const m of codigo.matchAll(new RegExp(`\\bexport\\s*\\*\\s*(?:as\\s+${ID}\\s*)?from\\s*(['"])([^'"\\n]+)\\1`, 'g'))) {
    declaraciones.push({ tipo: 'export * from', especificador: m[2], nombres: [], indice: m.index });
  }
  return declaraciones;
}

/** Identificadores invocados al inicio de una expresión (no precedidos por `.`) en el valor de un handler. */
function invocacionesGlobales(valor) {
  const sinCadenas = valor.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, "''");
  return [...sinCadenas.matchAll(/(?<![\w$.])(?<!\.\s+)([A-Za-z_$][\w$]*)\s*(?:\?\.\s*)?\(/g)].map((m) => m[1]);
}

// ── FUENTES DEL PROYECTO ───────────────────

const html = readFileSync(join(RAIZ, 'index.html'), 'utf8');
const pagina = analizarHTML(html);
const lineaHTML = crearLocalizadorDeLineas(html);

/** JS de la raíz: código sin comentarios, cadenas/plantillas y localizador de líneas. */
const fuentesJS = readdirSync(RAIZ)
  .filter((nombre) => nombre.endsWith('.js'))
  .sort()
  .map((archivo) => {
    const fuente = readFileSync(join(RAIZ, archivo), 'utf8');
    return { archivo, ...analizarFuenteJS(fuente), linea: crearLocalizadorDeLineas(fuente) };
  });

/** Scripts en línea de index.html (los índices de su análisis son relativos a `inicio`). */
const scriptsEnLinea = pagina.scripts
  .filter((script) => script.src === null)
  .map((script) => ({
    archivo: 'index.html',
    esModulo: script.esModulo,
    codigo: script.codigo,
    textos: script.textos,
    linea: (indice) => lineaHTML(script.inicio + indice),
  }));

/** Los JS de la raíz más index.html completo (marcado y scripts, sin comentarios). */
const fuentesConHTML = [...fuentesJS, { archivo: 'index.html', codigo: pagina.completo, linea: lineaHTML }];

const exportsDe = crearResolutorDeExports(leerSiExiste);

/** Cada referencia window.<Modulo>[.<miembro>] y cada miembro desestructurado de window.<Modulo>. */
const referencias = [];
for (const { archivo, codigo, linea } of fuentesConHTML) {
  for (const m of codigo.matchAll(RE_REFERENCIA_MODULO)) {
    const fin = m.index + m[0].length;
    referencias.push({
      modulo: m[1],
      miembro: m[2] ?? null,
      asignaMiembro: m[2] !== undefined && /^\s*=(?!=)/.test(codigo.slice(fin, fin + 40)),
      donde: `${archivo}:${linea(m.index)}`,
    });
  }
  for (const m of codigo.matchAll(RE_ALIAS_MODULO)) {
    const usoAlias = new RegExp(`(?<![\\w$.])${escaparRegExp(m[1])}\\s*(?:\\?\\.|\\.)\\s*(${ID})`, 'g');
    for (const uso of codigo.matchAll(usoAlias)) {
      referencias.push({ modulo: m[2], miembro: uso[1], asignaMiembro: false, donde: `${archivo}:${linea(uso.index)} (alias ${m[1]})` });
    }
  }
  for (const m of codigo.matchAll(RE_DESESTRUCTURACION_MODULO)) {
    for (const parte of m[1].split(',')) {
      const nombre = parte.trim().split(/\s*[:=]\s*/)[0];
      if (nombre && !nombre.startsWith('...')) {
        referencias.push({ modulo: m[2], miembro: nombre, asignaMiembro: false, donde: `${archivo}:${linea(m.index)}` });
      }
    }
  }
}

// ── PRUEBAS ────────────────────────────────

test('contratos: cada window.<Modulo>.<fn> de index.html y de los JS es un export de su módulo (con export * recursivo)', () => {
  assert.ok(referencias.some(({ miembro }) => miembro !== null), 'no se encontró ninguna referencia window.<Modulo>.<fn>: revisa el analizador');
  const problemas = new Set();
  for (const { modulo, miembro, asignaMiembro, donde } of referencias) {
    const archivo = MODULOS[modulo];
    const exportados = exportsDe(join(RAIZ, archivo));
    if (exportados === null) {
      problemas.add(`${donde} → window.${modulo} requiere ${archivo}, que no existe`);
      continue;
    }
    if (miembro !== null && !exportados.has(miembro)) {
      problemas.add(`${donde} → window.${modulo}.${miembro} no es un export de ${archivo}`);
    }
    if (asignaMiembro) {
      problemas.add(`${donde} → asigna window.${modulo}.${miembro}: los namespaces de módulo son de solo lectura (TypeError)`);
    }
  }
  assert.deepEqual([...problemas], []);
});

test('contratos: cada módulo referenciado se importa y se asigna en window en el script en línea de index.html', () => {
  const enLinea = scriptsEnLinea.filter(({ esModulo }) => esModulo);
  assert.ok(enLinea.length > 0, 'index.html no tiene un <script type="module"> en línea');
  const codigo = enLinea.map((script) => script.codigo).join('\n');
  const problemas = [];
  for (const [modulo, archivo] of Object.entries(MODULOS)) {
    const referenciado = referencias.some((referencia) => referencia.modulo === modulo);
    const existe = existsSync(join(RAIZ, archivo));
    if (!referenciado && !existe) continue;
    if (!existe) {
      problemas.push(`window.${modulo} se usa, pero ${archivo} no existe`);
      continue;
    }
    // Cargador aislado: ['Modulo', './archivo.js'] en una lista que se carga con import()
    // dinámico y se asigna con window[nombre] = módulo (un fallo no tumba a los demás).
    const enCargadorAislado = new RegExp(`\\[\\s*(['"])${modulo}\\1\\s*,\\s*(['"])\\./${escaparRegExp(archivo)}\\2\\s*\\]`).test(codigo)
      && /\bimport\s*\(\s*ruta\s*\)/.test(codigo)
      && /\bwindow\s*\[\s*nombre\s*\]\s*=/.test(codigo);
    if (enCargadorAislado) continue;
    const importacion = new RegExp(`\\bimport\\s*\\*\\s*as\\s+(${ID})\\s*from\\s*(['"])\\./${escaparRegExp(archivo)}\\2`).exec(codigo);
    if (!importacion) {
      problemas.push(`falta "import * as ${modulo} from './${archivo}'" (o su entrada en el cargador aislado) en el script en línea`);
      continue;
    }
    if (!new RegExp(`\\bwindow\\s*\\.\\s*${modulo}\\s*=\\s*${escaparRegExp(importacion[1])}\\b`).test(codigo)) {
      problemas.push(`falta "window.${modulo} = ${importacion[1]};" en el script en línea`);
    }
  }
  assert.deepEqual(problemas, []);
});

test('contratos: cada import con nombre entre módulos locales nombra exports existentes', () => {
  const importadores = [...fuentesJS, ...scriptsEnLinea.filter(({ esModulo }) => esModulo)];
  let locales = 0;
  const problemas = [];
  for (const { archivo, codigo, linea } of importadores) {
    for (const { tipo, especificador, nombres, indice } of declaracionesDeImport(codigo)) {
      if (!esEspecificadorLocal(especificador)) continue;
      locales++;
      // Todos los importadores están en la raíz (los JS y index.html).
      const ruta = resolve(RAIZ, especificador);
      const exportados = exportsDe(ruta);
      const donde = `${archivo}:${linea(indice)}`;
      if (exportados === null) {
        problemas.push(`${donde} → ${tipo} '${especificador}': el archivo no existe`);
        continue;
      }
      for (const nombre of nombres) {
        if (!exportados.has(nombre)) problemas.push(`${donde} → ${tipo} '${especificador}': ${basename(ruta)} no exporta ${nombre}`);
      }
    }
  }
  assert.ok(locales > 0, 'no se encontró ningún import local: revisa el analizador');
  assert.deepEqual(problemas, []);
});

test('contratos: cada función global usada en handlers on* o como window.fn() está asignada en window', () => {
  const asignadas = new Set();
  for (const { codigo } of [...fuentesJS, ...scriptsEnLinea]) {
    for (const m of codigo.matchAll(RE_ASIGNACION_WINDOW)) asignadas.add(m[1]);
  }
  // En un <script> clásico, una declaración de función también es global.
  for (const { codigo } of scriptsEnLinea.filter(({ esModulo }) => !esModulo)) {
    for (const m of codigo.matchAll(new RegExp(`\\bfunction\\s+(${ID})`, 'g'))) asignadas.add(m[1]);
  }

  const usos = [];
  let handlersMarcado = 0;
  let handlersJS = 0;
  for (const m of pagina.marcado.matchAll(RE_HANDLER_MARCADO)) {
    handlersMarcado++;
    const valor = decodificar(m[2] ?? m[3]);
    for (const nombre of invocacionesGlobales(valor)) {
      usos.push({ nombre, donde: `index.html:${lineaHTML(m.index)}`, contexto: `on${m[1]}="${valor.trim()}"` });
    }
  }
  for (const { archivo, textos, linea } of [...fuentesJS, ...scriptsEnLinea]) {
    for (const { texto, inicio, posiciones } of textos) {
      for (const m of texto.matchAll(RE_HANDLER_TEXTO)) {
        handlersJS++;
        const valor = decodificar(m[2] ?? m[3]);
        for (const nombre of invocacionesGlobales(valor)) {
          usos.push({ nombre, donde: `${archivo}:${linea(posiciones[m.index] ?? inicio)}`, contexto: `on${m[1]}="${valor.trim()}"` });
        }
      }
    }
  }
  for (const { archivo, codigo, linea } of fuentesConHTML) {
    for (const m of codigo.matchAll(RE_LLAMADA_WINDOW)) {
      usos.push({ nombre: m[1], donde: `${archivo}:${linea(m.index)}`, contexto: `window.${m[1]}(…)` });
    }
  }

  assert.ok(handlersMarcado > 0 && handlersJS > 0, 'no se encontraron handlers on* en index.html o en los JS: revisa el analizador');
  const problemas = usos
    .filter(({ nombre }) => !Object.hasOwn(MODULOS, nombre) && !GLOBALES_IGNORADOS.has(nombre) && !asignadas.has(nombre))
    .map(({ nombre, donde, contexto }) => `${donde} → ${nombre}() no tiene "window.${nombre} = …" en ningún JS (${contexto})`);
  assert.deepEqual([...new Set(problemas)], []);
});

test('contratos: autoprueba del analizador (comentarios, regex, plantillas anidadas, imports y export * recursivo)', () => {
  const fuente = [
    '// window.CartModule.noExiste() en un comentario',
    "const url = 'https://ejemplo.mx/a//b'; /* window.ERPModule.tampoco() */",
    "const comillas = /['\"]/g;",
    'const html = `<a onclick="window.Mod.ver(${id}, \'${n.replace(/\'/g, "\\\\\'")}\')">${ok ? `<b onclick=\'marcar()\'>` : \'\'}</a>`;',
  ].join('\n');
  const { codigo, textos } = analizarFuenteJS(fuente);
  assert.equal(codigo.length, fuente.length);
  assert.ok(!codigo.includes('noExiste') && !codigo.includes('tampoco'), 'los comentarios deben quedar en blanco');
  assert.ok(codigo.includes("'https://ejemplo.mx/a//b'"), '// dentro de una cadena no es comentario');
  const handlers = textos.flatMap(({ texto }) => [...texto.matchAll(RE_HANDLER_TEXTO)].map((m) => m[2] ?? m[3])).sort();
  assert.deepEqual(handlers, ['marcar()', "window.Mod.ver(0, '0')"]);
  assert.deepEqual(invocacionesGlobales('marcar(); window.Mod.ver(0)'), ['marcar']);

  const declaraciones = declaracionesDeImport(analizarFuenteJS([
    "import {\n  z,\n  y as w,\n} from './c.js';",
    "import d, * as e from './a.js';",
    "import './efecto.js';",
    "export { propia as p } from './a.js';",
    "export * from 'https://cdn.ejemplo.mx/x.js';",
  ].join('\n')).codigo);
  assert.deepEqual(declaraciones.map(({ tipo, especificador, nombres }) => ({ tipo, especificador, nombres })), [
    { tipo: 'import', especificador: './c.js', nombres: ['z', 'y'] },
    { tipo: 'import', especificador: './a.js', nombres: ['default'] },
    { tipo: 'import', especificador: './efecto.js', nombres: [] },
    { tipo: 'export … from', especificador: './a.js', nombres: ['propia'] },
    { tipo: 'export * from', especificador: 'https://cdn.ejemplo.mx/x.js', nombres: [] },
  ]);

  const raizVirtual = resolve('/proyecto-virtual');
  const archivos = new Map([
    [join(raizVirtual, 'a.js'), "export * from './b.js';\nexport function propia() {}\nexport default 1;"],
    [join(raizVirtual, 'b.js'), "export * from './c.js';\nexport * from './a.js';\nconst x = 1;\nexport { x as alias };"],
    [join(raizVirtual, 'c.js'), '// export function comentada() {}\nexport const z = 1;\nexport async function y() {}\nexport class K {}\nexport default function () {}'],
  ]);
  const exportsVirtual = crearResolutorDeExports((ruta) => archivos.get(ruta) ?? null);
  assert.deepEqual([...exportsVirtual(join(raizVirtual, 'a.js'))].sort(), ['K', 'alias', 'default', 'propia', 'y', 'z']);
  assert.deepEqual([...exportsVirtual(join(raizVirtual, 'b.js'))].sort(), ['K', 'alias', 'propia', 'y', 'z']);
  assert.equal(exportsVirtual(join(raizVirtual, 'falta.js')), null);
});
