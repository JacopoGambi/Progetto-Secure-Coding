Perfetto! Per la demo di venerdì manterrei ShopLab come applicazione monolitica: **Node.js + Express + SQLite + EJS**, senza introdurre framework frontend o modificare l'architettura esistente.

Aggiungiamo le sei funzionalità mantenendo compatibilità con il database già creato: non dovrai cancellare `shoplab.db` né perdere gli utenti, i prodotti, le recensioni e gli ordini esistenti.

Ci sono anche tre accorgimenti importanti nella nuova versione:

* Le API mobile utilizzano token casuali, con scadenza e hash salvato nel database.

* La formattazione Markdown viene convertita in HTML e sanificata prima di essere visualizzata, per evitare XSS.

* Il download delle immagini da URL controlla gli indirizzi di rete e i redirect per ridurre il rischio di SSRF.

## **1. Nuove dipendenze**

Installa queste dipendenze:

Bash

```
npm install marked sanitize-html ipaddr.js
```

Le altre dipendenze del progetto rimangono invariate.

## **2. Nuova struttura dei file**

I file nuovi sono:

```
views/
├── forgot-password.ejs
└── reset-password.ejs
```

I file da aggiornare sono:

```
package.json
database.js
app.js
views/
├── partials/
│   ├── header.ejs
│   └── footer.ejs
├── index.ejs
├── login.ejs
├── product.ejs
├── profile.ejs
├── public-profile.ejs
├── admin/
│   └── users.ejs
```

`payment.js`, `register.ejs`, `orders.ejs`, `order.ejs`, `admin/index.ejs`, `admin/product-form.ejs` e il CSS non necessitano di modifiche.

## **3. Package e database**

### `package.json`

Versione completa aggiornata:

JSON

```
{
  "name": "shoplab",
  "version": "1.1.0",
  "description": "ShopLab - MVP e-commerce con API REST",
  "main": "app.js",
  "scripts": {
    "start": "node app.js",
    "dev": "node --watch app.js"
  },
  "engines": {
    "node": ">=18"
  },
  "dependencies": {
    "bcryptjs": "^2.4.3",
    "connect-sqlite3": "^0.9.15",
    "dotenv": "^16.4.7",
    "ejs": "^3.1.10",
    "express": "^4.21.2",
    "express-session": "^1.18.1",
    "better-sqlite3": "^11.8.1",
    "multer": "^1.4.5-lts.1",
    "marked": "^15.0.7",
    "sanitize-html": "^2.14.0",
    "ipaddr.js": "^2.2.0"
  }
}
```

### `database.js`

Questa versione aggiunge due tabelle:

* `api_tokens`: token per l'app mobile.

* `password_resets`: token temporanei per il recupero password.

Le tabelle esistenti rimangono intatte.

JavaScript

```
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const dataDir = path.join(__dirname, 'data');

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

function seed() {
  const count = db.prepare(
    'SELECT COUNT(*) AS count FROM users'
  ).get();

  if (count.count === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (username, email, password, role)
      VALUES (?, ?, ?, ?)
    `);

    insertUser.run(
      process.env.ADMIN_USERNAME || 'admin',
      process.env.ADMIN_EMAIL || 'admin@shoplab.local',
      bcrypt.hashSync(
        process.env.ADMIN_PASSWORD || 'Admin123!',
        10
      ),
      'admin'
    );

    insertUser.run(
      'mario',
      'mario@shoplab.local',
      bcrypt.hashSync('User123!', 10),
      'user'
    );

    insertUser.run(
      'giulia',
      'giulia@shoplab.local',
      bcrypt.hashSync('User123!', 10),
      'user'
    );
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

seed();

module.exports = db;
```

## **4. Backend completo aggiornato**

### `app.js`

Questa è la parte centrale dell'aggiornamento. Mantiene le funzionalità precedenti e aggiunge le nuove API, il recupero password, il download locale delle immagini e la ricerca utenti.

JavaScript

```
require('dotenv').config();

const express = require('express');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const bcrypt = require('bcryptjs');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const ipaddr = require('ipaddr.js');
const { marked } = require('marked');
const sanitizeHtml = require('sanitize-html');

const db = require('./database');
const payment = require('./payment');

const app = express();
const PORT = process.env.PORT || 3000;

if (
  process.env.NODE_ENV === 'production' &&
  !process.env.SESSION_SECRET
) {
  throw new Error('SESSION_SECRET obbligatorio in produzione');
}

const uploadDir = path.join(__dirname, 'public', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({
  extended: true,
  limit: '20kb'
}));

app.use(express.json({ limit: '20kb' }));

app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  store: new SQLiteStore({
    db: 'sessions.sqlite',
    dir: path.join(__dirname, 'data')
  }),
  secret: process.env.SESSION_SECRET || 'shoplab-development-secret',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
}));

// --------------------------------------------------
// CONFIGURAZIONE
// --------------------------------------------------

const markdownOptions = {
  gfm: true,
  breaks: true
};

marked.setOptions(markdownOptions);

function renderMarkdown(value) {
  const html = marked.parse(String(value || ''));

  return sanitizeHtml(html, {
    allowedTags: [
      'p', 'br', 'strong', 'b', 'em', 'i',
      'a', 'ul', 'ol', 'li', 'blockquote',
      'code', 'pre'
    ],
    allowedAttributes: {
      a: ['href', 'target', 'rel']
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: {
      a: sanitizeHtml.simpleTransform(
        'a',
        {
          target: '_blank',
          rel: 'noopener noreferrer'
        }
      )
    }
  });
}

app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.message = req.session.message || null;
  res.locals.markdown = renderMarkdown;

  delete req.session.message;
  next();
});

function notice(req, message) {
  req.session.message = message;
}

function requireAuth(req, res, next) {
  if (!req.session.user) {
    notice(req, 'Effettua il login per continuare.');
    return res.redirect('/login');
  }

  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== 'admin') {
    return res.status(403).send('Accesso non autorizzato');
  }

  next();
}

function validImageUrl(value) {
  if (!value) return true;

  try {
    const url = new URL(value);

    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function createToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashToken(token) {
  return crypto.createHash('sha256')
    .update(token)
    .digest('hex');
}

// --------------------------------------------------
// DOWNLOAD SICURO IMMAGINI
// --------------------------------------------------

async function validateRemoteUrl(urlString) {
  const url = new URL(urlString);

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error('URL immagine non valido');
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '');

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local')
  ) {
    throw new Error('Host non consentito');
  }

  let addresses;

  if (net.isIP(hostname)) {
    addresses = [{ address: hostname }];
  } else {
    addresses = await dns.lookup(hostname, {
      all: true,
      verbatim: true
    });
  }

  if (!addresses.length) {
    throw new Error('Host non raggiungibile');
  }

  for (const item of addresses) {
    const address = ipaddr.process(item.address);

    if (address.range() !== 'unicast') {
      throw new Error('Indirizzo di rete non consentito');
    }
  }

  return url;
}

