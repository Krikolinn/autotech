/* ============================================
   AUTOTECH PRO — inventory-excel.js
   ERP Inventory Management System
   ============================================ */

// ── IMPORTS ────────────────────────────────
import { supabaseClient, showToast, getProductById } from './app.js';
import { currentUser, currentRole } from './auth.js';
import { escapeHTML, argumentoInline } from './logistics-core.js';
import { normalizarMembresias, elegirNegocioActivo, movimientoPorAjuste } from './erp-negocio-core.js';
import { estadoDesdeConfig, configDesdeEstado, validarConfigHorario, htmlEditorHorario, fechaEnZona } from './erp-horario-core.js';
import { htmlBandejaPedidos, htmlVentasComisiones, htmlListaPersonal, htmlAuditoria, correoValido } from './erp-administracion-core.js';

import { AVISO_ALTA_NO_DISPONIBLE, esModuloAltaNoDisponible, htmlPanelAltas, accionesAlta, resumenAprobacionAlta } from './alta-comercial-core.js';

const leerAvisos = (clave, tarea) => globalThis.window?.AvisosModule?.lecturaCompartida(clave, tarea) ?? tarea();
// Fuera del navegador (pruebas) no hay window ni CustomEvent: los avisos simplemente no se emiten.
const emitirAviso = (nombre, fuente) => {
  if (typeof globalThis.window?.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(nombre, { detail: { fuente } }));
  }
};

// ── STATE MANAGEMENT ───────────────────────
let dashboardData = null;      // Cached financial metrics
let previewData = [];          // Staged import data
let currentProducts = [];      // Inventory table data
let negocioActivo = null;
let erpAbiertoParaAvisos = false;
export function registrarAperturaERP() {
  erpAbiertoParaAvisos = true;
  emitirAviso('autotech:avisos-activar', 'negocio');
  if (pestañaActivaERP === 'pedidos') emitirAviso('autotech:avisos-vista', 'negocio');
}
export function negocioParaAvisosERP() {
  if (usuarioNegocios !== currentUser?.id) return null;
  if (!document.getElementById('erp-modal')?.classList.contains('hidden')) erpAbiertoParaAvisos = true;
  return erpAbiertoParaAvisos ? negocioActivo : null;
}
let negociosDisponibles = [];
let usuarioNegocios = null;
let pestañaActivaERP = 'dashboard';
let escriturasERP = 0;
let estadoHorarioERP = null;
let consultaHorarioERP = 0;
let horarioDisponibleERP = false;
let usuarioPersonalElegido = null;
let consultaPedidosERP = 0;
let consultaVentasERP = 0;
let consultaPersonalERP = 0;
let busquedaPersonalERP = 0;
let consultaAltasERP = 0;
let generacionAltasERP = 0;
let catalogoAltasERP = [];
let altasERP = [];
let escrituraAltasERP = null;
let cargandoAltasERP = false;
const AVISO_NEGOCIO_ERP = 'Tu cuenta no está asignada a ninguna refaccionaria. Pide a AutoTech que te asigne.';

function limpiarDatosNegocioERP() {
  consultaHorarioERP++;
  estadoHorarioERP = null;
  horarioDisponibleERP = false;
  consultaPedidosERP++;
  consultaVentasERP++;
  consultaPersonalERP++;
  consultaAltasERP++;
  altasERP = [];
  cargandoAltasERP = false;
  busquedaPersonalERP++;
  usuarioPersonalElegido = null;
  dashboardData = null;
  currentProducts = [];
  previewData = [];
  for (const id of ['dashboard-metrics', 'inventory-table', 'excel-preview', 'erp-pedidos-lista', 'erp-ventas-lista', 'erp-personal-lista', 'erp-personal-auditoria', 'erp-personal-resultado', 'erp-horario-editor', 'erp-altas-lista']) {
    const elemento = document.getElementById(id);
    if (elemento) elemento.innerHTML = '';
  }
  const archivo = document.getElementById('file-input-excel');
  if (archivo) archivo.value = '';
  cerrarModalEdicion();
}

function mostrarNegocioERP() {
  const superadmin = currentRole === 'superadmin';
  document.getElementById('erp-tab-btn-horario')?.classList.toggle('hidden', !puedeEditarHorarioERP());
  if (!puedeEditarHorarioERP()) document.getElementById('erp-tab-horario')?.classList.add('hidden');
  document.getElementById('erp-tab-btn-personal')?.classList.toggle('hidden', !superadmin);
  document.getElementById('erp-tab-btn-altas')?.classList.toggle('hidden', !superadmin);
  document.getElementById('erp-pedidos-plataforma-control')?.classList.toggle('hidden', !superadmin);
  if (!superadmin) {
    const plataforma = document.getElementById('erp-pedidos-plataforma');
    if (plataforma) plataforma.checked = false;
    document.getElementById('erp-tab-personal')?.classList.add('hidden');
    document.getElementById('erp-tab-altas')?.classList.add('hidden');
  }
  const personalNegocio = document.getElementById('erp-personal-negocio');
  if (personalNegocio) {
    const anterior = personalNegocio.value;
    personalNegocio.innerHTML = negociosDisponibles.map(negocio =>
      `<option value="${escapeHTML(String(negocio.refaccionariaId))}">${escapeHTML(negocio.nombre)}</option>`
    ).join('');
    personalNegocio.value = String(negociosDisponibles.find(n => String(n.refaccionariaId) === anterior)?.refaccionariaId ?? negocioActivo ?? '');
  }
  const contenedor = document.getElementById('erp-negocio');
  const selector = document.getElementById('erp-negocio-select');
  const nombre = document.getElementById('erp-negocio-nombre');
  const aviso = document.getElementById('erp-negocio-aviso');
  if (contenedor) contenedor.classList.toggle('hidden', !negocioActivo);
  if (selector) {
    selector.innerHTML = negociosDisponibles.map(negocio =>
      `<option value="${escapeHTML(String(negocio.refaccionariaId))}">${escapeHTML(negocio.nombre)}</option>`
    ).join('');
    selector.value = String(negocioActivo ?? '');
    selector.classList.toggle('hidden', negociosDisponibles.length <= 1);
  }
  if (nombre) {
    nombre.textContent = negociosDisponibles.find(n => n.refaccionariaId === negocioActivo)?.nombre ?? '';
    nombre.classList.toggle('hidden', negociosDisponibles.length !== 1);
  }
  if (aviso) {
    aviso.textContent = AVISO_NEGOCIO_ERP;
    aviso.classList.toggle('hidden', Boolean(negocioActivo));
  }
}

function recordarNegocioERP() {
  try {
    if (negocioActivo !== null) localStorage.setItem('autotech_erp_negocio', String(negocioActivo));
  } catch (error) {
    console.warn('[ERP] No se pudo recordar el negocio:', error);
  }
}

function requerirNegocioERP() {
  if (negocioActivo !== null && usuarioNegocios === currentUser?.id) return negocioActivo;
  negocioActivo = null;
  limpiarDatosNegocioERP();
  mostrarNegocioERP();
  showToast(AVISO_NEGOCIO_ERP, 'warning');
  return null;
}

