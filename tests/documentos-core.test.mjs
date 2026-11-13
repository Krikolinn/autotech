// Fase 3: Edge Function documento-repartidor (lógica pura, fetch inyectado, sin red).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { servirDocumento, rutaDocumentoValida, CABECERAS_DOCUMENTO, MAXIMO_BYTES } from '../supabase/functions/_shared/documentos-core.js';

const U = '11111111-2222-4333-8444-555555555555', V = '66666666-7777-4888-9999-aaaaaaaaaaaa';
const RUTA = `${U}/identificacion-${V}.pdf`;
const env = n => ({ SUPABASE_URL: 'https://xoucakowjzuqaybawgoy.supabase.co', SUPABASE_ANON_KEY: 'anon-publica', SUPABASE_SERVICE_ROLE_KEY: 'servicio-secreto' })[n];
const JWT = 'Bearer ' + 'a'.repeat(40);
function simular({ rpc = 200, ruta = RUTA, storage = 200, bytes = 1000 } = {}) {
  const llamadas = [];
  const fetch = async (url, init) => {
    llamadas.push({ url, init });
    if (url.endsWith('/rest/v1/rpc/interno_autorizar_documento')) return new Response(JSON.stringify(rpc === 200 ? { ruta, tipo: 'identificacion' } : { code: '42501' }), { status: rpc });
    if (url.includes('/storage/v1/object/')) return new Response(new Uint8Array(bytes), { status: storage });
    throw new Error('URL inesperada');
  };
  return { fetch, llamadas };
}
const pedir = (opts = {}, sim = simular()) => servirDocumento({ metodo: 'POST', autorizacion: JWT, cuerpo: { documento_id: 7, motivo: 'revision_documental' }, env, fetch: sim.fetch, ...opts });

test('autoriza con el JWT del revisor ANTES de leer con la clave de servicio, y responde no-store', async () => {
  const sim = simular(); const r = await pedir({}, sim);
  assert.equal(r.status, 200); assert.equal(r.cuerpo.byteLength, 1000);
  assert.equal(sim.llamadas.length, 2);
  const [rpc, obj] = sim.llamadas;
  assert.equal(rpc.init.headers.Authorization, JWT); assert.equal(rpc.init.headers.apikey, 'anon-publica');
  assert.deepEqual(JSON.parse(rpc.init.body), { p_documento: 7, p_motivo: 'revision_documental' });
  assert.ok(obj.url.endsWith(`/storage/v1/object/repartidor-documentos/${RUTA}`));
  assert.equal(obj.init.headers.Authorization, 'Bearer servicio-secreto');
  for (const [k, v] of Object.entries(CABECERAS_DOCUMENTO)) assert.equal(r.cabeceras[k], v);
  assert.equal(r.cabeceras['Content-Type'], 'application/pdf');
  assert.match(r.cabeceras['Content-Disposition'], /^inline; filename="documento\.pdf"$/);
});

test('cuenta suspendida, sesión revocada o sin permiso: 403 y nunca toca Storage', async () => {
  for (const rpc of [401, 403]) {
    const sim = simular({ rpc }); const r = await pedir({}, sim);
    assert.equal(r.status, 403); assert.equal(sim.llamadas.length, 1);
    assert.ok(!JSON.stringify(r).includes('servicio-secreto'));
  }
});

test('sin sesión, método o cuerpo inválido: sin llamadas de red', async () => {
  for (const [opts, status] of [[{ autorizacion: null }, 401], [{ autorizacion: 'Bearer corto' }, 401], [{ metodo: 'GET' }, 405],
    [{ cuerpo: { documento_id: 7, motivo: 'curiosidad' } }, 400], [{ cuerpo: { documento_id: '7; drop', motivo: 'revision_documental' } }, 400], [{ cuerpo: null }, 400]]) {
    const sim = simular(); const r = await pedir(opts, sim);
    assert.equal(r.status, status); assert.equal(sim.llamadas.length, 0);
  }
});

test('ruta devuelta inválida (traversal, otro bucket, extensión) no se lee', async () => {
  for (const ruta of [`../${RUTA}`, `${U}/../../otro/x.pdf`, `${U}/identificacion-${V}.exe`, `${U}/identificacion-${V}.pdf?download`, null]) {
    const sim = simular({ ruta }); const r = await pedir({}, sim);
    assert.equal(r.status, 404); assert.equal(sim.llamadas.length, 1);
  }
  assert.equal(rutaDocumentoValida(RUTA), true);
});

test('objeto ausente, vacío o mayor al límite: 404 sin contenido', async () => {
  for (const opts of [{ storage: 404 }, { bytes: 0 }, { bytes: MAXIMO_BYTES + 1 }]) {
    const r = await pedir({}, simular(opts)); assert.equal(r.status, 404); assert.equal(r.cuerpo, undefined);
  }
});

test('configuración incompleta y errores de red: 503 sin detalles', async () => {
  assert.equal((await pedir({ env: () => undefined })).status, 503);
  const r = await pedir({ fetch: async () => { throw new Error('servicio-secreto timeout'); } });
  assert.equal(r.status, 503); assert.ok(!JSON.stringify(r).includes('servicio-secreto'));
});
