# **ShopLab – MVP e-commerce con Node.js, Express, SQLite ed EJS**

Ti propongo un progetto completo, senza React, Vue o altri framework frontend. L'applicazione utilizza pagine renderizzate direttamente dal server con EJS e un database SQLite locale.

Ho organizzato il codice in modo che sia semplice da avviare, modificare ed estendere.

## **1. Tecnologie utilizzate**

| Componente           | Tecnologia               |
| -------------------- | ------------------------ |
| Backend              | Node.js + Express        |
| Database             | SQLite                   |
| Template             | EJS                      |
| Autenticazione       | Express Session + bcrypt |
| Sessioni persistenti | SQLite                   |
| Upload immagini      | Multer                   |
| Pagamenti            | API mock con API key     |
| Stile                | CSS personalizzato       |

Le funzionalità incluse sono:

* Registrazione, login e logout.

* Sessioni persistenti tra le pagine.

* Ruoli `user` e `admin`.

* Catalogo con ricerca e dettaglio prodotti.

* Recensioni con voto da 1 a 5.

* Creazione, visualizzazione e annullamento ordini.

* Pagamento tramite API mock.

* Profili pubblici con bio e immagine.

* Pannello amministratore per prodotti, utenti e ordini.

* Creazione automatica del database e dei dati dimostrativi.

**Nota:** è un MVP per sviluppo e dimostrazione, non un sistema pronto per gestire pagamenti reali. Il pagamento è simulato e non vengono memorizzati dati di carte.

## **2. Struttura delle cartelle**

```
shoplab/
│
├── app.js
├── database.js
├── payment.js
├── package.json
├── .env.example
├── .gitignore
│
├── data/
│   └── (shoplab.db creato automaticamente)
│
├── public/
│   ├── css/
│   │   └── style.css
│   └── uploads/
│       └── (immagini caricate)
│
└── views/
    ├── partials/
    │   ├── header.ejs
    │   └── footer.ejs
    │
    ├── index.ejs
    ├── register.ejs
    ├── login.ejs
    ├── product.ejs
    ├── orders.ejs
    ├── order.ejs
    ├── profile.ejs
    ├── public-profile.ejs
    │
    └── admin/
        ├── index.ejs
        ├── product-form.ejs
        └── users.ejs
```

## **3. File di configurazione**

### `package.json`

JSON

```
{
  "name": "shoplab",
  "version": "1.0.0",
  "description": "ShopLab - MVP e-commerce con Express, SQLite ed EJS",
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
    "multer": "^1.4.5-lts.1"
  }
}
```

### `.env.example`

Bash

```
PORT=3000
NODE_ENV=development

SESSION_SECRET=change-this-to-a-long-random-secret

PAYMENT_API_URL=http://localhost:3000/mock-payments
PAYMENT_API_KEY=shoplab-development-key

ADMIN_USERNAME=admin
ADMIN_EMAIL=admin@shoplab.local
ADMIN_PASSWORD=Admin123!
```

### `.gitignore`

```
node_modules/
.env
data/*.db
data/*.sqlite
public/uploads/*
!public/uploads/.gitkeep
```

### `data/.gitkeep`

### `public/uploads/.gitkeep`

## **4. Database SQLite**

Il database viene creato automaticamente al primo avvio.

Sono previste le tabelle:

* `users`

* `products`

* `reviews`

* `orders`

Vengono inoltre creati automaticamente un amministratore, due utenti e alcuni prodotti dimostrativi.

### `database.js`

JavaScript

```
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const dataDir = path.join(__dirname, 'data');

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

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
`);

function seed() {
  const count = db.prepare('SELECT COUNT(*) AS count FROM users').get();

  if (count.count === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (username, email, password, role)
      VALUES (?, ?, ?, ?)
    `);

    const adminPassword = process.env.ADMIN_PASSWORD || 'Admin123!';

    insertUser.run(
      process.env.ADMIN_USERNAME || 'admin',
      process.env.ADMIN_EMAIL || 'admin@shoplab.local',
      bcrypt.hashSync(adminPassword, 10),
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
      INSERT INTO products (name, description, price, image, stock)
      VALUES (?, ?, ?, ?, ?)
    `);

    const products = [
      [
        'Cuffie Wireless',
        'Cuffie Bluetooth con audio di alta qualità e batteria a lunga durata.',
        59.90,
        'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=600',
        20
      ],
      [
        'Smartwatch Sport',
        'Orologio intelligente per monitorare attività fisica e notifiche.',
        89.90,
        'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=600',
        15
      ],
      [
        'Zaino Urban',
        'Zaino moderno per lavoro, studio e tempo libero.',
        39.90,
        'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=600',
        30
      ],
      [
        'Tastiera Meccanica',
        'Tastiera meccanica compatta con retroilluminazione.',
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

## **5. Servizio di pagamento**

La struttura simula una vera integrazione con un provider esterno.

Il funzionamento è:

1. L'utente conferma l'ordine.

2. Il backend invia una richiesta HTTP POST.

3. La richiesta include un'API key nell'header Authorization.

4. Il servizio mock restituisce un riferimento di pagamento.

5. L'ordine viene aggiornato a `paid`.

In futuro sarà sufficiente sostituire l'URL e il client con quelli del provider reale.

### `payment.js`

JavaScript

```
const API_URL = process.env.PAYMENT_API_URL ||
  'http://localhost:3000/mock-payments';

const API_KEY = process.env.PAYMENT_API_KEY ||
  'shoplab-development-key';

async function charge({ amount, orderId, email }) {
  const response = await fetch(`${API_URL}/charges`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${API_KEY}`
    },
    body: JSON.stringify({
      amount,
      currency: 'EUR',
      orderId,
      customerEmail: email
    })
  });

  const result = await response.json();

  if (!response.ok || !result.success) {
    throw new Error(result.error || 'Pagamento non riuscito');
  }

  return result;
}