async function downloadRemoteImage(sourceUrl) {
  let currentUrl = sourceUrl;

  for (let attempt = 0; attempt < 4; attempt++) {
    const url = await validateRemoteUrl(currentUrl);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    let response;

    try {
      response = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'ShopLab-Image-Importer/1.0',
          'Accept': 'image/jpeg,image/png,image/webp,image/gif'
        }
      });
    } finally {
      clearTimeout(timeout);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');

      if (!location) {
        throw new Error('Redirect non valido');
      }

      currentUrl = new URL(location, url).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error('Impossibile scaricare l’immagine');
    }

    const contentType = (
      response.headers.get('content-type') || ''
    ).split(';')[0].trim().toLowerCase();

    const extensions = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'image/gif': '.gif'
    };

    const extension = extensions[contentType];

    if (!extension) {
      throw new Error('Formato immagine non supportato');
    }

    const declaredLength = Number(
      response.headers.get('content-length') || 0
    );

    if (declaredLength > 3 * 1024 * 1024) {
      throw new Error('Immagine troppo grande');
    }

    if (!response.body) {
      throw new Error('Immagine vuota');
    }

    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;

    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      total += value.length;

      if (total > 3 * 1024 * 1024) {
        await reader.cancel();
        throw new Error('Immagine troppo grande');
      }

      chunks.push(Buffer.from(value));
    }

    const buffer = Buffer.concat(chunks);

    // Controllo della firma binaria del file.
    const validSignatures = {
      'image/jpeg': buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff,

      'image/png': buffer.length >= 8 &&
        buffer.subarray(0, 8).equals(
          Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
        ),

      'image/gif': buffer.length >= 6 &&
        ['GIF87a', 'GIF89a'].includes(
          buffer.subarray(0, 6).toString()
        ),

      'image/webp': buffer.length >= 12 &&
        buffer.subarray(0, 4).toString() === 'RIFF' &&
        buffer.subarray(8, 12).toString() === 'WEBP'
    };

    if (!validSignatures[contentType]) {
      throw new Error('Il contenuto non è un’immagine valida');
    }

    const filename =
      `${Date.now()}-${crypto.randomUUID()}${extension}`;

    const filepath = path.join(uploadDir, filename);

    fs.writeFileSync(filepath, buffer, { flag: 'wx' });

    return `/uploads/${filename}`;
  }

  throw new Error('Troppi redirect durante il download');
}

// --------------------------------------------------
// UPLOAD MULTER
// --------------------------------------------------

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),

  filename: (req, file, cb) => {
    const extensions = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'image/gif': '.gif'
    };

    const extension = extensions[file.mimetype];

    if (!extension) {
      return cb(new Error('Formato immagine non supportato'));
    }

    cb(null, `${Date.now()}-${crypto.randomUUID()}${extension}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 3 * 1024 * 1024 },

  fileFilter: (req, file, cb) => {
    const allowed = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif'
    ];

    if (!allowed.includes(file.mimetype)) {
      return cb(new Error('Formato immagine non supportato'));
    }

    cb(null, true);
  }
});

// --------------------------------------------------
// AUTENTICAZIONE WEB
// --------------------------------------------------

app.get('/register', (req, res) => {
  res.render('register');
});

app.post('/register', async (req, res) => {
  const username = (req.body.username || '').trim();
  const email = (req.body.email || '').trim().toLowerCase();
  const password = req.body.password || '';

  if (
    username.length < 3 ||
    username.length > 30 ||
    password.length < 8 ||
    password.length > 128 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    notice(req, 'Controlla i dati inseriti.');
    return res.redirect('/register');
  }

  try {
    const hash = await bcrypt.hash(password, 12);

    const result = db.prepare(`
      INSERT INTO users (username, email, password)
      VALUES (?, ?, ?)
    `).run(username, email, hash);

    req.session.regenerate(err => {
      if (err) return res.status(500).send('Errore sessione');

      req.session.user = {
        id: result.lastInsertRowid,
        username,
        email,
        role: 'user'
      };

      res.redirect('/');
    });
  } catch {
    notice(req, 'Username o email già utilizzati.');
    res.redirect('/register');
  }
});

app.get('/login', (req, res) => {
  res.render('login');
});

app.post('/login', async (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();

  const user = db.prepare(
    'SELECT * FROM users WHERE email = ?'
  ).get(email);

  if (
    !user ||
    !(await bcrypt.compare(req.body.password || '', user.password))
  ) {
    notice(req, 'Credenziali non valide.');
    return res.redirect('/login');
  }

  req.session.regenerate(err => {
    if (err) return res.status(500).send('Errore sessione');

    req.session.user = {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role
    };

    res.redirect('/');
  });
});

app.post('/logout', requireAuth, (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

// --------------------------------------------------
// PASSWORD DIMENTICATA
// --------------------------------------------------

app.get('/forgot-password', (req, res) => {
  res.render('forgot-password');
});

app.post('/forgot-password', (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();

  const user = db.prepare(
    'SELECT id FROM users WHERE email = ?'
  ).get(email);

  if (user) {
    const token = createToken();

    const expiresAt = Math.floor(Date.now() / 1000) + 3600;

    db.prepare(`
      UPDATE password_resets
      SET used = 1
      WHERE user_id = ? AND used = 0
    `).run(user.id);

    db.prepare(`
      INSERT INTO password_resets
        (user_id, token_hash, expires_at)
      VALUES (?, ?, ?)
    `).run(user.id, hashToken(token), expiresAt);

    const baseUrl = process.env.APP_URL ||
      `http://localhost:${PORT}`;

    console.log('\n================================');
    console.log('SHOPLAB - PASSWORD RESET');
    console.log(`${baseUrl}/reset-password?token=${token}`);
    console.log('Scadenza: 1 ora');
    console.log('================================\n');
  }

  notice(req, 'Se l’indirizzo è registrato, riceverai le istruzioni per recuperare la password.');
  res.redirect('/forgot-password');
});

app.get('/reset-password', (req, res) => {
  const token = req.query.token;

  if (!token || typeof token !== 'string') {
    return res.status(400).send('Token non valido');
  }

  const reset = db.prepare(`
    SELECT * FROM password_resets
    WHERE token_hash = ?
      AND used = 0
      AND expires_at > ?
  `).get(hashToken(token), Math.floor(Date.now() / 1000));

  if (!reset) {
    return res.status(400).send('Link scaduto o non valido');
  }

  res.render('reset-password', { token });
});

