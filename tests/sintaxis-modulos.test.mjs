/* ============================================
   AUTOTECH PRO — tests/sintaxis-modulos.test.mjs
   Sintaxis de cada módulo del navegador en modo ES estricto.
   ============================================
   Sin package.json, `node --check archivo.js` puede aceptar código que el
   navegador rechaza como <script type="module"> (así pasó un `'...'\;` suelto
   en logistics-ecosystem.js que dejó muertos todos los botones). Aquí cada .js
   de la raíz se copia como .mjs y se revisa con `node --check`, que en .mjs
   siempre analiza como módulo. También se revisa el script de módulo en línea
   de index.html.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Revisa `codigo` como módulo ES; devuelve el mensaje de error o null. */
function errorDeSintaxisModulo(nombre, codigo) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autotech-modcheck-'));
  const archivo = path.join(dir, `${nombre}.mjs`);
  // Archivo temporal: algunos entornos restringen pipes de procesos anidados (EPERM).
  const rutaError = path.join(dir, 'stderr.log');
  const salidaError = fs.openSync(rutaError, 'w');
  try {
    fs.writeFileSync(archivo, codigo);
    execFileSync(process.execPath, ['--check', archivo], { stdio: ['ignore', 'ignore', salidaError] });
    return null;
  } catch (err) {
    return String(fs.readFileSync(rutaError, 'utf8') || err.message).split('\n').slice(0, 4).join('\n');
  } finally {
    fs.closeSync(salidaError);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('sintaxis: cada .js de la raíz es un módulo ES válido para el navegador', () => {
  const archivos = fs.readdirSync(RAIZ).filter((f) => f.endsWith('.js'));
  assert.ok(archivos.length > 0, 'no se encontraron módulos .js');
  const fallos = [];
  for (const f of archivos) {
    const error = errorDeSintaxisModulo(path.basename(f, '.js'), fs.readFileSync(path.join(RAIZ, f), 'utf8'));
    if (error) fallos.push(`${f}:\n${error}`);
  }
  assert.deepEqual(fallos, [], `módulos con error de sintaxis:\n${fallos.join('\n\n')}`);
});

test('sintaxis: el <script type="module"> en línea de index.html es válido', () => {
  const html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 0, 'index.html no tiene script de módulo en línea');
  scripts.forEach((codigo, i) => {
    assert.equal(errorDeSintaxisModulo(`inline-${i}`, codigo), null, `script en línea #${i} con error de sintaxis`);
  });
});

test('sintaxis: el verificador rechaza errores reales de módulos', () => {
  assert.match(errorDeSintaxisModulo('invalido', 'export const roto = ;'), /export const roto = ;\n\s+\^/);
});
