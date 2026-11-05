import { supabaseClient } from './app.js';
import { currentUser, currentRole } from './auth.js';
import { htmlPreparacionNegocio, esPublicacionNoDisponible, AVISO_PUBLICACION_NO_DISPONIBLE, textoFaltantesPublicacion } from './negocio-publicacion-core.js';

const tarjetas = new Map();
export async function cargarPreparacionNegocio(contenedorId, tipo, id) {
  const nodo = document.getElementById(contenedorId);
  if (!nodo) return;
  const anterior = tarjetas.get(contenedorId);
  if (anterior?.ocupado && anterior.id === id && anterior.usuario === currentUser?.id && anterior.rol === currentRole) return;
  const tarjeta = { id, usuario: currentUser?.id, rol: currentRole, ocupado: false };
  tarjetas.set(contenedorId, tarjeta);
  nodo.onclick = null;
  nodo.textContent = '';
  if (!id || !tarjeta.usuario) return;
  const vigente = () => tarjetas.get(contenedorId) === tarjeta && tarjeta.usuario === currentUser?.id && tarjeta.rol === currentRole;
  const mostrarError = error => {
    if (!vigente()) return;
    nodo.textContent = esPublicacionNoDisponible(error) ? AVISO_PUBLICACION_NO_DISPONIBLE : 'No se pudo consultar la preparación del negocio. Vuelve a intentarlo.';
  };
  try {
    const { data, error } = await supabaseClient.rpc('negocio_estado_preparacion', { p_tipo: tipo, p_id: id });
    if (!vigente()) return;
    if (error) throw error;
    nodo.innerHTML = htmlPreparacionNegocio(data);
    nodo.onclick = async evento => {
      const boton = evento.target.closest('[data-publicacion-accion]');
      if (!boton || tarjeta.ocupado || !vigente()) return;
      const accion = boton.dataset.publicacionAccion;
      if (accion === 'actualizar') { await cargarPreparacionNegocio(contenedorId, tipo, id); return; }
      if (!data?.puede_administrar || !['publicar', 'retirar'].includes(accion)) return;
      tarjeta.ocupado = true;
      nodo.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        const { data: resultado, error: fallo } = await supabaseClient.rpc(accion === 'publicar' ? 'negocio_publicar' : 'negocio_despublicar', { p_tipo: tipo, p_id: id });
        if (!vigente()) return;
        if (fallo) throw fallo;
        tarjeta.ocupado = false;
        if (resultado?.ok === false) {
          nodo.querySelector('[data-publicacion-resultado]').textContent = textoFaltantesPublicacion(resultado.faltantes ?? []);
        } else {
          await cargarPreparacionNegocio(contenedorId, tipo, id);
          // Refresca catálogos sin mantener datos privados en caché de la sesión.
          window.dispatchEvent(new CustomEvent('autotech:publicacion'));
        }
      } catch (fallo) { mostrarError(fallo); }
      finally {
        tarjeta.ocupado = false;
        if (vigente()) nodo.querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    };
  } catch (error) { mostrarError(error); }
}
window.addEventListener('autotech:sesion', () => {
  for (const id of tarjetas.keys()) {
    const nodo = document.getElementById(id);
    if (nodo) { nodo.textContent = ''; nodo.onclick = null; }
  }
  tarjetas.clear();
});
