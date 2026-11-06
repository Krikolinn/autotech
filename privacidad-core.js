export const FRANJA_BORRADOR = 'BORRADOR — modo de pruebas, no aprobado legalmente';
export const TIPOS_ARCO = ['acceso', 'rectificacion', 'cancelacion', 'oposicion', 'revocacion'];
export const CATEGORIAS_ARCO = ['perfil', 'direcciones', 'garage', 'pedidos', 'servicios', 'chat', 'consentimientos', 'otros'];
export const CAUSAS_ART33 = ['titular_no_acreditado', 'datos_no_en_posesion', 'lesion_derechos_tercero', 'impedimento_legal_o_autoridad', 'ya_realizado'];
export const puedeAtenderArco = datos => Boolean(datos?.superadmin || datos?.permisos?.includes('atender_arco'));
export const esRPCausente = error => ['PGRST202', '42883'].includes(error?.code);
export function mensajePrivacidad(error) {
  if (esRPCausente(error)) return 'Las opciones de privacidad todavía no están disponibles en esta versión de AutoTech. Mientras tanto, escribe al contacto de privacidad.';
  if (error?.message?.includes('autenticacion_reciente')) return 'Para continuar, cierra sesión y vuelve a iniciar sesión. Se requiere autenticación de los últimos 15 minutos.';
  return error?.message || 'No se pudo completar la operación. Intenta de nuevo.';
}
const impedimentos = {
  pedidos_activos: 'Tienes pedidos activos. Espera su entrega o cancélalos desde Mis pedidos.',
  servicios_activos: 'Tienes auxilios activos. Finaliza o cancela el servicio desde Auxilio vial.',
  admin_unico_personal: 'Eres el único administrador de un negocio con personal activo. Invita otro administrador o solicita la baja del negocio.',
  admin_unico_operaciones: 'Tu negocio tiene pedidos o servicios abiertos. Ciérralos y transfiere la administración o solicita la baja del negocio.',
  comisiones_pendientes: 'Tu negocio tiene comisiones sin conciliar. Solicita la conciliación antes de cancelar tu cuenta.',
};
export const describirImpedimento = item => `${impedimentos[item.codigo] || 'Consulta con soporte para resolver este impedimento.'} (${item.conteo})`;
export function descargarJSON(datos, nombre = 'mis-datos-autotech.json', entorno = globalThis) {
  const url = entorno.URL.createObjectURL(new entorno.Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' }));
  const enlace = entorno.document.createElement('a');
  enlace.href = url; enlace.download = nombre;
  entorno.document.body.append(enlace);
  try { enlace.click(); } finally { enlace.remove(); entorno.setTimeout(() => entorno.URL.revokeObjectURL(url), 1000); }
}
// Markdown mínimo y seguro para los borradores legales: títulos, citas, listas, tablas, párrafos y
// **negritas**/`código`. Todo el contenido entra como texto; nunca se interpreta HTML.
function enLinea(doc, nodo, texto) {
  if (!/\*\*|`/.test(texto)) { nodo.textContent = texto; return nodo; }
  for (const parte of texto.split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
    if (!parte) continue;
    const negrita = /^\*\*([^*]+)\*\*$/.exec(parte), codigo = /^`([^`]+)`$/.exec(parte);
    const hijo = doc.createElement(negrita ? 'strong' : codigo ? 'code' : 'span');
    hijo.textContent = negrita ? negrita[1] : codigo ? codigo[1] : parte;
    nodo.append(hijo);
  }
  return nodo;
}
export function mostrarMarkdownSeguro(texto, contenedor, doc = document) {
  contenedor.replaceChildren();
  const lineas = texto.split('\n');
  let parrafo = [], lista = null, tabla = null;
  const cerrar = () => {
    if (parrafo.length) contenedor.append(enLinea(doc, doc.createElement('p'), parrafo.join(' ')));
    parrafo = []; lista = null; tabla = null;
  };
  for (const linea of lineas) {
    const titulo = /^(#{1,3})\s+(.*)$/.exec(linea);
    const elemento = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(linea);
    if (!linea.trim()) { cerrar(); continue; }
    if (titulo) { cerrar(); contenedor.append(enLinea(doc, doc.createElement(`h${titulo[1].length}`), titulo[2])); continue; }
    if (linea.startsWith('>')) { cerrar(); contenedor.append(enLinea(doc, doc.createElement('blockquote'), linea.replace(/^>\s?/, ''))); continue; }
    if (linea.trim().startsWith('|')) {
      if (parrafo.length || lista) cerrar();
      if (/^\s*\|[\s:|-]+\|\s*$/.test(linea)) continue;
      if (!tabla) { const envoltura = doc.createElement('div'); envoltura.className = 'tabla-legal'; tabla = doc.createElement('table'); envoltura.append(tabla); contenedor.append(envoltura); }
      const fila = doc.createElement('tr');
      for (const celda of linea.trim().replace(/^\||\|$/g, '').split('|')) fila.append(enLinea(doc, doc.createElement('td'), celda.trim()));
      tabla.append(fila);
      continue;
    }
    if (elemento) {
      if (parrafo.length || tabla) cerrar();
      if (!lista) { lista = doc.createElement('ul'); contenedor.append(lista); }
      lista.append(enLinea(doc, doc.createElement('li'), elemento[1]));
      continue;
    }
    if (lista && /^\s{2,}/.test(linea)) { lista.append(enLinea(doc, doc.createElement('li'), linea.trim())); continue; }
    if (tabla) cerrar();
    lista = null;
    parrafo.push(linea.trim());
  }
  cerrar();
}
