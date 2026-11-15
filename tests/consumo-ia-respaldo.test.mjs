// AT-SEC-7 · Hallazgo de la revisión independiente (2026-11-15): ia_reservar_consumo reservaba UN intento (el del modelo
// más caro), pero ia_finalizar_consumo suma cada intento incierto u ok. Con un timeout seguido de un respaldo, el consumo
// registrado superaba lo reservado y los techos de tokens y USD se rebasaban. Postgres real local: primero se reproduce
// con 20261205 sola; después se aplica la corrección incremental 20261206 (ampliar la reserva antes de cada respaldo).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (f) => readFileSync(path.join(RAIZ, f), 'utf8');
const CADENA = [...leer('tests/salud-operativa.test.mjs').matchAll(/^  '([^']+\.sql)',$/gm)].map((m) => m[1])
  .filter((f) => !f.includes('20261206'));   // la corrección se aplica en la prueba, después de reproducir el hallazgo
const CORRECCION = 'supabase/migrations/20261206_consumo_ia_respaldo.sql';
const REVERSION = 'supabase/operaciones/reversion_consumo_ia_respaldo_20261206.sql';

const binarios = buscarBinarios(), skip = binarios ? false : 'Faltan binarios PostgreSQL: no cuenta como aprobada.';
const prueba = (n, f) => test(n, { skip }, f);
let pg, huellaAntes;
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const servicio = { rol: 'service_role' };
const sql = (s, sesion = {}) => { const r = pg.ejecutar(s, sesion); assert.ok(r.ok, r.mensaje); return r.salida; };
const GPT = { proveedor: 'groq', modelo: 'openai/gpt-oss-120b' }, QWEN = { proveedor: 'groq', modelo: 'qwen/qwen3.8-27b' };
const CADENA_RESPALDO = `'${JSON.stringify([GPT, QWEN])}'::jsonb`;
let n = 0;
const clave = () => `respaldo${String(++n).padStart(6, '0')}`;
const reservarSql = (u, idem = clave(), texto = 3000) => `SELECT public.ia_reservar_consumo('${u}','${idem}',${CADENA_RESPALDO},${texto},0,1024);`;
const reservar = (u, texto = 3000) => JSON.parse(sql(reservarSql(u, clave(), texto), servicio));
const reserva = (id) => JSON.parse(sql(`SELECT jsonb_build_object('tokens',tokens_reservados,'usd',costo_reservado_usd,'intentos',intentos_reservados) FROM privado.ia_reservas WHERE id='${id}';`));
const ampliar = (reserva, { proveedor, modelo } = QWEN) => JSON.parse(sql(`SELECT public.ia_ampliar_reserva('${reserva}','${proveedor}','${modelo}');`, servicio));
const finalizar = (reserva, intentos) => JSON.parse(sql(`SELECT public.ia_finalizar_consumo('${reserva}','${JSON.stringify(intentos)}'::jsonb);`, servicio));
const global = () => JSON.parse(sql(`SELECT coalesce((SELECT jsonb_build_object('tokens',tokens,'usd',costo_usd) FROM privado.ia_contadores
  WHERE ambito='global' AND periodo='dia' ORDER BY inicio DESC LIMIT 1),'{"tokens":0,"usd":0}');`));
const limpio = (campos = {}) => {
  sql('TRUNCATE privado.ia_reservas, privado.ia_contadores;');
  const base = { activo: true, usuario_por_minuto: 1000, usuario_por_dia: 1000, usuario_visuales_dia: 1000, usuario_tokens_dia: 100000000,
    usuario_simultaneas: 1000, global_por_dia: 100000, global_tokens_dia: 1000000000, global_usd_dia: 100000, global_usd_mes: 100000, global_simultaneas: 1000,
    max_tokens_reserva: 40000 };
  sql(`UPDATE privado.ia_config SET ${Object.entries({ ...base, ...campos }).map(([k, v]) => `${k}=${v}`).join(',')};`);
};
// Un intento = 3000 tokens de entrada estimados + 1024 de salida. Costo por intento (USD): gpt-oss 0.0010644, Qwen 0.006496.
const TOKENS_INTENTO = 4024;
const USD_QWEN = (3000 * 0.8 + 1024 * 4) / 1e6, USD_GPT = (3000 * 0.15 + 1024 * 0.6) / 1e6;
const TIMEOUT_GPT = { ...GPT, resultado: 'incierto' };
const OK_QWEN = { ...QWEN, resultado: 'ok', tokens_entrada: 2500, tokens_salida: 200 };

