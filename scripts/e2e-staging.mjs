import { pathToFileURL } from 'node:url';

const REF = 'xoucakowjzuqaybawgoy';
const ROLES = ['cliente', 'tienda', 'tienda2', 'prestador'];
const exigir = (valor) => { if (!valor) throw new Error('comprobación'); };

export async function ejecutar({ env = process.env, fetch = globalThis.fetch, salida = console.log } = {}) {
  let url;
  try {
    url = new URL(env.E2E_SUPABASE_URL || `https://${REF}.supabase.co`);
    exigir(!url.href.includes('uiizllxjrsstefjesmny') && url.origin === `https://${REF}.supabase.co` && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password);
    exigir(env.E2E_SUPABASE_ANON_KEY);
    const key = env.E2E_SUPABASE_ANON_KEY;
    if (key.includes('.')) {
      const partes = key.split('.');
      exigir(partes.length === 3);
      const payload = JSON.parse(Buffer.from(partes[1], 'base64url').toString());
      exigir(payload.ref === REF && payload.role === 'anon');
    } else {
      exigir(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key));
    }
    for (const rol of ROLES) for (const campo of ['EMAIL', 'PASSWORD']) exigir(env[`E2E_${rol.toUpperCase()}_${campo}`]);
    exigir(new Set(ROLES.map(r => env[`E2E_${r.toUpperCase()}_EMAIL`].trim().toLowerCase())).size === 4);
  } catch { salida('FALLA configuración de staging'); salida('0/5 verificaciones OK'); return 2; }
  const sesiones = {};
  // Nunca se serializan respuestas, excepciones ni mensajes del servidor en la salida.
  async function pedir(rol, ruta, metodo = 'GET', cuerpo, login = false) {
    try {
      const res = await fetch(`${url.origin}${login ? '/auth/v1/' : '/rest/v1/'}${ruta}`, {
        method: metodo, headers: { apikey: env.E2E_SUPABASE_ANON_KEY,
          ...(!login ? { Authorization: `Bearer ${sesiones[rol].access_token}` } : {}),
          'Content-Type': 'application/json', Prefer: 'return=representation' },
        ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        // Solo códigos SQLSTATE/PostgREST conocidos; nunca código arbitrario del servidor.
        const code = /^(42501|PGRST\d{3})$/.test(data?.code) ? data.code : 'HTTP';
        salida(`HTTP ${res.status} código ${code}`);
        return { ok: false, status: res.status, code };
      }
      return { ok: true, data };
    } catch { return { ok: false, status: 0 }; }
  }
  const filas = r => { exigir(r.ok && Array.isArray(r.data)); return r.data; };
  const oculto = r => r.ok ? Array.isArray(r.data) && r.data.length === 0 : [401, 403].includes(r.status) || r.code === '42501';
  const leer = (r, tabla, select, filtro = '') => pedir(r, `${tabla}?select=${select}${filtro ? '&' + filtro : ''}`);
  const bandeja = r => pedir(r, 'rpc/negocio_bandeja_pedidos', 'POST', { p_refaccionaria_id: 1, p_limite: 200 });
  let ok = 0;
  let sub;
  async function verificar(n, titulo, fn) {
    try { await fn(); ok++; salida(`PASA ${n}: ${titulo}`); }
    catch { salida(`FALLA ${n}: ${titulo}`); }
  }
  for (const rol of ROLES) {
    const r = await pedir(rol, 'token?grant_type=password', 'POST', {
      email: env[`E2E_${rol.toUpperCase()}_EMAIL`], password: env[`E2E_${rol.toUpperCase()}_PASSWORD`],
    }, true);
    if (!r.ok || !r.data?.access_token || !r.data?.user?.id) {
      salida(`FALLA login ${rol}`); salida('0/5 verificaciones OK'); return 1;
    }
    sesiones[rol] = r.data;
  }
  await verificar(1, 'destino exclusivo', async () => {
    const b = filas(await bandeja('tienda'));
    const t = await leer('tienda', 'sub_ordenes_envio', 'id,refaccionaria_id,estado', 'id=eq.2');
    const visibles = t.ok ? filas(t) : (exigir(oculto(t)), []);
    sub = b.find(x => Number(x.sub_orden_id) === 2);
    exigir(sub && Number(sub.refaccionaria_id) === 1);
    exigir(visibles.every(x => Number(x.refaccionaria_id) === 1));
    for (const rol of ['tienda2', 'prestador']) {
      exigir(oculto(await leer(rol, 'sub_ordenes_envio', 'id', 'id=eq.2')));
      const r = await bandeja(rol);
      exigir(r.ok ? filas(r).every(x => Number(x.sub_orden_id) !== 2) : oculto(r));
    }
  });
  await verificar(2, 'tienda2 sin modificación', async () => {
    exigir(typeof sub?.estado_sub_orden === 'string');
    const patch = await pedir('tienda2', 'sub_ordenes_envio?id=eq.2', 'PATCH', { estado: sub.estado_sub_orden });
    const rpc = await pedir('tienda2', 'rpc/negocio_cambiar_estado_suborden', 'POST', {
      p_sub_orden_id: 2, p_estado: 'Confirmada', p_motivo: null,
    });
    exigir(oculto(patch));
    exigir(!rpc.ok && rpc.code === '42501');
  });
  await verificar(3, 'prestador acotado', async () => {
    exigir(oculto(await leer('prestador', 'sub_ordenes_envio', 'id', 'id=in.(1,2)')));
    for (const tabla of ['pedidos', 'pedido_items']) exigir(oculto(await leer('prestador', tabla, 'id', tabla === 'pedidos' ? 'id=in.(1,2)' : 'pedido_id=in.(1,2)')));
    const solicitudes = filas(await leer('prestador', 'solicitudes_servicio', 'id,establecimiento_id,estado'));
    exigir(solicitudes.every(s => Number(s.establecimiento_id) === 1 && ['aceptada', 'en_camino', 'en_servicio'].includes(s.estado)));
    exigir(filas(await leer('prestador', 'ofertas_servicio', 'id,establecimiento_id')).every(o => Number(o.establecimiento_id) === 1));
    // Esta RPC es del cliente: un prestador sin solicitudes propias debe recibir [].
    exigir(filas(await pedir('prestador', 'rpc/cliente_mis_solicitudes', 'POST', { p_limite: 50 })).length === 0);
  });
  await verificar(4, 'comprobante cliente y total', async () => {
    const pedidos = filas(await leer('cliente', 'pedidos', 'id,user_id,total'));
    exigir(pedidos.every(p => p.user_id === sesiones.cliente.user.id));
    for (const id of [1, 2]) exigir(pedidos.some(p => Number(p.id) === id));
    const items = filas(await leer('cliente', 'pedido_items', 'pedido_id,sub_orden_id,producto_id,sku,cantidad,precio_unitario'));
    const subs = filas(await leer('cliente', 'sub_ordenes_envio', 'id,pedido_id,refaccionaria_id,tipo_suborden,costo_envio'));
    for (const id of [1, 2]) {
      exigir(items.some(i => Number(i.pedido_id) === id));
      exigir(subs.some(s => Number(s.id) === id && Number(s.pedido_id) === id));
    }
    exigir(items.every(i => pedidos.some(p => Number(p.id) === Number(i.pedido_id))));
    exigir(subs.every(s => pedidos.some(p => Number(p.id) === Number(s.pedido_id))));
    const s = subs.find(s => Number(s.id) === 2);
    const partida = items.filter(i => Number(i.pedido_id) === 2);
    exigir(partida.length === 1 && Number(partida[0].producto_id) === 1 && Number(partida[0].sub_orden_id) === 2 && partida[0].sku === 'STG-FRE-001' && Number(partida[0].cantidad) === 1 && Number(partida[0].precio_unitario) === 650);
    exigir(Number(s.refaccionaria_id) === 1 && s.tipo_suborden === 'refacciones' && Number(s.costo_envio) === 441);
    const base = partida.reduce((a, i) => a + Number(i.cantidad) * Number(i.precio_unitario), 0) + subs.filter(s => Number(s.pedido_id) === 2).reduce((a, s) => a + Number(s.costo_envio), 0);
    const centavos = Math.round((base * 1.16 + Number.EPSILON) * 100);
    exigir(centavos === 126556 && Math.round(Number(pedidos.find(p => Number(p.id) === 2).total) * 100) === centavos);
  });
  await verificar(5, 'inventario y reservas', async () => {
    const productos = filas(await leer('tienda', 'productos', 'id,refaccionaria_id,stock_actual,stock_reservado', 'id=eq.1'));
    exigir(productos.length === 1 && Number(productos[0].refaccionaria_id) === 1);
    const p = productos[0];
    const reservas = filas(await leer('tienda', 'reservas_stock', 'producto_id,refaccionaria_id,cantidad,estado', 'refaccionaria_id=eq.1&producto_id=eq.1&estado=eq.activa'));
    exigir(reservas.every(r => Number(r.producto_id) === 1 && Number(r.refaccionaria_id) === 1 && r.estado === 'activa' && Number.isInteger(Number(r.cantidad)) && Number(r.cantidad) > 0));
    exigir(Number.isInteger(Number(p.stock_reservado)) && Number(p.stock_reservado) >= 0 && Number(p.stock_actual) >= Number(p.stock_reservado));
    exigir(reservas.reduce((a, r) => a + Number(r.cantidad), 0) === Number(p.stock_reservado));
    exigir(oculto(await leer('tienda2', 'productos_costos', 'producto_id', 'producto_id=eq.1')));
    exigir(oculto(await leer('tienda2', 'reservas_stock', 'id', 'refaccionaria_id=eq.1')));
  });
  salida(`${ok}/5 verificaciones OK`);
  return ok === 5 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await ejecutar();
}
