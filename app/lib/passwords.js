'use strict';

/**
 * Gestione delle password (V-16).
 *
 * - Hash con Argon2id, parametri minimi raccomandati da OWASP
 *   (Password Storage Cheat Sheet): m = 19 MiB, t = 2, p = 1.
 *   Salt casuale di 16 byte generato dalla libreria per ogni hash.
 *   A differenza di bcrypt non tronca le password oltre i 72 byte.
 * - Compatibilità con gli hash bcrypt della versione precedente, che vengono
 *   convertiti in Argon2id al primo login riuscito (rehash trasparente).
 * - Policy: almeno 12 caratteri (OWASP ASVS), nessuna regola di composizione
 *   obbligatoria (NIST SP 800-63B), blocco delle password più comuni e di
 *   quelle che contengono username o email.
 */

const argon2 = require('argon2');
const bcrypt = require('bcryptjs');

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1
};

const MIN_LENGTH = 12;
const MAX_LENGTH = 128;

// Estratto delle password più diffuse nei data breach (es. liste SecLists /
// Have I Been Pwned). In produzione si userebbe una lista completa o l'API
// k-anonymity di HIBP.
const COMMON = new Set([
  '123456789012', 'password1234', 'passwordpassword', 'qwertyuiopas',
  'qwerty123456', '1q2w3e4r5t6y', 'iloveyou1234', 'abcdefghijkl',
  'password123!', 'password12345', 'administrator', 'admin1234567',
  'letmein12345', 'welcome12345', 'changeme1234', '111111111111',
  '000000000000', 'aaaaaaaaaaaa', 'football1234', 'monkey123456',
  'sunshine1234', 'princess1234', 'dragon123456', 'shoplab12345',
  'qwertyqwerty', 'asdfghjklzxc', 'zaq12wsxcde3', 'trustno1trustno1'
]);

function validatePassword(password, { username = '', email = '' } = {}) {
  if (typeof password !== 'string' || password.length < MIN_LENGTH) {
    return `La password deve avere almeno ${MIN_LENGTH} caratteri.`;
  }
  if (password.length > MAX_LENGTH) {
    return `La password può avere al massimo ${MAX_LENGTH} caratteri.`;
  }
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) {
    return 'Password troppo comune: scegline una meno prevedibile.';
  }
  const localPart = email.split('@')[0].toLowerCase();
  if ((username && lower.includes(username.toLowerCase())) ||
      (localPart.length >= 3 && lower.includes(localPart))) {
    return 'La password non deve contenere lo username o l\'indirizzo email.';
  }
  return null;
}

function hashPassword(password) {
  return argon2.hash(password, ARGON2_OPTIONS);
}

/**
 * Verifica la password contro l'hash salvato.
 * Restituisce { ok, needsRehash }: needsRehash è true per gli hash bcrypt
 * legacy o per hash Argon2 con parametri diversi da quelli correnti.
 */
async function verifyPassword(stored, password) {
  if (stored.startsWith('$argon2')) {
    const ok = await argon2.verify(stored, password);
    return { ok, needsRehash: ok && argon2.needsRehash(stored, ARGON2_OPTIONS) };
  }
  if (stored.startsWith('$2')) {
    const ok = await bcrypt.compare(password, stored);
    return { ok, needsRehash: ok };
  }
  return { ok: false, needsRehash: false };
}

// Hash fittizio per le verifiche a tempo costante (utente inesistente o bloccato).
const dummyHash = hashPassword('dummy-password-for-constant-time');

async function verifyDummy(password) {
  await argon2.verify(await dummyHash, password);
}

module.exports = {
  ARGON2_OPTIONS, MIN_LENGTH, MAX_LENGTH,
  validatePassword, hashPassword, verifyPassword, verifyDummy
};
