'use strict';

// Intervento 5 — memorizzazione e robustezza delle password
// V-16 (policy debole, troncamento bcrypt a 72 byte) + migrazione ad Argon2id

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { startServer, stopServer, Client, USERS, openDb, lastResetToken } = require('./helpers');

let server;
before(async () => { server = await startServer({ AUTH_RATE_LIMIT: '1000', FORGOT_RATE_LIMIT: '1000' }); });
after(async () => { await stopServer(server); });

async function register(username, email, password) {
  await new Client(server).post('/register', { form: { username, email, password } });
  const res = await new Client(server).login({ email, password });
  return res.headers.get('location') === '/';
}

function storedHash(email) {
  const db = openDb(server);
  try {
    return db.prepare('SELECT password FROM users WHERE email = ?').get(email)?.password;
  } finally {
    db.close();
  }
}

describe('Argon2id', () => {
  test('le nuove password sono salvate con Argon2id e parametri OWASP', async () => {
    assert.ok(await register('utente_argon', 'argon@shoplab.local', 'CavalloBatteriaGraffetta'));
    assert.match(storedHash('argon@shoplab.local'), /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  test('gli hash bcrypt esistenti vengono convertiti al primo login', async () => {
    const db = openDb(server);
    const legacy = bcrypt.hashSync('PasswordLegacy!2024', 10);
    db.prepare('INSERT INTO users (username, email, password) VALUES (?, ?, ?)')
      .run('utente_legacy', 'legacy@shoplab.local', legacy);
    db.close();

    const res = await new Client(server).login({ email: 'legacy@shoplab.local', password: 'PasswordLegacy!2024' });
    assert.equal(res.headers.get('location'), '/', 'login con hash legacy fallito');
    assert.match(storedHash('legacy@shoplab.local'), /^\$argon2id\$/, 'hash non aggiornato');
  });
});

describe('V-16 — nessun troncamento a 72 byte', () => {
  test('password lunghe: conta anche la parte oltre il 72° byte', async () => {
    const base = 'x'.repeat(30) + 'Questa-parte-iniziale-supera-i-settantadue-byte!!';
    const real = base + 'FINALE-VERO';
    assert.ok(Buffer.byteLength(base) > 72);
    assert.ok(await register('utente_lungo', 'lungo@shoplab.local', real));
    const res = await new Client(server).login({ email: 'lungo@shoplab.local', password: base + 'FINALE-FALSO' });
    assert.notEqual(res.headers.get('location'), '/', 'accettata una password diversa dopo il 72° byte');
  });
});

describe('V-16 — policy delle password', () => {
  test('meno di 12 caratteri: rifiutata', async () => {
    assert.equal(await register('utente_corto', 'corto@shoplab.local', 'Abc123!xyz'), false);
  });

  test('password comune: rifiutata', async () => {
    assert.equal(await register('utente_comune', 'comune@shoplab.local', 'password1234'), false);
  });

  test('password che contiene lo username: rifiutata', async () => {
    assert.equal(await register('mariorossi', 'mrossi@shoplab.local', 'mariorossi2026!'), false);
  });

  test('la policy vale anche per il reset della password', async () => {
    const c = new Client(server);
    await c.post('/forgot-password', { form: { email: USERS.giulia.email } });
    await new Promise(r => setTimeout(r, 200));
    const token = lastResetToken(server);
    await c.post('/reset-password', { form: { token, password: 'Corta12345' } });
    const login = await new Client(server).login({ email: USERS.giulia.email, password: 'Corta12345' });
    assert.notEqual(login.headers.get('location'), '/');
  });
});
