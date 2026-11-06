import { conDisparador } from '../dialogos.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fechaLegible, totalesSubOrden, htmlBandejaPedidos, htmlVentasComisiones, htmlListaPersonal, htmlAuditoria, correoValido } from '../erp-administracion-core.js';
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
  for (const texto of ['#12 · parte 34', fechaLegible('2026-11-04'), 'pendiente', 'confirmado', 'DEMO', 'sin IVA', 'Total a cobrar (IVA incl.)', '&lt;Negocio&gt;', '&lt;Destino&gt;', '&lt;Pieza&gt;', '&lt;SKU&gt;', '&lt;script&gt;', formatearMXN(precioConIva(250))]) assert.ok(html.includes(texto), texto);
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

test('auditoría: escapa campos y conserva ids solo en detalles técnicos', () => {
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
  assert.equal(fechaLegible(iso), new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }));
  for (const [modalidad, texto] of Object.entries({ recoger_tienda: 'Recoger en tienda', envio_directo: 'Envío del negocio', auxilio_vial_express: 'Entrega urgente', otra: 'Modalidad no disponible' })) {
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
  const crear = new Function('currentUser', 'escriturasERP', 'solicitarTexto', 'confirmar', 'conDisparador', 'document', 'showToast', 'guardarAccionSubordenERP', `${fuenteCambiar}; return cambiarEstadoSubordenERP;`);
  return {
    llamadas, avisos,
    ejecutar: crear(usuario, ocupadas, async () => respuesta, async () => acepta, conDisparador, { activeElement: null }, (...args) => avisos.push(args), async (...args) => llamadas.push(args)),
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

test('UX-4: destino sin clave inicial, conservando DEMO y el escape', () => {
  const html = htmlBandejaPedidos([{ ...entrada, destino_texto: '[recoger] DEMO · <Sucursal> [interior]' }]);
  assert.match(html, /Destino: DEMO · &lt;Sucursal&gt; \[interior\]/);
  assert.doesNotMatch(html, /\[recoger\]|<Sucursal>|#12-34/);
});

test('UX-4: código, cobro y confirmación ocupan filas separadas con ayuda y área táctil', () => {
  const html = htmlBandejaPedidos([{ ...entrada, transiciones_permitidas: ['Confirmada', 'Rechazada', 'Entregada'] }]);
  assert.match(html, /<footer class="at-card-footer"><button[\s\S]*?>Confirmar<\/button><button[\s\S]*?>Rechazar<\/button>[\s\S]*?<\/footer>/);
  assert.match(html, /<input id="erp-codigo-entrega-34" class="search-input px-3 py-2 rounded-xl w-full max-w-xs"[^>]*aria-describedby="erp-codigo-ayuda-34"/);
  assert.match(html, /<p id="erp-codigo-ayuda-34"[^>]*>6 dígitos que muestra el cliente en su comprobante<\/p>\s*<\/div>/);
  assert.match(html, /<div class="mt-3">\s*<label for="erp-cobro-entrega-34"><input id="erp-cobro-entrega-34" type="checkbox">[^<]*<\/label>\s*<\/div>\s*<div class="mt-3">\s*<button type="button" class="btn-primary[^\"]*"[^>]*>Confirmar entrega<\/button>/);
  const css = leer('../styles.css');
  const casilla = css.match(/\.erp-entrega input\[type="checkbox"\]\s*\{([^}]+)\}/)[1];
  for (const regla of [/width: 1\.25rem/, /height: 1\.25rem/, /accent-color: #f97316/]) assert.match(casilla, regla);
  const etiqueta = css.match(/\.erp-entrega label:has\(input\[type="checkbox"\]\)\s*\{([^}]+)\}/)[1];
  assert.match(etiqueta, /display: flex/);
  assert.match(etiqueta, /min-height: 44px/);
});

const operacion = {
  id: 1, linea: 'refacciones', estado: 'devengada', base_calculo: '100.00', iva_operacion: '16.00',
  total_operacion: '116.00', importe: '10.00', tasa: '0.1', pedido_id: 12, sub_orden_id: 34,
  fecha_operacion: '2026-11-05T12:00:00Z', refaccionaria_id: 7,
};

test('ventas: sumas del ledger distinguen ventas, cobro reportado y comisión no anulada', () => {
  const html = htmlVentasComisiones([
    operacion,
    { ...operacion, sub_orden_id: 35, total_operacion: '232', importe: '20', estado: 'anulada' },
    { ...operacion, sub_orden_id: 36, total_operacion: '58', importe: null, estado: 'sin_tarifa' },
    { ...operacion, sub_orden_id: 37, total_operacion: '11.60', importe: '1', estado: 'liquidada' },
  ], [{ sub_orden_id: '34', cobro_reportado: true }, { sub_orden_id: 35, cobro_reportado: false }, { sub_orden_id: 37, cobro_reportado: true }]);
  assert.ok(html.includes(`Ventas entregadas (IVA incl.): <strong>${formatearMXN(417.6)}</strong>`));
  assert.ok(html.includes(`Cobro reportado por el negocio: <strong>${formatearMXN(127.6)}</strong>`));
  assert.ok(html.includes(`Comisión AutoTech devengada: <strong>${formatearMXN(11)}</strong>`));
  for (const texto of [fechaLegible(operacion.fecha_operacion), 'Pedido #12 · parte 34', formatearMXN(100), 'Devengada', 'Anulada', 'Liquidada', '<td data-label="Cobro reportado">Sí</td>', '<td data-label="Cobro reportado">No</td>', '<td data-label="Cobro reportado">—</td>']) assert.ok(html.includes(texto), texto);
  assert.match(html, /AutoTech no cobra en línea: el cliente paga directamente al negocio\. La comisión solo se cobra si existe una tarifa vigente autorizada\./);
});

test('ventas: sin tarifa o importe nulo no anuncia una comisión; cero sí es un importe', () => {
  for (const fila of [{ ...operacion, estado: 'sin_tarifa' }, { ...operacion, importe: null }]) {
    assert.match(htmlVentasComisiones([fila]), /<td[^>]*>Sin tarifa vigente: no se cobra<\/td>/);
  }
  const html = htmlVentasComisiones([{ ...operacion, importe: 0, estado: 'facturada' }]);
  assert.ok(html.includes(`<td data-label="Comisión AutoTech">${formatearMXN(0)} · Facturada</td>`));
  assert.doesNotMatch(html, /Sin tarifa vigente/);
});

test('ventas: vacío o campos nulos no inventan cobros, tarifas ni montos', () => {
  for (const html of [htmlVentasComisiones(), htmlVentasComisiones(null, null)]) {
    assert.match(html, /No hay ventas ni comisiones para esta refaccionaria/);
    assert.equal(html.split(`<strong>${formatearMXN(0)}</strong>`).length - 1, 3);
    assert.doesNotMatch(html, /<table/);
  }
  const html = htmlVentasComisiones([{ ...operacion, total_operacion: null, base_calculo: null, importe: null }], [{ sub_orden_id: 34, cobro_reportado: null }]);
  assert.match(html, /<td[^>]*>—<\/td>\s*<td[^>]*>—<\/td>\s*<td[^>]*>—<\/td>/);
  assert.equal(html.split(`<strong>${formatearMXN(0)}</strong>`).length - 1, 3);
});

test('ventas: escapa ids y estados, normaliza fechas e importes maliciosos sin insertar HTML', () => {
  const ataque = `<img src=x onerror="alert('x')">`;
  const html = htmlVentasComisiones([{ ...operacion, pedido_id: ataque, sub_orden_id: ataque, estado: ataque, fecha_operacion: ataque, base_calculo: ataque, total_operacion: ataque }]);
  assert.doesNotMatch(html, /<img|onerror="|<script/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(&#39;x&#39;\)&quot;&gt;/);
  assert.match(html, /<td[^>]*>—<\/td>/);
  assert.doesNotMatch(html, /NaN|Infinity/);
});

const fuenteVentas = navegador.slice(navegador.indexOf('export async function cargarVentasComisionesERP()'), navegador.indexOf('export async function cambiarEstadoSubordenERP')).replace(/^export /gm, '');
function arnesVentas({ negocio = 7, usuario = { id: 'u' }, rol = 'admin_refaccionaria', consultar = async () => ({ data: [operacion] }), bandeja = async () => ({ data: [{ sub_orden_id: 34, cobro_reportado: true }] }) } = {}) {
  const llamadas = [], avisos = [];
  const lista = { innerHTML: '', textContent: '' };
  const contexto = {
    currentUser: usuario, currentRole: rol, negocioActivo: negocio, consultaVentasERP: 0,
    requerirNegocioERP: () => contexto.negocioActivo,
    document: { getElementById: id => id === 'erp-ventas-lista' ? lista : null },
    htmlVentasComisiones, showToast: (...args) => avisos.push(args),
    supabaseClient: {
      from(tabla) {
        llamadas.push(['from', tabla]);
        return { select(campos) { llamadas.push(['select', campos]); return this; },
          eq(campo, valor) { llamadas.push(['eq', campo, valor]); return this; },
          order(campo, opciones) { llamadas.push(['order', campo, opciones.ascending]); return this; },
          limit(limite) { llamadas.push(['limit', limite]); return consultar(); },
        };
      },
      rpc(nombre, parametros) { llamadas.push(['rpc', nombre, parametros.p_refaccionaria_id, parametros.p_limite]); return bandeja(); },
    },
  };
  runInNewContext(fuenteVentas, contexto);
  return { contexto, llamadas, avisos, lista, cargar: contexto.cargarVentasComisionesERP };
}

test('ventas ERP: consulta solo lectura del negocio, 100 operaciones y cobros de la bandeja', async () => {
  for (const rol of ['admin_refaccionaria', 'empleado_refaccionaria', 'superadmin']) {
    const a = arnesVentas({ rol });
    await a.cargar();
    assert.deepEqual(a.llamadas, [
      ['from', 'comisiones_ledger'],
      ['select', 'id,linea,estado,base_calculo,iva_operacion,total_operacion,importe,tasa,pedido_id,sub_orden_id,fecha_operacion,refaccionaria_id'],
      ['eq', 'refaccionaria_id', 7], ['order', 'fecha_operacion', false], ['limit', 100],
      ['rpc', 'negocio_bandeja_pedidos', 7, 200],
    ]);
    assert.match(a.lista.innerHTML, /Pedido #12 · parte 34/);
  }
  for (const opciones of [{ negocio: null }, { usuario: null }]) {
    const a = arnesVentas(opciones); await a.cargar(); assert.deepEqual(a.llamadas, []);
  }
});

test('ventas ERP: ignora respuestas y errores atrasados tras cambiar negocio, usuario o rol', async () => {
  for (const cambio of [{ negocioActivo: 8 }, { currentUser: { id: 'otro' } }, { currentUser: null }, { currentRole: 'cliente' }]) {
    for (const error of [null, { message: 'Respuesta anterior' }]) {
      let resolver;
      const a = arnesVentas({ consultar: () => new Promise(resolve => { resolver = resolve; }) });
      const pendiente = a.cargar();
      Object.assign(a.contexto, cambio);
      resolver({ data: [operacion], error }); await pendiente;
      assert.equal(a.lista.innerHTML, ''); assert.deepEqual(a.avisos, []);
    }
  }
});

test('ventas ERP: la última consulta prevalece y fallar cualquiera de las fuentes muestra error', async () => {
  const resolver = [];
  const a = arnesVentas({ consultar: () => new Promise(resolve => resolver.push(resolve)) });
  const primera = a.cargar(), segunda = a.cargar();
  resolver[1]({ data: [] }); await segunda;
  const html = a.lista.innerHTML;
  resolver[0]({ data: [operacion] }); await primera;
  assert.equal(a.lista.innerHTML, html);
  assert.match(html, /No hay ventas ni comisiones/);
  for (const origen of ['consultar', 'bandeja']) {
    const fallo = arnesVentas({ [origen]: async () => ({ error: { message: 'Sin conexión' } }) });
    await fallo.cargar();
    assert.equal(fallo.lista.innerHTML, '');
    assert.equal(fallo.lista.textContent, 'No se pudieron cargar las ventas y comisiones.');
    assert.deepEqual(fallo.avisos, [['Sin conexión', 'error']]);
  }
});

test('ventas ERP: cambiar de pestaña activa ventas y carga negocios antes de consultar', async () => {
  const fuente = navegador.slice(navegador.indexOf('export async function switchERPTab'), navegador.indexOf('function puedeEditarHorarioERP()')).replace(/^export /gm, '');
  const nodos = new Map(), llamadas = [];
  const contexto = { mostrarPendientesERP: () => false, currentRole: 'empleado_refaccionaria', pestañaActivaERP: 'pedidos',
    console: { log() {}, error: assert.fail },
    document: { getElementById(id) {
      if (!nodos.has(id)) {
        const clases = new Set(id.includes('-btn-') ? ['active'] : []);
        nodos.set(id, { clases, setAttribute() {}, classList: { add: clase => clases.add(clase), remove: clase => clases.delete(clase) } });
      }
      return nodos.get(id);
    } },
    cargarNegociosERP: async () => llamadas.push('negocios'),
    cargarVentasComisionesERP: async () => llamadas.push('ventas'),
  };
  runInNewContext(fuente, contexto);
  await contexto.switchERPTab('ventas');
  assert.deepEqual(llamadas, ['negocios', 'ventas']);
  assert.equal(contexto.pestañaActivaERP, 'ventas');
  assert.equal(nodos.get('erp-tab-ventas').clases.has('hidden'), false);
  assert.equal(nodos.get('erp-tab-btn-ventas').clases.has('active'), true);
  assert.equal(nodos.get('erp-tab-pedidos').clases.has('hidden'), true);
  assert.equal(nodos.get('erp-tab-btn-pedidos').clases.has('active'), false);
});

test('ventas ERP: limpiar el negocio borra resultados e invalida consultas pendientes', async () => {
  let resolver;
  const a = arnesVentas({ consultar: () => new Promise(resolve => { resolver = resolve; }) });
  Object.assign(a.contexto, { consultaImportacion: 0, informeImportacion: null, consultaHorarioERP: 0, consultaPedidosERP: 0, consultaPersonalERP: 0, busquedaPersonalERP: 0, consultaAltasERP: 0, altasERP: [], cargandoAltasERP: false });
  a.contexto.cerrarModalEdicion = () => {};
  const fuente = navegador.slice(navegador.indexOf('function limpiarDatosNegocioERP()'), navegador.indexOf('function mostrarNegocioERP()'));
  runInNewContext(fuente, a.contexto);
  const pendiente = a.cargar();
  a.lista.innerHTML = 'Datos del negocio anterior';
  a.contexto.limpiarDatosNegocioERP();
  assert.equal(a.lista.innerHTML, '');
  resolver({ data: [operacion] }); await pendiente;
  assert.equal(a.lista.innerHTML, '');
});
