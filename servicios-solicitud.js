/* Adaptador local de la interfaz de auxilio. El sondeo se coordina en avisos.js. */
import { supabaseClient, showToast } from './app.js';
import { currentUser, currentRole } from './auth.js';
import { escapeHTML } from './logistics-core.js';
import { obtenerCoordenadasCliente, iniciarUbicacionManual } from './logistics-ecosystem.js';
import { SERVICIO_NO_ACTIVADO, mensajeErrorServicio, categoriasPermitidas, validarSolicitud, validarOferta,
  htmlAvisoSeguridad, htmlMisSolicitudes, htmlBandejaProveedor } from './servicios-core.js';

const leerAvisos = (clave, tarea) => window.AvisosModule?.lecturaCompartida(clave, tarea) ?? tarea();

let iniciado = false;
let noActivado = false;
let ocupado = false;
let operacion = 0;
let usuario = null;
let versionSesion = 0;
let consultaCliente = 0;
let consultaBandeja = 0;
let consultaPersonal = 0;
let categorias = [];
let solicitudes = [];
let establecimientos = [];
let codigos = Object.create(null);
let focoAnterior = null;
let rolConsultado = null;
const OBSOLETA = Symbol('consulta de otra sesión o establecimiento');
const el = id => document.getElementById(id);
const establecimientoId = () => el('servicios-establecimiento').value;
const rolSesion = () => currentUser?.id === usuario?.id ? currentRole : null;
const modal = () => el('servicios-proveedor-modal');
const ponerResultado = (id, texto) => { el(id).textContent = texto; };
const nombresCategoria = () => Object.fromEntries(categorias.map(c => [c.clave, c.nombre]));

