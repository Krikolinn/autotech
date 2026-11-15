/* ============================================
   AUTOTECH — catalogo-fotos.js
   Fotos auténticas del vendedor (AT-CAT-10): gestor en el ERP, revisión interna y fotos aprobadas en el catálogo.
   Bucket privado: el catálogo usa URL firmadas que Storage solo emite para fotos aprobadas.
   ============================================ */

import { supabaseClient, showToast } from './app.js';
import { confirmar, solicitarTexto } from './dialogos.js';
import { escapeHTML } from './logistics-core.js';
import {
  BUCKET_FOTOS, MAX_BYTES_FOTO, LADO_MAX_FOTO, MAX_FOTOS_PRODUCTO, ORIGENES_FOTO,
  validarArchivoFoto, validarProcedenciaFoto, rutaFotoProducto, dimensionesReducidas, fotosPrincipales, htmlGestorFotos, moverFoto,
} from './catalogo-fotos-core.js';

const almacen = () => supabaseClient.storage.from(BUCKET_FOTOS);
const mensajeError = (error, respaldo) => String(error?.message || '').replace(/^.*?:\s*/, '') || respaldo;

// ── Optimización en el navegador: lado ≤ 1600 px y ≤ 1 MB (WebP; JPEG si el navegador no codifica WebP) ──
async function optimizarFoto(file) {
  const bmp = await createImageBitmap(file);
  const d = dimensionesReducidas(bmp.width, bmp.height, LADO_MAX_FOTO) ?? { ancho: bmp.width, alto: bmp.height };
  const lienzo = document.createElement('canvas');
  lienzo.width = d.ancho; lienzo.height = d.alto;
  lienzo.getContext('2d').drawImage(bmp, 0, 0, d.ancho, d.alto);
  bmp.close?.();
  for (const calidad of [0.86, 0.78, 0.68, 0.58]) {
    let blob = await new Promise((ok) => lienzo.toBlob(ok, 'image/webp', calidad));
    if (!blob || blob.type !== 'image/webp') blob = await new Promise((ok) => lienzo.toBlob(ok, 'image/jpeg', calidad));
    if (blob && blob.size <= MAX_BYTES_FOTO) return blob;
  }
  throw new Error('No se pudo reducir la foto a 1 MB. Prueba con otra foto.');
}

// ── Gestor del ERP ──
let actual = null; // { productoId, refaccionariaId, nombre, fotos }

