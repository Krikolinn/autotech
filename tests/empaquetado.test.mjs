import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { empaquetar, referencias, excluido, escanearSecretos } from '../scripts/empaquetar.mjs';
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = p => fs.readFileSync(p, 'utf8');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autotech-paquete-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  for (const n of fs.readdirSync(raiz).filter(n => /\.(js|html|css)$/.test(n))) fs.copyFileSync(path.join(raiz,n), path.join(dir,n));
  fs.cpSync(path.join(raiz,'despliegue'), path.join(dir,'despliegue'), {recursive:true});
  const shared = 'supabase/functions/_shared/notificaciones-core.js';
  fs.mkdirSync(path.dirname(path.join(dir,shared)), {recursive:true});
  fs.copyFileSync(path.join(raiz,shared), path.join(dir,shared));
  return dir;
}
const variables = {SOURCE_DATE_EPOCH:'1804377600'};
function build(dir, extra = {}) { return empaquetar({raiz:dir, entorno:'produccion', variables, ...extra}); }
function listar(dir, prefix = '') {
  return fs.readdirSync(path.join(dir,prefix), {withFileTypes:true}).flatMap(e => e.isDirectory() ? listar(dir,path.join(prefix,e.name)) : [path.join(prefix,e.name)]);
}
test('paquete alcanzable, imports resueltos, políticas y legales', t => {
  const dir = fixture(t); build(dir); const out = path.join(dir,'dist');
  const nombres = listar(out);
  assert.ok(nombres.includes('supabase/functions/_shared/notificaciones-core.js'));
  assert.ok(!nombres.includes('privacidad-legal.js'));
  for (const n of nombres) {
    assert.equal(excluido(n),false,n);
    const texto = leer(path.join(out,n)); escanearSecretos(texto,n);
    for (const u of referencias(texto,n)) {
      assert.ok(fs.existsSync(path.resolve(out,path.dirname(n),u.split(/[?#]/)[0])), `${n}: ${u}`);
      if (/\.(js|css)(?:\?|$)/.test(u)) assert.match(u,/\?v=[a-f0-9]{12}/);
    }
  }
  assert.doesNotMatch(leer(path.join(out,'privacidad.html')), /docs\/legal|privacidad-legal\.js/);
  assert.match(leer(path.join(out,'privacidad.html')), /Los documentos legales están en revisión/);
  for (const patron of [/Content-Security-Policy/, /nosniff/, /frame-ancestors 'none'/, /no-store/]) assert.match(leer(path.join(out,'_headers')), patron);
  // Producción solo se conecta a su proyecto de Supabase.
  assert.match(leer(path.join(out,'_headers')), /connect-src 'self' https:\/\/uiizllxjrsstefjesmny\.supabase\.co wss:\/\/uiizllxjrsstefjesmny\.supabase\.co /);
  assert.doesNotMatch(leer(path.join(out,'_headers')), /\*\.supabase\.co/);
  const config = JSON.parse(leer(path.join(raiz,'wrangler.jsonc')).replace(/^\s*\/\/.*$/gm,''));
  // Producción: solo archivos estáticos. Staging: la puerta de acceso atiende todas las rutas primero.
  assert.equal('main' in config,false); assert.equal(config.env.staging.main,'./despliegue/acceso-staging.js');
  assert.equal(config.env.staging.assets.run_worker_first,true);
  assert.equal(config.assets.not_found_handling,'404-page');
});
test('hashes transitivos, repetibilidad y limpieza', t => {
  const dir = fixture(t); build(dir);
  const antes = leer(path.join(dir,'dist/index.html'));
  const app = leer(path.join(dir,'dist/app.js'));
  const fecha = leer(path.join(dir,'dist/version.json'));
  fs.writeFileSync(path.join(dir,'dist/sobrante.txt'),'viejo'); build(dir);
  assert.equal(leer(path.join(dir,'dist/index.html')),antes);
  assert.equal(leer(path.join(dir,'dist/version.json')),fecha);
  assert.equal(fs.existsSync(path.join(dir,'dist/sobrante.txt')),false);
  fs.appendFileSync(path.join(dir,'logistics-core.js'),'\n// cambio de fixture\n'); build(dir);
  assert.notEqual(leer(path.join(dir,'dist/index.html')),antes);
  assert.notEqual(leer(path.join(dir,'dist/app.js')),app);
});
// Clave anónima con la forma de Supabase (payload con ref y role), firmada con basura: solo se lee el payload.
const jwt = datos => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(datos)).toString('base64url')}.firma`;
const STAGING = {AUTOTECH_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co', AUTOTECH_SUPABASE_ANON_KEY:jwt({ref:'abcdefghijklmnopqrst', role:'anon'})};
test('staging rechaza producción, claves de otro proyecto o con privilegios', t => {
  const dir = fixture(t);
  const intentar = extra => () => build(dir,{entorno:'staging',variables:{...variables,...STAGING,...extra}});
  assert.throws(intentar({AUTOTECH_SUPABASE_URL:'https://uiizllxjrsstefjesmny.supabase.co'}),/no puede usar el proyecto de producción/);
  assert.throws(intentar({AUTOTECH_SUPABASE_URL:'http://abcdefghijklmnopqrst.supabase.co'}),/debe ser https/);
  assert.throws(intentar({AUTOTECH_SUPABASE_ANON_KEY:jwt({ref:'uiizllxjrsstefjesmny', role:'anon'})}),/anónima del mismo proyecto/);
  assert.throws(intentar({AUTOTECH_SUPABASE_ANON_KEY:jwt({ref:'abcdefghijklmnopqrst', role:'service_role'})}),/anónima del mismo proyecto/);
  assert.throws(intentar({AUTOTECH_SUPABASE_ANON_KEY:'sb_secret_x'}),/anónima o publicable/);
  build(dir,{entorno:'staging',variables:{...variables,...STAGING}});
  assert.match(leer(path.join(dir,'dist-staging/version.json')),/"entorno": "staging"/);
});
test('staging exige variables y no modifica configuración fuente', t => {
  const dir = fixture(t), config = leer(path.join(dir,'config-publica.js'));
  assert.throws(() => build(dir,{entorno:'staging'}),/Staging exige/);
  build(dir,{entorno:'staging',variables:{...variables,...STAGING,AUTOTECH_SUPABASE_ANON_KEY:'sb_publishable_ejemplo',AUTOTECH_MAPTILER_KEY:'mapa-publico'}});
  const generado = leer(path.join(dir,'dist-staging/config-publica.js'));
  assert.match(generado,/https:\/\/abcdefghijklmnopqrst\.supabase\.co/);
  assert.match(generado,/sb_publishable_ejemplo/); assert.match(generado,/mapa-publico/);
  assert.match(generado,/entorno = 'staging'/);
  // Asesor IA apagado en staging salvo petición explícita; la CSP solo admite el Supabase de staging.
  assert.match(generado,/asesorIA: false/);
  const cabeceras = leer(path.join(dir,'dist-staging/_headers'));
  assert.match(cabeceras,/connect-src 'self' https:\/\/abcdefghijklmnopqrst\.supabase\.co wss:\/\/abcdefghijklmnopqrst\.supabase\.co /);
  assert.doesNotMatch(cabeceras,/\*\.supabase\.co/);
  for (const n of listar(path.join(dir,'dist-staging'))) assert.doesNotMatch(leer(path.join(dir,'dist-staging',n)),/uiizllxjrsstefjesmny/,n);
  build(dir,{entorno:'staging',variables:{...variables,...STAGING,AUTOTECH_ASESOR_IA:'activo'}});
  assert.match(leer(path.join(dir,'dist-staging/config-publica.js')),/asesorIA: true/);
  assert.equal(leer(path.join(dir,'config-publica.js')),config);
});
test('rechaza secretos plantados, exclusiones e imports ausentes', t => {
  for (const valor of ['sb_secret_fixture', 'service_role', 'SUPABASE_SERVICE_ROLE_KEY', 'RESEND_API_KEY', 'GROQ_API_KEY', '-----BEGIN', 'whsec_fixture', '123456789012345678', 'ABCD900101XY1', 'persona@empresa.mx']) {
    const dir = fixture(t); fs.appendFileSync(path.join(dir,'app.js'),`\n// ${valor}\n`);
    assert.throws(() => build(dir), /secreto|Correo/);
    assert.equal(fs.existsSync(path.join(dir,'dist')), false);
  }
  for (const archivo of ['./faltante.js','./tests/fixture.js','./docs/fixture.js','./supabase/otro.js']) {
    const dir = fixture(t); fs.appendFileSync(path.join(dir,'app.js'),`\nimport '${archivo}';\n`);
    assert.throws(() => build(dir),/inexistente|excluida/);
  }
});
test('un hash de versión con forma de RFC no es un falso positivo, pero un RFC real sí se detecta', async () => {
  const { escanearSecretos } = await import('../scripts/empaquetar.mjs');
  assert.doesNotThrow(() => escanearSecretos('<script src="./app.js?v=abc123456def"></script>', 'index.html'));
  assert.throws(() => escanearSecretos('<p>RFC: ABCD123456XY1</p>', 'index.html'), /Posible secreto/);
});

test('cada entorno escribe solo en su carpeta', t => {
  const dir = fixture(t);
  assert.throws(() => build(dir,{salida:'dist-staging'}),/El paquete de produccion va en dist\//);
  assert.throws(() => build(dir,{entorno:'staging',salida:'dist',variables:{...variables,...STAGING}}),/El paquete de staging va en dist-staging\//);
  const config = JSON.parse(leer(path.join(raiz,'wrangler.jsonc')).replace(/^\s*\/\/.*$/gm,''));
  assert.equal(config.assets.directory,'./dist');
  assert.equal(config.env.staging.assets.directory,'./dist-staging');
  assert.equal(config.env.piloto.assets.directory,'./dist');
});
