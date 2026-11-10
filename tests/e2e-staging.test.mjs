import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ejecutar } from '../scripts/e2e-staging.mjs';
const jwt = payload => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.firma`;
const env = { E2E_SUPABASE_ANON_KEY: jwt({ ref: 'xoucakowjzuqaybawgoy', role: 'anon' }) };
for (const rol of ['cliente', 'tienda', 'tienda2', 'prestador']) {
  env[`E2E_${rol.toUpperCase()}_EMAIL`] = `${rol}@secreto.test`;
  env[`E2E_${rol.toUpperCase()}_PASSWORD`] = 'contraseña-secreta';
}
function simular({ patch = 0, total = 1265.56, reservado = 1, error = false } = {}) {
  const llamadas = [];
  const fetch = async (ruta, opts) => {
    const u = new URL(ruta); const tabla = u.pathname.split('/').at(-1);
    llamadas.push({ tabla, opts });
    const responder = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
    if (error) return responder({ code: 'contraseña-secreta', message: 'cliente@secreto.test token-cliente 19.432608 -99.133209' }, 403);
    if (tabla === 'token') {
      const rol = JSON.parse(opts.body).email.split('@')[0];
      return responder({ access_token: `token-${rol}`, user: { id: rol } });
    }
    const rol = opts.headers.Authorization.slice('Bearer token-'.length);
    if (tabla === 'negocio_cambiar_estado_suborden') return responder({ code: '42501' }, 403);
    if (opts.method === 'PATCH') return patch === 401 || patch === 403 ? responder({ code: '42501' }, patch) : responder(patch ? [{ id: 2 }] : []);
    if (tabla === 'negocio_bandeja_pedidos') return rol === 'tienda' ? responder([{ sub_orden_id: 2, refaccionaria_id: 1, estado_sub_orden: 'Expirada', destino_lat: 19.432608, destino_lng: -99.133209 }]) : responder({ code: '42501' }, 403);
    if (tabla === 'cliente_mis_solicitudes' || tabla === 'solicitudes_servicio' || tabla === 'ofertas_servicio') return responder([]);
    if (tabla === 'productos') return responder([{ id: 1, refaccionaria_id: 1, stock_actual: 10, stock_reservado: reservado }]);
    if (tabla === 'reservas_stock') return responder(rol === 'tienda' ? [{ producto_id: 1, refaccionaria_id: 1, cantidad: 1, estado: 'activa' }] : []);
    if (rol !== 'cliente') return responder([]);
    if (tabla === 'pedidos') return responder([{ id: 1, user_id: 'cliente', total: 1 }, { id: 2, user_id: 'cliente', total }]);
    if (tabla === 'pedido_items') return responder([{ pedido_id: 1 }, { pedido_id: 2, sub_orden_id: 2, producto_id: 1, sku: 'STG-FRE-001', cantidad: 1, precio_unitario: 650 }]);
    if (tabla === 'sub_ordenes_envio') return responder([{ id: 1, pedido_id: 1 }, { id: 2, pedido_id: 2, refaccionaria_id: 1, tipo_suborden: 'refacciones', costo_envio: 441 }]);
    throw new Error('ruta inesperada');
  };
  return { fetch, llamadas };
}
async function correr(opciones) {
  const salida = []; const mock = simular(opciones);
  const codigo = await ejecutar({ env, fetch: mock.fetch, salida: l => salida.push(l) });
  return { codigo, texto: salida.join('\n'), llamadas: mock.llamadas };
}
test('configuración inválida no llama fetch', async () => {
  for (const extra of [
    { E2E_SUPABASE_URL: 'https://uiizllxjrsstefjesmny.supabase.co' },
    { E2E_SUPABASE_ANON_KEY: jwt({ ref: 'otro', role: 'anon' }) },
    { E2E_SUPABASE_ANON_KEY: jwt({ ref: 'xoucakowjzuqaybawgoy', role: 'service_role' }) },
  ]) {
    let llamadas = 0;
    assert.equal(await ejecutar({ env: { ...env, ...extra }, fetch: () => { llamadas++; }, salida() {} }), 2);
    assert.equal(llamadas, 0);
  }
});
test('éxito y salida sin secretos incluso ante errores', async () => {
  for (const opciones of [{}, { error: true }]) {
    const r = await correr(opciones);
    assert.equal(r.codigo, opciones.error ? 1 : 0);
    for (const secreto of ['contraseña-secreta', ...Object.values(env), 'token-cliente', 'token-tienda', '19.432608', '-99.133209']) assert.ok(!r.texto.includes(secreto));
  }
});
test('PATCH exige cero filas o rechazo de permisos; RPC exige permiso', async () => {
  for (const patch of [0, 401, 403, 1]) {
    const r = await correr({ patch });
    assert.equal(r.codigo, patch === 1 ? 1 : 0);
    assert.match(r.texto, patch === 1 ? /FALLA 2:/ : /PASA 2:/);
    const escritura = r.llamadas.filter(c => c.opts.method === 'PATCH');
    assert.equal(escritura.length, 1);
    assert.equal(escritura[0].opts.headers.Authorization, 'Bearer token-tienda2');
    assert.deepEqual(JSON.parse(escritura[0].opts.body), { estado: 'Expirada' });
  }
});
test('detecta total y reservas inconsistentes', async () => {
  const total = await correr({ total: 1265.55 });
  assert.equal(total.codigo, 1); assert.match(total.texto, /FALLA 4:/);
  const reservas = await correr({ reservado: 2 });
  assert.equal(reservas.codigo, 1); assert.match(reservas.texto, /FALLA 5:/);
});
