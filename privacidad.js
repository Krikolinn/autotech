import { supabaseClient } from './app.js';
import { confirmar, solicitarTexto, conDisparador } from './dialogos.js';
import { FRANJA_BORRADOR, TIPOS_ARCO, CATEGORIAS_ARCO, CAUSAS_ART33, puedeAtenderArco, mensajePrivacidad, describirImpedimento, descargarJSON } from './privacidad-core.js';

const nodo = (tag, texto, clase = '') => {
  const el = document.createElement(tag); el.className = clase;
  if (texto !== undefined) el.textContent = texto;
  return el;
};
const boton = (texto, accion) => {
  const b = nodo('button', texto, 'btn-secondary rounded-xl px-3 py-2 m-1'); b.type = 'button';
  b.addEventListener('click', () => conDisparador(b, async () => {
    try { await accion(); } catch (e) { estado.textContent = mensajePrivacidad(e); }
  }, b)); return b;
};
const campo = (etiqueta, tipo = 'text', opciones = []) => {
  const label = nodo('label', etiqueta, 'block my-3');
  const input = nodo(tipo === 'select' ? 'select' : tipo === 'textarea' ? 'textarea' : 'input', undefined, 'search-input block w-full p-2 rounded-xl');
  if (tipo === 'select') for (const valor of opciones) { const o = nodo('option', valor.replaceAll('_', ' ')); o.value = valor; input.append(o); }
  else if (tipo !== 'textarea') input.type = tipo;
  label.append(input); return { label, input };
};
async function rpc(nombre, parametros) {
  const { data, error } = await supabaseClient.rpc(nombre, parametros);
  if (error) throw error;
  return data;
}
let panel, contenido, estado, disparador, generacion = 0, consultaPermisos = 0;
async function texto(titulo, maximo = 2000) {
  return solicitarTexto({ titulo, etiqueta: titulo, obligatorio: true, maximo, ayuda: 'No incluyas documentos de identidad ni datos sensibles o de otras personas.' });
}
function cerrar() { ++generacion; panel.classList.add('hidden'); contenido.replaceChildren(); estado.textContent = ''; disparador?.focus(); }
function preparar(titulo) {
  disparador = document.activeElement; contenido.replaceChildren(); estado.textContent = '';
  document.getElementById('privacidad-titulo').textContent = titulo;
  panel.classList.remove('hidden'); document.getElementById('privacidad-cerrar').focus();
}
async function impedimentos() {
  const lista = await rpc('cuenta_impedimentos_cancelacion');
  const bloque = nodo('div'); bloque.append(nodo('h3', 'Antes de solicitar la cancelación'));
  if (!lista.length) bloque.append(nodo('p', 'No tienes impedimentos actuales. La cancelación requiere verificación y elimina tus datos de forma irreversible; se conservan registros comerciales por obligaciones jurídicas.'));
  for (const item of lista) bloque.append(nodo('p', describirImpedimento(item)));
  contenido.append(bloque); return lista;
}
export async function abrirPrivacidad() {
  preparar('Privacidad y mis datos'); const turno = ++generacion;
  try {
    const [docs, aceptaciones, solicitudes, cuenta] = await Promise.all([
      rpc('documentos_legales_vigentes'), rpc('mis_aceptaciones'), rpc('arco_mis_solicitudes'), rpc('cuenta_estado'),
    ]);
    if (turno !== generacion) return;
    contenido.append(nodo('p', `Estado de cuenta: ${cuenta.estado.replaceAll('_', ' ')}`));
    contenido.append(nodo('h3', 'Documentos y consentimientos', 'font-bold my-3'));
    for (const doc of docs) {
      const fila = nodo('div', undefined, 'glass rounded-xl p-3 my-2');
      if (doc.estado !== 'vigente') fila.append(nodo('p', FRANJA_BORRADOR, 'text-amber-400 font-bold'));
      const enlace = nodo('a', `${doc.clave.replaceAll('_', ' ')} — ${doc.version}`, 'underline');
      enlace.href = `privacidad.html?documento=${encodeURIComponent(doc.clave)}`; enlace.target = '_blank'; enlace.rel = 'noopener'; fila.append(enlace);
      if (doc.tipo === 'consentimiento') {
        const label = nodo('label', ' Deseo otorgar este consentimiento opcional'); const check = nodo('input'); check.type = 'checkbox'; check.checked = false; label.prepend(check); fila.append(label);
        fila.append(boton('Registrar consentimiento', async () => {
          if (!check.checked) { estado.textContent = 'Marca la casilla solo si deseas consentir.'; return; }
          await rpc('aceptar_documento', { p_clave: doc.clave, p_version: doc.version, p_contexto: 'perfil', p_tipo_negocio: null, p_negocio_id: null });
          estado.textContent = doc.estado === 'vigente' ? 'Consentimiento registrado.' : 'Consentimiento de prueba registrado.';
        }));
        if (aceptaciones.some(a => a.clave === doc.clave && !a.retirado_en)) fila.append(boton('Retirar consentimiento', async () => { await rpc('retirar_consentimiento', { p_clave: doc.clave }); await abrirPrivacidad(); }));
      } else if (!doc.clave.startsWith('acuerdo_')) fila.append(boton('Registrar lectura / aceptación', async () => {
        if (!await confirmar({ titulo: 'Documento legal', mensaje: `Confirma que has leído ${doc.clave}. ${doc.estado !== 'vigente' ? FRANJA_BORRADOR : ''}` })) return;
        await rpc('aceptar_documento', { p_clave: doc.clave, p_version: doc.version, p_contexto: 'perfil', p_tipo_negocio: null, p_negocio_id: null }); estado.textContent = 'Registro guardado.';
      }));
      contenido.append(fila);
    }
    contenido.append(boton('Descargar mis datos', async () => descargarJSON(await rpc('mis_datos_personales'))));
    const form = nodo('form'); form.append(nodo('h3', 'Ejercer derechos ARCO', 'font-bold my-3'), nodo('p', 'No adjuntes identificaciones ni escribas datos sensibles o de otras personas. Debes haber iniciado sesión en los últimos 15 minutos.'));
    const tipo = campo('Tipo de solicitud', 'select', TIPOS_ARCO); const descripcion = campo('Descripción', 'textarea'); descripcion.input.maxLength = 2000; descripcion.input.required = true; descripcion.input.minLength = 3;
    form.append(tipo.label, descripcion.label); const categorias = nodo('fieldset'); categorias.append(nodo('legend', 'Categorías de datos'));
    const checks = CATEGORIAS_ARCO.map(valor => { const label = nodo('label', ` ${valor} `); const c = nodo('input'); c.type = 'checkbox'; c.value = valor; c.checked = false; label.prepend(c); categorias.append(label); return c; });
    form.append(categorias, boton('Crear solicitud ARCO', async () => {
      if (!form.reportValidity()) return;
      const elegidas = checks.filter(c => c.checked).map(c => c.value); if (!elegidas.length) { estado.textContent = 'Selecciona al menos una categoría.'; return; }
      if (tipo.input.value === 'cancelacion' && (await impedimentos()).length) return;
      if (tipo.input.value === 'cancelacion' && !await confirmar({ titulo: 'Solicitar cancelación', mensaje: 'Solicitarás la eliminación de datos de tu cuenta, sujeta a verificación.', peligro: true })) return;
      await rpc('arco_crear_solicitud', { p_tipo: tipo.input.value, p_descripcion: descripcion.input.value, p_categorias: elegidas }); await abrirPrivacidad();
    })); form.addEventListener('submit', e => e.preventDefault()); contenido.append(form);
    contenido.append(nodo('h3', 'Mis solicitudes', 'font-bold my-3'));
    for (const s of solicitudes) {
      const fila = nodo('div', undefined, 'glass p-3 my-2 rounded-xl');
      fila.append(nodo('p', `${s.folio} · ${s.tipo} · ${s.estado.replaceAll('_', ' ')}`), nodo('p', `Plazo: ${new Date(s.efectividad_limite || s.respuesta_limite).toLocaleDateString('es-MX')}`));
      if (s.respuesta) fila.append(nodo('p', s.respuesta));
      if (s.estado === 'requiere_informacion') fila.append(boton('Aportar información', async () => { const valor = await texto('Información adicional'); if (valor) { await rpc('arco_aportar_informacion', { p_id: s.id, p_texto: valor }); await abrirPrivacidad(); } }));
      if (['recibida', 'en_atencion', 'requiere_informacion'].includes(s.estado)) fila.append(boton('Cancelar solicitud', async () => { if (await confirmar({ titulo: 'Cancelar solicitud', mensaje: `¿Cancelar ${s.folio}?` })) { await rpc('arco_cancelar_mi_solicitud', { p_id: s.id }); await abrirPrivacidad(); } }));
      contenido.append(fila);
    }
    contenido.append(boton('Revisar impedimentos de cancelación', impedimentos), boton('Desactivar mi cuenta', async () => {
      if (!await confirmar({ titulo: 'Desactivar cuenta', mensaje: 'Se cerrarán tus sesiones y se bloqueará el acceso. Podrás solicitar reactivación verificada a soporte.', peligro: true })) return;
      const valor = await solicitarTexto({ titulo: 'Confirmar desactivación', etiqueta: 'Escribe DESACTIVAR', obligatorio: true, maximo: 10 });
      if (valor !== 'DESACTIVAR') { estado.textContent = 'Debes escribir DESACTIVAR exactamente.'; return; }
      await rpc('cuenta_desactivar', { p_confirmacion: valor }); await supabaseClient.auth.signOut(); cerrar();
    }));
  } catch (e) { if (turno === generacion) estado.textContent = mensajePrivacidad(e); }
}
export async function abrirOperadorArco() {
  preparar('Atención ARCO'); const turno = ++generacion;
  try {
    if (!puedeAtenderArco(await rpc('mis_permisos_internos'))) { estado.textContent = 'Sin permiso para atender ARCO.'; return; }
    const bandeja = await rpc('arco_bandeja', { p_estado: null }); if (turno !== generacion) return;
    contenido.append(nodo('p', 'No registres documentos, datos sensibles ni datos de terceros en los textos de atención.'));
    for (const s of bandeja) {
      const fila = nodo('div', undefined, 'glass p-3 my-3 rounded-xl');
      fila.append(nodo('p', `${s.folio} · ${s.tipo} · ${s.estado} · ${s.correo}`), nodo('p', `Plazo: ${new Date(s.efectividad_limite || s.respuesta_limite).toLocaleDateString('es-MX')} · ${s.dias_restantes} días hábiles restantes`));
      const accion = async (nombre, args = {}) => { await rpc(nombre, { p_id: s.id, ...args }); await abrirOperadorArco(); };
      if (s.estado === 'recibida') fila.append(boton('Tomar', () => accion('arco_tomar')));
      if (s.estado === 'en_atencion') {
        const metodo = campo('Método de verificación', 'select', ['cuenta_autenticada', 'documento_presentado', 'representante_acreditado']); fila.append(metodo.label);
        fila.append(boton('Verificar identidad', async () => { const nota = await texto('Nota de verificación', 500); if (nota) await accion('arco_registrar_verificacion', { p_metodo: metodo.input.value, p_nota: nota }); }));
        fila.append(boton('Requerir información', async () => { const valor = await texto('Información requerida'); if (valor) await accion('arco_requerir_informacion', { p_texto: valor }); }));
        const resultado = campo('Resultado', 'select', ['procedente', 'improcedente', 'parcial']); const causa = campo('Causa art. 33 (improcedente o parcial)', 'select', CAUSAS_ART33); const fundamento = campo('Fundamento obligatorio', 'textarea'); fundamento.input.required = true; fundamento.input.maxLength = 2000;
        fila.append(resultado.label, causa.label, fundamento.label, boton('Resolver', async () => {
          if (fundamento.input.value.trim().length < 3) { estado.textContent = 'Escribe el fundamento obligatorio.'; return; }
          await accion('arco_resolver', { p_resultado: resultado.input.value, p_causa_art33: resultado.input.value === 'procedente' ? null : causa.input.value, p_fundamento: fundamento.input.value });
        }));
        if (s.tipo === 'acceso') fila.append(boton('Exportar para el titular', async () => descargarJSON(await rpc('arco_exportar_titular', { p_id: s.id }), `${s.folio}.json`)));
      }
      if (['recibida', 'en_atencion', 'requiere_informacion', 'procedente'].includes(s.estado)) fila.append(boton('Ampliar plazo', async () => { const motivo = await texto('Motivo de ampliación'); if (motivo) await accion('arco_ampliar_plazo', { p_motivo: motivo }); }));
      if (s.estado === 'procedente' && s.tipo === 'cancelacion') fila.append(boton('Ejecutar cancelación', async () => { if (await confirmar({ titulo: 'Ejecutar cancelación irreversible', mensaje: 'Se anonimizará la cuenta verificada. La operación no se puede deshacer.', peligro: true })) await accion('arco_ejecutar_cancelacion'); }));
      if (['procedente', 'improcedente'].includes(s.estado)) fila.append(boton('Marcar atendida', async () => { const respuesta = await texto('Respuesta al titular'); if (respuesta) await accion('arco_marcar_atendida', { p_respuesta: respuesta }); }));
      contenido.append(fila);
    }
  } catch (e) { if (turno === generacion) estado.textContent = mensajePrivacidad(e); }
}
export async function actualizarAccesoArco() {
  const turno = ++consultaPermisos;
  const botonERP = document.getElementById('privacidad-operador');
  const acceso = document.getElementById('privacidad-operador-acceso');
  botonERP.hidden = true; acceso.hidden = true;
  try { const permisos = await rpc('mis_permisos_internos'); if (turno !== consultaPermisos) return; botonERP.hidden = acceso.hidden = !puedeAtenderArco(permisos); } catch { /* Instalación local pendiente. */ }
}
function iniciar() {
  panel = document.getElementById('privacidad-panel'); contenido = document.getElementById('privacidad-contenido'); estado = document.getElementById('privacidad-estado');
  document.getElementById('privacidad-abrir').addEventListener('click', abrirPrivacidad);
  document.getElementById('privacidad-operador').addEventListener('click', abrirOperadorArco);
  document.getElementById('privacidad-operador-acceso').addEventListener('click', () => { document.getElementById('erp-modal').classList.remove('hidden'); abrirOperadorArco(); });
  document.getElementById('privacidad-cerrar').addEventListener('click', cerrar);
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
    if (e.key === 'Tab') {
      const controles = [...panel.querySelectorAll('button,input,select,textarea,a[href]')].filter(el => !el.disabled && !el.hidden);
      const primero = controles[0], ultimo = controles.at(-1);
      if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo?.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero?.focus(); }
    }
  });
  window.addEventListener('autotech:sesion', () => { cerrar(); actualizarAccesoArco(); });
  actualizarAccesoArco();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
