'use strict';

// Intervento 4 — user enumeration
// V-06 (differenza di tempi nel login, messaggio di registrazione)

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, stopServer, Client, USERS } = require('./helpers');

let server;
before(async () => { server = await startServer({ AUTH_RATE_LIMIT: '1000' }); });
after(async () => { await stopServer(server); });

const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function loginTime(path, email) {
  const t0 = performance.now();
  if (path === '/login') {
    await new Client(server).login({ email, password: 'password-sbagliata' });
  } else {
    await fetch(server.url + '/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'password-sbagliata' })
    });
  }
  return performance.now() - t0;
}

describe('V-06 — tempi di risposta indistinguibili', () => {
  for (const path of ['/login', '/api/login']) {
    test(`${path}: email esistente e inesistente impiegano tempi simili`, async () => {
      const existing = [];
      const ghost = [];
      for (let i = 0; i < 12; i++) {
        existing.push(await loginTime(path, USERS.admin.email));
        ghost.push(await loginTime(path, `nessuno${i}@shoplab.local`));
      }
      const a = median(existing);
      const b = median(ghost);
      const ratio = Math.max(a, b) / Math.min(a, b);
      assert.ok(ratio < 1.5, `esistente ${a.toFixed(1)} ms, inesistente ${b.toFixed(1)} ms (rapporto ${ratio.toFixed(2)})`);
    });
  }
});

describe('V-06 — registrazione senza enumerazione delle email', () => {
  async function register(email, username) {
    const c = new Client(server);
    const res = await c.post('/register', { form: { username, email, password: 'UnaPasswordLunga!42' } });
    const location = res.headers.get('location');
    const msg = await c.notice(location);
    const loggedIn = /Logout/.test(await (await c.get('/')).text());
    return { status: res.status, location, msg, loggedIn };
  }

  test('email già registrata: risposta identica a una registrazione nuova', async () => {
    const fresh = await register('nuova.email@shoplab.local', 'utente_nuovo');
    const taken = await register(USERS.mario.email, 'altro_utente');
    assert.deepEqual(taken, fresh);
  });

  test('nessun login automatico dopo la registrazione', async () => {
    const r = await register('ancora.nuova@shoplab.local', 'utente_tre');
    assert.equal(r.loggedIn, false);
  });

  test('il nuovo account funziona con le credenziali scelte', async () => {
    const res = await new Client(server).login({ email: 'nuova.email@shoplab.local', password: 'UnaPasswordLunga!42' });
    assert.equal(res.headers.get('location'), '/');
  });

  test('l\'email già registrata non viene sovrascritta', async () => {
    const res = await new Client(server).login({ email: USERS.mario.email, password: 'UnaPasswordLunga!42' });
    assert.notEqual(res.headers.get('location'), '/');
    const ok = await new Client(server).login(USERS.mario);
    assert.equal(ok.headers.get('location'), '/');
  });
});
