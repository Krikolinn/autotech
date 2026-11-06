import { simularDialogos } from './helpers/dialogos-simulados.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as core from '../equipo-personal-core.js';
const leer = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const esperar = () => new Promise(resolve => setImmediate(resolve));
const datos = { miembros: [{ usuario_id: 'u2', correo: 'dos@auto.test', nombre: 'Dos', rol_negocio: 'empleado', activo: true, desde: '2026-11-01' }],
  invitaciones: [{ invitacion_id: 'i1', correo: 'tres@auto.test', rol_negocio: 'admin', estado: 'vigente', expira_en: '2026-11-18' }] };

test('el token sale inmediatamente de la URL, conserva otros parámetros/hash y se consume una sola vez', () => {
  const reemplazos = [];
  const window = { location: { href: 'https://auto.test/index.html?otra=si&invitacion=SECRETO&invitacion=OTRO#cuenta' },
    history: { state: { anterior: true }, replaceState: (...args) => reemplazos.push(args) } };
  runInNewContext(leer('invitacion-inicial.js'), { window, URL });
  assert.deepEqual(reemplazos, [[window.history.state, '', '/index.html?otra=si#cuenta']]);
  assert.equal(window.consumirInvitacionInicial(), 'SECRETO');
  assert.equal(window.consumirInvitacionInicial(), null);
  const html = leer('index.html');
  assert.ok(html.indexOf('src="invitacion-inicial.js"') < html.indexOf('https://cdn.'));
  const sin = { location: { href: 'https://auto.test/' }, history: { replaceState() { assert.fail('Sin invitación no se reescribe'); } } };
  runInNewContext(leer('invitacion-inicial.js'), { window: sin, URL });
  assert.equal(sin.consumirInvitacionInicial(), null);
});

test('textos, escape de datos/atributos y enlace sin parámetros anteriores', async () => {
  const malo = '<img src=x onerror="robar()">\'&';
  const html = core.htmlEquipo({ miembros: [{ ...datos.miembros[0], nombre: malo, correo: malo, usuario_id: malo, rol_negocio: malo, desde: malo }],
    invitaciones: [{ ...datos.invitaciones[0], invitacion_id: malo, correo: malo }] }, [{ accion: malo, rol_negocio: malo, ocurrido_en: malo }], { url: malo, expira_en: malo });
  assert.doesNotMatch(html, /<img|onerror="robar\(\)"/);
  assert.match(html, /&lt;img/);
  for (const texto of ['Equipo', 'Correo', 'Administrador', 'Días', 'Invitar', 'Personal', 'Invitaciones', 'Auditoría', 'AutoTech todavía no envía correos', 'Compártelo directamente con la persona; vence el', 'Copiar']) assert.ok(html.includes(texto), texto);
  assert.match(core.htmlEquipo({}, [{ accion: 'importar_inventario' }]), /Inventario importado/);
  assert.equal(core.enlaceInvitacion('secreto&?', 'https://auto.test/index.html?otra=si#anterior'), 'https://auto.test/index.html?invitacion=secreto%26%3F');
  let copiado;
  assert.equal(await core.copiarEnlaceInvitacion('enlace', { writeText: async texto => { copiado = texto; } }), 'Enlace copiado.');
  assert.equal(copiado, 'enlace');
  assert.match(await core.copiarEnlaceInvitacion('enlace', undefined), /manualmente/);
  assert.match(await core.copiarEnlaceInvitacion('enlace', { writeText: async () => { throw Error('permiso'); } }), /manualmente/);
});

test('errores claros para estados de la invitación, permisos y RPC ausentes; no refleja mensajes libres', () => {
  for (const [message, esperado] of [['Invitación vencida', /venció/], ['Invitación revocada', /revocada/], ['Invitación ya usada', /ya fue usada/],
    ['El correo de tu cuenta es distinto al de la invitación', /distinto/], ['Confirma tu correo antes de aceptar', /no está confirmado/],
    ['Negocio suspendido o revocado', /suspendido/], ['El negocio debe conservar al menos un admin activo', /administrador activo/]])
    assert.match(core.mensajeEquipo({ message }), esperado);
  for (const code of ['42883', 'PGRST202']) assert.equal(core.mensajeEquipo({ code }), core.EQUIPO_NO_DISPONIBLE);
  assert.match(core.mensajeEquipo({ code: '42501', message: 'Inicia sesión para aceptar la invitación' }), /Inicia sesión/);
  assert.doesNotMatch(core.mensajeEquipo({ message: '<script>secreto</script>' }), /secreto|script/);
});

