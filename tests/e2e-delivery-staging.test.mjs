import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ejecutar } from '../scripts/e2e-delivery-staging.mjs';
const env = { E2E_SUPABASE_ANON_KEY: 'sb_publishable_secreto' };
for (const rol of ['cliente', 'tienda', 'tienda2', 'repartidor']) {
  env[`E2E_${rol.toUpperCase()}_EMAIL`] = `${rol}@secreto.test`;
  env[`E2E_${rol.toUpperCase()}_PASSWORD`] = 'password-secreto';
}
function simular({ permitir, error = false, existente = false } = {}) {
  const llamadas = []; let aprobado = false, activo = existente, asignada = false, terminada = false, ubicacion = false;
  let vehiculos = existente ? [{ tipo: 'moto', activo: true }] : [];
  let documentos = existente ? ['identificacion', 'licencia'].map((tipo, i) => ({ id: i + 1, tipo, vence_en: '2099-01-01' })) : [];
  const fetch = async (url, opts) => {
    const ruta = new URL(url).pathname.split('/').at(-1), b = opts.body ? JSON.parse(opts.body) : {};
    const rol = opts.headers.Authorization?.replace('Bearer token-', '');
    llamadas.push({ ruta, rol, b });
    const res = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
    if (error) return res({ code: 'token-secreto', message: 'password-secreto 654321 25.686614 -100.316113 8100000000' }, 403);
    if (ruta === 'token') { const r = b.email.split('@')[0]; return res({ access_token: `token-${r}`, user: { id: r } }); }
    const prohibido = (ruta.startsWith('interno_') && rol === 'tienda') || (['negocio_resolver_vinculo_repartidor', 'negocio_solicitar_repartidor', 'cliente_seguimiento_entrega'].includes(ruta) && rol === 'tienda2');
    if (prohibido) return ruta === permitir ? res({}) : res({ code: '42501' }, 403);
    if (ruta === 'repartidor_mi_panel') return res({ perfil: { usuario_id: 'repartidor', estado: aprobado ? 'aprobado' : 'pendiente' }, vehiculos, documentos,
      vinculos: activo ? [{ refaccionaria_id: 1, estado: 'activa' }] : [], oferta: { id: 5, sub_orden_id: 9, repartidor: 'repartidor' }, ganancias: terminada ? 10 : 0 });
    if (ruta === 'repartidor_guardar_vehiculo') vehiculos = [{ tipo: 'moto', activo: true }];
    if (ruta === 'repartidor_registrar_documento') documentos.push({ id: documentos.length + 1, tipo: b.p_tipo, vence_en: b.p_vence_en });
    if (ruta === 'interno_revisar_repartidor') aprobado = true;
    if (ruta === 'negocio_resolver_vinculo_repartidor') activo = true;
    if (ruta === 'checkout_cotizar') {
      assert.deepEqual(b.p_solicitud, { partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'punto_mapa', lat: 25.686614, lng: -100.316113 } }], servicios: [] });
      return res({ resumen: { total: 100 } });
    }
    if (ruta === 'checkout_crear_pedido') { assert.equal(b.p_solicitud.total_esperado, 100); assert.match(b.p_solicitud.clave_idempotencia, /^[\da-f-]{36}$/); return res({ pedido_id: 8 }); }
    if (ruta === 'negocio_bandeja_pedidos') return res([{ pedido_id: 8, sub_orden_id: 9, refaccionaria_id: 1, modalidad_entrega: 'envio_directo', items: [{ producto_id: 1, cantidad: 1 }], entrega: asignada ? { id: 6 } : null, estado_sub_orden: terminada ? 'Entregada' : 'Confirmada' }]);
    if (ruta === 'repartidor_aceptar_oferta') { asignada = true; return res(6); }
    if (['entregas', 'ofertas_entrega', 'repartidores'].includes(ruta)) return res(rol === 'repartidor' ? [{ id: 6, usuario_id: 'repartidor', repartidor: 'repartidor' }] : []);
    if (ruta === 'cliente_seguimiento_entrega') return res({ estado: 'recogida', ultima_lat: ubicacion ? 25.686614 : null, ultima_lng: ubicacion ? -100.316113 : null, ultima_en: 'ahora' });
    if (ruta === 'repartidor_reportar_ubicacion') { if (b.p_precision_m === 5000) return res({ code: '22023' }, 400); ubicacion = true; return res(true); }
    if (ruta === 'cliente_codigo_entrega') { assert.equal(b.p_regenerar, false); return res('654321'); }
    if (ruta === 'repartidor_confirmar_entrega') { if (b.p_codigo !== '654321') return res({ ok: false, intentos_restantes: 4 }); terminada = true; return res({ ok: true }); }
    assert.ok(['repartidor_registrarse', 'repartidor_guardar_vehiculo', 'repartidor_registrar_documento', 'interno_revisar_documento_repartidor', 'interno_revisar_repartidor', 'repartidor_solicitar_vinculo', 'negocio_resolver_vinculo_repartidor', 'repartidor_disponibilidad', 'negocio_cambiar_estado_suborden', 'negocio_solicitar_repartidor', 'repartidor_confirmar_recogida'].includes(ruta));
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
  for (const opts of [{}, { existente: true }, { error: true }]) {
    const r = await correr(opts); assert.equal(r.codigo, opts.error ? 1 : 0);
    for (const secreto of [...Object.values(env), '654321', '000000', '25.686614', '-100.316113', '8100000000', 'token-cliente', 'token-tienda', 'token-repartidor']) assert.ok(!r.texto.includes(secreto));
    if (!opts.error) {
      assert.match(r.texto, /8\/8 verificaciones OK/);
      assert.deepEqual(r.llamadas.at(-1).b, { p_disponible: false });
      if (opts.existente) assert.equal(r.llamadas.filter(c => ['repartidor_guardar_vehiculo', 'repartidor_registrar_documento', 'negocio_resolver_vinculo_repartidor'].includes(c.ruta) && c.rol === 'repartidor').length, 0);
    }
  }
});
test('cada RPC que exige 42501 falla ante un 200 y detiene dependencias', async () => {
  for (const [permitir, paso] of [['interno_revisar_documento_repartidor', 2], ['interno_revisar_repartidor', 2], ['negocio_resolver_vinculo_repartidor', 3], ['negocio_solicitar_repartidor', 5], ['cliente_seguimiento_entrega', 6]]) {
    const r = await correr({ permitir }); assert.equal(r.codigo, 1); assert.match(r.texto, new RegExp(`FALLA ${paso}:`));
    assert.ok(!r.texto.includes(`PASA ${paso + 1}:`));
    assert.deepEqual(r.llamadas.at(-1).b, { p_disponible: false });
  }
});
