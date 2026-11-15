// AT-CAT-10 · E2E de fotos de catálogo en STAGING por HTTP real (Auth, Storage y RPC), con identidades y productos
// temporales. Lo invoca `staging-orquestador.sh e2e-fotos` (credenciales por entorno, salida saneada).
// Limpieza siempre: archivos, filas de fotos y productos temporales; identidades bloqueadas; la auditoría se conserva.
import { deflateSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { REF, validarConfiguracion, crearAdministracion, psqlStaging, limpiarStaging, exigir } from './e2e-comun.mjs';

const env = process.env;
const url = validarConfiguracion(env);
const salida = (l) => console.log(l);
const identidades = {}, sesiones = {};
const admin = crearAdministracion({ url, env, fetch, salida, limpiarBD: () => limpiarStaging(env), identidades, sesiones });
const resultados = [];
const paso = async (nombre, fn) => {
  try { await fn(); resultados.push([nombre, 'PASA']); salida(`PASA  ${nombre}`); }
  catch (e) { resultados.push([nombre, 'FALLA']); salida(`FALLA ${nombre}: ${String(e.message).slice(0, 160)}`); }
};

// PNG válido generado aquí (sin dependencias): `bytesObjetivo` añade datos aleatorios incompresibles.
function png(lado = 8, bytesObjetivo = 0) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const bloque = (tipo, datos) => { const t = Buffer.from(tipo); const l = Buffer.alloc(4); l.writeUInt32BE(datos.length);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, datos]))); return Buffer.concat([l, t, datos, c]); };
  const ancho = bytesObjetivo ? Math.ceil(Math.sqrt(bytesObjetivo / 3)) : lado;
  const crudo = Buffer.alloc((ancho * 3 + 1) * ancho);
  for (let i = 0; i < crudo.length; i++) crudo[i] = bytesObjetivo ? (Math.random() * 256) | 0 : (i % 7) * 30;
  for (let y = 0; y < ancho; y++) crudo[y * (ancho * 3 + 1)] = 0;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(ancho, 0); ihdr.writeUInt32BE(ancho, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloque('IHDR', ihdr), bloque('IDAT', deflateSync(crudo, { level: 0 })), bloque('IEND', Buffer.alloc(0))]);
}
const GIF = Buffer.from('474946383961010001000000002c00000000010001000002024401003b', 'hex');

async function http(ruta, { metodo = 'GET', papel = null, cuerpo, tipo = 'application/json' } = {}) {
  const token = papel ? sesiones[papel].access_token : env.E2E_SUPABASE_ANON_KEY;
  const res = await fetch(`${url.origin}${ruta}`, { method: metodo, signal: AbortSignal.timeout(30000),
    headers: { apikey: env.E2E_SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, ...(cuerpo === undefined ? {} : { 'Content-Type': tipo }) },
    ...(cuerpo === undefined ? {} : { body: Buffer.isBuffer(cuerpo) ? cuerpo : JSON.stringify(cuerpo) }) });
  const texto = await res.text();
  let datos = null; try { datos = JSON.parse(texto); } catch { datos = texto; }
  return { status: res.status, datos, bytes: texto.length };
}
const rpc = (papel, fn, args) => http(`/rest/v1/rpc/${fn}`, { metodo: 'POST', papel, cuerpo: args });
const subir = (papel, ruta, datos, tipo = 'image/png') => http(`/storage/v1/object/catalogo-fotos/${ruta}`, { metodo: 'POST', papel, cuerpo: datos, tipo });
const firmar = (papel, ruta) => http(`/storage/v1/object/sign/catalogo-fotos/${ruta}`, { metodo: 'POST', papel, cuerpo: { expiresIn: 60 } });
const ok = (r, que) => exigir(r.status >= 200 && r.status < 300, `${que}: HTTP ${r.status} ${JSON.stringify(r.datos).slice(0, 120)}`);
const rechazado = (r, que) => exigir(r.status >= 400, `${que}: se esperaba rechazo y llegó HTTP ${r.status}`);

const temporales = { productos: [], rutas: [] };
const rutaDe = (ref, prod) => { const r = `${ref}/${prod}/${randomUUID()}.png`; temporales.rutas.push(r); return r; };

