'use strict';

// Test funzionali di non-regressione: l'hardening non deve rompere le
// funzionalità richieste dalla traccia (requisiti a–h).

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, stopServer, Client, USERS, apiLogin } = require('./helpers');

let server;
before(async () => { server = await startServer(); });
after(async () => { await stopServer(server); });

describe('Flussi principali', () => {
  test('registrazione e login', async () => {
    const c = new Client(server);
    const reg = await c.post('/register', {
      form: { username: 'nuovo_utente', email: 'nuovo@shoplab.local', password: 'UnaPasswordLunga!42' }
    });
    assert.equal(reg.status, 302);
    // Dopo l'intervento 4 la registrazione non effettua il login automatico.
    assert.ok(['/', '/login'].includes(reg.headers.get('location')));

    const c2 = new Client(server);
    const res = await c2.login({ email: 'nuovo@shoplab.local', password: 'UnaPasswordLunga!42' });
    assert.equal(res.headers.get('location'), '/');
    assert.match(await (await c2.get('/')).text(), /nuovo_utente/);
  });

  test('catalogo: ricerca e ordinamento', async () => {
    const html = await (await fetch(server.url + '/?q=Cuffie&sort=price&order=asc')).text();
    assert.match(html, /Cuffie Wireless/);
    assert.doesNotMatch(html, /Zaino Urban/);
    const sorted = await (await fetch(server.url + '/?sort=price&order=asc')).text();
    assert.ok(sorted.indexOf('Zaino Urban') < sorted.indexOf('Smartwatch Sport'));
  });

  test('recensione con Markdown sanificato', async () => {
    const c = new Client(server);
    await c.login(USERS.mario);
    await c.post('/products/1/reviews', { form: { rating: '5', comment: '**ottimo** <img src=x onerror=alert(1)>' } });
    const html = await (await c.get('/products/1')).text();
    assert.match(html, /<strong>ottimo<\/strong>/);
    // Il testo può comparire escapato (&lt;img…) nella textarea di modifica:
    // ciò che non deve esistere è un tag <img> attivo con l'handler.
    assert.doesNotMatch(html, /<img[^>]*onerror/i);
  });

  test('ordine, pagamento e annullamento', async () => {
    const c = new Client(server);
    await c.login(USERS.mario);
    const o = await c.post('/orders', { form: { product_id: '2', quantity: '1' } });
    const orderPath = o.headers.get('location');
    assert.match(orderPath, /^\/orders\/\d+$/);
    await c.post(orderPath + '/pay');
    assert.match(await (await c.get(orderPath)).text(), /status paid/);

    const o2 = await c.post('/orders', { form: { product_id: '3', quantity: '2' } });
    await c.post(o2.headers.get('location') + '/cancel');
    assert.match(await (await c.get(o2.headers.get('location'))).text(), /status cancelled/);
  });

  test('profilo: bio aggiornata e visibile nel profilo pubblico', async () => {
    const c = new Client(server);
    await c.login(USERS.giulia);
    const fd = new FormData();
    fd.set('bio', 'Ciao, sono *Giulia*');
    fd.set('avatar_url', '');
    await fetch(server.url + '/profile', { method: 'POST', body: fd, headers: { cookie: c.cookieHeader() }, redirect: 'manual' });
    const html = await (await fetch(server.url + '/users/3')).text();
    assert.match(html, /<em>Giulia<\/em>/);
  });

  test('upload di un\'immagine PNG valida', async () => {
    const c = new Client(server);
    await c.login(USERS.giulia);
    // PNG 1x1 trasparente
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const fd = new FormData();
    fd.set('bio', 'con avatar');
    fd.set('avatar', new Blob([png], { type: 'image/png' }), 'avatar.png');
    await fetch(server.url + '/profile', { method: 'POST', body: fd, headers: { cookie: c.cookieHeader() }, redirect: 'manual' });
    const html = await (await c.get('/profile')).text();
    const m = html.match(/src="(\/uploads\/[^"]+)"/);
    assert.ok(m, 'avatar non salvato');
    const img = await fetch(server.url + m[1]);
    assert.equal(img.status, 200);
  });

  test('admin: crea prodotto e cambia ruolo', async () => {
    const c = new Client(server);
    await c.login(USERS.admin);
    const fd = new FormData();
    for (const [k, v] of Object.entries({ name: 'Mouse Test', description: 'Mouse', price: '19.90', stock: '5', image_url: '' })) fd.set(k, v);
    await fetch(server.url + '/admin/products', { method: 'POST', body: fd, headers: { cookie: c.cookieHeader() }, redirect: 'manual' });
    assert.match(await (await c.get('/admin')).text(), /Mouse Test/);

    const r = await c.post('/admin/users/2/role', { form: { role: 'admin' } });
    assert.equal(r.status, 302);
    assert.match(await (await c.get('/admin/users?q=mario')).text(), /mario@shoplab\.local/);
    await c.post('/admin/users/2/role', { form: { role: 'user' } });
  });

  test('utente standard escluso dal pannello admin', async () => {
    const c = new Client(server);
    await c.login(USERS.mario);
    assert.equal((await c.get('/admin')).status, 403);
  });

  test('API: login, ordini e aggiornamento profilo', async () => {
    const token = await apiLogin(server, USERS.mario);
    assert.match(token, /^[a-f0-9]{64}$/);
    const auth = { authorization: 'Bearer ' + token };
    const orders = await (await fetch(server.url + '/api/orders', { headers: auth })).json();
    assert.ok(Array.isArray(orders.orders));
    const upd = await fetch(server.url + '/api/profile', {
      method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ bio: 'bio da API' })
    });
    assert.equal(upd.status, 200);
    const prod = await (await fetch(server.url + '/api/products/1')).json();
    assert.equal(prod.product.id, 1);
  });

  test('reset password completo', async () => {
    const c = new Client(server);
    await c.post('/forgot-password', { form: { email: 'nuovo@shoplab.local' } });
    await new Promise(r => setTimeout(r, 200));
    const token = [...server.logs.matchAll(/reset-password\?token=([a-f0-9]{64})/g)].pop()[1];
    const res = await c.post('/reset-password', { form: { token, password: 'NuovaPassword!2026' } });
    assert.equal(res.headers.get('location'), '/login');
    const login = await new Client(server).login({ email: 'nuovo@shoplab.local', password: 'NuovaPassword!2026' });
    assert.equal(login.headers.get('location'), '/');
  });
});
