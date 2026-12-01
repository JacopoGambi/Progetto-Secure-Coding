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