// Modos auxiliares para la verificación en navegador (`e2e-fotos aprobar-qa|limpiar-qa`):
//  aprobar-qa: un superadmin temporal otorga revisar_catalogo a un revisor temporal, que aprueba SOLO las fotos
//              pendientes subidas por una cuenta temporal de tienda. Las identidades se bloquean con qa-navegador limpiar.
//  limpiar-qa: borra archivos y filas de fotos subidas por cuentas temporales (la auditoría se conserva).
const FOTOS_QA = `SELECT f.id||'|'||f.ruta||'|'||f.estado FROM public.producto_fotos f JOIN auth.users u ON u.id=f.subida_por
  WHERE u.email ~ '^autotech-e2e-tienda-[0-9a-f-]{36}@example\\.com$'`;
const modoQa = process.argv[2];
// control-ia (AT-SEC-7): controles de consumo de asesor-ia SIN llamar al proveedor. Toda solicitud a la función se
// diseña para que el control la rechace ANTES del proveedor y, como red de seguridad, el presupuesto global diario está
// en 0 durante toda la prueba (se exige al empezar). La concurrencia se prueba con las RPC en la base, con usuarios
// sintéticos. Al final se restaura la configuración propuesta y se borran solo los datos de esta prueba.
const CONFIG_PROPUESTA = `activo=true, zona_horaria='America/Mexico_City', usuario_por_minuto=6, usuario_por_dia=40, usuario_visuales_dia=5,
  usuario_tokens_dia=250000, usuario_simultaneas=2, global_por_dia=300, global_tokens_dia=1000000, global_usd_dia=1.0000, global_usd_mes=15.0000,
  global_simultaneas=10, tokens_por_imagen=2560, max_tokens_reserva=40000, vigencia_reserva_s=120, actualizado=now()`;