module.exports = { charge };
```

## **6. Backend Express**

Questo è il file principale dell'applicazione.

Contiene:

* Autenticazione e autorizzazioni.

* Gestione delle sessioni.

* Catalogo e ricerca.

* Recensioni.

* Ordini e pagamenti.

* Profili.

* Upload delle immagini.

* Gestione amministrativa.

* API mock per i pagamenti.

### `app.js`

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

const db = require('./database');
const payment = require('./payment');

const app = express();
const PORT = process.env.PORT || 3000;

if (process.env.NODE_ENV === 'production' &&
    (!process.env.SESSION_SECRET ||
     process.env.SESSION_SECRET === 'change-this-to-a-long-random-secret')) {
  throw new Error('Configura SESSION_SECRET prima di avviare in produzione');
}

const uploadDir = path.join(__dirname, 'public', 'uploads');

fs.mkdirSync(uploadDir, { recursive: true });

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true, limit: '20kb' }));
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

// Upload immagini
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${require('crypto').randomUUID()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype)) {
      return cb(new Error('Formato immagine non supportato'));
    }
    cb(null, true);
  }
});

// Middleware globale
app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.message = req.session.message || null;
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
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

// HOME / CATALOGO
app.get('/', (req, res) => {
  const search = (req.query.q || '').trim();

  const products = search
    ? db.prepare(`
        SELECT * FROM products
        WHERE name LIKE ?
        ORDER BY id DESC
      `).all(`%${search}%`)
    : db.prepare('SELECT * FROM products ORDER BY id DESC').all();

  res.render('index', { products, search });
});

// REGISTRAZIONE
app.get('/register', (req, res) => {
  res.render('register');
});

app.post('/register', async (req, res) => {
  const { username, email, password } = req.body;

  if (!username || !email || !password ||
      username.trim().length < 3 ||
      username.length > 30 ||
      password.length < 8 ||
      password.length > 128 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    notice(req, 'Controlla i dati inseriti. Password minima: 8 caratteri.');
    return res.redirect('/register');
  }

  try {
    const hash = await bcrypt.hash(password, 12);

    const result = db.prepare(`
      INSERT INTO users (username, email, password)
      VALUES (?, ?, ?)
    `).run(username.trim(), email.trim().toLowerCase(), hash);

    req.session.regenerate(err => {
      if (err) return res.status(500).send('Errore sessione');

      req.session.user = {
        id: result.lastInsertRowid,
        username: username.trim(),
        email: email.trim().toLowerCase(),
        role: 'user'
      };

      res.redirect('/');
    });
  } catch (error) {
    notice(req, 'Username o email già utilizzati.');
    res.redirect('/register');
  }
});

// LOGIN
app.get('/login', (req, res) => {
  res.render('login');
});

app.post('/login', async (req, res) => {
  const { email, password } = req.body;

  const user = db.prepare(
    'SELECT * FROM users WHERE email = ?'
  ).get((email || '').trim().toLowerCase());

  if (!user || !(await bcrypt.compare(password || '', user.password))) {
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

// LOGOUT
app.post('/logout', requireAuth, (req, res) => {
  req.session.destroy(() => {
    res.redirect('/');
  });
});

// DETTAGLIO PRODOTTO
app.get('/products/:id', (req, res) => {
  const product = db.prepare(
    'SELECT * FROM products WHERE id = ?'
  ).get(req.params.id);

  if (!product) return res.status(404).send('Prodotto non trovato');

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

  res.render('product', { product, reviews, existingReview });
});

// RECENSIONI
app.post('/products/:id/reviews', requireAuth, (req, res) => {
  const rating = Number(req.body.rating);
  const comment = (req.body.comment || '').trim();

  if (!Number.isInteger(rating) || rating < 1 ||
      rating > 5 || !comment || comment.length > 1000) {
    notice(req, 'Inserisci un voto valido e un commento.');
    return res.redirect(`/products/${req.params.id}`);
  }

  const product = db.prepare(
    'SELECT id FROM products WHERE id = ?'
  ).get(req.params.id);

  if (!product) return res.status(404).send('Prodotto non trovato');

  try {
    db.prepare(`
      INSERT INTO reviews (user_id, product_id, rating, comment)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, product_id)
      DO UPDATE SET rating = excluded.rating,
                    comment = excluded.comment,
                    created_at = CURRENT_TIMESTAMP
    `).run(req.session.user.id, product.id, rating, comment);

    notice(req, 'Recensione salvata.');
  } catch {
    notice(req, 'Impossibile salvare la recensione.');
  }

  res.redirect(`/products/${product.id}`);
});

// CREAZIONE ORDINE
app.post('/orders', requireAuth, (req, res) => {
  const productId = Number(req.body.product_id);
  const quantity = Number(req.body.quantity);

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    notice(req, 'Quantità non valida.');
    return res.redirect('/');
  }

  const product = db.prepare(
    'SELECT * FROM products WHERE id = ?'
  ).get(productId);

  if (!product || product.stock < quantity) {
    notice(req, 'Prodotto non disponibile nella quantità richiesta.');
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

// I MIEI ORDINI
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

// DETTAGLIO ORDINE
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

// CONFERMA PAGAMENTO
app.post('/orders/:id/pay', requireAuth, async (req, res) => {
  const order = db.prepare(`
    SELECT orders.*, users.email
    FROM orders
    JOIN users ON users.id = orders.user_id
    WHERE orders.id = ? AND orders.user_id = ?
  `).get(req.params.id, req.session.user.id);

  if (!order) return res.status(404).send('Ordine non trovato');

  if (order.status !== 'pending') {
    notice(req, 'Questo ordine non può essere pagato.');
    return res.redirect(`/orders/${order.id}`);
  }

  const product = db.prepare(
    'SELECT stock FROM products WHERE id = ?'
  ).get(order.product_id);

  if (!product || product.stock < order.quantity) {
    notice(req, 'Scorte insufficienti.');
    return res.redirect(`/orders/${order.id}`);
  }

  try {
    const result = await payment.charge({
      amount: order.total,
      orderId: order.id,
      email: order.email
    });

    const updateOrder = db.transaction(() => {
      const current = db.prepare(
        'SELECT status FROM orders WHERE id = ?'
      ).get(order.id);

      const currentProduct = db.prepare(
        'SELECT stock FROM products WHERE id = ?'
      ).get(order.product_id);

      if (!current || current.status !== 'pending' ||
          !currentProduct || currentProduct.stock < order.quantity) {
        throw new Error('Ordine o disponibilità modificati.');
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

    updateOrder();

    notice(req, 'Pagamento completato con successo.');
  } catch (error) {
    console.error('Pagamento:', error.message);
    notice(req, 'Pagamento non riuscito: ' + error.message);
  }

  res.redirect(`/orders/${order.id}`);
});

// ANNULLAMENTO ORDINE
app.post('/orders/:id/cancel', requireAuth, (req, res) => {
  const order = db.prepare(`
    SELECT * FROM orders
    WHERE id = ? AND user_id = ?
  `).get(req.params.id, req.session.user.id);

  if (!order) return res.status(404).send('Ordine non trovato');

  if (order.status !== 'pending') {
    notice(req, 'È possibile annullare solo gli ordini non pagati.');
    return res.redirect(`/orders/${order.id}`);
  }

  db.prepare(`
    UPDATE orders SET status = 'cancelled'
    WHERE id = ? AND status = 'pending'
  `).run(order.id);

  notice(req, 'Ordine annullato.');
  res.redirect('/orders');
});

// PROFILO PRIVATO
app.get('/profile', requireAuth, (req, res) => {
  const profile = db.prepare(
    'SELECT * FROM users WHERE id = ?'
  ).get(req.session.user.id);

  res.render('profile', { profile });
});

// MODIFICA PROFILO
app.post('/profile', requireAuth, upload.single('avatar'), (req, res) => {
  const bio = (req.body.bio || '').trim();
  const imageUrl = (req.body.avatar_url || '').trim();

  if (bio.length > 1000 || !validImageUrl(imageUrl)) {
    notice(req, 'Bio troppo lunga o URL immagine non valido.');
    return res.redirect('/profile');
  }

  const avatar = req.file
    ? `/uploads/${req.file.filename}`
    : imageUrl;

  db.prepare(`
    UPDATE users SET bio = ?, avatar = ?
    WHERE id = ?
  `).run(
    bio,
    avatar || db.prepare('SELECT avatar FROM users WHERE id = ?').get(req.session.user.id).avatar,
    req.session.user.id
  );

  notice(req, 'Profilo aggiornato.');
  res.redirect('/profile');
});

// PROFILO PUBBLICO
app.get('/users/:id', (req, res) => {
  const profile = db.prepare(`
    SELECT id, username, bio, avatar, created_at
    FROM users WHERE id = ?
  `).get(req.params.id);

  if (!profile) return res.status(404).send('Utente non trovato');

  res.render('public-profile', { profile });
});

// ADMIN HOME
app.get('/admin', requireAdmin, (req, res) => {
  const products = db.prepare(
    'SELECT * FROM products ORDER BY id DESC'
  ).all();

  const users = db.prepare(`
    SELECT id, username, email, role
    FROM users ORDER BY id DESC
  `).all();

  const orders = db.prepare(`
    SELECT orders.*, users.username, products.name AS product_name
    FROM orders
    JOIN users ON users.id = orders.user_id
    JOIN products ON products.id = orders.product_id
    ORDER BY orders.id DESC
  `).all();

  res.render('admin/index', { products, users, orders });
});

// NUOVO PRODOTTO
app.get('/admin/products/new', requireAdmin, (req, res) => {
  res.render('admin/product-form', { product: null });
});

// MODIFICA PRODOTTO
app.get('/admin/products/:id/edit', requireAdmin, (req, res) => {
  const product = db.prepare(
    'SELECT * FROM products WHERE id = ?'
  ).get(req.params.id);

  if (!product) return res.status(404).send('Prodotto non trovato');

  res.render('admin/product-form', { product });
});

// SALVATAGGIO PRODOTTO
app.post('/admin/products', requireAdmin, upload.single('image'), (req, res) => {
  const { id, name, description, price, stock, image_url } = req.body;

  const amount = Number(price);
  const quantity = Number(stock);

  if (!name || name.trim().length > 120 ||
      !description || description.length > 5000 ||
      !Number.isFinite(amount) || amount < 0 ||
      !Number.isInteger(quantity) || quantity < 0 ||
      !validImageUrl(image_url)) {
    notice(req, 'Controlla i dati del prodotto.');
    return res.redirect(id ? `/admin/products/${id}/edit` : '/admin/products/new');
  }

  const existing = id
    ? db.prepare('SELECT * FROM products WHERE id = ?').get(id)
    : null;

  if (id && !existing) return res.status(404).send('Prodotto non trovato');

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

// ELIMINA PRODOTTO
app.post('/admin/products/:id/delete', requireAdmin, (req, res) => {
  const product = db.prepare(
    'SELECT id FROM products WHERE id = ?'
  ).get(req.params.id);

  if (!product) return res.status(404).send('Prodotto non trovato');

  const used = db.prepare(`
    SELECT COUNT(*) AS count FROM orders WHERE product_id = ?
  `).get(product.id);

  if (used.count > 0) {
    notice(req, 'Prodotto non eliminabile: è associato a degli ordini.');
    return res.redirect('/admin');
  }

  db.prepare('DELETE FROM products WHERE id = ?').run(product.id);

  notice(req, 'Prodotto eliminato.');
  res.redirect('/admin');
});

// LISTA UTENTI
app.get('/admin/users', requireAdmin, (req, res) => {
  const users = db.prepare(`
    SELECT id, username, email, role, created_at
    FROM users ORDER BY id DESC
  `).all();

  res.render('admin/users', { users });
});

// MODIFICA RUOLO
app.post('/admin/users/:id/role', requireAdmin, (req, res) => {
  const role = req.body.role;
  const id = Number(req.params.id);

  if (!['user', 'admin'].includes(role)) {
    return res.status(400).send('Ruolo non valido');
  }

  if (id === req.session.user.id && role !== 'admin') {
    notice(req, 'Non puoi rimuovere il tuo ruolo amministratore.');
    return res.redirect('/admin/users');
  }

  const result = db.prepare(
    'UPDATE users SET role = ? WHERE id = ?'
  ).run(role, id);

  if (!result.changes) return res.status(404).send('Utente non trovato');

  notice(req, 'Ruolo aggiornato.');
  res.redirect('/admin/users');
});

// API MOCK PAGAMENTI
app.post('/mock-payments/charges', (req, res) => {
  const auth = req.headers.authorization;
  const expected = `Bearer ${process.env.PAYMENT_API_KEY || 'shoplab-development-key'}`;

  if (auth !== expected) {
    return res.status(401).json({
      success: false,
      error: 'API key non valida'
    });
  }

  const { amount, currency, orderId, customerEmail } = req.body;

  if (!Number.isFinite(amount) || amount <= 0 ||
      currency !== 'EUR' || !Number.isInteger(orderId) ||
      !customerEmail) {
    return res.status(400).json({
      success: false,
      error: 'Dati di pagamento non validi'
    });
  }

  // Simulazione della risposta di un provider di pagamento.
  res.json({
    success: true,
    reference: `MOCK-${require('crypto').randomUUID()}`,
    amount,
    currency,
    status: 'succeeded'
  });
});

// ERRORI UPLOAD E GENERALI
app.use((err, req, res, next) => {
  console.error(err);

  if (err instanceof multer.MulterError || err.message === 'Formato immagine non supportato') {
    notice(req, err.message || 'Errore durante il caricamento.');
    return res.redirect(req.get('referer') || '/');
  }

  res.status(500).send('Si è verificato un errore interno.');
});

app.listen(PORT, () => {
  console.log(`ShopLab avviato: http://localhost:${PORT}`);
});
```

## **7. Template EJS**

Tutti i template utilizzano EJS. I dati dinamici vengono stampati con `<%=` in modo da applicare l'escaping HTML automatico.

### `views/partials/header.ejs`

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
</main>
</body>
</html>
```

