'use strict';

/**
 * Utility per i test di sicurezza.
 *
 * Ogni suite avvia l'applicazione come processo separato, su una porta libera
 * e con un database temporaneo: così i test possono verificare anche che il
 * processo non termini (V-01) e leggere i log del server (es. link di reset).
 *
 * APP_DIR permette di eseguire gli stessi test contro un'altra versione
 * dell'app (es. la baseline insicura) per dimostrare che lì falliscono.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const APP_DIR = process.env.APP_DIR || path.join(__dirname, '..');

// La baseline ha le password demo scritte nel codice (User123!): quando i test
// girano contro di essa (run-against-baseline.sh) si usano quelle.
const LEGACY = process.env.LEGACY_CREDENTIALS === '1';

// Credenziali usate solo nei test: nessun valore di default è nel codice dell'app.
const TEST_ENV = {
  NODE_ENV: 'test',
  ENV_FILE: path.join(os.tmpdir(), 'shoplab-no-env-file'),
  SESSION_SECRET: 'a3f1c9e8b7d6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8',
  PAYMENT_API_KEY: '9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c',
  ADMIN_USERNAME: 'admin',
  ADMIN_EMAIL: 'admin@shoplab.local',
  ADMIN_PASSWORD: LEGACY ? 'Admin123!' : 'Test-Admin-Passw0rd!42',
  SEED_DEMO_USERS: 'true',
  DEMO_USER_PASSWORD: LEGACY ? 'User123!' : 'Test-Demo-Passw0rd!42'
};

const USERS = {
  admin: { email: 'admin@shoplab.local', password: TEST_ENV.ADMIN_PASSWORD },
  mario: { email: 'mario@shoplab.local', password: TEST_ENV.DEMO_USER_PASSWORD },
  giulia: { email: 'giulia@shoplab.local', password: TEST_ENV.DEMO_USER_PASSWORD }
};

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function startServer(extraEnv = {}) {
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoplab-test-'));

  // La baseline ignora DATA_DIR e scrive sempre in APP_DIR/data: per isolare
  // i test tra loro, ogni istanza parte da un database pulito.
  if (LEGACY) {
    const legacyData = path.join(APP_DIR, 'data');
    for (const f of fs.existsSync(legacyData) ? fs.readdirSync(legacyData) : []) {
      if (/^(shoplab\.db|sessions\.sqlite)/.test(f)) fs.rmSync(path.join(legacyData, f), { force: true });
    }
  }
  const env = {
    ...process.env,
    ...TEST_ENV,
    PORT: String(port),
    DATA_DIR: dataDir,
    APP_URL: `http://localhost:${port}`,
    PAYMENT_API_URL: `http://localhost:${port}/mock-payments`,
    ...extraEnv
  };
  // null in extraEnv = variabile assente (per i test di configurazione mancante).
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v === null) delete env[k];
  }

  const child = spawn(process.execPath, ['app.js'], { cwd: APP_DIR, env });
  const server = {
    url: `http://localhost:${port}`,
    logs: '',
    exited: false,
    exitCode: null,
    child,
    dataDir
  };

  child.stdout.on('data', d => { server.logs += d; });
  child.stderr.on('data', d => { server.logs += d; });
  child.on('exit', code => { server.exited = true; server.exitCode = code; });

  // Attende il messaggio di avvio del PROPRIO processo (o la sua terminazione).
  // Non basta che la porta risponda: potrebbe rispondere un'istanza precedente
  // non ancora chiusa, falsando il test.
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (server.exited) {
      return server;
    }
    if (/ShopLab avviato/.test(server.logs)) {
      return server;
    }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('Il server non si è avviato:\n' + server.logs);
}

async function stopServer(server) {
  if (!server.exited) {
    server.child.kill();
    await new Promise(r => server.child.once('exit', r));
  }
  fs.rmSync(server.dataDir, { recursive: true, force: true });
}

/** true se il processo è ancora vivo e risponde. */
async function isAlive(server) {
  await new Promise(r => setTimeout(r, 300));
  if (server.exited) return false;
  try {
    await fetch(server.url + '/', { redirect: 'manual' });
    return true;
  } catch {
    return false;
  }
}

/** Cookie jar minimale: conserva i cookie tra una richiesta e l'altra. */
class Client {
  constructor(server) {
    this.server = server;
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  store(res) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1));
    }
  }

  async request(method, p, { form, json, body, headers = {} } = {}) {
    const h = { ...headers };
    if (this.cookies.size) h.cookie = this.cookieHeader();
    let payload = body;
    if (form) {
      h['content-type'] = 'application/x-www-form-urlencoded';
      payload = typeof form === 'string' ? form : new URLSearchParams(form).toString();
    }
    if (json !== undefined) {
      h['content-type'] = 'application/json';
      payload = typeof json === 'string' ? json : JSON.stringify(json);
    }
    const res = await fetch(this.server.url + p, { method, headers: h, body: payload, redirect: 'manual' });
    this.store(res);
    return res;
  }

  get(p, opts) { return this.request('GET', p, opts); }
  post(p, opts) { return this.request('POST', p, opts); }
  put(p, opts) { return this.request('PUT', p, opts); }

  /** Legge il messaggio flash mostrato nella pagina indicata. */
  async notice(p) {
    const html = await (await this.get(p)).text();
    const m = html.match(/class="notice">([^<]*)</);
    return m ? m[1] : null;
  }

  async login(user) {
    return this.post('/login', { form: { email: user.email, password: user.password } });
  }
}

async function apiLogin(server, user) {
  const res = await fetch(server.url + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: user.email, password: user.password })
  });
  const data = await res.json();
  return data.token;
}

/**
 * Apre il database dell'istanza in esecuzione (per ispezionare gli hash).
 * La baseline ignora DATA_DIR e usa la propria cartella data/.
 */
function openDb(server) {
  const Database = require('better-sqlite3');
  const own = path.join(server.dataDir, 'shoplab.db');
  const file = fs.existsSync(own) ? own : path.join(APP_DIR, 'data', 'shoplab.db');
  return new Database(file);
}

/** Estrae l'ultimo link di reset stampato nei log del server. */
function lastResetToken(server) {
  const all = [...server.logs.matchAll(/reset-password\?token=([a-f0-9]{64})/g)];
  return all.length ? all[all.length - 1][1] : null;
}

module.exports = {
  APP_DIR, TEST_ENV, USERS,
  startServer, stopServer, isAlive, Client, apiLogin, lastResetToken, openDb
};