function cerrarPanel() {
  modal().classList.add('hidden');
  if (focoAnterior?.isConnected && !focoAnterior.hidden) focoAnterior.focus();
}
function fallo(error, destino) {
  if (error === OBSOLETA) return;
  const mensaje = mensajeErrorServicio(error);
  if (mensaje === SERVICIO_NO_ACTIVADO) {
    if (!noActivado) console.warn('[Servicios] ' + SERVICIO_NO_ACTIVADO);
    noActivado = true;
    codigos = Object.create(null);
    solicitudes = [];
    for (const nodo of document.querySelectorAll('[data-servicios-operacion]')) nodo.hidden = true;
    el('servicios-mis-solicitudes').replaceChildren();
    el('servicios-bandeja').replaceChildren();
    ponerResultado('servicios-aviso', mensaje);
    ponerResultado('servicios-proveedor-resultado', mensaje);
    // Estado esperado mientras no se activen las migraciones: aviso en la sección, sin toast para cada visitante.
    return;
  }
  ponerResultado(destino, mensaje);
  showToast(mensaje, 'warning');
}
async function rpc(nombre, argumentos) {
  if (noActivado || !usuario) throw OBSOLETA;
  const version = versionSesion;
  const { data, error } = await supabaseClient.rpc(nombre, argumentos);
  if (version !== versionSesion) throw OBSOLETA;
  if (error) throw error;
  return data;
}
async function rpcCompartida(clave, nombre, argumentos) {
  const { data, error } = await leerAvisos(clave, async () => ({ data: await rpc(nombre, argumentos) }));
  if (error) throw error;
  return data;
}
async function ejecutar(tarea, destino = 'servicios-resultado', boton = null) {
  if (ocupado || noActivado) return;
  ocupado = true;
  const turno = ++operacion;
  const version = versionSesion;
  const selector = el('servicios-establecimiento');
  if (boton) boton.disabled = true;
  selector.disabled = true;
  try { await tarea(); }
  catch (error) { if (version === versionSesion) fallo(error, destino); }
  finally {
    if (turno === operacion) {
      ocupado = false;
      if (boton) boton.disabled = false;
      selector.disabled = false;
      actualizarSeguridad();
    }
  }
}
function hayPeligro() {
  // La pregunta agrupa vía rápida/carril: por precaución ambos requieren confirmación.
  return el('servicios-seguro').value === 'no' || el('servicios-via').checked;
}
function actualizarSeguridad() {
  const peligro = hayPeligro();
  el('servicios-seguridad').hidden = !peligro;
  el('servicios-enviar').disabled = ocupado || noActivado || !usuario || !categorias.length
    || !el('servicios-seguro').value || (peligro && !el('servicios-emergencia').checked);
}
function actualizarCategorias() {
  const selector = el('servicios-categoria');
  const anterior = selector.value;
  const permitidas = categoriasPermitidas(categorias, { enViaRapida: el('servicios-via').checked });
  selector.innerHTML = '<option value="">Elige un servicio</option>' + permitidas.map(c =>
    `<option value="${escapeHTML(c.clave)}">${escapeHTML(c.nombre)}</option>`).join('');
  if (permitidas.some(c => c.clave === anterior)) selector.value = anterior;
  avisoCategoria();
}
function avisoCategoria() {
  const categoria = categorias.find(c => c.clave === el('servicios-categoria').value);
  ponerResultado('servicios-categoria-aviso', el('servicios-via').checked
    ? 'En vía rápida o carril de circulación solo se ofrece grúa o traslado a taller.'
    : categoria && !categoria.apto_en_via && !categoria.requiere_remolque
      ? 'Esta categoría no es apta para trabajar en vía. Si estás en carretera, solicita grúa o traslado a taller.' : '');
}
function pintarSolicitudes() {
  el('servicios-mis-solicitudes').innerHTML = htmlMisSolicitudes(solicitudes, { codigos, nombresCategoria: nombresCategoria() });
}
export async function actualizarMisSolicitudes(datosAvisos) {
  if (!usuario || usuario.id !== currentUser?.id || noActivado) return;
  const version = versionSesion;
  const consulta = ++consultaCliente;
  const datos = datosAvisos ?? await rpcCompartida('auxilio-cliente', 'cliente_mis_solicitudes', { p_limite: 20 });
  if (version !== versionSesion || usuario?.id !== currentUser?.id || consulta !== consultaCliente || noActivado) return;
  solicitudes = datos ?? [];
  // No conservar códigos de servicios que terminaron entre actualizaciones.
  const activos = new Set(solicitudes.filter(s => ['aceptada', 'en_camino', 'en_servicio'].includes(s.estado)).map(s => String(s.id)));
  for (const id of Object.keys(codigos)) if (!activos.has(id)) delete codigos[id];
  pintarSolicitudes();
}
async function cargarPersonal() {
  if (!usuario || noActivado) return;
  const consulta = ++consultaPersonal;
  const version = versionSesion;
  const idUsuario = usuario.id;
  const { data, error } = await supabaseClient.from('personal_establecimiento')
    .select('establecimiento_id, rol_negocio, establecimientos_servicio(id,nombre)').eq('usuario_id', idUsuario).eq('activo', true);
  if (version !== versionSesion || consulta !== consultaPersonal || noActivado) return;
  // El rol se consulta después de la lectura para recoger el binding vivo de auth.js.
  const rol = rolSesion();
  rolConsultado = rol;
  let lista;
  if (rol === 'superadmin') {
    const respuesta = await supabaseClient.from('establecimientos_servicio').select('id,nombre').order('nombre');
    if (version !== versionSesion || consulta !== consultaPersonal || noActivado) return;
    if (respuesta.error) throw respuesta.error;
    lista = respuesta.data ?? [];
  } else {
    if (error) throw error;
    lista = (data ?? []).map(f => ({ id: f.establecimiento_id, rol_negocio: f.rol_negocio, nombre: f.establecimientos_servicio?.nombre ?? `Establecimiento ${f.establecimiento_id}` }));
  }
  if (version !== versionSesion || consulta !== consultaPersonal || noActivado) return;
  establecimientos = lista.filter((e, i) => lista.findIndex(x => String(x.id) === String(e.id)) === i);
  const selector = el('servicios-establecimiento');
  const anterior = selector.value;
  selector.innerHTML = establecimientos.map(e => `<option value="${escapeHTML(e.id)}">${escapeHTML(e.id)} · ${escapeHTML(e.nombre)}</option>`).join('');
  if (establecimientos.some(e => String(e.id) === anterior)) selector.value = anterior;
  el('servicios-panel').hidden = rol !== 'superadmin' && !establecimientos.length;
  if (!establecimientos.length) {
    el('servicios-bandeja').replaceChildren();
    ponerResultado('servicios-proveedor-resultado', 'No hay establecimientos disponibles para tu cuenta.');
    if (rol !== 'superadmin') cerrarPanel();
  }
}
export async function actualizarBandeja(datosAvisos) {
  if (!usuario || usuario.id !== currentUser?.id || noActivado) return;
  const version = versionSesion;
  const id = establecimientoId();
  window.PublicacionModule?.cargarPreparacionNegocio('servicios-preparacion', 'establecimiento', id);
  window.EquipoModule?.cargarEquipo('servicios-equipo', 'establecimiento', id,
    rolSesion() === 'superadmin' || establecimientos.some(e => String(e.id) === id && e.rol_negocio === 'admin'));
  if (!id || !establecimientos.some(e => String(e.id) === id)) return;
  const consulta = ++consultaBandeja;
  const datos = Array.isArray(datosAvisos)
    ? datosAvisos.find(b => String(b.establecimiento_id) === String(id))
    : await rpcCompartida(`prestador:${id}`, 'proveedor_bandeja_solicitudes', { p_establecimiento_id: id });
  if (!datos) return;
  if (version !== versionSesion || usuario?.id !== currentUser?.id || consulta !== consultaBandeja || id !== establecimientoId() || noActivado) return;
  el('servicios-bandeja').innerHTML = htmlBandejaProveedor(datos ?? {}, { establecimientoId: id, nombresCategoria: nombresCategoria() });
}
async function cambiarSesion(nuevoUsuario, forzar = false) {
  if (!forzar && usuario?.id === nuevoUsuario?.id) return;
  const version = ++versionSesion;
  ++operacion; ocupado = false;
  el('servicios-establecimiento').disabled = false;
  ++consultaCliente; ++consultaBandeja; ++consultaPersonal;
  usuario = nuevoUsuario;
  solicitudes = [];
  establecimientos = [];
  codigos = Object.create(null);
  rolConsultado = null;
  el('servicios-solicitud-form').reset();
  el('servicios-disponibilidad').reset();
  el('servicios-ubicacion-opciones').hidden = true;
  el('servicios-mis-solicitudes').replaceChildren();
  el('servicios-bandeja').replaceChildren();
  el('servicios-establecimiento').replaceChildren();
  window.PublicacionModule?.cargarPreparacionNegocio('servicios-preparacion', 'establecimiento', null);
  window.EquipoModule?.limpiarEquipo('servicios-equipo');
  el('servicios-panel').hidden = true;
  cerrarPanel();
  ponerResultado('servicios-resultado', '');
  ponerResultado('servicios-proveedor-resultado', '');
  el('servicios-solicitud-form').hidden = !usuario || noActivado;
  el('servicios-actualizar').hidden = !usuario || noActivado;
  ponerResultado('servicios-aviso', noActivado ? SERVICIO_NO_ACTIVADO : usuario ? '' : 'Inicia sesión para pedir ayuda');
  actualizarCategorias(); actualizarSeguridad();
  if (!usuario || noActivado) return;
  // Lecturas independientes; ningún fallo rompe los demás módulos.
  const resultados = await Promise.allSettled([actualizarMisSolicitudes(), cargarPersonal()]);
  if (version !== versionSesion) return;
  for (const resultado of resultados) if (resultado.status === 'rejected') fallo(resultado.reason, 'servicios-resultado');
}
async function enviarSolicitud(origenElegido = null) {
  if (!usuario) { ponerResultado('servicios-resultado', 'Inicia sesión para pedir ayuda'); return; }
  if (!el('servicios-seguro').value) return;
  const version = versionSesion;
  const origen = origenElegido ?? await obtenerCoordenadasCliente();
  if (version !== versionSesion) throw OBSOLETA;
  el('servicios-ubicacion-opciones').hidden = origen?.estado === 'confirmada';
  const validacion = validarSolicitud({
    categoria: categorias.find(c => c.clave === el('servicios-categoria').value),
    descripcion: el('servicios-descripcion').value, referencia: el('servicios-referencia').value,
    enViaRapida: el('servicios-via').checked, hayPeligro: hayPeligro(),
    emergenciaAtendida: el('servicios-emergencia').checked,
    consentimientoUbicacion: el('servicios-consentimiento').checked, origen,
  });
  if (!validacion.ok) { ponerResultado('servicios-resultado', validacion.errores.join(' ')); return; }
  const resultado = await rpc('cliente_crear_solicitud_servicio', { p_solicitud: validacion.solicitud });
  ponerResultado('servicios-resultado', resultado.estado === 'abierta'
    ? `Buscando prestador: ${resultado.proveedores_disponibles} disponibles`
    : resultado.estado === 'sin_cobertura'
      ? resultado.motivo === 'fuera_de_zona' ? 'Sin cobertura: tu ubicación está fuera de la zona atendida.' : 'Sin cobertura: no hay prestadores disponibles para esta categoría y ubicación.'
      : 'Solicitud registrada. Actualiza Mis solicitudes para ver su estado.');
  window.dispatchEvent(new CustomEvent('autotech:avisos-activar', { detail: { fuente: 'auxilio' } }));
  await actualizarMisSolicitudes();
}
async function accionCliente(boton) {
  const { accion, id } = boton.dataset;
  if (accion === 'aceptar') {
    if (!confirm('¿Aceptar esta oferta y compartir tu ubicación precisa con este prestador? El pago se acuerda directamente con él.')) return;
    await rpc('cliente_aceptar_oferta', { p_oferta_id: id });
  } else if (accion === 'rechazar') {
    await rpc('cliente_rechazar_oferta', { p_oferta_id: id, p_motivo: null });
  } else if (accion === 'cancelar') {
    if (!confirm('¿Cancelar esta solicitud de auxilio?')) return;
    await rpc('cliente_cancelar_solicitud', { p_solicitud_id: id, p_motivo: null });
    delete codigos[id];
  } else if (accion === 'codigo' || accion === 'regenerar') {
    const codigo = await rpc('cliente_codigo_cierre', { p_solicitud_id: id, p_regenerar: accion === 'regenerar' });
    codigos[id] = codigo;
  } else return;
  await actualizarMisSolicitudes();
}
async function formularioProveedor(formulario) {
  const { formulario: tipo, id } = formulario.dataset;
  const datos = new FormData(formulario);
  if (tipo === 'oferta') {
    const validacion = validarOferta(Object.fromEntries(datos));
    if (!validacion.ok) { ponerResultado('servicios-proveedor-resultado', validacion.errores.join(' ')); return; }
    if (formulario.dataset.establecimiento !== establecimientoId()) throw OBSOLETA;
    await rpc('proveedor_enviar_oferta', { p_solicitud_id: id, p_establecimiento_id: establecimientoId(), p_oferta: validacion.oferta });
  } else if (tipo === 'cancelar-proveedor') {
    const motivo = String(datos.get('motivo') ?? '').trim();
    if (!motivo) { fallo({ hint: 'motivo_obligatorio' }, 'servicios-proveedor-resultado'); return; }
    await rpc('proveedor_actualizar_solicitud', { p_solicitud_id: id, p_estado: 'cancelada_proveedor', p_motivo: motivo });
  } else if (tipo === 'completar') {
    const codigo = String(datos.get('codigo') ?? '').trim();
    if (!/^[0-9]{6}$/.test(codigo)) { ponerResultado('servicios-proveedor-resultado', 'Escribe el código de 6 dígitos del cliente.'); return; }
    const resultado = await rpc('proveedor_completar_servicio', { p_solicitud_id: id, p_codigo: codigo, p_cobro_reportado: datos.has('cobro_reportado') });
    if (resultado.ok !== true) {
      ponerResultado('servicios-proveedor-resultado', `Código incorrecto o bloqueado. Intentos restantes: ${resultado.intentos_restantes}. El cliente puede generar otro código.`);
      return;
    }
  } else return;
  ponerResultado('servicios-proveedor-resultado', tipo === 'oferta' ? 'Oferta enviada.'
    : tipo === 'completar' ? 'Servicio completado.' : 'Cambio registrado.');
  await actualizarBandeja();
}

