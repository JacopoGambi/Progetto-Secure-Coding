'use strict';

/**
 * Autenticazione con credenziali, condivisa da login web e login API.
 *
 * Blocco temporaneo dell'account (V-03): dopo MAX_FAILURES tentativi falliti
 * consecutivi l'account resta bloccato per LOCK_MINUTES, indipendentemente
 * dall'IP di provenienza. Durante il blocco anche la password corretta viene
 * rifiutata, con lo stesso messaggio generico di una password errata, così
 * il blocco non rivela se l'account esiste.
 *
 * Il blocco è temporaneo e breve per limitare l'abuso inverso (un attaccante
 * che blocca di proposito l'account della vittima).
 */

const bcrypt = require('bcryptjs');
const db = require('../database');

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const BCRYPT_COST = 12;

const now = () => Math.floor(Date.now() / 1000);

// Hash fittizio con lo stesso costo degli hash reali: quando l'utente non
// esiste (o è bloccato) si esegue comunque una verifica, così il tempo di
// risposta non rivela se l'account esiste (V-06, CWE-208).
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-constant-time', BCRYPT_COST);

async function authenticate(email, password) {
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);

  if (!user) {
    await bcrypt.compare(password, DUMMY_HASH);
    return null;
  }

  if (user.locked_until > now()) {
    await bcrypt.compare(password, DUMMY_HASH);
    console.warn(`Login rifiutato: account ${user.id} bloccato fino a ${user.locked_until}`);
    return null;
  }

  const ok = await bcrypt.compare(password, user.password);

  if (!ok) {
    const failures = user.failed_logins + 1;
    if (failures >= MAX_FAILURES) {
      db.prepare('UPDATE users SET failed_logins = 0, locked_until = ? WHERE id = ?')
        .run(now() + LOCK_MINUTES * 60, user.id);
      console.warn(`Account ${user.id} bloccato per ${LOCK_MINUTES} minuti dopo ${failures} tentativi falliti`);
    } else {
      db.prepare('UPDATE users SET failed_logins = ? WHERE id = ?').run(failures, user.id);
    }
    return null;
  }

  if (user.failed_logins !== 0 || user.locked_until !== 0) {
    db.prepare('UPDATE users SET failed_logins = 0, locked_until = 0 WHERE id = ?').run(user.id);
  }

  return user;
}

module.exports = { authenticate, MAX_FAILURES, LOCK_MINUTES, BCRYPT_COST };
