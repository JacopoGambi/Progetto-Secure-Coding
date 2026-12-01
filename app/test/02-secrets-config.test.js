'use strict';

// Intervento 2 — credenziali di default e segreti hardcoded
// V-02 (credenziali di default), V-09 (segreti di fallback), V-21 (mock di pagamento)

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, stopServer, Client } = require('./helpers');

/** Avvia un'istanza con la configurazione indicata ed esegue fn. */
async function withServer(env, fn) {
  const server = await startServer(env);
  try {
    await fn(server);
  } finally {
    await stopServer(server);
  }
}

describe('V-02 — nessuna credenziale di default', () => {
  test('senza ADMIN_PASSWORD l\'app non parte (niente admin con password nota)', async () => {
    await withServer({ ADMIN_PASSWORD: null }, async server => {
      if (!server.exited) {
        const res = await new Client(server).login({ email: 'admin@shoplab.local', password: 'Admin123!' });
        assert.notEqual(res.headers.get('location'), '/', 'login admin con la password di default riuscito');
      }
      assert.ok(server.exited, 'l\'app si è avviata senza password admin configurata');
    });
  });

  test('gli utenti demo esistono solo se richiesti esplicitamente', async () => {
    await withServer({ SEED_DEMO_USERS: null, DEMO_USER_PASSWORD: null }, async server => {
      const res = await new Client(server).login({ email: 'mario@shoplab.local', password: 'User123!' });
      assert.notEqual(res.headers.get('location'), '/', 'utente demo con password nota presente');
    });
  });

  test('gli utenti demo non vengono mai creati in produzione', async () => {
    await withServer({ NODE_ENV: 'production' }, async server => {
      const res = await new Client(server).login({ email: 'mario@shoplab.local', password: 'User123!' });
      assert.notEqual(res.headers.get('location'), '/');
    });
  });
});

describe('V-09 — nessun segreto di fallback', () => {
  test('senza SESSION_SECRET l\'app non parte', async () => {
    await withServer({ SESSION_SECRET: null }, async server => {
      assert.ok(server.exited, 'avviata senza SESSION_SECRET');
      assert.notEqual(server.exitCode, 0);
    });
  });

  test('SESSION_SECRET segnaposto di .env.example rifiutato anche in produzione', async () => {
    await withServer({ NODE_ENV: 'production', SESSION_SECRET: 'change-this-to-a-long-random-secret' }, async server => {
      assert.ok(server.exited, 'avviata con il segnaposto pubblico');
    });
  });

  test('senza PAYMENT_API_KEY l\'app non parte', async () => {
    await withServer({ PAYMENT_API_KEY: null }, async server => {
      assert.ok(server.exited, 'avviata senza PAYMENT_API_KEY');
    });
  });

  test('il messaggio d\'errore non stampa i valori dei segreti', async () => {
    const secret = 'short-but-secret-value';
    await withServer({ SESSION_SECRET: secret }, async server => {
      assert.ok(server.exited);
      assert.ok(!server.logs.includes(secret), 'il valore del segreto è finito nei log');
    });
  });
});

describe('V-21 — mock di pagamento', () => {
  test('in produzione l\'endpoint mock non esiste', async () => {
    await withServer({ NODE_ENV: 'production' }, async server => {
      const res = await fetch(server.url + '/mock-payments/charges', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer shoplab-development-key' },
        body: JSON.stringify({ amount: 1, currency: 'EUR', orderId: 1, customerEmail: 'a@b.it' })
      });
      assert.equal(res.status, 404);
    });
  });

  test('in sviluppo la chiave sbagliata viene rifiutata', async () => {
    await withServer({}, async server => {
      const res = await fetch(server.url + '/mock-payments/charges', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer shoplab-development-key' },
        body: JSON.stringify({ amount: 1, currency: 'EUR', orderId: 1, customerEmail: 'a@b.it' })
      });
      assert.equal(res.status, 401);
    });
  });
});