app.post('/reset-password', async (req, res) => {
  const token = req.body.token;
  const password = req.body.password || '';

  if (
    typeof token !== 'string' ||
    password.length < 8 ||
    password.length > 128
  ) {
    notice(req, 'Password non valida. Minimo 8 caratteri.');
    return res.redirect(
      `/reset-password?token=${encodeURIComponent(token || '')}`
    );
  }

  const reset = db.prepare(`
    SELECT * FROM password_resets
    WHERE token_hash = ?
      AND used = 0
      AND expires_at > ?
  `).get(hashToken(token), Math.floor(Date.now() / 1000));

  if (!reset) {
    return res.status(400).send('Link scaduto o non valido');
  }

  const passwordHash = await bcrypt.hash(password, 12);

  const update = db.transaction(() => {
    const current = db.prepare(`
      SELECT id FROM password_resets
      WHERE id = ? AND used = 0 AND expires_at > ?
    `).get(reset.id, Math.floor(Date.now() / 1000));

    if (!current) throw new Error('Token già utilizzato');

    db.prepare(
      'UPDATE users SET password = ? WHERE id = ?'
    ).run(passwordHash, reset.user_id);

    db.prepare(`
      UPDATE password_resets
      SET used = 1 WHERE user_id = ?
    `).run(reset.user_id);

    // Revoca anche i token dell'app mobile.
    db.prepare(
      'DELETE FROM api_tokens WHERE user_id = ?'
    ).run(reset.user_id);
  });

  try {
    update();
    notice(req, 'Password aggiornata. Ora puoi effettuare il login.');
    res.redirect('/login');
  } catch {
    res.status(400).send('Link non più valido');
  }
});

// --------------------------------------------------
// CATALOGO CON ORDINAMENTO
// --------------------------------------------------

app.get('/', (req, res) => {
  const search = (req.query.q || '').trim();

  const allowedSort = {
    name: 'name COLLATE NOCASE',
    price: 'price',
    date: 'created_at'
  };

  const sort = Object.hasOwn(allowedSort, req.query.sort)
    ? req.query.sort
    : 'date';

  const order = req.query.order === 'asc'
    ? 'ASC'
    : 'DESC';

  const sql = `
    SELECT * FROM products
    WHERE name LIKE ?
    ORDER BY ${allowedSort[sort]} ${order}, id DESC
  `;

  const products = db.prepare(sql).all(`%${search}%`);

  res.render('index', {
    products,
    search,
    sort,
    order
  });
});

// --------------------------------------------------
// PRODOTTI E RECENSIONI
// --------------------------------------------------

app.get('/products/:id', (req, res) => {
  const product = db.prepare(
    'SELECT * FROM products WHERE id = ?'
  ).get(req.params.id);

  if (!product) {
    return res.status(404).send('Prodotto non trovato');
  }

  const reviews = db.prepare(`
    SELECT reviews.*, users.username
    FROM reviews
    JOIN users ON users.id = reviews.user_id
    WHERE product_id = ?
    ORDER BY reviews.id DESC
  `).all(product.id);

  const existingReview = req.session.user
    ? db.prepare(`
        SELECT * FROM reviews
        WHERE product_id = ? AND user_id = ?
      `).get(product.id, req.session.user.id)
    : null;

  res.render('product', {
    product,
    reviews,
    existingReview
  });
});

app.post('/products/:id/reviews', requireAuth, (req, res) => {
  const rating = Number(req.body.rating);
  const comment = (req.body.comment || '').trim();

  if (
    !Number.isInteger(rating) ||
    rating < 1 ||
    rating > 5 ||
    !comment ||
    comment.length > 1000
  ) {
    notice(req, 'Recensione non valida.');
    return res.redirect(`/products/${req.params.id}`);
  }

  const product = db.prepare(
    'SELECT id FROM products WHERE id = ?'
  ).get(req.params.id);

  if (!product) {
    return res.status(404).send('Prodotto non trovato');
  }

  db.prepare(`
    INSERT INTO reviews (user_id, product_id, rating, comment)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, product_id)
    DO UPDATE SET
      rating = excluded.rating,
      comment = excluded.comment,
      created_at = CURRENT_TIMESTAMP
  `).run(req.session.user.id, product.id, rating, comment);

  notice(req, 'Recensione salvata.');
  res.redirect(`/products/${product.id}`);
});

// --------------------------------------------------
// ORDINI E PAGAMENTI
// --------------------------------------------------

app.post('/orders', requireAuth, (req, res) => {
  const productId = Number(req.body.product_id);
  const quantity = Number(req.body.quantity);

  if (
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > 99
  ) {
    notice(req, 'Quantità non valida.');
    return res.redirect('/');
  }

  const product = db.prepare(
    'SELECT * FROM products WHERE id = ?'
  ).get(productId);

  if (!product || product.stock < quantity) {
    notice(req, 'Prodotto non disponibile.');
    return res.redirect(product ? `/products/${productId}` : '/');
  }

  const result = db.prepare(`
    INSERT INTO orders (user_id, product_id, quantity, total)
    VALUES (?, ?, ?, ?)
  `).run(
    req.session.user.id,
    product.id,
    quantity,
    Number((product.price * quantity).toFixed(2))
  );

  res.redirect(`/orders/${result.lastInsertRowid}`);
});

app.get('/orders', requireAuth, (req, res) => {
  const orders = db.prepare(`
    SELECT orders.*, products.name, products.image
    FROM orders
    JOIN products ON products.id = orders.product_id
    WHERE orders.user_id = ?
    ORDER BY orders.id DESC
  `).all(req.session.user.id);

  res.render('orders', { orders });
});

app.get('/orders/:id', requireAuth, (req, res) => {
  const order = db.prepare(`
    SELECT orders.*, products.name, products.image
    FROM orders
    JOIN products ON products.id = orders.product_id
    WHERE orders.id = ? AND orders.user_id = ?
  `).get(req.params.id, req.session.user.id);

  if (!order) return res.status(404).send('Ordine non trovato');

  res.render('order', { order });
});

app.post('/orders/:id/pay', requireAuth, async (req, res) => {
  const order = db.prepare(`
    SELECT orders.*, users.email
    FROM orders
    JOIN users ON users.id = orders.user_id
    WHERE orders.id = ? AND orders.user_id = ?
  `).get(req.params.id, req.session.user.id);

  if (!order) return res.status(404).send('Ordine non trovato');

  if (order.status !== 'pending') {
    notice(req, 'Ordine non pagabile.');
    return res.redirect(`/orders/${order.id}`);
  }

  try {
    const result = await payment.charge({
      amount: order.total,
      orderId: order.id,
      email: order.email
    });

    const update = db.transaction(() => {
      const current = db.prepare(
        'SELECT status FROM orders WHERE id = ?'
      ).get(order.id);

      const product = db.prepare(
        'SELECT stock FROM products WHERE id = ?'
      ).get(order.product_id);

      if (
        !current ||
        current.status !== 'pending' ||
        !product ||
        product.stock < order.quantity
      ) {
        throw new Error('Disponibilità o stato ordine modificati.');
      }

      db.prepare(`
        UPDATE products
        SET stock = stock - ?
        WHERE id = ?
      `).run(order.quantity, order.product_id);

      db.prepare(`
        UPDATE orders
        SET status = 'paid', payment_reference = ?
        WHERE id = ? AND status = 'pending'
      `).run(result.reference, order.id);
    });

    update();
    notice(req, 'Pagamento completato.');
  } catch (error) {
    console.error(error);
    notice(req, 'Pagamento non riuscito: ' + error.message);
  }

  res.redirect(`/orders/${order.id}`);
});

