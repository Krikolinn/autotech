import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const REF = 'xoucakowjzuqaybawgoy';
const ROLES = ['cliente', 'tienda', 'tienda2', 'repartidor', 'admin', 'operador'];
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
    exigir(new Set(ROLES.map(r => env[`E2E_${r.toUpperCase()}_EMAIL`].trim().toLowerCase())).size === 6);
  } catch { salida('FALLA configuración de staging'); salida('0/10 verificaciones OK'); return 2; }
  const sesiones = {};
  // Nunca se serializan respuestas, excepciones ni mensajes del servidor en la salida.
  async function pedir(rol, ruta, metodo = 'GET', cuerpo, login = false, storage = false, binario = false) {
    try {
      const res = await fetch(`${url.origin}${login ? '/auth/v1/' : storage ? '/storage/v1/' : '/rest/v1/'}${ruta}`, {
        method: metodo, headers: { apikey: env.E2E_SUPABASE_ANON_KEY,
          ...(!login ? { Authorization: `Bearer ${sesiones[rol].access_token}` } : {}),
          'Content-Type': binario ? 'application/pdf' : 'application/json', Prefer: 'return=representation' },
        ...(cuerpo === undefined ? {} : { body: binario ? cuerpo : JSON.stringify(cuerpo) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        // Solo códigos SQLSTATE/PostgREST conocidos; nunca código arbitrario del servidor.
        const code = /^(42501|22023|PGRST\d{3})$/.test(data?.code) ? data.code : 'HTTP';
        salida(`HTTP ${res.status} código ${code}`);
        return { ok: false, status: res.status, code };
      }
      return { ok: true, status: res.status, data };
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
      salida(`FALLA login ${rol}`); salida('0/10 verificaciones OK'); return 1;
    }
    sesiones[rol] = r.data;
  }
  if (new Set(ROLES.map(r => sesiones[r].user.id)).size !== ROLES.length) {
    salida('FALLA sesiones distintas'); salida('0/10 verificaciones OK'); return 1;
  }
  const usuario = sesiones.repartidor.user.id;
  let documentos, sub, entrega, ok = 0, fallo = false;
  const rechazadoStorage = r => exigir(!r.ok && [400, 403, 404].includes(r.status));
  const objeto = (rol, ruta, metodo = 'GET', cuerpo, binario = false) => pedir(rol, `object/${ruta}`, metodo, cuerpo, false, true, binario);
  // PDF de una página con tabla xref y offsets calculados en memoria.
  let pdf = '%PDF-1.4\n', offsets = [0];
  for (const contenido of ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Resources << >> >>']) {
    offsets.push(Buffer.byteLength(pdf)); pdf += `${offsets.length - 1} 0 obj\n${contenido}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 4\n0000000000 65535 f \n${offsets.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const archivo = Buffer.from(pdf); exigir(archivo.length < 2048);
  const pasos = [
    ['separación de funciones', async () => {
      const permisos = ['revisar_repartidores', 'supervisor_operaciones'];
      for (const permiso of permisos) {
        const args = { p_usuario_id: sesiones.operador.user.id, p_permiso: permiso };
        dato(await rpc('admin', 'admin_otorgar_permiso_interno', args));
        denegado(await rpc('tienda', 'admin_otorgar_permiso_interno', args));
        denegado(await rpc('operador', 'admin_otorgar_permiso_interno', args));
        denegado(await rpc('operador', 'admin_otorgar_permiso_interno', { ...args, p_usuario_id: usuario }));
      }
      const p = dato(await rpc('operador', 'mis_permisos_internos'));
      exigir(p.superadmin === false && Array.isArray(p.permisos) && JSON.stringify([...p.permisos].sort()) === JSON.stringify(permisos));
    }],
    ['registro', async () => {
      dato(await rpc('repartidor', 'repartidor_registrarse', { p_modalidad: 'independiente', p_nombre_publico: 'Repartidor E2E', p_telefono: '8100000000' }));
      let p = await panel();
      exigir(p.perfil?.usuario_id === usuario);
      if (!p.vehiculos.some(v => v.tipo === 'moto' && v.activo)) dato(await rpc('repartidor', 'repartidor_guardar_vehiculo', { p_tipo: 'moto' }));
      const vence = new Date(); vence.setUTCFullYear(vence.getUTCFullYear() + 1);
      for (const tipo of ['identificacion', 'licencia']) {
        const ruta = `${usuario}/${tipo}-${randomUUID()}.pdf`;
        dato(await objeto('repartidor', `repartidor-documentos/${ruta}`, 'POST', archivo, true));
        dato(await rpc('repartidor', 'repartidor_adjuntar_documento', { p_tipo: tipo, p_ruta: ruta, p_vence_en: vence.toISOString().slice(0, 10) }));
        rechazadoStorage(await objeto('tienda2', `authenticated/repartidor-documentos/${ruta}`));
        rechazadoStorage(await objeto('tienda2', `sign/repartidor-documentos/${ruta}`, 'POST', { expiresIn: 60 }));
        const firma = dato(await objeto('operador', `sign/repartidor-documentos/${ruta}`, 'POST', { expiresIn: 60 }));
        exigir(typeof firma?.signedURL === 'string' && firma.signedURL.length > 0);
      }
      rechazadoStorage(await objeto('repartidor', `repartidor-documentos/${sesiones.cliente.user.id}/identificacion-${randomUUID()}.pdf`, 'POST', archivo, true));
      rechazadoStorage(await objeto('repartidor', `repartidor-documentos/${usuario}/identificacion-${randomUUID()}.exe`, 'POST', archivo, true));
      p = await panel(); documentos = ['identificacion', 'licencia'].map(t => p.documentos.find(d => d.tipo === t));
      exigir(documentos.every(d => d?.id));
      exigir(p.vehiculos.some(v => v.tipo === 'moto' && v.activo));
    }],
    ['revisión', async () => {
      for (const d of documentos) {
        const args = { p_documento: d.id, p_decision: 'aprobado', p_notas: null };
        dato(await rpc('operador', 'interno_revisar_documento_repartidor', args));
        denegado(await rpc('tienda', 'interno_revisar_documento_repartidor', args));
      }
      const args = { p_usuario: usuario, p_decision: 'aprobado', p_motivo: null };
      dato(await rpc('operador', 'interno_revisar_repartidor', args));
      denegado(await rpc('tienda', 'interno_revisar_repartidor', args));
      exigir((await panel()).perfil.estado === 'aprobado');
    }],
    ['vínculo', async () => {
      dato(await rpc('repartidor', 'repartidor_solicitar_vinculo', { p_refaccionaria_id: 1 }));
      const args = { p_repartidor: usuario, p_refaccionaria_id: 1, p_decision: 'activa' };
      denegado(await rpc('tienda2', 'negocio_resolver_vinculo_repartidor', args));
      if (!(await panel()).vinculos.some(v => Number(v.refaccionaria_id) === 1 && v.estado === 'activa')) dato(await rpc('tienda', 'negocio_resolver_vinculo_repartidor', args));
      exigir((await panel()).vinculos.some(v => Number(v.refaccionaria_id) === 1 && v.estado === 'activa'));
      dato(await rpc('tienda', 'negocio_guardar_tarifa_delivery', { p_refaccionaria_id: 1, p_modalidad: 'envio_directo', p_base: 40, p_por_km: 5, p_minimo: 40, p_porcentaje: 75 }));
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
      const s = (await bandeja()).find(s => Number(s.sub_orden_id) === Number(sub));
      const e = filas(await pedir('repartidor', `entregas?id=eq.${entrega}&select=*`)).find(e => Number(e.id) === Number(entrega));
      exigir(Number.isFinite(Number(s.costo_envio)) && Number(s.costo_envio) > 0 && Number(e?.pago_repartidor) === Math.round(Number(s.costo_envio) * 75) / 100);

      for (const tabla of ['entregas', 'ofertas_entrega', 'repartidores']) {
        for (const rol of ['tienda2', 'cliente', 'tienda']) exigir(filas(await pedir(rol, `${tabla}?select=*`)).length === 0);
        const propias = filas(await pedir('repartidor', `${tabla}?select=*`));
        exigir(propias.length > 0 && propias.every(r => (tabla === 'repartidores' ? r.usuario_id : r.repartidor) === usuario));
        if (tabla === 'entregas') exigir(propias.some(r => Number(r.id) === Number(entrega)));
      }
    }],
    ['recogida y seguimiento', async () => {
      dato(await rpc('repartidor', 'repartidor_confirmar_recogida', { p_entrega: entrega }));
      exigir((await bandeja()).find(s => Number(s.sub_orden_id) === Number(sub))?.estado_sub_orden === 'En ruta');
      const args = { p_entrega: entrega, p_lat: 25.686614, p_lng: -100.316113, p_precision_m: 20 };
      exigir(dato(await rpc('repartidor', 'repartidor_reportar_ubicacion', args)) === true);
      const seg = dato(await rpc('cliente', 'cliente_seguimiento_entrega', { p_sub_orden_id: sub })); sinTelefono(seg);
      exigir(seg?.ultima_lat === args.p_lat && seg?.ultima_lng === args.p_lng && seg.ultima_en);
      denegado(await rpc('tienda2', 'cliente_seguimiento_entrega', { p_sub_orden_id: sub }));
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
      exigir((await panel()).historial.some(e => Number(e.id) === Number(entrega) && e.ganancia_registrada_en));
    }],
    ['liquidación sin pago real', async () => {
      const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const ids = dato(await rpc('admin', 'interno_generar_liquidaciones', { p_inicio: hoy, p_fin: hoy }));
      exigir(Array.isArray(ids));
      const lista = dato(await rpc('admin', 'interno_listar_liquidaciones'));
      const l = lista.find(l => ids.includes(l.id) && l.repartidor === usuario);
      exigir(l?.id && l.creada_por === sesiones.admin.user.id && l.estado === 'borrador');
      denegado(await rpc('admin', 'interno_aprobar_liquidacion', { p_id: l.id }));
      dato(await rpc('operador', 'interno_aprobar_liquidacion', { p_id: l.id }));
      const aprobada = dato(await rpc('admin', 'interno_listar_liquidaciones')).find(x => x.id === l.id);
      exigir(aprobada?.estado === 'aprobada' && aprobada.aprobada_por === sesiones.operador.user.id && aprobada.aprobada_por !== aprobada.creada_por);
      dato(await rpc('admin', 'interno_marcar_liquidacion_pagada', { p_id: l.id, p_referencia: 'E2E-SIN-PAGO' }));
      exigir((await panel()).liquidaciones.some(x => x.id === l.id && x.estado === 'pagada' && x.referencia_pago === 'E2E-SIN-PAGO'));
      denegado(await rpc('tienda', 'interno_listar_liquidaciones'));
      exigir(filas(await pedir('tienda', 'delivery_liquidaciones?select=*')).length === 0);
    }],
    ['limpieza segura', async () => {
      dato(await rpc('repartidor', 'repartidor_disponibilidad', { p_disponible: false }));
      exigir((await panel()).perfil.disponible === false);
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
  salida(`${ok}/10 verificaciones OK`);
  return ok === 10 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await ejecutar();