Per evitare che ogni pagina ripeta l'intera struttura HTML, utilizziamo due partial. Il primo contiene l'apertura della pagina e la navigazione, mentre il secondo contiene la chiusura.

### `views/partials/footer.ejs`

ejs

```
<footer class="footer">
  <p>© <%= new Date().getFullYear() %> ShopLab - MVP E-commerce</p>
</footer>

</body>
</html>
```

### `views/index.ejs`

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
  <button class="btn">Cerca</button>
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

      <p class="price">€ <%= product.price.toFixed(2) %></p>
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

### `views/register.ejs`

ejs

```
<%- include('partials/header') %>

<section class="form-box">
  <h1>Registrazione</h1>

  <form method="POST" action="/register">
    <label>Username</label>
    <input name="username" required minlength="3" maxlength="30">

    <label>Email</label>
    <input type="email" name="email" required>

    <label>Password</label>
    <input type="password" name="password" required minlength="8">

    <button class="btn full">Crea account</button>
  </form>

  <p>Hai già un account? <a href="/login">Accedi</a></p>
</section>

<%- include('partials/footer') %>
```

### `views/login.ejs`

ejs

```
<%- include('partials/header') %>

<section class="form-box">
  <h1>Login</h1>

  <form method="POST" action="/login">
    <label>Email</label>
    <input type="email" name="email" required>

    <label>Password</label>
    <input type="password" name="password" required>

    <button class="btn full">Accedi</button>
  </form>

  <p>Non hai un account? <a href="/register">Registrati</a></p>
</section>

<%- include('partials/footer') %>
```

