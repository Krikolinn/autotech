/* ============================================
   AUTOTECH PRO — tests/seguridad-regresion.test.mjs
   Invariantes de seguridad del frontend y de las migraciones RLS.
   ============================================
   Cada prueba fija una corrección de la auditoría 2026-11-02 para que no
   vuelva a colarse: secretos en el navegador, rol decidido por el cliente,
   datos inventados presentados como reales y políticas RLS `true`.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (relativa) => fs.readFileSync(path.join(RAIZ, relativa), 'utf8');

const MODULOS_NAVEGADOR = fs.readdirSync(RAIZ).filter((n) => n.endsWith('.js'));

test('[seguridad] ningún archivo del navegador contiene claves de Google/Gemini ni service_role', () => {
  const patrones = [
    /AIza[0-9A-Za-z_-]{20,}/, // clave clásica de Google API
    /AQ\.[0-9A-Za-z_-]{20,}/, // clave de Google AI Studio
    /x-goog-api-key/i,
    /service_role/,
    /sb_secret_/,
  ];
  for (const archivo of [...MODULOS_NAVEGADOR, 'index.html']) {
    const fuente = leer(archivo);
    for (const patron of patrones) {
      assert.doesNotMatch(fuente, patron, `${archivo} contiene ${patron}`);
    }
  }
});

test('[seguridad] el agente IA llama al modelo solo a través de la Edge Function asesor-ia', () => {
  const agente = leer('ai-agent.js');
  assert.doesNotMatch(agente, /generativelanguage\.googleapis\.com/);
  assert.doesNotMatch(agente, /CONFIG_IA/);
  assert.match(agente, /\/functions\/v1\/asesor-ia/);
  assert.match(agente, /Authorization: `Bearer \$\{session\.access_token\}`/);
});

test('[autorización] el rol se lee de profiles, no de user_metadata, y no hay cambio de rol en el cliente', () => {
  const auth = leer('auth.js');
  assert.doesNotMatch(auth, /user_metadata\?*\.role/);
  assert.doesNotMatch(auth, /cambiarRolTemporal/);
  assert.match(auth, /from\('profiles'\)\s*\.select\('rol'\)/);
  const html = leer('index.html');
  assert.doesNotMatch(html, /cambiarRolTemporal/);
  assert.doesNotMatch(html, /id="reg-role"/);
});

test('[dependencias] supabase-js está fijado a una versión exacta', () => {
  const html = leer('index.html');
  assert.doesNotMatch(html, /@supabase\/supabase-js@2"/);
  assert.match(html, /@supabase\/supabase-js@\d+\.\d+\.\d+\//);
});

test('[producto] sin catálogo ficticio ni datos comerciales inventados', () => {
  assert.doesNotMatch(leer('app.js'), /MOCK_PRODUCTS/);
  const config = leer('config-publica.js');
  // Los datos comerciales los valida el propietario; mientras tanto son null.
  assert.match(config, /politicaGarantia:\s*null/);
  assert.doesNotMatch(config, /1234 5678|AUT123456/);
});

test('[RLS] la migración de endurecimiento no deja políticas con true ni roles anon en datos privados', () => {
  const sql = leer('supabase/migrations/20261102_endurecimiento_rls.sql');
  assert.doesNotMatch(sql, /USING\s*\(\s*true\s*\)/i);
  assert.doesNotMatch(sql, /WITH CHECK\s*\(\s*true\s*\)/i);
  assert.doesNotMatch(sql, /propietario_id IS NULL/i);
  assert.match(sql, /DROP POLICY IF EXISTS "Acceso a mensajes_chat"/);
  assert.match(sql, /CREATE TRIGGER trg_proteger_rol_perfil/);
  assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.reducir_stock_producto/);
});

test('[checkout] el navegador no escribe pedidos ni stock: solo llama a las RPC del servidor', () => {
  const carrito = leer('cart.js');
  assert.doesNotMatch(carrito, /\.insert\(|\.update\(|\.delete\(|\.upsert\(/, 'cart.js no debe escribir tablas');
  assert.doesNotMatch(carrito, /from\('(pedidos|sub_ordenes_envio|pedido_items|movimientos_inventario)'\)/);
  assert.match(carrito, /rpc\('checkout_crear_pedido'/);
  assert.match(carrito, /rpc\('checkout_cotizar'/);
  const nucleo = leer('logistics-core.js');
  assert.doesNotMatch(nucleo, /export function (construirPayloadPedido|aPayloadBase|aPayloadConservador|recalcularPreciosDesdeBD)\b/);

  const sql = leer('supabase/migrations/20261103_checkout_servidor.sql');
  assert.match(sql, /ORDER BY p\.id FOR UPDATE/, 'bloqueo de productos en orden de id');
  assert.match(sql, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public\.pedidos, public\.sub_ordenes_envio, public\.pedido_items FROM anon, authenticated/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.checkout_crear_pedido\(jsonb\) FROM PUBLIC, anon/);
  assert.doesNotMatch(sql, /FOR (ALL|INSERT|UPDATE|DELETE) TO authenticated[\s\S]{0,40}ON public\.pedidos/);
});

test('[sesión] logout y sesiones inválidas no dejan ERP ni datos de la cuenta en la pestaña', () => {
  const auth = leer('auth.js');
  assert.match(auth, /function cerrarSesionLocal[\s\S]*updateAdminPanel\(null\)[\s\S]*erp-modal[\s\S]*window\.location\.reload\(\)/);
  assert.match(auth, /export async function logout\(\)[\s\S]*cerrarSesionLocal\(/);
  assert.match(auth, /onAuthStateChange\(\(evento\) => \{\s*if \(evento === 'SIGNED_OUT'/);
  assert.match(auth, /auth\.getUser\(\)[\s\S]*signOut\(\{ scope: 'local' \}\)/, 'una sesión guardada inválida se confirma con Auth y se descarta');
});

test('[escaparate] el catálogo público filtra activos sin depender de RLS', () => {
  assert.match(leer('app.js'), /\.from\('productos'\)\s*\.select\('\*'\)[\s\S]{0,200}\.eq\('activo', true\)/);
});

test('[agente IA] la Edge Function limita orígenes y autentica antes de revelar configuración', () => {
  const fn = leer('supabase/functions/asesor-ia/index.ts');
  assert.match(fn, /ORIGENES_PERMITIDOS/);
  assert.doesNotMatch(fn, /'Access-Control-Allow-Origin': '\*'/);
  // Las claves se leen solo al construir la cadena de proveedores, después de validar la sesión.
  assert.ok(fn.indexOf('auth.getUser()') > 0 && fn.indexOf('auth.getUser()') < fn.indexOf('construirCadena('), 'la sesión se valida antes de leer las claves');
  assert.match(fn, /MAX_TOKENS_SALIDA/);
});
