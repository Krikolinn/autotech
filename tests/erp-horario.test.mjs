import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { estadoDesdeConfig, configDesdeEstado, validarConfigHorario, textoTramo, htmlEditorHorario,
  ZONAS_MEXICO, AVISO_SIN_HORARIO, fechaEnZona } from '../erp-horario-core.js';

const config = () => ({ zona_horaria: 'America/Tijuana', abierto_24h: false,
  semana: [{ dia_semana: 1, abre: '22:00', cierra: '06:00' }, { dia_semana: 2, abre: '09:00', cierra: '17:00' }],
  especiales: [{ fecha: '2030-12-25', cerrado: true, abre: null, cierra: null, motivo: 'Feriado' }],
});
const validar = c => validarConfigHorario(c, { hoy: '2030-01-01' });
test('horario: ida y vuelta, siete días, sin mutar la configuración', () => {
  const c = config();
  const estado = estadoDesdeConfig(c);
  assert.equal(estado.dias.length, 7);
  assert.equal(estado.dias[0].tramos.length, 0);
  assert.deepEqual(configDesdeEstado(estado), c);
  estado.dias[1].tramos[0].abre = '23:00';
  assert.equal(c.semana[0].abre, '22:00');
  assert.deepEqual(validar(c), []);
  assert.deepEqual(configDesdeEstado(estadoDesdeConfig()), { zona_horaria: null, abierto_24h: false, semana: [], especiales: [] });
});
test('horario: horas estrictas, días, zona, solapes y adyacencia', () => {
  for (const cambio of [{ abre: '22:00', cierra: '22:00' }, { abre: '24:00' }, { cierra: '06:00:00' }, { dia_semana: 7 }, { dia_semana: null }]) {
    const c = config(); Object.assign(c.semana[0], cambio); assert.ok(validar(c).length, JSON.stringify(cambio));
  }
  for (const zona_horaria of ['No/Existe', '', 123, {}]) assert.ok(validar({ ...config(), zona_horaria }).length);
  for (const zona_horaria of [null, ...ZONAS_MEXICO]) assert.deepEqual(validar({ ...config(), zona_horaria }), [], zona_horaria);
  for (const t of [{ abre: '23:00', cierra: '07:00' }, { abre: '21:00', cierra: '23:00' }]) {
    const c = config(); c.semana.push({ dia_semana: 1, ...t }); assert.ok(validar(c).some(e => /solapados/.test(e)));
  }
  const c = config(); c.semana.push({ dia_semana: 1, abre: '06:00', cierra: '22:00' });
  assert.deepEqual(validar(c), []);
  c.semana[c.semana.length - 1] = { dia_semana: 1, abre: '05:00', cierra: '07:00' };
  assert.deepEqual(validar(c), []); // El nocturno de ese lunes acaba el martes.
});
test('horario: especiales, fechas reales y hoy en la zona local', () => {
  for (const cambio of [{ fecha: '2029-12-31' }, { fecha: '2030-02-30' }, { fecha: '2030-13-01' }, { cerrado: 'true' }, { abre: '09:00' }, { motivo: {} }]) {
    const c = config(); Object.assign(c.especiales[0], cambio); assert.ok(validar(c).length, JSON.stringify(cambio));
  }
  const c = config(); c.especiales = Array.from({ length: 61 }, () => c.especiales[0]); assert.ok(validar(c).some(e => /60/.test(e)));
  const abierto = { fecha: '2030-01-01', cerrado: false, abre: '22:00', cierra: '06:00', motivo: '' };
  assert.deepEqual(validar({ ...config(), especiales: [abierto] }), []);
  assert.ok(validar({ ...config(), especiales: [abierto, { ...abierto, abre: '23:00' }] }).some(e => /solapados/.test(e)));
  assert.ok(validar({ ...config(), especiales: [abierto, { ...abierto, cerrado: true, abre: null, cierra: null }] }).some(e => /cerrado combinado/.test(e)));
  assert.equal(fechaEnZona('2030-01-02T02:00:00Z', 'America/Tijuana'), '2030-01-01');
  assert.deepEqual(validarConfigHorario({ ...config(), especiales: [abierto] }, { ahora: '2030-01-02T02:00:00Z' }), []);
});
test('horario: nocturnos, controles y HTML escapado', () => {
  assert.equal(textoTramo({ abre: '22:00', cierra: '06:00' }), '22:00 – 06:00 del día siguiente');
  assert.equal(textoTramo({ abre: '09:00', cierra: '17:00' }), '09:00 – 17:00');
  const e = estadoDesdeConfig(config(), { abierto_ahora: false, respuesta_hasta: '2030-01-01T12:00:00Z', recogida_default_hasta: '<script>', sin_horario: false });
  e.especiales[0].motivo = '\"><script>alert(1)</script>';
  e.zona_horaria = '\"><img src=x onerror=alert(1)>';
  const html = htmlEditorHorario(e);
  for (const texto of ['Abierto 24 horas', 'Domingo', 'Sábado', 'type="time"', 'type="date"', 'Agregar día especial', 'Vista previa', '&lt;script&gt;', '&lt;img']) assert.ok(html.includes(texto), texto);
  assert.doesNotMatch(html, /<script>|<img/);
  assert.ok(htmlEditorHorario(estadoDesdeConfig()).includes(AVISO_SIN_HORARIO));
  assert.ok(!htmlEditorHorario({ ...estadoDesdeConfig(config()), configurado: true }).includes(AVISO_SIN_HORARIO));
  const doble = estadoDesdeConfig(config()); doble.dias[1].tramos.push({ abre: '08:00', cierra: '12:00' });
  assert.match(htmlEditorHorario(doble), /agregarTramoHorarioERP\(1\)" disabled/);
});
const leer = ruta => readFileSync(new URL(ruta, import.meta.url), 'utf8');
const navegador = leer('../inventory-excel.js');
const sql = leer('../supabase/migrations/20261109_horarios_negocio.sql');
test('horario: contrato RPC, guardado sin tablas directas y Fase B ausente', () => {
  for (const rpc of ['negocio_ver_horario', 'negocio_guardar_horario', 'negocio_simular_vencimientos']) {
    assert.ok(sql.includes(`FUNCTION public.${rpc}(`)); assert.ok(navegador.includes(`'${rpc}'`));
  }
  assert.match(navegador, /p_config: config/);
  assert.match(navegador, /Disponible cuando se active la Fase B/);
  assert.match(navegador, /horarioDisponibleERP \|\| escriturasERP > 0/);
  assert.doesNotMatch(navegador, /\.from\(['"]horarios_(?:especiales_)?refaccionaria['"]\)/);
  assert.match(leer('../index.html'), /id="erp-tab-btn-horario"/);
  assert.match(leer('../index.html'), /id="erp-tab-horario"/);
});

// Ejecuta el flujo del navegador con RPC y controles mínimos simulados.
const flujo = navegador.slice(navegador.indexOf('function puedeEditarHorarioERP()'),
  navegador.indexOf('export async function cargarBandejaPedidosERP()')).replace(/^export /gm, '');
function arnesHorario(rpc, { rolNegocio = 'admin' } = {}) {
  const avisos = [];
  const controles = [{ disabled: false }];
  const editor = {
    innerHTML: '', textContent: '',
    querySelector(selector) {
      if (selector === '[data-campo="zona_horaria"]') return { value: 'America/Monterrey' };
      if (selector === '[data-campo="abierto_24h"]') return { checked: false };
      if (selector === 'input:disabled') return controles.find(c => c.disabled) ?? null;
      return null;
    },
    querySelectorAll: selector => selector === 'input, select, button' ? controles : [],
  };
  const crear = new Function('supabaseClient', 'document', 'showToast', 'estadoDesdeConfig',
    'configDesdeEstado', 'validarConfigHorario', 'htmlEditorHorario', 'fechaEnZona', 'rolNegocio', `
    let currentUser = { id: 'u' }, currentRole = 'admin_refaccionaria', usuarioNegocios = 'u', negocioActivo = 1;
    let negociosDisponibles = [{ refaccionariaId: 1, rolNegocio }, { refaccionariaId: 2, rolNegocio: 'admin' }];
    let consultaHorarioERP = 0, horarioDisponibleERP = false, estadoHorarioERP = null, escriturasERP = 0;
    ${flujo}
    return { cargar: cargarHorarioERP, guardar: guardarHorarioERP,
      cambiarNegocio: id => { negocioActivo = id; },
      estado: () => ({ estadoHorarioERP, horarioDisponibleERP, escriturasERP }) };
  `);
  const api = crear({ rpc }, { getElementById: () => editor }, (...args) => avisos.push(args),
    estadoDesdeConfig, configDesdeEstado, validarConfigHorario, htmlEditorHorario, fechaEnZona, rolNegocio);
  return { ...api, editor, controles, avisos };
}
test('horario ERP: Fase B ausente o empleado impiden guardar', async () => {
  for (const code of ['PGRST202', '42883']) {
    const llamadas = [];
    const a = arnesHorario(async nombre => { llamadas.push(nombre); return { error: { code } }; });
    await a.cargar(); await a.guardar();
    assert.equal(a.editor.textContent, 'Disponible cuando se active la Fase B');
    assert.equal(a.estado().horarioDisponibleERP, false);
    assert.ok(!llamadas.includes('negocio_guardar_horario'));
  }
  let llamadas = 0;
  const a = arnesHorario(async () => { llamadas++; }, { rolNegocio: 'empleado' });
  await a.cargar(); await a.guardar(); assert.equal(llamadas, 0);
});
test('horario ERP: respuestas del negocio anterior no pintan el nuevo editor', async () => {
  const resolver = [];
  const a = arnesHorario(() => new Promise(resolve => resolver.push(resolve)));
  const pendiente = a.cargar(); a.cambiarNegocio(2);
  resolver.forEach(resolve => resolve({ data: config() }));
  await pendiente;
  assert.equal(a.editor.innerHTML, '');
  assert.equal(a.estado().horarioDisponibleERP, false);
});
test('horario ERP: guardar bloquea duplicados, usa p_config y recarga; fallo libera bloqueo', async () => {
  let terminar;
  const llamadas = [];
  let falla = false;
  const a = arnesHorario(async (nombre, parametros) => {
    llamadas.push([nombre, parametros]);
    if (nombre === 'negocio_ver_horario') return { data: { ...config(), configurado: true } };
    if (nombre === 'negocio_simular_vencimientos') return { data: { sin_horario: false } };
    await new Promise(resolve => { terminar = resolve; });
    return falla ? { error: { message: 'Sin conexión' } } : { data: null };
  });
  await a.cargar();
  const guardado = a.guardar();
  assert.equal(a.estado().escriturasERP, 1);
  await a.guardar();
  assert.equal(llamadas.filter(([n]) => n === 'negocio_guardar_horario').length, 1);
  assert.deepEqual(llamadas.find(([n]) => n === 'negocio_guardar_horario')[1], {
    p_refaccionaria_id: 1, p_config: { zona_horaria: 'America/Monterrey', abierto_24h: false, semana: [], especiales: [] },
  });
  terminar(); await guardado;
  assert.equal(a.estado().escriturasERP, 0);
  assert.equal(llamadas.filter(([n]) => n === 'negocio_ver_horario').length, 2);
  falla = true;
  const fallido = a.guardar(); terminar(); await fallido;
  assert.equal(a.estado().escriturasERP, 0);
  assert.ok(a.avisos.some(([mensaje]) => mensaje === 'Sin conexión'));
});