### `views/product.ejs`

ejs

```
<%- include('partials/header') %>

<div class="product-detail">
  <div>
    <% if (product.image) { %>
      <img class="product-image" src="<%= product.image %>" alt="<%= product.name %>">
    <% } %>
  </div>

  <div>
    <h1><%= product.name %></h1>

    <p><%= product.description %></p>

    <h2 class="price">€ <%= product.price.toFixed(2) %></h2>

    <p>Disponibilità: <%= product.stock %></p>

    <% if (user && product.stock > 0) { %>
      <form action="/orders" method="POST">
        <input type="hidden" name="product_id" value="<%= product.id %>">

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
      <p><a href="/login">Accedi</a> per acquistare.</p>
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

    <% if (existingReview) { %>
      <p>Hai già recensito questo prodotto. Puoi aggiornare la recensione.</p>
    <% } %>

    <form method="POST" action="/products/<%= product.id %>/reviews">
      <label>Voto</label>

      <select name="rating" required>
        <% for (let i = 5; i >= 1; i--) { %>
          <option value="<%= i %>"
            <%= existingReview && existingReview.rating === i ? 'selected' : '' %>>
            <%= i %> stelle
          </option>
        <% } %>
      </select>

      <label>Commento</label>

      <textarea name="comment" required maxlength="1000"><%= existingReview ? existingReview.comment : '' %></textarea>

      <button class="btn">Pubblica recensione</button>
    </form>
  </section>
<% } else { %>
  <p><a href="/login">Accedi</a> per lasciare una recensione.</p>
<% } %>

<div class="reviews">
  <% reviews.forEach(review => { %>
    <article class="review">
      <strong><%= review.username %></strong>
      <span class="stars"><%= '★'.repeat(review.rating) %><%= '☆'.repeat(5-review.rating) %></span>
      <p><%= review.comment %></p>
      <small><%= review.created_at %></small>
    </article>
  <% }) %>

  <% if (reviews.length === 0) { %>
    <p>Non ci sono ancora recensioni.</p>
  <% } %>
</div>

<%- include('partials/footer') %>
```