function modal() {
  let m = document.getElementById('fotos-producto-modal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'fotos-producto-modal';
  m.className = 'fixed inset-0 modal-backdrop flex items-center justify-center p-4 hidden z-[60] overflow-y-auto';
  m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-labelledby', 'fotos-producto-titulo');
  m.innerHTML = `<div class="glass rounded-2xl w-full max-w-3xl p-5 foto-gestor">
    <div class="flex items-center justify-between gap-3 mb-3"><h3 id="fotos-producto-titulo" class="text-lg font-bold">Fotos del producto</h3>
      <button type="button" class="btn-secondary px-3 py-2 rounded-xl" data-accion="cerrar" aria-label="Cerrar">✕</button></div>
    <div id="fotos-producto-cuerpo" aria-live="polite"></div>
    <form id="fotos-producto-form" class="foto-gestor__form at-card">
      <label class="block font-semibold" for="fotos-producto-archivo">Agregar foto</label>
      <input id="fotos-producto-archivo" type="file" accept="image/jpeg,image/png,image/webp" class="w-full">
      <img id="fotos-producto-previa" class="foto-gestor__previa" alt="Vista previa de la foto a subir" hidden>
      <label for="fotos-producto-origen">Procedencia</label>
      <select id="fotos-producto-origen" class="select-control">${Object.entries(ORIGENES_FOTO).map(([v, t]) => `<option value="${v}">${escapeHTML(t)}</option>`).join('')}</select>
      <label for="fotos-producto-fuente">Fuente o permiso <span class="text-zinc-400">(obligatorio si no es propia)</span></label>
      <input id="fotos-producto-fuente" class="search-input px-3 py-2 rounded-xl" maxlength="300" placeholder="Ej. kit de prensa de la marca, permiso del distribuidor">
      <label class="flex gap-2 items-start"><input id="fotos-producto-declaracion" type="checkbox"> <span>Declaro que la foto muestra la pieza exacta que vendo (no una imagen ilustrativa).</span></label>
      <p id="fotos-producto-error" class="text-red-400 text-sm" role="alert"></p>
      <button type="submit" class="btn-primary px-4 py-2 rounded-xl" id="fotos-producto-enviar">Subir para revisión</button>
    </form></div>`;
  document.body.appendChild(m);
  m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-accion="cerrar"]')) cerrarFotosProducto(); });
  m.querySelector('#fotos-producto-cuerpo').addEventListener('click', accionLista);
  m.querySelector('#fotos-producto-form').addEventListener('submit', (e) => { e.preventDefault(); subirFoto(); });
  // Un mensaje de validación anterior se borra en cuanto la persona corrige el formulario.
  m.querySelector('#fotos-producto-form').addEventListener('change', () => { m.querySelector('#fotos-producto-error').textContent = ''; });
  m.querySelector('#fotos-producto-archivo').addEventListener('change', (e) => {
    const f = e.target.files?.[0], previa = m.querySelector('#fotos-producto-previa');
    if (previa.src) URL.revokeObjectURL(previa.src);
    previa.hidden = !f; if (f) previa.src = URL.createObjectURL(f);
  });
  m.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarFotosProducto(); });
  return m;
}

export async function abrirFotosProducto(productoId, refaccionariaId, nombre = '') {
  const m = modal();
  actual = { productoId: Number(productoId), refaccionariaId: Number(refaccionariaId), nombre, fotos: [] };
  m.querySelector('#fotos-producto-titulo').textContent = `Fotos · ${nombre}`;
  m.querySelector('#fotos-producto-form').reset();
  m.querySelector('#fotos-producto-previa').hidden = true;
  m.querySelector('#fotos-producto-error').textContent = '';
  m.classList.remove('hidden');
  await refrescar();
  m.querySelector('#fotos-producto-archivo').focus();
}
export function cerrarFotosProducto() { document.getElementById('fotos-producto-modal')?.classList.add('hidden'); actual = null; }

async function refrescar() {
  const cuerpo = document.getElementById('fotos-producto-cuerpo');
  if (!actual || !cuerpo) return;
  cuerpo.innerHTML = '<p class="text-zinc-400">Cargando fotos…</p>';
  const { data, error } = await supabaseClient.rpc('negocio_fotos_producto', { p_producto_id: actual.productoId });
  if (error) { cuerpo.innerHTML = `<p class="text-red-400">${escapeHTML(mensajeError(error, 'No se pudieron cargar las fotos.'))}</p>`; return; }
  actual.fotos = Array.isArray(data) ? data : [];
  const rutas = actual.fotos.map((f) => f.ruta);
  const urls = new Map();
  if (rutas.length) {
    const { data: firmadas } = await almacen().createSignedUrls(rutas, 600);
    for (const f of firmadas ?? []) if (f?.signedUrl && !f.error) urls.set(f.path, f.signedUrl);
  }
  cuerpo.innerHTML = htmlGestorFotos({ fotos: actual.fotos, urls, nombre: actual.nombre });
  const activas = actual.fotos.filter((f) => ['pendiente', 'aprobada'].includes(f.estado)).length;
  document.getElementById('fotos-producto-enviar').disabled = activas >= MAX_FOTOS_PRODUCTO;
}