const HUELLA = `SELECT md5(string_agg(x, E'\\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'col '||a.attrelid::regclass||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' '||a.attnotnull
   FROM pg_attribute a WHERE a.attrelid='privado.ia_reservas'::regclass AND a.attnum>0 AND NOT a.attisdropped
 UNION ALL SELECT 'con '||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='privado.ia_reservas'::regclass) s`;

before(async () => {
  if (skip) return;
  pg = await crearPostgresLocal({ binarios, archivos: CADENA.map((p) => path.join(RAIZ, p)) });
});
after(() => pg?.detener());

prueba('[hallazgo] con 20261205 sola, un timeout seguido de respaldo rebasa el techo diario de tokens', () => {
  limpio({ global_tokens_dia: TOKENS_INTENTO });   // el techo admite exactamente una solicitud
  const r = reservar(U(1));
  assert.equal(r.ok, true);
  assert.equal(global().tokens, TOKENS_INTENTO, 'al reservar, el contador queda justo en el techo');
  finalizar(r.reserva, [TIMEOUT_GPT, OK_QWEN]);
  assert.equal(global().tokens, TOKENS_INTENTO + 2700, 'el cierre registra el intento incierto y el respaldo');
  assert.ok(global().tokens > TOKENS_INTENTO, 'techo de tokens rebasado: el hallazgo se confirma');
});

prueba('[hallazgo] con 20261205 sola, el techo diario de USD también se rebasa (y más con tres intentos)', () => {
  limpio({ global_usd_dia: USD_QWEN });   // alcanza para la reserva (costo del candidato más caro) y nada más
  const r = reservar(U(2));
  assert.equal(Number(r.costo_reservado_usd), Number(USD_QWEN.toFixed(6)));
  finalizar(r.reserva, [{ ...QWEN, resultado: 'incierto' }, { ...GPT, resultado: 'ok', tokens_entrada: 2000, tokens_salida: 100 }]);
  assert.ok(global().usd > USD_QWEN, `USD ${global().usd} > techo ${USD_QWEN}`);
  limpio({ global_tokens_dia: TOKENS_INTENTO });
  const tres = reservar(U(3));
  finalizar(tres.reserva, [TIMEOUT_GPT, { ...QWEN, resultado: 'incierto' }, { proveedor: 'gemini', modelo: 'gemini-2.5-flash', resultado: 'ok', tokens_entrada: 3000, tokens_salida: 500 }]);
  assert.equal(global().tokens, 3 * TOKENS_INTENTO - 524, 'con tres candidatos el exceso casi triplica el techo');
});

prueba('[corrección] 20261206 se aplica sobre 20261205 sin tocar reservas ni contadores existentes', () => {
  limpio();
  const abierta = reservar(U(4));
  huellaAntes = sql(HUELLA);
  sql(leer(CORRECCION));
  assert.equal(sql(`SELECT intentos_reservados FROM privado.ia_reservas WHERE id='${abierta.reserva}';`), '1', 'las reservas previas cuentan un intento');
  assert.equal(global().tokens, TOKENS_INTENTO, 'contadores intactos');
  finalizar(abierta.reserva, [{ ...GPT, resultado: 'sin_consumo' }]);
});

prueba('[corrección] sin presupuesto para el respaldo, la ampliación se niega y el techo se respeta', () => {
  limpio({ global_tokens_dia: TOKENS_INTENTO });
  const r = reservar(U(5));
  const negada = ampliar(r.reserva);
  assert.deepEqual(negada, { ok: false, codigo: 'presupuesto_global' });
  assert.equal(global().tokens, TOKENS_INTENTO, 'negar no suma nada');
  finalizar(r.reserva, [TIMEOUT_GPT]);   // la función no llama al respaldo: solo el intento incierto
  assert.equal(global().tokens, TOKENS_INTENTO, 'consumo registrado = techo, nunca por encima');
  limpio({ global_usd_dia: USD_QWEN });
  assert.equal(ampliar(reservar(U(6)).reserva).codigo, 'presupuesto_global', 'también por USD');
  limpio({ usuario_tokens_dia: TOKENS_INTENTO });
  assert.equal(ampliar(reservar(U(7)).reserva).codigo, 'limite_usuario_tokens', 'y por el límite diario del usuario');
});

