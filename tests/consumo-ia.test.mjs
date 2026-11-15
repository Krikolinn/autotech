// AT-SEC-7 · Control comercial del consumo de IA (20261205). Postgres real local: límites por usuario y globales,
// idempotencia, cierre con consumo real o conservador, reservas vencidas, permisos, concurrencia y reversión exacta.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (f) => readFileSync(path.join(RAIZ, f), 'utf8');
const CADENA = [...leer('tests/salud-operativa.test.mjs').matchAll(/^  '([^']+\.sql)',$/gm)].map((m) => m[1])
  .filter((f) => !/2026120[56]/.test(f));   // 20261205 se aplica en la prueba (huella previa); 20261206 depende de ella
const MIGRACION = 'supabase/migrations/20261205_consumo_ia.sql';
const REVERSION = 'supabase/operaciones/reversion_consumo_ia_20261205.sql';

const binarios = buscarBinarios(), skip = binarios ? false : 'Faltan binarios PostgreSQL: no cuenta como aprobada.';
const prueba = (n, f) => test(n, { skip }, f);
let pg, huellaAntes;
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;   // usuarios de prueba
const ADMIN = U(900), CLIENTE = U(901);
const sql = (s, sesion = {}) => { const r = pg.ejecutar(s, sesion); assert.ok(r.ok, r.mensaje); return r.salida; };
const servicio = { rol: 'service_role' };
const TEXTO = `'[{"proveedor":"groq","modelo":"openai/gpt-oss-120b"}]'::jsonb`;
const VISUAL = `'[{"proveedor":"groq","modelo":"qwen/qwen3.8-27b"}]'::jsonb`;
let secuencia = 0;
const clave = () => `prueba${String(++secuencia).padStart(6, '0')}`;
const reservarSql = (usuario, { idem = clave(), candidatos = TEXTO, texto = 3000, imagenes = 0, salida = 1024 } = {}) =>
  `SELECT public.ia_reservar_consumo('${usuario}','${idem}',${candidatos},${texto},${imagenes},${salida});`;
const reservar = (usuario, opciones) => JSON.parse(sql(reservarSql(usuario, opciones), servicio));
const finalizar = (reserva, intentos) => JSON.parse(sql(`SELECT public.ia_finalizar_consumo('${reserva}','${JSON.stringify(intentos)}'::jsonb);`, servicio));
const contador = (ambito, periodo = 'dia') => JSON.parse(sql(`SELECT coalesce((SELECT to_jsonb(c) FROM privado.ia_contadores c
  WHERE ambito='${ambito}' AND periodo='${periodo}' ORDER BY inicio DESC LIMIT 1),'{"solicitudes":0,"visuales":0,"tokens":0,"costo_usd":0}');`));
const configurar = (campos) => sql(`UPDATE privado.ia_config SET ${Object.entries(campos).map(([k, v]) => `${k}=${v}`).join(',')};`);
const CONFIG_BASE = { activo: true, usuario_por_minuto: 1000, usuario_por_dia: 1000, usuario_visuales_dia: 1000, usuario_tokens_dia: 100000000,
  usuario_simultaneas: 1000, global_por_dia: 100000, global_tokens_dia: 1000000000, global_usd_dia: 100000, global_usd_mes: 100000, global_simultaneas: 1000 };
// Cada prueba parte de contadores y reservas vacíos y de límites amplios; solo ajusta el límite que verifica.
const limpio = (campos = {}) => { sql('TRUNCATE privado.ia_reservas, privado.ia_contadores;'); configurar({ ...CONFIG_BASE, ...campos }); };

const HUELLA = `SELECT md5(string_agg(x, E'\\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'rel '||c.oid::regclass||' '||c.relkind::text||' '||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'')
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind IN ('r','v')) s`;

before(async () => {
  if (skip) return;
  pg = await crearPostgresLocal({ binarios, archivos: CADENA.map((p) => path.join(RAIZ, p)) });
  sql(`INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ('${ADMIN}','admin@local.test',now()),('${CLIENTE}','cliente@local.test',now()) ON CONFLICT DO NOTHING;
    INSERT INTO public.profiles(id,rol) VALUES ('${ADMIN}','superadmin'),('${CLIENTE}','cliente') ON CONFLICT (id) DO UPDATE SET rol=excluded.rol;`);
  huellaAntes = sql(HUELLA);
  sql(leer(MIGRACION));
});
after(() => pg?.detener());

