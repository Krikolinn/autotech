// E2E general del marketplace en STAGING con identidades temporales (cliente, tienda, tienda2, prestador).
// La service role solo prepara y limpia; las 5 verificaciones usan sesiones de usuario. El cliente crea sus propios
// pedidos con el checkout real, de modo que la prueba no depende de cuentas ni pedidos históricos de nadie.
// No toca Delivery (debe estar apagado antes y después) ni cuentas reales. Salida sin datos personales ni secretos.
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { exigir, psqlStaging, limpiarStaging, validarConfiguracion, crearAdministracion } from './e2e-comun.mjs';
import { calcularDistanciaKm, calcularTarifaEnvio, kmFacturable } from '../logistics-core.js';

const ROLES = ['cliente', 'tienda', 'tienda2', 'prestador'];
// Dos destinos en Monterrey: uno dentro de los 5 km incluidos y otro que cobra por kilómetro.
const DESTINOS = [{ lat: 25.70, lng: -100.35 }, { lat: 25.95, lng: -100.05 }];
const PRODUCTO = 1, SKU = 'STG-FRE-001';

const comprobarEntorno = async env => (await psqlStaging(env, ['-c',
  `SELECT (SELECT count(*) FROM public.refaccionarias WHERE id IN (1,2) AND nombre_comercial LIKE 'DEMO · % Staging')=2
     AND EXISTS(SELECT 1 FROM public.establecimientos_servicio WHERE id=1 AND es_demo AND nombre LIKE 'DEMO · % Staging')
     AND NOT (SELECT habilitado FROM privado.ajustes_delivery)`])).stdout.trim() === 't';