prueba('[corrección] con presupuesto, el respaldo se reserva antes de llamarlo y el consumo nunca supera lo reservado', () => {
  limpio({ global_tokens_dia: 2 * TOKENS_INTENTO, global_usd_dia: USD_QWEN * 2 });
  const r = reservar(U(8));
  const amp = ampliar(r.reserva, QWEN);
  assert.deepEqual({ ok: amp.ok, intentos: amp.intentos_reservados, tokens: amp.tokens_reservados }, { ok: true, intentos: 2, tokens: 2 * TOKENS_INTENTO });
  assert.equal(global().tokens, 2 * TOKENS_INTENTO);
  const fin = finalizar(r.reserva, [TIMEOUT_GPT, OK_QWEN]);
  assert.ok(fin.tokens <= 2 * TOKENS_INTENTO, `consumo ${fin.tokens} ≤ reservado`);
  assert.ok(global().tokens <= 2 * TOKENS_INTENTO && global().usd <= USD_QWEN * 2, 'techos respetados tras el cierre');
  assert.equal(global().tokens, TOKENS_INTENTO + 2700, 'el cierre deja el consumo real (incierto conservador + respaldo real)');
});

prueba('[corrección] solo reservas abiertas y vigentes se amplían; máximo cinco intentos por solicitud', () => {
  limpio();
  const r = reservar(U(9));
  for (let i = 2; i <= 5; i++) assert.equal(ampliar(r.reserva).intentos_reservados, i);
  assert.equal(ampliar(r.reserva).codigo, 'intentos_agotados');
  finalizar(r.reserva, [{ ...GPT, resultado: 'sin_consumo' }]);
  assert.equal(ampliar(r.reserva).codigo, 'reserva_cerrada', 'cerrada');
  assert.equal(global().tokens, 0, 'el cierre sin consumo libera también lo ampliado');
  const vencida = reservar(U(10));
  sql(`UPDATE privado.ia_reservas SET vence=now()-interval '1 second' WHERE id='${vencida.reserva}';`);
  assert.equal(ampliar(vencida.reserva).codigo, 'reserva_cerrada', 'vencida');
  assert.equal(ampliar(U(999)).codigo, 'reserva_inexistente');
  const antesDePausa = reservar(U(11));
  sql("UPDATE privado.ia_config SET activo=false;");
  assert.equal(ampliar(antesDePausa.reserva).codigo, 'ia_desactivada', 'con la pausa no se amplía');
});

prueba('[corrección] ampliaciones concurrentes de muchas solicitudes no atraviesan el techo global', async () => {
  limpio({ global_tokens_dia: 13 * TOKENS_INTENTO });   // 10 reservas + exactamente 3 respaldos
  const reservas = Array.from({ length: 10 }, (_, i) => reservar(U(20 + i)).reserva);
  const res = await Promise.all(reservas.map((r) => pg.ejecutarAsync(`SELECT public.ia_ampliar_reserva('${r}','groq','qwen/qwen3.8-27b');`, servicio)));
  assert.ok(res.every((x) => x.ok), res.find((x) => !x.ok)?.mensaje);
  assert.equal(res.filter((x) => JSON.parse(x.salida).ok).length, 3);
  assert.equal(global().tokens, 13 * TOKENS_INTENTO, 'exactamente en el techo, nunca por encima');
  assert.equal(Number(sql('SELECT sum(tokens_reservados) FROM privado.ia_reservas;')), 13 * TOKENS_INTENTO);
});

// Segunda observación de la revisión independiente: max_tokens_reserva es el tope ACUMULADO de una solicitud (así lo
// documenta 20261205: «una solicitud no puede reservar más»), pero la ampliación solo comprobaba los límites diarios.
const negadaSinCambios = (id, codigo) => {
  const antes = { reserva: reserva(id), global: global() };
  assert.equal(ampliar(id).codigo, codigo);
  assert.deepEqual({ reserva: reserva(id), global: global() }, antes, 'una ampliación negada no modifica la reserva ni los contadores');
};

