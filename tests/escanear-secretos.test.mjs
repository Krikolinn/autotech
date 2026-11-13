import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escanear } from '../scripts/escanear-secretos.mjs';

const jwt = rol => `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${Buffer.from(JSON.stringify({ ref: 'xoucakowjzuqaybawgoy', role: rol })).toString('base64url')}.firmafirmafirma`;
const correr = texto => escanear(['x.js'], () => texto);

test('detecta secretos sin exponer su valor y permite la clave anon pública', () => {
  const casos = [jwt('service_role'), 'sb_secret_abcdefghijklmnop', 'postgresql://postgres.ref:MiClave123@db.example:5432/postgres',
    'whsec_' + 'A'.repeat(24), '-----BEGIN PRIVATE KEY-----', 're_' + 'a1'.repeat(12)];
  for (const c of casos) assert.equal(correr(`const x = '${c}';`).length, 1, c.slice(0, 12));
  assert.deepEqual(correr(`const anon = '${jwt('anon')}';`), []);
  assert.deepEqual(correr('postgresql://postgres@127.0.0.1:5432/postgres y postgresql://usuario:$CLAVE@host'), []);
  assert.ok(!JSON.stringify(correr(`k='sb_secret_abcdefghijklmnop'`)).includes('abcdefghijklmnop'));
});
