import { disenarHTML } from './ui-sistema-diseno.js';
/* Horarios ERP: transformación, validación y presentación sin DOM ni RPC. */
import { escapeHTML } from './logistics-core.js';

export const ZONAS_MEXICO = Object.freeze([
  'America/Mexico_City', 'America/Monterrey', 'America/Merida', 'America/Cancun',
  'America/Chihuahua', 'America/Ciudad_Juarez', 'America/Ojinaga', 'America/Matamoros',
  'America/Mazatlan', 'America/Hermosillo', 'America/Bahia_Banderas', 'America/Tijuana',
]);
export const DIAS_SEMANA = Object.freeze(['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']);
export const AVISO_SIN_HORARIO = 'Sin horario configurado: los plazos corren en tiempo continuo aunque el negocio esté cerrado';
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutos = hora => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3));

export function estadoDesdeConfig(config = {}, simulacion = null) {
  return {
    zona_horaria: config.zona_horaria ?? null,
    zona_efectiva: config.zona_efectiva ?? 'America/Monterrey',
    abierto_24h: config.abierto_24h === true,
    configurado: config.configurado === true,
    dias: DIAS_SEMANA.map((_, dia_semana) => ({ dia_semana,
      tramos: (config.semana ?? []).filter(t => Number(t.dia_semana) === dia_semana)
        .map(t => ({ abre: t.abre?.slice(0, 5) ?? '', cierra: t.cierra?.slice(0, 5) ?? '' })),
    })),
    especiales: (config.especiales ?? []).map(e => ({ fecha: e.fecha, cerrado: e.cerrado === true,
      abre: e.abre?.slice(0, 5) ?? null, cierra: e.cierra?.slice(0, 5) ?? null, motivo: e.motivo ?? '' })),
    simulacion,
  };
}

export function configDesdeEstado(estado) {
  return {
    zona_horaria: estado.zona_horaria || null,
    abierto_24h: estado.abierto_24h === true,
    semana: estado.dias.flatMap(d => d.tramos.map(t => ({ dia_semana: d.dia_semana, abre: t.abre, cierra: t.cierra }))),
    especiales: estado.especiales.map(e => ({ fecha: e.fecha, cerrado: e.cerrado === true,
      abre: e.cerrado ? null : e.abre, cierra: e.cerrado ? null : e.cierra, motivo: e.motivo ?? '' })),
  };
}

export function fechaEnZona(instante, zona) {
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(instante));
  const campo = tipo => partes.find(p => p.type === tipo).value;
  return `${campo('year')}-${campo('month')}-${campo('day')}`;
}

function solapan(x, y) {
  if (x.cerrado || y.cerrado) return true;
  const a = minutos(x.abre), b = minutos(x.cierra) + (x.cierra < x.abre ? 1440 : 0);
  const c = minutos(y.abre), d = minutos(y.cierra) + (y.cierra < y.abre ? 1440 : 0);
  return a < d && c < b;
}

export function validarConfigHorario(config, { ahora = new Date(), zonaEfectiva = 'America/Monterrey', hoy } = {}) {
  const errores = [];
  if (!config || typeof config !== 'object' || Array.isArray(config)) return ['La configuración debe ser un objeto'];
  let zonaValida = config.zona_horaria == null || typeof config.zona_horaria === 'string';
  if (config.zona_horaria != null) {
    try { new Intl.DateTimeFormat('es-MX', { timeZone: config.zona_horaria }); }
    catch { zonaValida = ZONAS_MEXICO.includes(config.zona_horaria); }
    if (!config.zona_horaria) zonaValida = false;
  }
  if (!zonaValida) errores.push('Zona horaria inválida');
  if (typeof config.abierto_24h !== 'boolean') errores.push('Abierto 24 horas debe ser booleano');
  if (!Array.isArray(config.semana) || !Array.isArray(config.especiales)) return [...errores, 'Semana y especiales deben ser arreglos'];
  if (config.especiales.length > 60) errores.push('Máximo 60 filas de días especiales');
  let fechaHoy = hoy;
  if (!fechaHoy && zonaValida) {
    try { fechaHoy = fechaEnZona(ahora, config.zona_horaria ?? zonaEfectiva); }
    catch { errores.push('Tu navegador necesita datos de zona horaria actualizados'); }
  }
  for (const [especial, filas] of [[false, config.semana], [true, config.especiales]]) {
    const grupos = new Map();
    for (const fila of filas) {
      if (!fila || typeof fila !== 'object' || Array.isArray(fila)) { errores.push('Cada tramo debe ser un objeto'); continue; }
      let valido = true;
      if (especial) {
        const fecha = typeof fila.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fila.fecha) ? new Date(`${fila.fecha}T00:00:00Z`) : null;
        if (!fecha || fila.fecha.startsWith('0000-') || !Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== fila.fecha) {
          errores.push('Fecha especial inválida'); valido = false;
        } else if (fechaHoy && fila.fecha < fechaHoy) errores.push('La fecha especial no puede ser anterior a hoy en la zona del negocio');
        if (typeof fila.cerrado !== 'boolean') errores.push('Cerrado debe ser booleano');
        if (fila.motivo != null && typeof fila.motivo !== 'string') errores.push('El motivo debe ser texto');
      } else if (!/^[0-6]$/.test(String(fila.dia_semana))) errores.push('Día de semana inválido: usa 0..6');
      if (especial && fila.cerrado === true) {
        if (fila.abre != null || fila.cierra != null) errores.push('Un día cerrado no lleva horas');
      } else if (typeof fila.abre !== 'string' || typeof fila.cierra !== 'string' || !HORA.test(fila.abre) || !HORA.test(fila.cierra)) {
        errores.push('Horas inválidas: usa HH:MM'); valido = false;
      } else if (fila.abre === fila.cierra) errores.push('Apertura y cierre deben ser distintos');
      const clave = especial ? fila.fecha : fila.dia_semana;
      const previas = grupos.get(clave) ?? [];
      if (valido && previas.some(p => solapan(p, fila))) errores.push('Hay tramos solapados o un día cerrado combinado con otros tramos');
      if (valido) grupos.set(clave, [...previas, fila]);
    }
  }
  return [...new Set(errores)];
}

