import { disenarHTML } from './ui-sistema-diseno.js';
// Funciones puras del preview Excel. El servidor decide validez, clasificación y stock.
import { escapeHTML } from './logistics-core.js';

export const AVISO_IMPORTACION_NO_DISPONIBLE = 'La importación se habilita al aplicar la migración 20261116';
export const esImportacionNoDisponible = error => ['PGRST202', '42883'].includes(error?.code);

export function normalizarFilasExcel(filas) {
  const texto = (v, defecto = '') => String(v ?? defecto).trim();
  // No convierte celdas vacías, booleanos ni valores inválidos a cero.
  const numero = v => (typeof v === 'number' && Number.isFinite(v)) ? v
    : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) ? Number(v) : null;
  return filas.map((f, i) => ({
    fila: Number.isInteger(f.__rowNum__) ? f.__rowNum__ + 1 : i + 2,
    sku: (texto(f.SKU) || texto(f.numero_parte)).toUpperCase(), nombre: texto(f.Nombre),
    marca_pieza: texto(f.Marca_Pieza, 'OEM'), categoria_id: numero(f.Categoria_ID ?? 1),
    // Celdas vacías quedan vacías: no se inventa compatibilidad («Universal», «2015-2025»).
    marca_vehiculo: texto(f.Marca_Vehiculo), modelo_vehiculo: texto(f.Modelo_Vehiculo),
    anos_compatible: texto(f.Anos_Compatible),
    cantidad: numero(f.Cantidad), precio_compra: numero(f.Precio_Compra_Mayorista), precio_venta: numero(f.Precio_Venta_Publico),
    imagen_url: texto(f.Imagen_URL), descripcion: texto(f.Descripcion),
  }));
}

function renderInformeImportacion(informe, ocupado = false) {
  if (!informe) return '';
  const e = v => escapeHTML(String(v ?? ''));
  const t = informe.totales ?? {};
  const filas = (informe.cambios ?? []).map(c => `<tr>${[c.fila, c.sku, c.accion, c.stock_antes, c.stock_despues, c.precio_antes, c.precio_despues].map(v => `<td class="p-2">${e(v)}</td>`).join('')}</tr>`).join('');
  return `<div class="space-y-4" role="status">
    <p class="font-bold">${informe.es_demo ? 'DEMO · ' : ''}${informe.modo === 'validar' ? 'Validación del servidor' : informe.ok ? 'Importación completada' : 'Importación rechazada; no se aplicaron cambios'}${informe.lote_id ? ` · Lote ${e(informe.lote_id)}` : ''}</p>
    <p>${e(t.filas)} filas · ${e(t.nuevas)} nuevas · ${e(t.actualizadas)} actualizadas · ${e(t.sin_cambios)} sin cambios · ${e(t.errores)} errores</p>
    <p>${e(informe.semantica_stock)}</p>
    <ul>${(informe.errores ?? []).map(err => `<li>Fila ${e(err.fila)} · ${e(err.campo)}: ${e(err.mensaje)}</li>`).join('')}</ul>
    <div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr>${['Fila', 'SKU', 'Acción', 'Disponible antes', 'Disponible después', 'Precio antes', 'Precio después'].map(v => `<th class="p-2">${v}</th>`).join('')}</tr></thead><tbody>${filas}</tbody></table></div>
    <button class="btn-secondary px-4 py-2" onclick="window.ERPModule.descargarInformeImportacion()">Descargar informe CSV</button>
    <button class="btn-secondary px-4 py-2" onclick="window.ERPModule.cancelarImportacion()" ${ocupado ? 'disabled' : ''}>Cerrar informe</button>
    ${informe.modo === 'validar' && informe.ok ? `<button id="excel-confirmar" class="btn-primary px-4 py-2" onclick="window.ERPModule.confirmarImportacion()" ${ocupado ? 'disabled' : ''}>${ocupado ? 'Importando...' : 'Confirmar importación'}</button>` : ''}
  </div>`;
}

export function csvInformeImportacion(informe) {
  const celda = v => {
    let s = String(v ?? '');
    // Además de comillas/comas/saltos, neutraliza fórmulas al abrir el CSV en Excel.
    if (typeof v === 'string' && (/^\s*[=+@-]/.test(s) || /^[\t\r\n]/.test(s))) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  const t = informe.totales ?? {};
  const filas = [
    ['modo', 'ok', 'lote_id', 'es_demo', 'filas', 'nuevas', 'actualizadas', 'sin_cambios', 'errores', 'semantica_stock'],
    [informe.modo, informe.ok, informe.lote_id, informe.es_demo, t.filas, t.nuevas, t.actualizadas, t.sin_cambios, t.errores, informe.semantica_stock],
    [], ['tipo', 'fila', 'campo', 'mensaje', 'sku', 'accion', 'stock_antes', 'stock_despues', 'precio_antes', 'precio_despues'],
    ...(informe.errores ?? []).map(e => ['error', e.fila, e.campo, e.mensaje]),
    ...(informe.cambios ?? []).map(c => ['cambio', c.fila, '', '', c.sku, c.accion, c.stock_antes, c.stock_despues, c.precio_antes, c.precio_despues]),
  ];
  return '\uFEFF' + filas.map(f => f.map(celda).join(',')).join('\r\n') + '\r\n';
}

export function htmlInformeImportacion(...args) { return disenarHTML(renderInformeImportacion(...args)); }
