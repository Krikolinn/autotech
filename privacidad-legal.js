import { mostrarMarkdownSeguro } from './privacidad-core.js';
const rutas = {
  privacidad_integral: '03_AVISO_PRIVACIDAD_INTEGRAL.md', privacidad_simplificado: '04_AVISO_PRIVACIDAD_SIMPLIFICADO.md',
  terminos: '05_TERMINOS_Y_CONDICIONES.md', acuerdo_refaccionaria: '06_ACUERDO_REFACCIONARIAS.md', acuerdo_prestador: '07_ACUERDO_PRESTADORES_SERVICIO.md',
  consentimiento_telefono_servicio: '03_AVISO_PRIVACIDAD_INTEGRAL.md', consentimiento_promociones: '03_AVISO_PRIVACIDAD_INTEGRAL.md',
};
const destino = document.getElementById('documento');
const clave = new URLSearchParams(location.search).get('documento') || 'privacidad_simplificado';
try {
  if (!Object.hasOwn(rutas, clave)) throw new Error('Documento no disponible.');
  const respuesta = await fetch(`docs/legal/${rutas[clave]}`);
  if (!respuesta.ok) throw new Error('Documento no disponible.');
  mostrarMarkdownSeguro(await respuesta.text(), destino);
} catch { destino.textContent = 'No se pudo cargar el documento. Intenta nuevamente.'; }
