'use strict';

// Intervento 7 — ciclo di vita dei token API
// V-08 (token validi 30 giorni, non revocabili, in numero illimitato)

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, stopServer, USERS, openDb } = require('./helpers');

let server;
before(async () => { server = await startServer({ AUTH_RATE_LIMIT: '1000' }); });
after(async () => { await stopServer(server); });

async function apiLoginFull(user) {
  const res = await fetch(server.url + '/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: user.email, password: user.password })
  });
  return res.json();
}

const ordersStatus = async token =>
  (await fetch(server.url + '/api/orders', { headers: { authorization: 'Bearer ' + token } })).status;

describe('V-08 — token API', () => {
  test('durata massima di 24 ore', async () => {
    const data = await apiLoginFull(USERS.mario);
    assert.ok(data.expires_in <= 24 * 60 * 60, `expires_in = ${data.expires_in}`);
  });

  test('POST /api/logout revoca il token', async () => {
    const { token } = await apiLoginFull(USERS.mario);
    assert.equal(await ordersStatus(token), 200);
    const out = await fetch(server.url + '/api/logout', { method: 'POST', headers: { authorization: 'Bearer ' + token } });
    assert.ok([200, 204].includes(out.status), `logout -> ${out.status}`);
    assert.equal(await ordersStatus(token), 401, 'token ancora valido dopo il logout');
  });

  test('al massimo 5 token attivi: i più vecchi vengono revocati', async () => {
    const tokens = [];
    for (let i = 0; i < 7; i++) tokens.push((await apiLoginFull(USERS.giulia)).token);
    assert.equal(await ordersStatus(tokens[0]), 401, 'il token più vecchio è ancora valido');
    assert.equal(await ordersStatus(tokens[6]), 200);
  });

  test('POST /api/logout-all revoca tutti i token dell\'utente', async () => {
    const a = (await apiLoginFull(USERS.admin)).token;
    const b = (await apiLoginFull(USERS.admin)).token;
    const out = await fetch(server.url + '/api/logout-all', { method: 'POST', headers: { authorization: 'Bearer ' + a } });
    assert.ok([200, 204].includes(out.status), `logout-all -> ${out.status}`);
    assert.equal(await ordersStatus(b), 401);
  });

  test('un token scaduto viene rifiutato', async () => {
    const token = crypto.randomBytes(32).toString('hex');
    const db = openDb(server);
    db.prepare('INSERT INTO api_tokens (user_id, token_hash, expires_at) VALUES (2, ?, ?)')
      .run(crypto.createHash('sha256').update(token).digest('hex'), Math.floor(Date.now() / 1000) - 10);
    db.close();
    assert.equal(await ordersStatus(token), 401);
  });
});
