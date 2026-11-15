/* ============================================
   AUTOTECH — catalogo-fotos-core.js
   Lógica pura de las fotos de producto del vendedor (AT-CAT-10): validación, rutas, foto principal y HTML.
   El servidor vuelve a validar todo (20261204_catalogo_fotos.sql); esto solo evita envíos inútiles.
   ============================================ */

import { IMAGENES_ASESOR, dimensionesReducidas } from './ai-agent-core.js';
import { escapeHTML } from './logistics-core.js';

export const BUCKET_FOTOS = 'catalogo-fotos';
export const MAX_FOTOS_PRODUCTO = 8;
export const MAX_BYTES_FOTO = 1024 * 1024;              // límite del bucket
export const MAX_BYTES_ORIGINAL = 15 * 1024 * 1024;     // antes de optimizar en el navegador
export const LADO_MAX_FOTO = 1600;
export const ORIGENES_FOTO = Object.freeze({
  propia: 'Foto propia de la pieza que vendo',
  fabricante_con_permiso: 'Imagen del fabricante con permiso para marketplaces',
  distribuidor_autorizado: 'Imagen de distribuidor autorizado',
});
export const ESTADOS_FOTO = Object.freeze({
  pendiente: { texto: 'Pendiente de revisión', clase: 'foto-estado--pendiente' },
  aprobada: { texto: 'Aprobada · visible en el catálogo', clase: 'foto-estado--aprobada' },
  rechazada: { texto: 'Rechazada', clase: 'foto-estado--rechazada' },
});
const EXTENSION = Object.freeze({ 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' });

/** Archivo original elegido por la persona: tipo permitido, firma real y tamaño razonable antes de optimizar. */
export function validarArchivoFoto({ tipo, tamano, cabecera } = {}) {
  const firma = IMAGENES_ASESOR[tipo];
  if (!firma) return { ok: false, mensaje: 'Solo fotos JPEG, PNG o WebP.' };
  if (!Number.isFinite(tamano) || tamano <= 0) return { ok: false, mensaje: 'El archivo está vacío.' };
  if (tamano > MAX_BYTES_ORIGINAL) return { ok: false, mensaje: 'La foto es demasiado grande (máximo 15 MB antes de optimizarla).' };
  if (!cabecera || cabecera.length < 12 || !firma(cabecera)) return { ok: false, mensaje: 'El archivo no es una imagen válida del tipo indicado.' };
  return { ok: true };
}

/** Datos de procedencia: la persona declara que muestra la pieza exacta; fuente obligatoria si no es propia. */
export function validarProcedenciaFoto({ origen, fuente, declaracionExacta } = {}) {
  if (!Object.hasOwn(ORIGENES_FOTO, origen)) return { ok: false, mensaje: 'Indica de dónde viene la foto.' };
  const f = typeof fuente === 'string' ? fuente.trim() : '';
  if (origen !== 'propia' && (f.length < 3 || f.length > 300)) return { ok: false, mensaje: 'Indica la fuente o el permiso de la imagen (3 a 300 caracteres).' };
  if (declaracionExacta !== true) return { ok: false, mensaje: 'Confirma que la foto muestra la pieza exacta que vendes; no se admiten imágenes ilustrativas.' };
  return { ok: true, fuente: origen === 'propia' ? (f || null) : f };
}

/** Ruta en el bucket: «{refaccionaria}/{producto}/{uuid}.{ext}» (el servidor la exige igual). */
export function rutaFotoProducto(refaccionariaId, productoId, uuid, tipo) {
  const ext = EXTENSION[tipo];
  if (!Number.isInteger(refaccionariaId) || !Number.isInteger(productoId) || !ext || !/^[0-9a-f-]{36}$/.test(uuid)) return null;
  return `${refaccionariaId}/${productoId}/${uuid}.${ext}`;
}

export { dimensionesReducidas };

/** De las filas públicas (solo aprobadas) elige la principal de cada producto: menor orden. */
export function fotosPrincipales(filas = []) {
  const mapa = new Map();
  for (const f of Array.isArray(filas) ? filas : []) {
    const id = Number(f?.producto_id);
    if (!Number.isInteger(id) || typeof f.ruta !== 'string') continue;
    const actual = mapa.get(id);
    if (!actual || Number(f.orden) < Number(actual.orden)) mapa.set(id, f);
  }
  return mapa;
}

/** Gestor de fotos de un producto para el ERP. `urls`: ruta → URL firmada (solo para vista previa del negocio). */
export function htmlGestorFotos({ fotos = [], urls = new Map(), nombre = '' } = {}) {
  const activas = fotos.filter((f) => f.estado === 'pendiente' || f.estado === 'aprobada');
  const lugares = MAX_FOTOS_PRODUCTO - activas.length;
  const tarjeta = (f) => {
    const estado = ESTADOS_FOTO[f.estado] ?? { texto: f.estado, clase: '' };
    const posicion = activas.indexOf(f);
    const src = urls.get(f.ruta);
    return `<li class="foto-gestor__item" data-foto-id="${escapeHTML(f.id)}">
      <div class="foto-gestor__img">${src ? `<img src="${escapeHTML(src)}" alt="Foto ${posicion + 1} de ${escapeHTML(nombre)}" loading="lazy">` : '<span>Vista previa no disponible</span>'}
        ${posicion === 0 ? '<span class="foto-gestor__principal">Principal</span>' : ''}</div>
      <p class="foto-estado ${estado.clase}">${escapeHTML(estado.texto)}</p>
      ${f.estado === 'rechazada' && f.motivo_rechazo ? `<p class="foto-gestor__motivo">Motivo: ${escapeHTML(f.motivo_rechazo)}</p>` : ''}
      <p class="foto-gestor__origen">${escapeHTML(ORIGENES_FOTO[f.origen] ?? f.origen)}${f.fuente ? ` · ${escapeHTML(f.fuente)}` : ''}</p>
      <div class="foto-gestor__acciones">
        ${posicion > 0 ? `<button type="button" class="btn-secondary" data-accion="subir" aria-label="Mover antes">↑</button>` : ''}
        ${posicion >= 0 && posicion < activas.length - 1 ? `<button type="button" class="btn-secondary" data-accion="bajar" aria-label="Mover después">↓</button>` : ''}
        <button type="button" class="btn-secondary foto-gestor__retirar" data-accion="retirar">${f.estado === 'rechazada' ? 'Quitar' : 'Retirar'}</button>
      </div></li>`;
  };
  return `<p class="foto-gestor__ayuda">La primera foto aprobada es la principal en el catálogo. Cada foto se revisa antes de publicarse.
      Puedes agregar ${lugares > 0 ? `${lugares} más` : 'ninguna más'} (máximo ${MAX_FOTOS_PRODUCTO}).</p>
    <ul class="foto-gestor__lista">${fotos.length ? [...activas, ...fotos.filter((f) => !activas.includes(f))].map(tarjeta).join('') : '<li class="foto-gestor__vacio">Este producto aún no tiene fotos. El catálogo muestra «Sin foto».</li>'}</ul>`;
}

/** Nuevo orden al mover una foto activa un lugar (↑/↓). */
export function moverFoto(ids, id, delta) {
  const i = ids.indexOf(id), j = i + delta;
  if (i < 0 || j < 0 || j >= ids.length) return ids.slice();
  const copia = ids.slice(); [copia[i], copia[j]] = [copia[j], copia[i]];
  return copia;
}
