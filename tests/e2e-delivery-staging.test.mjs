import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ejecutar } from '../scripts/e2e-delivery-staging.mjs';
const env = { E2E_SUPABASE_ANON_KEY: 'sb_publishable_secreto', E2E_SERVICE_ROLE_KEY: 'sb_secret_servicio' };
function simular({ permitir, error = false, existente = false, doble = false, storage200 = false, permisosExtra = false, errorStorage = false, falloPreparacion = false, falloLimpieza = false, senal, pagoV1 = false, aceptaDoble = false, errorAsignacion = false, revisorLeeStorage = false, documentoAjeno = false, suspensionIneficaz = false, revocacionIneficaz = false } = {}) {
  const llamadas = []; let aprobado = false, activo = existente, asignada = false, terminada = false, ubicacion = false;
  let recogida = false, disponible = false, liquidacion, suspendido = false;
  let documentoTam = 0, clienteRevocado = false;
  let vehiculos = existente ? [{ tipo: 'moto', activo: true }] : [];
  let documentos = existente ? ['identificacion', 'licencia'].map((tipo, i) => ({ id: i + 1, tipo, vence_en: '2099-01-01' })) : [];
  const fetch = async (url, opts) => {
    const ruta = new URL(url).pathname.split('/').at(-1), b = opts.body && opts.headers['Content-Type'] !== 'application/pdf' ? JSON.parse(opts.body) : {};
    const rol = opts.headers.Authorization?.replace('Bearer token-', '');
    llamadas.push({ ruta, rol, b });
    const res = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
    llamadas.at(-1).auth = opts.headers.Authorization;
    llamadas.at(-1).apikey = opts.headers.apikey;
    llamadas.at(-1).metodo = opts.method;
    const path = new URL(url).pathname;
    if (opts.headers.apikey === env.E2E_SERVICE_ROLE_KEY) {
      if (path === '/rest/v1/refaccionarias') return res([1, 2].map(id => ({ id, nombre_comercial: 'DEMO · Negocio Staging' })));
      if (path === '/auth/v1/admin/users') { const r = b.email.split('-')[2]; return res({ id: r }); }
      if (falloPreparacion && path === '/rest/v1/profiles' && opts.method === 'POST') throw Error('secreto');
      // service_role ya no toca tablas de Delivery ni revierte roles: solo prepara identidades y las bloquea en Auth.
      assert.ok(['/rest/v1/profiles', '/rest/v1/personal_refaccionaria', '/rest/v1/auditoria_administrativa'].includes(path) && opts.method === 'POST' || path.startsWith('/auth/v1/admin/users/') && opts.method === 'PUT');
      return res(null);
    }
    if (senal && ruta === 'admin_otorgar_permiso_interno') senal.emit('SIGINT');
    if (error) return res({ code: 'token-secreto', message: 'password-secreto 654321 25.686614 -100.316113 8100000000' }, 403);
    if (ruta === 'logout') { assert.equal(opts.headers.apikey, env.E2E_SUPABASE_ANON_KEY); assert.match(url, /scope=global$/); if (rol === 'cliente' && !revocacionIneficaz) clienteRevocado = true; return { ok: true, status: 204, json: async () => null }; }
    if (clienteRevocado && rol === 'cliente') return res({ code: '42501' }, 403);
    if (new URL(url).pathname === '/functions/v1/documento-repartidor') {
      llamadas.at(-1).funcion = true;
      assert.equal(opts.headers.apikey, env.E2E_SUPABASE_ANON_KEY); assert.equal(b.motivo, 'revision_documental');
      if (rol !== 'operador' && !(documentoAjeno && rol === 'tienda2')) return res({ error: 'Acceso denegado' }, 403);
      const cuerpo = Buffer.from('%PDF-1.4 contenido-secreto'.padEnd(documentoTam, ' '));
      return { ok: true, status: 200, headers: new Headers({ 'cache-control': 'no-store, private, max-age=0' }), arrayBuffer: async () => cuerpo.buffer.slice(cuerpo.byteOffset, cuerpo.byteOffset + cuerpo.length) };
    }
    if (ruta === 'pedidos') return res([{ id: 8 }]);
    if (ruta === 'delivery_documentos_accesos') return res(rol === 'operador' ? [{ actor: 'operador', motivo: 'revision_documental' }] : []);
    if (ruta === 'admin_suspender_cuenta') { assert.equal(rol, 'admin'); assert.equal(b.p_usuario, 'repartidor'); suspendido = !suspensionIneficaz; return res(null); }
    if (suspendido && rol === 'repartidor') return res({ code: '42501' }, 403);
    if (ruta === 'token') { const r = b.email.split('-')[2]; return res({ access_token: `token-${r}`, user: { id: r } }); }
    if (new URL(url).pathname.startsWith('/storage/v1/')) {
      llamadas.at(-1).storage = new URL(url).pathname;
      const path = new URL(url).pathname;
      assert.equal(opts.headers.apikey, env.E2E_SUPABASE_ANON_KEY);
      assert.ok(['repartidor', 'tienda2', 'operador'].includes(rol));
      assert.match(path, /^\/storage\/v1\/object\/(?:sign\/|authenticated\/)?repartidor-documentos\//);
      if (errorStorage) return res({ message: `${path} token-secreto 654321 25.686614 -100.316113` }, 403);
      if (storage200) return res({ signedURL: '/ruta-secreta' });
      if (suspendido && rol === 'repartidor') return res({ code: '42501' }, 403);
      const denegada = (rol === 'tienda2' || (rol === 'operador' && !revisorLeeStorage)) || path.includes('/cliente/') || path.endsWith('.exe');
      if (opts.method === 'POST' && opts.headers['Content-Type'] === 'application/pdf') {
        assert.ok(Buffer.isBuffer(opts.body) && opts.body.length < 2048);
        if (!documentoTam) documentoTam = opts.body.length;
        assert.match(opts.body.toString(), /^%PDF-1.4/); assert.match(opts.body.toString(), /startxref/);
      }
      return denegada ? res({ code: '42501' }, 403) : res(path.includes('/sign/') ? { signedURL: '/ruta-secreta?token=token-secreto' } : {});
    }
    if (ruta === 'admin_otorgar_permiso_interno') {
      if (rol === 'admin') { assert.equal(b.p_usuario_id, 'operador'); assert.ok(['revisar_repartidores', 'supervisor_operaciones'].includes(b.p_permiso)); }
      return rol === 'admin' ? res(null) : ruta === permitir ? res({}) : res({ code: '42501' }, 403);
    }
    if (ruta === 'mis_permisos_internos') return res({ superadmin: false, permisos: ['revisar_repartidores', 'supervisor_operaciones', ...(permisosExtra ? ['disputas'] : [])] });
    if (ruta === 'interno_generar_liquidaciones') {
      liquidacion = { id: 7, repartidor: 'repartidor', creada_por: 'admin', estado: 'borrador' }; return res([7]);
    }
    if (ruta === 'interno_listar_liquidaciones' && rol !== 'tienda') return res([liquidacion]);
    if (ruta === 'interno_aprobar_liquidacion') {
      if (rol === 'admin') return ruta === permitir ? res(null) : res({ code: '42501' }, 403);
      liquidacion.estado = 'aprobada'; liquidacion.aprobada_por = doble ? 'admin' : 'operador'; return res(null);
    }
    if (ruta === 'interno_marcar_liquidacion_pagada') {
      assert.equal(b.p_referencia, 'E2E-SIN-PAGO'); liquidacion.estado = 'pagada'; liquidacion.referencia_pago = b.p_referencia; return res(null);
    }
    if (ruta === 'delivery_liquidaciones') return res([]);
    const prohibido = (ruta.startsWith('interno_') && rol === 'tienda') || (['negocio_resolver_vinculo_repartidor', 'negocio_solicitar_repartidor', 'cliente_seguimiento_entrega'].includes(ruta) && rol === 'tienda2') || (ruta === 'negocio_solicitar_repartidor' && rol === 'cliente');
    if (prohibido) return ruta === permitir ? res({}) : res({ code: '42501' }, 403);
    if (ruta === 'repartidor_mi_panel') return res({ liquidaciones: liquidacion ? [liquidacion] : [], historial: terminada ? [{ id: 6, ganancia_registrada_en: 'ahora' }] : [], perfil: { disponible, usuario_id: 'repartidor', estado: aprobado ? 'aprobado' : 'pendiente' }, vehiculos, documentos,
      vinculos: activo ? [{ refaccionaria_id: 1, estado: 'activa' }] : [], oferta: asignada ? null : { id: 5, sub_orden_id: 9, repartidor: 'repartidor', tarifa_id: 11, pago_repartidor: 41.25 }, ganancias: terminada ? 10 : 0 });
    if (ruta === 'repartidor_guardar_vehiculo') vehiculos = [{ tipo: 'moto', activo: true }];
    if (ruta === 'repartidor_disponibilidad') disponible = b.p_disponible;
    if (ruta === 'repartidor_confirmar_recogida') recogida = true;
    if (ruta === 'repartidor_adjuntar_documento') documentos.push({ id: documentos.length + 1, tipo: b.p_tipo, vence_en: b.p_vence_en });
    if (ruta === 'interno_revisar_repartidor') aprobado = true;
    if (ruta === 'negocio_resolver_vinculo_repartidor') activo = true;
    if (ruta === 'checkout_cotizar') {
      assert.deepEqual(b.p_solicitud, { partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'punto_mapa', lat: 25.686614, lng: -100.316113 } }], servicios: [] });
      return res({ resumen: { total: 100 } });
    }
    if (ruta === 'checkout_crear_pedido') { assert.equal(b.p_solicitud.total_esperado, 100); assert.match(b.p_solicitud.clave_idempotencia, /^[\da-f-]{36}$/); return res({ pedido_id: 8 }); }
    if (ruta === 'negocio_guardar_tarifa_delivery') { assert.deepEqual([b.p_base, b.p_por_km, b.p_minimo, b.p_porcentaje], [40, 5, 40, 75]); return res(11); }
    if (errorAsignacion && ruta === 'negocio_solicitar_repartidor') return res({ code: 'P0001', message: 'secreto 8100000000' }, 400);
    // Distancia 3 km: max(40, 40 + 5 × 3) × 75 % = 41.25; con la regla de v1 (costo_envio × 75 %) serían 60.
    if (ruta === 'negocio_bandeja_pedidos') return res([{ pedido_id: 8, sub_orden_id: 9, refaccionaria_id: 1, modalidad_entrega: 'envio_directo', items: [{ producto_id: 1, cantidad: 1 }], entrega: asignada ? { id: 6 } : null, costo_envio: 80, distancia_km: 3, estado_sub_orden: terminada ? 'Entregada' : recogida ? 'En ruta' : 'Confirmada' }]);
    if (ruta === 'repartidor_aceptar_oferta') { if (asignada && !aceptaDoble) return res({ code: '22023' }, 400); asignada = true; return res(6); }
    if (['entregas', 'ofertas_entrega', 'repartidores'].includes(ruta)) return res(rol === 'repartidor' ? [{ id: ruta === 'ofertas_entrega' ? 5 : 6, estado: asignada ? 'aceptada' : 'ofrecida', pago_repartidor: pagoV1 ? 60 : 41.25, tarifa_id: 11, usuario_id: 'repartidor', repartidor: 'repartidor' }] : []);
    if (ruta === 'cliente_seguimiento_entrega') return res({ estado: 'recogida', ultima_lat: ubicacion ? 25.686614 : null, ultima_lng: ubicacion ? -100.316113 : null, ultima_en: 'ahora' });
    if (ruta === 'repartidor_reportar_ubicacion') { if (b.p_precision_m === 5000) return res({ code: '22023' }, 400); ubicacion = true; return res(true); }
    if (ruta === 'cliente_codigo_entrega') { assert.equal(b.p_regenerar, false); return res('654321'); }
    if (ruta === 'repartidor_confirmar_entrega') { if (b.p_codigo !== '654321') return res({ ok: false, intentos_restantes: 4 }); terminada = true; return res({ ok: true }); }
    assert.ok(['repartidor_registrarse', 'repartidor_guardar_vehiculo', 'repartidor_adjuntar_documento', 'negocio_guardar_tarifa_delivery', 'interno_revisar_documento_repartidor', 'interno_revisar_repartidor', 'repartidor_solicitar_vinculo', 'negocio_resolver_vinculo_repartidor', 'repartidor_disponibilidad', 'negocio_cambiar_estado_suborden', 'negocio_solicitar_repartidor', 'repartidor_confirmar_recogida'].includes(ruta));
    return res(null);
  };
  return { fetch, llamadas };
}
async function correr(opts) {
  const mock = simular(opts), salida = [];
  let limpiezasBD = 0;
  const limpiarBD = async () => { limpiezasBD++; if (opts?.falloLimpieza) throw Error('secreto'); return true; };
  const codigo = await ejecutar({ env, fetch: mock.fetch, salida: s => salida.push(s), comprobarInterruptor: async () => true, limpiarBD, ...(opts?.senal ? { señales: opts.senal } : {}) });
  return { codigo, texto: salida.join('\n'), llamadas: mock.llamadas, limpiezasBD };
}
test('rechaza producción y claves inválidas sin fetch', async () => {
  for (const extra of [{ E2E_SUPABASE_URL: 'https://uiizllxjrsstefjesmny.supabase.co' }, { E2E_SUPABASE_ANON_KEY: 'invalida' }, ...['anon', 'service_role'].flatMap(role => ['otro', 'xoucakowjzuqaybawgoy'].filter(ref => role !== 'service_role' || ref !== 'xoucakowjzuqaybawgoy').map(ref => ({ E2E_SERVICE_ROLE_KEY: `e30.${Buffer.from(JSON.stringify({ ref, role })).toString('base64url')}.firma` })))]) {
    let llamadas = 0;
    assert.equal(await ejecutar({ env: { ...env, ...extra }, fetch: async () => { llamadas++; }, salida() {} }), 2);
    assert.equal(llamadas, 0);
  }
});
test('flujo completo, reutilización y salida sin datos sensibles aun ante errores', async () => {
  for (const opts of [{}, { existente: true }, { error: true }, { errorStorage: true }]) {
    const r = await correr(opts); assert.equal(r.codigo, opts.error || opts.errorStorage ? 1 : 0);
    for (const secreto of [...Object.values(env), ...r.llamadas.flatMap(c => [c.b.email, c.b.password, c.b.p_ruta].filter(Boolean)), '654321', '000000', '25.686614', '-100.316113', '8100000000', 'token-cliente', 'token-tienda', 'token-repartidor', 'token-admin', 'token-operador', 'ruta-secreta', 'repartidor-documentos/', '/storage/v1/']) assert.ok(!r.texto.includes(secreto));
    if (!opts.error && !opts.errorStorage) {
      assert.match(r.texto, /10\/10 verificaciones OK/);
      assert.ok(r.llamadas.some(c => c.ruta === 'repartidor_disponibilidad' && c.b.p_disponible === false));
      if (opts.existente) assert.equal(r.llamadas.filter(c => ['repartidor_guardar_vehiculo', 'repartidor_registrar_documento', 'negocio_resolver_vinculo_repartidor'].includes(c.ruta) && c.rol === 'repartidor').length, 0);
    }
  }
});
test('cada RPC que exige 42501 falla ante un 200 y detiene dependencias', async () => {
  for (const [permitir, paso] of [['admin_otorgar_permiso_interno', 1], ['interno_revisar_documento_repartidor', 3], ['interno_revisar_repartidor', 3], ['negocio_resolver_vinculo_repartidor', 4], ['negocio_solicitar_repartidor', 6], ['cliente_seguimiento_entrega', 7], ['interno_aprobar_liquidacion', 9], ['interno_listar_liquidaciones', 9]]) {
    const r = await correr({ permitir }); assert.equal(r.codigo, 1); assert.match(r.texto, new RegExp(`FALLA ${paso}:`));
    assert.ok(!r.texto.includes(`PASA ${paso + 1}:`));
    assert.equal(r.limpiezasBD, 1);
  }
});