prueba('[tope por solicitud] la ampliación respeta max_tokens_reserva: límite exacto sí, un token más no', () => {
  limpio({ max_tokens_reserva: 2 * TOKENS_INTENTO });
  const r = reservar(U(60));
  assert.equal(ampliar(r.reserva).ok, true, 'reserva + respaldo = exactamente el tope');
  assert.deepEqual(reserva(r.reserva), { tokens: 2 * TOKENS_INTENTO, usd: Number((USD_QWEN + USD_QWEN).toFixed(6)), intentos: 2 });
  negadaSinCambios(r.reserva, 'limite_por_solicitud');
  limpio({ max_tokens_reserva: 2 * TOKENS_INTENTO - 1 });
  negadaSinCambios(reservar(U(61)).reserva, 'limite_por_solicitud');
});

prueba('[tope por solicitud] el caso de la revisión: 30,000 reservados no pueden ampliarse con otros 30,000 (tope 40,000)', () => {
  limpio();
  const grande = reservar(U(62), 28976);   // 28,976 + 1,024 de salida = 30,000
  assert.equal(grande.tokens_reservados, 30000);
  negadaSinCambios(grande.reserva, 'limite_por_solicitud');
  finalizar(grande.reserva, [TIMEOUT_GPT]);
  assert.equal(global().tokens, 30000, 'el intento incierto se contabiliza completo y nada más');
});

prueba('[tope por solicitud] varios respaldos: se admiten mientras el acumulado cabe y los inciertos cuentan completos', () => {
  limpio({ max_tokens_reserva: 3 * TOKENS_INTENTO });
  const r = reservar(U(63));
  assert.equal(ampliar(r.reserva).intentos_reservados, 2);
  assert.equal(ampliar(r.reserva).intentos_reservados, 3);
  negadaSinCambios(r.reserva, 'limite_por_solicitud');
  const fin = finalizar(r.reserva, [TIMEOUT_GPT, { ...QWEN, resultado: 'incierto' }, { ...GPT, resultado: 'incierto' }]);
  assert.equal(fin.estado, 'incierta');
  assert.equal(global().tokens, 3 * TOKENS_INTENTO, 'tres intentos inciertos: lo reservado completo, sin liberar nada');
});

prueba('[tope por solicitud] ampliaciones simultáneas de la MISMA solicitud no atraviesan el tope', async () => {
  limpio({ max_tokens_reserva: 3 * TOKENS_INTENTO });
  const r = reservar(U(64));
  const res = await Promise.all(Array.from({ length: 6 }, () => pg.ejecutarAsync(`SELECT public.ia_ampliar_reserva('${r.reserva}','groq','qwen/qwen3.8-27b');`, servicio)));
  assert.ok(res.every((x) => x.ok), res.find((x) => !x.ok)?.mensaje);
  const salidas = res.map((x) => JSON.parse(x.salida));
  assert.equal(salidas.filter((x) => x.ok).length, 2);
  assert.ok(salidas.filter((x) => !x.ok).every((x) => x.codigo === 'limite_por_solicitud'));
  assert.deepEqual({ tokens: reserva(r.reserva).tokens, intentos: reserva(r.reserva).intentos, global: global().tokens },
    { tokens: 3 * TOKENS_INTENTO, intentos: 3, global: 3 * TOKENS_INTENTO });
});

prueba('[tope por solicitud] los límites diarios y mensuales se siguen comprobando cuando el tope por solicitud cabe', () => {
  limpio({ global_tokens_dia: TOKENS_INTENTO, max_tokens_reserva: 10 * TOKENS_INTENTO });
  negadaSinCambios(reservar(U(65)).reserva, 'presupuesto_global');
  limpio({ global_usd_mes: USD_QWEN, max_tokens_reserva: 10 * TOKENS_INTENTO });
  negadaSinCambios(reservar(U(66)).reserva, 'presupuesto_global');
});

prueba('[corrección] permisos: solo service_role amplía reservas', () => {
  for (const sesion of [{ rol: 'anon' }, { rol: 'authenticated', usuario: U(1) }]) {
    const r = pg.ejecutar(`SELECT public.ia_ampliar_reserva('${U(1)}','groq','x');`, sesion);
    assert.equal(r.ok, false);
    assert.match(r.mensaje, /permission denied|permiso denegado/);
  }
});