app.post('/orders/:id/cancel', requireAuth, (req, res) => {
  const result = db.prepare(`
    UPDATE orders
    SET status = 'cancelled'
    WHERE id = ? AND user_id = ? AND status = 'pending'
  `).run(req.params.id, req.session.user.id);

  if (!result.changes) {
    notice(req, 'Ordine non annullabile.');
  } else {
    notice(req, 'Ordine annullato.');
  }

  res.redirect('/orders');
});

// --------------------------------------------------
// PROFILO
// --------------------------------------------------

app.get('/profile', requireAuth, (req, res) => {
  const profile = db.prepare(
    'SELECT * FROM users WHERE id = ?'
  ).get(req.session.user.id);

  res.render('profile', { profile });
});

app.post('/profile', requireAuth, upload.single('avatar'), async (req, res) => {
  try {
    const bio = (req.body.bio || '').trim();
    const imageUrl = (req.body.avatar_url || '').trim();

    if (bio.length > 1000 || !validImageUrl(imageUrl)) {
      notice(req, 'Bio o URL non validi.');
      return res.redirect('/profile');
    }

    let avatar = db.prepare(
      'SELECT avatar FROM users WHERE id = ?'
    ).get(req.session.user.id).avatar;

    if (req.file) {
      avatar = `/uploads/${req.file.filename}`;
    } else if (imageUrl) {
      avatar = await downloadRemoteImage(imageUrl);
    }

    db.prepare(`
      UPDATE users SET bio = ?, avatar = ?
      WHERE id = ?
    `).run(bio, avatar, req.session.user.id);

    notice(req, 'Profilo aggiornato.');
  } catch (error) {
    notice(req, 'Errore immagine: ' + error.message);
  }

  res.redirect('/profile');
});

app.get('/users/:id', (req, res) => {
  const profile = db.prepare(`
    SELECT id, username, bio, avatar, created_at
    FROM users WHERE id = ?
  `).get(req.params.id);

  if (!profile) return res.status(404).send('Utente non trovato');

  res.render('public-profile', { profile });
});

// --------------------------------------------------
// API REST
// --------------------------------------------------

// Middleware autenticazione Bearer
function requireApiAuth(req, res, next) {
  const authorization = req.headers.authorization || '';
  const match = authorization.match(/^Bearer ([a-f0-9]{64})$/i);

  if (!match) {
    return res.status(401).json({
      error: 'Token mancante o non valido'
    });
  }

  const tokenHash = hashToken(match[1]);
  const now = Math.floor(Date.now() / 1000);

  const record = db.prepare(`
    SELECT users.id, users.username, users.email, users.role
    FROM api_tokens
    JOIN users ON users.id = api_tokens.user_id
    WHERE api_tokens.token_hash = ?
      AND api_tokens.expires_at > ?
  `).get(tokenHash, now);

  if (!record) {
    return res.status(401).json({
      error: 'Token scaduto o non valido'
    });
  }

  req.apiUser = record;
  next();
}

// LOGIN API
app.post('/api/login', async (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  const password = req.body.password || '';

  const user = db.prepare(
    'SELECT * FROM users WHERE email = ?'
  ).get(email);

  if (!user || !(await bcrypt.compare(password, user.password))) {
    return res.status(401).json({
      error: 'Credenziali non valide'
    });
  }

  const token = createToken();
  const expiresAt = Math.floor(Date.now() / 1000) +
    30 * 24 * 60 * 60;

  db.prepare(`
    INSERT INTO api_tokens (user_id, token_hash, expires_at)
    VALUES (?, ?, ?)
  `).run(user.id, hashToken(token), expiresAt);

  res.json({
    token,
    token_type: 'Bearer',
    expires_in: 30 * 24 * 60 * 60,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role
    }
  });
});

// LISTA PRODOTTI
app.get('/api/products', (req, res) => {
  const products = db.prepare(`
    SELECT id, name, description, price, image, stock, created_at
    FROM products
    ORDER BY id DESC
  `).all();

  res.json({ products });
});

// DETTAGLIO PRODOTTO
app.get('/api/products/:id', (req, res) => {
  const product = db.prepare(`
    SELECT id, name, description, price, image, stock, created_at
    FROM products WHERE id = ?
  `).get(req.params.id);

  if (!product) {
    return res.status(404).json({
      error: 'Prodotto non trovato'
    });
  }

  const reviews = db.prepare(`
    SELECT reviews.id, reviews.rating, reviews.comment,
           reviews.created_at, users.username
    FROM reviews
    JOIN users ON users.id = reviews.user_id
    WHERE product_id = ?
    ORDER BY reviews.id DESC
  `).all(product.id);

  res.json({ product, reviews });
});

// ORDINI UTENTE API
app.get('/api/orders', requireApiAuth, (req, res) => {
  const orders = db.prepare(`
    SELECT orders.*, products.name, products.image
    FROM orders
    JOIN products ON products.id = orders.product_id
    WHERE orders.user_id = ?
    ORDER BY orders.id DESC
  `).all(req.apiUser.id);

  res.json({ orders });
});

// DETTAGLIO ORDINE API
app.get('/api/orders/:id', requireApiAuth, (req, res) => {
  const order = db.prepare(`
    SELECT orders.*, products.name, products.image
    FROM orders
    JOIN products ON products.id = orders.product_id
    WHERE orders.id = ? AND orders.user_id = ?
  `).get(req.params.id, req.apiUser.id);

  if (!order) {
    return res.status(404).json({
      error: 'Ordine non trovato'
    });
  }

  res.json({ order });
});

// PROFILO PUBBLICO API
app.get('/api/users/:id', (req, res) => {
  const profile = db.prepare(`
    SELECT id, username, bio, avatar, created_at
    FROM users WHERE id = ?
  `).get(req.params.id);

  if (!profile) {
    return res.status(404).json({
      error: 'Utente non trovato'
    });
  }

  res.json({ profile });
});

