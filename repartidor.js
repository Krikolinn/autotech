// AutoTech Delivery. Datos personales solo en memoria y texto de BD mediante textContent.
import { supabaseClient } from './app.js';
import { currentUser } from './auth.js';
import { conDisparador, solicitarTexto } from './dialogos.js';
import { AVISO_DELIVERY, mensajeDelivery, segundosOferta, posicionAceptable, urlNavegacion, estadoPanel } from './repartidor-core.js';
import { construirConfigTeselas } from './logistics-core.js';
import { CONFIG_MAPAS } from './config-publica.js';

const el = (tipo, texto, clase = '') => {
  const n = document.createElement(tipo); n.className = clase;
  if (texto !== undefined) n.textContent = texto;
  return n;
};
let generacion = 0, panelDatos, reloj, sondeo, vigilancia = null, enviando = false, ultimoEnvio = 0, foco, mapa, marcador, seguimiento;
let panel, contenido, aviso;
const nodo = id => document.getElementById(id);
async function rpc(nombre, parametros) {
  const { data, error } = await supabaseClient.rpc(nombre, parametros);
  if (error) throw error;
  return data;
}
function boton(texto, tarea) {
  const b = el('button', texto, 'at-btn'); b.type = 'button';
  b.addEventListener('click', () => conDisparador(b, async () => {
    const turno = generacion;
    try { await tarea(); } catch (e) { if (turno === generacion) aviso.textContent = mensajeDelivery(e); }
  }, b)); return b;
}
function campo(titulo, opciones, tipo = 'text') {
  const etiqueta = el('label', titulo, 'at-field');
  const input = el(opciones ? 'select' : 'input');
  if (opciones) for (const valor of opciones) { const o = el('option', valor.replaceAll('_', ' ')); o.value = valor; input.append(o); }
  else input.type = tipo;
  etiqueta.append(input); return { etiqueta, input };
}
function formulario(titulo, campos, guardar, recargar = true) {
  const f = el('form', undefined, 'at-card at-form-grid'); f.append(el('h3', titulo));
  for (const c of campos) f.append(c.etiqueta);
  const b = el('button', 'Guardar', 'at-btn'); b.type = 'submit'; f.append(b);
  f.addEventListener('submit', e => { e.preventDefault(); if (!f.reportValidity()) return;
    conDisparador(f, async () => {
      const turno = generacion;
      try { await guardar(); if (turno === generacion && recargar) await cargar(); }
      catch (err) { if (turno === generacion) aviso.textContent = mensajeDelivery(err); }
    }, b);
  }); contenido.append(f); return f;
}
function detenerGPS() {
  if (vigilancia !== null) navigator.geolocation?.clearWatch(vigilancia);
  vigilancia = null; ultimoEnvio = 0;
}
function limpiar() {
  clearInterval(reloj); clearInterval(sondeo); clearInterval(seguimiento); detenerGPS();
  mapa?.remove(); mapa = null; marcador = null; panelDatos = null;
}
export function cerrarRepartidor() {
  ++generacion; limpiar(); panel?.close(); contenido?.replaceChildren(); foco?.focus();
}
export async function abrirRepartidor() {
  if (!currentUser) return;
  ++generacion; limpiar(); foco = document.activeElement; panel.showModal();
  await cargar();
  sondeo = setInterval(() => { if (!document.hidden) actualizarOferta(); }, 15000);
}
async function actualizarOferta() {
  const turno = generacion;
  try {
    const nuevo = await rpc('repartidor_mi_panel');
    if (turno !== generacion || !panel.open) return;
    if (JSON.stringify([nuevo.oferta, nuevo.entrega, nuevo.perfil, nuevo.habilitado]) !== JSON.stringify([panelDatos?.oferta, panelDatos?.entrega, panelDatos?.perfil, panelDatos?.habilitado])) await cargar();
  } catch (e) { if (turno === generacion) { detenerGPS(); aviso.textContent = mensajeDelivery(e); } }
}
// dialogos.js monta su diálogo compartido en body. Libera el modal nativo mientras
// pide el código para que ese diálogo reciba foco y eventos, y restaura al terminar.
async function pedirCodigo(opciones) {
  const turno = generacion;
  panel.close();
  try { return await solicitarTexto(opciones); }
  finally { if (turno === generacion && currentUser) panel.showModal(); }
}
async function accion(nombre, parametros) { await rpc(nombre, parametros); await cargar(); }
async function cargar() {
  const turno = generacion, usuario = currentUser?.id;
  aviso.textContent = 'Cargando…';
  const datos = await rpc('repartidor_mi_panel');
  if (turno !== generacion || usuario !== currentUser?.id || !panel.open) return;
  clearInterval(reloj);
  if (!datos.habilitado || datos.entrega?.estado !== 'recogida' || datos.entrega?.id !== panelDatos?.entrega?.id) detenerGPS();
  panelDatos = datos; contenido.replaceChildren(); aviso.textContent = datos.habilitado ? '' : AVISO_DELIVERY;
  contenido.dataset.estado = estadoPanel(datos);
  if (!datos.perfil) {
    const modalidad = campo('Modalidad', ['independiente', 'asociado']), nombre = campo('Nombre público'), telefono = campo('Teléfono', null, 'tel');
    nombre.input.required = telefono.input.required = true; nombre.input.maxLength = 100; telefono.input.maxLength = 25;
    formulario('Registro de repartidor', [modalidad, nombre, telefono], () => rpc('repartidor_registrarse', { p_modalidad: modalidad.input.value, p_nombre_publico: nombre.input.value, p_telefono: telefono.input.value })); return;
  }
  contenido.append(el('p', `${datos.perfil.nombre_publico} · ${datos.perfil.estado}`));
  if (datos.perfil.motivo) contenido.append(el('p', datos.perfil.motivo));
  contenido.append(boton(datos.perfil.disponible ? 'Dejar de estar disponible' : 'Estar disponible', () => accion('repartidor_disponibilidad', { p_disponible: !datos.perfil.disponible })));
  const tipo = campo('Tipo de vehículo', ['moto', 'auto', 'bicicleta', 'camioneta']), placas = campo('Placas (opcional)'), descripcion = campo('Descripción');
  placas.input.maxLength = 20; descripcion.input.maxLength = 300;
  formulario('Vehículos', [tipo, placas, descripcion], () => rpc('repartidor_guardar_vehiculo', { p_tipo: tipo.input.value, p_placas: placas.input.value || null, p_descripcion: descripcion.input.value || null }));
  for (const v of datos.vehiculos) {
    const fila = el('div', undefined, 'at-card'); fila.append(el('p', `${v.tipo} · ${v.placas || 'Sin placas'} · ${v.descripcion || ''} · ${v.activo ? 'activo' : 'inactivo'}`));
    fila.append(boton(v.activo ? 'Desactivar vehículo' : 'Activar vehículo', () => accion('repartidor_guardar_vehiculo', { p_id: v.id, p_tipo: v.tipo, p_placas: v.placas, p_descripcion: v.descripcion, p_activo: !v.activo }))); contenido.append(fila);
  }
  const documento = campo('Tipo de documento', ['identificacion', 'licencia', 'tarjeta_circulacion', 'seguro']), vence = campo('Vence el (opcional)', null, 'date'), notas = campo('Notas (sin números de identidad)'); notas.input.maxLength = 500;
  formulario('Documentos: solo metadatos, sin archivos', [documento, vence, notas], () => rpc('repartidor_registrar_documento', { p_tipo: documento.input.value, p_vence_en: vence.input.value || null, p_notas: notas.input.value || null }));
  for (const d of datos.documentos) contenido.append(el('p', `${d.tipo}: ${d.estado} · ${d.vence_en || 'Sin vencimiento'} · ${d.notas || ''}`));
  const busqueda = campo('Buscar refaccionaria por nombre');
  const resultados = el('div');
  const form = formulario('Vínculos con negocios', [busqueda], async () => {
    const turno = generacion;
    // El catálogo público existente aplica sus propias políticas de publicación y modo demo.
    const termino = busqueda.input.value.trim();
    if (termino.length < 2) throw new Error('Escribe al menos dos letras.');
    const { data, error } = await supabaseClient.from('refaccionarias').select('id,nombre_comercial').ilike('nombre_comercial', `%${termino.replaceAll('%', '').replaceAll('_', '')}%`).not('publicado_en', 'is', null).limit(20);
    if (error) throw error;
    if (turno !== generacion) return;
    resultados.replaceChildren();
    for (const r of data) resultados.append(boton(`Solicitar vínculo con ${r.nombre_comercial}`, () => accion('repartidor_solicitar_vinculo', { p_refaccionaria_id: r.id })));
    if (!data.length) resultados.append(el('p', 'No encontramos negocios con ese nombre.'));
    // La búsqueda conserva los resultados y no recarga el formulario.
  }, false);
  form.querySelector('button').textContent = 'Buscar'; form.append(resultados);
  for (const v of datos.vinculos) contenido.append(el('p', `${v.nombre} · ${v.estado}`));
  if (datos.oferta && datos.habilitado) {
    const o = datos.oferta, bloque = el('section', undefined, 'at-card');
    bloque.append(el('h3', `Oferta: parte #${o.sub_orden_id} · ${o.refaccionaria || ''}`), el('p', `Ganancia registrada al entregar (sin IVA): $${o.pago_repartidor}`));
    const cuenta = el('p'); bloque.append(cuenta);
    const aceptar = boton('Aceptar oferta', () => accion('repartidor_aceptar_oferta', { p_oferta: o.id }));
    const rechazar = boton('Rechazar oferta', () => accion('repartidor_rechazar_oferta', { p_oferta: o.id }));
    const desfase = Date.parse(datos.servidor_en) - Date.now();
    const tick = () => { const n = segundosOferta(o.expira_en, Date.now() + desfase); cuenta.textContent = `Oferta vigente durante ${n} segundos`; aceptar.disabled = rechazar.disabled = n === 0; };
    tick(); reloj = setInterval(tick, 1000); bloque.append(aceptar, rechazar); contenido.prepend(bloque);
  }
  if (datos.entrega) mostrarEntrega(datos);
  contenido.append(el('h3', `Ganancias registradas: $${datos.ganancias}`), el('p', 'Este registro no representa un pago ni una transferencia.'), el('h3', 'Historial (últimas 50 entregas)'));
  for (const e of datos.historial) contenido.append(el('p', `Parte #${e.sub_orden_id} · ${e.estado} · $${e.pago_repartidor}`));
}
function mostrarEntrega(datos) {
  const e = datos.entrega, bloque = el('section', undefined, 'at-card');
  bloque.append(el('h3', `Entrega #${e.id}: ${e.estado}`), el('p', e.refaccionaria || ''), el('p', e.destino_texto || 'Destino por coordenadas'));
  if (e.estado === 'asignada') {
    const origen = urlNavegacion(e.origen_lat, e.origen_lng);
    if (origen) { const enlace = el('a', 'Navegar al negocio para recoger', 'at-btn'); enlace.href = origen; enlace.target = '_blank'; enlace.rel = 'noopener noreferrer'; bloque.append(enlace); }
  }
  const url = urlNavegacion(e.destino_lat, e.destino_lng);
  if (url && e.estado === 'recogida') { const enlace = el('a', 'Navegar al destino', 'at-btn'); enlace.href = url; enlace.target = '_blank'; enlace.rel = 'noopener noreferrer'; bloque.append(enlace); }
  if (datos.habilitado && e.estado === 'asignada') bloque.append(boton('Confirmar recogida', () => accion('repartidor_confirmar_recogida', { p_entrega: e.id })));
  if (datos.habilitado && e.estado === 'recogida') {
    bloque.append(boton('Compartir ubicación durante esta entrega', () => iniciarGPS(e.id, datos.intervalo_ubicacion_segundos)), boton('Detener ubicación', async () => { detenerGPS(); aviso.textContent = 'Ubicación detenida.'; }));
    bloque.append(boton('Confirmar con código del cliente', async () => {
      const turno = generacion;
      const codigo = await pedirCodigo({ titulo: 'Confirmar entrega', etiqueta: 'Código de 6 dígitos del cliente', obligatorio: true, maximo: 6, validar: v => /^\d{6}$/.test(v) || 'Ingresa 6 dígitos.' });
      if (codigo === null || turno !== generacion) return;
      const r = await rpc('repartidor_confirmar_entrega', { p_entrega: e.id, p_codigo: codigo });
      if (turno !== generacion) return;
      if (!r.ok) { aviso.textContent = r.intentos_restantes ? `Código incorrecto. Intentos restantes: ${r.intentos_restantes}` : 'Código bloqueado. El cliente debe regenerarlo desde Mi cuenta.'; return; }
      detenerGPS(); await cargar();
    }));
  }
  contenido.prepend(bloque);
}
function iniciarGPS(entrega, intervalo) {
  if (!navigator.geolocation) { aviso.textContent = 'Este dispositivo no permite compartir ubicación.'; return; }
  if (vigilancia !== null) return;
  const turno = generacion;
  vigilancia = navigator.geolocation.watchPosition(async posicion => {
    if (turno !== generacion || panelDatos?.entrega?.id !== entrega || panelDatos?.entrega?.estado !== 'recogida' || !panelDatos.habilitado || enviando) return;
    if (!posicionAceptable(posicion.coords)) { aviso.textContent = 'Esperando una ubicación con precisión de hasta 1000 m.'; return; }
    if (Date.now() - ultimoEnvio < intervalo * 1000) return;
    enviando = true; ultimoEnvio = Date.now();
    try {
      await rpc('repartidor_reportar_ubicacion', { p_entrega: entrega, p_lat: posicion.coords.latitude, p_lng: posicion.coords.longitude, p_precision_m: posicion.coords.accuracy });
      if (turno === generacion) aviso.textContent = 'Ubicación enviada.';
    } catch (err) { if (turno === generacion) { detenerGPS(); aviso.textContent = mensajeDelivery(err); } }
    finally { enviando = false; }
  }, () => { detenerGPS(); aviso.textContent = 'No pudimos obtener la ubicación. Revisa el permiso del dispositivo.'; }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}

export async function abrirVinculosNegocio(refaccionaria) {
  ++generacion; limpiar(); foco = document.activeElement; panel.showModal(); contenido.replaceChildren(); aviso.textContent = 'Cargando vínculos…';
  const turno = generacion;
  try {
    const filas = await rpc('negocio_repartidores', { p_refaccionaria_id: refaccionaria });
    if (turno !== generacion) return;
    aviso.textContent = filas.length ? '' : 'No hay solicitudes de vínculo.';
    for (const v of filas) {
      const fila = el('section', undefined, 'at-card'); fila.append(el('p', `${v.nombre_publico} · ${v.modalidad} · ${v.vinculo} · ${v.disponible ? 'disponible' : 'no disponible'}`));
      for (const decision of v.vinculo === 'solicitada' ? ['activa', 'rechazada'] : v.vinculo === 'activa' ? ['revocada'] : []) fila.append(boton(({ activa: 'Aprobar vínculo', rechazada: 'Rechazar vínculo', revocada: 'Revocar vínculo' })[decision], async () => {
        await rpc('negocio_resolver_vinculo_repartidor', { p_repartidor: v.repartidor, p_refaccionaria_id: refaccionaria, p_decision: decision }); await abrirVinculosNegocio(refaccionaria);
      })); contenido.append(fila);
    }
  } catch (err) { if (turno === generacion) aviso.textContent = mensajeDelivery(err); }
}
export async function mostrarSeguimientoCliente(suborden) {
  ++generacion; limpiar(); foco = document.activeElement; panel.showModal(); contenido.replaceChildren(); aviso.textContent = 'Cargando seguimiento…';
  const titulo = el('p'), base = el('div', undefined, 'at-delivery-mapa'); contenido.append(titulo, base);
  const turno = generacion;
  const actualizar = async () => {
    try {
      const dato = await rpc('cliente_seguimiento_entrega', { p_sub_orden_id: suborden });
      if (turno !== generacion) return;
      titulo.textContent = dato ? `${dato.estado} · ${dato.nombre_publico}` : 'Sin repartidor asignado';
      if (dato?.estado !== 'recogida' || !posicionAceptable({ latitude: dato.ultima_lat, longitude: dato.ultima_lng, accuracy: 0 })) {
        mapa?.remove(); mapa = null; marcador = null; aviso.textContent = 'La ubicación está disponible solo durante el trayecto y después del primer envío.'; return;
      }
      const L = globalThis.L, config = construirConfigTeselas(CONFIG_MAPAS);
      if (!L || !config.url) { aviso.textContent = 'El mapa no está disponible en este momento.'; return; }
      aviso.textContent = `Última ubicación: ${new Date(dato.ultima_en).toLocaleTimeString('es-MX')}`;
      const punto = [dato.ultima_lat, dato.ultima_lng];
      if (!mapa) { mapa = L.map(base).setView(punto, 15); L.tileLayer(config.url, { ...config.opciones, attribution: config.atribucion }).addTo(mapa); marcador = L.marker(punto, { alt: 'Ubicación del repartidor', title: 'Ubicación del repartidor' }).addTo(mapa); }
      else { marcador.setLatLng(punto); mapa.panTo(punto); }
    } catch (err) { if (turno === generacion) { mapa?.remove(); mapa = null; marcador = null; aviso.textContent = mensajeDelivery(err); } }
  };
  await actualizar(); if (turno === generacion) seguimiento = setInterval(actualizar, 15000);
}
function iniciar() {
  panel = nodo('repartidor-panel'); contenido = nodo('repartidor-contenido'); aviso = nodo('repartidor-estado');
  if (!panel) return;
  nodo('repartidor-abrir')?.addEventListener('click', () => abrirRepartidor().catch(e => { aviso.textContent = mensajeDelivery(e); }));
  nodo('repartidor-cerrar').addEventListener('click', cerrarRepartidor);
  panel.addEventListener('cancel', e => { e.preventDefault(); e.stopPropagation(); cerrarRepartidor(); });
  window.addEventListener('autotech:sesion', cerrarRepartidor);
  window.addEventListener('pagehide', cerrarRepartidor);
}
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
}