prueba('[corrección] flujo del servidor: tras un timeout, el respaldo solo se llama si la ampliación cabe', async () => {
  const { crearControlConsumo, intentosDesdeMetricas } = await import('../supabase/functions/asesor-ia/consumo.js');
  const { ejecutarConRespaldo } = await import('../supabase/functions/asesor-ia/proveedores.js');
  const consulta = (nombre, p) => ({
    ia_reservar_consumo: () => `SELECT public.ia_reservar_consumo('${p.p_usuario}','${p.p_idempotencia}','${JSON.stringify(p.p_candidatos)}'::jsonb,${p.p_tokens_texto},${p.p_imagenes},${p.p_max_salida});`,
    ia_ampliar_reserva: () => `SELECT public.ia_ampliar_reserva('${p.p_reserva}','${p.p_proveedor}','${p.p_modelo}');`,
    ia_finalizar_consumo: () => `SELECT public.ia_finalizar_consumo('${p.p_reserva}','${JSON.stringify(p.p_intentos)}'::jsonb);`,
  })[nombre]();
  const postgrest = async (url, init) => {
    const r = pg.ejecutar(consulta(url.split('/rpc/')[1], JSON.parse(init.body)), servicio);
    return { ok: r.ok, status: r.ok ? 200 : 400, json: async () => JSON.parse(r.salida) };
  };
  const control = crearControlConsumo({ url: 'http://local', claveServicio: 'clave-local', fetch: postgrest });
  const candidatos = [{ ...GPT, clave: 'a' }, { ...QWEN, clave: 'b' }];
  const solicitud = { contents: [{ role: 'user', parts: [{ text: 'x'.repeat(9000) }] }] };   // 3000 tokens estimados
  async function solicitar(usuario) {
    const llamadas = [];
    // gpt-oss nunca responde (timeout); Qwen responde bien.
    const proveedor = async (url, init) => {
      const modelo = JSON.parse(init.body).model;
      llamadas.push(modelo);
      if (modelo === GPT.modelo) return new Promise((_, rechazar) => init.signal.addEventListener('abort', () => rechazar(Object.assign(new Error('a'), { name: 'AbortError' }))));
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 2500, completion_tokens: 200 } }) };
    };
    const reserva = await control.reservar({ usuario, idempotencia: clave(), candidatos, tokensTexto: 3000, imagenes: 0, maxSalida: 1024 });
    assert.equal(reserva.ok, true);
    const metricas = [];
    let intentosReservados = 1;
    // Lo mismo que hace index.ts: un intento previo incierto exige ampliar antes del siguiente.
    const autorizarIntento = async (candidato, previos) => {
      if (intentosDesdeMetricas(previos).filter((i) => i.resultado !== 'sin_consumo').length < intentosReservados) return true;
      const r = await control.ampliar(reserva.reserva, candidato);
      if (r.ok) intentosReservados += 1;
      return r.ok;
    };
    const resultado = await ejecutarConRespaldo(solicitud, { candidatos, fetch: proveedor, registrar: (m) => metricas.push(m), autorizarIntento, timeoutMs: 100, presupuestoMs: 5000, esperaMaxS: 0 });
    const cierre = await control.finalizar(reserva.reserva, intentosDesdeMetricas(metricas));
    return { llamadas, resultado, cierre, metricas };
  }
  limpio({ global_tokens_dia: TOKENS_INTENTO });
  const sinCupo = await solicitar(U(40));
  assert.deepEqual(sinCupo.llamadas, [GPT.modelo], 'sin cupo para el respaldo, Qwen nunca se llama');
  assert.equal(sinCupo.resultado.codigo, 'timeout');
  assert.ok(sinCupo.metricas.some((m) => m.evento === 'asesor_ia.respaldo_denegado'));
  assert.equal(global().tokens, TOKENS_INTENTO, 'techo respetado');
  limpio({ global_tokens_dia: 2 * TOKENS_INTENTO });
  const conCupo = await solicitar(U(41));
  assert.deepEqual(conCupo.llamadas, [GPT.modelo, QWEN.modelo]);
  assert.equal(conCupo.resultado.ok, true);
  assert.equal(conCupo.cierre.estado, 'completada');
  assert.ok(global().tokens <= 2 * TOKENS_INTENTO);
});

prueba('[corrección] reversión de 20261206: se niega con reservas abiertas y deja 20261205 exactamente como estaba', () => {
  limpio();
  reservar(U(50));
  const negada = pg.ejecutar(leer(REVERSION));
  assert.equal(negada.ok, false);
  assert.match(negada.mensaje, /reservas de IA abiertas/);
  sql("UPDATE privado.ia_reservas SET estado='incierta', intentos='[]';");
  sql(leer(REVERSION));
  assert.equal(sql(HUELLA), huellaAntes);
});
