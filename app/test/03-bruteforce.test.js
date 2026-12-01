'use strict';

// Intervento 3 — protezione contro brute force e abuso del reset password
// V-03 (brute force), V-07 (/forgot-password senza limiti)

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, stopServer, Client, USERS, apiLogin } = require('./helpers');

async function withServer(env, fn) {
  const server = await startServer(env);
  try { await fn(server); } finally { await stopServer(server); }
}

// Per isolare il blocco per account dal rate limit per IP, queste prove
// alzano il limite per IP: si verifica solo il secondo livello di difesa.
const NO_IP_LIMIT = { AUTH_RATE_LIMIT: '1000', FORGOT_RATE_LIMIT: '1000' };

describe('V-03 — blocco temporaneo dell\'account', () => {
  test('dopo 5 password errate anche quella corretta viene rifiutata (web)', async () => {
    await withServer(NO_IP_LIMIT, async server => {
      for (let i = 0; i < 5; i++) {
        await new Client(server).login({ email: USERS.mario.email, password: 'sbagliata' + i });
      }
      const res = await new Client(server).login(USERS.mario);
      assert.notEqual(res.headers.get('location'), '/', 'login riuscito su account sotto attacco');
    });
  });

  test('il blocco vale anche per l\'API e da qualunque client', async () => {
    await withServer(NO_IP_LIMIT, async server => {
      for (let i = 0; i < 5; i++) {
        await fetch(server.url + '/api/login', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: USERS.giulia.email, password: 'sbagliata' + i })
        });
      }
      const token = await apiLogin(server, USERS.giulia);
      assert.equal(token, undefined, 'token emesso su account sotto attacco');
      const web = await new Client(server).login(USERS.giulia);
      assert.notEqual(web.headers.get('location'), '/');
    });
  });

  test('il messaggio di blocco è identico a quello di password errata', async () => {
    await withServer(NO_IP_LIMIT, async server => {
      const wrong = new Client(server);
      await wrong.login({ email: USERS.mario.email, password: 'sbagliata' });
      const wrongMsg = await wrong.notice('/login');
      for (let i = 0; i < 5; i++) {
        await new Client(server).login({ email: USERS.mario.email, password: 'x' + i });
      }
      const locked = new Client(server);
      await locked.login(USERS.mario);
      const lockedMsg = await locked.notice('/login');
      const ghost = new Client(server);
      await ghost.login({ email: 'inesistente@shoplab.local', password: 'x' });
      assert.equal(lockedMsg, wrongMsg);
      assert.equal(await ghost.notice('/login'), wrongMsg);
    });
  });
});

describe('V-03 — rate limit per IP', () => {
  test('oltre 20 tentativi in 15 minuti dallo stesso IP: 429', async () => {
    await withServer({}, async server => {
      const codes = [];
      for (let i = 0; i < 25; i++) {
        const res = await fetch(server.url + '/api/login', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: `utente${i}@shoplab.local`, password: 'x' })
        });
        codes.push(res.status);
      }
      assert.ok(codes.includes(429), `nessun 429: ${codes.join(',')}`);
    });
  });
});

describe('V-07 — /forgot-password limitato', () => {
  test('al massimo 3 token di reset all\'ora per account', async () => {
    await withServer(NO_IP_LIMIT, async server => {
      for (let i = 0; i < 20; i++) {
        await new Client(server).post('/forgot-password', { form: { email: USERS.mario.email } });
      }
      await new Promise(r => setTimeout(r, 200));
      const tokens = [...server.logs.matchAll(/reset-password\?token=/g)].length;
      assert.ok(tokens <= 3, `${tokens} token generati`);
    });
  });

  test('rate limit per IP: oltre 5 richieste in 15 minuti: 429', async () => {
    await withServer({}, async server => {
      const codes = [];
      for (let i = 0; i < 8; i++) {
        const res = await new Client(server).post('/forgot-password', { form: { email: `x${i}@shoplab.local` } });
        codes.push(res.status);
      }
      assert.ok(codes.includes(429), `nessun 429: ${codes.join(',')}`);
    });
  });
});
