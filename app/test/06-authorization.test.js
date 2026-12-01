'use strict';

// Intervento 6 — autorizzazione ricalcolata a ogni richiesta e revoca delle sessioni
// V-04 (privilegio stantio in sessione), V-05 (sessioni valide dopo il reset)

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, stopServer, Client, USERS, lastResetToken } = require('./helpers');

let server;
before(async () => { server = await startServer({ AUTH_RATE_LIMIT: '1000', FORGOT_RATE_LIMIT: '1000' }); });
after(async () => { await stopServer(server); });

describe('V-04 — il ruolo viene letto dal database a ogni richiesta', () => {
  test('un admin declassato perde subito l\'accesso a /admin', async () => {
    const admin = new Client(server);
    await admin.login(USERS.admin);
    await admin.post('/admin/users/2/role', { form: { role: 'admin' } });

    const mario = new Client(server);
    await mario.login(USERS.mario);
    assert.equal((await mario.get('/admin')).status, 200, 'mario promosso non vede /admin');

    await admin.post('/admin/users/2/role', { form: { role: 'user' } });
    assert.equal((await mario.get('/admin')).status, 403, 'mario declassato accede ancora a /admin');
  });

  test('un utente declassato non può più cambiare i ruoli', async () => {
    const admin = new Client(server);
    await admin.login(USERS.admin);
    await admin.post('/admin/users/3/role', { form: { role: 'admin' } });
    const giulia = new Client(server);
    await giulia.login(USERS.giulia);
    await admin.post('/admin/users/3/role', { form: { role: 'user' } });

    const res = await giulia.post('/admin/users/3/role', { form: { role: 'admin' } });
    assert.equal(res.status, 403);
  });

  test('una promozione ha effetto senza nuovo login', async () => {
    const mario = new Client(server);
    await mario.login(USERS.mario);
    const admin = new Client(server);
    await admin.login(USERS.admin);
    await admin.post('/admin/users/2/role', { form: { role: 'admin' } });
    assert.equal((await mario.get('/admin')).status, 200);
    await admin.post('/admin/users/2/role', { form: { role: 'user' } });
  });
});

describe('V-05 — il reset della password revoca le sessioni esistenti', () => {
  test('la sessione rubata non sopravvive al reset della password', async () => {
    const victim = new Client(server);
    await victim.login(USERS.giulia);
    // l'attaccante possiede una copia del cookie di sessione della vittima
    const attacker = new Client(server);
    attacker.cookies = new Map(victim.cookies);
    assert.equal((await attacker.get('/profile')).status, 200);

    await new Client(server).post('/forgot-password', { form: { email: USERS.giulia.email } });
    await new Promise(r => setTimeout(r, 200));
    const token = lastResetToken(server);
    const reset = await new Client(server).post('/reset-password', { form: { token, password: 'Nuova-Password-Sicura!7' } });
    assert.equal(reset.headers.get('location'), '/login');

    const res = await attacker.get('/profile');
    assert.equal(res.status, 302, 'la vecchia sessione è ancora valida');
    assert.equal(res.headers.get('location'), '/login');
  });

  test('dopo il reset si accede con la nuova password', async () => {
    const res = await new Client(server).login({ email: USERS.giulia.email, password: 'Nuova-Password-Sicura!7' });
    assert.equal(res.headers.get('location'), '/');
  });
});
