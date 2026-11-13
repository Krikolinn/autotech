// AutoTech Delivery. Datos personales solo en memoria y texto de BD mediante textContent.
import { supabaseClient, SUPABASE_URL, SUPABASE_ANON_KEY } from './app.js';
import { currentUser } from './auth.js';
import { conDisparador, solicitarTexto } from './dialogos.js';
import { AVISO_DELIVERY, mensajeDelivery, segundosOferta, posicionAceptable, urlNavegacion, estadoPanel, rutaDocumento, csvLiquidaciones } from './repartidor-core.js';
import { construirConfigTeselas } from './logistics-core.js';
import { CONFIG_MAPAS } from './config-publica.js';

const el = (tipo, texto, clase = '') => {
  const n = document.createElement(tipo); n.className = clase;
  if (texto !== undefined) n.textContent = texto;
  return n;
};
let generacion = 0, panelDatos, reloj, sondeo, vigilancia = null, enviando = false, ultimoEnvio = 0, foco, mapa, marcador, seguimiento;
let panel, contenido, aviso;
let sonido = false, consultandoOferta = false, audioAvisos = null;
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
  clearInterval(reloj); clearInterval(sondeo); sondeo = null; clearInterval(seguimiento); detenerGPS();
  mapa?.remove(); mapa = null; marcador = null; panelDatos = null;
}
export function cerrarRepartidor() {
  ++generacion; limpiar(); sonido = false; audioAvisos?.close(); audioAvisos = null; panel?.close(); contenido?.replaceChildren(); foco?.focus();
}
export async function abrirRepartidor() {
  if (!currentUser) return;
  ++generacion; limpiar(); foco = document.activeElement; panel.showModal();
  const turno = generacion;
  await cargar();
  if (turno !== generacion || !panel.open) return;
  const permisos = await rpc('mis_permisos_internos');
  if (turno !== generacion || !panel.open) return;
  if (permisos?.superadmin || permisos?.permisos?.some(p => ['revisar_repartidores', 'supervisor_operaciones'].includes(p))) {
    contenido.prepend(boton('Panel interno de Delivery', async () => {
      clearInterval(sondeo); sondeo = null; detenerGPS(); panelDatos = null; contenido.replaceChildren();
      if (permisos.superadmin || permisos.permisos?.includes('revisar_repartidores')) await montarRevisionRepartidores(contenido);
      if (permisos.superadmin || permisos.permisos?.includes('supervisor_operaciones')) await montarLiquidacionesInternas(contenido);
    }));
  }
  sondeo = setInterval(() => { if (!document.hidden && panel.open && panelDatos?.perfil?.disponible) actualizarOferta(); }, 15000);
}
async function actualizarOferta() {
  if (consultandoOferta || !panel.open || !panelDatos?.perfil?.disponible) return;
  consultandoOferta = true;
  const turno = generacion;
  try {
    const nuevo = await rpc('repartidor_mi_panel');
    if (turno !== generacion || !panel.open) return;
    if (sonido && nuevo.oferta && nuevo.oferta.id !== panelDatos?.oferta?.id) {
      if (audioAvisos) { const o = audioAvisos.createOscillator(); const g = audioAvisos.createGain(); g.gain.value = 0.05; o.connect(g); g.connect(audioAvisos.destination); o.start(); o.stop(audioAvisos.currentTime + 0.2); o.onended = () => { o.disconnect(); g.disconnect(); }; }
    }
    if (JSON.stringify([nuevo.oferta, nuevo.entrega, nuevo.perfil, nuevo.habilitado]) !== JSON.stringify([panelDatos?.oferta, panelDatos?.entrega, panelDatos?.perfil, panelDatos?.habilitado])) await cargar();
  } catch (e) { if (turno === generacion) { detenerGPS(); aviso.textContent = mensajeDelivery(e); } }
  finally { consultandoOferta = false; }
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
  contenido.append(boton(sonido ? 'Desactivar aviso sonoro' : 'Activar aviso sonoro', async () => {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!sonido && Audio) { audioAvisos ??= new Audio(); await audioAvisos.resume(); sonido = true; }
    else sonido = false;
    await cargar();
  }));
  contenido.append(boton(datos.perfil.disponible ? 'Dejar de estar disponible' : 'Estar disponible', () => accion('repartidor_disponibilidad', { p_disponible: !datos.perfil.disponible })));
  const tipo = campo('Tipo de vehículo', ['moto', 'auto', 'bicicleta', 'camioneta']), placas = campo('Placas (opcional)'), descripcion = campo('Descripción');
  placas.input.maxLength = 20; descripcion.input.maxLength = 300;
  formulario('Vehículos', [tipo, placas, descripcion], () => rpc('repartidor_guardar_vehiculo', { p_tipo: tipo.input.value, p_placas: placas.input.value || null, p_descripcion: descripcion.input.value || null }));
  for (const v of datos.vehiculos) {
    const fila = el('div', undefined, 'at-card'); fila.append(el('p', `${v.tipo} · ${v.placas || 'Sin placas'} · ${v.descripcion || ''} · ${v.activo ? 'activo' : 'inactivo'}`));
    fila.append(boton(v.activo ? 'Desactivar vehículo' : 'Activar vehículo', () => accion('repartidor_guardar_vehiculo', { p_id: v.id, p_tipo: v.tipo, p_placas: v.placas, p_descripcion: v.descripcion, p_activo: !v.activo }))); contenido.append(fila);
  }
  const documento = campo('Tipo de documento', ['identificacion', 'licencia', 'tarjeta_circulacion', 'seguro']), vence = campo('Vence el (opcional)', null, 'date'), notas = campo('Notas (sin números de identidad)'); notas.input.maxLength = 500;
  const archivo = campo('Archivo privado (JPG, PNG o PDF, máximo 5 MB)', null, 'file');
  archivo.input.accept = 'image/jpeg,image/png,application/pdf'; archivo.input.required = true;
  formulario('Documentos privados', [documento, vence, archivo], async () => {
    const fichero = archivo.input.files[0];
    const ruta = rutaDocumento(documento.input.value, fichero, currentUser.id, crypto.randomUUID());
    const bucket = supabaseClient.storage.from('repartidor-documentos');
    const { error } = await bucket.upload(ruta, fichero, { contentType: fichero.type, upsert: false, cacheControl: '0' });
    if (error) throw error;
    try { await rpc('repartidor_adjuntar_documento', { p_tipo: documento.input.value, p_ruta: ruta, p_vence_en: vence.input.value || null }); }
    catch (e) { await bucket.remove([ruta]); throw e; }
  });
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
  contenido.append(el('h3', 'Liquidaciones'));
  for (const l of datos.liquidaciones ?? []) contenido.append(el('p', `#${l.id} · ${l.periodo_inicio} a ${l.periodo_fin} · $${l.total} · ${l.estado}`));
  contenido.append(boton('Exportar liquidaciones CSV', async () => descargarLiquidaciones(datos.liquidaciones ?? [])));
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
    const modalidad = campo('Modalidad', ['envio_directo', 'auxilio_vial_express']);
    const base = campo('Base', null, 'number'), km = campo('Por km', null, 'number'), minimo = campo('Mínimo', null, 'number'), porcentaje = campo('Porcentaje del repartidor', null, 'number'), desde = campo('Vigente desde', null, 'datetime-local');
    for (const c of [base, km, minimo, porcentaje]) { c.input.required = true; c.input.min = '0'; c.input.step = '0.01'; }
    porcentaje.input.max = '100'; desde.input.required = true;
    formulario('Tarifas de entrega', [modalidad, base, km, minimo, porcentaje, desde], async () => {
      await rpc('negocio_guardar_tarifa_delivery', { p_refaccionaria_id: refaccionaria, p_modalidad: modalidad.input.value, p_base: Number(base.input.value), p_por_km: Number(km.input.value), p_minimo: Number(minimo.input.value), p_porcentaje: Number(porcentaje.input.value), p_desde: new Date(desde.input.value).toISOString() });
      await abrirVinculosNegocio(refaccionaria);
    }, false);
    const { data: tarifas, error: errorTarifas } = await supabaseClient.from('delivery_tarifas').select('*').eq('refaccionaria_id', refaccionaria).order('vigente_desde', { ascending: false });
    if (errorTarifas) throw errorTarifas;
    if (turno !== generacion) return;
    for (const t of tarifas) {
      contenido.append(el('p', `${t.modalidad} · base $${t.base} · $${t.por_km}/km · mínimo $${t.minimo} · ${t.porcentaje_repartidor}% · ${t.vigente_desde} · ${t.activa ? 'activa' : 'inactiva'}`));
      contenido.append(boton(t.activa ? 'Desactivar tarifa' : 'Activar tarifa', async () => {
        await rpc('negocio_guardar_tarifa_delivery', { p_refaccionaria_id: refaccionaria, p_id: t.id, p_modalidad: t.modalidad, p_base: t.base, p_por_km: t.por_km, p_minimo: t.minimo, p_porcentaje: t.porcentaje_repartidor, p_desde: t.vigente_desde, p_activa: !t.activa });
        await abrirVinculosNegocio(refaccionaria);
      }));
    }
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
  document.addEventListener('visibilitychange', () => { if (!document.hidden && panel.open && sondeo && panelDatos?.perfil?.disponible) actualizarOferta(); });
}
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
}