function navegador({ token = null, usuario = { id: 'u1' } } = {}) {
  const llamadas = [], eventos = new Map(), temporizadores = [], confirmaciones = [], copias = [];
  const nodos = new Map();
  function nodo(id) {
    if (!nodos.has(id)) {
      let html = '', texto = '';
      const atributos = () => ({ setAttribute() {}, removeAttribute() {} });
      const resultado = { textContent: '' }, controles = [{ disabled: false, ...atributos() }, { disabled: false, ...atributos() }];
      nodos.set(id, { ...atributos(), hidden: true, onclick: null, onsubmit: null, resultado, controles,
        get innerHTML() { return html; }, set innerHTML(v) { html = v; texto = ''; },
        get textContent() { return texto; }, set textContent(v) { texto = v; html = ''; },
        querySelector: () => html.includes('data-equipo-resultado') ? resultado : null, querySelectorAll: () => controles });
    }
    return nodos.get(id);
  }
  let respuesta = nombre => ({ data: nombre === 'negocio_personal' ? datos : nombre === 'negocio_auditoria' ? [] :
    nombre === 'negocio_invitar' ? { token: 'TOKEN_UNICO', expira_en: '2026-11-18' } :
    nombre === 'invitacion_consultar' ? { negocio: 'Taller invitado', rol_negocio: 'admin' } : {} });
  let confirma = true, refrescos = 0, logins = 0;
  const contexto = { URL, currentUser: usuario, currentRole: 'empleado',
    resolveUserRole: async () => { refrescos++; }, toggleAuthModal: () => { logins++; },
    document: { getElementById: nodo }, navigator: { clipboard: { writeText: async texto => { copias.push(texto); } } },
    CustomEvent: class { constructor(type) { this.type = type; } }, setTimeout: fn => temporizadores.push(fn),
    window: { location: { href: 'https://auto.test/index.html?otra=si#cuenta' }, consumirInvitacionInicial: () => token,
      addEventListener(n, fn) { if (!eventos.has(n)) eventos.set(n, []); eventos.get(n).push(fn); },
      dispatchEvent(e) { for (const fn of eventos.get(e.type) ?? []) fn(e); },
 },
    deps: { './dialogos.js': simularDialogos(texto => { confirmaciones.push({ texto, llamadas: llamadas.length }); return confirma; }), './app.js': { supabaseClient: { rpc(nombre, params) { llamadas.push({ nombre, params }); return Promise.resolve().then(() => respuesta(nombre, params)); } } }, './equipo-personal-core.js': core },
  };
  for (const nombre of ['localStorage', 'sessionStorage', 'console']) Object.defineProperty(contexto, nombre, { get() { assert.fail(`No debe usar ${nombre}`); } });
  const fuente = leer('equipo-personal.js').replace(/^import\s+\{([\s\S]*?)\}\s+from\s+['"]([^'"]+)['"];\s*$/gm,
    (_, nombres, ruta) => ruta === './auth.js' ? '' : `const { ${nombres} } = deps[${JSON.stringify(ruta)}];\n`).replace(/^export /gm, '');
  runInNewContext(fuente + '\nglobalThis.api={cargarEquipo,limpiarEquipo,aceptarInvitacionPendiente};', contexto);
  const emitir = n => contexto.window.dispatchEvent({ type: n });
  return { contexto, llamadas, confirmaciones, copias, nodo, emitir,
    responder: fn => { respuesta = fn; }, confirmar: valor => { confirma = valor; },
    refrescos: () => refrescos, logins: () => logins,
    timers: async () => { for (const fn of temporizadores.splice(0)) fn(); await esperar(); },
    cargar: (tipo = 'refaccionaria', id = 1, autorizado = true) => contexto.api.cargarEquipo('equipo', tipo, id, autorizado),
    accion: (accion, extras = {}) => nodo('equipo').onclick({ target: { closest: () => ({ dataset: { equipoAccion: accion, ...extras } }) } }),
    invitar: () => nodo('equipo').onsubmit({ preventDefault() {}, target: { closest: () => ({
      elements: { correo: { value: ' nueva@auto.test ' }, rol: { value: 'admin' }, dias: { value: '7' } }, reportValidity: () => true }) } }),
  };
}