export function textoTramo({ abre, cierra }) {
  return `${abre} – ${cierra}${cierra < abre ? ' del día siguiente' : ''}`;
}

const boton = (texto, llamada, deshabilitado = false) => `<button type="button" class="btn-secondary px-3 py-2 rounded-xl" onclick="${escapeHTML('window.ERPModule?.' + llamada)}"${deshabilitado ? ' disabled' : ''}>${texto}</button>`;
const inputHora = (campo, valor) => `<label class="at-field">${campo === 'abre' ? 'Abre' : 'Cierra'} <input class="search-input px-3 py-2 rounded-xl" type="time" data-campo="${campo}" value="${escapeHTML(valor ?? '')}" step="60"></label>`;
function renderhtmlEditorHorario(estado) {
  const zonas = [...ZONAS_MEXICO];
  if (estado.zona_horaria && !zonas.includes(estado.zona_horaria)) zonas.push(estado.zona_horaria);
  const fecha = iso => {
    if (!iso) return '—';
    try { return new Intl.DateTimeFormat('es-MX', { dateStyle: 'long', timeStyle: 'short', timeZone: estado.zona_horaria ?? estado.zona_efectiva }).format(new Date(iso)); }
    catch { return iso; }
  };
  return `<div data-horario-editor class="space-y-4">
    <label class="block">Zona horaria <select data-campo="zona_horaria" class="search-input px-3 py-2 rounded-xl">
      <option value=""${!estado.zona_horaria ? ' selected' : ''}>Usar zona general (${escapeHTML(estado.zona_efectiva)})</option>
      ${zonas.map(z => `<option value="${escapeHTML(z)}"${estado.zona_horaria === z ? ' selected' : ''}>${escapeHTML(z)}</option>`).join('')}</select></label>
    <label class="block"><input type="checkbox" data-campo="abierto_24h"${estado.abierto_24h ? ' checked' : ''}> Abierto 24 horas</label>
    <p>Los turnos que cierran antes de abrir terminan al día siguiente. Un día especial sustituye toda esa fecha, incluida la parte del turno anterior.</p>
    ${estado.dias.map((d, dia) => `<fieldset data-dia="${dia}" class="at-section rounded-xl border border-white/10 p-3"><legend>${DIAS_SEMANA[dia]}</legend>
      ${d.tramos.length ? d.tramos.map((t, i) => `<div data-tramo="${i}" class="flex gap-2 flex-wrap items-center mb-2">${inputHora('abre', t.abre)} ${inputHora('cierra', t.cierra)}
        <span>${escapeHTML(textoTramo(t))}</span>${boton('Quitar tramo', `quitarTramoHorarioERP(${dia}, ${i})`)}</div>`).join('') : '<p>Cerrado</p>'}
      ${boton('Agregar tramo', `agregarTramoHorarioERP(${dia})`, d.tramos.length >= 2)}</fieldset>`).join('')}
    <h3 class="font-bold">Días especiales</h3>
    ${estado.especiales.map((e, i) => `<fieldset data-especial="${i}" class="at-section rounded-xl border border-white/10 p-3 flex gap-2 flex-wrap items-center">
      <legend>Especial ${i + 1}</legend><label class="at-field">Fecha <input type="date" data-campo="fecha" value="${escapeHTML(e.fecha ?? '')}" class="search-input px-3 py-2 rounded-xl"></label>
      <label class="at-field"><input type="checkbox" data-campo="cerrado"${e.cerrado ? ' checked' : ''} onchange="window.ERPModule?.actualizarEspecialHorarioERP()"> Cerrado</label>
      ${e.cerrado ? '' : inputHora('abre', e.abre) + inputHora('cierra', e.cierra)}
      <label class="at-field">Motivo <input type="text" data-campo="motivo" value="${escapeHTML(e.motivo ?? '')}" class="search-input px-3 py-2 rounded-xl"></label>
      ${boton('Quitar especial', `quitarEspecialHorarioERP(${i})`)}</fieldset>`).join('')}
    ${boton('Agregar día especial', 'agregarEspecialHorarioERP()', estado.especiales.length >= 60)}
    ${boton('Guardar horario', 'guardarHorarioERP()')}
    <p>${!estado.configurado || estado.simulacion?.sin_horario ? escapeHTML(AVISO_SIN_HORARIO) : ''}</p>
    <section aria-label="Vista previa"><h3 class="font-bold">Vista previa del horario guardado</h3>
      <p>Guarda los cambios para actualizar los plazos. Zona: ${escapeHTML(estado.zona_horaria ?? estado.zona_efectiva)}</p>
      ${estado.simulacion ? `<p>${estado.simulacion.abierto_ahora ? 'Abierto ahora' : 'Cerrado ahora'}</p><p>Responder antes de ${escapeHTML(fecha(estado.simulacion.respuesta_hasta))}</p><p>${estado.simulacion.recogida_default_hasta ? `Recogida por defecto hasta ${escapeHTML(fecha(estado.simulacion.recogida_default_hasta))}` : 'No hay un cierre disponible dentro del máximo de recogida; indica un plazo explícito al confirmar.'}</p>` : ''}
    </section></div>`;
}

export function htmlEditorHorario(...args) { return disenarHTML(renderhtmlEditorHorario(...args)); }
