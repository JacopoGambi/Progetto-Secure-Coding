'use strict';

/**
 * Rate limiting per IP sugli endpoint di autenticazione (V-03, V-07).
 *
 * È il primo livello di difesa contro brute force e credential stuffing:
 * limita quante richieste può fare un singolo indirizzo IP. Il secondo
 * livello (blocco per account) è in lib/auth.js.
 *
 * I limiti sono configurabili via ambiente; i valori di default sono pensati
 * per un uso umano normale (pochi tentativi ogni quarto d'ora).
 */

const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const MINUTE = 60 * 1000;

function limiter({ name, windowMs, limit, message }) {
  return rateLimit({
    windowMs,
    limit,
    identifier: name,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: req => ipKeyGenerator(req.ip),
    handler: (req, res) => {
      console.warn(`Rate limit "${name}" superato da ${req.ip} su ${req.method} ${req.path}`);
      if (req.path.startsWith('/api/')) {
        return res.status(429).json({ error: message });
      }
      res.status(429).send(message);
    }
  });
}

const envInt = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

// Login web e API, registrazione: 20 richieste ogni 15 minuti per IP.
const authLimiter = limiter({
  name: 'auth',
  windowMs: 15 * MINUTE,
  limit: envInt('AUTH_RATE_LIMIT', 20),
  message: 'Troppi tentativi. Riprova tra qualche minuto.'
});

// Recupero password: 5 richieste ogni 15 minuti per IP.
const forgotLimiter = limiter({
  name: 'forgot-password',
  windowMs: 15 * MINUTE,
  limit: envInt('FORGOT_RATE_LIMIT', 5),
  message: 'Troppe richieste di recupero password. Riprova tra qualche minuto.'
});

module.exports = { authLimiter, forgotLimiter };
