/* ============================================
   AUTOTECH PRO — tests/index.js
   Agregador para `node --test tests/`
   ============================================
   En Node 24, `node --test tests/` no expande el directorio: lo carga como
   módulo y resuelve este index.js. Aquí se descubren y cargan, en orden
   alfabético, todos los *.test.mjs de esta carpeta. `node --test` sin
   argumentos no duplica pruebas porque este archivo no coincide con sus
   patrones por defecto.
   ============================================ */

import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const directorio = dirname(fileURLToPath(import.meta.url));
const archivosDePrueba = readdirSync(directorio)
  .filter((nombre) => nombre.endsWith('.test.mjs'))
  .sort();

if (archivosDePrueba.length === 0) {
  throw new Error(`[tests] No se encontró ningún *.test.mjs en ${directorio}`);
}

// Un archivo que no carga (p. ej. importa un export eliminado) debe contar como prueba fallida: sin
// esto node --test lo reportaba como "actividad asíncrona" y el resumen seguía saliendo casi en verde.
const { test } = await import('node:test');
for (const nombre of archivosDePrueba) {
  try {
    await import(pathToFileURL(join(directorio, nombre)).href);
  } catch (err) {
    test(`[carga] ${nombre} se importa sin errores`, () => { throw err; });
  }
}
