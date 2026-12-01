'use strict';

/**
 * Configurazione validata all'avvio (V-02, V-09, V-21).
 *
 * Nessun segreto ha un valore di default nel codice: se manca, è troppo corto
 * o è ancora un segnaposto, l'applicazione rifiuta di partire (fail-fast),
 * in qualunque ambiente e non solo in produzione.
 */

const PLACEHOLDER = /change|example|placeholder|changeme|^x+$|secret$|development|default/i;

const env = process.env;
const errors = [];

function requireSecret(name, minLength) {
  const value = env[name];
  if (!value) {
    errors.push(`${name} non impostata`);
  } else if (value.length < minLength) {
    errors.push(`${name} troppo corta (minimo ${minLength} caratteri)`);
  } else if (PLACEHOLDER.test(value)) {
    errors.push(`${name} contiene ancora un valore segnaposto`);
  }
  return value;
}

const nodeEnv = env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';

const config = {
  nodeEnv,
  isProduction,
  port: Number(env.PORT) || 3000,
  appUrl: env.APP_URL || `http://localhost:${Number(env.PORT) || 3000}`,

  sessionSecret: requireSecret('SESSION_SECRET', 32),

  // Durata delle sessioni (V-18): scadenza per inattività e durata massima
  // assoluta, in secondi.
  session: {
    idleTimeout: Number(env.SESSION_IDLE_TIMEOUT) || 30 * 60,
    absoluteTimeout: Number(env.SESSION_ABSOLUTE_TIMEOUT) || 8 * 60 * 60
  },

  // Numero di reverse proxy fidati davanti all'app (per req.ip e HTTPS).
  trustProxy: Number(env.TRUST_PROXY) || 0,

  payment: {
    apiUrl: env.PAYMENT_API_URL || '',
    apiKey: requireSecret('PAYMENT_API_KEY', 24),
    // Il provider simulato esiste solo fuori dalla produzione (V-21).
    mockEnabled: !isProduction
  },

  admin: {
    username: env.ADMIN_USERNAME || 'admin',
    email: env.ADMIN_EMAIL || '',
    password: env.ADMIN_PASSWORD || ''
  },

  demo: {
    // Utenti dimostrativi solo se richiesti esplicitamente e mai in produzione.
    enabled: env.SEED_DEMO_USERS === 'true' && !isProduction,
    password: env.DEMO_USER_PASSWORD || ''
  }
};

if (!config.payment.apiUrl) {
  errors.push('PAYMENT_API_URL non impostata');
}

if (errors.length) {
  // Messaggio esplicito per chi installa l'app, senza mai stampare i valori.
  console.error('Configurazione non valida:\n - ' + errors.join('\n - ') +
    '\nCopia .env.example in .env e imposta valori robusti (vedi README).');
  process.exit(1);
}

module.exports = config;
