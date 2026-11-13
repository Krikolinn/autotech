import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { seleccionarProveedorPagos, verificarWebhook, interpretarEvento } from '../supabase/functions/_shared/pagos-core.js';
const env = { PAGOS_PROVEEDOR: 'prueba', PAGOS_PERMITIR_PRUEBA: 'true' };
const solicitud = { idempotencia: 'caso-1', importeCentavos: 10050, moneda: 'MXN', referencia: 'suborden-1' };
test('sin proveedor y doble bandera obligatoria', () => {
  for (const e of [{}, { PAGOS_PROVEEDOR: 'prueba' }, { PAGOS_PERMITIR_PRUEBA: 'true' }, { ...env, PAGOS_PROVEEDOR: 'real' }, { ...env, PAGOS_PERMITIR_PRUEBA: true }]) assert.deepEqual(seleccionarProveedorPagos(e), { activo: false, motivo: 'sin_proveedor' });
});
test('prueba sin red: determinismo, pendiente e incompatibilidad', async () => {
  let llamadas = 0;
  const a = seleccionarProveedorPagos(env, { fetch() { llamadas++; throw Error('Red prohibida'); } });
  const r = await a.crearReembolso(solicitud);
  assert.equal(r.estado, 'pendiente'); assert.match(r.idExterno, /^prueba-[a-f0-9]{64}$/);
  assert.deepEqual(await a.crearReembolso(solicitud), r);
  assert.deepEqual(await seleccionarProveedorPagos(env).crearReembolso(solicitud), r);
  assert.equal((await a.crearReembolso({ ...solicitud, importeCentavos: 1 })).error, 'idempotencia_incompatible');
  assert.equal(llamadas, 0);
});
test('rechaza importes fraccionarios, no seguros, no positivos y monedas ajenas', async () => {
  const a = seleccionarProveedorPagos(env);
  for (const importeCentavos of [1.5, NaN, Infinity, 0, -1, '100', Number.MAX_SAFE_INTEGER + 1]) assert.equal((await a.crearReembolso({ ...solicitud, importeCentavos })).estado, 'rechazado');
  assert.equal((await a.crearReembolso({ ...solicitud, moneda: 'USD' })).estado, 'rechazado');
});
test('HMAC válido, alterado, vacío; evento estrictamente interpretado', async () => {
  const cuerpo = JSON.stringify({ idExterno: 'prueba-1', estado: 'confirmado' }), secreto = 'secreto-local';
  const firma = createHmac('sha256', secreto).update(cuerpo).digest('hex');
  assert.equal(await verificarWebhook({ cuerpo, secreto, firma }), true);
  for (const p of [{ cuerpo: cuerpo + ' ', secreto, firma }, { cuerpo, secreto, firma: '' }, { cuerpo, secreto: '', firma }, { cuerpo, secreto, firma: '0'.repeat(64) }]) assert.equal(await verificarWebhook(p), false);
  assert.deepEqual(interpretarEvento(cuerpo), { idExterno: 'prueba-1', estado: 'confirmado' });
  assert.throws(() => interpretarEvento('{"estado":"pagado"}'));
});
