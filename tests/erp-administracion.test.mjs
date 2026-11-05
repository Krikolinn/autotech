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
    assert.ok(html.includes(`Reservado hasta ${fechaLegible(iso)}`));
  }
  for (const cobro of [true, false]) {
    const html = htmlBandejaPedidos([{ ...entrada, estado_sub_orden: 'Entregada', entregada_en: iso, cobro_reportado: cobro }]);
    assert.ok(html.includes(`Entregada ${fechaLegible(iso)} · cobro reportado: ${cobro ? 'sí' : 'no'}`));
    assert.doesNotMatch(html, /Reservado hasta/);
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