async function accionLista(e) {
  const boton = e.target.closest('button[data-accion]'), item = e.target.closest('[data-foto-id]');
  if (!boton || !item || !actual) return;
  const id = item.dataset.fotoId, foto = actual.fotos.find((f) => f.id === id);
  const activas = actual.fotos.filter((f) => ['pendiente', 'aprobada'].includes(f.estado)).map((f) => f.id);
  boton.disabled = true;
  try {
    if (boton.dataset.accion === 'retirar') {
      if (!await confirmar({ titulo: 'Retirar foto', mensaje: 'La foto dejará de mostrarse y se borrará el archivo.', peligro: true })) return;
      if (foto.estado !== 'rechazada') {
        const { error } = await supabaseClient.rpc('negocio_retirar_foto_producto', { p_foto_id: id });
        if (error) throw error;
      }
      await almacen().remove([foto.ruta]);   // sin huérfanos: el servidor solo permite borrar archivos no activos
      showToast('Foto retirada.', 'success');
    } else {
      const orden = moverFoto(activas, id, boton.dataset.accion === 'subir' ? -1 : 1);
      const { error } = await supabaseClient.rpc('negocio_ordenar_fotos_producto', { p_producto_id: actual.productoId, p_ids: orden });
      if (error) throw error;
    }
  } catch (error) {
    showToast(mensajeError(error, 'No se pudo actualizar la foto.'), 'error');
  } finally { boton.disabled = false; await refrescar(); }
}

async function subirFoto() {
  const m = modal(), aviso = m.querySelector('#fotos-producto-error'), enviar = m.querySelector('#fotos-producto-enviar');
  aviso.textContent = '';
  const file = m.querySelector('#fotos-producto-archivo').files?.[0];
  if (!file) { aviso.textContent = 'Elige una foto.'; return; }
  const valida = validarArchivoFoto({ tipo: file.type, tamano: file.size, cabecera: new Uint8Array(await file.slice(0, 12).arrayBuffer()) });
  if (!valida.ok) { aviso.textContent = valida.mensaje; return; }
  const procedencia = validarProcedenciaFoto({ origen: m.querySelector('#fotos-producto-origen').value,
    fuente: m.querySelector('#fotos-producto-fuente').value, declaracionExacta: m.querySelector('#fotos-producto-declaracion').checked });
  if (!procedencia.ok) { aviso.textContent = procedencia.mensaje; return; }
  enviar.disabled = true; enviar.textContent = 'Optimizando…';
  let ruta = null;
  try {
    const blob = await optimizarFoto(file);
    ruta = rutaFotoProducto(actual.refaccionariaId, actual.productoId, crypto.randomUUID(), blob.type);
    enviar.textContent = 'Subiendo…';
    const { error: errSubida } = await almacen().upload(ruta, blob, { contentType: blob.type, upsert: false });
    if (errSubida) throw errSubida;
    const { error } = await supabaseClient.rpc('negocio_registrar_foto_producto', { p_producto_id: actual.productoId, p_ruta: ruta,
      p_origen: m.querySelector('#fotos-producto-origen').value, p_fuente: procedencia.fuente, p_declaracion_exacta: true });
    if (error) { await almacen().remove([ruta]); throw error; }   // registro rechazado: no deja el archivo huérfano
    m.querySelector('#fotos-producto-form').reset(); m.querySelector('#fotos-producto-previa').hidden = true;
    showToast('Foto enviada a revisión. Se publicará cuando la aprueben.', 'success', 5000);
  } catch (error) {
    aviso.textContent = mensajeError(error, 'No se pudo subir la foto.');
  } finally {
    enviar.textContent = 'Subir para revisión';
    await refrescar();
  }
}

