import { calcularDistanciaKm, coordenadaValida, escapeHTML, etiquetaDistancia } from './logistics-core.js';

const menu = document.getElementById('inicio-rutas');
const abrir = document.getElementById('inicio-menu');
const cerrar = document.getElementById('inicio-menu-cerrar');
const movil = window.matchMedia('(max-width: 767px)');
let previo;
function cerrarMenu() {
  menu.classList.remove('inicio-rutas-abiertas');
  menu.removeAttribute('role'); menu.removeAttribute('aria-modal');
  abrir.setAttribute('aria-expanded', 'false');
  if (previo?.isConnected) previo.focus();
  previo = null;
}
abrir.addEventListener('click', () => {
  previo = document.activeElement;
  menu.classList.add('inicio-rutas-abiertas');
  menu.setAttribute('role', 'dialog'); menu.setAttribute('aria-modal', 'true');
  abrir.setAttribute('aria-expanded', 'true'); cerrar.focus();
});
cerrar.addEventListener('click', cerrarMenu);
menu.addEventListener('click', e => { if (e.target.closest('a')) cerrarMenu(); });
menu.addEventListener('keydown', e => {
  if (!movil.matches) return;
  if (e.key === 'Escape') { e.preventDefault(); cerrarMenu(); }
  if (e.key === 'Tab') {
    const focos = [...menu.querySelectorAll('button,a')];
    const primero = focos[0], ultimo = focos.at(-1);
    if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
    else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
  }
});
movil.addEventListener('change', () => {
  cerrarMenu();
  document.getElementById('catalogo-filtros').open = !movil.matches;
});
document.getElementById('catalogo-filtros').open = !movil.matches;
document.getElementById('inicio-busqueda').addEventListener('submit', e => {
  e.preventDefault();
  document.getElementById('search-input').value = document.getElementById('inicio-buscar').value;
  window.ejecutarFiltros();
  document.getElementById('catalogo').scrollIntoView();
  document.getElementById('search-input').focus({ preventScroll: true });
});
window.registrarNegocioInicio = function() {
  if (!window.AuthModule?.currentUser) return window.AuthModule?.toggleAuthModal('login');
  return window.LogisticsModule?.abrirRegistroNegocio();
};
function contarFiltros() {
  const n = ['filtro-auto', 'filtro-precio'].filter(id => document.getElementById(id).value !== 'todos').length
    + document.querySelectorAll('#catalogo .cat-pill.active:not([data-cat="todas"])').length
    + ['chip-filtro-marca', 'chip-filtro-sucursal', 'chip-filtro-precio-agente'].filter(id => !document.getElementById(id).classList.contains('hidden')).length;
  document.getElementById('catalogo-filtros-titulo').textContent = `Filtros (${n})`;
  document.getElementById('inicio-demo').hidden = document.getElementById('banner-modo-demo').classList.contains('hidden');
}
window.addEventListener('autotech:catalogo-presentado', contarFiltros);
contarFiltros();
if ('MutationObserver' in window) new MutationObserver(contarFiltros).observe(document.getElementById('banner-modo-demo'), { attributes: true, attributeFilter: ['class'] });
// Tipo de negocio legible e icono de cada giro del directorio.
// Mismos giros que el directorio del mapa (NOMBRE_GIRO en logistics-ecosystem.js).
const GIROS = Object.freeze({
  refaccionaria: ['Refaccionaria', 'fa-store'],
  taller: ['Taller', 'fa-screwdriver-wrench'],
  vulcanizadora: ['Vulcanizadora', 'fa-circle-dot'],
  grua: ['Grúa', 'fa-truck-pickup'],
  otro: ['Servicio', 'fa-location-dot'],
});
export function tarjetaNegocioHTML(origen, x) {
  const [tipo, icono] = GIROS[x.giro] ?? GIROS[x.entidad] ?? GIROS.otro;
  // La distancia llega en kilómetros con decimales largos: se muestra a una décima.
  const km = Number.isFinite(x.distancia) ? Math.round(x.distancia * 10) / 10 : NaN;
  return `<article class="tarjeta-futurista tarjeta-negocio">
    <header class="tarjeta-negocio__cabecera">
      <span class="tarjeta-negocio__icono" aria-hidden="true"><i class="fa-solid ${icono}"></i></span>
      <div class="tarjeta-negocio__titulos"><p class="tarjeta-negocio__tipo">${escapeHTML(tipo)}</p><h3>${escapeHTML(x.nombre)}</h3></div>
      ${x.esDemo ? '<span class="tarjeta-negocio__demo" title="Negocio de demostración, no verificado">DEMO</span>' : ''}
    </header>
    <p class="tarjeta-negocio__distancia"><i class="fa-solid fa-location-crosshairs" aria-hidden="true"></i><strong>${escapeHTML(etiquetaDistancia(km, origen))}</strong><span>desde tu ubicación</span></p>
    <button type="button" class="tarjeta-negocio__accion" data-entidad="${escapeHTML(x.entidad)}" data-negocio="${escapeHTML(x.id)}"><i class="fa-solid fa-map-location-dot" aria-hidden="true"></i><span>Ver en el mapa</span><i class="fa-solid fa-arrow-right tarjeta-negocio__flecha" aria-hidden="true"></i></button>
  </article>`;
}

