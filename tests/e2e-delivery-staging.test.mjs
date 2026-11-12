import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ejecutar } from '../scripts/e2e-delivery-staging.mjs';
const env = { E2E_SUPABASE_ANON_KEY: 'sb_publishable_secreto' };
for (const rol of ['cliente', 'tienda', 'tienda2', 'repartidor', 'admin', 'operador']) {
  env[`E2E_${rol.toUpperCase()}_EMAIL`] = `${rol}@secreto.test`;
  env[`E2E_${rol.toUpperCase()}_PASSWORD`] = 'password-secreto';
}
function simular({ permitir, error = false, existente = false, doble = false, storage200 = false, permisosExtra = false, errorStorage = false } = {}) {
  const llamadas = []; let aprobado = false, activo = existente, asignada = false, terminada = false, ubicacion = false;
  let recogida = false, disponible = false, liquidacion;
  let vehiculos = existente ? [{ tipo: 'moto', activo: true }] : [];
  let documentos = existente ? ['identificacion', 'licencia'].map((tipo, i) => ({ id: i + 1, tipo, vence_en: '2099-01-01' })) : [];
  const fetch = async (url, opts) => {
    const ruta = new URL(url).pathname.split('/').at(-1), b = opts.body && opts.headers['Content-Type'] !== 'application/pdf' ? JSON.parse(opts.body) : {};
    const rol = opts.headers.Authorization?.replace('Bearer token-', '');
    llamadas.push({ ruta, rol, b });
    const res = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
    if (error) return res({ code: 'token-secreto', message: 'password-secreto 654321 25.686614 -100.316113 8100000000' }, 403);
    if (ruta === 'token') { const r = b.email.split('@')[0]; return res({ access_token: `token-${r}`, user: { id: r } }); }
    if (new URL(url).pathname.startsWith('/storage/v1/')) {
      llamadas.at(-1).storage = new URL(url).pathname;
      const path = new URL(url).pathname;
      assert.equal(opts.headers.apikey, env.E2E_SUPABASE_ANON_KEY);
      assert.ok(['repartidor', 'tienda2', 'operador'].includes(rol));
      assert.match(path, /^\/storage\/v1\/object\/(?:sign\/|authenticated\/)?repartidor-documentos\//);
      if (errorStorage) return res({ message: `${path} token-secreto 654321 25.686614 -100.316113` }, 403);
      if (storage200) return res({ signedURL: '/ruta-secreta' });
      const denegada = rol === 'tienda2' || path.includes('/cliente/') || path.endsWith('.exe');
      if (opts.method === 'POST' && opts.headers['Content-Type'] === 'application/pdf') {
        assert.ok(Buffer.isBuffer(opts.body) && opts.body.length < 2048);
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
    const prohibido = (ruta.startsWith('interno_') && rol === 'tienda') || (['negocio_resolver_vinculo_repartidor', 'negocio_solicitar_repartidor', 'cliente_seguimiento_entrega'].includes(ruta) && rol === 'tienda2');
    if (prohibido) return ruta === permitir ? res({}) : res({ code: '42501' }, 403);
    if (ruta === 'repartidor_mi_panel') return res({ liquidaciones: liquidacion ? [liquidacion] : [], historial: terminada ? [{ id: 6, ganancia_registrada_en: 'ahora' }] : [], perfil: { disponible, usuario_id: 'repartidor', estado: aprobado ? 'aprobado' : 'pendiente' }, vehiculos, documentos,
      vinculos: activo ? [{ refaccionaria_id: 1, estado: 'activa' }] : [], oferta: { id: 5, sub_orden_id: 9, repartidor: 'repartidor' }, ganancias: terminada ? 10 : 0 });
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
    if (ruta === 'negocio_bandeja_pedidos') return res([{ pedido_id: 8, sub_orden_id: 9, refaccionaria_id: 1, modalidad_entrega: 'envio_directo', items: [{ producto_id: 1, cantidad: 1 }], entrega: asignada ? { id: 6 } : null, costo_envio: 40, estado_sub_orden: terminada ? 'Entregada' : recogida ? 'En ruta' : 'Confirmada' }]);
    if (ruta === 'repartidor_aceptar_oferta') { asignada = true; return res(6); }
    if (['entregas', 'ofertas_entrega', 'repartidores'].includes(ruta)) return res(rol === 'repartidor' ? [{ id: 6, pago_repartidor: 30, usuario_id: 'repartidor', repartidor: 'repartidor' }] : []);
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
  const codigo = await ejecutar({ env, fetch: mock.fetch, salida: s => salida.push(s) });
  return { codigo, texto: salida.join('\n'), llamadas: mock.llamadas };
}
test('rechaza producción y claves inválidas sin fetch', async () => {
  for (const extra of [{ E2E_SUPABASE_URL: 'https://uiizllxjrsstefjesmny.supabase.co' }, { E2E_SUPABASE_ANON_KEY: 'invalida' }]) {
    let llamadas = 0;
    assert.equal(await ejecutar({ env: { ...env, ...extra }, fetch: async () => { llamadas++; }, salida() {} }), 2);
    assert.equal(llamadas, 0);
  }
});
test('flujo completo, reutilización y salida sin datos sensibles aun ante errores', async () => {
  for (const opts of [{}, { existente: true }, { error: true }, { errorStorage: true }]) {
    const r = await correr(opts); assert.equal(r.codigo, opts.error || opts.errorStorage ? 1 : 0);
    for (const secreto of [...Object.values(env), '654321', '000000', '25.686614', '-100.316113', '8100000000', 'token-cliente', 'token-tienda', 'token-repartidor', 'token-admin', 'token-operador', 'ruta-secreta', 'repartidor-documentos/', '/storage/v1/']) assert.ok(!r.texto.includes(secreto));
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
    assert.ok(r.llamadas.some(c => c.ruta === 'repartidor_disponibilidad' && c.b.p_disponible === false));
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