### `views/orders.ejs`

ejs

```
<%- include('partials/header') %>

<h1>I miei ordini</h1>

<% if (orders.length === 0) { %>
  <p>Non hai ancora effettuato ordini.</p>
<% } %>

<div class="table-wrap">
<table>
  <thead>
    <tr>
      <th>Ordine</th>
      <th>Prodotto</th>
      <th>Quantità</th>
      <th>Totale</th>
      <th>Stato</th>
      <th>Dettagli</th>
    </tr>
  </thead>

  <tbody>
    <% orders.forEach(order => { %>
      <tr>
        <td>#<%= order.id %></td>
        <td><%= order.name %></td>
        <td><%= order.quantity %></td>
        <td>€ <%= order.total.toFixed(2) %></td>
        <td><%= order.status %></td>
        <td><a href="/orders/<%= order.id %>">Apri</a></td>
      </tr>
    <% }) %>
  </tbody>
</table>
</div>

<%- include('partials/footer') %>
```

### `views/order.ejs`

ejs

```
<%- include('partials/header') %>

<h1>Ordine #<%= order.id %></h1>

<section class="card order-card">
  <% if (order.image) { %>
    <img src="<%= order.image %>" alt="<%= order.name %>">
  <% } %>

  <h2><%= order.name %></h2>

  <p>Quantità: <%= order.quantity %></p>

  <p>Totale: € <%= order.total.toFixed(2) %></p>

  <p>Data: <%= order.created_at %></p>

  <p>
    Stato:
    <span class="status <%= order.status %>">
      <%= order.status %>
    </span>
  </p>

  <% if (order.payment_reference) { %>
    <p>Riferimento pagamento: <%= order.payment_reference %></p>
  <% } %>

  <% if (order.status === 'pending') { %>
    <form method="POST" action="/orders/<%= order.id %>/pay">
      <button class="btn">Conferma e paga</button>
    </form>

    <form method="POST" action="/orders/<%= order.id %>/cancel">
      <button class="btn btn-danger">Annulla ordine</button>
    </form>
  <% } %>
</section>

<a href="/orders">Torna ai miei ordini</a>

<%- include('partials/footer') %>
```

### `views/profile.ejs`

ejs

```
<%- include('partials/header') %>

<h1>Il mio profilo</h1>

<section class="form-box">
  <div class="avatar-container">
    <% if (profile.avatar) { %>
      <img class="avatar" src="<%= profile.avatar %>" alt="Avatar">
    <% } else { %>
      <div class="avatar placeholder">?</div>
    <% } %>
  </div>

  <h2><%= profile.username %></h2>

  <p><a href="/users/<%= profile.id %>">Visualizza profilo pubblico</a></p>

  <form action="/profile" method="POST" enctype="multipart/form-data">
    <label>Bio</label>
    <textarea name="bio" maxlength="1000"><%= profile.bio %></textarea>

    <label>Carica immagine</label>
    <input type="file" name="avatar" accept="image/jpeg,image/png,image/webp,image/gif">

    <p class="muted">In alternativa indica un URL pubblico:</p>

    <label>URL immagine</label>
    <input type="url" name="avatar_url" placeholder="https://example.com/image.jpg">

    <button class="btn full">Salva profilo</button>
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
    <img class="avatar large" src="<%= profile.avatar %>" alt="Avatar di <%= profile.username %>">
  <% } else { %>
    <div class="avatar large placeholder">?</div>
  <% } %>

  <h1><%= profile.username %></h1>

  <h3>Biografia</h3>

  <p><%= profile.bio || 'Nessuna biografia disponibile.' %></p>

  <small>Iscritto dal: <%= profile.created_at %></small>
</section>

<%- include('partials/footer') %>
```

