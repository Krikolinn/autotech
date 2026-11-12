/* ERP por negocio: funciones puras, sin acceso al navegador ni a Supabase. */

export function normalizarMembresias(filas, usuarioId) {
  if (!usuarioId) return [];
  return (filas ?? [])
    .filter(fila => fila.activo === true && fila.usuario_id === usuarioId)
    .map(fila => ({
      refaccionariaId: fila.refaccionaria_id,
      rolNegocio: fila.rol_negocio,
      nombre: fila.refaccionarias?.nombre_comercial ?? '',
    }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

export function elegirNegocioActivo(negocios, guardadoId) {
  return negocios.find(negocio => String(negocio.refaccionariaId) === String(guardadoId))
    ?? negocios[0] ?? null;
}

export function puedeAdministrar(negocio) {
  return negocio?.rolNegocio === 'admin';
}

export function movimientoPorAjuste({ productoId, stockAnterior, stockNuevo, usuarioId, precioUnitario }) {
  const diferencia = Number(stockNuevo) - Number(stockAnterior);
  if (diferencia === 0) return null;
  return {
    producto_id: productoId,
    tipo_movimiento: diferencia > 0 ? 'entrada_ajuste' : 'salida_ajuste',
    cantidad: Math.abs(diferencia),
    usuario_id: usuarioId,
    precio_unitario: precioUnitario,
    notas: 'Ajuste manual desde ERP',
  };
}

// Resumen y acción de Delivery con texto escapado de base de datos.
export { htmlResumenDelivery } from './repartidor-core.js';
