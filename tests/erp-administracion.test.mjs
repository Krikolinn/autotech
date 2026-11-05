import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { totalesSubOrden, htmlBandejaPedidos, htmlListaPersonal, htmlAuditoria, correoValido } from '../erp-administracion-core.js';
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
  for (const texto of ['#12-34', '2026-11-04', 'pendiente', 'confirmado', 'DEMO', 'sin IVA', 'Total a cobrar (IVA incl.)', '&lt;Negocio&gt;', '&lt;Destino&gt;', '&lt;Pieza&gt;', '&lt;SKU&gt;', '&lt;script&gt;', formatearMXN(precioConIva(250))]) assert.ok(html.includes(texto), texto);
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