export async function ejecutar({ env = process.env, fetch = globalThis.fetch, salida = console.log,
  comprobarPreflight = () => comprobarEntorno(env), limpiarBD = () => limpiarStaging(env), señales = process } = {}) {
  let url;
  try { url = validarConfiguracion(env); }
  catch { salida('FALLA configuración de staging'); salida('0/5 verificaciones OK'); return 2; }
  const sesiones = {}, identidades = {};
  let interrumpido = false;
  const interrumpir = () => { interrumpido = true; };
  const administracion = crearAdministracion({ url, env, fetch, salida, limpiarBD, identidades, sesiones });
  const { servicio, auditoria } = administracion;
  try { exigir(await comprobarPreflight()); }
  catch { salida('FALLA preflight: negocios DEMO de staging y Delivery apagado'); salida('0/5 verificaciones OK'); return 2; }

  // Nunca se serializan respuestas, excepciones ni mensajes del servidor en la salida.
  async function pedir(rol, ruta, metodo = 'GET', cuerpo, login = false) {
    try {
      const res = await fetch(`${url.origin}${login ? '/auth/v1/' : '/rest/v1/'}${ruta}`, {
        method: metodo, signal: AbortSignal.timeout(30000), headers: { apikey: env.E2E_SUPABASE_ANON_KEY,
          ...(!login && rol ? { Authorization: `Bearer ${sesiones[rol].access_token}` } : {}),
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
  const pedidos = [], subordenes = [], cotizaciones = [];
  let ok = 0, sub;
  async function verificar(n, titulo, fn) {
    try { exigir(!interrumpido); await fn(); ok++; salida(`PASA ${n}: ${titulo}`); }
    catch { salida(`FALLA ${n}: ${titulo}`); }
  }
  señales.on('SIGINT', interrumpir);
  try {
    try {
      for (const rol of ROLES) {
        exigir(!interrumpido);
        const id = await administracion.crearIdentidad(rol, rol === 'cliente' ? 'cliente' : 'empleado');
        if (rol === 'tienda' || rol === 'tienda2') await servicio('/rest/v1/personal_refaccionaria', 'POST', {
          usuario_id: id, refaccionaria_id: rol === 'tienda' ? 1 : 2, rol_negocio: 'admin', activo: true, creado_por: null });
        if (rol === 'prestador') await servicio('/rest/v1/personal_establecimiento', 'POST', {
          usuario_id: id, establecimiento_id: 1, rol_negocio: 'admin', activo: true, creado_por: null });
      }
      await auditoria('e2e_preparacion');
    } catch { salida('FALLA preparación de identidades temporales'); salida('0/5 verificaciones OK'); return 1; }
    for (const rol of ROLES) {
      const r = await pedir(rol, 'token?grant_type=password', 'POST', { email: identidades[rol].email, password: identidades[rol].password }, true);
      if (!r.ok || r.data?.user?.id !== identidades[rol].id) { salida(`FALLA login ${rol}`); salida('0/5 verificaciones OK'); return 1; }
      sesiones[rol] = r.data;
    }
    // Pedidos propios del cliente temporal con el checkout real (misma intención que construirSolicitudCheckout).
    try {
      for (const destino of DESTINOS) {
        const solicitud = { partidas: [{ producto_id: PRODUCTO, cantidad: 1, destino: { tipo: 'punto_mapa', ...destino } }], servicios: [] };
        const cot = await pedir('cliente', 'rpc/checkout_cotizar', 'POST', { p_solicitud: solicitud });
        exigir(cot.ok && Number(cot.data?.resumen?.total) > 0);
        const creado = await pedir('cliente', 'rpc/checkout_crear_pedido', 'POST', { p_solicitud: { ...solicitud, total_esperado: Number(cot.data.resumen.total), clave_idempotencia: randomUUID() } });
        exigir(creado.ok && creado.data?.pedido_id);
        pedidos.push(Number(creado.data.pedido_id)); cotizaciones.push(Number(cot.data.resumen.total));
      }
      const propias = filas(await leer('cliente', 'sub_ordenes_envio', 'id,pedido_id', `pedido_id=in.(${pedidos.join(',')})`));
      for (const p of pedidos) { const s = propias.find(x => Number(x.pedido_id) === p); exigir(s); subordenes.push(Number(s.id)); }
    } catch { salida('FALLA preparación de pedidos del cliente temporal'); salida('0/5 verificaciones OK'); return 1; }
    const objetivo = subordenes[1];

    await verificar(1, 'destino exclusivo', async () => {
      const b = filas(await bandeja('tienda'));
      const t = await leer('tienda', 'sub_ordenes_envio', 'id,refaccionaria_id,estado', `id=eq.${objetivo}`);
      const visibles = t.ok ? filas(t) : (exigir(oculto(t)), []);
      sub = b.find(x => Number(x.sub_orden_id) === objetivo);
      exigir(sub && Number(sub.refaccionaria_id) === 1);
      exigir(visibles.every(x => Number(x.refaccionaria_id) === 1));
      for (const rol of ['tienda2', 'prestador']) {
        exigir(oculto(await leer(rol, 'sub_ordenes_envio', 'id', `id=eq.${objetivo}`)));
        const r = await bandeja(rol);
        exigir(r.ok ? filas(r).every(x => Number(x.sub_orden_id) !== objetivo) : oculto(r));
      }
    });
    await verificar(2, 'tienda2 sin modificación', async () => {
      exigir(typeof sub?.estado_sub_orden === 'string');
      const patch = await pedir('tienda2', `sub_ordenes_envio?id=eq.${objetivo}`, 'PATCH', { estado: sub.estado_sub_orden });
      const rpc = await pedir('tienda2', 'rpc/negocio_cambiar_estado_suborden', 'POST', { p_sub_orden_id: objetivo, p_estado: 'Confirmada', p_motivo: null });
      exigir(oculto(patch));
      exigir(!rpc.ok && rpc.code === '42501');
    });
    await verificar(3, 'prestador acotado', async () => {
      exigir(oculto(await leer('prestador', 'sub_ordenes_envio', 'id', `id=in.(${subordenes.join(',')})`)));
      exigir(oculto(await leer('prestador', 'pedidos', 'id', `id=in.(${pedidos.join(',')})`)));
      exigir(oculto(await leer('prestador', 'pedido_items', 'id', `pedido_id=in.(${pedidos.join(',')})`)));
      const solicitudes = filas(await leer('prestador', 'solicitudes_servicio', 'id,establecimiento_id,estado'));
      exigir(solicitudes.every(s => Number(s.establecimiento_id) === 1 && ['aceptada', 'en_camino', 'en_servicio'].includes(s.estado)));
      exigir(filas(await leer('prestador', 'ofertas_servicio', 'id,establecimiento_id')).every(o => Number(o.establecimiento_id) === 1));
      // Esta RPC es del cliente: un prestador sin solicitudes propias debe recibir [].
      exigir(filas(await pedir('prestador', 'rpc/cliente_mis_solicitudes', 'POST', { p_limite: 50 })).length === 0);
    });
    await verificar(4, 'comprobante cliente y total', async () => {
      // Precio de catálogo y sucursal leídos sin sesión: la referencia no proviene del pedido que se verifica.
      const [producto] = filas(await leer(null, 'productos', 'id,sku,precio,refaccionaria_id', `id=eq.${PRODUCTO}`));
      exigir(producto?.sku === SKU && Number(producto.refaccionaria_id) === 1 && Number(producto.precio) > 0);
      const [sucursal] = filas(await leer(null, 'refaccionarias', 'id,latitud,longitud', 'id=eq.1'));
      const propios = filas(await leer('cliente', 'pedidos', 'id,user_id,total'));
      exigir(propios.length === pedidos.length && propios.every(p => p.user_id === sesiones.cliente.user.id));
      const items = filas(await leer('cliente', 'pedido_items', 'pedido_id,sub_orden_id,producto_id,sku,cantidad,precio_unitario'));
      const subs = filas(await leer('cliente', 'sub_ordenes_envio', 'id,pedido_id,refaccionaria_id,tipo_suborden,costo_envio,distancia_km'));
      exigir(items.every(i => pedidos.includes(Number(i.pedido_id))) && subs.every(s => pedidos.includes(Number(s.pedido_id))));
      pedidos.forEach((id, n) => {
        const partida = items.filter(i => Number(i.pedido_id) === id), s = subs.find(x => Number(x.id) === subordenes[n]);
        exigir(partida.length === 1 && Number(partida[0].producto_id) === PRODUCTO && Number(partida[0].sub_orden_id) === subordenes[n] && partida[0].sku === SKU && Number(partida[0].cantidad) === 1 && Number(partida[0].precio_unitario) === Number(producto.precio));
        exigir(s && Number(s.pedido_id) === id && Number(s.refaccionaria_id) === 1 && s.tipo_suborden === 'refacciones');
        // Envío: la distancia y la tarifa se recalculan de forma independiente con logistics-core.
        const km = calcularDistanciaKm(Number(sucursal.latitud), Number(sucursal.longitud), DESTINOS[n].lat, DESTINOS[n].lng);
        exigir(Number(s.distancia_km) === kmFacturable(km));
        const envio = calcularTarifaEnvio('envio_directo', km).costo;
        exigir(Number(s.costo_envio) === envio);
        const centavos = Math.round(((Number(producto.precio) + envio) * 1.16 + Number.EPSILON) * 100);
        exigir(Math.round(Number(propios.find(p => Number(p.id) === id).total) * 100) === centavos && Math.round(cotizaciones[n] * 100) === centavos);
      });
      // Un destino dentro de los 5 km incluidos y otro que cobra por kilómetro.
      exigir(Number(subs.find(s => Number(s.id) === subordenes[0]).costo_envio) === 80 && Number(subs.find(s => Number(s.id) === subordenes[1]).costo_envio) > 80);
    });
    await verificar(5, 'inventario y reservas', async () => {
      const productos = filas(await leer('tienda', 'productos', 'id,refaccionaria_id,stock_actual,stock_reservado', `id=eq.${PRODUCTO}`));
      exigir(productos.length === 1 && Number(productos[0].refaccionaria_id) === 1);
      const p = productos[0];
      const reservas = filas(await leer('tienda', 'reservas_stock', 'producto_id,refaccionaria_id,cantidad,estado', `refaccionaria_id=eq.1&producto_id=eq.${PRODUCTO}&estado=eq.activa`));
      exigir(reservas.every(r => Number(r.producto_id) === PRODUCTO && Number(r.refaccionaria_id) === 1 && r.estado === 'activa' && Number.isInteger(Number(r.cantidad)) && Number(r.cantidad) > 0));
      exigir(Number.isInteger(Number(p.stock_reservado)) && Number(p.stock_reservado) >= pedidos.length && Number(p.stock_actual) >= Number(p.stock_reservado));
      exigir(reservas.reduce((a, r) => a + Number(r.cantidad), 0) === Number(p.stock_reservado));
      exigir(oculto(await leer('tienda2', 'productos_costos', 'producto_id', `producto_id=eq.${PRODUCTO}`)));
      exigir(oculto(await leer('tienda2', 'reservas_stock', 'id', 'refaccionaria_id=eq.1')));
    });
    salida(`${ok}/5 verificaciones OK`);
    return ok === 5 && !interrumpido ? 0 : 1;
  } finally {
    // El cliente cancela sus propios pedidos de prueba (libera el stock DEMO); el historial se conserva.
    for (const id of subordenes) if (sesiones.cliente) await pedir('cliente', 'rpc/cliente_cancelar_suborden', 'POST', { p_sub_orden_id: id, p_motivo: 'Fin de E2E automatizada' });
    const limpio = await administracion.limpiar();
    señales.removeListener('SIGINT', interrumpir);
    // Una limpieza incompleta nunca se reporta como éxito.
    if (!limpio) return 1;
    if (interrumpido) return 130;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await ejecutar();
