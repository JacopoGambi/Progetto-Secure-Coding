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
 *
 * Tempo costante (V-06): se l'utente non esiste o è bloccato si esegue
 * comunque una verifica su un hash fittizio con gli stessi parametri.
 *
 * Rehash trasparente (V-16): gli hash bcrypt legacy vengono sostituiti con
 * Argon2id al primo login riuscito.
 */

const db = require('../database');
const { verifyPassword, verifyDummy, hashPassword } = require('./passwords');

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

const now = () => Math.floor(Date.now() / 1000);

async function authenticate(email, password) {
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);

  if (!user) {
    await verifyDummy(password);
    return null;
  }

  if (user.locked_until > now()) {
    await verifyDummy(password);
    console.warn(`Login rifiutato: account ${user.id} bloccato fino a ${user.locked_until}`);
    return null;
  }

  const { ok, needsRehash } = await verifyPassword(user.password, password);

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

  if (needsRehash) {
    db.prepare('UPDATE users SET password = ? WHERE id = ?')
      .run(await hashPassword(password), user.id);
    console.info(`Hash della password dell'account ${user.id} aggiornato ad Argon2id`);
  }

  if (user.failed_logins !== 0 || user.locked_until !== 0) {
    db.prepare('UPDATE users SET failed_logins = 0, locked_until = 0 WHERE id = ?').run(user.id);
  }

  return user;
}

module.exports = { authenticate, MAX_FAILURES, LOCK_MINUTES };
