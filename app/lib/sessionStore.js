'use strict';

/**
 * Store delle sessioni su SQLite tramite better-sqlite3 (V-15, V-18).
 *
 * Sostituisce connect-sqlite3, che dipende dal driver nativo "sqlite3" e da
 * una catena di build (node-gyp → tar, make-fetch-happen, ...) con 7
 * vulnerabilità note (npm audit: 1 critical, 4 high). Il progetto usa già
 * better-sqlite3 per i dati, quindi lo store non aggiunge dipendenze.
 * L'alternativa pubblicata su npm (better-sqlite3-session-store) è ferma al
 * 2022, per questo si è scelta un'implementazione minimale del contratto
 * di express-session (get, set, destroy, touch).
 */

const session = require('express-session');

class SqliteSessionStore extends session.Store {
  constructor(db, { cleanupIntervalMs = 15 * 60 * 1000 } = {}) {
    super();
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        sid TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires);
    `);
    this.stmt = {
      get: db.prepare('SELECT sess FROM sessions WHERE sid = ? AND expires > ?'),
      set: db.prepare(`
        INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires
      `),
      touch: db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?'),
      destroy: db.prepare('DELETE FROM sessions WHERE sid = ?'),
      cleanup: db.prepare('DELETE FROM sessions WHERE expires <= ?')
    };
    // Rimozione periodica delle sessioni scadute (non blocca la chiusura del processo).
    this.timer = setInterval(() => this.stmt.cleanup.run(Date.now()), cleanupIntervalMs);
    this.timer.unref();
  }

  static expiresAt(sess) {
    const exp = sess && sess.cookie && sess.cookie.expires;
    return exp ? new Date(exp).getTime() : Date.now() + 24 * 60 * 60 * 1000;
  }

  get(sid, cb) {
    try {
      const row = this.stmt.get.get(sid, Date.now());
      cb(null, row ? JSON.parse(row.sess) : null);
    } catch (err) {
      cb(err);
    }
  }

  set(sid, sess, cb) {
    try {
      this.stmt.set.run(sid, JSON.stringify(sess), SqliteSessionStore.expiresAt(sess));
      cb && cb(null);
    } catch (err) {
      cb && cb(err);
    }
  }

  touch(sid, sess, cb) {
    try {
      this.stmt.touch.run(SqliteSessionStore.expiresAt(sess), sid);
      cb && cb(null);
    } catch (err) {
      cb && cb(err);
    }
  }

  destroy(sid, cb) {
    try {
      this.stmt.destroy.run(sid);
      cb && cb(null);
    } catch (err) {
      cb && cb(err);
    }
  }
}

module.exports = SqliteSessionStore;