export async function inicializarServicios() {
  if (iniciado) return;
  iniciado = true;
  el('servicios-seguridad-aviso').innerHTML = htmlAvisoSeguridad();
  el('servicios-solicitud-form').addEventListener('submit', evento => {
    evento.preventDefault();
    ejecutar(enviarSolicitud, 'servicios-resultado', el('servicios-enviar'));
  });
  for (const id of ['servicios-seguro', 'servicios-via']) el(id).addEventListener('change', () => {
    el('servicios-emergencia').checked = false;
    actualizarCategorias(); actualizarSeguridad();
  });
  el('servicios-emergencia').addEventListener('change', actualizarSeguridad);
  el('servicios-categoria').addEventListener('change', avisoCategoria);
  el('servicios-actualizar').addEventListener('click', evento => ejecutar(async () => {
    await actualizarMisSolicitudes(); await cargarPersonal();
  }, 'servicios-resultado', evento.currentTarget));
  el('servicios-mis-solicitudes').addEventListener('click', evento => {
    const boton = evento.target.closest('button[data-accion]');
    if (boton) ejecutar(() => accionCliente(boton), 'servicios-resultado', boton);
  });
  el('servicios-asesor').addEventListener('click', () => {
    if (el('chat-modal').classList.contains('hidden')) el('btn-asesor-ia').click();
  });
  el('servicios-gps').addEventListener('click', evento => ejecutar(async () => {
    const version = versionSesion;
    const origen = await obtenerCoordenadasCliente({ solicitarPermiso: true });
    if (version !== versionSesion) throw OBSOLETA;
    if (origen?.estado === 'confirmada') await enviarSolicitud(origen);
    else ponerResultado('servicios-resultado', 'No se confirmó tu ubicación. Puedes elegirla en el mapa.');
  }, 'servicios-resultado', evento.currentTarget));
  el('servicios-mapa').addEventListener('click', evento => ejecutar(async () => {
    const version = versionSesion;
    const abierto = await iniciarUbicacionManual();
    if (version !== versionSesion) throw OBSOLETA;
    if (!abierto) { ponerResultado('servicios-resultado', 'El mapa no está disponible. Intenta usar tu GPS.'); return; }
    ponerResultado('servicios-resultado', 'Confirma el punto en el mapa y vuelve aquí para enviar.');
  }, 'servicios-resultado', evento.currentTarget));
  el('servicios-panel').addEventListener('click', evento => ejecutar(async () => {
    focoAnterior = evento.currentTarget;
    modal().classList.remove('hidden');
    window.dispatchEvent(new CustomEvent('autotech:avisos-vista', { detail: { fuente: 'prestador' } }));
    el('servicios-proveedor-cerrar').focus();
    await actualizarBandeja();
  }, 'servicios-proveedor-resultado', evento.currentTarget));
  el('servicios-proveedor-cerrar').addEventListener('click', cerrarPanel);
  modal().addEventListener('keydown', evento => {
    if (evento.key === 'Escape') { evento.preventDefault(); evento.stopPropagation(); cerrarPanel(); }
    if (evento.key === 'Tab') {
      const controles = [...modal().querySelectorAll('button, select, input, textarea, a[href]')].filter(n => !n.disabled && n.getClientRects().length);
      const primero = controles[0], ultimo = controles.at(-1);
      if (evento.shiftKey && document.activeElement === primero) { evento.preventDefault(); ultimo?.focus(); }
      else if (!evento.shiftKey && document.activeElement === ultimo) { evento.preventDefault(); primero?.focus(); }
    }
  });
  el('servicios-establecimiento').addEventListener('change', () => {
    ++consultaBandeja;
    el('servicios-bandeja').replaceChildren();
    ponerResultado('servicios-proveedor-resultado', '');
    ejecutar(actualizarBandeja, 'servicios-proveedor-resultado');
  });
  el('servicios-bandeja-actualizar').addEventListener('click', evento => ejecutar(actualizarBandeja, 'servicios-proveedor-resultado', evento.currentTarget));
  el('servicios-disponibilidad').addEventListener('submit', evento => {
    evento.preventDefault();
    ejecutar(async () => {
      if (!establecimientoId()) return;
      await rpc('proveedor_declarar_disponibilidad', { p_establecimiento_id: establecimientoId(), p_estado: el('servicios-disponible').value, p_horas: Number(el('servicios-horas').value) });
      ponerResultado('servicios-proveedor-resultado', 'Disponibilidad declarada.');
      await actualizarBandeja();
    }, 'servicios-proveedor-resultado', evento.submitter);
  });
  el('servicios-bandeja').addEventListener('submit', evento => {
    const formulario = evento.target.closest('form[data-formulario]');
    if (!formulario) return;
    evento.preventDefault();
    ejecutar(() => formularioProveedor(formulario), 'servicios-proveedor-resultado', evento.submitter);
  });
  el('servicios-bandeja').addEventListener('click', evento => {
    const boton = evento.target.closest('button[data-accion]');
    if (!boton) return;
    ejecutar(async () => {
      const { accion, id } = boton.dataset;
      if (accion === 'copiar-coordenadas') {
        const version = versionSesion;
        try {
          await navigator.clipboard.writeText(boton.dataset.coordenadas);
          if (version === versionSesion) ponerResultado('servicios-proveedor-resultado', 'Coordenadas copiadas.');
        } catch {
          if (version === versionSesion) ponerResultado('servicios-proveedor-resultado', 'No se pudieron copiar las coordenadas. Abre la ubicación en tu app de mapas.');
        }
        return;
      }
      if (accion === 'retirar') await rpc('proveedor_retirar_oferta', { p_oferta_id: id });
      else if (['en_camino', 'en_servicio'].includes(accion)) await rpc('proveedor_actualizar_solicitud', { p_solicitud_id: id, p_estado: accion, p_motivo: null });
      else return;
      ponerResultado('servicios-proveedor-resultado', accion === 'retirar' ? 'Oferta retirada.' : 'Estado actualizado.');
      await actualizarBandeja();
    }, 'servicios-proveedor-resultado', boton);
  });
  // Releer el rol vivo cuando el usuario vuelve a esta sección.
  el('servicios-cliente').addEventListener('focusin', () => {
    if (usuario && rolSesion() !== rolConsultado && !noActivado) {
      cargarPersonal().catch(error => fallo(error, 'servicios-resultado'));
    }
  });
  try {
    const version = versionSesion;
    const { data, error } = await supabaseClient.from('categorias_servicio').select('clave,nombre,activa,orden,apto_en_via,requiere_remolque').eq('activa', true).order('orden');
    if (error) throw error;
    categorias = data ?? [];
    // Solo tras confirmar que SRV existe: sin migraciones, una única consulta de sondeo y nada más.
    supabaseClient.auth.onAuthStateChange((_evento, sesion) => {
      // Fuera del callback de auth para no bloquear operaciones de Supabase.
      setTimeout(() => cambiarSesion(sesion?.user ?? null).catch(error => fallo(error, 'servicios-resultado')), 0);
    });
    actualizarCategorias(); actualizarSeguridad();
    const respuesta = await supabaseClient.auth.getSession();
    if (respuesta.error) throw respuesta.error;
    if (version === versionSesion) await cambiarSesion(respuesta.data.session?.user ?? null, true);
  } catch (error) { fallo(error, 'servicios-resultado'); }
}
if (window.__modulosListos) inicializarServicios();
else window.addEventListener('autotech:modulos-listos', () => { inicializarServicios(); }, { once: true });
window.addEventListener('autotech:equipo', () => {
  if (usuario && !noActivado) cargarPersonal().then(() => actualizarBandeja()).catch(error => fallo(error, 'servicios-proveedor-resultado'));
});
