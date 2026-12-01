const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const config = require('./lib/config');
const { validatePassword, hashPassword } = require('./lib/passwords');

// DATA_DIR permette ai test di usare un database temporaneo isolato.
const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');

fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'shoplab.db'));

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user'
      CHECK(role IN ('user', 'admin')),
    bio TEXT DEFAULT '',
    avatar TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    price REAL NOT NULL CHECK(price >= 0),
    image TEXT DEFAULT '',
    stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
    comment TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, product_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    total REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK(status IN ('pending', 'paid', 'cancelled')),
    payment_reference TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(product_id) REFERENCES products(id)
  );

  CREATE TABLE IF NOT EXISTS api_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_products_name
    ON products(name);

  CREATE INDEX IF NOT EXISTS idx_orders_user
    ON orders(user_id);

  CREATE INDEX IF NOT EXISTS idx_api_tokens_hash
    ON api_tokens(token_hash);

  CREATE INDEX IF NOT EXISTS idx_password_resets_hash
    ON password_resets(token_hash);
`);

// Migrazioni idempotenti: aggiungono le colonne introdotte dall'hardening
// anche ai database creati dalla versione precedente.
function addColumnIfMissing(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

// Blocco temporaneo dell'account dopo troppi login falliti (V-03).
addColumnIfMissing('users', 'failed_logins', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('users', 'locked_until', 'INTEGER NOT NULL DEFAULT 0');

// Versione delle sessioni: incrementarla revoca tutte le sessioni web
// dell'utente (es. dopo un reset della password) (V-05).
addColumnIfMissing('users', 'session_version', 'INTEGER NOT NULL DEFAULT 0');

// Asincrona perché Argon2 non ha un'API sincrona: app.js attende db.ready
// prima di accettare richieste.
async function seed() {
  const count = db.prepare(
    'SELECT COUNT(*) AS count FROM users'
  ).get();

  if (count.count === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (username, email, password, role)
      VALUES (?, ?, ?, ?)
    `);

    // Nessuna credenziale di default (V-02): l'admin iniziale viene creato
    // solo con email e password fornite esplicitamente e sufficientemente robuste.
    const { admin, demo } = config;

    const adminError = validatePassword(admin.password);
    if (!admin.email || adminError) {
      console.error('Database vuoto: imposta ADMIN_EMAIL e una ADMIN_PASSWORD robusta ' +
        `per creare l'amministratore iniziale. ${adminError || ''}`);
      process.exit(1);
    }

    insertUser.run(admin.username, admin.email.toLowerCase(),
      await hashPassword(admin.password), 'admin');

    if (demo.enabled) {
      const demoError = validatePassword(demo.password);
      if (demoError) {
        console.error(`SEED_DEMO_USERS=true richiede una DEMO_USER_PASSWORD robusta. ${demoError}`);
        process.exit(1);
      }
      const demoHash = await hashPassword(demo.password);
      insertUser.run('mario', 'mario@shoplab.local', demoHash, 'user');
      insertUser.run('giulia', 'giulia@shoplab.local', demoHash, 'user');
    }
  }

  const productsCount = db.prepare(
    'SELECT COUNT(*) AS count FROM products'
  ).get();

  if (productsCount.count === 0) {
    const insertProduct = db.prepare(`
      INSERT INTO products
        (name, description, price, image, stock)
      VALUES (?, ?, ?, ?, ?)
    `);

    const products = [
      [
        'Cuffie Wireless',
        'Cuffie Bluetooth con audio di alta qualità.',
        59.90,
        'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=600',
        20
      ],
      [
        'Smartwatch Sport',
        'Orologio intelligente per monitorare l’attività fisica.',
        89.90,
        'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=600',
        15
      ],
      [
        'Zaino Urban',
        'Zaino moderno per lavoro e tempo libero.',
        39.90,
        'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=600',
        30
      ],
      [
        'Tastiera Meccanica',
        'Tastiera meccanica compatta.',
        74.90,
        'https://images.unsplash.com/photo-1587829741301-dc798b83add3?w=600',
        10
      ]
    ];

    for (const product of products) {
      insertProduct.run(...product);
    }
  }
}

db.ready = seed();

db.dataDir = dataDir;

module.exports = db;