test('doble control verifica también quién aprobó antes de marcar pagada', async () => {
  const r = await correr({ doble: true });
  assert.equal(r.codigo, 1); assert.match(r.texto, /FALLA 9:/);
  assert.ok(!r.llamadas.some(c => c.ruta === 'interno_marcar_liquidacion_pagada'));
});

test('Storage debe rechazar accesos indebidos y permisos deben ser exactamente dos', async () => {
  for (const [opts, paso] of [[{ storage200: true }, 2], [{ permisosExtra: true }, 1]]) {
    const r = await correr(opts);
    assert.equal(r.codigo, 1); assert.match(r.texto, new RegExp(`FALLA ${paso}:`));
    assert.ok(!r.llamadas.some(c => c.ruta === 'checkout_crear_pedido'));
  }
});

function comprobarLimpieza(r) {
  const creados = r.llamadas.filter(c => c.ruta === 'users' && c.metodo === 'POST');
  for (const c of creados) {
    const rol = c.b.email.split('-')[2];
    assert.ok(r.llamadas.some(x => x.ruta === rol && x.metodo === 'PUT' && x.b.ban_duration === '876000h'));
  }
  // Toda sesión abierta se cierra globalmente antes del bloqueo; la limpieza SQL corre una vez, aun sin identidades.
  const sesiones = r.llamadas.filter(c => c.ruta === 'token').length;
  assert.equal(new Set(r.llamadas.filter(c => c.ruta === 'logout').map(c => c.rol)).size, sesiones);
  assert.equal(r.limpiezasBD, 1);
  assert.ok(!r.llamadas.some(c => c.metodo === 'PATCH'));
}
test('credenciales de servicio quedan fuera de verificaciones y salida', async () => {
  const r = await correr({});
  assert.equal(r.codigo, 0); comprobarLimpieza(r);
  for (const c of r.llamadas) {
    if (c.ruta === 'token' || c.storage || c.ruta.startsWith('interno_') || c.ruta.startsWith('checkout_') || c.ruta === 'admin_otorgar_permiso_interno') {
      assert.equal(c.apikey, env.E2E_SUPABASE_ANON_KEY);
      assert.ok(!c.auth?.includes(env.E2E_SERVICE_ROLE_KEY));
    }
    for (const campo of ['password', 'email', 'p_codigo', 'p_ruta']) if (c.b[campo]) assert.ok(!r.texto.includes(c.b[campo]));
  }
});
test('finally limpia errores de verificación, preparación parcial y SIGINT', async () => {
  const { EventEmitter } = await import('node:events');
  for (const opts of [{ errorStorage: true }, { falloPreparacion: true }, { senal: new EventEmitter() }]) {
    const r = await correr(opts); assert.notEqual(r.codigo, 0); comprobarLimpieza(r); assert.match(r.texto, /LIMPIEZA OK/);
    if (opts.senal) { assert.equal(r.codigo, 130); assert.equal(opts.senal.listenerCount('SIGINT'), 0); }
  }
});
test('fallos de limpieza se informan y no impiden bloquear las cuentas restantes', async () => {
  const r = await correr({ falloLimpieza: true });
  assert.equal(r.codigo, 1); assert.match(r.texto, /FALLA limpieza: base de datos/); assert.doesNotMatch(r.texto, /LIMPIEZA OK|secreto/);
  assert.equal(r.llamadas.filter(c => c.metodo === 'PUT').length, 6);
  assert.equal(new Set(r.llamadas.filter(c => c.ruta === 'logout').map(c => c.rol)).size, 6);
});
test('paso 6: el pago se valida con la tarifa del negocio, no con la regla de v1', async () => {
  const bien = await correr({});
  assert.equal(bien.codigo, 0);
  const r = await correr({ pagoV1: true });
  assert.equal(r.codigo, 1);
  assert.match(r.texto, /FALLA 6: asignación — pago_repartidor según la tarifa del negocio/);
  assert.ok(!r.texto.includes('PASA 6:')); comprobarLimpieza(r);
});
test('paso 6: una aceptación duplicada exitosa hace fallar la verificación', async () => {
  const r = await correr({ aceptaDoble: true });
  assert.equal(r.codigo, 1); assert.match(r.texto, /FALLA 6: asignación — aceptación duplicada rechazada/);
});
test('diagnóstico: denegaciones esperadas no se imprimen y el error inesperado se identifica sin datos', async () => {
  const ok = await correr({});
  assert.doesNotMatch(ok.texto, /HTTP \d{3}/);
  const r = await correr({ errorAsignacion: true });
  assert.equal(r.codigo, 1);
  assert.match(r.texto, /FALLA 6: asignación — respuesta no exitosa\n  última respuesta no exitosa: tienda rpc\/negocio_solicitar_repartidor HTTP 400 código P0001/);
  assert.doesNotMatch(r.texto, /secreto|8100000000/);
});
test('preflight no crea identidades si falta migración o interruptor, sin leer Delivery por REST', async () => {
  for (const comprobar of [async () => false, async () => { throw Error('sin psql'); }]) {
    const llamadas = []; let limpiezas = 0;
    const codigo = await ejecutar({ env, fetch: async (url) => { llamadas.push(url); return { ok: true, json: async () => [] }; }, comprobarInterruptor: comprobar, limpiarBD: async () => { limpiezas++; return true; }, salida() {} });
    assert.equal(codigo, 2); assert.equal(llamadas.length, 0); assert.equal(limpiezas, 0);
  }
});