export async function cargarNegociosERP() {
  const usuarioId = currentUser?.id;
  const rol = currentRole;
  try {
    if (!usuarioId) throw new Error('Usuario no autenticado');
    let negocios;
    if (rol === 'superadmin') {
      const { data, error } = await supabaseClient.from('refaccionarias')
        .select('id, nombre_comercial').eq('activa', true);
      if (error) throw error;
      negocios = (data ?? []).map(fila => ({
        refaccionariaId: fila.id, rolNegocio: 'admin', nombre: fila.nombre_comercial ?? '',
      })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    } else {
      const { data, error } = await supabaseClient.from('personal_refaccionaria')
        .select('refaccionaria_id, rol_negocio, activo, usuario_id, refaccionarias(nombre_comercial)');
      if (error) throw error;
      negocios = normalizarMembresias(data, usuarioId);
    }
    if (usuarioId !== currentUser?.id || rol !== currentRole) return null;
    let guardadoId = usuarioNegocios === usuarioId ? negocioActivo : null;
    if (guardadoId === null) {
      try { guardadoId = localStorage.getItem('autotech_erp_negocio'); } catch { /* Almacenamiento no disponible. */ }
    }
    const elegido = elegirNegocioActivo(negocios, guardadoId);
    if (usuarioNegocios !== usuarioId || negocioActivo !== (elegido?.refaccionariaId ?? null)) limpiarDatosNegocioERP();
    negociosDisponibles = negocios;
    negocioActivo = elegido?.refaccionariaId ?? null;
    usuarioNegocios = usuarioId;
    recordarNegocioERP();
  } catch (error) {
    if (usuarioId !== currentUser?.id || rol !== currentRole) return null;
    console.error('[ERP] Error al cargar negocios:', error);
    negociosDisponibles = [];
    negocioActivo = null;
    usuarioNegocios = usuarioId;
    limpiarDatosNegocioERP();
  }
  mostrarNegocioERP();
  return negocioActivo;
}

export async function cambiarNegocioERP(valor) {
  if (usuarioNegocios !== currentUser?.id) return;
  if (escriturasERP > 0) {
    mostrarNegocioERP();
    showToast('Espera a que termine el guardado antes de cambiar de refaccionaria', 'warning');
    return;
  }
  const elegido = negociosDisponibles.find(n => String(n.refaccionariaId) === String(valor));
  if (!elegido || elegido.refaccionariaId === negocioActivo) return;
  negocioActivo = elegido.refaccionariaId;
  limpiarDatosNegocioERP();
  recordarNegocioERP();
  mostrarNegocioERP();
  await switchERPTab(pestañaActivaERP);
}

// Respaldo local cuando un producto no tiene foto (el servicio externo de marcadores que se usaba ya no existe).
const IMAGEN_SIN_FOTO_ERP = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2280%22 height=%2280%22%3E%3Crect width=%2280%22 height=%2280%22 fill=%22%2327272a%22/%3E%3Ctext x=%2240%22 y=%2244%22 font-size=%2210%22 fill=%22%23a1a1aa%22 text-anchor=%22middle%22 font-family=%22sans-serif%22%3ESin imagen%3C/text%3E%3C/svg%3E';
// Accesible desde onerror en línea.
window.IMAGEN_SIN_FOTO_ERP = IMAGEN_SIN_FOTO_ERP;

// ── CONSTANTS ──────────────────────────────
// Original content of #btn-guardar-edicion in index.html (icon + text)
const HTML_BTN_GUARDAR_EDICION = '<i class="fa-solid fa-save"></i> Guardar Cambios';

// Re-enables #btn-guardar-edicion and restores its original content
function restaurarBotonGuardarEdicion() {
  const btnGuardar = document.getElementById('btn-guardar-edicion');
  if (btnGuardar) {
    btnGuardar.disabled = false;
    btnGuardar.innerHTML = HTML_BTN_GUARDAR_EDICION;
  }
}

// ── PUBLIC API ─────────────────────────────
// Tab Management
export async function switchERPTab(tabName, cargar = true) {
  if (tabName === 'horario') {
    await cargarNegociosERP();
    if (!puedeEditarHorarioERP()) return;
  }
  if (tabName === 'personal' && currentRole !== 'superadmin') return;
  if (tabName === 'altas' && currentRole !== 'superadmin') return;
  pestañaActivaERP = tabName;
  console.log(`[ERP] 🔄 Switching to tab: ${tabName}`);
  
  // Hide all tab content containers
  const tabContents = ['dashboard', 'import', 'inventory', 'pedidos', 'ventas', 'personal', 'altas', 'horario'];
  tabContents.forEach(tab => {
    const content = document.getElementById(`erp-tab-${tab}`);
    if (content) {
      content.classList.add('hidden');
    }
  });
  
  // Remove active class from all tab buttons
  const tabButtons = ['dashboard', 'import', 'inventory', 'pedidos', 'ventas', 'personal', 'altas', 'horario'];
  tabButtons.forEach(tab => {
    const btn = document.getElementById(`erp-tab-btn-${tab}`);
    if (btn) {
      btn.classList.remove('active');
    }
  });
  
  // Show selected tab content
  const selectedContent = document.getElementById(`erp-tab-${tabName}`);
  if (selectedContent) {
    selectedContent.classList.remove('hidden');
  } else {
    console.error(`[ERP] ❌ Tab content not found: erp-tab-${tabName}`);
  }
  
  // Add active class to selected tab button
  const selectedBtn = document.getElementById(`erp-tab-btn-${tabName}`);
  if (selectedBtn) {
    selectedBtn.classList.add('active');
  } else {
    console.error(`[ERP] ❌ Tab button not found: erp-tab-btn-${tabName}`);
  }
  
  // Load data for specific tabs when switched to
  if (!cargar) return;
  // Las dos vistas cargan los negocios antes de consultar sus productos.
  if (tabName === 'inventory') await loadInventoryTable();
  else if (tabName === 'dashboard') await loadDashboard();
  else if (tabName === 'horario') await cargarHorarioERP();
  else if (tabName === 'pedidos') {
    await cargarNegociosERP();
    await cargarBandejaPedidosERP();
    emitirAviso('autotech:avisos-vista', 'negocio');
  } else if (tabName === 'ventas') {
    await cargarNegociosERP();
    await cargarVentasComisionesERP();
  } else if (tabName === 'altas') {
    await cargarNegociosERP();
    await cargarAltasERP();
  } else if (tabName === 'personal') {
    await cargarNegociosERP();
    await cargarPersonalERP();
  }
  else await cargarNegociosERP();
  
  console.log(`[ERP] ✅ Switched to ${tabName} tab`);
}

function puedeEditarHorarioERP() {
  return Boolean(currentUser?.id && usuarioNegocios === currentUser.id && negocioActivo !== null &&
    (currentRole === 'superadmin' || negociosDisponibles.some(n => n.refaccionariaId === negocioActivo && n.rolNegocio === 'admin')));
}

const rpcHorarioAusente = error => ['PGRST202', '42883'].includes(error?.code);

export async function cargarHorarioERP() {
  const editor = document.getElementById('erp-horario-editor');
  if (!editor || !puedeEditarHorarioERP()) return;
  const negocioId = negocioActivo, usuarioId = currentUser.id, rol = currentRole;
  const consulta = ++consultaHorarioERP;
  const vigente = () => consulta === consultaHorarioERP && negocioId === negocioActivo &&
    usuarioId === currentUser?.id && rol === currentRole && puedeEditarHorarioERP();
  horarioDisponibleERP = false;
  estadoHorarioERP = null;
  editor.textContent = 'Cargando horario…';
  try {
    const resultados = await Promise.all([
      supabaseClient.rpc('negocio_ver_horario', { p_refaccionaria_id: negocioId }),
      supabaseClient.rpc('negocio_simular_vencimientos', { p_refaccionaria_id: negocioId }),
    ]);
    if (!vigente()) return;
    const errores = resultados.map(r => r.error).filter(Boolean);
    if (errores.some(rpcHorarioAusente)) {
      editor.textContent = 'Disponible cuando se active la Fase B';
      return;
    }
    if (errores.length) throw errores[0];
    estadoHorarioERP = estadoDesdeConfig(resultados[0].data, resultados[1].data);
    horarioDisponibleERP = true;
    editor.innerHTML = htmlEditorHorario(estadoHorarioERP);
  } catch (error) {
    if (!vigente()) return;
    editor.textContent = 'No se pudo cargar el horario.';
    showToast(error.message, 'error');
  }
}

function leerFormularioHorarioERP() {
  const editor = document.getElementById('erp-horario-editor');
  if (!editor || !estadoHorarioERP) return null;
  const valor = (fila, campo) => fila.querySelector(`[data-campo="${campo}"]`)?.value ?? '';
  return {
    ...estadoHorarioERP,
    zona_horaria: valor(editor, 'zona_horaria') || null,
    abierto_24h: editor.querySelector('[data-campo="abierto_24h"]').checked,
    dias: [...editor.querySelectorAll('[data-dia]')].map(d => ({ dia_semana: Number(d.dataset.dia),
      tramos: [...d.querySelectorAll('[data-tramo]')].map(t => ({ abre: valor(t, 'abre'), cierra: valor(t, 'cierra') })),
    })),
    especiales: [...editor.querySelectorAll('[data-especial]')].map(e => {
      const cerrado = e.querySelector('[data-campo="cerrado"]').checked;
      return { fecha: valor(e, 'fecha'), cerrado, abre: cerrado ? null : valor(e, 'abre'),
        cierra: cerrado ? null : valor(e, 'cierra'), motivo: valor(e, 'motivo') };
    }),
  };
}

function editarHorarioERP(cambiar) {
  if (!puedeEditarHorarioERP() || !horarioDisponibleERP || escriturasERP > 0) return;
  const estado = leerFormularioHorarioERP();
  if (!estado) return;
  cambiar(estado);
  estadoHorarioERP = estado;
  document.getElementById('erp-horario-editor').innerHTML = htmlEditorHorario(estado);
}
export function agregarTramoHorarioERP(dia) {
  editarHorarioERP(e => { const d = e.dias.find(d => d.dia_semana === dia);
    if (d && d.tramos.length < 2) d.tramos.push({ abre: '', cierra: '' }); });
}
export function quitarTramoHorarioERP(dia, indice) {
  editarHorarioERP(e => e.dias.find(d => d.dia_semana === dia)?.tramos.splice(indice, 1));
}
export function agregarEspecialHorarioERP() {
  editarHorarioERP(e => { if (e.especiales.length < 60) e.especiales.push({
    fecha: fechaEnZona(new Date(), e.zona_horaria ?? e.zona_efectiva), cerrado: true, abre: null, cierra: null, motivo: '',
  }); });
}
export function quitarEspecialHorarioERP(indice) {
  editarHorarioERP(e => e.especiales.splice(indice, 1));
}
export function actualizarEspecialHorarioERP() { editarHorarioERP(() => {}); }

export async function guardarHorarioERP() {
  if (!puedeEditarHorarioERP() || !horarioDisponibleERP || escriturasERP > 0) return;
  const estado = leerFormularioHorarioERP();
  if (!estado) return;
  const config = configDesdeEstado(estado);
  const errores = validarConfigHorario(config, { zonaEfectiva: estado.zona_efectiva });
  if (errores.length) { showToast(errores.join('. '), 'warning'); return; }
  const negocioId = negocioActivo, usuarioId = currentUser.id;
  escriturasERP++;
  const editor = document.getElementById('erp-horario-editor');
  editor.querySelectorAll('input, select, button').forEach(el => { el.disabled = true; });
  try {
    const { error } = await supabaseClient.rpc('negocio_guardar_horario', { p_refaccionaria_id: negocioId, p_config: config });
    if (usuarioId !== currentUser?.id || negocioId !== negocioActivo) return;
    if (rpcHorarioAusente(error)) {
      horarioDisponibleERP = false;
      estadoHorarioERP = null;
      editor.textContent = 'Disponible cuando se active la Fase B';
      return;
    }
    if (error) throw error;
    showToast('Horario guardado', 'success');
    await cargarHorarioERP();
  } catch (error) {
    if (usuarioId === currentUser?.id && negocioId === negocioActivo) showToast(error.message, 'error');
  } finally {
    escriturasERP--;
    // Conserva los límites de agregar tramos/especiales al restaurar los controles.
    if (estadoHorarioERP && usuarioId === currentUser?.id && negocioId === negocioActivo) {
      if (horarioDisponibleERP && editor.querySelector('input:disabled')) {
        estadoHorarioERP = estado;
        editor.innerHTML = htmlEditorHorario(estado);
      }
    }
  }
}

export async function cargarBandejaPedidosERP(datosAvisos) {
  const lista = document.getElementById('erp-pedidos-lista');
  if (!lista) return;
  const plataforma = currentRole === 'superadmin' && document.getElementById('erp-pedidos-plataforma')?.checked;
  const negocioId = plataforma ? null : requerirNegocioERP();
  if (!plataforma && negocioId === null) return;
  const usuarioId = currentUser?.id;
  const rol = currentRole;
  if (!usuarioId) return;
  const consulta = ++consultaPedidosERP;
  lista.textContent = 'Cargando pedidos…';
  try {
    const { data, error } = datosAvisos && !plataforma
      ? { data: datosAvisos.filter(f => String(f.refaccionaria_id) === String(negocioId)) }
      : await leerAvisos(`negocio:${negocioId}`, () => supabaseClient.rpc('negocio_bandeja_pedidos', {
      p_refaccionaria_id: negocioId, p_limite: 50,
    }));
    if (consulta !== consultaPedidosERP || usuarioId !== currentUser?.id || rol !== currentRole) return;
    if (error) throw error;
    lista.innerHTML = htmlBandejaPedidos(data, { mostrarNegocio: plataforma });
  } catch (error) {
    if (consulta !== consultaPedidosERP || usuarioId !== currentUser?.id || rol !== currentRole) return;
    lista.textContent = 'No se pudieron cargar los pedidos.';
    showToast(error.message, 'error');
  }
}

export async function cargarVentasComisionesERP() {
  const lista = document.getElementById('erp-ventas-lista');
  if (!lista) return;
  const negocioId = requerirNegocioERP();
  if (negocioId === null) return;
  const usuarioId = currentUser?.id;
  const rol = currentRole;
  if (!usuarioId) return;
  const consulta = ++consultaVentasERP;
  const vigente = () => consulta === consultaVentasERP && negocioId === negocioActivo &&
    usuarioId === currentUser?.id && rol === currentRole;
  lista.textContent = 'Cargando ventas y comisiones…';
  try {
    const [ledger, bandeja] = await Promise.all([
      supabaseClient.from('comisiones_ledger')
        .select('id,linea,estado,base_calculo,iva_operacion,total_operacion,importe,tasa,pedido_id,sub_orden_id,fecha_operacion,refaccionaria_id')
        .eq('refaccionaria_id', negocioId).order('fecha_operacion', { ascending: false }).limit(100),
      supabaseClient.rpc('negocio_bandeja_pedidos', { p_refaccionaria_id: negocioId, p_limite: 200 }),
    ]);
    if (!vigente()) return;
    if (ledger.error) throw ledger.error;
    if (bandeja.error) throw bandeja.error;
    lista.innerHTML = htmlVentasComisiones(ledger.data, bandeja.data);
  } catch (error) {
    if (!vigente()) return;
    lista.textContent = 'No se pudieron cargar las ventas y comisiones.';
    showToast(error.message, 'error');
  }
}

export async function cambiarEstadoSubordenERP(id, estado) {
  if (!currentUser?.id || escriturasERP > 0) return;
  if (!['Confirmada', 'Rechazada', 'Lista para recoger', 'En ruta'].includes(estado)) return;
  let motivo = null;
  let recogerAntes = null;
  if (estado === 'Rechazada') {
    motivo = prompt('Motivo del rechazo:')?.trim();
    if (!motivo) return;
  } else if (estado === 'Confirmada') {
    const respuesta = prompt('Horas para recoger (1 a 72; vacío = plazo predeterminado del servidor):');
    if (respuesta === null) return;
    if (respuesta.trim() !== '') {
      const horas = Number(respuesta);
      if (!Number.isFinite(horas) || horas < 1 || horas > 72) {
        showToast('Ingresa un número de horas entre 1 y 72', 'warning');
        return;
      }
      recogerAntes = new Date(Date.now() + horas * 60 * 60 * 1000).toISOString();
    }
  } else if (!confirm(`¿Cambiar esta parte del pedido a «${estado}»?`)) return;
  await guardarAccionSubordenERP('negocio_cambiar_estado_suborden', {
    p_sub_orden_id: id, p_estado: estado, p_motivo: motivo, p_recoger_antes: recogerAntes,
  });
}

export async function confirmarEntregaERP(id) {
  if (!currentUser?.id || escriturasERP > 0) return;
  const codigo = document.getElementById(`erp-codigo-entrega-${id}`)?.value ?? '';
  const cobro = document.getElementById(`erp-cobro-entrega-${id}`);
  if (!/^[0-9]{6}$/.test(codigo) || !cobro) {
    showToast('Ingresa el código de 6 dígitos', 'warning');
    return;
  }
  await guardarAccionSubordenERP('negocio_confirmar_entrega', {
    p_sub_orden_id: id, p_codigo: codigo, p_cobro_reportado: cobro.checked,
  });
}

async function guardarAccionSubordenERP(rpc, parametros) {
  const usuarioId = currentUser?.id;
  const rol = currentRole;
  escriturasERP++;
  try {
    const { data, error } = await supabaseClient.rpc(rpc, parametros);
    if (usuarioId !== currentUser?.id || rol !== currentRole) return;
    if (error) throw error;
    if (data?.ok === false) {
      if (rpc === 'negocio_confirmar_entrega') {
        showToast(data.intentos_restantes === 0
          ? 'Código bloqueado: pide al cliente que genere uno nuevo'
          : `Código incorrecto. Intentos restantes: ${data.intentos_restantes}`, 'warning');
        return;
      }
      showToast('La reserva ha expirado', 'warning');
    } else {
      showToast('Pedido actualizado', 'success');
    }
    await cargarBandejaPedidosERP();
  } catch (error) {
    if (usuarioId === currentUser?.id && rol === currentRole) showToast(error.message, 'error');
  } finally {
    escriturasERP--;
  }
}

function bloquearAltasERP() {
  const bloqueado = Boolean(escrituraAltasERP) || cargandoAltasERP;
  document.querySelectorAll('#erp-altas-lista button, #erp-altas-lista input, #erp-altas-lista select').forEach(el => {
    // Las actividades sin destino operativo permanecen deshabilitadas.
    if (!el.matches('[data-aprobar-actividad][data-no-operativa]')) el.disabled = bloqueado;
  });
  const filtro = document.getElementById('erp-altas-estado');
  if (filtro) filtro.disabled = Boolean(escrituraAltasERP);
}
function errorAltasERP(error) {
  if (esModuloAltaNoDisponible(error)) {
    altasERP = [];
    document.getElementById('erp-altas-lista').textContent = AVISO_ALTA_NO_DISPONIBLE;
  } else showToast(error?.message || 'No se pudieron cargar las altas comerciales.', 'warning');
}
export async function cargarAltasERP(trasGuardar = false) {
  if (currentRole !== 'superadmin' || !currentUser?.id || escrituraAltasERP && !trasGuardar) return;
  const usuarioId = currentUser.id, generacion = generacionAltasERP;
  const consulta = ++consultaAltasERP;
  const vigente = () => consulta === consultaAltasERP && generacion === generacionAltasERP && usuarioId === currentUser?.id && currentRole === 'superadmin';
  const contenedor = document.getElementById('erp-altas-lista');
  const filtro = document.getElementById('erp-altas-estado')?.value ?? 'pendientes';
  const estados = filtro === 'pendientes' ? ['enviada', 'en_revision'] : [filtro === 'todas' ? null : filtro];
  cargandoAltasERP = true;
  altasERP = [];
  contenedor.textContent = 'Cargando altas comerciales…';
  contenedor.onclick = manejarAccionAltaERP;
  bloquearAltasERP();
  try {
    const resultados = await Promise.allSettled([
      supabaseClient.from('actividades_comerciales').select('clave,nombre,destino,regulada,requisitos,activa,orden').order('orden').order('clave'),
      ...estados.map(estado => supabaseClient.rpc('admin_altas_comerciales', { p_estado: estado, p_limite: 500 })),
    ]);
    if (!vigente()) return;
    const errores = resultados.map(r => r.status === 'rejected' ? r.reason : r.value.error).filter(Boolean);
    if (errores.length) throw errores.find(esModuloAltaNoDisponible) ?? errores[0];
    catalogoAltasERP = resultados[0].value.data ?? [];
    altasERP = resultados.slice(1).flatMap(r => r.value.data ?? [])
      .sort((a, b) => String(a.creada_en).localeCompare(String(b.creada_en)) || Number(a.id) - Number(b.id));
    contenedor.innerHTML = htmlPanelAltas(altasERP, catalogoAltasERP);
  } catch (error) {
    if (!vigente()) return;
    contenedor.textContent = '';
    errorAltasERP(error);
  } finally {
    if (vigente()) { cargandoAltasERP = false; bloquearAltasERP(); }
  }
}
async function manejarAccionAltaERP(event) {
  if (currentRole !== 'superadmin' || !currentUser?.id || escrituraAltasERP || cargandoAltasERP) return;
  const boton = event.target.closest('[data-alta-accion]');
  const tarjeta = boton?.closest('[data-alta-id]');
  const solicitud = altasERP.find(s => String(s.id) === tarjeta?.dataset.altaId);
  const accion = boton?.dataset.altaAccion;
  if (!solicitud || !accionesAlta(solicitud.estado, true).includes(accion)) return;
  let rpc, parametros = { p_id: solicitud.id };
  if (accion === 'tomar') rpc = 'admin_tomar_alta';
  else if (accion === 'verificar') {
    const fila = boton.closest('[data-alta-aspecto]');
    if (!solicitud.verificaciones?.some(v => v.aspecto === fila?.dataset.altaAspecto)) return;
    rpc = 'admin_registrar_verificacion';
    parametros = { ...parametros, p_aspecto: fila.dataset.altaAspecto,
      p_estado: fila.querySelector('[data-verificacion-estado]').value,
      p_nota: fila.querySelector('[data-verificacion-nota]').value };
  } else if (accion === 'aprobar') {
    const actividades = [...tarjeta.querySelectorAll('[data-aprobar-actividad]:checked:not(:disabled)')].map(el => el.value);
    if (!actividades.length) { showToast('Selecciona al menos una actividad con módulo operativo.', 'warning'); return; }
    if (!confirm(resumenAprobacionAlta(actividades, catalogoAltasERP))) return;
    rpc = 'admin_resolver_alta';
    parametros = { ...parametros, p_decision: 'aprobada', p_actividades_aprobadas: actividades, p_motivo: null };
  } else {
    if (accion === 'revocar' && !confirm(`¿Revocar el alta de ${solicitud.nombre_comercial}? Se desactivarán el negocio, los accesos y las capacidades asociadas.`)) return;
    const motivo = prompt({ rechazar: 'Motivo del rechazo (obligatorio)', suspender: 'Motivo de la suspensión (obligatorio)', reactivar: 'Motivo de la reactivación (obligatorio)', revocar: 'Motivo de la revocación (obligatorio)' }[accion]);
    if (motivo === null) return;
    if (!motivo.trim()) { showToast('El motivo es obligatorio.', 'warning'); return; }
    if (accion === 'rechazar') {
      rpc = 'admin_resolver_alta';
      parametros = { ...parametros, p_decision: 'rechazada', p_actividades_aprobadas: null, p_motivo: motivo.trim() };
    } else {
      rpc = { suspender: 'admin_suspender_alta', reactivar: 'admin_reactivar_alta', revocar: 'admin_revocar_alta' }[accion];
      parametros.p_motivo = motivo.trim();
    }
  }
  const usuarioId = currentUser.id, generacion = generacionAltasERP;
  const vigente = () => generacion === generacionAltasERP && usuarioId === currentUser?.id && currentRole === 'superadmin';
  const escritura = escrituraAltasERP = Symbol();
  escriturasERP++;
  bloquearAltasERP();
  try {
    const { error } = await supabaseClient.rpc(rpc, parametros);
    if (!vigente()) return;
    if (error) throw error;
    showToast('Solicitud actualizada.', 'success');
    await cargarAltasERP(true);
  } catch (error) {
    if (vigente()) errorAltasERP(error);
  } finally {
    escriturasERP--;
    if (escrituraAltasERP === escritura) { escrituraAltasERP = null; bloquearAltasERP(); }
  }
}

// Invalida también si la misma cuenta pierde el rol, o sale y vuelve durante una consulta.
if (typeof window.addEventListener === 'function') window.addEventListener('autotech:sesion', () => {
  erpAbiertoParaAvisos = false;
  generacionAltasERP++;
  consultaAltasERP++;
  altasERP = [];
  catalogoAltasERP = [];
  escrituraAltasERP = null;
  cargandoAltasERP = false;
  const lista = document.getElementById('erp-altas-lista');
  if (lista) lista.textContent = '';
  document.getElementById('erp-tab-btn-altas')?.classList.toggle('hidden', currentRole !== 'superadmin');
  document.getElementById('erp-tab-altas')?.classList.add('hidden');
  bloquearAltasERP();
});

export async function cargarPersonalERP() {
  if (currentRole !== 'superadmin' || !currentUser?.id) return;
  const usuarioId = currentUser.id;
  const consulta = ++consultaPersonalERP;
  const lista = document.getElementById('erp-personal-lista');
  const auditoria = document.getElementById('erp-personal-auditoria');
  lista.textContent = 'Cargando personal…';
  auditoria.textContent = 'Cargando auditoría…';
  const resultados = await Promise.allSettled([
    supabaseClient.rpc('admin_listar_personal'),
    supabaseClient.from('auditoria_administrativa')
      .select('ocurrido_en, accion, usuario_objetivo, refaccionaria_id, detalle')
      .order('ocurrido_en', { ascending: false }).limit(20),
  ]);
  if (consulta !== consultaPersonalERP || currentRole !== 'superadmin' || usuarioId !== currentUser?.id) return;
  resultados.forEach((resultado, indice) => {
    const destino = indice === 0 ? lista : auditoria;
    const error = resultado.status === 'rejected' ? resultado.reason : resultado.value.error;
    if (error) {
      destino.textContent = 'No se pudieron cargar los datos.';
      showToast(error.message, 'error');
    } else destino.innerHTML = (indice === 0 ? htmlListaPersonal : htmlAuditoria)(resultado.value.data);
  });
}

export async function buscarUsuarioERP() {
  if (currentRole !== 'superadmin' || !currentUser?.id) return;
  const consulta = ++busquedaPersonalERP;
  const usuarioId = currentUser.id;
  usuarioPersonalElegido = null;
  const resultado = document.getElementById('erp-personal-resultado');
  resultado.textContent = '';
  const correo = document.getElementById('erp-personal-correo').value.trim();
  if (!correoValido(correo)) {
    showToast('Escribe un correo válido', 'warning');
    return;
  }
  try {
    const { data, error } = await supabaseClient.rpc('admin_buscar_usuario', { p_email: correo });
    if (consulta !== busquedaPersonalERP || currentRole !== 'superadmin' || usuarioId !== currentUser?.id) return;
    if (error) throw error;
    const usuario = data?.[0];
    usuarioPersonalElegido = usuario ? { id: usuario.usuario_id, correo, actor: usuarioId } : null;
    resultado.textContent = usuario ? `${usuario.email} · ${usuario.nombre ?? ''} · ${usuario.rol}` : 'No se encontró el usuario.';
  } catch (error) {
    if (consulta === busquedaPersonalERP && currentRole === 'superadmin' && usuarioId === currentUser?.id) showToast(error.message, 'error');
  }
}

export async function asignarPersonalERP() {
  if (currentRole !== 'superadmin' || !currentUser?.id) return;
  const usuario = usuarioPersonalElegido;
  if (!usuario || usuario.actor !== currentUser.id || usuario.correo !== document.getElementById('erp-personal-correo').value.trim()) {
    showToast('Busca y selecciona un usuario primero', 'warning');
    return;
  }
  const negocio = negociosDisponibles.find(n => String(n.refaccionariaId) === document.getElementById('erp-personal-negocio').value);
  const rol = document.getElementById('erp-personal-rol').value;
  if (!negocio || !['admin', 'empleado'].includes(rol)) {
    showToast('Selecciona una refaccionaria y un rol válidos', 'warning');
    return;
  }
  await guardarPersonalERP('admin_asignar_personal', {
    p_usuario_id: usuario.id, p_refaccionaria_id: negocio.refaccionariaId, p_rol_negocio: rol,
  }, 'Personal asignado');
}

export async function revocarPersonalERP(usuarioId, refaccionariaId) {
  if (currentRole !== 'superadmin' || !currentUser?.id) return;
  if (!confirm('¿Estás seguro de que deseas revocar el acceso de este usuario a la refaccionaria?')) {
    showToast('Operación cancelada', 'info');
    return;
  }
  await guardarPersonalERP('admin_revocar_personal', {
    p_usuario_id: usuarioId, p_refaccionaria_id: refaccionariaId,
  }, 'Acceso revocado');
}

async function guardarPersonalERP(rpc, parametros, mensaje) {
  const usuarioId = currentUser?.id;
  escriturasERP++;
  try {
    const { error } = await supabaseClient.rpc(rpc, parametros);
    if (currentRole !== 'superadmin' || usuarioId !== currentUser?.id) return;
    if (error) throw error;
    showToast(mensaje, 'success');
    await cargarPersonalERP();
  } catch (error) {
    if (currentRole === 'superadmin' && usuarioId === currentUser?.id) showToast(error.message, 'error');
  } finally {
    escriturasERP--;
  }
}

export function cerrarModal() {
  console.log('[ERP] 🚪 Closing ERP modal...');
  
  // Hide the main ERP modal by adding 'hidden' class
  const modal = document.getElementById('erp-modal');
  if (modal) {
    modal.classList.add('hidden');
    console.log('[ERP] ✅ ERP modal closed');
  } else {
    console.error('[ERP] ❌ ERP modal element not found');
  }
  
  // Clear preview data (staged import data)
  previewData = [];
  console.log('[ERP] 🧹 Preview data cleared');
  
  // Clear any Excel file input
  const fileInput = document.getElementById('file-input-excel');
  if (fileInput) {
    fileInput.value = '';
    console.log('[ERP] 🧹 File input cleared');
  }
  
  // Clear Excel preview display
  const excelPreview = document.getElementById('excel-preview');
  if (excelPreview) {
    excelPreview.innerHTML = '';
    console.log('[ERP] 🧹 Excel preview cleared');
  }
  
  // Reset active tab to Dashboard
  switchERPTab('dashboard', false);
  console.log('[ERP] 🔄 Active tab reset to Dashboard');
}

// Dashboard
export async function loadDashboard() {
  const negocioActivo = await cargarNegociosERP();
  if (negocioActivo === null) return;
  const usuarioId = currentUser?.id;
  console.log('[ERP] 📊 Loading dashboard...');
  
  // Verify role permissions (empleado or admin_refaccionaria only)
  if (currentRole !== 'empleado' && currentRole !== 'admin_refaccionaria' && currentRole !== 'superadmin') {
    console.warn('[ERP] ⚠️  Unauthorized access attempt');
    showToast('No tienes permisos para acceder al ERP', 'warning');
    return;
  }
  
  // Show loading state in dashboard
  const dashboardContainer = document.getElementById('dashboard-metrics');
  if (dashboardContainer) {
    dashboardContainer.innerHTML = `
      <div class="flex flex-col items-center justify-center py-12 gap-4">
        <i class="fa-solid fa-spinner fa-spin text-orange-400 text-4xl"></i>
        <p class="text-zinc-400 font-bold text-lg">Cargando...</p>
        <p class="text-zinc-500 text-sm">Obteniendo datos del dashboard</p>
      </div>
    `;
  }
  
  try {
    // Fetch all active products from productos table WHERE activo = true
    const { data: productos, error: productosError } = await supabaseClient
      .from('productos')
      .select('id, nombre, stock, precio, activo, stock_minimo')
      .eq('refaccionaria_id', negocioActivo)
      .eq('activo', true);
    
    if (productosError) {
      console.error('[ERP] ❌ Error fetching products:', productosError);
      throw productosError;
    }
    
    console.log(`[ERP] ✅ Fetched ${productos.length} active products`);
    
    // Fetch wholesale costs from productos_costos table
    const productIds = productos.map(p => p.id);
    const { data: costos, error: costosError } = await supabaseClient
      .from('productos_costos')
      .select('producto_id, precio_compra_mayorista')
      .in('producto_id', productIds);
    
    if (costosError) {
      console.error('[ERP] ❌ Error fetching costs:', costosError);
      throw costosError;
    }
    
    console.log(`[ERP] ✅ Fetched ${costos?.length || 0} cost records`);
    
    // Build costosMap: { producto_id: precio_compra_mayorista }
    const costosMap = {};
    (costos || []).forEach(c => {
      costosMap[c.producto_id] = c.precio_compra_mayorista;
    });
    
    // Calculate totalPiezas (unique product count)
    const totalPiezas = productos.length;
    
    // Calculate stockTotal (sum of all stock units)
    const stockTotal = productos.reduce((sum, p) => sum + (p.stock || 0), 0);
    
    // Calculate inversionAcumulada: sum(precio_compra × stock) for all products
    const inversionAcumulada = productos.reduce((sum, p) => {
      const precioCompra = costosMap[p.id] || 0;
      return sum + (precioCompra * (p.stock || 0));
    }, 0);
    
    // Calculate valorComercial: sum(precio_venta × stock) for all products
    const valorComercial = productos.reduce((sum, p) => {
      return sum + ((p.precio || 0) * (p.stock || 0));
    }, 0);
    
    // Calculate margenUtilidad: valorComercial - inversionAcumulada
    const margenUtilidad = valorComercial - inversionAcumulada;
    
    // Calculate ROI percentage: (margenUtilidad / inversionAcumulada) × 100
    const roi = inversionAcumulada > 0 ? (margenUtilidad / inversionAcumulada) * 100 : 0;
    
    // Count piezasStockBajo: products where stock ≤ stock_minimo
    const piezasStockBajo = productos.filter(p => (p.stock || 0) <= (p.stock_minimo || 0)).length;
    
    if (negocioActivo !== requerirNegocioERP() || usuarioId !== currentUser?.id) return;

    // Store all metrics in dashboardData object
    dashboardData = {
      totalPiezas,
      stockTotal,
      inversionAcumulada,
      valorComercial,
      margenUtilidad,
      roi,
      piezasStockBajo,
      productos,
      costosMap
    };
    
    console.log('[ERP] ✅ Dashboard metrics calculated:', {
      totalPiezas,
      stockTotal,
      inversionAcumulada: `$${inversionAcumulada.toFixed(2)}`,
      valorComercial: `$${valorComercial.toFixed(2)}`,
      margenUtilidad: `$${margenUtilidad.toFixed(2)}`,
      roi: `${roi.toFixed(2)}%`,
      piezasStockBajo
    });
    
    // Render the dashboard
    renderDashboard();
    
  } catch (error) {
    console.error('[ERP] ❌ Error loading dashboard:', error);
    
    // Check if error is a network failure
    if (error.message && (error.message.includes('Failed to fetch') || error.message.includes('Network') || error.message.includes('network'))) {
      showToast('⚠️ Error de conexión: Verifica tu conexión a internet', 'error');
    } else {
      showToast('Error al cargar el dashboard: ' + error.message, 'error');
    }
  }
}

// ── INTERNAL FUNCTIONS ─────────────────────
function renderDashboard() {
  if (!dashboardData) {
    console.warn('[ERP] ⚠️  No dashboard data available');
    return;
  }
  
  const {
    totalPiezas,
    stockTotal,
    inversionAcumulada,
    valorComercial,
    margenUtilidad,
    roi,
    piezasStockBajo
  } = dashboardData;
  
  // Format currency values using MXN locale with 2 decimals
  const formatCurrency = (value) => {
    return value.toLocaleString('es-MX', {
      style: 'currency',
      currency: 'MXN',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  };
  
  // Determine ROI color based on value
  const roiColor = roi >= 50 ? 'text-green-400' : roi >= 20 ? 'text-yellow-400' : 'text-orange-400';
  const roiIcon = roi >= 50 ? 'fa-arrow-trend-up' : roi >= 20 ? 'fa-arrow-right' : 'fa-arrow-trend-down';
  
  // Create HTML for 6 metric cards using grid layout
  const dashboardHTML = `
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      
      <!-- Card 1: Total Piezas with box icon (blue) and total stock units -->
      <div class="metric-card p-6 rounded-xl flex flex-col gap-2">
        <div class="flex items-center gap-3 mb-2">
          <div class="w-12 h-12 rounded-lg bg-blue-500/20 flex items-center justify-center">
            <i class="fa-solid fa-boxes-stacked text-blue-400 text-xl"></i>
          </div>
          <div class="flex-1">
            <div class="text-3xl font-black text-white">${totalPiezas}</div>
            <div class="text-xs text-zinc-500 uppercase tracking-wide">piezas diferentes</div>
          </div>
        </div>
        <div class="text-sm text-zinc-400 mt-2">
          <span class="font-semibold text-white">${stockTotal}</span> unidades totales en inventario
        </div>
      </div>
      
      <!-- Card 2: Inversión Acumulada with wallet icon (amber) and formatted currency -->
      <div class="metric-card p-6 rounded-xl flex flex-col gap-2">
        <div class="flex items-center gap-3 mb-2">
          <div class="w-12 h-12 rounded-lg bg-amber-500/20 flex items-center justify-center">
            <i class="fa-solid fa-wallet text-amber-400 text-xl"></i>
          </div>
          <div class="flex-1">
            <div class="text-2xl font-black gradient-text">${formatCurrency(inversionAcumulada)}</div>
            <div class="text-xs text-zinc-500 uppercase tracking-wide">Inversión Acumulada</div>
          </div>
        </div>
        <div class="text-sm text-zinc-400 mt-2">
          Costo mayorista total en inventario
        </div>
      </div>
      
      <!-- Card 3: Valor Comercial with tag icon (green) and formatted currency -->
      <div class="metric-card p-6 rounded-xl flex flex-col gap-2">
        <div class="flex items-center gap-3 mb-2">
          <div class="w-12 h-12 rounded-lg bg-green-500/20 flex items-center justify-center">
            <i class="fa-solid fa-tag text-green-400 text-xl"></i>
          </div>
          <div class="flex-1">
            <div class="text-2xl font-black text-green-400">${formatCurrency(valorComercial)}</div>
            <div class="text-xs text-zinc-500 uppercase tracking-wide">Valor Comercial</div>
          </div>
        </div>
        <div class="text-sm text-zinc-400 mt-2">
          Valor de venta al público total
        </div>
      </div>
      
      <!-- Card 4: Margen de Utilidad with chart icon (purple) and formatted currency -->
      <div class="metric-card p-6 rounded-xl flex flex-col gap-2">
        <div class="flex items-center gap-3 mb-2">
          <div class="w-12 h-12 rounded-lg bg-purple-500/20 flex items-center justify-center">
            <i class="fa-solid fa-chart-line text-purple-400 text-xl"></i>
          </div>
          <div class="flex-1">
            <div class="text-2xl font-black text-purple-400">${formatCurrency(margenUtilidad)}</div>
            <div class="text-xs text-zinc-500 uppercase tracking-wide">Margen de Utilidad</div>
          </div>
        </div>
        <div class="text-sm text-zinc-400 mt-2">
          Ganancia potencial en inventario
        </div>
      </div>
      
      <!-- Card 5: ROI percentage with trending-up icon and color-coded display -->
      <div class="metric-card p-6 rounded-xl flex flex-col gap-2">
        <div class="flex items-center gap-3 mb-2">
          <div class="w-12 h-12 rounded-lg bg-indigo-500/20 flex items-center justify-center">
            <i class="fa-solid ${roiIcon} text-indigo-400 text-xl"></i>
          </div>
          <div class="flex-1">
            <div class="text-3xl font-black ${roiColor}">${roi.toFixed(1)}%</div>
            <div class="text-xs text-zinc-500 uppercase tracking-wide">ROI</div>
          </div>
        </div>
        <div class="text-sm text-zinc-400 mt-2">
          Retorno sobre inversión
        </div>
      </div>
      
      <!-- Card 6: Stock Bajo alerts with triangle icon (warning) and "Ver Detalles" button -->
      <div class="metric-card p-6 rounded-xl flex flex-col gap-2">
        <div class="flex items-center gap-3 mb-2">
          <div class="w-12 h-12 rounded-lg bg-orange-500/20 flex items-center justify-center">
            <i class="fa-solid fa-triangle-exclamation text-orange-400 text-xl"></i>
          </div>
          <div class="flex-1">
            <div class="text-3xl font-black text-orange-400">${piezasStockBajo}</div>
            <div class="text-xs text-zinc-500 uppercase tracking-wide">Alertas Stock Bajo</div>
          </div>
        </div>
        <div class="mt-2">
          <button onclick="window.ERPModule.verStockBajo()" 
            class="btn-secondary text-xs px-3 py-2 rounded-lg w-full hover:bg-orange-500/10 transition-all">
            <i class="fa-solid fa-eye mr-1"></i> Ver Detalles
          </button>
        </div>
      </div>
      
    </div>
  `;
  
  // Insert the HTML into the dashboard metrics container
  const dashboardContainer = document.getElementById('dashboard-metrics');
  if (dashboardContainer) {
    dashboardContainer.innerHTML = dashboardHTML;
    console.log('[ERP] ✅ Dashboard rendered successfully - Statistics:', {
      products: totalPiezas,
      totalUnits: stockTotal,
      investment: formatCurrency(inversionAcumulada),
      margin: formatCurrency(margenUtilidad),
      roi: `${roi.toFixed(1)}%`
    });
    showToast(`✅ Dashboard cargado: ${totalPiezas} productos, ${stockTotal} unidades totales`, 'success');
  } else {
    console.error('[ERP] ❌ Dashboard container #dashboard-metrics not found');
  }
}

export function verStockBajo() {
  console.log('[ERP] ⚠️  Viewing low stock products...');
  
  // Verify that dashboard data is available
  if (!dashboardData || !dashboardData.productos) {
    console.error('[ERP] ❌ Dashboard data not loaded');
    showToast('Por favor recarga el dashboard primero', 'warning');
    return;
  }
  
  const { productos, costosMap } = dashboardData;
  
  // Filter products where stock ≤ stock_minimo
  const productosStockBajo = productos.filter(p => (p.stock || 0) <= (p.stock_minimo || 0));
  
  console.log(`[ERP] 📊 Found ${productosStockBajo.length} products with low stock`);
  
  // Format currency helper
  const formatCurrency = (value) => {
    return value.toLocaleString('es-MX', {
      style: 'currency',
      currency: 'MXN',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  };
  
  // Build detailed list HTML with product name, SKU, current stock, minimum threshold
  let detallesHTML = '';
  
  if (productosStockBajo.length === 0) {
    detallesHTML = `
      <div class="flex flex-col items-center justify-center py-12 gap-4">
        <div class="w-16 h-16 rounded-full bg-green-500/20 flex items-center justify-center">
          <i class="fa-solid fa-circle-check text-green-400 text-2xl"></i>
        </div>
        <div class="text-center">
          <p class="text-green-400 font-bold text-lg">¡Excelente!</p>
          <p class="text-zinc-400 text-sm mt-1">Todos los productos tienen stock suficiente</p>
        </div>
      </div>
    `;
  } else {
    // Create table with detailed list
    const rowsHTML = productosStockBajo.map(p => {
      const precioCompra = costosMap[p.id] || 0;
      const stockMinimo = p.stock_minimo || 0;
      const stockActual = p.stock || 0;
      const diferencia = stockMinimo - stockActual;
      
      // Determine severity: critical (0 stock) vs warning (below minimum)
      const severityClass = stockActual === 0 ? 'bg-red-500/10 text-red-400' : 'bg-orange-500/10 text-orange-400';
      const severityIcon = stockActual === 0 ? 'fa-circle-xmark' : 'fa-triangle-exclamation';
      
      return `
        <tr class="border-b border-white/5 hover:bg-white/3 transition-colors">
          <td class="px-4 py-4">
            <div class="flex items-center gap-3">
              <div class="w-10 h-10 rounded-lg ${severityClass} flex items-center justify-center flex-shrink-0">
                <i class="fa-solid ${severityIcon}"></i>
              </div>
              <div>
                <div class="text-white font-bold text-sm">${escapeHTML(p.nombre || '')}</div>
                <div class="text-zinc-500 text-xs mt-0.5 font-mono">${escapeHTML(p.numero_parte || 'N/A')}</div>
              </div>
            </div>
          </td>
          <td class="px-4 py-4 text-center">
            <div class="text-2xl font-black ${stockActual === 0 ? 'text-red-400' : 'text-orange-400'}">${stockActual}</div>
            <div class="text-xs text-zinc-500 mt-1">unidades</div>
          </td>
          <td class="px-4 py-4 text-center">
            <div class="text-lg font-bold text-zinc-400">${stockMinimo}</div>
            <div class="text-xs text-zinc-500 mt-1">mínimo</div>
          </td>
          <td class="px-4 py-4 text-center">
            <div class="text-lg font-bold text-purple-400">${diferencia}</div>
            <div class="text-xs text-zinc-500 mt-1">faltante${diferencia !== 1 ? 's' : ''}</div>
          </td>
          <td class="px-4 py-4 text-right">
            <div class="text-sm font-bold text-white">${formatCurrency(precioCompra)}</div>
            <div class="text-xs text-zinc-500 mt-1">costo unitario</div>
          </td>
          <td class="px-4 py-4 text-right">
            <div class="text-base font-black gradient-text">${formatCurrency(precioCompra * diferencia)}</div>
            <div class="text-xs text-zinc-500 mt-1">inversión sugerida</div>
          </td>
        </tr>
      `;
    }).join('');
    
    // Calculate total investment needed
    const inversionTotalSugerida = productosStockBajo.reduce((sum, p) => {
      const precioCompra = costosMap[p.id] || 0;
      const stockMinimo = p.stock_minimo || 0;
      const stockActual = p.stock || 0;
      const diferencia = stockMinimo - stockActual;
      return sum + (precioCompra * diferencia);
    }, 0);
    
    detallesHTML = `
      <div class="mb-6 p-4 rounded-xl" style="background: rgba(249, 115, 22, 0.1); border: 1px solid rgba(249, 115, 22, 0.3);">
        <div class="flex items-start gap-3">
          <i class="fa-solid fa-info-circle text-orange-400 text-xl flex-shrink-0 mt-0.5"></i>
          <div class="flex-1">
            <p class="text-orange-400 font-bold text-sm mb-1">Productos con Stock Bajo</p>
            <p class="text-zinc-300 text-xs leading-relaxed">
              Se encontraron <span class="font-bold text-white">${productosStockBajo.length}</span> producto${productosStockBajo.length !== 1 ? 's' : ''} 
              con stock por debajo del umbral mínimo. 
              Inversión total sugerida para alcanzar niveles óptimos: <span class="font-bold text-orange-400">${formatCurrency(inversionTotalSugerida)}</span>
            </p>
          </div>
        </div>
      </div>
      
      <div class="overflow-x-auto rounded-xl" style="background: rgba(255, 255, 255, 0.02); border: 1px solid rgba(255, 255, 255, 0.05);">
        <table class="w-full">
          <thead>
            <tr class="border-b border-white/10" style="background: rgba(255, 255, 255, 0.03);">
              <th class="px-4 py-3 text-left text-xs font-bold text-zinc-400 uppercase tracking-wider">Producto</th>
              <th class="px-4 py-3 text-center text-xs font-bold text-zinc-400 uppercase tracking-wider">Stock Actual</th>
              <th class="px-4 py-3 text-center text-xs font-bold text-zinc-400 uppercase tracking-wider">Umbral Mínimo</th>
              <th class="px-4 py-3 text-center text-xs font-bold text-zinc-400 uppercase tracking-wider">Diferencia</th>
              <th class="px-4 py-3 text-right text-xs font-bold text-zinc-400 uppercase tracking-wider">Precio Compra</th>
              <th class="px-4 py-3 text-right text-xs font-bold text-zinc-400 uppercase tracking-wider">Inversión Sugerida</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHTML}
          </tbody>
        </table>
      </div>
      
      <div class="mt-6 flex justify-end gap-3">
        <button onclick="window.ERPModule.switchERPTab('inventory')" 
          class="btn-primary px-6 py-3 rounded-xl text-sm font-bold">
          <i class="fa-solid fa-boxes-stacked mr-2"></i>
          Ir a Gestión de Inventario
        </button>
      </div>
    `;
  }
  
  // Create modal overlay for displaying the detailed list
  const modalHTML = `
    <div id="modal-stock-bajo" class="fixed inset-0 z-50 flex items-center justify-center p-4" 
      style="background: rgba(0, 0, 0, 0.8); backdrop-filter: blur(8px);">
      <div class="w-full max-w-6xl rounded-3xl p-8 max-h-[90vh] overflow-y-auto" 
        style="background: rgba(18, 18, 18, 0.95); backdrop-filter: blur(40px); border: 1px solid rgba(255, 255, 255, 0.1); box-shadow: 0 25px 50px rgba(0, 0, 0, 0.8);">
        
        <!-- Modal Header -->
        <div class="flex items-center justify-between mb-6">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-xl bg-orange-500/20 flex items-center justify-center">
              <i class="fa-solid fa-triangle-exclamation text-orange-400 text-xl"></i>
            </div>
            <div>
              <h3 class="text-2xl font-black gradient-text">Alertas de Stock Bajo</h3>
              <p class="text-zinc-500 text-xs mt-1">Productos que requieren reabastecimiento</p>
            </div>
          </div>
          <button onclick="document.getElementById('modal-stock-bajo').remove()" 
            class="w-10 h-10 rounded-xl hover:bg-white/5 flex items-center justify-center transition-colors text-zinc-400 hover:text-white">
            <i class="fa-solid fa-times text-xl"></i>
          </button>
        </div>
        
        <!-- Modal Content -->
        <div>
          ${detallesHTML}
        </div>
        
      </div>
    </div>
  `;
  
  // Check if modal already exists and remove it
  const existingModal = document.getElementById('modal-stock-bajo');
  if (existingModal) {
    existingModal.remove();
  }
  
  // Append modal to body
  document.body.insertAdjacentHTML('beforeend', modalHTML);
  
  console.log('[ERP] ✅ Low stock details modal displayed');
  showToast(`${productosStockBajo.length} producto${productosStockBajo.length !== 1 ? 's' : ''} con stock bajo`, 'info');
}

// Excel Import
export function descargarPlantillaExcel() {
  console.log('[ERP] 📥 Downloading Excel template...');
  
  // Generate 5-row sample data array with all required columns
  const plantillaData = [
    {
      'SKU': 'BAL-001-CER',
      'Nombre': 'Balatas Delanteras Cerámicas',
      'Marca_Pieza': 'Brembo',
      'Categoria_ID': 1,
      'Marca_Vehiculo': 'Nissan',
      'Modelo_Vehiculo': 'Versa',
      'Anos_Compatible': '2015-2023',
      'Cantidad': 20,
      'Precio_Compra_Mayorista': 380.00,
      'Precio_Venta_Publico': 450.00,
      'Imagen_URL': 'https://example.com/balatas-brembo.jpg',
      'Descripcion': 'Balatas cerámicas delanteras de alta calidad para Nissan Versa'
    },
    {
      'SKU': 'BUJ-NGK-7092',
      'Nombre': 'Bujía NGK Platinum',
      'Marca_Pieza': 'NGK',
      'Categoria_ID': 3,
      'Marca_Vehiculo': 'Honda',
      'Modelo_Vehiculo': 'Civic',
      'Anos_Compatible': '2016-2022',
      'Cantidad': 15,
      'Precio_Compra_Mayorista': 85.00,
      'Precio_Venta_Publico': 120.00,
      'Imagen_URL': 'https://example.com/bujia-ngk.jpg',
      'Descripcion': 'Bujía de platino NGK de alta durabilidad para Honda Civic'
    },
    {
      'SKU': 'NEW-PROD-001',
      'Nombre': 'Filtro de Aceite Premium',
      'Marca_Pieza': 'Fram',
      'Categoria_ID': 3,
      'Marca_Vehiculo': 'Toyota',
      'Modelo_Vehiculo': 'Corolla',
      'Anos_Compatible': '2018-2024',
      'Cantidad': 30,
      'Precio_Compra_Mayorista': 65.00,
      'Precio_Venta_Publico': 95.00,
      'Imagen_URL': 'https://example.com/filtro-fram.jpg',
      'Descripcion': 'Filtro de aceite de alto rendimiento Fram para Toyota Corolla'
    },
    {
      'SKU': 'NEW-PROD-002',
      'Nombre': 'Amortiguador Trasero Gas',
      'Marca_Pieza': 'Monroe',
      'Categoria_ID': 2,
      'Marca_Vehiculo': 'Mazda',
      'Modelo_Vehiculo': 'CX-5',
      'Anos_Compatible': '2019-2024',
      'Cantidad': 8,
      'Precio_Compra_Mayorista': 1250.00,
      'Precio_Venta_Publico': 1650.00,
      'Imagen_URL': 'https://example.com/amortiguador-monroe.jpg',
      'Descripcion': 'Amortiguador trasero de gas Monroe para Mazda CX-5'
    },
    {
      'SKU': 'NEW-PROD-003',
      'Nombre': 'Kit de Embrague Completo',
      'Marca_Pieza': 'LUK',
      'Categoria_ID': 3,
      'Marca_Vehiculo': 'Volkswagen',
      'Modelo_Vehiculo': 'Jetta',
      'Anos_Compatible': '2015-2021',
      'Cantidad': 5,
      'Precio_Compra_Mayorista': 2800.00,
      'Precio_Venta_Publico': 3500.00,
      'Imagen_URL': 'https://example.com/embrague-luk.jpg',
      'Descripcion': 'Kit de embrague completo LUK para Volkswagen Jetta'
    }
  ];
  
  // Convert array to worksheet using XLSX.utils.json_to_sheet()
  const ws = XLSX.utils.json_to_sheet(plantillaData);
  
  // Create workbook and append sheet named "Lote Mayorista"
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Lote Mayorista');
  
  // Download file as "lote_mayorista_autotech.xlsx" using XLSX.writeFile()
  XLSX.writeFile(wb, 'lote_mayorista_autotech.xlsx');
  
  console.log('[ERP] ✅ Excel template downloaded successfully - Details:', {
    fileName: 'lote_mayorista_autotech.xlsx',
    sampleRows: plantillaData.length,
    columns: Object.keys(plantillaData[0]).length
  });
  showToast(`✅ Plantilla descargada: ${plantillaData.length} filas de ejemplo`, 'success');
}

export function handleFileSelect(event) {
  console.log('[ERP] 📤 Handling file selection...');
  
  // Get file from event.target.files[0]
  const file = event.target.files[0];
  
  // Validate that a file was selected
  if (!file) {
    console.warn('[ERP] ⚠️  No file selected');
    showToast('Por favor selecciona un archivo', 'warning');
    return;
  }
  
  // Validate file type (.xlsx or .xls)
  const fileName = file.name.toLowerCase();
  const isValidType = fileName.endsWith('.xlsx') || fileName.endsWith('.xls');
  
  if (!isValidType) {
    console.error('[ERP] ❌ Invalid file type:', fileName);
    showToast('Formato no válido. Solo se aceptan archivos .xlsx o .xls', 'error');
    
    // Offer template download
    showFormatErrorModal();
    
    // Reset file input
    event.target.value = '';
    return;
  }
  
  console.log('[ERP] ✅ Valid Excel file detected:', file.name);
  
  // Create FileReader instance
  const reader = new FileReader();
  
  // Define onload handler for when file is read
  reader.onload = function(e) {
    try {
      console.log('[ERP] 📖 File read successfully, parsing Excel data...');
      
      // Get the ArrayBuffer data
      const data = new Uint8Array(e.target.result);
      
      // Parse with XLSX.read(data, {type: 'array'})
      const workbook = XLSX.read(data, { type: 'array' });
      
      console.log('[ERP] 📊 Workbook parsed, sheet names:', workbook.SheetNames);
      
      // Extract first sheet
      const firstSheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[firstSheetName];
      
      // Convert to JSON using XLSX.utils.sheet_to_json()
      const jsonData = XLSX.utils.sheet_to_json(worksheet);
      
      console.log('[ERP] ✅ Excel file parsed successfully - Summary:', {
        fileName: file.name,
        sheetName: firstSheetName,
        rowsFound: jsonData.length,
        fileSize: `${(file.size / 1024).toFixed(2)} KB`
      });
      
      // Validate that Excel has data
      if (!jsonData || jsonData.length === 0) {
        console.error('[ERP] ❌ Excel file is empty');
        showToast('El archivo Excel está vacío. Por favor agrega datos antes de importar.', 'warning');
        event.target.value = '';
        return;
      }
      
      // Validate required columns exist
      const requiredColumns = [
        'SKU', 
        'Nombre', 
        'Cantidad', 
        'Precio_Compra_Mayorista', 
        'Precio_Venta_Publico'
      ];
      
      const firstRow = jsonData[0];
      const missingColumns = [];
      
      for (const col of requiredColumns) {
        if (!(col in firstRow)) {
          missingColumns.push(col);
        }
      }
      
      if (missingColumns.length > 0) {
        console.error('[ERP] ❌ Missing required columns:', missingColumns);
        showToast(
          `El formato del Excel no es válido. Faltan columnas requeridas: ${missingColumns.join(', ')}`, 
          'error'
        );
        
        // Offer template download
        showFormatErrorModal();
        
        event.target.value = '';
        return;
      }
      
      console.log('[ERP] ✅ All required columns present');
      
      // Call processExcelData() with parsed JSON
      processExcelData(jsonData, event);
      
    } catch (error) {
      console.error('[ERP] ❌ Error parsing Excel file:', error);
      
      // Check if error is a network failure or file reading issue
      if (error.message && (error.message.includes('Failed to fetch') || error.message.includes('Network') || error.message.includes('network'))) {
        showToast('⚠️ Error de conexión: Verifica tu conexión a internet', 'error');
      } else {
        showToast('Error al procesar el archivo Excel: ' + error.message, 'error');
      }
      
      // Reset file input
      event.target.value = '';
    }
  };
  
  // Define onerror handler
  reader.onerror = function(error) {
    console.error('[ERP] ❌ Error reading file:', error);
    showToast('Error al leer el archivo', 'error');
    // Reset file input
    event.target.value = '';
  };
  
  // Read file as ArrayBuffer
  reader.readAsArrayBuffer(file);
  
  console.log('[ERP] 📂 Reading file as ArrayBuffer...');
}

// Helper function to show format error modal with template download option
function showFormatErrorModal() {
  const modalHTML = `
    <div id="modal-format-error" class="fixed inset-0 z-50 flex items-center justify-center p-4" 
      style="background: rgba(0, 0, 0, 0.8); backdrop-filter: blur(8px);">
      <div class="w-full max-w-md rounded-3xl p-8" 
        style="background: rgba(18, 18, 18, 0.95); backdrop-filter: blur(40px); border: 1px solid rgba(239, 68, 68, 0.3); box-shadow: 0 25px 50px rgba(0, 0, 0, 0.8);">
        
        <!-- Modal Header -->
        <div class="flex items-center justify-between mb-6">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-xl bg-red-500/20 flex items-center justify-center">
              <i class="fa-solid fa-circle-exclamation text-red-400 text-xl"></i>
            </div>
            <div>
              <h3 class="text-xl font-black text-white">Formato Inválido</h3>
            </div>
          </div>
          <button onclick="document.getElementById('modal-format-error').remove()" 
            class="w-10 h-10 rounded-xl hover:bg-white/5 flex items-center justify-center transition-colors text-zinc-400 hover:text-white">
            <i class="fa-solid fa-times text-xl"></i>
          </button>
        </div>
        
        <!-- Modal Content -->
        <div class="mb-6">
          <p class="text-zinc-300 text-sm leading-relaxed mb-4">
            El archivo que intentas importar no tiene el formato correcto. 
            Para importar correctamente, descarga nuestra plantilla de Excel y úsala como referencia.
          </p>
          
          <div class="p-4 rounded-xl mb-4" style="background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3);">
            <p class="text-xs text-zinc-400 mb-2 font-bold uppercase tracking-wide">Columnas Requeridas:</p>
            <ul class="text-xs text-zinc-300 space-y-1">
              <li><i class="fa-solid fa-check text-red-400 mr-2"></i>SKU</li>
              <li><i class="fa-solid fa-check text-red-400 mr-2"></i>Nombre</li>
              <li><i class="fa-solid fa-check text-red-400 mr-2"></i>Cantidad</li>
              <li><i class="fa-solid fa-check text-red-400 mr-2"></i>Precio_Compra_Mayorista</li>
              <li><i class="fa-solid fa-check text-red-400 mr-2"></i>Precio_Venta_Publico</li>
            </ul>
          </div>
        </div>
        
        <!-- Action Buttons -->
        <div class="flex flex-col gap-3">
          <button onclick="window.ERPModule.descargarPlantillaExcel(); document.getElementById('modal-format-error').remove();" 
            class="btn-primary px-6 py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-2">
            <i class="fa-solid fa-download"></i>
            Descargar Plantilla Excel
          </button>
          <button onclick="document.getElementById('modal-format-error').remove()" 
            class="btn-secondary px-6 py-3 rounded-xl text-sm font-bold">
            Cerrar
          </button>
        </div>
        
      </div>
    </div>
  `;
  
  // Remove existing modal if present
  const existingModal = document.getElementById('modal-format-error');
  if (existingModal) {
    existingModal.remove();
  }
  
  // Append modal to body
  document.body.insertAdjacentHTML('beforeend', modalHTML);
}

// Helper function to show validation errors modal
function showValidationErrorsModal(errors, validCount, totalCount) {
  const errorListHTML = errors.slice(0, 10).map(error => `
    <li class="flex items-start gap-2">
      <i class="fa-solid fa-circle-xmark text-red-400 mt-0.5 flex-shrink-0"></i>
      <span class="text-xs text-zinc-300">${error}</span>
    </li>
  `).join('');
  
  const hasMoreErrors = errors.length > 10;
  const moreErrorsText = hasMoreErrors 
    ? `<p class="text-xs text-zinc-500 mt-2 italic">... y ${errors.length - 10} error(es) más</p>` 
    : '';
  
  const modalHTML = `
    <div id="modal-validation-errors" class="fixed inset-0 z-50 flex items-center justify-center p-4" 
      style="background: rgba(0, 0, 0, 0.8); backdrop-filter: blur(8px);">
      <div class="w-full max-w-2xl rounded-3xl p-8 max-h-[90vh] overflow-y-auto" 
        style="background: rgba(18, 18, 18, 0.95); backdrop-filter: blur(40px); border: 1px solid rgba(239, 68, 68, 0.3); box-shadow: 0 25px 50px rgba(0, 0, 0, 0.8);">
        
        <!-- Modal Header -->
        <div class="flex items-center justify-between mb-6">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-xl bg-red-500/20 flex items-center justify-center">
              <i class="fa-solid fa-triangle-exclamation text-red-400 text-xl"></i>
            </div>
            <div>
              <h3 class="text-xl font-black text-white">Errores de Validación</h3>
              <p class="text-zinc-500 text-xs mt-1">${errors.length} error(es) encontrado(s) en ${totalCount} fila(s)</p>
            </div>
          </div>
          <button onclick="document.getElementById('modal-validation-errors').remove()" 
            class="w-10 h-10 rounded-xl hover:bg-white/5 flex items-center justify-center transition-colors text-zinc-400 hover:text-white">
            <i class="fa-solid fa-times text-xl"></i>
          </button>
        </div>
        
        <!-- Modal Content -->
        <div class="mb-6">
          <div class="flex items-start gap-3 p-4 rounded-xl mb-4" style="background: rgba(59, 130, 246, 0.1); border: 1px solid rgba(59, 130, 246, 0.3);">
            <i class="fa-solid fa-info-circle text-blue-400 flex-shrink-0 mt-0.5"></i>
            <div class="flex-1">
              <p class="text-blue-400 font-bold text-xs mb-1">Resumen de Validación</p>
              <p class="text-zinc-300 text-xs leading-relaxed">
                Se encontraron <span class="font-bold text-white">${errors.length}</span> error(es) 
                en <span class="font-bold text-white">${totalCount}</span> fila(s). 
                ${validCount > 0 
                  ? `<span class="font-bold text-green-400">${validCount}</span> fila(s) son válidas, pero no se procesarán hasta que corrijas todos los errores.` 
                  : 'No se pudo procesar ninguna fila.'}
              </p>
            </div>
          </div>
          
          <div class="p-4 rounded-xl" style="background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3);">
            <p class="text-xs text-zinc-400 mb-3 font-bold uppercase tracking-wide">Errores Detectados:</p>
            <ul class="space-y-2">
              ${errorListHTML}
            </ul>
            ${moreErrorsText}
          </div>
          
          <div class="mt-4 p-4 rounded-xl" style="background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.3);">
            <p class="text-xs text-zinc-400 mb-2 font-bold uppercase tracking-wide">Validaciones Requeridas:</p>
            <ul class="text-xs text-zinc-300 space-y-1">
              <li><i class="fa-solid fa-check text-amber-400 mr-2"></i><span class="font-bold">SKU</span> y <span class="font-bold">Nombre</span> no deben estar vacíos</li>
              <li><i class="fa-solid fa-check text-amber-400 mr-2"></i><span class="font-bold">Cantidad</span> debe ser un número mayor o igual a 0</li>
              <li><i class="fa-solid fa-check text-amber-400 mr-2"></i><span class="font-bold">Precio_Compra_Mayorista</span> debe ser un número mayor o igual a 0</li>
              <li><i class="fa-solid fa-check text-amber-400 mr-2"></i><span class="font-bold">Precio_Venta_Publico</span> debe ser un número mayor o igual a 0</li>
            </ul>
          </div>
        </div>
        
        <!-- Action Buttons -->
        <div class="flex flex-col sm:flex-row gap-3">
          <button onclick="window.ERPModule.descargarPlantillaExcel(); document.getElementById('modal-validation-errors').remove();" 
            class="btn-secondary px-6 py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-2">
            <i class="fa-solid fa-download"></i>
            Descargar Plantilla
          </button>
          <button onclick="document.getElementById('modal-validation-errors').remove()" 
            class="btn-primary px-6 py-3 rounded-xl text-sm font-bold flex-1">
            Entendido
          </button>
        </div>
        
      </div>
    </div>
  `;
  
  // Remove existing modal if present
  const existingModal = document.getElementById('modal-validation-errors');
  if (existingModal) {
    existingModal.remove();
  }
  
  // Append modal to body
  document.body.insertAdjacentHTML('beforeend', modalHTML);
}

async function processExcelData(jsonData, fileInputEvent) {
  const negocioActivo = requerirNegocioERP();
  if (negocioActivo === null) return;
  const usuarioId = currentUser?.id;
  console.log('[ERP] 🔄 Processing Excel data...');
  
  try {
    // Validate that jsonData is not empty
    if (!jsonData || jsonData.length === 0) {
      console.error('[ERP] ❌ No data found in Excel file');
      showToast('El archivo Excel no contiene datos', 'warning');
      return;
    }
    
    console.log(`[ERP] 📊 Processing ${jsonData.length} rows from Excel...`);
    
    // Fetch all existing products from productos table
    const { data: productosActuales, error: productosError } = await supabaseClient
      .from('productos')
      .select('id, numero_parte, nombre, stock, precio, precio_venta_publico')
      .eq('refaccionaria_id', negocioActivo);
    
    if (productosError) {
      console.error('[ERP] ❌ Error fetching existing products:', productosError);
      throw productosError;
    }
    
    console.log(`[ERP] ✅ Fetched ${productosActuales?.length || 0} existing products from database`);
    
    if (negocioActivo !== requerirNegocioERP() || usuarioId !== currentUser?.id) return;

    // Build productosMap: { SKU_UPPERCASE: product_data }
    const productosMap = {};
    (productosActuales || []).forEach(p => {
      if (p.numero_parte) {
        const skuUppercase = String(p.numero_parte).trim().toUpperCase();
        productosMap[skuUppercase] = p;
      }
    });
    
    console.log(`[ERP] 📋 Built productosMap with ${Object.keys(productosMap).length} SKU keys`);
    
    // Iterate through each Excel row and process with validation
    const validationErrors = [];
    
    previewData = jsonData.map((row, index) => {
      const rowNumber = index + 2; // +2 because Excel is 1-indexed and row 1 is headers
      
      // Normalize SKU (trim and uppercase)
      const sku = String(row.SKU || '').trim().toUpperCase();
      
      // Validate required fields - SKU
      if (!sku) {
        console.warn(`[ERP] ⚠️  Row ${rowNumber}: Missing SKU, skipping`);
        validationErrors.push(`Fila ${rowNumber}: Falta SKU`);
        return null;
      }
      
      // Validate required fields - Nombre
      const nombre = String(row.Nombre || '').trim();
      if (!nombre) {
        console.warn(`[ERP] ⚠️  Row ${rowNumber}: Missing Nombre, skipping`);
        validationErrors.push(`Fila ${rowNumber} (${sku}): Falta Nombre`);
        return null;
      }
      
      // Match against productosMap to detect existing products
      const productoExistente = productosMap[sku];
      
      // Parse and validate numeric values
      const cantidadRaw = row.Cantidad;
      const precioCompraRaw = row.Precio_Compra_Mayorista;
      const precioVentaRaw = row.Precio_Venta_Publico;
      
      // Validate Cantidad (must be numeric and >= 0)
      const cantidad = Number(cantidadRaw);
      if (isNaN(cantidad) || cantidad < 0) {
        console.warn(`[ERP] ⚠️  Row ${rowNumber} (${sku}): Invalid Cantidad value: "${cantidadRaw}"`);
        validationErrors.push(`Fila ${rowNumber} (${sku}): Cantidad inválida - debe ser un número >= 0`);
        return null;
      }
      
      // Validate Precio_Compra_Mayorista (must be numeric and >= 0)
      const precio_compra = Number(precioCompraRaw);
      if (isNaN(precio_compra) || precio_compra < 0) {
        console.warn(`[ERP] ⚠️  Row ${rowNumber} (${sku}): Invalid Precio_Compra_Mayorista value: "${precioCompraRaw}"`);
        validationErrors.push(`Fila ${rowNumber} (${sku}): Precio de Compra inválido - debe ser un número >= 0`);
        return null;
      }
      
      // Validate Precio_Venta_Publico (must be numeric and >= 0)
      const precio_venta = Number(precioVentaRaw);
      if (isNaN(precio_venta) || precio_venta < 0) {
        console.warn(`[ERP] ⚠️  Row ${rowNumber} (${sku}): Invalid Precio_Venta_Publico value: "${precioVentaRaw}"`);
        validationErrors.push(`Fila ${rowNumber} (${sku}): Precio de Venta inválido - debe ser un número >= 0`);
        return null;
      }
      
      // Calculate margin: precio_venta - precio_compra
      const margen = precio_venta - precio_compra;
      
      // Classify each row as es_nuevo (true/false)
      const es_nuevo = !productoExistente;
      
      // Calculate stock_actual and stock_nuevo
      const stock_actual = productoExistente ? (productoExistente.stock || 0) : 0;
      const stock_nuevo = productoExistente 
        ? stock_actual + cantidad 
        : cantidad;
      
      // Get existing precio_venta for comparison (use precio or precio_venta_publico)
      const precio_actual = productoExistente 
        ? (productoExistente.precio || productoExistente.precio_venta_publico || 0) 
        : 0;
      
      // Store processed data with all required fields
      const processedItem = {
        // Excel data
        sku,
        nombre,
        marca_pieza: String(row.Marca_Pieza || 'OEM').trim(),
        categoria_id: Number(row.Categoria_ID) || 1,
        marca_vehiculo: String(row.Marca_Vehiculo || 'Universal').trim(),
        modelo_vehiculo: String(row.Modelo_Vehiculo || '').trim(),
        anos_compatible: String(row.Anos_Compatible || '2015-2025').trim(),
        cantidad,
        precio_compra,
        precio_venta,
        imagen_url: String(row.Imagen_URL || '').trim(),
        descripcion: String(row.Descripcion || '').trim(),
        
        // Calculated fields
        margen,
        margen_porcentaje: precio_compra > 0 ? (margen / precio_compra) * 100 : 0,
        
        // Classification metadata
        es_nuevo,
        stock_actual,
        stock_nuevo,
        precio_actual,
        producto_id: productoExistente?.id || null,
        
        // For display purposes
        stock_change: es_nuevo ? `0 → ${stock_nuevo}` : `${stock_actual} → ${stock_nuevo}`
      };
      
      console.log(`[ERP] ${es_nuevo ? '🆕 NEW' : '🔄 UPDATE'} - SKU: ${sku}, Stock: ${processedItem.stock_change}, Margin: $${margen.toFixed(2)}`);
      
      return processedItem;
    }).filter(item => item !== null); // Remove any null items from validation failures
    
    // If there are validation errors, show them to the user
    if (validationErrors.length > 0) {
      console.error('[ERP] ❌ Validation errors found:', validationErrors);
      
      // Show modal with validation errors
      showValidationErrorsModal(validationErrors, previewData.length, jsonData.length);
      
      // Reset file input if provided
      if (fileInputEvent) {
        fileInputEvent.target.value = '';
      }
      
      // Clear preview data
      previewData = [];
      return;
    }
    
    console.log(`[ERP] ✅ Processed ${previewData.length} valid rows - Classification:`, {
      newProducts: previewData.filter(p => p.es_nuevo).length,
      updates: previewData.filter(p => !p.es_nuevo).length,
      totalRows: previewData.length
    });
    
    // Call renderPreview() to display the processed data
    renderPreview();
    
  } catch (error) {
    console.error('[ERP] ❌ Error processing Excel data:', error);
    
    // Check if error is a network failure
    if (error.message && (error.message.includes('Failed to fetch') || error.message.includes('Network') || error.message.includes('network'))) {
      showToast('⚠️ Error de conexión: Verifica tu conexión a internet y vuelve a intentar', 'error');
    } else {
      showToast('Error al procesar los datos del Excel: ' + error.message, 'error');
    }
    
    // Reset preview data on error
    previewData = [];
  }
}

function renderPreview() {
  console.log('[ERP] 🎨 Rendering preview...');
  
  // Validate previewData exists and is not empty
  if (!previewData || previewData.length === 0) {
    console.warn('[ERP] ⚠️  No preview data available');
    const previewContainer = document.getElementById('excel-preview');
    if (previewContainer) {
      previewContainer.innerHTML = `
        <div class="text-center py-12">
          <div class="w-16 h-16 rounded-full bg-zinc-800 flex items-center justify-center mx-auto mb-4">
            <i class="fa-solid fa-file-excel text-zinc-600 text-2xl"></i>
          </div>
          <p class="text-zinc-500 text-sm">No hay datos para previsualizar</p>
        </div>
      `;
    }
    return;
  }
  
  // Calculate summary statistics
  const countNuevas = previewData.filter(p => p.es_nuevo).length;
  const countActualizadas = previewData.filter(p => !p.es_nuevo).length;
  
  // Calculate totalInversion: sum(precio_compra × cantidad) for all items
  const totalInversion = previewData.reduce((sum, p) => {
    return sum + (p.precio_compra * p.cantidad);
  }, 0);
  
  // Calculate totalMargen: sum(margen × cantidad) for all items
  const totalMargen = previewData.reduce((sum, p) => {
    return sum + (p.margen * p.cantidad);
  }, 0);
  
  // Format currency helper (declared before its first use: a const is not hoisted)
  const formatCurrency = (value) => {
    return value.toLocaleString('es-MX', {
      style: 'currency',
      currency: 'MXN',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  };
  
  console.log('[ERP] ✅ Preview ready - Summary Statistics:', {
    newProducts: countNuevas,
    updatedProducts: countActualizadas,
    totalInvestment: formatCurrency(totalInversion),
    totalMargin: formatCurrency(totalMargen),
    roi: `${totalInversion > 0 ? ((totalMargen / totalInversion) * 100).toFixed(1) : 0}%`
  });
  
  // Render summary card with 4 metrics
  const summaryCardHTML = `
    <div class="mb-6 p-6 rounded-xl" style="background: rgba(249, 115, 22, 0.1); border: 1px solid rgba(249, 115, 22, 0.3);">
      <div class="flex items-center gap-3 mb-4">
        <div class="w-12 h-12 rounded-xl bg-orange-500/20 flex items-center justify-center">
          <i class="fa-solid fa-file-excel text-orange-400 text-xl"></i>
        </div>
        <div>
          <h3 class="text-xl font-black text-white">Vista Previa de Importación</h3>
          <p class="text-zinc-400 text-xs mt-1">Revisa los datos antes de confirmar</p>
        </div>
      </div>
      
      <!-- 4 Metrics Grid -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-4">
        
        <!-- Metric 1: Piezas Nuevas -->
        <div class="p-4 rounded-lg" style="background: rgba(34, 197, 94, 0.15); border: 1px solid rgba(34, 197, 94, 0.3);">
          <div class="text-3xl font-black text-green-400">${countNuevas}</div>
          <div class="text-xs text-zinc-400 uppercase tracking-wide mt-1">Piezas Nuevas</div>
        </div>
        
        <!-- Metric 2: Piezas Actualizadas -->
        <div class="p-4 rounded-lg" style="background: rgba(59, 130, 246, 0.15); border: 1px solid rgba(59, 130, 246, 0.3);">
          <div class="text-3xl font-black text-blue-400">${countActualizadas}</div>
          <div class="text-xs text-zinc-400 uppercase tracking-wide mt-1">Actualizadas</div>
        </div>
        
        <!-- Metric 3: Inversión Total -->
        <div class="p-4 rounded-lg" style="background: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.3);">
          <div class="text-xl font-black text-amber-400">${formatCurrency(totalInversion)}</div>
          <div class="text-xs text-zinc-400 uppercase tracking-wide mt-1">Inversión Total</div>
        </div>
        
        <!-- Metric 4: Margen Total -->
        <div class="p-4 rounded-lg" style="background: rgba(168, 85, 247, 0.15); border: 1px solid rgba(168, 85, 247, 0.3);">
          <div class="text-xl font-black text-purple-400">${formatCurrency(totalMargen)}</div>
          <div class="text-xs text-zinc-400 uppercase tracking-wide mt-1">Margen Total</div>
        </div>
        
      </div>
    </div>
  `;
  
  // Generate comparison table rows
  const tableRowsHTML = previewData.map(item => {
    // Determine badge class and text based on es_nuevo flag
    const badgeClass = item.es_nuevo 
      ? 'bg-green-500/20 text-green-400 border-green-500/30' 
      : 'bg-blue-500/20 text-blue-400 border-blue-500/30';
    const badgeText = item.es_nuevo ? 'NEW' : 'UPDATE';
    const badgeIcon = item.es_nuevo ? 'fa-plus' : 'fa-arrow-up';
    
    // Show stock change: "old → new" or "0 → new" for new items
    const stockDisplay = item.stock_change;
    
    // Determine margin color: red for negative, purple/green for positive
    const margenColor = item.margen < 0 ? 'text-red-400' : 'text-purple-400';
    const margenIcon = item.margen < 0 ? 'fa-triangle-exclamation' : 'fa-check-circle';
    
    return `
      <tr class="border-b border-white/5 hover:bg-white/3 transition-colors">
        
        <!-- Badge Column -->
        <td class="px-4 py-4">
          <div class="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border ${badgeClass}">
            <i class="fa-solid ${badgeIcon} text-xs"></i>
            <span class="text-xs font-bold">${badgeText}</span>
          </div>
        </td>
        
        <!-- SKU Column -->
        <td class="px-4 py-4">
          <div class="font-mono text-sm font-bold text-white">${escapeHTML(item.sku || '')}</div>
        </td>
        
        <!-- Nombre Column -->
        <td class="px-4 py-4">
          <div class="text-sm text-zinc-300 max-w-xs truncate" title="${escapeHTML(item.nombre || '')}">${escapeHTML(item.nombre || '')}</div>
        </td>
        
        <!-- Stock (old→new) Column -->
        <td class="px-4 py-4 text-center">
          <div class="text-sm font-bold text-zinc-300">${stockDisplay}</div>
        </td>
        
        <!-- Precio Compra Column -->
        <td class="px-4 py-4 text-right">
          <div class="text-sm font-bold text-amber-400">${formatCurrency(item.precio_compra)}</div>
        </td>
        
        <!-- Precio Venta Column -->
        <td class="px-4 py-4 text-right">
          <div class="text-sm font-bold text-green-400">${formatCurrency(item.precio_venta)}</div>
        </td>
        
        <!-- Margen Column (highlight negative in red) -->
        <td class="px-4 py-4 text-right">
          <div class="flex items-center justify-end gap-2">
            <i class="fa-solid ${margenIcon} text-xs ${margenColor}"></i>
            <span class="text-sm font-black ${margenColor}">${formatCurrency(item.margen)}</span>
          </div>
          <div class="text-xs text-zinc-500 mt-0.5">${item.margen_porcentaje.toFixed(1)}%</div>
        </td>
        
      </tr>
    `;
  }).join('');
  
  // Render comparison table with all columns
  const comparisonTableHTML = `
    <div class="overflow-x-auto rounded-xl mb-6" style="background: rgba(255, 255, 255, 0.02); border: 1px solid rgba(255, 255, 255, 0.05);">
      <table class="w-full">
        <thead>
          <tr class="border-b border-white/10" style="background: rgba(255, 255, 255, 0.03);">
            <th class="px-4 py-3 text-left text-xs font-bold text-zinc-400 uppercase tracking-wider">Estado</th>
            <th class="px-4 py-3 text-left text-xs font-bold text-zinc-400 uppercase tracking-wider">SKU</th>
            <th class="px-4 py-3 text-left text-xs font-bold text-zinc-400 uppercase tracking-wider">Nombre</th>
            <th class="px-4 py-3 text-center text-xs font-bold text-zinc-400 uppercase tracking-wider">Stock (old→new)</th>
            <th class="px-4 py-3 text-right text-xs font-bold text-zinc-400 uppercase tracking-wider">Precio Compra</th>
            <th class="px-4 py-3 text-right text-xs font-bold text-zinc-400 uppercase tracking-wider">Precio Venta</th>
            <th class="px-4 py-3 text-right text-xs font-bold text-zinc-400 uppercase tracking-wider">Margen</th>
          </tr>
        </thead>
        <tbody>
          ${tableRowsHTML}
        </tbody>
      </table>
    </div>
  `;
  
  // Render action buttons: "Cancelar" and "Confirmar Importación"
  const actionButtonsHTML = `
    <div class="flex justify-end gap-3">
      <button onclick="window.ERPModule.cancelarImportacion()" 
        class="btn-secondary px-6 py-3 rounded-xl text-sm font-bold hover:bg-white/5 transition-all">
        <i class="fa-solid fa-times mr-2"></i>
        Cancelar
      </button>
      <button onclick="window.ERPModule.confirmarImportacion()" 
        class="btn-primary px-6 py-3 rounded-xl text-sm font-bold">
        <i class="fa-solid fa-check mr-2"></i>
        Confirmar Importación
      </button>
    </div>
  `;
  
  // Combine all HTML sections
  const previewHTML = summaryCardHTML + comparisonTableHTML + actionButtonsHTML;
  
  // Insert into excel-preview container
  const previewContainer = document.getElementById('excel-preview');
  if (previewContainer) {
    previewContainer.innerHTML = previewHTML;
    console.log('[ERP] ✅ Preview rendered successfully - Details:', {
      totalRows: previewData.length,
      newProducts: countNuevas,
      updates: countActualizadas,
      investment: formatCurrency(totalInversion)
    });
    showToast(`✅ Vista previa lista: ${countNuevas} nuevas, ${countActualizadas} actualizadas - Inversión: ${formatCurrency(totalInversion)}`, 'success');
  } else {
    console.error('[ERP] ❌ Preview container #excel-preview not found');
  }
}

export function cancelarImportacion() {
  console.log('[ERP] ❌ Canceling import...');
  
  // Clear previewData array
  previewData = [];
  
  // Clear excel-preview container
  const previewContainer = document.getElementById('excel-preview');
  if (previewContainer) {
    previewContainer.innerHTML = `
      <div class="text-center py-12">
        <div class="w-16 h-16 rounded-full bg-zinc-800 flex items-center justify-center mx-auto mb-4">
          <i class="fa-solid fa-file-excel text-zinc-600 text-2xl"></i>
        </div>
        <p class="text-zinc-500 text-sm">Importación cancelada</p>
        <p class="text-zinc-600 text-xs mt-2">Selecciona un archivo Excel para comenzar</p>
      </div>
    `;
  }
  
  // Reset file input
  const fileInput = document.getElementById('file-input-excel');
  if (fileInput) {
    fileInput.value = '';
  }
  
  console.log('[ERP] ✅ Import canceled - Cleanup completed:', {
    previewDataCleared: true,
    fileInputReset: true
  });
  showToast('❌ Importación cancelada', 'info');
}

export async function confirmarImportacion() {
  const negocioActivo = requerirNegocioERP();
  if (negocioActivo === null) return;
  console.log('[ERP] ✅ Confirming import...');
  
  // Verify role permissions (empleado or admin_refaccionaria only)
  if (currentRole !== 'empleado' && currentRole !== 'admin_refaccionaria' && currentRole !== 'superadmin') {
    console.warn('[ERP] ⚠️  Unauthorized access attempt to confirmarImportacion');
    showToast('No tienes permisos para acceder al ERP', 'warning');
    return;
  }
  
  // Validate that previewData exists and is not empty
  if (!previewData || previewData.length === 0) {
    console.warn('[ERP] ⚠️  No import data to confirm');
    showToast('No hay datos para importar', 'warning');
    return;
  }
  
  // Verify user authentication
  if (!currentUser || !currentUser.id) {
    console.error('[ERP] ❌ User not authenticated');
    showToast('Error: Usuario no autenticado', 'error');
    return;
  }
  
  // Find and disable the confirm button with loading state
  const btnConfirmar = document.querySelector('button[onclick="window.ERPModule.confirmarImportacion()"]');
  
  escriturasERP++;
  try {
    // Disable confirm button and show loading state
    if (btnConfirmar) {
      btnConfirmar.disabled = true;
      btnConfirmar.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>Importando...';
    }
    
    console.log(`[ERP] 📦 Starting import of ${previewData.length} items...`);
    
    // Initialize counters for batch summary
    let piezasNuevas = 0;
    let piezasActualizadas = 0;
    let inversionTotal = 0;
    let erroresCount = 0;
    
    // Iterate through previewData array
    for (let i = 0; i < previewData.length; i++) {
      const item = previewData[i];
      console.log(`[ERP] Processing item ${i + 1}/${previewData.length}: ${item.sku} (${item.es_nuevo ? 'NEW' : 'UPDATE'})`);
      
      try {
        if (item.es_nuevo) {
          // ── NEW PRODUCT FLOW ──────────────────────
          console.log(`[ERP] 🆕 Inserting new product: ${item.sku}`);
          
          // INSERT into productos table with all fields
          const { data: newProduct, error: productInsertError } = await supabaseClient
            .from('productos')
            .insert([{
              refaccionaria_id: negocioActivo,
              numero_parte: item.sku,
              nombre: item.nombre,
              marca_pieza: item.marca_pieza,
              categoria_id: item.categoria_id,
              marca_vehiculo: item.marca_vehiculo,
              modelo_vehiculo: item.modelo_vehiculo,
              anos_compatible: item.anos_compatible,
              precio: item.precio_venta,
              stock: item.cantidad,
              imagen_url: item.imagen_url || null,
              descripcion: item.descripcion || null,
              activo: true
            }])
            .select()
            .single();
          
          if (productInsertError) {
            console.error(`[ERP] ❌ Error inserting product ${item.sku}:`, productInsertError);
            throw productInsertError;
          }
          
          console.log(`[ERP] ✅ Product inserted with ID: ${newProduct.id}`);
          
          // INSERT into productos_costos table with producto_id and precio_compra
          const { error: costInsertError } = await supabaseClient
            .from('productos_costos')
            .insert([{
              producto_id: newProduct.id,
              precio_compra_mayorista: item.precio_compra
            }]);
          
          if (costInsertError) {
            console.error(`[ERP] ❌ Error inserting cost for product ${item.sku}:`, costInsertError);
            throw costInsertError;
          }
          
          console.log(`[ERP] ✅ Cost record inserted for product ID: ${newProduct.id}`);
          
          // INSERT into movimientos_inventario with tipo='entrada_compra'
          const { error: movimientoInsertError } = await supabaseClient
            .from('movimientos_inventario')
            .insert([{
              producto_id: newProduct.id,
              tipo_movimiento: 'entrada_compra',
              cantidad: item.cantidad,
              precio_unitario: item.precio_compra,
              usuario_id: currentUser.id,
              notas: `Importación Excel - Producto Nuevo: ${item.sku}`
            }]);
          
          if (movimientoInsertError) {
            console.error(`[ERP] ⚠️  Warning: Could not log movement for ${item.sku}:`, movimientoInsertError);
            // Continue even if movement logging fails
          } else {
            console.log(`[ERP] ✅ Movement logged for product ID: ${newProduct.id}`);
          }
          
          // Update counters
          piezasNuevas++;
          inversionTotal += item.precio_compra * item.cantidad;
          
        } else {
          // ── UPDATE PRODUCT FLOW ──────────────────
          console.log(`[ERP] 🔄 Updating existing product: ${item.sku} (ID: ${item.producto_id})`);
          
          // UPDATE productos table: set stock=stock_nuevo and precio=precio_venta.
          // The paired columns get the same values: trg_sync_productos does not
          // sync them on UPDATE and would revert stock when only stock is set to 0.
          const { error: productUpdateError } = await supabaseClient
            .from('productos')
            .update({
              stock: item.stock_nuevo,
              stock_actual: item.stock_nuevo,
              precio: item.precio_venta,
              precio_venta_publico: item.precio_venta
            })
            .eq('id', item.producto_id)
            .eq('refaccionaria_id', negocioActivo)
            .select('id').single();
          
          if (productUpdateError) {
            console.error(`[ERP] ❌ Error updating product ${item.sku}:`, productUpdateError);
            throw productUpdateError;
          }
          
          console.log(`[ERP] ✅ Product updated: stock=${item.stock_nuevo}, precio=${item.precio_venta}`);
          
          // UPSERT productos_costos table with onConflict='producto_id'
          const { error: costUpsertError } = await supabaseClient
            .from('productos_costos')
            .upsert({
              producto_id: item.producto_id,
              precio_compra_mayorista: item.precio_compra
            }, { onConflict: 'producto_id' });
          
          if (costUpsertError) {
            console.error(`[ERP] ❌ Error upserting cost for product ${item.sku}:`, costUpsertError);
            throw costUpsertError;
          }
          
          console.log(`[ERP] ✅ Cost record upserted for product ID: ${item.producto_id}`);
          
          // INSERT into movimientos_inventario with tipo='entrada_compra'
          const { error: movimientoInsertError } = await supabaseClient
            .from('movimientos_inventario')
            .insert([{
              producto_id: item.producto_id,
              tipo_movimiento: 'entrada_compra',
              cantidad: item.cantidad,
              precio_unitario: item.precio_compra,
              usuario_id: currentUser.id,
              notas: `Importación Excel - Actualización Stock: ${item.sku} (${item.stock_actual} → ${item.stock_nuevo})`
            }]);
          
          if (movimientoInsertError) {
            console.error(`[ERP] ⚠️  Warning: Could not log movement for ${item.sku}:`, movimientoInsertError);
            // Continue even if movement logging fails
          } else {
            console.log(`[ERP] ✅ Movement logged for product ID: ${item.producto_id}`);
          }
          
          // Update counters
          piezasActualizadas++;
          inversionTotal += item.precio_compra * item.cantidad;
        }
        
      } catch (itemError) {
        console.error(`[ERP] ❌ Error processing item ${item.sku}:`, itemError);
        erroresCount++;
        // Continue processing remaining items
      }
    }
    
    // After all operations: INSERT into lotes_importacion_excel with batch summary
    console.log('[ERP] 📝 Recording batch summary in lotes_importacion_excel...');
    
    const nombreArchivo = `importacion_${Date.now()}.xlsx`;
    const { error: loteInsertError } = await supabaseClient
      .from('lotes_importacion_excel')
      .insert([{
        refaccionaria_id: negocioActivo,
        nombre_archivo: nombreArchivo,
        usuario_id: currentUser.id,
        piezas_nuevas: piezasNuevas,
        piezas_actualizadas: piezasActualizadas,
        inversion_total: inversionTotal
      }]);
    
    if (loteInsertError) {
      console.error('[ERP] ⚠️  Warning: Could not record batch summary:', loteInsertError);
      // Continue even if batch logging fails
    } else {
      console.log('[ERP] ✅ Batch summary recorded successfully');
    }
    
    // Show success toast with statistics
    const successMessage = erroresCount === 0
      ? `✅ Importación completada: ${piezasNuevas} nuevas, ${piezasActualizadas} actualizadas`
      : `⚠️ Importación con ${erroresCount} errores: ${piezasNuevas} nuevas, ${piezasActualizadas} actualizadas`;
    
    showToast(successMessage, erroresCount === 0 ? 'success' : 'warning');
    
    console.log('[ERP] ✅ Import completed successfully - Final Statistics:', {
      newProducts: piezasNuevas,
      updatedProducts: piezasActualizadas,
      totalProcessed: piezasNuevas + piezasActualizadas,
      totalInvestment: `$${inversionTotal.toFixed(2)}`,
      errors: erroresCount,
      successRate: `${(((piezasNuevas + piezasActualizadas) / previewData.length) * 100).toFixed(1)}%`
    });
    
    // Clear preview data
    previewData = [];
    
    // Clear preview container
    const previewContainer = document.getElementById('excel-preview');
    if (previewContainer) {
      previewContainer.innerHTML = `
        <div class="text-center py-12">
          <div class="w-16 h-16 rounded-full bg-green-500/20 flex items-center justify-center mx-auto mb-4">
            <i class="fa-solid fa-circle-check text-green-400 text-2xl"></i>
          </div>
          <p class="text-green-400 font-bold text-lg">Importación Completada</p>
          <p class="text-zinc-500 text-sm mt-2">${piezasNuevas} nuevas, ${piezasActualizadas} actualizadas</p>
        </div>
      `;
    }
    
    // Reset file input
    const fileInput = document.getElementById('file-input-excel');
    if (fileInput) {
      fileInput.value = '';
    }
    
    // Reload dashboard, inventory table, and public catalog
    console.log('[ERP] 🔄 Reloading all views...');
    
    // Reload dashboard
    await loadDashboard();
    
    // Reload inventory table
    await loadInventoryTable();
    
    // Reload public catalog (if function exists in app.js)
    if (window.cargarProductos && typeof window.cargarProductos === 'function') {
      await window.cargarProductos();
      console.log('[ERP] ✅ Public catalog reloaded');
    } else {
      console.log('[ERP] ⚠️  cargarProductos() not available, skipping public catalog reload');
    }
    
    console.log('[ERP] ✅ All views reloaded successfully');
    
  } catch (error) {
    console.error('[ERP] ❌ Error during import confirmation:', error);
    
    // Check if error is a network failure
    if (error.message && (error.message.includes('Failed to fetch') || error.message.includes('Network') || error.message.includes('network'))) {
      showToast('⚠️ Error de conexión: Verifica tu conexión a internet y vuelve a intentar la importación', 'error');
    } else {
      showToast('Error al confirmar importación: ' + error.message, 'error');
    }
    
    // Re-enable button on error
    if (btnConfirmar) {
      btnConfirmar.disabled = false;
      btnConfirmar.innerHTML = '<i class="fa-solid fa-check mr-2"></i>Confirmar Importación';
    }
  } finally {
    escriturasERP--;
  }
}

// Product CRUD
export async function loadInventoryTable() {
  const negocioActivo = await cargarNegociosERP();
  if (negocioActivo === null) return;
  const usuarioId = currentUser?.id;
  console.log('[ERP] 📦 Loading inventory table...');
  
  // Verify role permissions
  if (currentRole !== 'empleado' && currentRole !== 'admin_refaccionaria' && currentRole !== 'superadmin') {
    console.warn('[ERP] ⚠️  Unauthorized access attempt');
    showToast('No tienes permisos para acceder al ERP', 'warning');
    return;
  }
  
  // Show loading state in inventory table
  const tableContainer = document.getElementById('inventory-table');
  if (tableContainer) {
    tableContainer.innerHTML = `
      <div class="flex flex-col items-center justify-center py-12 gap-4">
        <i class="fa-solid fa-spinner fa-spin text-orange-400 text-4xl"></i>
        <p class="text-zinc-400 font-bold text-lg">Cargando...</p>
        <p class="text-zinc-500 text-sm">Obteniendo inventario</p>
      </div>
    `;
  }
  
  try {
    // Fetch all products from productos table (including inactive for audit) ordered by id DESC
    const { data: productos, error: productosError } = await supabaseClient
      .from('productos')
      .select('*')
      .eq('refaccionaria_id', negocioActivo)
      .order('id', { ascending: false });
    
    if (productosError) {
      console.error('[ERP] ❌ Error fetching products:', productosError);
      throw productosError;
    }
    
    console.log(`[ERP] ✅ Fetched ${productos.length} products (including inactive)`);
    
    // Fetch all wholesale costs from productos_costos table
    const productIds = productos.map(p => p.id);
    const { data: costos, error: costosError } = await supabaseClient
      .from('productos_costos')
      .select('producto_id, precio_compra_mayorista')
      .in('producto_id', productIds);
    
    if (costosError) {
      console.error('[ERP] ❌ Error fetching costs:', costosError);
      throw costosError;
    }
    
    console.log(`[ERP] ✅ Fetched ${costos?.length || 0} cost records`);
    
    // Build costosMap: { producto_id: precio_compra_mayorista }
    const costosMap = {};
    (costos || []).forEach(c => {
      costosMap[c.producto_id] = c.precio_compra_mayorista;
    });
    
    if (negocioActivo !== requerirNegocioERP() || usuarioId !== currentUser?.id) return;

    // Merge products with costs: add precio_compra field to each product
    currentProducts = productos.map(p => ({
      ...p,
      precio_compra: costosMap[p.id] || 0
    }));
    
    console.log('[ERP] ✅ Products merged with cost data - Summary:', {
      totalProducts: currentProducts.length,
      activeProducts: currentProducts.filter(p => p.activo !== false).length,
      inactiveProducts: currentProducts.filter(p => p.activo === false).length
    });
    
    // Call renderInventoryTable()
    renderInventoryTable();
    
  } catch (error) {
    console.error('[ERP] ❌ Error loading inventory table:', error);
    
    // Check if error is a network failure
    if (error.message && (error.message.includes('Failed to fetch') || error.message.includes('Network') || error.message.includes('network'))) {
      showToast('⚠️ Error de conexión: Verifica tu conexión a internet', 'error');
    } else {
      showToast('Error al cargar la tabla de inventario: ' + error.message, 'error');
    }
  }
}

// ── INTERNAL HELPER: Render Inventory Table ────
function renderInventoryTable() {
  console.log('[ERP] 🎨 Rendering inventory table...');
  
  const tableContainer = document.getElementById('inventory-table');
  if (!tableContainer) {
    console.error('[ERP] ❌ Inventory table container not found');
    return;
  }
  
  // Get search term from #inventory-search input
  const searchInput = document.getElementById('inventory-search');
  const searchTerm = (searchInput?.value || '').toLowerCase().trim();
  
  // Filter currentProducts by nombre, numero_parte, or marca_vehiculo (case-insensitive)
  let filteredProducts = currentProducts;
  
  if (searchTerm) {
    filteredProducts = currentProducts.filter(p => {
      const nombre = (p.nombre || '').toLowerCase();
      const numeroParte = (p.numero_parte || '').toLowerCase();
      const marcaVehiculo = (p.marca_vehiculo || '').toLowerCase();
      
      return nombre.includes(searchTerm) || 
             numeroParte.includes(searchTerm) || 
             marcaVehiculo.includes(searchTerm);
    });
    console.log(`[ERP] 🔍 Filtered to ${filteredProducts.length} products matching "${searchTerm}"`);
  }
  
  // Format currency helper
  const formatCurrency = (value) => {
    return value.toLocaleString('es-MX', {
      style: 'currency',
      currency: 'MXN',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  };
  
  // Check if there are no products
  if (filteredProducts.length === 0) {
    tableContainer.innerHTML = `
      <div class="flex flex-col items-center justify-center py-12 gap-4">
        <div class="w-16 h-16 rounded-full bg-zinc-800/50 flex items-center justify-center">
          <i class="fa-solid fa-box-open text-zinc-600 text-2xl"></i>
        </div>
        <div class="text-center">
          <p class="text-zinc-400 font-bold text-lg">No se encontraron productos</p>
          <p class="text-zinc-500 text-sm mt-1">
            ${searchTerm ? 'Intenta con otros términos de búsqueda' : 'Agrega productos para comenzar'}
          </p>
        </div>
      </div>
    `;
    return;
  }
  
  // Render table with columns: Image, Nombre, SKU, Stock, Precio Compra, Precio Venta, Margen, Acciones
  const rowsHTML = filteredProducts.map(p => {
    // Calculate margin: precio - precio_compra
    const precioVenta = p.precio || 0;
    const precioCompra = p.precio_compra || 0;
    const margen = precioVenta - precioCompra;
    
    // Highlight stock in orange if stock ≤ stock_minimo with warning icon
    const stockActual = p.stock || 0;
    const stockMinimo = p.stock_minimo || 0;
    const isLowStock = stockActual <= stockMinimo;
    
    const stockClass = isLowStock ? 'text-orange-400 font-black' : 'text-white font-bold';
    const stockIcon = isLowStock ? '<i class="fa-solid fa-triangle-exclamation text-orange-400 ml-2"></i>' : '';
    
    // Show positive margins in purple, negative in red
    const margenClass = margen > 0 ? 'text-purple-400' : 'text-red-400';
    const margenSign = margen > 0 ? '+' : '';
    
    // Product image with fallback
    // Sin foto: respaldo local, sin depender de servicios externos.
    const imagenUrl = p.imagen_url || IMAGEN_SIN_FOTO_ERP;
    
    // Status indicator (active/inactive)
    const statusBadge = p.activo === false 
      ? '<span class="badge bg-red-500/20 text-red-400 text-xs px-2 py-1 rounded">Inactivo</span>' 
      : '';
    
    return `
      <tr class="border-b border-white/5 hover:bg-white/3 transition-colors">
        <!-- Image -->
        <td class="px-4 py-4">
          <img src="${escapeHTML(imagenUrl)}" 
            alt="${escapeHTML(p.nombre || '')}" 
            class="w-16 h-16 object-cover rounded-lg"
            onerror="this.onerror=null;this.src=IMAGEN_SIN_FOTO_ERP">
        </td>
        
        <!-- Nombre -->
        <td class="px-4 py-4">
          <div class="flex flex-col gap-1">
            <div class="text-white font-bold text-sm">${escapeHTML(p.nombre || 'Sin nombre')}</div>
            <div class="text-zinc-500 text-xs">${escapeHTML(p.marca_vehiculo || 'Universal')} ${escapeHTML(p.modelo_vehiculo || '')}</div>
            ${statusBadge}
          </div>
        </td>
        
        <!-- SKU -->
        <td class="px-4 py-4">
          <div class="font-mono text-sm text-zinc-300">${escapeHTML(p.numero_parte || 'N/A')}</div>
        </td>
        
        <!-- Stock -->
        <td class="px-4 py-4 text-center">
          <div class="${stockClass} text-lg">
            ${stockActual}
            ${stockIcon}
          </div>
          ${isLowStock ? `<div class="text-xs text-zinc-500 mt-1">Mín: ${stockMinimo}</div>` : ''}
        </td>
        
        <!-- Precio Compra -->
        <td class="px-4 py-4 text-right">
          <div class="text-sm font-bold text-amber-400">${formatCurrency(precioCompra)}</div>
        </td>
        
        <!-- Precio Venta -->
        <td class="px-4 py-4 text-right">
          <div class="text-sm font-bold text-green-400">${formatCurrency(precioVenta)}</div>
        </td>
        
        <!-- Margen -->
        <td class="px-4 py-4 text-right">
          <div class="${margenClass} font-black text-base">${margenSign}${formatCurrency(margen)}</div>
          <div class="text-xs text-zinc-500 mt-1">
            ${precioCompra > 0 ? ((margen / precioCompra) * 100).toFixed(1) + '%' : 'N/A'}
          </div>
        </td>
        
        <!-- Acciones -->
        <td class="px-4 py-4">
          <div class="flex gap-2 justify-end">
            <!-- Edit Button -->
            <button onclick="window.ERPModule.editarProducto(${p.id})" 
              class="btn-secondary px-3 py-2 rounded-lg text-xs hover:bg-orange-500/10 transition-all"
              title="Editar producto">
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
            
            <!-- Delete Button -->
            <button onclick="window.ERPModule.eliminarProducto(${Number(p.id)}, ${argumentoInline(p.nombre || '')})" 
              class="btn-secondary px-3 py-2 rounded-lg text-xs hover:bg-red-500/10 text-red-400 transition-all"
              title="Eliminar producto">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
  
  // Apply responsive horizontal scroll on mobile with full table structure
  const tableHTML = `
    <div class="overflow-x-auto rounded-xl" 
      style="background: rgba(255, 255, 255, 0.02); border: 1px solid rgba(255, 255, 255, 0.05);">
      <table class="w-full">
        <thead>
          <tr class="border-b border-white/10" 
            style="background: rgba(255, 255, 255, 0.03);">
            <th class="px-4 py-3 text-left text-xs font-bold text-zinc-400 uppercase tracking-wider">
              Imagen
            </th>
            <th class="px-4 py-3 text-left text-xs font-bold text-zinc-400 uppercase tracking-wider">
              Nombre
            </th>
            <th class="px-4 py-3 text-left text-xs font-bold text-zinc-400 uppercase tracking-wider">
              SKU
            </th>
            <th class="px-4 py-3 text-center text-xs font-bold text-zinc-400 uppercase tracking-wider">
              Stock
            </th>
            <th class="px-4 py-3 text-right text-xs font-bold text-zinc-400 uppercase tracking-wider">
              Precio Compra
            </th>
            <th class="px-4 py-3 text-right text-xs font-bold text-zinc-400 uppercase tracking-wider">
              Precio Venta
            </th>
            <th class="px-4 py-3 text-right text-xs font-bold text-zinc-400 uppercase tracking-wider">
              Margen
            </th>
            <th class="px-4 py-3 text-right text-xs font-bold text-zinc-400 uppercase tracking-wider">
              Acciones
            </th>
          </tr>
        </thead>
        <tbody>
          ${rowsHTML}
        </tbody>
      </table>
    </div>
    
    <!-- Results Summary -->
    <div class="mt-4 text-center text-sm text-zinc-500">
      Mostrando <span class="font-bold text-white">${filteredProducts.length}</span> de 
      <span class="font-bold text-white">${currentProducts.length}</span> productos
      ${searchTerm ? `<span class="text-orange-400 ml-2">(filtrado por "${searchTerm}")</span>` : ''}
    </div>
  `;
  
  tableContainer.innerHTML = tableHTML;
  
  console.log('[ERP] ✅ Inventory table rendered - Display Statistics:', {
    displayedProducts: filteredProducts.length,
    totalProducts: currentProducts.length,
    searchActive: searchTerm ? true : false,
    searchTerm: searchTerm || 'none'
  });
  showToast(`✅ Tabla cargada: ${filteredProducts.length} producto${filteredProducts.length !== 1 ? 's' : ''}`, 'success');
}

// Debounce timer for search performance optimization
let searchDebounceTimer = null;

export function buscarInventario() {
  console.log('[ERP] 🔍 Searching inventory...');
  
  // Get search input value
  const searchInput = document.getElementById('inventory-search');
  const searchTerm = (searchInput?.value || '').toLowerCase().trim();
  
  console.log(`[ERP] 🔍 Search term: "${searchTerm}"`);
  
  // Clear existing debounce timer
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
  }
  
  // Debounce the search to avoid excessive re-renders during typing
  // Wait 300ms after user stops typing before triggering the filter
  searchDebounceTimer = setTimeout(() => {
    console.log(`[ERP] ⚡ Executing debounced search for: "${searchTerm}"`);
    // Call renderInventoryTable() to re-render with filter
    renderInventoryTable();
  }, 300);
}

export function editarProducto(productId) {
  const negocioActivo = requerirNegocioERP();
  if (negocioActivo === null) return;
  console.log('[ERP] ✏️  Editing product:', productId);
  
  // Find product in currentProducts by productId
  const producto = currentProducts.find(p => p.id === productId);
  
  if (!producto) {
    console.error('[ERP] ❌ Product not found with ID:', productId);
    showToast('Producto no encontrado', 'error');
    return;
  }
  
  console.log('[ERP] ✅ Product found:', producto.nombre);
  
  // Set #edit-producto-id hidden field
  const editProductoIdInput = document.getElementById('edit-producto-id');
  if (editProductoIdInput) {
    editProductoIdInput.value = producto.id;
  } else {
    console.error('[ERP] ❌ Hidden field #edit-producto-id not found');
  }
  
  // Populate all edit form fields with current product data
  
  // Fill inputs: nombre
  const editNombreInput = document.getElementById('edit-nombre');
  if (editNombreInput) {
    editNombreInput.value = producto.nombre || '';
  }
  
  // Fill inputs: numero_parte
  const editNumeroParteInput = document.getElementById('edit-numero-parte');
  if (editNumeroParteInput) {
    editNumeroParteInput.value = producto.numero_parte || '';
  }
  
  // Fill inputs: categoria_id
  const editCategoriaSelect = document.getElementById('edit-categoria');
  if (editCategoriaSelect) {
    editCategoriaSelect.value = producto.categoria_id || 1;
  }
  
  // Fill inputs: marca_vehiculo
  const editMarcaVehiculoInput = document.getElementById('edit-marca-vehiculo');
  if (editMarcaVehiculoInput) {
    editMarcaVehiculoInput.value = producto.marca_vehiculo || '';
  }
  
  // Fill inputs: modelo_vehiculo
  const editModeloVehiculoInput = document.getElementById('edit-modelo-vehiculo');
  if (editModeloVehiculoInput) {
    editModeloVehiculoInput.value = producto.modelo_vehiculo || '';
  }
  
  // Fill inputs: anos_compatible
  const editAnosCompatibleInput = document.getElementById('edit-anos-compatible');
  if (editAnosCompatibleInput) {
    editAnosCompatibleInput.value = producto.anos_compatible || '';
  }
  
  // Fill inputs: stock
  const editStockInput = document.getElementById('edit-stock');
  if (editStockInput) {
    editStockInput.value = producto.stock || 0;
  }
  
  // Fill inputs: precio_compra (wholesale price from productos_costos)
  const editPrecioCompraInput = document.getElementById('edit-precio-compra');
  if (editPrecioCompraInput) {
    editPrecioCompraInput.value = producto.precio_compra || 0;
  }
  
  // Fill inputs: precio_venta (retail price from productos.precio)
  const editPrecioVentaInput = document.getElementById('edit-precio-venta');
  if (editPrecioVentaInput) {
    editPrecioVentaInput.value = producto.precio || 0;
  }
  
  // Fill inputs: imagen_url
  const editImagenUrlInput = document.getElementById('edit-imagen-url');
  if (editImagenUrlInput) {
    editImagenUrlInput.value = producto.imagen_url || '';
  }
  
  // Fill inputs: descripcion
  const editDescripcionTextarea = document.getElementById('edit-descripcion');
  if (editDescripcionTextarea) {
    editDescripcionTextarea.value = producto.descripcion || '';
  }
  
  // Call calcularMargenEdicion() to show current margin
  calcularMargenEdicion();
  
  // Open with the save button enabled and showing its original content
  restaurarBotonGuardarEdicion();
  
  // Remove 'hidden' class from #modal-editar-producto to show the modal
  const modalEditarProducto = document.getElementById('modal-editar-producto');
  if (modalEditarProducto) {
    modalEditarProducto.classList.remove('hidden');
    console.log('[ERP] ✅ Edit modal opened successfully');
  } else {
    console.error('[ERP] ❌ Modal #modal-editar-producto not found');
  }
}

export function calcularMargenEdicion() {
  console.log('[ERP] 💰 Calculating edit margin...');
  
  // Get precio_compra and precio_venta input values
  const precioCompraInput = document.getElementById('edit-precio-compra');
  const precioVentaInput = document.getElementById('edit-precio-venta');
  
  if (!precioCompraInput || !precioVentaInput) {
    console.error('[ERP] ❌ Price input fields not found');
    return;
  }
  
  // Parse numeric values with fallback to 0
  const precioCompra = Number(precioCompraInput.value) || 0;
  const precioVenta = Number(precioVentaInput.value) || 0;
  
  // Calculate margin: precioVenta - precioCompra
  const margen = precioVenta - precioCompra;
  
  // Calculate percentage: (margen / precioCompra) × 100
  const porcentaje = precioCompra > 0 ? (margen / precioCompra) * 100 : 0;
  
  console.log(`[ERP] 📊 Margin calculated: $${margen.toFixed(2)} (${porcentaje.toFixed(1)}%)`);
  
  // Update margin amount display
  const margenAmountEl = document.getElementById('edit-margen-amount');
  if (margenAmountEl) {
    // Show positive margins in purple, negative in red
    const margenColor = margen >= 0 ? 'text-purple-400' : 'text-red-400';
    margenAmountEl.className = `text-base font-black ${margenColor}`;
    margenAmountEl.textContent = `$${margen.toFixed(2)}`;
  }
  
  // Update margin percentage display
  const margenPercentEl = document.getElementById('edit-margen-percent');
  if (margenPercentEl) {
    const percentColor = margen >= 0 ? 'text-zinc-500' : 'text-red-500';
    margenPercentEl.className = `text-[10px] font-semibold ${percentColor}`;
    margenPercentEl.textContent = `${porcentaje.toFixed(2)}%`;
  }
}

export function cerrarModalEdicion() {
  console.log('[ERP] 🚪 Closing edit modal...');
  
  // Add 'hidden' class to modal to hide it
  const modalEditarProducto = document.getElementById('modal-editar-producto');
  if (modalEditarProducto) {
    modalEditarProducto.classList.add('hidden');
    console.log('[ERP] ✅ Edit modal closed successfully');
  } else {
    console.error('[ERP] ❌ Modal #modal-editar-producto not found');
  }
}

export async function guardarEdicionProducto(event) {
  // Prevent default form submission if event is passed
  if (event) {
    event.preventDefault();
  }
  
  const negocioActivo = requerirNegocioERP();
  if (negocioActivo === null) return;

  console.log('[ERP] 💾 Saving product edits...');
  
  // Get the save button and show loading state immediately
  const btnGuardar = document.getElementById('btn-guardar-edicion');
  
  escriturasERP++;
  try {
    // Get productId from #edit-producto-id hidden field
    const productId = Number(document.getElementById('edit-producto-id').value);
    
    if (!productId) {
      console.error('[ERP] ❌ Product ID not found');
      showToast('Error: ID de producto no encontrado', 'error');
      return;
    }
    
    const originalProduct = currentProducts.find(p => p.id === productId && String(p.refaccionaria_id) === String(negocioActivo));
    if (!originalProduct || !currentUser?.id) {
      showToast('Producto no encontrado en el negocio activo', 'error');
      return;
    }
    const usuarioId = currentUser.id;

    console.log(`[ERP] 📝 Editing product ID: ${productId}`);
    
    // Gather all form values into datosActualizados object
    const stock = Number(document.getElementById('edit-stock').value);
    const precio = Number(document.getElementById('edit-precio-venta').value);
    const datosActualizados = {
      nombre: document.getElementById('edit-nombre').value.trim(),
      numero_parte: document.getElementById('edit-numero-parte').value.trim(),
      categoria_id: Number(document.getElementById('edit-categoria').value),
      marca_vehiculo: document.getElementById('edit-marca-vehiculo').value.trim(),
      modelo_vehiculo: document.getElementById('edit-modelo-vehiculo').value.trim(),
      anos_compatible: document.getElementById('edit-anos-compatible').value.trim(),
      // Paired columns get the same value: trg_sync_productos does not sync them
      // on UPDATE and would revert stock when only stock is set to 0.
      stock: stock,
      stock_actual: stock,
      precio: precio,
      precio_venta_publico: precio,
      imagen_url: document.getElementById('edit-imagen-url').value.trim() || null,
      descripcion: document.getElementById('edit-descripcion').value.trim() || null
    };
    
    // Validate required fields (nombre, numero_parte, categoria_id, precio, stock)
    if (!datosActualizados.nombre) {
      showToast('El nombre del producto es obligatorio', 'warning');
      document.getElementById('edit-nombre').focus();
      return;
    }
    
    if (!datosActualizados.numero_parte) {
      showToast('El número de parte (SKU) es obligatorio', 'warning');
      document.getElementById('edit-numero-parte').focus();
      return;
    }
    
    if (!datosActualizados.categoria_id) {
      showToast('La categoría es obligatoria', 'warning');
      document.getElementById('edit-categoria').focus();
      return;
    }
    
    if (datosActualizados.precio <= 0) {
      showToast('El precio de venta debe ser mayor a 0', 'warning');
      document.getElementById('edit-precio-venta').focus();
      return;
    }
    
    if (datosActualizados.stock < 0) {
      showToast('El stock no puede ser negativo', 'warning');
      document.getElementById('edit-stock').focus();
      return;
    }
    
    console.log('[ERP] ✅ Validation passed, updating database...');
    
    // Disable submit button and show loading state
    if (btnGuardar) {
      btnGuardar.disabled = true;
      btnGuardar.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>Guardando...';
    }
    
    // UPDATE productos table with datosActualizados WHERE id=productId
    const { error: updateError } = await supabaseClient
      .from('productos')
      .update(datosActualizados)
      .eq('id', productId)
      .eq('refaccionaria_id', negocioActivo)
      .select('id').single();
    
    if (updateError) {
      console.error('[ERP] ❌ Error updating product:', updateError);
      throw updateError;
    }
    
    console.log('[ERP] ✅ Product updated in productos table');

    const movimiento = movimientoPorAjuste({
      productoId: productId, stockAnterior: originalProduct.stock,
      stockNuevo: datosActualizados.stock, usuarioId, precioUnitario: datosActualizados.precio,
    });
    if (movimiento) {
      try {
        const { error } = await supabaseClient.from('movimientos_inventario').insert([movimiento]);
        if (error) throw error;
      } catch (error) {
        console.error('[ERP] Error al registrar ajuste (producto actualizado):', error);
        showToast('Producto actualizado, pero no se pudo registrar el ajuste: ' + error.message, 'warning');
      }
    }

    // Get precio_compra value
    const precioCompra = Number(document.getElementById('edit-precio-compra').value);
    
    // UPSERT productos_costos table with producto_id and precio_compra_mayorista
    const { error: costUpsertError } = await supabaseClient
      .from('productos_costos')
      .upsert({
        producto_id: productId,
        precio_compra_mayorista: precioCompra
      }, { onConflict: 'producto_id' });
    
    if (costUpsertError) {
      console.error('[ERP] ❌ Error upserting cost:', costUpsertError);
      throw costUpsertError;
    }
    
    console.log('[ERP] ✅ Wholesale cost upserted in productos_costos table');
    
    // Calculate changes for logging
    const changes = {
      stockChanged: originalProduct && originalProduct.stock !== datosActualizados.stock,
      priceChanged: originalProduct && originalProduct.precio !== datosActualizados.precio,
      oldStock: originalProduct ? originalProduct.stock : 'N/A',
      newStock: datosActualizados.stock,
      oldPrice: originalProduct ? originalProduct.precio : 'N/A',
      newPrice: datosActualizados.precio
    };
    
    console.log('[ERP] ✅ Product edit completed - Changes Summary:', changes);
    
    // Show success toast with details
    showToast(`✅ Producto actualizado: ${datosActualizados.nombre} - Stock: ${changes.stockChanged ? `${changes.oldStock}→${changes.newStock}` : changes.newStock}`, 'success');
    
    // Close edit modal
    const modal = document.getElementById('modal-editar-producto');
    if (modal) {
      modal.classList.add('hidden');
    }
    
    console.log('[ERP] ✅ Edit modal closed');
    
    // Reload inventory table
    await loadInventoryTable();
    console.log('[ERP] ✅ Inventory table reloaded');
    
    // Reload dashboard
    await loadDashboard();
    console.log('[ERP] ✅ Dashboard reloaded');
    
    // Reload public catalog (if cargarProductos is available on window)
    if (typeof window.cargarProductos === 'function') {
      await window.cargarProductos();
      console.log('[ERP] ✅ All views reloaded after product edit');
    } else {
      console.warn('[ERP] ⚠️  window.cargarProductos no está disponible: el catálogo público no se recargó');
    }
    
    console.log('[ERP] ✅ Product edit saved successfully - Final Status:', {
      productId: productId,
      productName: datosActualizados.nombre,
      sku: datosActualizados.numero_parte,
      operation: 'UPDATE',
      viewsReloaded: true
    });
    
  } catch (error) {
    console.error('[ERP] ❌ Error saving product edits:', error);
    
    // Check if error is a network failure
    if (error.message && (error.message.includes('Failed to fetch') || error.message.includes('Network') || error.message.includes('network'))) {
      showToast('⚠️ Error de conexión: Verifica tu conexión a internet y vuelve a intentar', 'error');
    } else {
      showToast('Error al guardar cambios: ' + error.message, 'error');
    }
  } finally {
    escriturasERP--;
    // Always leave the submit button enabled with its original content
    if (btnGuardar) {
      btnGuardar.disabled = false;
      btnGuardar.innerHTML = HTML_BTN_GUARDAR_EDICION;
    }
  }
}

export async function eliminarProducto(productId, nombreProducto) {
  const negocioActivo = requerirNegocioERP();
  if (negocioActivo === null) return;
  console.log('[ERP] 🗑️  Attempting to delete product:', productId, nombreProducto);
  
  // Show confirmation dialog with product name
  const confirmacion = confirm(`¿Estás seguro de que deseas eliminar "${nombreProducto}"?\n\nEsta acción marcará el producto como inactivo.`);
  
  // If canceled, return early
  if (!confirmacion) {
    console.log('[ERP] ⚠️  Delete operation canceled by user');
    showToast('Operación cancelada', 'info');
    return;
  }
  
  escriturasERP++;
  try {
    console.log(`[ERP] 🗑️  Performing soft delete on product ID: ${productId}`);
    
    // UPDATE `productos` table SET activo=false WHERE id=productId (soft delete)
    const { error } = await supabaseClient
      .from('productos')
      .update({ activo: false })
      .eq('id', productId)
      .eq('refaccionaria_id', negocioActivo);
    
    if (error) {
      console.error('[ERP] ❌ Error deleting product:', error);
      throw error;
    }
    
    console.log(`[ERP] ✅ Product ${productId} soft deleted successfully - Details:`, {
      productId: productId,
      productName: nombreProducto,
      operation: 'SOFT_DELETE',
      activo: false
    });
    
    // Show success toast with product name
    showToast(`✅ Producto eliminado: ${nombreProducto}`, 'success');
    
    // Reload inventory table
    await loadInventoryTable();
    
    // Reload dashboard
    await loadDashboard();
    
    console.log('[ERP] ✅ Views reloaded after deletion');
    
  } catch (error) {
    console.error('[ERP] ❌ Error in eliminarProducto:', error);
    
    // Check if error is a network failure
    if (error.message && (error.message.includes('Failed to fetch') || error.message.includes('Network') || error.message.includes('network'))) {
      showToast('⚠️ Error de conexión: Verifica tu conexión a internet y vuelve a intentar', 'error');
    } else {
      showToast('Error al eliminar producto: ' + error.message, 'error');
    }
  } finally {
    escriturasERP--;
  }
}

// Enhanced New Product
export function calcularMargenNuevo() {
  console.log('[ERP] 💰 Calculating new product margin...');
  
  // Get values from #nuevo-precio-compra and #nuevo-precio (retail price)
  const precioCompraInput = document.getElementById('nuevo-precio-compra');
  const precioVentaInput = document.getElementById('nuevo-precio');
  
  if (!precioCompraInput || !precioVentaInput) {
    console.error('[ERP] ❌ Price input fields not found in new product form');
    return;
  }
  
  // Parse numeric values with fallback to 0
  const precioCompra = Number(precioCompraInput.value) || 0;
  const precioVenta = Number(precioVentaInput.value) || 0;
  
  // Calculate margen: precioVenta - precioCompra
  const margen = precioVenta - precioCompra;
  
  // Calculate percentage: (margen / precioCompra) × 100
  // Handle edge case when precioCompra is 0
  const porcentaje = precioCompra > 0 ? (margen / precioCompra) * 100 : 0;
  
  console.log(`[ERP] 📊 New product margin calculated: $${margen.toFixed(2)} (${porcentaje.toFixed(1)}%)`);
  
  // Update #nuevo-margen-display with formatted values
  const margenDisplayEl = document.getElementById('nuevo-margen-display');
  if (margenDisplayEl) {
    // Apply purple color for positive margins, red for negative
    const margenColor = margen >= 0 ? 'text-purple-400' : 'text-red-400';
    const margenIcon = margen >= 0 ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down';
    
    margenDisplayEl.innerHTML = `
      <div class="flex items-center justify-center gap-3 py-2">
        <div class="flex items-center gap-2">
          <i class="fa-solid ${margenIcon} ${margenColor} text-sm"></i>
          <span class="text-xs text-zinc-500 uppercase tracking-wide">Margen:</span>
          <span class="${margenColor} font-black text-lg">$${margen.toFixed(2)}</span>
        </div>
        <div class="text-zinc-600">|</div>
        <div class="flex items-center gap-1">
          <span class="text-xs text-zinc-500">${porcentaje.toFixed(1)}%</span>
          <span class="text-[10px] text-zinc-600">ganancia</span>
        </div>
      </div>
    `;
    
    console.log('[ERP] ✅ New product margin display updated');
  } else {
    console.warn('[ERP] ⚠️  Margin display element #nuevo-margen-display not found');
  }
}

export async function guardarNuevaRefaccionERP(event) {
  console.log('[ERP] 💾 Saving new product with ERP data...');
  
  // Prevent default form submission
  if (event && event.preventDefault) {
    event.preventDefault();
  }
  
  const negocioActivo = requerirNegocioERP();
  if (negocioActivo === null) return;

  // Get the save button and show loading state
  const btn = document.getElementById('btn-guardar-pieza');
  
  escriturasERP++;
  try {
    // Disable button and show loading state
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>Guardando...';
    }
    
    // Gather all form values from new product modal
    const nombre = document.getElementById('nuevo-nombre').value.trim();
    const numero_parte = document.getElementById('nuevo-parte').value.trim();
    const categoria_id = Number(document.getElementById('nuevo-cat').value);
    const marca_vehiculo = document.getElementById('nuevo-auto').value.trim();
    const modelo_ano = document.getElementById('nuevo-ano').value;
    const precio = Number(document.getElementById('nuevo-precio').value);
    const stock = Number(document.getElementById('nuevo-stock').value);
    const imagen_url = document.getElementById('nuevo-imagen').value.trim();
    
    // Get precio_compra value (default to 0 if empty)
    const precio_compra_input = document.getElementById('nuevo-precio-compra');
    const precio_compra = precio_compra_input && precio_compra_input.value 
      ? Number(precio_compra_input.value) 
      : 0;
    
    console.log('[ERP] 📋 Form data collected:', {
      nombre,
      numero_parte,
      categoria_id,
      marca_vehiculo,
      modelo_ano,
      precio,
      stock,
      precio_compra
    });
    
    // Validate required fields: nombre, numero_parte, categoria_id, marca_vehiculo, precio, stock
    if (!nombre) {
      console.error('[ERP] ❌ Validation failed: nombre is required');
      showToast('El nombre del producto es requerido', 'error');
      return;
    }
    
    if (!numero_parte) {
      console.error('[ERP] ❌ Validation failed: numero_parte is required');
      showToast('El número de parte es requerido', 'error');
      return;
    }
    
    if (!categoria_id || categoria_id < 1) {
      console.error('[ERP] ❌ Validation failed: categoria_id is required');
      showToast('La categoría es requerida', 'error');
      return;
    }
    
    if (!marca_vehiculo) {
      console.error('[ERP] ❌ Validation failed: marca_vehiculo is required');
      showToast('La marca de vehículo es requerida', 'error');
      return;
    }
    
    if (!precio || precio < 0) {
      console.error('[ERP] ❌ Validation failed: precio is required and must be >= 0');
      showToast('El precio de venta es requerido', 'error');
      return;
    }
    
    if (stock === null || stock === undefined || stock < 0) {
      console.error('[ERP] ❌ Validation failed: stock is required and must be >= 0');
      showToast('El stock es requerido', 'error');
      return;
    }
    
    console.log('[ERP] ✅ Validation passed, inserting product...');
    
    // INSERT into `productos` table with all attributes (default activo=true)
    const { data: newProduct, error: productError } = await supabaseClient
      .from('productos')
      .insert([{
        refaccionaria_id: negocioActivo,
        nombre: nombre,
        numero_parte: numero_parte,
        categoria_id: categoria_id,
        marca_vehiculo: marca_vehiculo,
        modelo_vehiculo: '', // Not in form, default empty
        anos_compatible: modelo_ano || '2015-2025',
        modelo_ano: modelo_ano || '2015-2025',
        precio: precio,
        precio_venta_publico: precio,
        stock: stock,
        stock_actual: stock,
        imagen_url: imagen_url || '',
        descripcion: '', // Not in form, default empty
        activo: true // Default active
      }])
      .select()
      .single();
    
    // Handle errors: show specific error message in red toast
    if (productError) {
      console.error('[ERP] ❌ Error inserting product:', productError);
      
      // Check for unique constraint violation (duplicate SKU)
      if (productError.code === '23505' || productError.message.includes('unique')) {
        showToast('El número de parte (SKU) ya existe en el sistema', 'error');
      } else {
        showToast('Error al crear producto: ' + productError.message, 'error');
      }
      
      return;
    }
    
    console.log('[ERP] ✅ Product inserted successfully with ID:', newProduct.id);
    
    // Get returned producto_id from INSERT result
    const producto_id = newProduct.id;
    
    // INSERT into `productos_costos` table with producto_id and precio_compra_mayorista
    const { error: costError } = await supabaseClient
      .from('productos_costos')
      .insert([{
        producto_id: producto_id,
        precio_compra_mayorista: precio_compra
      }]);
    
    if (costError) {
      console.error('[ERP] ⚠️  Error inserting product cost (product was created):', costError);
      // Don't fail the entire operation, just log the warning
      // The product was successfully created, cost tracking is secondary
    } else {
      console.log('[ERP] ✅ Product cost record created with wholesale price:', precio_compra);
    }
    
    // Calculate margin for logging
    const margen = precio - precio_compra;
    const margenPorcentaje = precio_compra > 0 ? (margen / precio_compra) * 100 : 0;
    
    console.log('[ERP] ✅ New product created successfully - Summary:', {
      productId: producto_id,
      productName: nombre,
      sku: numero_parte,
      stock: stock,
      retailPrice: `$${precio.toFixed(2)}`,
      wholesalePrice: `$${precio_compra.toFixed(2)}`,
      margin: `$${margen.toFixed(2)} (${margenPorcentaje.toFixed(1)}%)`,
      operation: 'INSERT'
    });
    
    // Show success toast with product details
    showToast(`✅ Nueva refacción agregada: ${nombre} - Stock: ${stock} unidades`, 'success');
    
    // Clear form fields
    document.getElementById('form-nueva-refaccion').reset();
    
    // Reset margin display
    const margenDisplay = document.getElementById('nuevo-margen-display');
    if (margenDisplay) {
      margenDisplay.innerHTML = `
        <div class="text-[10px] font-bold text-zinc-600 uppercase tracking-wider mb-1">Margen de Utilidad</div>
        <div class="text-sm text-zinc-500">Ingresa precios para calcular</div>
      `;
    }
    
    console.log('[ERP] 🧹 Form cleared');
    
    // Close #nuevo-modal explicitly (toggleNuevoModal() toggles and could reopen it)
    const modal = document.getElementById('nuevo-modal');
    if (modal) {
      modal.classList.add('hidden');
      console.log('[ERP] 🚪 Modal closed');
    } else {
      console.warn('[ERP] ⚠️  Modal #nuevo-modal not found');
    }
    
    // Reload inventory table, dashboard, and public catalog
    console.log('[ERP] 🔄 Reloading views...');
    
    // Reload inventory table if function exists
    if (window.ERPModule && window.ERPModule.loadInventoryTable) {
      await loadInventoryTable();
      console.log('[ERP] ✅ Inventory table reloaded');
    }
    
    // Reload dashboard if function exists
    if (window.ERPModule && window.ERPModule.loadDashboard) {
      await loadDashboard();
      console.log('[ERP] ✅ Dashboard reloaded');
    }
    
    // Reload public catalog (cargarProductos from app.js)
    if (window.cargarProductos && typeof window.cargarProductos === 'function') {
      await window.cargarProductos();
      console.log('[ERP] ✅ Public catalog reloaded');
    }
    
    console.log('[ERP] ✅ All views reloaded successfully after new product creation - Operation Complete');
    
  } catch (error) {
    console.error('[ERP] ❌ Unexpected error saving new product:', error);
    
    // Check if error is a network failure
    if (error.message && (error.message.includes('Failed to fetch') || error.message.includes('Network') || error.message.includes('network'))) {
      showToast('⚠️ Error de conexión: Verifica tu conexión a internet y vuelve a intentar', 'error');
    } else {
      showToast('Error inesperado al guardar: ' + error.message, 'error');
    }
  } finally {
    escriturasERP--;
    // Restore button state
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i> Guardar en Supabase';
    }
  }
}

// ── MODULE INITIALIZATION ──────────────────
console.log('[ERP] 🚀 ERP Module loaded successfully');