test('invitar muestra/copia el enlace una sola vez, refresca las listas y no lo recupera al volver', async () => {
  const n = navegador(); await n.cargar(); await n.invitar();
  assert.match(n.nodo('equipo').innerHTML, /https:\/\/auto.test\/index.html\?invitacion=TOKEN_UNICO/);
  assert.deepEqual(JSON.parse(JSON.stringify(n.llamadas.find(x => x.nombre === 'negocio_invitar').params)),
    { p_tipo: 'refaccionaria', p_negocio_id: 1, p_correo: 'nueva@auto.test', p_rol: 'admin', p_dias: 7 });
  await n.accion('copiar');
  assert.deepEqual(n.copias, ['https://auto.test/index.html?invitacion=TOKEN_UNICO']);
  assert.equal(n.nodo('equipo').resultado.textContent, 'Enlace copiado.');
  await n.accion('actualizar');
  assert.doesNotMatch(n.nodo('equipo').innerHTML, /TOKEN_UNICO/);
  assert.equal(n.llamadas.filter(x => x.nombre === 'negocio_invitar').length, 1);
  assert.ok(n.nodo('equipo').controles.every(c => !c.disabled));
});

test('rol, revocación e invitación usan los IDs y alcance del panel seleccionado', async () => {
  const n = navegador(); await n.cargar('establecimiento', 9);
  await n.accion('rol', { equipoUsuario: 'u2' });
  await n.accion('revocar-personal', { equipoUsuario: 'u2' });
  await n.accion('revocar-invitacion', { equipoInvitacion: 'i1' });
  assert.deepEqual(JSON.parse(JSON.stringify(n.llamadas.find(x => x.nombre === 'negocio_cambiar_rol_personal').params)),
    { p_tipo: 'establecimiento', p_negocio_id: 9, p_usuario_id: 'u2', p_rol: 'admin' });
  assert.deepEqual(JSON.parse(JSON.stringify(n.llamadas.find(x => x.nombre === 'negocio_revocar_personal').params)),
    { p_tipo: 'establecimiento', p_negocio_id: 9, p_usuario_id: 'u2' });
  assert.deepEqual(JSON.parse(JSON.stringify(n.llamadas.find(x => x.nombre === 'negocio_revocar_invitacion').params)), { p_invitacion_id: 'i1' });
  assert.equal(n.confirmaciones.length, 3);
});

test('invitación sin sesión solicita login; consulta negocio y rol antes del consentimiento y aceptación', async () => {
  const n = navegador({ token: 'PENDIENTE', usuario: null });
  n.emitir('autotech:modulos-listos'); await esperar();
  assert.equal(n.llamadas.length, 0);
  assert.match(n.nodo('invitacion-resultado').textContent, /Inicia sesión/);
  n.nodo('invitacion-continuar').onclick(); assert.equal(n.logins(), 1);
  n.contexto.currentUser = { id: 'u1' }; n.emitir('autotech:sesion'); await n.timers();
  assert.deepEqual(n.llamadas.map(x => x.nombre), ['invitacion_consultar', 'invitacion_aceptar']);
  assert.match(n.confirmaciones[0].texto, /Taller invitado.*administrador/);
  assert.equal(n.confirmaciones[0].llamadas, 1);
  assert.match(n.nodo('invitacion-resultado').textContent, /Invitación aceptada/);
  assert.equal(n.refrescos(), 1);
  await n.contexto.api.aceptarInvitacionPendiente(); assert.equal(n.llamadas.length, 2);
});

test('cancelar/descartar no acepta; error antes del consentimiento no lo muestra', async () => {
  const n = navegador({ token: 'PENDIENTE' }); n.confirmar(false);
  n.emitir('autotech:modulos-listos'); await esperar();
  assert.deepEqual(n.llamadas.map(x => x.nombre), ['invitacion_consultar']);
  assert.match(n.nodo('invitacion-resultado').textContent, /pendiente/);
  n.nodo('invitacion-descartar').onclick();
  await n.contexto.api.aceptarInvitacionPendiente(); assert.equal(n.llamadas.length, 1);
  assert.equal(n.nodo('invitacion-aviso').hidden, true);
  const m = navegador({ token: 'INVALIDO' });
  m.responder(() => ({ error: { message: 'El correo de tu cuenta es distinto al de la invitación' } }));
  m.emitir('autotech:modulos-listos'); await esperar();
  assert.equal(m.confirmaciones.length, 0); assert.match(m.nodo('invitacion-resultado').textContent, /distinto/);
});

