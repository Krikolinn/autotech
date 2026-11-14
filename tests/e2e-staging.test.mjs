import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ejecutar } from '../scripts/e2e-staging.mjs';
import { calcularDistanciaKm, calcularTarifaEnvio, kmFacturable } from '../logistics-core.js';

const jwt = payload => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.firma`;
const env = { E2E_SUPABASE_ANON_KEY: jwt({ ref: 'xoucakowjzuqaybawgoy', role: 'anon' }), E2E_SERVICE_ROLE_KEY: 'sb_secret_servicio' };
const SUC = { latitud: 25.6866, longitud: -100.3161 }, PRECIO = 650;
const DEST = [{ lat: 25.70, lng: -100.35 }, { lat: 25.95, lng: -100.05 }];
const esperado = d => { const km = calcularDistanciaKm(SUC.latitud, SUC.longitud, d.lat, d.lng); const envio = calcularTarifaEnvio('envio_directo', km).costo;
  return { km: kmFacturable(km), envio, total: Math.round((PRECIO + envio) * 1.16 * 100) / 100 }; };

function simular({ total = null, envio = null, patch = 0, prestadorVe = false, falloPrep = false, falloLimpieza = false, error = false, senal } = {}) {
  const llamadas = []; let pedidoN = 100;
  const fetch = async (ruta, opts) => {
    const u = new URL(ruta), tabla = u.pathname.split('/').at(-1), b = opts.body ? JSON.parse(opts.body) : {};
    const responder = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
    const auth = opts.headers.Authorization; const rol = auth?.startsWith('Bearer token-') ? auth.slice(13) : auth ? 'servicio' : null;
    llamadas.push({ tabla, metodo: opts.method, rol, b, apikey: opts.headers.apikey, ruta: u.pathname + u.search });
    if (rol === 'servicio') {
      if (u.pathname === '/auth/v1/admin/users') { const r = b.email.split('-')[2]; return responder({ id: r }); }
      if (falloPrep && tabla === 'personal_establecimiento') return responder({ code: 'x' }, 500);
      assert.ok(['/rest/v1/profiles', '/rest/v1/personal_refaccionaria', '/rest/v1/personal_establecimiento', '/rest/v1/auditoria_administrativa'].includes(u.pathname) && opts.method === 'POST' || u.pathname.startsWith('/auth/v1/admin/users/') && opts.method === 'PUT', u.pathname);
      return responder(null);
    }
    if (tabla === 'logout') return responder(null, 204);
    if (tabla === 'token') { const r = b.email.split('-')[2]; return responder({ access_token: `token-${r}`, user: { id: r } }); }
    if (senal && tabla === 'negocio_bandeja_pedidos') senal.emit('SIGINT');
    if (error) return responder({ code: 'contraseña-secreta', message: 'token-cliente 25.70 sb_secret_servicio' }, 403);
    if (!rol) { // lecturas públicas
      if (tabla === 'productos') return responder([{ id: 1, sku: 'STG-FRE-001', precio: PRECIO, refaccionaria_id: 1 }]);
      if (tabla === 'refaccionarias') return responder([{ id: 1, ...SUC }]);
    }
    if (tabla === 'checkout_cotizar') { const n = DEST.findIndex(d => d.lat === b.p_solicitud.partidas[0].destino.lat); return responder({ resumen: { total: esperado(DEST[n]).total } }); }
    if (tabla === 'checkout_crear_pedido') { assert.match(b.p_solicitud.clave_idempotencia, /^[\da-f-]{36}$/); return responder({ pedido_id: ++pedidoN }); }
    if (tabla === 'cliente_cancelar_suborden') return responder(null);
    if (tabla === 'negocio_cambiar_estado_suborden') return responder({ code: '42501' }, 403);
    if (opts.method === 'PATCH') return responder(patch ? [{ id: 202 }] : []);
    if (tabla === 'negocio_bandeja_pedidos') return responder(rol === 'tienda' ? [{ sub_orden_id: 202, refaccionaria_id: 1, estado_sub_orden: 'Pendiente' }] : []);
    if (['cliente_mis_solicitudes', 'solicitudes_servicio', 'ofertas_servicio'].includes(tabla)) return responder([]);
    if (tabla === 'productos') return responder([{ id: 1, refaccionaria_id: 1, stock_actual: 10, stock_reservado: 2 }]);
    if (tabla === 'reservas_stock') return responder(rol === 'tienda' ? [1, 2].map(() => ({ producto_id: 1, refaccionaria_id: 1, cantidad: 1, estado: 'activa' })) : []);
    if (rol === 'prestador' && prestadorVe && tabla === 'pedidos') return responder([{ id: 101 }]);
    if (rol !== 'cliente') return responder([]);
    const subs = DEST.map((d, n) => ({ id: 201 + n, pedido_id: 101 + n, refaccionaria_id: 1, tipo_suborden: 'refacciones', distancia_km: esperado(d).km, costo_envio: n === 1 && envio !== null ? envio : esperado(d).envio }));
    if (tabla === 'sub_ordenes_envio') return responder(subs);
    if (tabla === 'pedidos') return responder(DEST.map((d, n) => ({ id: 101 + n, user_id: 'cliente', total: n === 1 && total !== null ? total : esperado(d).total })));
    if (tabla === 'pedido_items') return responder(DEST.map((d, n) => ({ pedido_id: 101 + n, sub_orden_id: 201 + n, producto_id: 1, sku: 'STG-FRE-001', cantidad: 1, precio_unitario: PRECIO })));
    throw new Error('ruta inesperada ' + tabla);
  };
  return { fetch, llamadas };
}
async function correr(opciones = {}) {
  const salida = []; const mock = simular(opciones); let limpiezasBD = 0;
  const codigo = await ejecutar({ env, fetch: mock.fetch, salida: l => salida.push(l), comprobarPreflight: async () => opciones.preflight ?? true,
    limpiarBD: async () => { limpiezasBD++; if (opciones.falloLimpieza) throw Error('secreto'); return true; }, ...(opciones.senal ? { señales: opciones.senal } : {}) });
  return { codigo, texto: salida.join('\n'), llamadas: mock.llamadas, limpiezasBD };
}
function limpiezaCompleta(r, creadas = 4) {
  const creados = r.llamadas.filter(c => c.ruta === '/auth/v1/admin/users' && c.metodo === 'POST');
  assert.equal(creados.length, creadas);
  for (const c of creados) assert.ok(r.llamadas.some(x => x.ruta === `/auth/v1/admin/users/${c.b.email.split('-')[2]}` && x.b.ban_duration === '876000h'));
  assert.equal(r.limpiezasBD, 1);
}

test('5/5 con identidades temporales, membresías correctas, pedidos propios y limpieza verificada', async () => {
  const r = await correr();
  assert.equal(r.codigo, 0); assert.match(r.texto, /5\/5 verificaciones OK/); assert.match(r.texto, /LIMPIEZA OK/);
  limpiezaCompleta(r);
  const perfil = rol => r.llamadas.find(c => c.ruta.startsWith('/rest/v1/profiles') && c.b.email?.includes(`-${rol}-`)).b.rol;
  assert.deepEqual(['cliente', 'tienda', 'tienda2', 'prestador'].map(perfil), ['cliente', 'empleado', 'empleado', 'empleado']);
  assert.deepEqual(r.llamadas.filter(c => c.tabla === 'personal_refaccionaria').map(c => [c.b.usuario_id, c.b.refaccionaria_id, c.b.rol_negocio]), [['tienda', 1, 'admin'], ['tienda2', 2, 'admin']]);
  assert.deepEqual(r.llamadas.filter(c => c.tabla === 'personal_establecimiento').map(c => [c.b.usuario_id, c.b.establecimiento_id]), [['prestador', 1]]);
  assert.ok(r.llamadas.some(c => c.tabla === 'auditoria_administrativa' && c.b.accion === 'e2e_preparacion' && c.b.actor_id === null));
  assert.deepEqual(r.llamadas.filter(c => c.tabla === 'cliente_cancelar_suborden').map(c => [c.rol, c.b.p_sub_orden_id]), [['cliente', 201], ['cliente', 202]]);
  assert.equal(new Set(r.llamadas.filter(c => c.tabla === 'logout').map(c => c.rol)).size, 4);
});

test('la service role solo prepara y limpia; las verificaciones usan sesiones de usuario', async () => {
  const r = await correr();
  for (const c of r.llamadas.filter(c => c.rol === 'servicio')) assert.ok(c.ruta.startsWith('/auth/v1/admin/') || ['profiles', 'personal_refaccionaria', 'personal_establecimiento', 'auditoria_administrativa'].includes(c.tabla));
  for (const c of r.llamadas.filter(c => ['negocio_bandeja_pedidos', 'pedidos', 'sub_ordenes_envio', 'checkout_crear_pedido'].includes(c.tabla))) { assert.notEqual(c.rol, 'servicio'); assert.equal(c.apikey, env.E2E_SUPABASE_ANON_KEY); }
});

test('cada verificación detecta su violación sin rebajar aserciones', async () => {
  for (const [opts, paso] of [[{ total: 1 }, 4], [{ envio: 81 }, 4], [{ patch: 1 }, 2], [{ prestadorVe: true }, 3]]) {
    const r = await correr(opts); assert.equal(r.codigo, 1, JSON.stringify(opts)); assert.match(r.texto, new RegExp(`FALLA ${paso}:`)); limpiezaCompleta(r);
  }
});

test('salida sin secretos, correos, contraseñas, tokens ni coordenadas aunque el servidor los devuelva', async () => {
  for (const opts of [{}, { error: true }]) {
    const r = await correr(opts);
    const secretos = [env.E2E_SERVICE_ROLE_KEY, env.E2E_SUPABASE_ANON_KEY, 'contraseña-secreta', 'token-cliente', '25.70', '-100.35', ...r.llamadas.flatMap(c => [c.b.email, c.b.password].filter(Boolean))];
    for (const s of secretos) assert.ok(!r.texto.includes(s), s);
  }
});

test('limpieza ante preparación fallida, interrupción y fallo de la limpieza', async () => {
  const p = await correr({ falloPrep: true }); assert.equal(p.codigo, 1); assert.equal(p.limpiezasBD, 1); assert.match(p.texto, /LIMPIEZA OK/);
  const senal = new EventEmitter(); const i = await correr({ senal }); assert.equal(i.codigo, 130); limpiezaCompleta(i); assert.equal(senal.listenerCount('SIGINT'), 0);
  const f = await correr({ falloLimpieza: true }); assert.equal(f.codigo, 1); assert.doesNotMatch(f.texto, /LIMPIEZA OK|secreto/);
  assert.equal(f.llamadas.filter(c => c.metodo === 'PUT').length, 4);
});

test('preflight y configuración: producción, claves ajenas y Delivery encendido detienen antes de crear identidades', async () => {
  let llamadas = 0; const contar = async () => { llamadas++; return { ok: true, json: async () => ({}) }; };
  for (const extra of [{ E2E_SUPABASE_URL: 'https://uiizllxjrsstefjesmny.supabase.co' }, { E2E_SERVICE_ROLE_KEY: '' }, { E2E_SERVICE_ROLE_KEY: jwt({ ref: 'uiizllxjrsstefjesmny', role: 'service_role' }) }])
    assert.equal(await ejecutar({ env: { ...env, ...extra }, fetch: contar, salida() {} }), 2);
  assert.equal(await ejecutar({ env, fetch: contar, salida() {}, comprobarPreflight: async () => false, limpiarBD: async () => true }), 2);
  assert.equal(llamadas, 0);
});