const SINTETICOS = ['00000000-0000-4000-8000-00000000c701', '00000000-0000-4000-8000-00000000c702', '00000000-0000-4000-8000-00000000c703'];
if (modoQa === 'control-ia') {
  let c = 1;
  const sql = async (consulta) => (await psqlStaging(env, ['-qAt', '-v', 'ON_ERROR_STOP=1', '-c', consulta])).stdout.trim();
  const sesion = async (rol) => {
    const r = await fetch(`${url.origin}/auth/v1/token?grant_type=password`, { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: env.E2E_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: identidades[rol].email, password: identidades[rol].password }) });
    exigir(r.ok, `inicio de sesión ${rol}`); sesiones[rol] = await r.json();
  };
  // Cuerpo mínimo válido; sin herramientas. Cada envío lleva su clave de idempotencia.
  const asesor = async (rol, { idempotencia = randomUUID().replaceAll('-', ''), foto = false } = {}) => {
    const parts = [{ text: 'prueba de control de consumo (no debe llegar al proveedor)' }];
    if (foto) parts.push({ inlineData: { mimeType: 'image/png', data: png(8).toString('base64') } });
    const res = await fetch(`${url.origin}/functions/v1/asesor-ia`, { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: env.E2E_SUPABASE_ANON_KEY, Authorization: `Bearer ${rol ? sesiones[rol].access_token : env.E2E_SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts }], idempotencia }) });
    return { status: res.status, datos: await res.json().catch(() => ({})) };
  };
  const espera = (r, estado, codigo, que) => exigir(r.status === estado && (codigo === null || r.datos.codigo === codigo),
    `${que}: se esperaba ${estado}${codigo ? ` ${codigo}` : ''} y llegó ${r.status} ${r.datos.codigo ?? ''}`);
  const dia = "(now() AT TIME ZONE (SELECT zona_horaria FROM privado.ia_config))::date";
  const reservarSql = (u, idem, extra = '') => `SELECT public.ia_reservar_consumo('${u}','${idem}','[{"proveedor":"groq","modelo":"openai/gpt-oss-120b"}]'::jsonb,1000,0,100)${extra};`;
  const antesDeFuncion = new Date().toISOString();
  try {
    exigir(env.STAGING_DB_URL?.includes(REF), 'solo staging');
    exigir((await sql('SELECT global_usd_dia FROM privado.ia_config')) === '0.0000', 'red de seguridad: global_usd_dia debe ser 0 antes de empezar');
    exigir((await sql('SELECT count(*) FROM privado.ia_reservas')) === '0', 'staging debe empezar sin reservas');
    await admin.crearIdentidad('cliente', 'cliente'); await admin.crearIdentidad('operador', 'cliente'); await admin.crearIdentidad('admin', 'superadmin');
    for (const rol of ['cliente', 'operador', 'admin']) await sesion(rol);
    const cliente = identidades.cliente.id;

    await paso('sin sesión → 401', async () => espera(await asesor(null), 401, null, 'anónimo'));
    await paso('cuenta no autorizada en staging → 403', async () => espera(await asesor('operador'), 403, null, 'operador'));
    await paso('presupuesto global agotado → 503 presupuesto_global (mensaje global)', async () => {
      const r = await asesor('cliente'); espera(r, 503, 'presupuesto_global', 'global');
      exigir(/capacidad disponible por hoy/.test(r.datos.error), 'mensaje global');
    });
    await paso('pausa global → 503 ia_desactivada', async () => {
      await sql('UPDATE privado.ia_config SET activo=false');
      try { espera(await asesor('cliente'), 503, 'ia_desactivada', 'pausa'); } finally { await sql('UPDATE privado.ia_config SET activo=true'); }
    });
    await paso('límite personal diario → 429 limite_usuario_dia (mensaje personal)', async () => {
      await sql(`INSERT INTO privado.ia_contadores(ambito,periodo,inicio,solicitudes) VALUES('${cliente}','dia',${dia},(SELECT usuario_por_dia FROM privado.ia_config))
        ON CONFLICT (ambito,periodo,inicio) DO UPDATE SET solicitudes=excluded.solicitudes`);
      const r = await asesor('cliente'); espera(r, 429, 'limite_usuario_dia', 'personal');
      exigir(/tu límite diario/.test(r.datos.error), 'mensaje personal');
    });
    await paso('límite personal de fotos → 429 limite_usuario_visual', async () => {
      await sql(`UPDATE privado.ia_contadores SET solicitudes=0, visuales=(SELECT usuario_visuales_dia FROM privado.ia_config) WHERE ambito='${cliente}'`);
      espera(await asesor('cliente', { foto: true }), 429, 'limite_usuario_visual', 'fotos');
    });
    await paso('idempotencia en la función: repetida → 409, en curso → 409', async () => {
      await sql(`INSERT INTO privado.ia_reservas(usuario,idempotencia,proveedor,modelo,es_visual,tokens_entrada_est,tokens_salida_max,tokens_reservados,costo_reservado_usd,estado,intentos,dia,mes,vence)
        VALUES('${cliente}','controlrepetida01','groq','openai/gpt-oss-120b',false,1,1,2,0,'completada','[]',${dia},date_trunc('month',${dia})::date,now()),
              ('${cliente}','controlencurso001','groq','openai/gpt-oss-120b',false,1,1,2,0,'reservada',NULL,${dia},date_trunc('month',${dia})::date,now()+interval '1 hour')`);
      espera(await asesor('cliente', { idempotencia: 'controlrepetida01' }), 409, 'solicitud_repetida', 'repetida');
      espera(await asesor('cliente', { idempotencia: 'controlencurso001' }), 409, 'solicitud_en_curso', 'en curso');
      await sql(`DELETE FROM privado.ia_reservas WHERE usuario='${cliente}' AND idempotencia IN ('controlrepetida01','controlencurso001')`);
    });
    await paso('control no disponible → 503 control_no_disponible (sin llamar al proveedor)', async () => {
      await sql('REVOKE EXECUTE ON FUNCTION public.ia_reservar_consumo(uuid,text,jsonb,integer,integer,integer) FROM service_role');
      try {
        const r = await asesor('cliente'); espera(r, 503, 'control_no_disponible', 'control caído');
        exigir(!/postgres|rpc|permission|service/i.test(JSON.stringify(r.datos)), 'sin detalles internos');
      } finally { await sql('GRANT EXECUTE ON FUNCTION public.ia_reservar_consumo(uuid,text,jsonb,integer,integer,integer) TO service_role'); }
      exigir((await sql("SELECT has_function_privilege('service_role','public.ia_reservar_consumo(uuid,text,jsonb,integer,integer,integer)','EXECUTE')")) === 't', 'permiso restaurado');
    });
    await paso('ninguna solicitud a la función creó una reserva', async () =>
      exigir((await sql(`SELECT count(*) FROM privado.ia_reservas WHERE usuario='${cliente}'`)) === '0', 'reservas del cliente'));
    await paso('cliente no puede reservar, cerrar, leer tablas ni ver el resumen; superadmin sí ve el resumen', async () => {
      rechazado(await rpc('cliente', 'ia_reservar_consumo', { p_usuario: cliente, p_idempotencia: 'abcdefgh1', p_candidatos: [{ proveedor: 'groq', modelo: 'x' }], p_tokens_texto: 1, p_imagenes: 0, p_max_salida: 1 }), 'reservar');
      rechazado(await rpc('cliente', 'ia_finalizar_consumo', { p_reserva: randomUUID(), p_intentos: [] }), 'cerrar');
      rechazado(await http('/rest/v1/ia_config', { papel: 'cliente' }), 'leer config');
      const resumenCliente = await rpc('cliente', 'admin_consumo_ia', { p_dias: 7 });
      rechazado(resumenCliente, 'resumen como cliente');
      const resumen = await rpc('admin', 'admin_consumo_ia', { p_dias: 7 }); ok(resumen, 'resumen como superadmin');
      exigir(resumen.datos.config && Array.isArray(resumen.datos.tarifas) && resumen.datos.tarifas.length === 4, 'contenido del resumen');
    });
    // Concurrencia en la base (sin la función): ventana breve con presupuesto global abierto solo para usuarios sintéticos.
    await paso('concurrencia: 10 reservas simultáneas con tope 3 → exactamente 3; cierres paralelos cuentan una vez; misma clave una vez', async () => {
      await sql('UPDATE privado.ia_config SET global_usd_dia=1, usuario_simultaneas=3');
      try {
        const res = await Promise.all(Array.from({ length: 10 }, (_, n) => sql(reservarSql(SINTETICOS[0], `concurrencia${String(n).padStart(3, '0')}`))));
        const aceptadas = res.map((t) => JSON.parse(t)).filter((r) => r.ok);
        exigir(aceptadas.length === 3, `aceptadas ${aceptadas.length}`);
        const intentos = `'[{"proveedor":"groq","modelo":"openai/gpt-oss-120b","resultado":"sin_consumo"}]'::jsonb`;
        const cierres = await Promise.all(Array.from({ length: 6 }, () => sql(`SELECT public.ia_finalizar_consumo('${aceptadas[0].reserva}',${intentos})`)));
        exigir(cierres.map((t) => JSON.parse(t)).filter((r) => !r.repetido).length === 1, 'un solo cierre efectivo');
        const misma = await Promise.all(Array.from({ length: 6 }, () => sql(reservarSql(SINTETICOS[1], 'mismaclave0001'))));
        exigir(misma.map((t) => JSON.parse(t)).filter((r) => r.ok).length === 1, 'misma clave');
        exigir((await sql(`SELECT solicitudes FROM privado.ia_contadores WHERE ambito='${SINTETICOS[1]}'`)) === '1', 'contador de la misma clave');
        const sinTarifa = JSON.parse(await sql(`SELECT public.ia_reservar_consumo('${SINTETICOS[2]}','sintarifa0001','[{"proveedor":"otro","modelo":"sin-tarifa"}]'::jsonb,1000,0,100)`));
        exigir(sinTarifa.ok && Number(sinTarifa.costo_reservado_usd) > 0, 'modelo sin tarifa no cuesta cero');
      } finally { await sql('UPDATE privado.ia_config SET global_usd_dia=0, usuario_simultaneas=2'); }
    });
    c = resultados.every(([, r]) => r === 'PASA') ? 0 : 1;
  } catch (e) { salida(`FALLA control-ia: ${String(e.message).slice(0, 160)}`); }
  // Limpieza: datos de esta prueba (usuarios sintéticos y cuentas temporales) y configuración propuesta.
  try {
    const ajenas = await sql(`SELECT count(*) FROM privado.ia_reservas WHERE usuario NOT IN (${[...SINTETICOS, ...Object.values(identidades).map((x) => x.id)].map((u) => `'${u}'`).join(',') || "'00000000-0000-0000-0000-000000000000'"})`);
    exigir(ajenas === '0', `hay ${ajenas} reservas ajenas a la prueba: no se tocan los contadores globales`);
    await sql(`BEGIN; DELETE FROM privado.ia_reservas; DELETE FROM privado.ia_contadores; UPDATE privado.ia_config SET ${CONFIG_PROPUESTA}; COMMIT;`);
    salida(`configuración restaurada: ${await sql("SELECT activo||' usd_dia='||global_usd_dia||' simultaneas='||usuario_simultaneas FROM privado.ia_config")} · reservas=${await sql('SELECT count(*) FROM privado.ia_reservas')} · contadores=${await sql('SELECT count(*) FROM privado.ia_contadores')}`);
    salida(`ventana sin proveedor desde ${antesDeFuncion}`);
  } catch (e) { c = 1; salida(`FALLA restauración: ${String(e.message).slice(0, 160)}`); }
  if (!(await admin.limpiar())) c = 1;
  process.exit(c);
}
// sondeo-ia: ¿hay clave de proveedor en asesor-ia de staging? Cuerpo vacío: la función responde 500 (sin proveedor)
// o 400 (contents inválido) ANTES de cualquier llamada a Groq/Gemini. Costo cero. Limpia su identidad al terminar.
if (modoQa === 'sondeo-ia') {
  let c = 1;
  try {
    exigir(env.STAGING_DB_URL?.includes(REF), 'solo staging');
    await admin.crearIdentidad('cliente', 'cliente');
    const r = await fetch(`${url.origin}/auth/v1/token?grant_type=password`, { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: env.E2E_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: identidades.cliente.email, password: identidades.cliente.password }) });
    exigir(r.ok, 'inicio de sesión'); sesiones.cliente = await r.json();
    const llamar = (origen) => fetch(`${url.origin}/functions/v1/asesor-ia`, { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: env.E2E_SUPABASE_ANON_KEY, Authorization: `Bearer ${sesiones.cliente.access_token}`, 'Content-Type': 'application/json', ...(origen ? { Origin: origen } : {}) }, body: '{}' });
    const ajeno = await llamar('https://sitio-ajeno.example');
    salida(`origen no permitido → HTTP ${ajeno.status}`);
    for (const o of ['http://127.0.0.1:5501', 'http://localhost:5501', 'http://127.0.0.1:5510', 'http://localhost:5510']) salida(`origen ${o} → HTTP ${(await llamar(o)).status}`);
    const prueba = await llamar(null);
    const cuerpo = await prueba.json().catch(() => ({}));
    salida(`sondeo (cuerpo vacío) → HTTP ${prueba.status} · ${String(cuerpo.error ?? '').slice(0, 80)}`);
    salida(prueba.status === 500 ? 'RESULTADO: asesor-ia de staging NO tiene clave de proveedor configurada.'
      : prueba.status === 400 ? 'RESULTADO: hay al menos una clave de proveedor configurada (no se llamó al proveedor).' : 'RESULTADO: inesperado.');
    // Acceso al modelo visual con GET /models (sin generar texto ni consumir tokens); la clave no sale de la función.
    const visual = await fetch(`${url.origin}/functions/v1/asesor-ia`, { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: env.E2E_SUPABASE_ANON_KEY, Authorization: `Bearer ${sesiones.cliente.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sondeo: 'modelo_visual' }) });
    const datos = await visual.json().catch(() => ({}));
    salida(`modelo visual → HTTP ${visual.status} · ${JSON.stringify({ proveedor: datos.proveedor, modelo: datos.modelo, sondeo: datos.sondeo, codigo: datos.codigo })}`);
    c = 0;
  } catch (e) { salida(`FALLA sondeo-ia: ${String(e.message).slice(0, 160)}`); }
  if (!(await admin.limpiar())) c = 1;
  process.exit(c);
}
if (modoQa === 'aprobar-qa' || modoQa === 'limpiar-qa') {
  let salidaCodigo = 1;
  try {
    exigir(env.STAGING_DB_URL?.includes(REF), 'solo staging');
    const filas = (await psqlStaging(env, ['-c', FOTOS_QA])).stdout.trim().split('\n').filter(Boolean).map((l) => l.split('|'));
    if (modoQa === 'limpiar-qa') {
      for (const [, ruta] of filas) await fetch(`${url.origin}/storage/v1/object/catalogo-fotos/${ruta}`, { method: 'DELETE', signal: AbortSignal.timeout(30000),
        headers: { apikey: env.E2E_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.E2E_SERVICE_ROLE_KEY}` } }).catch(() => {});
      if (filas.length) await psqlStaging(env, ['-c', `DELETE FROM public.producto_fotos WHERE id IN (${filas.map(([id]) => `'${id}'`).join(',')})`]);
      const quedan = (await psqlStaging(env, ['-c', `SELECT (SELECT count(*) FROM storage.objects WHERE bucket_id='catalogo-fotos')||'|'||(SELECT count(*) FROM public.producto_fotos)`])).stdout.trim();
      salida(`Fotos de prueba eliminadas: ${filas.length} · restantes (archivos|filas): ${quedan}`);
      salidaCodigo = quedan === '0|0' ? 0 : 1;
    } else {
      const pendientes = filas.filter(([, , estado]) => estado === 'pendiente');
      exigir(pendientes.length > 0, 'no hay fotos pendientes de la cuenta temporal de tienda');
      for (const [rol, perfil] of [['admin', 'superadmin'], ['operador', 'cliente']]) await admin.crearIdentidad(rol, perfil);
      for (const rol of ['admin', 'operador']) {
        const r = await fetch(`${url.origin}/auth/v1/token?grant_type=password`, { method: 'POST', signal: AbortSignal.timeout(30000),
          headers: { apikey: env.E2E_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: identidades[rol].email, password: identidades[rol].password }) });
        exigir(r.ok, `inicio de sesión ${rol}`); sesiones[rol] = await r.json();
      }
      await admin.auditoria('e2e_fotos_aprobacion_qa');
      ok(await rpc('admin', 'admin_otorgar_permiso_interno', { p_usuario_id: identidades.operador.id, p_permiso: 'revisar_catalogo' }), 'otorgar');
      for (const [id] of pendientes) ok(await rpc('operador', 'interno_revisar_foto_producto', { p_foto_id: id, p_aprobar: true }), 'aprobar');
      salida(`Aprobadas por el revisor temporal: ${pendientes.length}`);
      salidaCodigo = 0;
    }
  } catch (e) { salida(`FALLA ${modoQa}: ${String(e.message).slice(0, 160)}`); }
  process.exit(salidaCodigo);
}

let codigo = 1;
try {
  exigir(env.STAGING_DB_URL?.includes(REF), 'solo staging');
  for (const [rol, perfil] of [['tienda', 'empleado'], ['tienda2', 'empleado'], ['cliente', 'cliente'], ['admin', 'superadmin'], ['operador', 'cliente']]) {
    await admin.crearIdentidad(rol, perfil);
  }
  await admin.servicio('/rest/v1/personal_refaccionaria', 'POST', { usuario_id: identidades.tienda.id, refaccionaria_id: 1, rol_negocio: 'admin', activo: true, creado_por: null });
  await admin.servicio('/rest/v1/personal_refaccionaria', 'POST', { usuario_id: identidades.tienda2.id, refaccionaria_id: 2, rol_negocio: 'admin', activo: true, creado_por: null });
  for (const [ref, sku] of [[1, 'E2E-FOTOS-1'], [2, 'E2E-FOTOS-2']]) {
    const [p] = await admin.servicio('/rest/v1/productos', 'POST', { refaccionaria_id: ref, sku: `${sku}-${randomUUID().slice(0, 8)}`, numero_parte: sku,
      nombre: 'E2E · producto temporal de fotos', marca_pieza: 'Sin marca', categoria_id: 1, precio: 1, precio_venta_publico: 1, stock: 0, stock_actual: 0, activo: false, es_demo: true });
    temporales.productos.push(p.id);
  }
  await admin.auditoria('e2e_fotos_preparacion');
  for (const rol of Object.keys(identidades)) {
    const r = await fetch(`${url.origin}/auth/v1/token?grant_type=password`, { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { apikey: env.E2E_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: identidades[rol].email, password: identidades[rol].password }) });
    exigir(r.ok, `inicio de sesión ${rol}`); sesiones[rol] = await r.json();
  }
  const [p1, p2] = temporales.productos;
  const imagen = png();

  await paso('anónimo no puede subir', async () => rechazado(await subir(null, rutaDe(1, p1), imagen), 'anónimo'));
  await paso('cliente no puede subir', async () => rechazado(await subir('cliente', rutaDe(1, p1), imagen), 'cliente'));
  await paso('vendedor de otra tienda no puede subir al producto ajeno', async () => {
    rechazado(await subir('tienda2', rutaDe(1, p1), imagen), 'otra tienda');
    rechazado(await subir('tienda2', rutaDe(2, p1), imagen), 'ruta manipulada');
  });
  await paso('formato y tamaño no permitidos', async () => {
    rechazado(await subir('tienda', rutaDe(1, p1).replace('.png', '.gif'), GIF, 'image/gif'), 'gif');
    rechazado(await subir('tienda', rutaDe(1, p1), png(0, 1_200_000)), 'más de 1 MB');
  });
  const r1 = rutaDe(1, p1);
  let foto1;
  await paso('subida y registro autorizados quedan pendientes', async () => {
    ok(await subir('tienda', r1, imagen), 'subida');
    rechazado(await rpc('tienda', 'negocio_registrar_foto_producto', { p_producto_id: p1, p_ruta: r1, p_origen: 'propia', p_fuente: null, p_declaracion_exacta: false }), 'sin declaración');
    rechazado(await rpc('tienda2', 'negocio_registrar_foto_producto', { p_producto_id: p1, p_ruta: r1, p_origen: 'propia', p_fuente: null, p_declaracion_exacta: true }), 'otra tienda registra');
    const r = await rpc('tienda', 'negocio_registrar_foto_producto', { p_producto_id: p1, p_ruta: r1, p_origen: 'propia', p_fuente: null, p_declaracion_exacta: true });
    ok(r, 'registro'); foto1 = r.datos.id; exigir(r.datos.estado === 'pendiente');
  });
  await paso('pendiente privada: anónimo, cliente y otra tienda no la leen; el negocio sí', async () => {
    rechazado(await firmar(null, r1), 'firma anónima');
    rechazado(await firmar('cliente', r1), 'firma cliente');
    rechazado(await firmar('tienda2', r1), 'firma otra tienda');
    ok(await firmar('tienda', r1), 'firma del negocio');
    const publica = await http(`/rest/v1/producto_fotos?select=id&producto_id=eq.${p1}`);
    exigir(Array.isArray(publica.datos) && publica.datos.length === 0, 'fila pendiente visible al público');
    rechazado(await rpc('tienda2', 'negocio_fotos_producto', { p_producto_id: p1 }), 'otra tienda lista');
  });
  await paso('aprobación solo con permiso legítimo, nunca propia', async () => {
    rechazado(await rpc('tienda', 'interno_revisar_foto_producto', { p_foto_id: foto1, p_aprobar: true }), 'el vendedor aprueba');
    rechazado(await rpc('operador', 'interno_revisar_foto_producto', { p_foto_id: foto1, p_aprobar: true }), 'operador sin permiso');
    rechazado(await rpc('tienda', 'admin_otorgar_permiso_interno', { p_usuario_id: identidades.operador.id, p_permiso: 'revisar_catalogo' }), 'vendedor otorga');
    ok(await rpc('admin', 'admin_otorgar_permiso_interno', { p_usuario_id: identidades.operador.id, p_permiso: 'revisar_catalogo' }), 'superadmin otorga');
    const cola = await rpc('operador', 'interno_fotos_pendientes', { p_limite: 50 }); ok(cola, 'cola');
    exigir(cola.datos.some((f) => f.id === foto1), 'la foto está en la cola');
    ok(await firmar('operador', r1), 'el revisor ve la pendiente');
    ok(await rpc('operador', 'interno_revisar_foto_producto', { p_foto_id: foto1, p_aprobar: true }), 'aprobar');
    const rAdmin = rutaDe(1, p1);
    ok(await subir('admin', rAdmin, imagen), 'superadmin sube');
    const propia = await rpc('admin', 'negocio_registrar_foto_producto', { p_producto_id: p1, p_ruta: rAdmin, p_origen: 'propia', p_fuente: null, p_declaracion_exacta: true });
    ok(propia, 'registro superadmin');
    rechazado(await rpc('admin', 'interno_revisar_foto_producto', { p_foto_id: propia.datos.id, p_aprobar: true }), 'aprobar la propia');
    ok(await rpc('operador', 'interno_revisar_foto_producto', { p_foto_id: propia.datos.id, p_aprobar: false, p_motivo: 'Prueba E2E: rechazo con motivo' }), 'rechazar');
  });
  await paso('aprobada: visible al público por URL firmada y en la tabla (columnas mínimas)', async () => {
    const f = await firmar(null, r1); ok(f, 'firma pública');
    const archivo = await fetch(`${url.origin}/storage/v1${f.datos.signedURL}`, { signal: AbortSignal.timeout(30000) });
    exigir(archivo.ok && (await archivo.arrayBuffer()).byteLength === imagen.length, 'descarga de la aprobada');
    const publica = await http(`/rest/v1/producto_fotos?select=id,ruta,orden,origen&producto_id=eq.${p1}`);
    exigir(publica.datos.length === 1 && publica.datos[0].id === foto1, 'solo la aprobada es pública');
    rechazado(await http(`/rest/v1/producto_fotos?select=subida_por&producto_id=eq.${p1}`), 'columnas privadas');
  });
  await paso('límite de 8 fotos activas', async () => {
    for (let n = 0; n < 7; n++) {
      const r = rutaDe(1, p1); ok(await subir('tienda', r, imagen), `subida ${n}`);
      ok(await rpc('tienda', 'negocio_registrar_foto_producto', { p_producto_id: p1, p_ruta: r, p_origen: 'propia', p_fuente: null, p_declaracion_exacta: true }), `registro ${n}`);
    }
    const extra = rutaDe(1, p1); ok(await subir('tienda', extra, imagen), 'subida 9');
    const r = await rpc('tienda', 'negocio_registrar_foto_producto', { p_producto_id: p1, p_ruta: extra, p_origen: 'propia', p_fuente: null, p_declaracion_exacta: true });
    rechazado(r, 'novena'); exigir(/Máximo 8/.test(JSON.stringify(r.datos)), 'mensaje de límite');
    ok(await http(`/storage/v1/object/catalogo-fotos/${extra}`, { metodo: 'DELETE', papel: 'tienda' }), 'borrar el archivo sin registro');
  });
  await paso('orden, retiro y borrado autorizados; archivo activo no se borra', async () => {
    const lista = (await rpc('tienda', 'negocio_fotos_producto', { p_producto_id: p1 })).datos.filter((f) => ['pendiente', 'aprobada'].includes(f.estado));
    ok(await rpc('tienda', 'negocio_ordenar_fotos_producto', { p_producto_id: p1, p_ids: lista.map((f) => f.id).reverse() }), 'ordenar');
    rechazado(await rpc('tienda2', 'negocio_retirar_foto_producto', { p_foto_id: foto1 }), 'otra tienda retira');
    const borrarActivo = await http(`/storage/v1/object/catalogo-fotos/${r1}`, { metodo: 'DELETE', papel: 'tienda' });
    exigir(borrarActivo.status >= 400, `el borrado de un archivo activo debió rechazarse (HTTP ${borrarActivo.status})`);
    ok(await firmar('tienda', r1), 'el archivo activo sigue existiendo');
    ok(await firmar(null, r1), 'sigue pública mientras está aprobada');
    ok(await rpc('tienda', 'negocio_retirar_foto_producto', { p_foto_id: foto1 }), 'retirar');
    rechazado(await firmar(null, r1), 'retirada deja de ser pública');
    ok(await http(`/storage/v1/object/catalogo-fotos/${r1}`, { metodo: 'DELETE', papel: 'tienda' }), 'borrar retirada');
  });
  await paso('catálogo e integridad: productos públicos siguen accesibles; fotos ligadas a su negocio', async () => {
    const productos = await http('/rest/v1/productos?select=id&activo=eq.true&limit=5'); ok(productos, 'catálogo anónimo');
    exigir(Array.isArray(productos.datos) && productos.datos.length > 0, 'catálogo con productos');
    const integridad = await psqlStaging(env, ['-qAt', '-c', `SELECT count(*) FROM public.producto_fotos f JOIN public.productos p ON p.id=f.producto_id
      WHERE f.producto_id IN (${temporales.productos.join(',')}) AND (f.refaccionaria_id<>p.refaccionaria_id OR split_part(f.ruta,'/',1)<>p.refaccionaria_id::text)`]);
    exigir(integridad.stdout.trim() === '0', 'fotos con negocio inconsistente');
  });
  codigo = resultados.every(([, e]) => e === 'PASA') ? 0 : 1;
} catch (e) {
  salida(`FALLA preparación: ${String(e.message).slice(0, 200)}`);
} finally {
  // Limpieza de fixtures: archivos (service role), filas de fotos y productos temporales (postgres); auditoría intacta.
  try {
    for (const r of temporales.rutas) await fetch(`${url.origin}/storage/v1/object/catalogo-fotos/${r}`, { method: 'DELETE', signal: AbortSignal.timeout(30000),
      headers: { apikey: env.E2E_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.E2E_SERVICE_ROLE_KEY}` } }).catch(() => {});
    if (temporales.productos.length) await psqlStaging(env, ['-v', 'ON_ERROR_STOP=1', '-c', `BEGIN;
      DELETE FROM public.producto_fotos WHERE producto_id IN (${temporales.productos.join(',')});
      DELETE FROM public.productos WHERE id IN (${temporales.productos.join(',')}) AND nombre='E2E · producto temporal de fotos' AND NOT activo;
      COMMIT;`]);
    const quedan = await psqlStaging(env, ['-qAt', '-c', `SELECT (SELECT count(*) FROM storage.objects WHERE bucket_id='catalogo-fotos')||'|'||(SELECT count(*) FROM public.producto_fotos)||'|'||(SELECT count(*) FROM public.productos WHERE nombre='E2E · producto temporal de fotos')`]);
    salida(`Fixtures restantes (archivos|fotos|productos): ${quedan.stdout.trim()}`);
  } catch { salida('FALLA limpieza de fixtures de fotos'); codigo = 1; }
  if (!(await admin.limpiar())) codigo = 1;
  salida(`Resumen: ${resultados.filter(([, e]) => e === 'PASA').length}/${resultados.length} PASA`);
  process.exitCode = codigo;
}
