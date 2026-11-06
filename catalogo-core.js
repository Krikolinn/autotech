// Presentación pura: conserva la agrupación y evaluación del motor logístico.
import { cruzarProductosConSucursales, resolverOfertaEnCascada, precioConIva } from './logistics-core.js';

export function compararOpcionesProducto(filas, sucursales, origen, estrategia, seleccionada) {
  const cruzadas = cruzarProductosConSucursales(filas, sucursales);
  const actual = cruzadas.find(x => String(x.productoId) === String(seleccionada.id));
  if (!actual) return { opciones: [], masBarata: null, hayMasBarata: false };
  const opciones = cruzadas.filter(x => actual.clave ? x.clave === actual.clave : x === actual)
    .map(x => ({ ...resolverOfertaEnCascada([x], origen, estrategia), esDemo: x.fila.es_demo === true || x.sucursal?.es_demo === true || x.sucursal?.esDemo === true }))
    .filter(Boolean)
    .sort((a, b) => precioConIva(a.precio) - precioConIva(b.precio) || String(a.fila.id).localeCompare(String(b.fila.id)));
  const masBarata = opciones[0] ?? null;
  return { opciones, masBarata, hayMasBarata: !!masBarata && precioConIva(masBarata.precio) < precioConIva(seleccionada.precio) };
}

export function ordenarCatalogoPresentacion(refacciones, criterio) {
  const copia = [...refacciones];
  if (criterio === 'precio-asc') copia.sort((a, b) => precioConIva(a.precio) - precioConIva(b.precio));
  if (criterio === 'precio-desc') copia.sort((a, b) => precioConIva(b.precio) - precioConIva(a.precio));
  if (criterio === 'nombre') copia.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return copia;
}
