import { randomUUID, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REF = 'xoucakowjzuqaybawgoy';
const ROLES = ['cliente', 'tienda', 'tienda2', 'repartidor', 'admin', 'operador'];
const LIMPIEZA_SQL = fileURLToPath(new URL('../supabase/staging/e2e_limpieza.sql', import.meta.url));
// El motivo es siempre un texto fijo del script: nunca datos del servidor, de la sesión ni personales.
class Comprobacion extends Error {}
const exigir = (valor, motivo = 'comprobación') => { if (!valor) throw new Comprobacion(motivo); };
const psqlStaging = (env, args) => {
  exigir(env.STAGING_DB_URL?.includes(REF) && !env.STAGING_DB_URL.includes('uiizllxjrsstefjesmny'));
  return promisify(execFile)(`${env.PG_BIN || '/usr/lib/postgresql/18/bin'}/psql`,
    ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', env.STAGING_DB_URL, ...args], { env: process.env });
};

// Preflight por psql: no requiere privilegios de service_role sobre tablas de Delivery.
const comprobarEntorno = async env => (await psqlStaging(env, ['-c',
  "SELECT to_regclass('public.delivery_tarifas') IS NOT NULL AND habilitado FROM privado.ajustes_delivery"])).stdout.trim() === 't';
// Limpieza privilegiada, acotada a identidades E2E, idempotente y con verificación de invariantes.
const limpiarStaging = async env => { await psqlStaging(env, ['-f', LIMPIEZA_SQL]); return true; };

export async function ejecutar({ env = process.env, fetch = globalThis.fetch, salida = console.log,
  comprobarInterruptor = () => comprobarEntorno(env), limpiarBD = () => limpiarStaging(env), señales = process } = {}) {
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
    const servicio = env.E2E_SERVICE_ROLE_KEY;
    exigir(servicio);
    if (servicio.startsWith('sb_secret_')) exigir(/^sb_secret_[A-Za-z0-9_-]+$/.test(servicio));
    else {
      const partes = servicio.split('.'); exigir(partes.length === 3);
      const payload = JSON.parse(Buffer.from(partes[1], 'base64url').toString());
      exigir(payload.ref === REF && payload.role === 'service_role');
    }
  } catch { salida('FALLA configuración de staging'); salida('0/10 verificaciones OK'); return 2; }
  const sesiones = {};
  const identidades = {};
  let interrumpido = false, limpiezaOK = true;
  const interrumpir = () => { interrumpido = true; };
  async function servicio(ruta, method = 'GET', body) {
    const res = await fetch(`${url.origin}${ruta}`, { method, signal: AbortSignal.timeout(30000),
      headers: { apikey: env.E2E_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.E2E_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json', 'Accept-Profile': 'public', 'Content-Profile': 'public',
        Prefer: 'resolution=merge-duplicates,return=representation' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!res.ok) {
      const datos = await res.json().catch(() => ({}));
      const codigo = typeof datos?.code === 'string' &&
        /^[A-Za-z0-9_]{3,32}$/.test(datos.code)
        ? datos.code : 'sin-codigo';
      const recurso = ruta.split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id');
      salida(`ADMIN ${method} ${recurso} HTTP ${res.status} codigo ${codigo}`);
      throw new Error('Fallo en solicitud administrativa');
    }
    return res.json().catch(() => null);
  }
  const auditoria = accion => servicio('/rest/v1/auditoria_administrativa', 'POST', {
    accion, actor_id: null, detalle: { origen: 'e2e automatizada ejecutada por el dueño',
      identidades: Object.values(identidades).map(x => x.id) } });
  // Capas: 1) revoca refresh tokens; 2) impide nuevos inicios de sesión; 3) SQL que quita roles, membresías,
  // permisos y disponibilidad, desactiva la cuenta (PostgREST rechaza JWT aún vigentes) y verifica invariantes.
  // Cada capa se intenta aunque falle la anterior; la SQL también cubre identidades de ejecuciones previas.
  async function limpiar() {
    const intentar = async (nombre, fn) => { try { await fn(); } catch { limpiezaOK = false; salida(`FALLA limpieza: ${nombre}`); } };
    for (const [rol, { id }] of Object.entries(identidades)) {
      if (sesiones[rol]?.access_token) await intentar(`cerrar sesiones ${rol}`, async () => {
        const res = await fetch(`${url.origin}/auth/v1/logout?scope=global`, { method: 'POST', signal: AbortSignal.timeout(30000),
          headers: { apikey: env.E2E_SUPABASE_ANON_KEY, Authorization: `Bearer ${sesiones[rol].access_token}` } });
        exigir(res.ok || res.status === 401 || res.status === 403);
      });
      await intentar(`bloqueo ${rol}`, () => servicio(`/auth/v1/admin/users/${id}`, 'PUT', { ban_duration: '876000h' }));
    }
    await intentar('base de datos (supabase/staging/e2e_limpieza.sql)', async () => exigir(await limpiarBD()));
    if (limpiezaOK) salida('LIMPIEZA OK');
  }
  let fasePreflight = 'Delivery v2 aplicado e interruptor activo';
  try {
    exigir(await comprobarInterruptor());
    fasePreflight = 'consulta REST de refaccionarias';
    const negocios = await servicio('/rest/v1/refaccionarias?id=in.(1,2)&select=id,nombre_comercial');
    fasePreflight = 'validación de negocios';
    exigir(Array.isArray(negocios) && negocios.length === 2 && [1, 2].every(id => negocios.some(n => Number(n.id) === id && /^DEMO · .* Staging$/.test(n.nombre_comercial))));
  } catch { salida('FALLA preflight en: ' + fasePreflight); salida('0/10 verificaciones OK'); return 2; }
  señales.on('SIGINT', interrumpir);
  let faseE2E = 'inicio';
  try {
    for (const rol of ROLES) {
      exigir(!interrumpido);
      const email = `autotech-e2e-${rol}-${randomUUID()}@example.com`, password = randomBytes(32).toString('base64url');
      faseE2E = `crear usuario ${rol}`;
      const creado = await servicio('/auth/v1/admin/users', 'POST', { email, password, email_confirm: true });
      exigir(creado?.id); identidades[rol] = { id: creado.id, email, password };
      exigir(!interrumpido);
      faseE2E = `crear perfil ${rol}`;
      await servicio('/rest/v1/profiles?on_conflict=id', 'POST', { id: creado.id, email, rol: rol === 'admin' ? 'superadmin' : ['tienda', 'tienda2'].includes(rol) ? 'empleado' : 'cliente' });
      faseE2E = `vincular negocio ${rol}`;
      if (['tienda', 'tienda2'].includes(rol)) await servicio('/rest/v1/personal_refaccionaria', 'POST', {
        usuario_id: creado.id, refaccionaria_id: rol === 'tienda' ? 1 : 2, rol_negocio: 'admin', activo: true, creado_por: null });
    }
    faseE2E = 'auditoria de preparacion';
    await auditoria('e2e_preparacion');
    // Nunca se serializan respuestas, excepciones ni mensajes del servidor en la salida.
    // Las denegaciones esperadas no se imprimen; ante un fallo se informa la última respuesta no exitosa.
    let ultimoError = null;
    async function pedir(rol, ruta, metodo = 'GET', cuerpo, login = false, storage = false, binario = false) {
      const operacion = `${rol} ${login ? 'login' : storage ? 'storage' : ruta.startsWith('rpc/') ? ruta : 'select ' + ruta.split('?')[0]}`;
      try {
        exigir(!interrumpido);
        const res = await fetch(`${url.origin}${login ? '/auth/v1/' : storage ? '/storage/v1/' : '/rest/v1/'}${ruta}`, {
          method: metodo, signal: AbortSignal.timeout(30000), headers: { apikey: env.E2E_SUPABASE_ANON_KEY,
            ...(!login ? { Authorization: `Bearer ${sesiones[rol].access_token}` } : {}),
            'Content-Type': binario ? 'application/pdf' : 'application/json', Prefer: 'return=representation' },
          ...(cuerpo === undefined ? {} : { body: binario ? cuerpo : JSON.stringify(cuerpo) }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          // Solo códigos SQLSTATE/PostgREST conocidos; nunca código arbitrario ni mensaje del servidor.
          const code = /^(42501|22023|P0001|23505|23503|40001|40P01|PGRST\d{3})$/.test(data?.code) ? data.code : 'HTTP';
          ultimoError = `${storage ? `${rol} storage` : operacion} HTTP ${res.status} código ${code}`;
          return { ok: false, status: res.status, code };
        }
        return { ok: true, status: res.status, data };
      } catch { ultimoError = `${storage ? `${rol} storage` : operacion} sin respuesta`; return { ok: false, status: 0 }; }
    }
    const rpc = (rol, nombre, cuerpo = {}) => pedir(rol, `rpc/${nombre}`, 'POST', cuerpo);
    // Edge Function de documentos: devuelve solo estado y tamaño; el contenido nunca se imprime.
    async function documento(rol, documentoId) {
      try {
        exigir(!interrumpido);
        const res = await fetch(`${url.origin}/functions/v1/documento-repartidor`, { method: 'POST', signal: AbortSignal.timeout(30000),
          headers: { apikey: env.E2E_SUPABASE_ANON_KEY, Authorization: `Bearer ${sesiones[rol].access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ documento_id: documentoId, motivo: 'revision_documental' }) });
        if (!res.ok) { ultimoError = `${rol} documento-repartidor HTTP ${res.status}`; return { ok: false, status: res.status }; }
        const bytes = (await res.arrayBuffer()).byteLength;
        return { ok: true, status: res.status, bytes, noStore: /no-store/.test(res.headers.get('cache-control') ?? '') };
      } catch { ultimoError = `${rol} documento-repartidor sin respuesta`; return { ok: false, status: 0 }; }
    }
    const dato = r => { exigir(r.ok, 'respuesta no exitosa'); return r.data; };
    const filas = r => { const d = dato(r); exigir(Array.isArray(d), 'se esperaba una lista'); return d; };
    const denegado = r => exigir(!r.ok && r.code === '42501', 'se esperaba denegación 42501');
    const panel = async () => dato(await rpc('repartidor', 'repartidor_mi_panel'));
    const bandeja = async () => filas(await rpc('tienda', 'negocio_bandeja_pedidos', { p_refaccionaria_id: 1, p_limite: 200 }));
    const sinTelefono = d => {
      if (!d || typeof d !== 'object') return;
      for (const [k, v] of Object.entries(d)) { exigir(!/tel[eé]fono|phone/i.test(k)); sinTelefono(v); }
    };
    for (const rol of ROLES) {
      const r = await pedir(rol, 'token?grant_type=password', 'POST', {
        email: identidades[rol].email, password: identidades[rol].password,
      }, true);
      if (!r.ok || !r.data?.access_token || !r.data?.user?.id) {
        salida(`FALLA login ${rol}`); salida('0/10 verificaciones OK'); return 1;
      }
      exigir(r.data.user.id === identidades[rol].id);
      sesiones[rol] = r.data;
    }
    if (new Set(ROLES.map(r => sesiones[r].user.id)).size !== ROLES.length) {
      salida('FALLA sesiones distintas'); salida('0/10 verificaciones OK'); return 1;
    }
    const usuario = sesiones.repartidor.user.id;
    let documentos, sub, entrega, tarifa, ok = 0;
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
          // Nadie más lee ni firma URL reutilizables con su JWT, ni siquiera el revisor autorizado.
          for (const rol of ['tienda2', 'operador']) {
            rechazadoStorage(await objeto(rol, `authenticated/repartidor-documentos/${ruta}`));
            rechazadoStorage(await objeto(rol, `sign/repartidor-documentos/${ruta}`, 'POST', { expiresIn: 60 }));
          }
        }
        rechazadoStorage(await objeto('repartidor', `repartidor-documentos/${sesiones.cliente.user.id}/identificacion-${randomUUID()}.pdf`, 'POST', archivo, true));
        rechazadoStorage(await objeto('repartidor', `repartidor-documentos/${usuario}/identificacion-${randomUUID()}.exe`, 'POST', archivo, true));
        p = await panel(); documentos = ['identificacion', 'licencia'].map(t => p.documentos.find(d => d.tipo === t));
        exigir(documentos.every(d => d?.id));
        // El revisor obtiene el archivo por la función auditada; otro negocio no.
        const visto = await documento('operador', documentos[0].id);
        exigir(visto.ok && visto.bytes === archivo.length && visto.noStore, 'revisor recibe el documento con no-store');
        exigir(!(await documento('tienda2', documentos[0].id)).ok, 'otro negocio no obtiene documentos');
        const accesos = filas(await pedir('operador', `delivery_documentos_accesos?documento_id=eq.${documentos[0].id}&select=actor,motivo`));
        exigir(accesos.some(a => a.actor === sesiones.operador.user.id && a.motivo === 'revision_documental'), 'acceso del revisor auditado');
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
        tarifa = { base: 40, por_km: 5, minimo: 40, porcentaje: 75 };
        tarifa.id = dato(await rpc('tienda', 'negocio_guardar_tarifa_delivery', { p_refaccionaria_id: 1, p_modalidad: 'envio_directo', p_base: tarifa.base, p_por_km: tarifa.por_km, p_minimo: tarifa.minimo, p_porcentaje: tarifa.porcentaje }));
        exigir(Number.isInteger(Number(tarifa.id)) && Number(tarifa.id) > 0, 'tarifa del negocio sin id');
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
        denegado(await rpc('cliente', 'negocio_solicitar_repartidor', { p_sub_orden_id: sub }));
        dato(await rpc('tienda', 'negocio_solicitar_repartidor', { p_sub_orden_id: sub }));
        // Idempotente: repetir la solicitud no crea una segunda oferta.
        dato(await rpc('tienda', 'negocio_solicitar_repartidor', { p_sub_orden_id: sub }));
        const oferta = (await panel()).oferta;
        exigir(oferta?.id && Number(oferta.sub_orden_id) === Number(sub) && oferta.repartidor === usuario, 'oferta visible solo para el repartidor');
        exigir(Number(oferta.tarifa_id) === Number(tarifa.id), 'oferta con la tarifa del negocio');
        const ofertas = filas(await pedir('repartidor', `ofertas_entrega?sub_orden_id=eq.${sub}&select=id,estado`));
        exigir(ofertas.filter(o => o.estado === 'ofrecida').length === 1, 'una sola oferta vigente');
        entrega = dato(await rpc('repartidor', 'repartidor_aceptar_oferta', { p_oferta: oferta.id })); exigir(entrega, 'aceptación sin entrega');
        // Aceptación duplicada: la oferta ya no está vigente y no se crea otra entrega.
        exigir(!(await rpc('repartidor', 'repartidor_aceptar_oferta', { p_oferta: oferta.id })).ok, 'aceptación duplicada rechazada');
        const s = (await bandeja()).find(s => Number(s.sub_orden_id) === Number(sub));
        exigir(Number(s?.entrega?.id) === Number(entrega), 'entrega visible en la bandeja del negocio');
        const e = filas(await pedir('repartidor', `entregas?sub_orden_id=eq.${sub}&select=*`));
        exigir(e.length === 1 && Number(e[0].id) === Number(entrega), 'una sola entrega por sub-orden');
        // Regla de v2: con tarifa vigente, pago = max(mínimo, base + por_km × distancia_km) × porcentaje, redondeado a centavos.
        const km = Number(s.distancia_km ?? 0);
        exigir(Number.isFinite(km) && km >= 0, 'distancia de la sub-orden');
        const esperado = Math.round(Math.max(tarifa.minimo, tarifa.base + tarifa.por_km * km) * tarifa.porcentaje) / 100;
        exigir(Math.abs(Number(e[0].pago_repartidor) - esperado) < 0.005, 'pago_repartidor según la tarifa del negocio');
        exigir(Number(e[0].pago_repartidor) === Number(oferta.pago_repartidor), 'pago de la entrega igual al de la oferta');
        exigir(Number(e[0].tarifa_id) === Number(tarifa.id), 'entrega con la tarifa del negocio');

        for (const tabla of ['entregas', 'ofertas_entrega', 'repartidores']) {
          for (const rol of ['tienda2', 'cliente', 'tienda']) exigir(filas(await pedir(rol, `${tabla}?select=*`)).length === 0, 'RLS: otros actores no leen tablas de Delivery');
          const propias = filas(await pedir('repartidor', `${tabla}?select=*`));
          exigir(propias.length > 0 && propias.every(r => (tabla === 'repartidores' ? r.usuario_id : r.repartidor) === usuario), 'RLS: el repartidor solo ve lo propio');
          if (tabla === 'entregas') exigir(propias.some(r => Number(r.id) === Number(entrega)), 'RLS: el repartidor ve su entrega');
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
      ['limpieza segura y suspensión efectiva', async () => {
        dato(await rpc('repartidor', 'repartidor_disponibilidad', { p_disponible: false }));
        exigir((await panel()).perfil.disponible === false);
        // Criterio de la Fase 3: tras suspender, el access token previo ya no sirve en RPC, tablas ni Storage.
        dato(await rpc('admin', 'admin_suspender_cuenta', { p_usuario: usuario, p_motivo: 'E2E: verificación de suspensión' }));
        denegado(await rpc('repartidor', 'repartidor_mi_panel'));
        exigir(!(await pedir('repartidor', 'entregas?select=id')).ok, 'tabla rechazada con token previo');
        rechazadoStorage(await objeto('repartidor', `authenticated/repartidor-documentos/${documentos[0].archivo_ruta}`));
        rechazadoStorage(await objeto('repartidor', `repartidor-documentos/${usuario}/identificacion-${randomUUID()}.pdf`, 'POST', archivo, true));
        exigir((await documento('operador', documentos[0].id)).ok, 'el revisor conserva el acceso auditado');
        // Revocación de sesión sin suspender: tras cerrar sesión en todos los dispositivos, el token previo no sirve.
        exigir((await pedir('cliente', 'pedidos?select=id')).ok, 'cliente opera antes de cerrar sesión');
        const salir = await fetch(`${url.origin}/auth/v1/logout?scope=global`, { method: 'POST', signal: AbortSignal.timeout(30000),
          headers: { apikey: env.E2E_SUPABASE_ANON_KEY, Authorization: `Bearer ${sesiones.cliente.access_token}` } });
        exigir(salir.ok, 'cierre de sesión global');
        exigir(!(await pedir('cliente', 'pedidos?select=id')).ok, 'token previo rechazado tras cerrar sesión');
        exigir(!(await documento('cliente', documentos[0].id)).ok, 'documento rechazado con token revocado');
      }],
    ];
    for (const [i, [titulo, fn]] of pasos.entries()) {
      ultimoError = null;
      try { exigir(!interrumpido, 'interrumpido'); await fn(); exigir(!interrumpido, 'interrumpido'); ok++; salida(`PASA ${i + 1}: ${titulo}`); }
      catch (error) {
        salida(`FALLA ${i + 1}: ${titulo} — ${error instanceof Comprobacion ? error.message : 'error interno del script'}`);
        if (ultimoError) salida(`  última respuesta no exitosa: ${ultimoError}`);
        break;
      }
    }
    salida(`${ok}/10 verificaciones OK`);
    return ok === 10 && !interrumpido ? 0 : 1;
  } catch { salida(`FALLA preparación o ejecución en: ${faseE2E}`); salida('0/10 verificaciones OK'); return 1; }
  finally {
    await limpiar();
    señales.removeListener('SIGINT', interrumpir);
    if (!limpiezaOK) return 1;
    if (interrumpido) return 130;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await ejecutar();