prueba('[consumo-ia] la configuración propuesta y las tarifas con fuente y fecha quedan sembradas', () => {
  const cfg = JSON.parse(sql('SELECT to_jsonb(c) FROM privado.ia_config c;'));
  assert.equal(cfg.activo, true);
  assert.equal(cfg.zona_horaria, 'America/Mexico_City');
  assert.equal(sql('SELECT count(*) FROM privado.ia_tarifas WHERE fuente !~ \'^https://\' OR consultada IS NULL;'), '0');
  assert.equal(sql("SELECT usd_millon_entrada||'/'||usd_millon_salida FROM privado.ia_tarifas WHERE modelo='qwen/qwen3.8-27b';"), '0.8000/4.0000');
});

prueba('[consumo-ia] reserva: suma solicitud, tokens y costo estimados a los tres contadores; distingue fotos', () => {
  limpio();
  const r = reservar(U(1), { texto: 3000, salida: 1000 });
  assert.equal(r.ok, true);
  assert.equal(r.tokens_reservados, 4000);
  // gpt-oss-120b: 3000 × 0.15 + 1000 × 0.60 por millón = 0.00105 USD
  assert.equal(Number(r.costo_reservado_usd), 0.00105);
  for (const ambito of ['global', U(1)]) assert.deepEqual({ ...contador(ambito), inicio: undefined, ambito: undefined, periodo: undefined },
    { solicitudes: 1, visuales: 0, tokens: 4000, costo_usd: 0.00105, inicio: undefined, ambito: undefined, periodo: undefined });
  assert.equal(contador('global', 'mes').tokens, 4000);
  const foto = reservar(U(1), { candidatos: VISUAL, texto: 3000, imagenes: 1, salida: 1000 });
  assert.equal(foto.tokens_reservados, 3000 + 2560 + 1000, 'cada foto reserva tokens_por_imagen');
  assert.equal(contador(U(1)).visuales, 1);
  // Cadena con respaldo más caro: se reserva el costo del candidato más caro.
  const cadena = reservar(U(1), { candidatos: `'[{"proveedor":"groq","modelo":"openai/gpt-oss-120b"},{"proveedor":"groq","modelo":"qwen/qwen3.8-27b"}]'::jsonb`, texto: 1000, salida: 1000 });
  assert.equal(Number(cadena.costo_reservado_usd), (1000 * 0.8 + 1000 * 4) / 1e6);
  // Modelo sin tarifa: se usa la más alta conocida, nunca cero.
  const desconocido = reservar(U(1), { candidatos: `'[{"proveedor":"x","modelo":"sin-tarifa"}]'::jsonb`, texto: 1000, salida: 1000 });
  assert.equal(Number(desconocido.costo_reservado_usd), (1000 * 0.8 + 1000 * 4) / 1e6);
});