// Sin URL firmadas: cada apertura se autoriza y audita en el servidor con la sesión vigente del revisor; el archivo
// llega con no-store y solo vive como blob local, que se revoca al minuto.
export async function abrirDocumentoRepartidor(documentoId, motivo = 'revision_documental') {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session?.access_token) throw new Error('Inicia sesión de nuevo.');
  const res = await fetch(`${SUPABASE_URL}/functions/v1/documento-repartidor`, { method: 'POST', cache: 'no-store',
    headers: { Authorization: `Bearer ${session.access_token}`, apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ documento_id: documentoId, motivo }) });
  if (!res.ok) throw new Error(res.status === 403 ? 'No tienes acceso a este documento o tu sesión fue revocada.' : 'El documento no está disponible.');
  const url = URL.createObjectURL(await res.blob());
  const enlace = document.createElement('a'); enlace.href = url; enlace.target = '_blank'; enlace.rel = 'noopener noreferrer'; enlace.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function descargarLiquidaciones(filas) {
  const url = URL.createObjectURL(new Blob([csvLiquidaciones(filas)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = 'liquidaciones-delivery.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function montarLiquidacionesInternas(destino) {
  const bloque = el('section', undefined, 'at-card'); bloque.append(el('h3', 'Liquidaciones'));
  const avisoLocal = el('p', 'Registra transferencias realizadas fuera de AutoTech.'); bloque.append(avisoLocal); destino.append(bloque);
  const ejecutar = async tarea => { try { await tarea(); await recargar(); } catch (e) { avisoLocal.textContent = mensajeDelivery(e); } };
  const inicio = campo('Periodo inicio', null, 'date'), fin = campo('Periodo fin (incluido)', null, 'date');
  bloque.append(inicio.etiqueta, fin.etiqueta);
  const generar = el('button', 'Generar borradores', 'at-btn'); generar.type = 'button'; generar.onclick = () => conDisparador(generar, () => ejecutar(() => rpc('interno_generar_liquidaciones', { p_inicio: inicio.input.value, p_fin: fin.input.value })), generar); bloque.append(generar);
  const lista = el('div'); bloque.append(lista);
  async function recargar() {
    const filas = await rpc('interno_listar_liquidaciones');
    if (!bloque.isConnected) return;
    lista.replaceChildren();
    const csv = el('button', 'Exportar CSV', 'at-btn'); csv.type = 'button'; csv.onclick = () => descargarLiquidaciones(filas); lista.append(csv);
    for (const l of filas) {
      const fila = el('div'); fila.append(el('p', `#${l.id} · ${l.repartidor} · ${l.periodo_inicio} a ${l.periodo_fin} · $${l.total} · ${l.estado}`));
      const accionLocal = (texto, tarea) => { const b = el('button', texto, 'at-btn'); b.type = 'button'; b.onclick = () => conDisparador(b, () => ejecutar(tarea), b); fila.append(b); };
      if (l.estado === 'borrador') accionLocal('Aprobar (otra persona)', () => rpc('interno_aprobar_liquidacion', { p_id: l.id }));
      if (l.estado === 'aprobada') {
        const referencia = campo('Referencia de transferencia externa'); referencia.input.maxLength = 200; fila.append(referencia.etiqueta);
        accionLocal('Registrar transferencia realizada', () => rpc('interno_marcar_liquidacion_pagada', { p_id: l.id, p_referencia: referencia.input.value }));
      }
      if (['borrador', 'aprobada'].includes(l.estado)) accionLocal('Anular y liberar entregas', () => rpc('interno_anular_liquidacion', { p_id: l.id }));
      lista.append(fila);
    }
  }
  await recargar();
}

export async function montarRevisionRepartidores(destino) {
  const bloque = el('section', undefined, 'at-card'); bloque.append(el('h3', 'Revisión de repartidores')); destino.append(bloque);
  const estado = el('p'); bloque.append(estado); const lista = el('div'); bloque.append(lista);
  async function recargar() {
    const filas = await rpc('interno_listar_repartidores');
    if (!bloque.isConnected) return;
    lista.replaceChildren();
    for (const r of filas) {
      const fila = el('article'); fila.append(el('h4', `${r.nombre_publico} · ${r.estado}`));
      const control = (texto, tarea) => { const b = el('button', texto, 'at-btn'); b.type = 'button'; b.onclick = () => conDisparador(b, async () => { try { await tarea(); await recargar(); } catch (e) { estado.textContent = mensajeDelivery(e); } }, b); fila.append(b); };
      for (const v of r.vehiculos) fila.append(el('p', `${v.tipo} · ${v.activo ? 'activo' : 'inactivo'} · ${v.placas || ''}`));
      for (const d of r.documentos) {
        fila.append(el('p', `${d.tipo} · ${d.estado} · ${d.vence_en || 'Sin vencimiento'}`));
        if (d.archivo_ruta) control('Abrir archivo privado (acceso registrado)', () => abrirDocumentoRepartidor(d.id));
        const notas = campo('Notas de revisión'); notas.input.maxLength = 500; fila.append(notas.etiqueta);
        if (d.archivo_ruta) control('Aprobar documento', () => rpc('interno_revisar_documento_repartidor', { p_documento: d.id, p_decision: 'aprobado', p_notas: notas.input.value || null }));
        control('Rechazar documento', () => rpc('interno_revisar_documento_repartidor', { p_documento: d.id, p_decision: 'rechazado', p_notas: notas.input.value || null }));
      }
      const motivo = campo('Motivo de revisión del repartidor'); motivo.input.maxLength = 500; fila.append(motivo.etiqueta);
      for (const decision of ['aprobado', 'suspendido', 'rechazado']) control(`Repartidor: ${decision}`, () => rpc('interno_revisar_repartidor', { p_usuario: r.usuario_id, p_decision: decision, p_motivo: motivo.input.value || null }));
      lista.append(fila);
    }
  }
  await recargar();
}