let revisionCercanos = 0;
export async function actualizarCercanos() {
  const revision = ++revisionCercanos;
  const panel = document.getElementById('inicio-cercanos');
  const LM = window.LogisticsModule;
  if (!LM) return;
  try {
    const origen = await LM.obtenerCoordenadasCliente({ silencioso: true, modo: LM.obtenerModoOrigen() });
    if (revision !== revisionCercanos) return;
    if (origen?.estado !== 'confirmada') { panel.innerHTML = '<p class="at-empty">Tu ubicación es opcional. El catálogo y el mapa siguen disponibles.</p>'; return; }
    panel.innerHTML = '<p class="at-empty">Buscando negocios cercanos…</p>';
    const datos = await LM.cargarDatosEcosistema();
    if (revision !== revisionCercanos) return;
    const cercanos = [...datos.sucursales, ...datos.establecimientos.filter(x => x.giro.startsWith('taller'))]
      .filter(x => coordenadaValida(x.lat, x.lng))
      .map(x => ({ ...x, distancia: calcularDistanciaKm(origen.lat, origen.lng, x.lat, x.lng) }))
      .sort((a, b) => a.distancia - b.distancia).slice(0, 4);
    panel.innerHTML = cercanos.map(tarjetaNegocioHTML.bind(null, origen)).join('') || '<p class="at-empty">No hay negocios con ubicación publicada para mostrar. Puedes explorar el mapa.</p>';
  } catch { if (revision === revisionCercanos) panel.innerHTML = '<p class="at-empty">No pudimos cargar los negocios cercanos. Puedes explorar el mapa o volver a elegir tu ubicación.</p>'; }
}
document.getElementById('inicio-cercanos').addEventListener('click', e => {
  const boton = e.target.closest('[data-negocio]');
  if (boton) window.LogisticsModule.enfocarUbicacion(boton.dataset.entidad, boton.dataset.negocio);
});
window.addEventListener('autotech:origen', actualizarCercanos);
window.addEventListener('autotech:modulos-listos', actualizarCercanos);
if (window.__modulosListos) actualizarCercanos();
if ('IntersectionObserver' in window) {
  const observador = new IntersectionObserver(entradas => {
    for (const entrada of entradas) if (entrada.isIntersecting) {
      menu.querySelectorAll('a').forEach(a => {
        if (a.hash === `#${entrada.target.id}`) a.setAttribute('aria-current', 'location');
        else a.removeAttribute('aria-current');
      });
    }
  }, { rootMargin: '-15% 0px -65% 0px' });
  ['catalogo', 'servicios', 'auxilio-vial', 'negocios'].forEach(id => observador.observe(document.getElementById(id)));
}

// Identidad animada: el escenario se pausa con la pestaña oculta y las secciones aparecen una sola vez al entrar
// en pantalla. Sin IntersectionObserver o con movimiento reducido, todo queda visible desde el inicio.
document.addEventListener?.('visibilitychange', () => document.documentElement?.classList.toggle('escena-pausada', document.hidden));
const sinMovimiento = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
if (!sinMovimiento && 'IntersectionObserver' in window && document.querySelectorAll && document.documentElement) {
  const secciones = [...document.querySelectorAll('#inicio > .inicio-seccion, #auxilio-vial, #inicio > .seccion-info')];
  document.documentElement.classList.add('js-revelar');
  const revelador = new IntersectionObserver((entradas) => {
    for (const entrada of entradas) {
      if (!entrada.isIntersecting) continue;
      entrada.target.classList.add('revelado');
      revelador.unobserve(entrada.target);
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
  for (const seccion of secciones) {
    // Lo que ya está en pantalla al cargar no se oculta ni salta.
    if (seccion.getBoundingClientRect().top < window.innerHeight) continue;
    seccion.classList.add('revelar');
    revelador.observe(seccion);
  }
}