// AGGIORNAMENTO PROFILO API
app.put('/api/profile', requireApiAuth, async (req, res) => {
  const allowed = ['bio', 'avatar_url'];
  const keys = Object.keys(req.body || {});

  if (!keys.length || keys.some(key => !allowed.includes(key))) {
    return res.status(400).json({
      error: 'Campi non validi. Usa bio e/o avatar_url.'
    });
  }

  const current = db.prepare(
    'SELECT bio, avatar FROM users WHERE id = ?'
  ).get(req.apiUser.id);

  const bio = Object.hasOwn(req.body, 'bio')
    ? req.body.bio
    : current.bio;

  const imageUrl = Object.hasOwn(req.body, 'avatar_url')
    ? req.body.avatar_url
    : undefined;

  if (typeof bio !== 'string' || bio.length > 1000) {
    return res.status(400).json({
      error: 'Bio non valida'
    });
  }

  if (imageUrl !== undefined &&
      (typeof imageUrl !== 'string' ||
       !validImageUrl(imageUrl))) {
    return res.status(400).json({
      error: 'URL immagine non valido'
    });
  }

  try {
    const avatar = imageUrl
      ? await downloadRemoteImage(imageUrl)
      : current.avatar;

    db.prepare(`
      UPDATE users SET bio = ?, avatar = ?
      WHERE id = ?
    `).run(bio, avatar, req.apiUser.id);

    res.json({
      success: true,
      profile: {
        id: req.apiUser.id,
        username: req.apiUser.username,
        bio,
        avatar
      }
    });
  } catch (error) {
    res.status(400).json({
      error: 'Impossibile aggiornare il profilo: ' + error.message
    });
  }
});

// --------------------------------------------------
// ADMIN
// --------------------------------------------------

app.get('/admin', requireAdmin, (req, res) => {
  const products = db.prepare(
    'SELECT * FROM products ORDER BY id DESC'
  ).all();

  const users = db.prepare(`
    SELECT id, username, email, role
    FROM users ORDER BY id DESC
  `).all();

  const orders = db.prepare(`
    SELECT orders.*, users.username,
           products.name AS product_name
    FROM orders
    JOIN users ON users.id = orders.user_id
    JOIN products ON products.id = orders.product_id
    ORDER BY orders.id DESC
  `).all();

  res.render('admin/index', { products, users, orders });
});

app.get('/admin/products/new', requireAdmin, (req, res) => {
  res.render('admin/product-form', { product: null });
});

app.get('/admin/products/:id/edit', requireAdmin, (req, res) => {
  const product = db.prepare(
    'SELECT * FROM products WHERE id = ?'
  ).get(req.params.id);

  if (!product) return res.status(404).send('Prodotto non trovato');

  res.render('admin/product-form', { product });
});

app.post('/admin/products', requireAdmin, upload.single('image'), (req, res) => {
  const {
    id, name, description, price, stock, image_url
  } = req.body;

  const amount = Number(price);
  const quantity = Number(stock);

  if (
    !name ||
    name.trim().length > 120 ||
    !description ||
    description.length > 5000 ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    !Number.isInteger(quantity) ||
    quantity < 0 ||
    !validImageUrl(image_url)
  ) {
    notice(req, 'Dati prodotto non validi.');
    return res.redirect(
      id ? `/admin/products/${id}/edit` : '/admin/products/new'
    );
  }

  const existing = id
    ? db.prepare('SELECT * FROM products WHERE id = ?').get(id)
    : null;

  if (id && !existing) {
    return res.status(404).send('Prodotto non trovato');
  }

  const image = req.file
    ? `/uploads/${req.file.filename}`
    : image_url || existing?.image || '';

  if (id) {
    db.prepare(`
      UPDATE products
      SET name = ?, description = ?, price = ?, stock = ?, image = ?
      WHERE id = ?
    `).run(name.trim(), description.trim(), amount, quantity, image, id);
  } else {
    db.prepare(`
      INSERT INTO products (name, description, price, stock, image)
      VALUES (?, ?, ?, ?, ?)
    `).run(name.trim(), description.trim(), amount, quantity, image);
  }

  notice(req, 'Prodotto salvato.');
  res.redirect('/admin');
});

app.post('/admin/products/:id/delete', requireAdmin, (req, res) => {
  const used = db.prepare(`
    SELECT COUNT(*) AS count FROM orders WHERE product_id = ?
  `).get(req.params.id);

  if (used.count > 0) {
    notice(req, 'Prodotto associato a ordini esistenti.');
    return res.redirect('/admin');
  }

  db.prepare(
    'DELETE FROM products WHERE id = ?'
  ).run(req.params.id);

  notice(req, 'Prodotto eliminato.');
  res.redirect('/admin');
});

// RICERCA E GESTIONE UTENTI
app.get('/admin/users', requireAdmin, (req, res) => {
  const search = (req.query.q || '').trim();

  const users = db.prepare(`
    SELECT id, username, email, role, created_at
    FROM users
    WHERE username LIKE ? OR email LIKE ?
    ORDER BY id DESC
  `).all(`%${search}%`, `%${search}%`);

  res.render('admin/users', { users, search });
});

app.post('/admin/users/:id/role', requireAdmin, (req, res) => {
  const role = req.body.role;
  const id = Number(req.params.id);

  if (!['user', 'admin'].includes(role)) {
    return res.status(400).send('Ruolo non valido');
  }

  if (id === req.session.user.id && role !== 'admin') {
    notice(req, 'Non puoi rimuovere il tuo ruolo admin.');
    return res.redirect('/admin/users');
  }

  const result = db.prepare(
    'UPDATE users SET role = ? WHERE id = ?'
  ).run(role, id);

  if (!result.changes) {
    return res.status(404).send('Utente non trovato');
  }

  // Aggiorna i ruoli delle sessioni API al successivo login.
  notice(req, 'Ruolo aggiornato.');
  res.redirect('/admin/users');
});

// --------------------------------------------------
// PAGAMENTO MOCK
// --------------------------------------------------

app.post('/mock-payments/charges', (req, res) => {
  const auth = req.headers.authorization;
  const expected = `Bearer ${
    process.env.PAYMENT_API_KEY || 'shoplab-development-key'
  }`;

  if (auth !== expected) {
    return res.status(401).json({
      success: false,
      error: 'API key non valida'
    });
  }

  const {
    amount, currency, orderId, customerEmail
  } = req.body;

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    currency !== 'EUR' ||
    !Number.isInteger(orderId) ||
    !customerEmail
  ) {
    return res.status(400).json({
      success: false,
      error: 'Dati pagamento non validi'
    });
  }

  res.json({
    success: true,
    reference: `MOCK-${crypto.randomUUID()}`,
    amount,
    currency,
    status: 'succeeded'
  });
});

// --------------------------------------------------
// ERRORI
// --------------------------------------------------

app.use((err, req, res, next) => {
  console.error(err);

  if (req.path.startsWith('/api/')) {
    return res.status(400).json({
      error: 'Richiesta non valida'
    });
  }

  if (
    err instanceof multer.MulterError ||
    err.message === 'Formato immagine non supportato'
  ) {
    notice(req, err.message);
    return res.redirect(req.get('referer') || '/');
  }

  res.status(500).send('Errore interno del server');
});