// ── Revisión interna (permiso revisar_catalogo) ──
export async function cargarRevisionFotos() {
  const lista = document.getElementById('erp-fotos-revision');
  if (!lista) return;
  lista.innerHTML = '<p class="text-zinc-400">Cargando…</p>';
  const { data, error } = await supabaseClient.rpc('interno_fotos_pendientes', { p_limite: 50 });
  if (error) { lista.innerHTML = `<p class="text-red-400">${escapeHTML(mensajeError(error, 'No se pudo cargar la revisión.'))}</p>`; return; }
  const pendientes = Array.isArray(data) ? data : [];
  if (!pendientes.length) { lista.innerHTML = '<p>No hay fotos pendientes de revisión.</p>'; return; }
  const { data: firmadas } = await almacen().createSignedUrls(pendientes.map((f) => f.ruta), 600);
  const urls = new Map((firmadas ?? []).filter((f) => f?.signedUrl).map((f) => [f.path, f.signedUrl]));
  lista.innerHTML = `<ul class="foto-gestor__lista">${pendientes.map((f) => `<li class="foto-gestor__item" data-foto-id="${escapeHTML(f.id)}">
    <div class="foto-gestor__img">${urls.get(f.ruta) ? `<img src="${escapeHTML(urls.get(f.ruta))}" alt="Foto pendiente de ${escapeHTML(f.producto)}">` : '<span>Sin vista previa</span>'}</div>
    <p class="font-semibold">${escapeHTML(f.producto)} <span class="text-zinc-400">${escapeHTML(f.sku ?? '')}</span></p>
    <p class="foto-gestor__origen">${escapeHTML(f.negocio)} · ${escapeHTML(ORIGENES_FOTO[f.origen] ?? f.origen)}${f.fuente ? ` · ${escapeHTML(f.fuente)}` : ''}</p>
    <div class="foto-gestor__acciones"><button type="button" class="btn-primary" data-revision="aprobar">Aprobar</button>
      <button type="button" class="btn-secondary" data-revision="rechazar">Rechazar</button></div></li>`).join('')}</ul>`;
  lista.onclick = async (e) => {
    const b = e.target.closest('button[data-revision]'), item = e.target.closest('[data-foto-id]');
    if (!b || !item) return;
    const aprobar = b.dataset.revision === 'aprobar';
    const motivo = aprobar ? null : (await solicitarTexto({ titulo: 'Rechazar foto', etiqueta: 'Motivo (lo verá el negocio):', obligatorio: true, maximo: 300 }))?.trim();
    if (!aprobar && !motivo) return;
    b.disabled = true;
    const { error } = await supabaseClient.rpc('interno_revisar_foto_producto', { p_foto_id: item.dataset.fotoId, p_aprobar: aprobar, p_motivo: motivo });
    if (error) showToast(mensajeError(error, 'No se pudo registrar la revisión.'), 'error');
    else showToast(aprobar ? 'Foto aprobada y publicada.' : 'Foto rechazada.', 'success');
    await cargarRevisionFotos();
  };
}

// ── Catálogo: foto principal aprobada de cada producto ──
/** Añade `foto_vendedor_url` a las filas con foto aprobada. Si algo falla, el catálogo sigue con «Sin foto». */
export async function adjuntarFotosAprobadas(filas) {
  try {
    const ids = [...new Set(filas.map((f) => Number(f.id)).filter(Number.isInteger))];
    if (!ids.length) return filas;
    const { data, error } = await supabaseClient.from('producto_fotos').select('producto_id,ruta,orden').in('producto_id', ids);
    if (error || !data?.length) return filas;
    const principales = fotosPrincipales(data);
    const { data: firmadas, error: errFirma } = await almacen().createSignedUrls([...principales.values()].map((f) => f.ruta), 3600);
    if (errFirma) return filas;
    const url = new Map((firmadas ?? []).filter((f) => f?.signedUrl && !f.error).map((f) => [f.path, f.signedUrl]));
    for (const fila of filas) {
      const principal = principales.get(Number(fila.id));
      if (principal && url.has(principal.ruta)) fila.foto_vendedor_url = url.get(principal.ruta);
    }
  } catch { /* sin fotos aprobadas el catálogo conserva su presentación «Sin foto» */ }
  return filas;
}

if (typeof window !== 'undefined') window.CatalogoFotosModule = { abrirFotosProducto, cerrarFotosProducto, cargarRevisionFotos, adjuntarFotosAprobadas };
