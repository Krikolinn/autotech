import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const REF = 'xoucakowjzuqaybawgoy';
const ROLES = ['cliente', 'tienda', 'tienda2', 'repartidor'];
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
  } catch { salida('FALLA configuración de staging'); salida('0/8 verificaciones OK'); return 2; }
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
        const code = /^(42501|22023|PGRST\d{3})$/.test(data?.code) ? data.code : 'HTTP';
        salida(`HTTP ${res.status} código ${code}`);
        return { ok: false, status: res.status, code };
      }
      return { ok: true, data };
    } catch { return { ok: false, status: 0 }; }
  }
  const rpc = (rol, nombre, cuerpo = {}) => pedir(rol, `rpc/${nombre}`, 'POST', cuerpo);
  const dato = r => { exigir(r.ok); return r.data; };
  const filas = r => { const d = dato(r); exigir(Array.isArray(d)); return d; };
  const denegado = r => exigir(!r.ok && r.code === '42501');
  const panel = async () => dato(await rpc('repartidor', 'repartidor_mi_panel'));
  const bandeja = async () => filas(await rpc('tienda', 'negocio_bandeja_pedidos', { p_refaccionaria_id: 1, p_limite: 200 }));
  const sinTelefono = d => {
    if (!d || typeof d !== 'object') return;
    for (const [k, v] of Object.entries(d)) { exigir(!/tel[eé]fono|phone/i.test(k)); sinTelefono(v); }
  };
  for (const rol of ROLES) {
    const r = await pedir(rol, 'token?grant_type=password', 'POST', {
      email: env[`E2E_${rol.toUpperCase()}_EMAIL`], password: env[`E2E_${rol.toUpperCase()}_PASSWORD`],
    }, true);
    if (!r.ok || !r.data?.access_token || !r.data?.user?.id) {
      salida(`FALLA login ${rol}`); salida('0/8 verificaciones OK'); return 1;
    }
    sesiones[rol] = r.data;
  }
  const usuario = sesiones.repartidor.user.id;
  let documentos, sub, entrega, ok = 0, fallo = false;
  const pasos = [
    ['registro', async () => {
      dato(await rpc('repartidor', 'repartidor_registrarse', { p_modalidad: 'independiente', p_nombre_publico: 'Repartidor E2E', p_telefono: '8100000000' }));
      let p = await panel();
      exigir(p.perfil?.usuario_id === usuario);
      if (!p.vehiculos.some(v => v.tipo === 'moto' && v.activo)) dato(await rpc('repartidor', 'repartidor_guardar_vehiculo', { p_tipo: 'moto' }));
      const vence = new Date(); vence.setUTCFullYear(vence.getUTCFullYear() + 1);
      for (const tipo of ['identificacion', 'licencia']) {
        if (!p.documentos.some(d => d.tipo === tipo && d.vence_en >= new Date().toISOString().slice(0, 10))) {
          dato(await rpc('repartidor', 'repartidor_registrar_documento', { p_tipo: tipo, p_vence_en: vence.toISOString().slice(0, 10) }));
        }
      }
      p = await panel(); documentos = ['identificacion', 'licencia'].map(t => p.documentos.find(d => d.tipo === t));
      exigir(documentos.every(d => d?.id));
      exigir(p.vehiculos.some(v => v.tipo === 'moto' && v.activo));
    }],
    ['revisión', async () => {
      for (const d of documentos) {
        const args = { p_documento: d.id, p_decision: 'aprobado', p_notas: null };
        dato(await rpc('tienda2', 'interno_revisar_documento_repartidor', args));
        denegado(await rpc('tienda', 'interno_revisar_documento_repartidor', args));
      }
      const args = { p_usuario: usuario, p_decision: 'aprobado', p_motivo: null };
      dato(await rpc('tienda2', 'interno_revisar_repartidor', args));
      denegado(await rpc('tienda', 'interno_revisar_repartidor', args));
      exigir((await panel()).perfil.estado === 'aprobado');
    }],
    ['vínculo', async () => {
      dato(await rpc('repartidor', 'repartidor_solicitar_vinculo', { p_refaccionaria_id: 1 }));
      const args = { p_repartidor: usuario, p_refaccionaria_id: 1, p_decision: 'activa' };
      denegado(await rpc('tienda2', 'negocio_resolver_vinculo_repartidor', args));
      if (!(await panel()).vinculos.some(v => Number(v.refaccionaria_id) === 1 && v.estado === 'activa')) dato(await rpc('tienda', 'negocio_resolver_vinculo_repartidor', args));
      exigir((await panel()).vinculos.some(v => Number(v.refaccionaria_id) === 1 && v.estado === 'activa'));
      dato(await rpc('repartidor', 'repartidor_disponibilidad', { p_disponible: true }));
    }],
    ['pedido real', async () => {
      // Misma intención que construirSolicitudCheckout en logistics-core.js, usado por cart.js.
      const solicitud = { partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'punto_mapa', lat: 25.686614, lng: -100.316113 } }], servicios: [] };
      const cot = dato(await rpc('cliente', 'checkout_cotizar', { p_solicitud: solicitud }));
      exigir(Number.isFinite(Number(cot?.resumen?.total)) && Number(cot.resumen.total) > 0);
      const pedido = dato(await rpc('cliente', 'checkout_crear_pedido', { p_solicitud: { ...solicitud, total_esperado: Number(cot.resumen.total), clave_idempotencia: randomUUID() } }));
      exigir(pedido?.pedido_id);
      const partes = (await bandeja()).filter(s => Number(s.pedido_id) === Number(pedido.pedido_id));
      exigir(partes.length === 1); const s = partes[0]; sub = s.sub_orden_id;
      exigir(sub && Number(s.refaccionaria_id) === 1 && s.modalidad_entrega === 'envio_directo');
      exigir(s.items.length === 1 && Number(s.items[0].producto_id) === 1 && Number(s.items[0].cantidad) === 1);
      dato(await rpc('tienda', 'negocio_cambiar_estado_suborden', { p_sub_orden_id: sub, p_estado: 'Confirmada', p_motivo: null }));
    }],
    ['asignación', async () => {
      denegado(await rpc('tienda2', 'negocio_solicitar_repartidor', { p_sub_orden_id: sub }));
      dato(await rpc('tienda', 'negocio_solicitar_repartidor', { p_sub_orden_id: sub }));
      const oferta = (await panel()).oferta;
      exigir(oferta?.id && Number(oferta.sub_orden_id) === Number(sub) && oferta.repartidor === usuario);
      entrega = dato(await rpc('repartidor', 'repartidor_aceptar_oferta', { p_oferta: oferta.id })); exigir(entrega);
      exigir(Number((await bandeja()).find(s => Number(s.sub_orden_id) === Number(sub))?.entrega?.id) === Number(entrega));
    }],
    ['RLS y privacidad', async () => {
      for (const tabla of ['entregas', 'ofertas_entrega', 'repartidores']) {
        for (const rol of ['tienda2', 'cliente', 'tienda']) exigir(filas(await pedir(rol, `${tabla}?select=*`)).length === 0);
        const propias = filas(await pedir('repartidor', `${tabla}?select=*`));
        exigir(propias.length > 0 && propias.every(r => (tabla === 'repartidores' ? r.usuario_id : r.repartidor) === usuario));
        if (tabla === 'entregas') exigir(propias.some(r => Number(r.id) === Number(entrega)));
      }
      const seg = dato(await rpc('cliente', 'cliente_seguimiento_entrega', { p_sub_orden_id: sub })); exigir(seg); sinTelefono(seg);
      denegado(await rpc('tienda2', 'cliente_seguimiento_entrega', { p_sub_orden_id: sub }));
    }],
    ['recogida y seguimiento', async () => {
      dato(await rpc('repartidor', 'repartidor_confirmar_recogida', { p_entrega: entrega }));
      const args = { p_entrega: entrega, p_lat: 25.686614, p_lng: -100.316113, p_precision_m: 20 };
      exigir(dato(await rpc('repartidor', 'repartidor_reportar_ubicacion', args)) === true);
      const seg = dato(await rpc('cliente', 'cliente_seguimiento_entrega', { p_sub_orden_id: sub })); sinTelefono(seg);
      exigir(seg?.ultima_lat === args.p_lat && seg?.ultima_lng === args.p_lng && seg.ultima_en);
      const mala = await rpc('repartidor', 'repartidor_reportar_ubicacion', { ...args, p_precision_m: 5000 });
      exigir(!mala.ok && mala.code === '22023');
    }],
    ['entrega', async () => {
      const codigo = dato(await rpc('cliente', 'cliente_codigo_entrega', { p_sub_orden_id: sub, p_regenerar: false }));
      exigir(typeof codigo === 'string' && codigo.length > 0);
      const incorrecto = codigo === '000000' ? '111111' : '000000';
      const mal = dato(await rpc('repartidor', 'repartidor_confirmar_entrega', { p_entrega: entrega, p_codigo: incorrecto }));
      exigir(mal?.ok === false && Number.isInteger(mal.intentos_restantes) && mal.intentos_restantes > 0);
      exigir(dato(await rpc('repartidor', 'repartidor_confirmar_entrega', { p_entrega: entrega, p_codigo: codigo }))?.ok === true);
      exigir((await bandeja()).find(s => Number(s.sub_orden_id) === Number(sub))?.estado_sub_orden === 'Entregada');
      exigir(Number((await panel()).ganancias) > 0);
      dato(await rpc('repartidor', 'repartidor_disponibilidad', { p_disponible: false }));
    }],
  ];
  try {
    for (const [i, [titulo, fn]] of pasos.entries()) {
      try { await fn(); ok++; salida(`PASA ${i + 1}: ${titulo}`); }
      catch { fallo = true; salida(`FALLA ${i + 1}: ${titulo}`); break; }
    }
  } finally {
    if (fallo) {
      const cierre = await rpc('repartidor', 'repartidor_disponibilidad', { p_disponible: false });
      if (!cierre.ok) salida('FALLA cierre de disponibilidad');
    }
  }
  salida(`${ok}/8 verificaciones OK`);
  return ok === 8 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await ejecutar();