app.listen(PORT, () => {
  console.log(`ShopLab avviato su http://localhost:${PORT}`);
});
```

**Importante sul pagamento:** questa versione mantiene il mock già presente. In un sistema reale, una risposta positiva del provider non dovrebbe essere considerata sufficiente senza una conferma verificata tramite webhook e una gestione idempotente delle transazioni.

## **5. Template aggiornati**

### `views/partials/header.ejs`

Questa versione corregge anche la struttura HTML dei partial della versione precedente: il contenitore `<main>` rimane aperto fino al footer.

ejs

```
<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ShopLab</title>
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>

<header class="navbar">
  <a class="brand" href="/">ShopLab</a>

  <nav>
    <a href="/">Catalogo</a>

    <% if (user) { %>
      <a href="/orders">I miei ordini</a>
      <a href="/profile">Profilo</a>

      <% if (user.role === 'admin') { %>
        <a href="/admin">Admin</a>
      <% } %>

      <span class="username"><%= user.username %></span>

      <form action="/logout" method="POST" class="inline">
        <button class="btn btn-small btn-danger">Logout</button>
      </form>
    <% } else { %>
      <a href="/login">Login</a>
      <a href="/register">Registrati</a>
    <% } %>
  </nav>
</header>

<main class="container">
  <% if (message) { %>
    <div class="notice"><%= message %></div>
  <% } %>
```

### `views/partials/footer.ejs`

ejs

```
</main>

<footer class="footer">
  <p>© <%= new Date().getFullYear() %> ShopLab - MVP E-commerce</p>
</footer>

</body>
</html>
```

### `views/index.ejs`

Aggiunge il menu di ordinamento. Quando l'utente modifica il criterio, il form aggiorna automaticamente l'URL mantenendo il testo della ricerca.

ejs

```
<%- include('partials/header') %>

<section class="hero">
  <h1>Benvenuto su ShopLab</h1>
  <p>Scopri i nostri prodotti.</p>
</section>

<form action="/" method="GET" class="search">
  <input
    type="search"
    name="q"
    value="<%= search %>"
    placeholder="Cerca un prodotto..."
  >

  <select name="sort">
    <option value="date" <%= sort === 'date' ? 'selected' : '' %>>
      Data di inserimento
    </option>

    <option value="name" <%= sort === 'name' ? 'selected' : '' %>>
      Nome
    </option>

    <option value="price" <%= sort === 'price' ? 'selected' : '' %>>
      Prezzo
    </option>
  </select>

  <select name="order">
    <option value="asc" <%= order === 'asc' ? 'selected' : '' %>>
      Crescente
    </option>

    <option value="desc" <%= order === 'desc' ? 'selected' : '' %>>
      Decrescente
    </option>
  </select>

  <button class="btn">Applica</button>
</form>

<h2>Catalogo prodotti</h2>

<div class="products">
  <% products.forEach(product => { %>
    <article class="card">
      <a href="/products/<%= product.id %>">
        <% if (product.image) { %>
          <img src="<%= product.image %>" alt="<%= product.name %>">
        <% } else { %>
          <div class="placeholder">Nessuna immagine</div>
        <% } %>

        <h3><%= product.name %></h3>
      </a>

      <p class="price">
        € <%= product.price.toFixed(2) %>
      </p>

      <p>Disponibilità: <%= product.stock %></p>

      <a class="btn" href="/products/<%= product.id %>">
        Dettagli
      </a>
    </article>
  <% }) %>

  <% if (products.length === 0) { %>
    <p>Nessun prodotto trovato.</p>
  <% } %>
</div>

<%- include('partials/footer') %>
```

Esempi di URL generati:

```
/?sort=name&order=asc
/?sort=name&order=desc
/?sort=price&order=asc
/?sort=price&order=desc
/?q=cuffie&sort=price&order=desc
```

L'ordinamento viene eseguito da SQLite. I nomi delle colonne utilizzati nella query sono selezionati da una lista consentita, non direttamente dall'input dell'utente.

### `views/login.ejs`

ejs

```
<%- include('partials/header') %>

<section class="form-box">
  <h1>Login</h1>

  <form method="POST" action="/login">
    <label>Email</label>
    <input
      type="email"
      name="email"
      required
      autocomplete="email"
    >

    <label>Password</label>
    <input
      type="password"
      name="password"
      required
      autocomplete="current-password"
    >

    <button class="btn full">Accedi</button>
  </form>

  <p>
    <a href="/forgot-password">
      Hai dimenticato la password?
    </a>
  </p>

  <p>
    Non hai un account?
    <a href="/register">Registrati</a>
  </p>
</section>

<%- include('partials/footer') %>
```

### `views/forgot-password.ejs` **— NUOVO**

ejs

```
<%- include('partials/header') %>

<section class="form-box">
  <h1>Password dimenticata?</h1>

  <p>
    Inserisci l'indirizzo email associato al tuo account.
    Se esiste, verrà generato un link per reimpostare
    la password.
  </p>

  <form action="/forgot-password" method="POST">
    <label>Indirizzo email</label>

    <input
      type="email"
      name="email"
      required
      autocomplete="email"
    >

    <button class="btn full">
      Invia richiesta
    </button>
  </form>

  <p>
    <a href="/login">Torna al login</a>
  </p>
</section>

<%- include('partials/footer') %>
```

### `views/reset-password.ejs` **— NUOVO**

ejs

```
<%- include('partials/header') %>

<section class="form-box">
  <h1>Imposta una nuova password</h1>

  <p>
    Inserisci una nuova password per il tuo account.
  </p>

  <form action="/reset-password" method="POST">
    <input
      type="hidden"
      name="token"
      value="<%= token %>"
    >

    <label>Nuova password</label>

    <input
      type="password"
      name="password"
      required
      minlength="8"
      maxlength="128"
      autocomplete="new-password"
    >

    <button class="btn full">
      Aggiorna password
    </button>
  </form>
</section>

<%- include('partials/footer') %>
```

### `views/product.ejs`

La modifica principale riguarda le recensioni: ora il testo viene interpretato come Markdown e convertito in HTML sanificato.

L'editor rimane una semplice textarea, quindi non servono librerie JavaScript aggiuntive.

ejs

```
<%- include('partials/header') %>

<div class="product-detail">
  <div>
    <% if (product.image) { %>
      <img
        class="product-image"
        src="<%= product.image %>"
        alt="<%= product.name %>"
      >
    <% } %>
  </div>

  <div>
    <h1><%= product.name %></h1>

    <p><%= product.description %></p>

    <h2 class="price">
      € <%= product.price.toFixed(2) %>
    </h2>

    <p>Disponibilità: <%= product.stock %></p>

    <% if (user && product.stock > 0) { %>
      <form action="/orders" method="POST">
        <input
          type="hidden"
          name="product_id"
          value="<%= product.id %>"
        >

        <label>Quantità</label>

        <input
          type="number"
          name="quantity"
          min="1"
          max="<%= Math.min(product.stock, 99) %>"
          value="1"
          required
        >

        <button class="btn">Ordina</button>
      </form>
    <% } else if (!user) { %>
      <p>
        <a href="/login">Accedi</a> per acquistare.
      </p>
    <% } else { %>
      <p>Prodotto esaurito.</p>
    <% } %>
  </div>