test('negocios ajenos abortan antes de crear usuarios', async () => {
  let creaciones = 0;
  const codigo = await ejecutar({ env, comprobarInterruptor: async () => true, limpiarBD: async () => true, salida() {}, fetch: async (url) => {
    if (url.includes('/auth/')) creaciones++;
    return { ok: true, json: async () => [{ id: 1, nombre_comercial: 'Negocio real' }, { id: 2, nombre_comercial: 'DEMO · Dos Staging' }] };
  } });
  assert.equal(codigo, 2); assert.equal(creaciones, 0);
});

test('fase 3: el revisor no lee Storage con su JWT y usa la función auditada; otro negocio no obtiene documentos', async () => {
  const ok = await correr({});
  assert.equal(ok.codigo, 0);
  assert.ok(ok.llamadas.some(c => c.funcion && c.rol === 'operador'));
  assert.ok(ok.llamadas.some(c => c.storage?.includes('/sign/') && c.rol === 'operador'));
  assert.doesNotMatch(ok.texto, /contenido-secreto/);
  for (const [opts, paso] of [[{ revisorLeeStorage: true }, 2], [{ documentoAjeno: true }, 2]]) {
    const r = await correr(opts); assert.equal(r.codigo, 1); assert.match(r.texto, new RegExp(`FALLA ${paso}:`));
  }
});
test('fase 3: una suspensión que no invalida el token previo hace fallar la verificación 10', async () => {
  const r = await correr({ suspensionIneficaz: true });
  assert.equal(r.codigo, 1); assert.match(r.texto, /FALLA 10: limpieza segura y suspensión efectiva/);
});
test('revocación: un token previo al cierre de sesión global deja de servir en REST y documentos', async () => {
  const r = await correr({ revocacionIneficaz: true });
  assert.equal(r.codigo, 1); assert.match(r.texto, /FALLA 10: .* — token previo rechazado tras cerrar sesión/);
  const ok = await correr({}); assert.equal(ok.codigo, 0);
});
