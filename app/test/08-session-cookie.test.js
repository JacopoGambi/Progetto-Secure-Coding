'use strict';

// Intervento 8 — configurazione del cookie e durata delle sessioni
// V-18 (cookie con nome di default, Secure solo in produzione, 7 giorni fissi)

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, stopServer, Client, USERS } = require('./helpers');

async function withServer(env, fn) {
  const server = await startServer({ AUTH_RATE_LIMIT: '1000', ...env });
  try { await fn(server); } finally { await stopServer(server); }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function loginCookie(server, headers = {}) {
  const res = await fetch(server.url + '/login', {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams({ email: USERS.mario.email, password: USERS.mario.password })
  });
  return res.headers.getSetCookie().find(c => /sid=/.test(c)) || '';
}

/** Durata del cookie in secondi, da Max-Age o da Expires. */
function lifetime(cookie) {
  const maxAge = cookie.match(/Max-Age=(\d+)/i);
  if (maxAge) return Number(maxAge[1]);
  const expires = cookie.match(/Expires=([^;]+)/i);
  return expires ? (new Date(expires[1]) - Date.now()) / 1000 : Infinity;
}

describe('V-18 — attributi del cookie di sessione', () => {
  test('nome dedicato, HttpOnly e SameSite=Lax', async () => {
    await withServer({}, async server => {
      const cookie = await loginCookie(server);
      assert.ok(cookie, 'nessun cookie di sessione');
      assert.doesNotMatch(cookie, /^connect\.sid=/, 'nome di default di express-session');
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /SameSite=Lax/i);
    });
  });

  test('scadenza per inattività di al massimo 30 minuti', async () => {
    await withServer({}, async server => {
      const seconds = lifetime(await loginCookie(server));
      assert.ok(seconds <= 30 * 60 + 5, `durata del cookie: ${Math.round(seconds)} s`);
    });
  });

  test('in produzione dietro proxy HTTPS: Secure e prefisso __Host-', async () => {
    await withServer({ NODE_ENV: 'production', TRUST_PROXY: '1', SEED_DEMO_USERS: null }, async server => {
      // in produzione non ci sono utenti demo: si usa l'admin
      const res = await fetch(server.url + '/login', {
        method: 'POST', redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-proto': 'https' },
        body: new URLSearchParams({ email: USERS.admin.email, password: USERS.admin.password })
      });
      const cookie = res.headers.getSetCookie().find(c => /sid=/.test(c)) || '';
      assert.match(cookie, /^__Host-/, `cookie: ${cookie || '(assente)'}`);
      assert.match(cookie, /Secure/i);
      assert.match(cookie, /Path=\//i);
      assert.doesNotMatch(cookie, /Domain=/i);
    });
  });
});

describe('V-18 — durata delle sessioni', () => {
  test('la sessione scade dopo il periodo di inattività', async () => {
    await withServer({ SESSION_IDLE_TIMEOUT: '2' }, async server => {
      const c = new Client(server);
      await c.login(USERS.mario);
      assert.equal((await c.get('/profile')).status, 200);
      await sleep(3000);
      assert.equal((await c.get('/profile')).status, 302, 'sessione ancora valida dopo l\'inattività');
    });
  });

  test('l\'attività rinnova la scadenza per inattività', async () => {
    await withServer({ SESSION_IDLE_TIMEOUT: '3' }, async server => {
      const c = new Client(server);
      await c.login(USERS.mario);
      for (let i = 0; i < 3; i++) {
        await sleep(1500);
        assert.equal((await c.get('/profile')).status, 200, `sessione persa dopo ${(i + 1) * 1.5} s di uso continuo`);
      }
    });
  });

  test('la sessione scade comunque dopo la durata massima assoluta', async () => {
    await withServer({ SESSION_IDLE_TIMEOUT: '60', SESSION_ABSOLUTE_TIMEOUT: '3' }, async server => {
      const c = new Client(server);
      await c.login(USERS.mario);
      for (let i = 0; i < 4; i++) {
        await sleep(1000);
        await c.get('/profile');
      }
      assert.equal((await c.get('/profile')).status, 302, 'sessione attiva oltre la durata massima');
    });
  });
});
