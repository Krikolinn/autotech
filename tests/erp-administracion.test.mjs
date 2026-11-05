import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fechaLegible, totalesSubOrden, htmlBandejaPedidos, htmlListaPersonal, htmlAuditoria, correoValido } from '../erp-administracion-core.js';
import { precioConIva, formatearMXN, argumentoInline } from '../logistics-core.js';

test('totales: delega IVA y toma envío null como cero', () => {
  for (const costo_envio of [null, 0, 37.53]) {
    const entrada = { items: [{ subtotal: '123.45' }, { subtotal: 6.78 }], costo_envio };
    assert.deepEqual(totalesSubOrden(entrada), {
      subtotalNeto: 123.45 + 6.78, envioNeto: costo_envio ?? 0,
      totalConIva: precioConIva(123.45 + 6.78 + (costo_envio ?? 0)),
    });
  }
  assert.deepEqual(totalesSubOrden({}), { subtotalNeto: 0, envioNeto: 0, totalConIva: 0 });
});

const entrada = {
  pedido_id: 12, sub_orden_id: 34, creado_en: '2026-11-04', es_demo: true,
  refaccionaria: '<Negocio>', estado_sub_orden: 'pendiente', estado_pedido: 'confirmado',
  modalidad_entrega: 'envio', destino_texto: '<Destino>', notas_cliente: '<script>alert("x")</script>',
  items: [{ cantidad: 2, nombre_producto: '<Pieza>', sku: '<SKU>', precio_unitario: 100, subtotal: 200 }],
  costo_envio: 50, user_id: 'privado', metodo_pago: 'privado', direccion_id: 'privado',
};

test('bandeja: HTML seguro, importes sin IVA y total con IVA, datos curados y DEMO', () => {
  const html = htmlBandejaPedidos([entrada], { mostrarNegocio: true });
  for (const texto of ['#12-34', fechaLegible('2026-11-04'), 'pendiente', 'confirmado', 'DEMO', 'sin IVA', 'Total a cobrar (IVA incl.)', '&lt;Negocio&gt;', '&lt;Destino&gt;', '&lt;Pieza&gt;', '&lt;SKU&gt;', '&lt;script&gt;', formatearMXN(precioConIva(250))]) assert.ok(html.includes(texto), texto);
  assert.doesNotMatch(html, /<script>|<Destino>|<Pieza>|user_id|metodo_pago|direccion_id|privado|Ver en mapa|<button/);
  assert.doesNotMatch(htmlBandejaPedidos([entrada]), /&lt;Negocio&gt;/);
  assert.match(htmlBandejaPedidos([]), /No hay pedidos para esta refaccionaria\./);
});

test('bandeja: mapa solo con ambas coordenadas y atributos seguros', () => {
  assert.doesNotMatch(htmlBandejaPedidos([{ ...entrada, destino_lat: 0 }]), /Ver en mapa/);
  const html = htmlBandejaPedidos([{ ...entrada, destino_lat: 0, destino_lng: -99.1 }]);
  assert.match(html, /https:\/\/www\.openstreetmap\.org\/\?mlat=0&amp;mlon=-99.1/);
  assert.match(html, /rel="noopener noreferrer" target="_blank"/);
});

test('personal: solo activos permiten revocar y los argumentos inline son seguros', () => {
  const usuario_id = `u'\" onclick=\"alert(1)<`;
  const refaccionaria_id = `r'\"`;
  const fila = { usuario_id, refaccionaria_id, email: '<correo>', nombre: '<nombre>', rol_plataforma: '<rol>', refaccionaria: '<negocio>', rol_negocio: '<admin>' };
  const html = htmlListaPersonal([{ ...fila, activo: true }, { ...fila, activo: false }]);
  assert.equal((html.match(/>Revocar</g) ?? []).length, 1);
  assert.ok(html.includes(`onclick="window.ERPModule?.revocarPersonalERP(${argumentoInline(usuario_id)}, ${argumentoInline(refaccionaria_id)})"`));
  assert.doesNotMatch(html, /<correo>|<nombre>|<rol>|<negocio>|<admin>/);
  assert.doesNotMatch(htmlListaPersonal([{ ...fila, activo: false }]), /<button/);
});