prueba('[consumo-ia] límites del usuario: por minuto (con espera), simultáneas, por día, fotos y tokens', () => {
  limpio({ usuario_por_minuto: 2 });
  reservar(U(2)); reservar(U(2));
  const minuto = reservar(U(2));
  assert.equal(minuto.codigo, 'limite_usuario_minuto');
  assert.ok(minuto.reintentar_s >= 1 && minuto.reintentar_s <= 60);
  limpio({ usuario_simultaneas: 1 });
  const abierta = reservar(U(3));
  assert.equal(reservar(U(3)).codigo, 'limite_usuario_simultaneas');
  finalizar(abierta.reserva, [{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', resultado: 'ok', tokens_entrada: 100, tokens_salida: 10 }]);
  assert.equal(reservar(U(3)).ok, true, 'al cerrar la reserva se libera el cupo simultáneo');
  limpio({ usuario_por_dia: 2 });
  reservar(U(4)); reservar(U(4));
  assert.equal(reservar(U(4)).codigo, 'limite_usuario_dia');
  assert.equal(reservar(U(5)).ok, true, 'el límite es por usuario');
  limpio({ usuario_visuales_dia: 1 });
  assert.equal(reservar(U(6), { candidatos: VISUAL, imagenes: 1 }).ok, true);
  assert.equal(reservar(U(6), { candidatos: VISUAL, imagenes: 1 }).codigo, 'limite_usuario_visual');
  assert.equal(reservar(U(6)).ok, true, 'el texto sigue disponible al agotar las fotos');
  limpio({ usuario_tokens_dia: 9000 });
  assert.equal(reservar(U(7), { texto: 3000, salida: 1000 }).ok, true);
  assert.equal(reservar(U(7), { texto: 3000, salida: 1000 }).ok, true);
  assert.equal(reservar(U(7), { texto: 3000, salida: 1000 }).codigo, 'limite_usuario_tokens');
});

prueba('[consumo-ia] presupuesto global: solicitudes, tokens, USD por día y por mes, simultáneas y pausa', () => {
  limpio({ global_por_dia: 2 });
  reservar(U(10)); reservar(U(11));
  assert.equal(reservar(U(12)).codigo, 'presupuesto_global');
  limpio({ global_tokens_dia: 8000 });
  reservar(U(10), { texto: 3000, salida: 1000 }); reservar(U(11), { texto: 3000, salida: 1000 });
  assert.equal(reservar(U(12), { texto: 3000, salida: 1000 }).codigo, 'presupuesto_global');
  limpio({ global_usd_dia: 0.002 });
  reservar(U(10), { texto: 3000, salida: 1000 });
  assert.equal(reservar(U(11), { texto: 3000, salida: 1000 }).codigo, 'presupuesto_global', '2 × 0.00105 > 0.002');
  limpio({ global_usd_mes: 0.001 });
  assert.equal(reservar(U(10), { texto: 3000, salida: 1000 }).codigo, 'presupuesto_global');
  limpio({ global_simultaneas: 1 });
  reservar(U(10));
  const lleno = reservar(U(11));
  assert.equal(lleno.codigo, 'capacidad_global');
  assert.equal(lleno.reintentar_s, 10);
  limpio({ activo: false });
  assert.equal(reservar(U(10)).codigo, 'ia_desactivada');
  limpio();
  assert.equal(reservar(U(10), { texto: 39000, salida: 1024 }).codigo, 'solicitud_demasiado_grande');
  assert.equal(sql('SELECT count(*) FROM privado.ia_reservas;'), '0', 'las rechazadas no reservan nada');
});

prueba('[consumo-ia] cierre: consumo real, sin consumo libera tokens y costo, incierto conserva lo reservado', () => {
  limpio();
  const ok = reservar(U(20), { texto: 3000, salida: 1000 });
  const fin = finalizar(ok.reserva, [{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', resultado: 'ok', tokens_entrada: 2000, tokens_salida: 100 }]);
  assert.deepEqual({ estado: fin.estado, tokens: fin.tokens }, { estado: 'completada', tokens: 2100 });
  assert.equal(contador(U(20)).tokens, 2100);
  assert.equal(Number(contador(U(20)).costo_usd), (2000 * 0.15 + 100 * 0.6) / 1e6);
  assert.equal(contador(U(20)).solicitudes, 1);

  limpio();
  const rechazada = reservar(U(21), { texto: 3000, salida: 1000 });
  assert.equal(finalizar(rechazada.reserva, [{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', resultado: 'sin_consumo' }]).estado, 'sin_consumo');
  assert.deepEqual([contador(U(21)).tokens, Number(contador(U(21)).costo_usd), contador(U(21)).solicitudes], [0, 0, 1],
    'un rechazo del proveedor libera tokens y costo; la solicitud sigue contando contra abuso');

  limpio();
  const incierta = reservar(U(22), { texto: 3000, salida: 1000 });
  const res = finalizar(incierta.reserva, [{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', resultado: 'incierto' }]);
  assert.equal(res.estado, 'incierta');
  assert.equal(contador(U(22)).tokens, 4000, 'timeout o red: se conserva lo reservado');

  // Respaldo: un timeout (incierto) y luego éxito en otro modelo: se suman ambos.
  limpio();
  const respaldo = reservar(U(23), { candidatos: `'[{"proveedor":"groq","modelo":"openai/gpt-oss-120b"},{"proveedor":"groq","modelo":"qwen/qwen3.8-27b"}]'::jsonb`, texto: 3000, salida: 1000 });
  const ambos = finalizar(respaldo.reserva, [
    { proveedor: 'groq', modelo: 'openai/gpt-oss-120b', resultado: 'incierto' },
    { proveedor: 'groq', modelo: 'qwen/qwen3.8-27b', resultado: 'ok', tokens_entrada: 2500, tokens_salida: 200 }]);
  assert.deepEqual({ estado: ambos.estado, tokens: ambos.tokens }, { estado: 'completada', tokens: 4000 + 2700 });
  // «ok» sin conteo del proveedor: se toma lo reservado.
  limpio();
  const sinUso = reservar(U(24), { texto: 3000, salida: 1000 });
  assert.equal(finalizar(sinUso.reserva, [{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', resultado: 'ok' }]).tokens, 4000);
});

prueba('[consumo-ia] doble cierre y cierres concurrentes ajustan los contadores una sola vez', async () => {
  limpio();
  const r = reservar(U(30), { texto: 3000, salida: 1000 });
  const intentos = `'${JSON.stringify([{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', resultado: 'sin_consumo' }])}'::jsonb`;
  const cierres = await Promise.all(Array.from({ length: 6 }, () => pg.ejecutarAsync(`SELECT public.ia_finalizar_consumo('${r.reserva}',${intentos});`, servicio)));
  assert.ok(cierres.every((c) => c.ok), cierres.find((c) => !c.ok)?.mensaje);
  assert.equal(cierres.filter((c) => JSON.parse(c.salida).repetido).length, 5);
  assert.equal(contador(U(30)).tokens, 0);
  assert.equal(finalizar(r.reserva, [{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', resultado: 'ok', tokens_entrada: 9, tokens_salida: 9 }]).repetido, true);
  assert.equal(contador(U(30)).tokens, 0, 'un cierre tardío distinto no reescribe el resultado');
  assert.equal(finalizar('00000000-0000-4000-8000-000000000999', []).codigo, 'reserva_inexistente');
});

prueba('[consumo-ia] idempotencia: la misma clave nunca consume dos veces, ni en paralelo', async () => {
  limpio();
  const idem = clave();
  const r = reservar(U(40), { idem });
  assert.equal(reservar(U(40), { idem }).codigo, 'solicitud_en_curso');
  finalizar(r.reserva, [{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', resultado: 'ok', tokens_entrada: 10, tokens_salida: 1 }]);
  assert.equal(reservar(U(40), { idem }).codigo, 'solicitud_repetida');
  assert.equal(reservar(U(41), { idem }).ok, true, 'la clave es por usuario');
  limpio();
  const otra = clave();
  const paralelas = await Promise.all(Array.from({ length: 8 }, () => pg.ejecutarAsync(reservarSql(U(42), { idem: otra }), servicio)));
  assert.ok(paralelas.every((p) => p.ok), paralelas.find((p) => !p.ok)?.mensaje);
  assert.equal(paralelas.filter((p) => JSON.parse(p.salida).ok).length, 1);
  assert.equal(contador(U(42)).solicitudes, 1);
});

prueba('[consumo-ia] concurrencia: reservas simultáneas no atraviesan los límites del usuario ni el global', async () => {
  limpio({ usuario_simultaneas: 3 });
  const simultaneas = await Promise.all(Array.from({ length: 10 }, () => pg.ejecutarAsync(reservarSql(U(50)), servicio)));
  assert.ok(simultaneas.every((p) => p.ok), simultaneas.find((p) => !p.ok)?.mensaje);
  assert.equal(simultaneas.filter((p) => JSON.parse(p.salida).ok).length, 3);
  limpio({ usuario_por_dia: 4 });
  const diarias = await Promise.all(Array.from({ length: 10 }, () => pg.ejecutarAsync(reservarSql(U(51)), servicio)));
  assert.equal(diarias.filter((p) => p.ok && JSON.parse(p.salida).ok).length, 4);
  assert.equal(contador(U(51)).solicitudes, 4);
  limpio({ global_tokens_dia: 4 * 4024 });
  const globales = await Promise.all(Array.from({ length: 10 }, (_, n) => pg.ejecutarAsync(reservarSql(U(60 + n), { texto: 3000 }), servicio)));
  assert.equal(globales.filter((p) => p.ok && JSON.parse(p.salida).ok).length, 4);
  assert.equal(contador('global').tokens, 4 * 4024, 'el contador global coincide exactamente con lo reservado');
  assert.equal(Number(sql('SELECT sum(tokens_reservados) FROM privado.ia_reservas;')), 4 * 4024);
});

prueba('[consumo-ia] reservas abandonadas: vencen como inciertas, conservan lo reservado y se corrigen con el dato tardío', () => {
  limpio({ usuario_simultaneas: 1 });
  const r = reservar(U(70), { texto: 3000, salida: 1000 });
  sql(`UPDATE privado.ia_reservas SET vence = now() - interval '1 second' WHERE id='${r.reserva}';`);
  assert.equal(reservar(U(70)).ok, true, 'la vencida deja de ocupar el cupo simultáneo');
  assert.equal(sql(`SELECT estado FROM privado.ia_reservas WHERE id='${r.reserva}';`), 'incierta');
  assert.equal(contador(U(70)).tokens, 4000 + 4024, 'la vencida conserva sus tokens reservados');
  const tarde = finalizar(r.reserva, [{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', resultado: 'ok', tokens_entrada: 1000, tokens_salida: 50 }]);
  assert.equal(tarde.estado, 'completada');
  assert.equal(contador(U(70)).tokens, 4024 + 1050);
});

prueba('[consumo-ia] permisos: solo service_role reserva y cierra; tablas cerradas; resumen solo para superadmin', () => {
  limpio();
  for (const sesion of [{ rol: 'anon' }, { rol: 'authenticated', usuario: CLIENTE }]) {
    for (const s of [reservarSql(CLIENTE), `SELECT public.ia_finalizar_consumo('${U(1)}','[]'::jsonb);`,
      'SELECT count(*) FROM privado.ia_reservas;', 'SELECT count(*) FROM privado.ia_config;', 'UPDATE privado.ia_config SET activo=true;']) {
      const r = pg.ejecutar(s, sesion);
      assert.equal(r.ok, false, `${sesion.rol} no debe poder: ${s.slice(0, 60)}`);
      assert.match(r.mensaje, /permission denied|permiso denegado/);
    }
  }
  assert.equal(pg.ejecutar('SELECT count(*) FROM privado.ia_reservas;', servicio).ok, false, 'service_role usa solo las RPC');
  reservar(CLIENTE);
  const resumen = JSON.parse(sql('SELECT public.admin_consumo_ia(7);', { rol: 'authenticated', usuario: ADMIN }));
  assert.equal(resumen.por_modelo[0].solicitudes, 1);
  assert.equal(resumen.tarifas.length, 4);
  assert.ok(!JSON.stringify(resumen).includes(CLIENTE), 'el resumen no identifica usuarios');
  const ajeno = pg.ejecutar('SELECT public.admin_consumo_ia(7);', { rol: 'authenticated', usuario: CLIENTE });
  assert.equal(ajeno.ok, false);
  assert.match(ajeno.mensaje, /no_autorizado/);
  assert.equal(pg.ejecutar(`SELECT public.ia_reservar_consumo('${U(1)}','corta',${TEXTO},10,0,10);`, servicio).ok, false, 'clave de idempotencia inválida');
  assert.equal(pg.ejecutar(`SELECT public.ia_finalizar_consumo('${U(1)}','[{"resultado":"inventado"}]'::jsonb);`, servicio).ok, true, 'reserva inexistente se responde sin error');
});

prueba('[consumo-ia] reversión: se niega con reservas abiertas y luego deja la base exactamente como antes', () => {
  limpio();
  reservar(U(80));
  const negada = pg.ejecutar(leer(REVERSION));
  assert.equal(negada.ok, false);
  assert.match(negada.mensaje, /reservas de IA abiertas/);
  sql("UPDATE privado.ia_reservas SET estado='incierta';");
  sql(leer(REVERSION));
  assert.equal(sql(HUELLA), huellaAntes);
  sql(leer(MIGRACION));   // vuelve a aplicarse limpia
});

// Flujo del servidor sin Deno: consumo.js (cliente de las RPC) + ejecutarConRespaldo (proveedor simulado) + Postgres real.
prueba('[consumo-ia] flujo completo: reserva → proveedor → cierre real; timeout conserva, 429 libera, control caído no llama', async () => {
  const { crearControlConsumo, intentosDesdeMetricas, estimarTokensTexto } = await import('../supabase/functions/asesor-ia/consumo.js');
  const { ejecutarConRespaldo } = await import('../supabase/functions/asesor-ia/proveedores.js');
  // PostgREST simulado: /rest/v1/rpc/<nombre> con la clave de servicio → la RPC real como service_role.
  const postgrest = async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer clave-servicio-local');
    const nombre = url.split('/rpc/')[1];
    const p = JSON.parse(init.body);
    const consulta = nombre === 'ia_reservar_consumo'
      ? `SELECT public.ia_reservar_consumo('${p.p_usuario}','${p.p_idempotencia}','${JSON.stringify(p.p_candidatos)}'::jsonb,${p.p_tokens_texto},${p.p_imagenes},${p.p_max_salida});`
      : `SELECT public.ia_finalizar_consumo('${p.p_reserva}','${JSON.stringify(p.p_intentos)}'::jsonb);`;
    const r = pg.ejecutar(consulta, servicio);
    return { ok: r.ok, status: r.ok ? 200 : 400, json: async () => JSON.parse(r.salida) };
  };
  const control = crearControlConsumo({ url: 'http://local', claveServicio: 'clave-servicio-local', fetch: postgrest });
  const candidatos = [{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', clave: 'clave-groq-que-no-debe-salir' }];
  const solicitud = { contents: [{ role: 'user', parts: [{ text: 'balatas para versa 2019' }] }], tools: [] };
  const proveedor = (respuesta) => async (url, init) => respuesta(init);
  // Proveedor que nunca contesta: solo el AbortController de pedir() lo interrumpe (timeout).
  const nuncaResponde = (init) => new Promise((_, rechazar) => init.signal.addEventListener('abort', () => rechazar(Object.assign(new Error('abortada'), { name: 'AbortError' }))));
  async function solicitar(usuario, respuestaProveedor) {
    const reserva = await control.reservar({ usuario, idempotencia: clave(), candidatos, tokensTexto: estimarTokensTexto(solicitud), imagenes: 0, maxSalida: 1024 });
    assert.equal(reserva.ok, true, JSON.stringify(reserva));
    const metricas = [];
    await ejecutarConRespaldo(solicitud, { candidatos, fetch: proveedor(respuestaProveedor), registrar: (m) => metricas.push(m), timeoutMs: 200, presupuestoMs: 2000, esperaMaxS: 0 });
    return { reserva, cierre: await control.finalizar(reserva.reserva, intentosDesdeMetricas(metricas)) };
  }
  limpio();
  const exito = await solicitar(U(90), () => ({ ok: true, status: 200, headers: { get: () => null },
    json: async () => ({ choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1500, completion_tokens: 40 } }) }));
  assert.deepEqual({ estado: exito.cierre.estado, tokens: exito.cierre.tokens }, { estado: 'completada', tokens: 1540 });
  assert.equal(contador(U(90)).tokens, 1540);
  const saturado = await solicitar(U(91), () => ({ ok: false, status: 429, headers: { get: () => null }, json: async () => ({ error: { message: 'rate limit' } }) }));
  assert.equal(saturado.cierre.estado, 'sin_consumo');
  assert.equal(contador(U(91)).tokens, 0);
  const lento = await solicitar(U(92), nuncaResponde);
  assert.equal(lento.cierre.estado, 'incierta');
  assert.equal(contador(U(92)).tokens, lento.reserva.tokens_reservados);
  assert.ok(!sql('SELECT string_agg(intentos::text, \'\') FROM privado.ia_reservas;').includes('clave-groq'), 'la clave del proveedor nunca llega a la base');
  const caido = crearControlConsumo({ url: 'http://local', claveServicio: 'x', fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }) });
  await assert.rejects(caido.reservar({ usuario: U(93), idempotencia: clave(), candidatos, tokensTexto: 10, imagenes: 0, maxSalida: 10 }), { codigo: 'control_no_disponible' });
});
