'use strict';

// Intervento 1 — validazione allow-list e gestione centralizzata degli errori
// V-01 (DoS da type confusion), V-17 (validazione), V-13 (errori), V-20 (open redirect)

const { test, before, beforeEach, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, stopServer, isAlive, Client, USERS, lastResetToken } = require('./helpers');

let server;
before(async () => { server = await startServer(); });
// Se un test precedente ha fatto crashare il server (baseline), si riparte da
// un'istanza pulita: ogni test fallisce o passa per la propria vulnerabilità.
beforeEach(async () => {
  if (server.exited) {
    await stopServer(server);
    server = await startServer();
  }
});
after(async () => { await stopServer(server); });

describe('V-01 — un input di tipo inatteso non deve far terminare il processo', () => {
  test('POST /api/login con {"email": 1}', async () => {
    const res = await fetch(server.url + '/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 1, password: 'x' })
    }).catch(() => null);
    assert.ok(await isAlive(server), 'il server è terminato');
    assert.equal(res.status, 400);
  });

  test('POST /login con password[a]=1', async () => {
    await new Client(server).post('/login', { form: 'email=mario%40shoplab.local&password%5Ba%5D=1' }).catch(() => null);
    assert.ok(await isAlive(server), 'il server è terminato');
  });

  test('POST /register con username[a]=1', async () => {
    await new Client(server).post('/register', { form: 'username%5Ba%5D=1&email=a%40b.it&password=Password1' }).catch(() => null);
    assert.ok(await isAlive(server), 'il server è terminato');
  });

  test('POST /reset-password con token valido e password[a]=1', async () => {
    const c = new Client(server);
    await c.post('/forgot-password', { form: { email: USERS.giulia.email } });
    await new Promise(r => setTimeout(r, 200));
    const token = lastResetToken(server);
    assert.ok(token, 'nessun token di reset nei log');
    await c.post('/reset-password', { form: `token=${token}&password%5Ba%5D=1` }).catch(() => null);
    assert.ok(await isAlive(server), 'il server è terminato');
  });

  test('POST /api/login con JSON malformato risponde 400 senza crash', async () => {
    const res = await fetch(server.url + '/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":'
    });
    assert.equal(res.status, 400);
    assert.ok(await isAlive(server));
  });
});

describe('V-17 — validazione allow-list', () => {
  test('username con caratteri non ammessi rifiutato', async () => {
    const c = new Client(server);
    await c.post('/register', { form: { username: '<b>admin</b>', email: 'nuovo1@shoplab.local', password: 'Password1234' } });
    const res = await c.login({ email: 'nuovo1@shoplab.local', password: 'Password1234' });
    assert.notEqual(res.headers.get('location'), '/', 'l\'account non doveva essere creato');
  });

  test('id non numerico rifiutato con 400', async () => {
    const res = await fetch(server.url + '/api/products/1abc');
    assert.equal(res.status, 400);
  });

  test('campi extra nel JSON rifiutati (strict)', async () => {
    const res = await fetch(server.url + '/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: USERS.mario.email, password: USERS.mario.password, role: 'admin' })
    });
    assert.equal(res.status, 400);
  });
});

describe('V-13 — messaggi d\'errore senza dettagli interni', () => {
  test('import immagine da host inesistente: nessun dettaglio DNS', async () => {
    const c = new Client(server);
    await c.login(USERS.mario);
    const fd = new FormData();
    fd.set('bio', 'test');
    fd.set('avatar_url', 'http://nonexistent.invalid/x.png');
    await fetch(server.url + '/profile', {
      method: 'POST', body: fd, headers: { cookie: c.cookieHeader() }, redirect: 'manual'
    });
    const msg = await c.notice('/profile');
    assert.ok(msg, 'nessun messaggio mostrato');
    assert.doesNotMatch(msg, /ENOTFOUND|getaddrinfo|Indirizzo di rete/);
  });
});

describe('V-20 — nessun redirect verso il Referer', () => {
  test('errore di upload: redirect a un path interno fisso', async () => {
    const c = new Client(server);
    await c.login(USERS.mario);
    const fd = new FormData();
    fd.set('avatar', new Blob(['x'], { type: 'text/html' }), 'x.html');
    const res = await fetch(server.url + '/profile', {
      method: 'POST', body: fd, redirect: 'manual',
      headers: { cookie: c.cookieHeader(), referer: 'https://evil.example/phish' }
    });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/profile');
  });
});