test('RPC ausentes en lectura, invitación y aceptación degradan sin consola', async () => {
  for (const code of ['42883', 'PGRST202']) {
    const n = navegador(); n.responder(() => ({ error: { code } })); await n.cargar();
    assert.equal(n.nodo('equipo').textContent, core.EQUIPO_NO_DISPONIBLE);
    const m = navegador(); await m.cargar(); m.responder(() => ({ error: { code } })); await m.invitar();
    assert.equal(m.nodo('equipo').textContent, core.EQUIPO_NO_DISPONIBLE);
    const a = navegador({ token: 'PENDIENTE' });
    a.responder(nombre => nombre === 'invitacion_consultar' ? { data: { negocio: 'Uno', rol_negocio: 'empleado' } } : { error: { code } });
    await a.contexto.api.aceptarInvitacionPendiente();
    assert.equal(a.nodo('invitacion-resultado').textContent, core.EQUIPO_NO_DISPONIBLE);
  }
});

test('no filtra respuestas de otra sesión/negocio y bloquea doble invitación', async () => {
  const n = navegador(); await n.cargar();
  let resolver;
  n.responder(nombre => nombre === 'negocio_invitar' ? new Promise(r => { resolver = r; }) : { data: nombre === 'negocio_personal' ? datos : [] });
  const primera = n.invitar(); await esperar(); await n.invitar();
  assert.equal(n.llamadas.filter(x => x.nombre === 'negocio_invitar').length, 1);
  n.contexto.currentUser = { id: 'otra' }; n.emitir('autotech:sesion');
  resolver({ data: { token: 'NO_FILTRAR', expira_en: '2026-11-18' } }); await primera;
  assert.doesNotMatch(n.nodo('equipo').innerHTML, /NO_FILTRAR/);
  assert.equal(n.nodo('equipo').onclick, null);
  const m = navegador(); let resolverVieja;
  m.responder((nombre, p) => p.p_negocio_id === 1 ? new Promise(r => { if (nombre === 'negocio_personal') resolverVieja = r; else r({ data: [] }); }) : { data: nombre === 'negocio_personal' ? datos : [] });
  const vieja = m.cargar('refaccionaria', 1); await esperar();
  await m.cargar('refaccionaria', 2);
  resolverVieja({ data: { miembros: [{ ...datos.miembros[0], nombre: 'AJENO' }] } }); await vieja;
  assert.doesNotMatch(m.nodo('equipo').innerHTML, /AJENO/);
  await m.cargar('refaccionaria', 2, false); assert.equal(m.nodo('equipo').innerHTML, '');
});

test('conserva el enlace único si falla actualizar la lista después de invitar; descarta consentimiento de otra sesión', async () => {
  const n = navegador(); await n.cargar();
  n.responder(nombre => nombre === 'negocio_invitar' ? { data: { token: 'CONSERVADO', expira_en: '2026-11-18' } } : { error: { code: 'red' } });
  await n.invitar(); assert.match(n.nodo('equipo').innerHTML, /CONSERVADO/);
  const m = navegador({ token: 'PENDIENTE' }); let resolver;
  m.responder(() => new Promise(r => { resolver = r; }));
  const consulta = m.contexto.api.aceptarInvitacionPendiente(); await esperar();
  m.contexto.currentUser = { id: 'otra' }; m.emitir('autotech:sesion');
  resolver({ data: { negocio: 'Secreto', rol_negocio: 'admin' } }); await consulta;
  assert.equal(m.confirmaciones.length, 0);
  assert.equal(m.llamadas.length, 1);
});

test('integración: Equipo es propio del admin y comparte el selector de negocio en ambos paneles', () => {
  const html = leer('index.html'), erp = leer('inventory-excel.js'), srv = leer('servicios-solicitud.js');
  assert.match(html, /id="erp-tab-btn-equipo"[^>]*switchERPTab\('equipo'\)[^>]*>Equipo</);
  assert.match(erp, /tabName === 'horario' \|\| tabName === 'equipo'/);
  assert.match(erp, /cargarEquipo\('erp-equipo', 'refaccionaria', negocioActivo, puedeEditarHorarioERP\(\)\)/);
  assert.match(srv, /e\.rol_negocio === 'admin'/);
  assert.match(srv, /cargarEquipo\('servicios-equipo', 'establecimiento', id,\s*rolSesion\(\) === 'superadmin'/);
  assert.match(html, /\['EquipoModule', '\.\/equipo-personal.js'\]/);
  for (const archivo of ['equipo-personal.js', 'equipo-personal-core.js', 'invitacion-inicial.js'])
    assert.doesNotMatch(leer(archivo), /localStorage|sessionStorage|console\./);
});