## **8. Pannello amministratore**

Il pannello è accessibile esclusivamente agli utenti con ruolo `admin`.

### `views/admin/index.ejs`

ejs

```
<%- include('../partials/header') %>

<h1>Pannello amministratore</h1>

<section>
  <div class="admin-heading">
    <h2>Prodotti</h2>
    <a href="/admin/products/new" class="btn">Aggiungi prodotto</a>
  </div>

  <div class="table-wrap">
  <table>
    <thead>
      <tr>
        <th>ID</th>
        <th>Nome</th>
        <th>Prezzo</th>
        <th>Stock</th>
        <th>Azioni</th>
      </tr>
    </thead>

    <tbody>
      <% products.forEach(product => { %>
        <tr>
          <td><%= product.id %></td>
          <td><%= product.name %></td>
          <td>€ <%= product.price.toFixed(2) %></td>
          <td><%= product.stock %></td>
          <td>
            <a href="/admin/products/<%= product.id %>/edit">Modifica</a>

            <form
              action="/admin/products/<%= product.id %>/delete"
              method="POST"
              class="inline"
              onsubmit="return confirm('Eliminare questo prodotto?')"
            >
              <button class="btn btn-small btn-danger">Elimina</button>
            </form>
          </td>
        </tr>
      <% }) %>
    </tbody>
  </table>
  </div>
</section>

<section>
  <div class="admin-heading">
    <h2>Utenti</h2>
    <a href="/admin/users" class="btn">Gestisci utenti</a>
  </div>

  <p>Utenti registrati: <strong><%= users.length %></strong></p>
</section>

<section>
  <h2>Tutti gli ordini</h2>

  <div class="table-wrap">
  <table>
    <thead>
      <tr>
        <th>ID</th>
        <th>Utente</th>
        <th>Prodotto</th>
        <th>Quantità</th>
        <th>Totale</th>
        <th>Stato</th>
      </tr>
    </thead>

    <tbody>
      <% orders.forEach(order => { %>
        <tr>
          <td>#<%= order.id %></td>
          <td><%= order.username %></td>
          <td><%= order.product_name %></td>
          <td><%= order.quantity %></td>
          <td>€ <%= order.total.toFixed(2) %></td>
          <td><%= order.status %></td>
        </tr>
      <% }) %>

      <% if (!orders.length) { %>
        <tr><td colspan="6">Nessun ordine.</td></tr>
      <% } %>
    </tbody>
  </table>
  </div>
</section>

<%- include('../partials/footer') %>
```

### `views/admin/product-form.ejs`

ejs

```
<%- include('../partials/header') %>

<h1><%= product ? 'Modifica prodotto' : 'Nuovo prodotto' %></h1>

<section class="form-box">
  <form action="/admin/products" method="POST" enctype="multipart/form-data">

    <% if (product) { %>
      <input type="hidden" name="id" value="<%= product.id %>">
    <% } %>

    <label>Nome</label>
    <input name="name" required maxlength="120" value="<%= product ? product.name : '' %>">

    <label>Descrizione</label>
    <textarea name="description" required maxlength="5000"><%= product ? product.description : '' %></textarea>

    <label>Prezzo (€)</label>
    <input type="number" name="price" step="0.01" min="0" required value="<%= product ? product.price : '' %>">

    <label>Disponibilità</label>
    <input type="number" name="stock" min="0" step="1" required value="<%= product ? product.stock : 0 %>">

    <label>Carica immagine</label>
    <input type="file" name="image" accept="image/jpeg,image/png,image/webp,image/gif">

    <label>Oppure URL immagine</label>
    <input type="url" name="image_url" value="<%= product && product.image.startsWith('http') ? product.image : '' %>">

    <% if (product && product.image) { %>
      <p>Immagine attuale:</p>
      <img class="preview" src="<%= product.image %>" alt="Prodotto">
    <% } %>

    <button class="btn full">Salva prodotto</button>
  </form>
</section>

<a href="/admin">Torna al pannello</a>

<%- include('../partials/footer') %>
```

### `views/admin/users.ejs`

ejs

```
<%- include('../partials/header') %>

<h1>Gestione utenti</h1>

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
          <form action="/admin/users/<%= item.id %>/role" method="POST">
            <select name="role">
              <option value="user" <%= item.role === 'user' ? 'selected' : '' %>>
                User
              </option>

              <option value="admin" <%= item.role === 'admin' ? 'selected' : '' %>>
                Admin
              </option>
            </select>

            <button class="btn btn-small">Aggiorna</button>
          </form>
        </td>
      </tr>
    <% }) %>
  </tbody>
</table>
</div>

<a href="/admin">Torna al pannello</a>

<%- include('../partials/footer') %>
```

