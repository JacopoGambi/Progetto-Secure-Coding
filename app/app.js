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