test('auditoría: escapa todos los campos y usa el id cuando no hay correo', () => {
  const fila = { ocurrido_en: '<fecha>', accion: '<accion>', usuario_objetivo: '<id>', refaccionaria_id: '<negocio>', detalle: { dato: '<detalle>' } };
  const html = htmlAuditoria([fila]);
  for (const valor of ['fecha', 'accion', 'id', 'negocio', 'detalle']) assert.ok(html.includes(`&lt;${valor}&gt;`));
  assert.match(htmlAuditoria([{ ...fila, email: 'correo@ejemplo.mx' }]), /Objetivo: correo@ejemplo.mx/);
});

test('correo: formato simple', () => {
  for (const correo of ['persona@ejemplo.mx', ' nombre+tag@ejemplo.com ']) assert.equal(correoValido(correo), true);
  for (const correo of ['', null, undefined, 'a@b', 'a b@ejemplo.mx', '@ejemplo.mx', 'a@@ejemplo.mx']) assert.equal(correoValido(correo), false);
});

const leer = ruta => readFileSync(new URL(ruta, import.meta.url), 'utf8');
const navegador = leer('../inventory-excel.js');
const fuentes = navegador + leer('../erp-administracion-core.js');

test('contrato: RPC exactas de las migraciones y parámetros de bandeja', () => {
  const migraciones = leer('../supabase/migrations/20261105_bandeja_pedidos_negocio.sql') + leer('../supabase/migrations/20261105_administracion_personal.sql');
  for (const rpc of ['negocio_bandeja_pedidos', 'admin_buscar_usuario', 'admin_listar_personal', 'admin_asignar_personal', 'admin_revocar_personal']) {
    assert.ok(migraciones.includes(`FUNCTION public.${rpc}(`));
    assert.ok(navegador.includes(`'${rpc}'`));
  }
  assert.match(navegador, /rpc\('negocio_bandeja_pedidos',\s*\{\s*p_refaccionaria_id: negocioId, p_limite: 50/);
  assert.match(navegador, /\.order\('ocurrido_en', \{ ascending: false \}\)\.limit\(20\)/);
  assert.match(navegador, /if \(tabName === 'personal' && currentRole !== 'superadmin'\) return/);
});

test('contrato: el navegador no escribe membresías, auditoría ni roles de profiles', () => {
  for (const tabla of ['personal_refaccionaria', 'auditoria_administrativa']) {
    for (const [cadena] of fuentes.matchAll(new RegExp(`\\.from\\(['\"]${tabla}['\"]\\)[^;]+;`, 'g'))) {
      assert.doesNotMatch(cadena, /\.(insert|update|delete|upsert)\s*\(/);
    }
  }
  for (const [cadena] of fuentes.matchAll(/\.from\(['"]profiles['"]\)[^;]+;/g)) assert.doesNotMatch(cadena, /\.update\([\s\S]*\brol\b/);
  const core = leer('../erp-administracion-core.js');
  assert.doesNotMatch(core, /\b(document|window|supabaseClient)\s*\.(?!ERPModule)|1\.16|Math\.round/);
});


test('bandeja: acciones exclusivamente según transiciones, incluida entrega y array vacío', () => {
  const acciones = { Confirmada: 'Confirmar', Rechazada: 'Rechazar', 'Lista para recoger': 'Marcar lista para recoger', 'En ruta': 'Marcar en ruta', Entregada: 'Confirmar entrega' };
  for (const permitidas of [[], ...Object.keys(acciones).map(e => [e]), Object.keys(acciones)]) {
    const html = htmlBandejaPedidos([{ ...entrada, transiciones_permitidas: permitidas }]);
    assert.equal((html.match(/<button /g) ?? []).length, permitidas.length);
    for (const [estado, texto] of Object.entries(acciones)) assert.equal(html.includes(`>${texto}</button>`), permitidas.includes(estado));
    assert.equal(html.includes('inputmode="numeric"'), permitidas.includes('Entregada'));
    assert.equal(html.includes('type="checkbox"'), permitidas.includes('Entregada'));
    if (permitidas.includes('Entregada')) {
      assert.match(html, /maxlength="6"/);
      assert.match(html, /El cliente pagó directamente al negocio/);
    }
    assert.match(html, /El código confirma la entrega; no comprueba el pago\./);
  }
});

test('bandeja: fechas y modalidades legibles, ids escapados en atributos y llamadas', () => {
  assert.equal(fechaLegible(null), '—');
  assert.equal(fechaLegible('inválida'), '—');
  const iso = '2026-11-06T12:00:00Z';
  assert.equal(fechaLegible(iso), new Date(iso).toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' }));
  for (const [modalidad, texto] of Object.entries({ recoger_tienda: 'Recoger en tienda', envio_directo: 'Envío del negocio', auxilio_vial_express: 'Entrega urgente', otra: 'otra' })) {
    const html = htmlBandejaPedidos([{ ...entrada, modalidad_entrega: modalidad, estado_sub_orden: 'Pendiente', expira_en: iso }]);
    assert.ok(html.includes(`Modalidad: ${texto}`));
    assert.ok(html.includes(`Responder antes de ${fechaLegible(iso)}`));
  }
  for (const cobro of [true, false]) {
    const html = htmlBandejaPedidos([{ ...entrada, estado_sub_orden: 'Entregada', entregada_en: iso, cobro_reportado: cobro }]);
    assert.ok(html.includes(`Entregada ${fechaLegible(iso)} · cobro reportado: ${cobro ? 'sí' : 'no'}`));
    assert.doesNotMatch(html, /Responder antes de|Recoger antes de/);
  }
  const id = `x'"<img>`;
  const html = htmlBandejaPedidos([{ ...entrada, sub_orden_id: id, transiciones_permitidas: ['Confirmada', 'Entregada'] }, { ...entrada, sub_orden_id: 99, transiciones_permitidas: ['Entregada'] }]);
  assert.ok(html.includes(`cambiarEstadoSubordenERP(${argumentoInline(id)}, ${argumentoInline('Confirmada')})`));
  assert.ok(html.includes(`confirmarEntregaERP(${argumentoInline(id)})`));
  assert.ok(html.includes('id="erp-codigo-entrega-x&#39;&quot;&lt;img&gt;"'));
  assert.ok(html.includes('id="erp-codigo-entrega-99"'));
  assert.doesNotMatch(html, /<img>/);
});

test('contrato RES-4: RPC existentes y códigos sin persistencia en storage', () => {
  const migracion = leer('../supabase/migrations/20261106_reservas_y_estados.sql');
  const auth = leer('../auth.js');
  for (const [fuente, rpcs] of [[navegador, ['negocio_cambiar_estado_suborden', 'negocio_confirmar_entrega']], [auth, ['cliente_cancelar_suborden', 'cliente_codigo_entrega']]]) {
    for (const rpc of rpcs) {
      assert.ok(migracion.includes(`FUNCTION public.${rpc}(`));
      assert.ok(fuente.includes(`'${rpc}'`));
    }
  }
  const accionesERP = navegador.slice(navegador.indexOf('export async function cambiarEstadoSubordenERP'), navegador.indexOf('export async function cargarPersonalERP'));
  const accionesCliente = auth.slice(auth.indexOf('export async function verCodigoEntrega'), auth.indexOf('// ── VERIFY INITIAL SESSION'));
  assert.doesNotMatch(accionesERP + accionesCliente, /(?:localStorage|sessionStorage)/);
  for (const fuente of [auth, navegador]) {
    for (const llamada of fuente.matchAll(/(?:localStorage|sessionStorage)\.setItem\([^;]+/g)) assert.doesNotMatch(llamada[0], /codigo|código|p_codigo/i);
  }
});

test('RES-5: plazos legibles según el estado y sin fecha en ruta o terminales', () => {
  const expira_en = '2026-11-07T12:00:00Z';
  for (const estado_sub_orden of ['Pendiente', 'Confirmada', 'Lista para recoger', 'En ruta', 'Expirada', 'Cancelada']) {
    const html = htmlBandejaPedidos([{ ...entrada, estado_sub_orden, expira_en }]);
    assert.equal(html.includes(`Responder antes de ${fechaLegible(expira_en)}`), estado_sub_orden === 'Pendiente');
    assert.equal(html.includes(`Recoger antes de ${fechaLegible(expira_en)}`), ['Confirmada', 'Lista para recoger'].includes(estado_sub_orden));
  }
  assert.doesNotMatch(htmlBandejaPedidos([{ ...entrada, estado_sub_orden: 'Confirmada', expira_en: null }]), /Recoger antes de/);
});

// Ejecuta la acción aislada con dependencias simuladas, sin importar el módulo del navegador.
const fuenteCambiar = navegador.slice(navegador.indexOf('export async function cambiarEstadoSubordenERP'), navegador.indexOf('export async function confirmarEntregaERP')).replace('export ', '');
function accionEstado({ respuesta = '', acepta = true, usuario = { id: 'u' }, ocupadas = 0 } = {}) {
  const llamadas = [], avisos = [];
  const crear = new Function('currentUser', 'escriturasERP', 'prompt', 'confirm', 'showToast', 'guardarAccionSubordenERP', `${fuenteCambiar}; return cambiarEstadoSubordenERP;`);
  return {
    llamadas, avisos,
    ejecutar: crear(usuario, ocupadas, () => respuesta, () => acepta, (...args) => avisos.push(args), async (...args) => llamadas.push(args)),
  };
}

test('RES-5: confirmar pide horas, admite predeterminado y transmite el plazo explícito', async () => {
  for (const respuesta of ['', '   ', '1', '72', '1.5']) {
    const accion = accionEstado({ respuesta });
    const antes = Date.now();
    await accion.ejecutar(42, 'Confirmada');
    assert.equal(accion.llamadas.length, 1);
    const [rpc, parametros] = accion.llamadas[0];
    assert.equal(rpc, 'negocio_cambiar_estado_suborden');
    assert.deepEqual({ ...parametros, p_recoger_antes: null }, { p_sub_orden_id: 42, p_estado: 'Confirmada', p_motivo: null, p_recoger_antes: null });
    if (respuesta.trim() === '') assert.equal(parametros.p_recoger_antes, null);
    else {
      const delta = Number(respuesta) * 3600000;
      assert.ok(Date.parse(parametros.p_recoger_antes) >= antes + delta);
      assert.ok(Date.parse(parametros.p_recoger_antes) <= Date.now() + delta);
    }
  }
});

test('RES-5: cancelar prompt u horas inválidas no invocan RPC', async () => {
  for (const respuesta of [null, '0', '-1', '73', 'NaN', 'Infinity', 'texto']) {
    const accion = accionEstado({ respuesta });
    await accion.ejecutar(42, 'Confirmada');
    assert.equal(accion.llamadas.length, 0);
    assert.equal(accion.avisos.length, respuesta === null ? 0 : 1);
  }
  for (const opciones of [{ usuario: null }, { ocupadas: 1 }]) {
    const accion = accionEstado(opciones);
    await accion.ejecutar(42, 'Confirmada');
    assert.equal(accion.llamadas.length, 0);
  }
});

test('RES-5: rechazo conserva motivo y otras transiciones no establecen recogida', async () => {
  for (const estado of ['Rechazada', 'Lista para recoger', 'En ruta']) {
    const accion = accionEstado({ respuesta: ' Sin existencias ' });
    await accion.ejecutar(42, estado);
    assert.deepEqual(accion.llamadas[0][1], {
      p_sub_orden_id: 42, p_estado: estado, p_motivo: estado === 'Rechazada' ? 'Sin existencias' : null, p_recoger_antes: null,
    });
  }
  const accion = accionEstado({ acepta: false });
  await accion.ejecutar(42, 'En ruta');
  assert.equal(accion.llamadas.length, 0);
});

test('HOR-1: aviso corto solo cuando la bandeja indica sin horario', () => {
  assert.match(htmlBandejaPedidos([{ ...entrada, sin_horario: true }]), /Sin horario configurado: los plazos corren en tiempo continuo/);
  assert.doesNotMatch(htmlBandejaPedidos([{ ...entrada, sin_horario: false }]), /Sin horario configurado/);
});