## **9. CSS e interfaccia grafica**

### `public/css/style.css`

CSS

```
* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: #f5f6fa;
  color: #252a34;
  font-family: Arial, Helvetica, sans-serif;
  line-height: 1.6;
}

a {
  color: #405cf5;
  text-decoration: none;
}

a:hover {
  text-decoration: underline;
}

.navbar {
  background: #20283a;
  color: white;
  padding: 16px 5%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 15px;
}

.brand {
  color: white;
  font-size: 25px;
  font-weight: bold;
}

.navbar nav {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

.navbar nav a {
  color: white;
}

.username {
  color: #aab8ff;
}

.container {
  width: 90%;
  max-width: 1150px;
  margin: 25px auto;
}

.hero {
  background: #405cf5;
  color: white;
  padding: 45px 30px;
  border-radius: 12px;
  margin-bottom: 25px;
}

.hero h1 {
  font-size: 36px;
  margin: 0;
}

.search {
  display: flex;
  gap: 10px;
  margin: 25px 0;
}

input,
textarea,
select {
  display: block;
  width: 100%;
  padding: 11px;
  margin: 8px 0 16px;
  border: 1px solid #d5d9e2;
  border-radius: 6px;
  background: white;
  font: inherit;
}

textarea {
  min-height: 110px;
  resize: vertical;
}

input:focus,
textarea:focus,
select:focus {
  outline: 2px solid #405cf5;
  border-color: transparent;
}

.btn {
  display: inline-block;
  background: #405cf5;
  color: white;
  border: none;
  border-radius: 6px;
  padding: 11px 18px;
  cursor: pointer;
  font-size: 14px;
  text-align: center;
}

.btn:hover {
  background: #3047cb;
  color: white;
  text-decoration: none;
}

.btn-small {
  padding: 7px 12px;
}

.btn-danger {
  background: #d94343;
}

.btn-danger:hover {
  background: #b92e2e;
}

.full {
  width: 100%;
}

.inline {
  display: inline;
}

.inline button {
  display: inline-block;
}

.products {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 22px;
  margin: 25px 0;
}

.card {
  background: white;
  padding: 18px;
  border-radius: 10px;
  box-shadow: 0 2px 10px rgba(0,0,0,.06);
}

.card img {
  width: 100%;
  height: 190px;
  object-fit: cover;
  border-radius: 8px;
}

.card h3 {
  color: #252a34;
}

.price {
  color: #405cf5;
  font-size: 23px;
  font-weight: bold;
}

.placeholder {
  background: #e5e8f0;
  color: #687087;
  display: flex;
  justify-content: center;
  align-items: center;
}

.product-detail {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 35px;
  background: white;
  padding: 25px;
  border-radius: 12px;
}

.product-image {
  width: 100%;
  max-height: 420px;
  object-fit: contain;
}

.form-box {
  background: white;
  max-width: 520px;
  margin: 35px auto;
  padding: 28px;
  border-radius: 12px;
  box-shadow: 0 2px 12px rgba(0,0,0,.06);
}

.form-box h1,
.form-box h2 {
  margin-top: 0;
}

.notice {
  background: #e4ecff;
  color: #233d9b;
  border-radius: 7px;
  padding: 12px 16px;
  margin-bottom: 20px;
}

.reviews {
  margin: 25px 0;
}

.review {
  background: white;
  padding: 18px;
  margin-bottom: 12px;
  border-radius: 8px;
}

.stars {
  color: #e4a500;
  margin-left: 12px;
}

.order-card {
  max-width: 500px;
  margin: 25px 0;
}

.order-card img {
  width: 100%;
  max-height: 250px;
  object-fit: contain;
}

.order-card form {
  margin-top: 15px;
}

.status {
  font-weight: bold;
}

.status.paid {
  color: #16834a;
}

.status.pending {
  color: #c18a00;
}

.status.cancelled {
  color: #c03939;
}

.table-wrap {
  overflow-x: auto;
  margin: 20px 0;
}

table {
  border-collapse: collapse;
  width: 100%;
  background: white;
}

th,
td {
  padding: 13px;
  border-bottom: 1px solid #e8eaf0;
  text-align: left;
}

th {
  background: #e9ecf5;
}

.admin-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 15px;
}

.avatar-container {
  text-align: center;
}

.avatar {
  width: 110px;
  height: 110px;
  border-radius: 50%;
  object-fit: cover;
}

.avatar.large {
  width: 150px;
  height: 150px;
}

.profile-public {
  background: white;
  text-align: center;
  max-width: 650px;
  padding: 35px;
  margin: 30px auto;
  border-radius: 12px;
}

.profile-public .avatar {
  margin: auto;
}

.preview {
  display: block;
  max-width: 200px;
  max-height: 200px;
  object-fit: contain;
  margin-bottom: 20px;
}

.muted {
  color: #777;
  font-size: 13px;
}

.footer {
  margin-top: 60px;
  padding: 25px;
  background: #20283a;
  color: white;
  text-align: center;
}

@media (max-width: 700px) {
  .navbar {
    align-items: flex-start;
    flex-direction: column;
  }

  .navbar nav {
    gap: 10px;
  }

  .product-detail {
    grid-template-columns: 1fr;
  }

  .hero h1 {
    font-size: 27px;
  }

  .search {
    flex-direction: column;
  }

  .form-box {
    padding: 20px;
  }
}
```