</div>

<hr>

<h2>Recensioni</h2>

<% if (user) { %>
  <section class="form-box">
    <h3>Lascia una recensione</h3>

    <p class="muted">
      Puoi usare Markdown:
      **grassetto**, *corsivo*, [link](https://example.com)
      e andare a capo.
    </p>

    <form
      method="POST"
      action="/products/<%= product.id %>/reviews"
    >
      <label>Voto</label>

      <select name="rating" required>
        <% for (let i = 5; i >= 1; i--) { %>
          <option
            value="<%= i %>"
            <%= existingReview && existingReview.rating === i ? 'selected' : '' %>
          >
            <%= i %> stelle
          </option>
        <% } %>
      </select>

      <label>Commento</label>

      <textarea
        name="comment"
        required
        maxlength="1000"
        placeholder="Scrivi la tua recensione..."
      ><%= existingReview ? existingReview.comment : '' %></textarea>

      <button class="btn">
        Pubblica recensione
      </button>
    </form>
  </section>
<% } else { %>
  <p>
    <a href="/login">Accedi</a>
    per lasciare una recensione.
  </p>
<% } %>

<div class="reviews">
  <% reviews.forEach(review => { %>
    <article class="review">
      <strong><%= review.username %></strong>

      <span class="stars">
        <%= '★'.repeat(review.rating) %><%= '☆'.repeat(5-review.rating) %>
      </span>

      <div class="markdown-content">
        <%- markdown(review.comment) %>
      </div>

      <small><%= review.created_at %></small>
    </article>
  <% }) %>

  <% if (reviews.length === 0) { %>
    <p>Non ci sono ancora recensioni.</p>
  <% } %>
</div>

<%- include('partials/footer') %>
```

### `views/profile.ejs`

Il profilo permette sia di caricare un'immagine dal computer sia di importarla da un URL. Il backend salva localmente anche le immagini esterne.

ejs

```
<%- include('partials/header') %>

<h1>Il mio profilo</h1>

<section class="form-box">

  <div class="avatar-container">
    <% if (profile.avatar) { %>
      <img
        class="avatar"
        src="<%= profile.avatar %>"
        alt="Avatar"
      >
    <% } else { %>
      <div class="avatar placeholder">?</div>
    <% } %>
  </div>

  <h2><%= profile.username %></h2>

  <p>
    <a href="/users/<%= profile.id %>">
      Visualizza profilo pubblico
    </a>
  </p>

  <form
    action="/profile"
    method="POST"
    enctype="multipart/form-data"
  >
    <label>Bio</label>

    <textarea
      name="bio"
      maxlength="1000"
      placeholder="Racconta qualcosa di te..."
    ><%= profile.bio %></textarea>

    <p class="muted">
      Markdown supportato: **grassetto**,
      *corsivo*, [link](https://example.com)
      e a capo.
    </p>

    <label>Carica immagine dal dispositivo</label>

    <input
      type="file"
      name="avatar"
      accept="image/jpeg,image/png,image/webp,image/gif"
    >

    <p class="muted">
      Oppure importa un'immagine da Internet.
      Verrà scaricata e salvata sul server.
    </p>

    <label>URL immagine</label>

    <input
      type="url"
      name="avatar_url"
      placeholder="https://example.com/avatar.jpg"
    >

    <button class="btn full">
      Salva profilo
    </button>
  </form>
</section>

<%- include('partials/footer') %>
```

### `views/public-profile.ejs`

ejs

```
<%- include('partials/header') %>

<section class="profile-public">

  <% if (profile.avatar) { %>
    <img
      class="avatar large"
      src="<%= profile.avatar %>"
      alt="Avatar di <%= profile.username %>"
    >
  <% } else { %>
    <div class="avatar large placeholder">?</div>
  <% } %>

  <h1><%= profile.username %></h1>

  <h3>Biografia</h3>

  <div class="markdown-content">
    <% if (profile.bio) { %>
      <%- markdown(profile.bio) %>
    <% } else { %>
      <p>Nessuna biografia disponibile.</p>
    <% } %>
  </div>

  <small>
    Iscritto dal: <%= profile.created_at %>
  </small>

</section>

<%- include('partials/footer') %>
```

### `views/admin/users.ejs`

Aggiunge una barra di ricerca per username ed email. La ricerca viene mantenuta nell'URL, quindi puoi condividere anche i risultati filtrati.

ejs

```
<%- include('../partials/header') %>

<h1>Gestione utenti</h1>

<form action="/admin/users" method="GET" class="search">
  <input
    type="search"
    name="q"
    value="<%= search %>"
    placeholder="Cerca username o email..."
  >

  <button class="btn">Cerca</button>

  <% if (search) { %>
    <a class="btn btn-danger" href="/admin/users">
      Cancella ricerca
    </a>
  <% } %>
</form>

<p>
  Risultati trovati: <strong><%= users.length %></strong>
</p>

<div class="table-wrap">
  <table>
    <thead>
      <tr>
        <th>ID</th>
        <th>Username</th>
        <th>Email</th>
        <th>Ruolo</th>
        <th>Modifica ruolo</th>
      </tr>
    </thead>

    <tbody>
      <% users.forEach(item => { %>
        <tr>
          <td><%= item.id %></td>

          <td><%= item.username %></td>

          <td><%= item.email %></td>

          <td><%= item.role %></td>

          <td>
            <form
              action="/admin/users/<%= item.id %>/role"
              method="POST"
            >
              <select name="role">
                <option
                  value="user"
                  <%= item.role === 'user' ? 'selected' : '' %>
                >
                  User
                </option>

                <option
                  value="admin"
                  <%= item.role === 'admin' ? 'selected' : '' %>
                >
                  Admin
                </option>
              </select>

              <button class="btn btn-small">
                Aggiorna
              </button>
            </form>
          </td>
        </tr>
      <% }) %>

      <% if (users.length === 0) { %>
        <tr>
          <td colspan="5">
            Nessun utente trovato.
          </td>
        </tr>
      <% } %>
    </tbody>
  </table>
</div>

<a href="/admin">Torna al pannello</a>

<%- include('../partials/footer') %>
```

## **6. Configurazione** `.env`

Puoi mantenere le variabili esistenti e aggiungere `APP_URL`.

### `.env.example`

Bash

```
PORT=3000
NODE_ENV=development

APP_URL=http://localhost:3000

SESSION_SECRET=change-this-to-a-long-random-secret

PAYMENT_API_URL=http://localhost:3000/mock-payments
PAYMENT_API_KEY=shoplab-development-key

ADMIN_USERNAME=admin
ADMIN_EMAIL=admin@shoplab.local
ADMIN_PASSWORD=Admin123!
```

`APP_URL` viene utilizzato per generare il link di recupero password.

In produzione deve essere impostato con il dominio HTTPS effettivo.

## **7. Come utilizzare le nuove API REST**

Le API restituiscono JSON e possono essere utilizzate da Android, iOS, React Native, Flutter o qualsiasi altro client HTTP.

### **7.1 Login**

Endpoint:

http

```
POST /api/login
Content-Type: application/json
```

Richiesta:

JSON

```
{
  "email": "mario@shoplab.local",
  "password": "User123!"
}
```

Risposta:

JSON

```
{
  "token": "TOKEN_GENERATO_DAL_SERVER",
  "token_type": "Bearer",
  "expires_in": 2592000,
  "user": {
    "id": 2,
    "username": "mario",
    "email": "mario@shoplab.local",
    "role": "user"
  }
}
```

L'app mobile deve conservare il token in uno storage sicuro, come Keychain su iOS o Keystore su Android.

### **7.2 Catalogo prodotti**

http

```
GET /api/products
```

Non richiede autenticazione.

Risposta:

JSON

```
{
  "products": [
    {
      "id": 1,
      "name": "Cuffie Wireless",
      "description": "Cuffie Bluetooth con audio di alta qualità.",
      "price": 59.9,
      "image": "/uploads/example.jpg",
      "stock": 20,
      "created_at": "2026-12-01 10:00:00"
    }
  ]
}
```

### **7.3 Dettaglio prodotto**

http

```
GET /api/products/1
```

Restituisce prodotto e recensioni.

### **7.4 Ordini dell'utente**

http

```
GET /api/orders
Authorization: Bearer TOKEN
```

Restituisce esclusivamente gli ordini dell'utente autenticato.

### **7.5 Dettaglio ordine**

http

```
GET /api/orders/1
Authorization: Bearer TOKEN
```

Se l'ordine appartiene a un altro utente, viene restituito `404`.

### **7.6 Profilo pubblico**

http

```
GET /api/users/2
```

Risposta:

JSON

```
{
  "profile": {
    "id": 2,
    "username": "mario",
    "bio": "Ciao! Amo la tecnologia.",
    "avatar": "/uploads/avatar.jpg",
    "created_at": "2026-12-01 10:00:00"
  }
}
```

### **7.7 Aggiornamento profilo**

http

```
PUT /api/profile
Authorization: Bearer TOKEN
Content-Type: application/json
```

Richiesta:

JSON

```
{
  "bio": "Ciao! Sono un appassionato di **tecnologia**.",
  "avatar_url": "https://example.com/avatar.jpg"
}
```

Il server:

1. Verifica il token.

2. Verifica i dati ricevuti.

3. Scarica l'immagine.

4. Verifica il formato e la dimensione.

5. Salva il file nella cartella `public/uploads`.

6. Aggiorna il profilo SQLite.

È possibile modificare anche soltanto la bio:

JSON

```
{
  "bio": "Nuova biografia con *corsivo*."
}
```

Oppure soltanto l'immagine:

JSON

```
{
  "avatar_url": "https://example.com/new-avatar.png"
}
```

## **8. Esempi di formattazione Markdown**

Nelle recensioni e nelle biografie puoi utilizzare:

| Sintassi                              | Risultato       |
| ------------------------------------- | --------------- |
| `**testo**`                           | **Grassetto**   |
| `*testo*`                             | *Corsivo*       |
| `[Google](https://google.com)`        | Link cliccabile |
| `Prima riga` + invio + `Seconda riga` | A capo          |

La conversione avviene sul server tramite `marked` e `sanitize-html`.

Non vengono consentiti script, iframe o HTML arbitrario.

## **9. Recupero password: come provarlo**

Per testare la funzionalità:

1. Apri `/login`.

2. Clicca su "Hai dimenticato la password?".

3. Inserisci `mario@shoplab.local`.

4. Premi "Invia richiesta".

5. Guarda il terminale dove gira Node.js.

Vedrai un messaggio simile:

```
================================
SHOPLAB - PASSWORD RESET
http://localhost:3000/reset-password?token=...
Scadenza: 1 ora
================================
```

Apri il link nel browser e inserisci la nuova password.

Il token:

* È generato casualmente.

* Viene memorizzato soltanto come hash SHA-256.

* Scade dopo un'ora.

* Può essere utilizzato una sola volta.

* Invalida gli altri link di recupero precedenti per lo stesso utente.

* Revoca anche i token API dell'utente.

La risposta HTTP è uguale sia per email registrate sia per email inesistenti, per evitare di rivelare quali account esistono.

## **10. Checklist per la demo**

Ti consiglio di provare questi scenari prima di venerdì.

**Test funzionali ShopLab**

0/14 completati

Il catalogo si ordina per nome crescente e decrescente.

Il catalogo si ordina per prezzo crescente e decrescente.

L'URL conserva ricerca, ordinamento e direzione.

Il login API restituisce un token Bearer.

Le API prodotti funzionano senza autenticazione.

Le API ordini richiedono il token.

Un utente non può leggere gli ordini di un altro.

L'API aggiorna la bio e scarica l'immagine localmente.

Le recensioni mostrano grassetto, corsivo e link.

La bio pubblica mostra la formattazione.

Il recupero password genera un link valido.

Un link di recupero già utilizzato non funziona.

La ricerca admin trova username ed email.

I vecchi utenti e prodotti SQLite sono ancora presenti.

Azzera checklist

## **11. Due attenzioni prima di mettere online la demo**

Ci sono alcune protezioni che aggiungerei prima di utilizzare ShopLab su Internet:

* Protezione CSRF per i form web e rate limiting per login, recupero password e API.

* Un sistema di revoca dei token mobile e un limite al numero di token attivi.

* Una gestione dei pagamenti idempotente, soprattutto in caso di richieste duplicate.

* Un controllo del contenuto effettivo anche per gli upload locali: il MIME dichiarato da Multer non garantisce che il file sia realmente un'immagine.

* Un controllo di unicità e concorrenza per gli ordini e gli aggiornamenti di magazzino.

**Attenzione:** il download delle immagini include controlli DNS, IP e redirect, ma per un deploy esposto a Internet è opportuno aggiungere anche restrizioni di rete a livello firewall e un resolver/trasporto che impedisca il DNS rebinding.

**In sintesi:** questa estensione conserva il tuo stack originale e introduce le sei funzionalità richieste, con API utilizzabili dal collega che sviluppa l'app mobile e compatibilità con il database SQLite esistente. Non è necessario ricreare gli account di prova né reinserire i prodotti.

Se vuoi, posso:

* Completa l'implementazione delle API REST

* Aggiungi il codice per gestione ordinamento catalogo

* Completa funzionalità password dimenticata