**Piccola correzione strutturale importante:** nei due partial HTML, l'apertura e la chiusura devono essere separate. Usa questa versione definitiva di `views/partials/header.ejs`:

### `views/partials/header.ejs` **– versione definitiva**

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
</main>
</body>
</html>
```

Anche qui occorre mantenere aperto il contenitore principale. Perciò la versione effettivamente corretta è questa:

### `views/partials/header.ejs` **– da utilizzare**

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
</main>
```

### `views/partials/footer.ejs` **– da utilizzare**

ejs

```
<footer class="footer">
  <p>© <%= new Date().getFullYear() %> ShopLab - MVP E-commerce</p>
</footer>

</body>
</html>
```

**Nota tecnica:** per evitare che il contenuto venga visualizzato fuori dal contenitore principale, il tag `<main>` va chiuso prima del footer. Puoi farlo inserendo `</main>` all'inizio di `footer.ejs`.

## **10. Avvio del progetto**

Apri un terminale nella cartella `shoplab`.

**1. Installa le dipendenze**

Bash

```
npm install
```

**2. Crea il file** `.env`

Copia `.env.example` e rinominalo `.env`.

Linux/macOS:

Bash

```
cp .env.example .env
```

Windows:

cmd

```
copy .env.example .env
```

**3. Avvia il server**

Bash

```
npm start
```

**4. Apri il browser**

Server locale

[http://localhost:3000](http://localhost:3000?utm_source=chatgpt.com)

SQLite creerà automaticamente:

```
data/shoplab.db
data/sessions.sqlite
```

Non devi eseguire manualmente alcuna migrazione.

## **11. Credenziali di prova**

Al primo avvio vengono creati tre account.

**Amministratore**

ADMIN

* Username: `admin`

* Email: `admin@shoplab.local`

* Password: `Admin123!`

**Utente 1**

USER

* Username: `mario`

* Email: `mario@shoplab.local`

* Password: `User123!`

**Utente 2**

USER

* Username: `giulia`

* Email: `giulia@shoplab.local`

* Password: `User123!`

Le password vengono salvate nel database utilizzando bcrypt.

Se modifichi le credenziali nel file `.env` dopo che il database è stato inizializzato, gli account già esistenti non vengono aggiornati automaticamente.

## **12. Percorsi principali dell'applicazione**

| Percorso              | Funzionalità       |
| --------------------- | ------------------ |
| `/`                   | Catalogo           |
| `/register`           | Registrazione      |
| `/login`              | Login              |
| `/products/:id`       | Dettaglio prodotto |
| `/orders`             | I miei ordini      |
| `/orders/:id`         | Dettaglio ordine   |
| `/profile`            | Modifica profilo   |
| `/users/:id`          | Profilo pubblico   |
| `/admin`              | Dashboard admin    |
| `/admin/users`        | Gestione utenti    |
| `/admin/products/new` | Nuovo prodotto     |

## **13. Flusso di utilizzo**

1. **Registrazione e autenticazione**

   L'utente crea il proprio account oppure accede con le credenziali dimostrative.

2. **Acquisto**

   Seleziona un prodotto, indica la quantità e crea un ordine.

3. **Pagamento**

   L'ordine viene inizialmente salvato come `pending`. Premendo "Conferma e paga", viene chiamato il servizio mock.

4. **Conferma**

   Se il pagamento riesce, l'ordine diventa `paid` e il magazzino viene aggiornato.

5. **Recensioni e profilo**

   L'utente può lasciare recensioni e personalizzare il proprio profilo.

6. **Amministrazione**

   L'amministratore può gestire prodotti, utenti, ruoli e visualizzare tutti gli ordini.

## **14. Alcune migliorie da prevedere prima della produzione**

Il progetto è una base MVP funzionale, ma prima di pubblicarlo online suggerisco di implementare:

1. **Protezione CSRF:** aggiungere token CSRF a tutti i form POST.

2. **Rate limiting:** limitare i tentativi di login e registrazione.

3. **Validazione upload:** verificare il contenuto effettivo dei file, non soltanto il MIME dichiarato.

4. **Pagamenti reali:** utilizzare Stripe o un altro provider, con verifica delle firme dei webhook e gestione delle richieste idempotenti.

5. **Transazioni di pagamento:** gestire correttamente eventuali errori tra conferma del pagamento e aggiornamento del magazzino.

6. **Sessioni:** utilizzare HTTPS, cookie sicuri e una chiave `SESSION_SECRET` robusta.

7. **Ordini:** conservare uno snapshot del nome e del prezzo del prodotto al momento dell'acquisto.

In particolare, il pagamento mock non deve essere considerato un pagamento reale: la conferma avviene attraverso un servizio simulato.

**Risultato:** ShopLab ha una struttura monolitica semplice, senza frontend separato, con database locale, autenticazione, catalogo, recensioni, ordini, profili e amministrazione.

Una precisazione: il codice è fornito come implementazione di riferimento, non come progetto sottoposto a esecuzione e test automatici in questo ambiente. Prima di considerarlo pronto, verifica soprattutto i template EJS, i flussi di pagamento e gli upload.

Per un MVP è una buona base da cui partire e sviluppare progressivamente le funzionalità senza dover cambiare stack.

Se vuoi, posso:

* Completa codice ordine e pagamenti

* Aggiungi istruzioni d'uso e credenziali

* Genera template EJS per pagine chiave
