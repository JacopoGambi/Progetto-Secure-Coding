// ENV_FILE permette ai test di non leggere il .env locale dello sviluppatore.
require('dotenv').config({ path: process.env.ENV_FILE || '.env' });

const express = require('express');
const session = require('express-session');
const SqliteSessionStore = require('./lib/sessionStore');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const ipaddr = require('ipaddr.js');
const { marked } = require('marked');
const sanitizeHtml = require('sanitize-html');

const config = require('./lib/config');
const db = require('./database');
const payment = require('./payment');
const { schemas, validate, asyncHandler } = require('./lib/validation');
const { authLimiter, forgotLimiter } = require('./lib/rateLimit');
const { authenticate } = require('./lib/auth');
const { validatePassword, hashPassword } = require('./lib/passwords');

const LOGIN_FAILED = 'Credenziali non valide o account temporaneamente bloccato. Riprova più tardi.';

const app = express();
const PORT = config.port;

// Query string "semplice": niente oggetti annidati (?a[b]=1) né parsing di qs (V-17).
app.set('query parser', 'simple');

const uploadDir = path.join(__dirname, 'public', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// extended: false → i form producono solo stringhe (o array per chiavi ripetute,
// che gli schemi rifiutano), mai oggetti annidati come password[a]=1 (V-01).
app.use(express.urlencoded({
  extended: false,
  limit: '20kb'
}));

app.use(express.json({ limit: '20kb' }));

app.use(express.static(path.join(__dirname, 'public')));

// Dietro un reverse proxy HTTPS: necessario per req.ip (rate limit) e per
// riconoscere la connessione come sicura (cookie Secure).
if (config.trustProxy) {
  app.set('trust proxy', config.trustProxy);
}

// Cookie di sessione (V-18):
// - nome dedicato invece di "connect.sid" (meno fingerprinting); in produzione
//   prefisso __Host- (richiede Secure, Path=/ e nessun Domain: cookie legato
//   all'host esatto, non sovrascrivibile da sottodomini);
// - Secure in produzione, HttpOnly sempre, SameSite=Lax;
// - scadenza per inattività (rolling) di 30 minuti, invece di 7 giorni fissi;
//   la durata massima assoluta è verificata nel middleware dell'utente.
app.use(session({
  name: config.isProduction ? '__Host-shoplab.sid' : 'shoplab.sid',
  store: new SqliteSessionStore(db),
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    path: '/',
    maxAge: config.session.idleTimeout * 1000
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

// Utente corrente ricaricato dal database a ogni richiesta (V-04, V-05).
// La sessione contiene solo l'id e la versione: ruolo e dati non vengono più
// copiati nella sessione, quindi un cambio di ruolo ha effetto immediato.
// Se la versione non coincide (es. password reimpostata) la sessione è revocata.
const loadUserStmt = db.prepare(
  'SELECT id, username, email, role, session_version FROM users WHERE id = ?'
);

app.use((req, res, next) => {
  req.user = null;
  const auth = req.session.auth;

  if (auth) {
    const user = loadUserStmt.get(auth.userId);
    // Durata massima assoluta: anche una sessione sempre attiva scade (V-18).
    const expired = Date.now() - auth.createdAt > config.session.absoluteTimeout * 1000;
    if (user && user.session_version === auth.version && !expired) {
      req.user = { id: user.id, username: user.username, email: user.email, role: user.role };
    } else {
      delete req.session.auth;
      console.warn(`Sessione revocata per l'utente ${auth.userId}`);
    }
  }

  res.locals.user = req.user;
  res.locals.message = req.session.message || null;
  res.locals.markdown = renderMarkdown;

  delete req.session.message;
  next();
});

function notice(req, message) {
  req.session.message = message;
}

function requireAuth(req, res, next) {
  if (!req.user) {
    notice(req, 'Effettua il login per continuare.');
    return res.redirect('/login');
  }

  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).send('Accesso non autorizzato');
  }

  next();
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

app.post('/register', authLimiter, validate({ body: schemas.register }, {
  redirect: '/register',
  message: 'Controlla i dati inseriti. Username: 3-30 caratteri tra lettere, numeri, "_", "." e "-".'
}), asyncHandler(async (req, res) => {
  const { username, email, password } = req.body;

  const passwordError = validatePassword(password, { username, email });
  if (passwordError) {
    notice(req, passwordError);
    return res.redirect('/register');
  }

  // Lo username è pubblico (profili, recensioni): segnalarne l'indisponibilità
  // non rivela nulla di nuovo. L'email invece è privata (V-06).
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
    notice(req, 'Username non disponibile, scegline un altro.');
    return res.redirect('/register');
  }

  // L'hash viene calcolato in ogni caso, così i tempi di risposta per email
  // nuova ed email già registrata sono uguali.
  const hash = await hashPassword(password);

  const result = db.prepare(`
    INSERT INTO users (username, email, password)
    VALUES (?, ?, ?)
    ON CONFLICT DO NOTHING
  `).run(username, email, hash);

  if (!result.changes) {
    // Email già registrata: in un sistema reale si invierebbe un avviso al
    // proprietario dell'account; qui lo si registra soltanto nei log.
    console.warn('Registrazione con email già esistente');
  }

  // Risposta identica nei due casi e nessun login automatico: dall'esterno non
  // si può distinguere una registrazione nuova da un'email già presente.
  notice(req, 'Registrazione completata. Se l\'indirizzo non era già registrato, ora puoi accedere.');
  res.redirect('/login');
}));

app.get('/login', (req, res) => {
  res.render('login');
});

app.post('/login', authLimiter, validate({ body: schemas.login }, {
  redirect: '/login',
  message: LOGIN_FAILED
}), asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const user = await authenticate(email, password);

  if (!user) {
    notice(req, LOGIN_FAILED);
    return res.redirect('/login');
  }

  req.session.regenerate(err => {
    if (err) return res.status(500).send('Errore sessione');

    // Solo identificativo e versione: il ruolo si legge sempre dal database.
    req.session.auth = { userId: user.id, version: user.session_version, createdAt: Date.now() };

    res.redirect('/');
  });
}));

app.post('/logout', requireAuth, (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

// --------------------------------------------------
// PASSWORD DIMENTICATA
// --------------------------------------------------

app.get('/forgot-password', (req, res) => {
  res.render('forgot-password');
});

// Massimo di richieste di reset per account nell'ultima ora (V-07),
// in aggiunta al rate limit per IP.
const MAX_RESETS_PER_HOUR = 3;

app.post('/forgot-password', forgotLimiter, validate({ body: schemas.forgotPassword }, {
  redirect: '/forgot-password',
  message: 'Inserisci un indirizzo email valido.'
}), (req, res) => {
  const { email } = req.body;

  const user = db.prepare(
    'SELECT id FROM users WHERE email = ?'
  ).get(email);

  const recentResets = user
    ? db.prepare(`
        SELECT COUNT(*) AS count FROM password_resets
        WHERE user_id = ? AND created_at > datetime('now', '-1 hour')
      `).get(user.id).count
    : 0;

  if (user && recentResets >= MAX_RESETS_PER_HOUR) {
    console.warn(`Reset password: limite orario raggiunto per l'account ${user.id}`);
  }

  // La risposta resta identica in tutti i casi: nessuna informazione
  // sull'esistenza dell'account o sul limite raggiunto.
  if (user && recentResets < MAX_RESETS_PER_HOUR) {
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

    const baseUrl = config.appUrl;

    console.log('\n================================');
    console.log('SHOPLAB - PASSWORD RESET');
    console.log(`${baseUrl}/reset-password?token=${token}`);
    console.log('Scadenza: 1 ora');
    console.log('================================\n');
  }

  notice(req, 'Se l’indirizzo è registrato, riceverai le istruzioni per recuperare la password.');
  res.redirect('/forgot-password');
});

app.get('/reset-password', validate({ query: schemas.resetQuery }), (req, res) => {
  const { token } = req.query;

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

app.post('/reset-password', validate({ body: schemas.resetBody }), asyncHandler(async (req, res) => {
  const { token, password } = req.body;

  const reset = db.prepare(`
    SELECT password_resets.*, users.username, users.email
    FROM password_resets
    JOIN users ON users.id = password_resets.user_id
    WHERE token_hash = ?
      AND used = 0
      AND expires_at > ?
  `).get(hashToken(token), Math.floor(Date.now() / 1000));

  if (!reset) {
    return res.status(400).send('Link scaduto o non valido');
  }

  const passwordError = validatePassword(password, {
    username: reset.username, email: reset.email
  });
  if (passwordError) {
    notice(req, passwordError);
    return res.redirect(`/reset-password?token=${encodeURIComponent(token)}`);
  }

  const passwordHash = await hashPassword(password);

  const update = db.transaction(() => {
    const current = db.prepare(`
      SELECT id FROM password_resets
      WHERE id = ? AND used = 0 AND expires_at > ?
    `).get(reset.id, Math.floor(Date.now() / 1000));

    if (!current) throw new Error('Token già utilizzato');

    // L'incremento di session_version invalida tutte le sessioni web già
    // aperte per questo account, comprese quelle di un eventuale attaccante (V-05).
    db.prepare(
      'UPDATE users SET password = ?, session_version = session_version + 1 WHERE id = ?'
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
}));

// --------------------------------------------------
// CATALOGO CON ORDINAMENTO
// --------------------------------------------------

app.get('/', validate({ query: schemas.catalogQuery }, {
  redirect: '/',
  message: 'Parametri di ricerca non validi.'
}), (req, res) => {
  const { q: search, sort, order } = req.query;

  // sort e order sono già vincolati dallo schema a un insieme chiuso di valori;
  // la mappa resta l'unica fonte dei frammenti SQL ammessi.
  const allowedSort = {
    name: 'name COLLATE NOCASE',
    price: 'price',
    date: 'created_at'
  };

  const sql = `
    SELECT * FROM products
    WHERE name LIKE ?
    ORDER BY ${allowedSort[sort]} ${order === 'asc' ? 'ASC' : 'DESC'}, id DESC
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

app.get('/products/:id', validate({ params: schemas.idParam }), (req, res) => {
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

  const existingReview = req.user
    ? db.prepare(`
        SELECT * FROM reviews
        WHERE product_id = ? AND user_id = ?
      `).get(product.id, req.user.id)
    : null;

  res.render('product', {
    product,
    reviews,
    existingReview
  });
});

app.post('/products/:id/reviews', requireAuth,
  validate({ params: schemas.idParam }),
  validate({ body: schemas.review }, {
    redirect: req => `/products/${req.params.id}`,
    message: 'Recensione non valida.'
  }),
  (req, res) => {
  const { rating, comment } = req.body;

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
  `).run(req.user.id, product.id, rating, comment);

  notice(req, 'Recensione salvata.');
  res.redirect(`/products/${product.id}`);
});

// --------------------------------------------------
// ORDINI E PAGAMENTI
// --------------------------------------------------

app.post('/orders', requireAuth, validate({ body: schemas.newOrder }, {
  redirect: '/',
  message: 'Quantità non valida.'
}), (req, res) => {
  const { product_id: productId, quantity } = req.body;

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
    req.user.id,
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
  `).all(req.user.id);

  res.render('orders', { orders });
});

app.get('/orders/:id', requireAuth, validate({ params: schemas.idParam }), (req, res) => {
  const order = db.prepare(`
    SELECT orders.*, products.name, products.image
    FROM orders
    JOIN products ON products.id = orders.product_id
    WHERE orders.id = ? AND orders.user_id = ?
  `).get(req.params.id, req.user.id);

  if (!order) return res.status(404).send('Ordine non trovato');

  res.render('order', { order });
});

app.post('/orders/:id/pay', requireAuth, validate({ params: schemas.idParam }), asyncHandler(async (req, res) => {
  const order = db.prepare(`
    SELECT orders.*, users.email
    FROM orders
    JOIN users ON users.id = orders.user_id
    WHERE orders.id = ? AND orders.user_id = ?
  `).get(req.params.id, req.user.id);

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
    // Il dettaglio resta nei log del server, all'utente un messaggio generico (V-13).
    console.error('Pagamento ordine', order.id, error);
    notice(req, 'Pagamento non riuscito. Riprova più tardi.');
  }

  res.redirect(`/orders/${order.id}`);
}));

app.post('/orders/:id/cancel', requireAuth, validate({ params: schemas.idParam }), (req, res) => {
  const result = db.prepare(`
    UPDATE orders
    SET status = 'cancelled'
    WHERE id = ? AND user_id = ? AND status = 'pending'
  `).run(req.params.id, req.user.id);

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
  ).get(req.user.id);

  res.render('profile', { profile });
});

app.post('/profile', requireAuth, upload.single('avatar'), validate({ body: schemas.profile }, {
  redirect: '/profile',
  message: 'Bio o URL non validi.'
}), asyncHandler(async (req, res) => {
  try {
    const { bio, avatar_url: imageUrl } = req.body;

    let avatar = db.prepare(
      'SELECT avatar FROM users WHERE id = ?'
    ).get(req.user.id).avatar;

    if (req.file) {
      avatar = `/uploads/${req.file.filename}`;
    } else if (imageUrl) {
      avatar = await downloadRemoteImage(imageUrl);
    }

    db.prepare(`
      UPDATE users SET bio = ?, avatar = ?
      WHERE id = ?
    `).run(bio, avatar, req.user.id);

    notice(req, 'Profilo aggiornato.');
  } catch (error) {
    // Nessun dettaglio di rete/DNS all'utente: evita l'oracolo sulla rete interna (V-13).
    console.error('Import immagine profilo', error.message);
    notice(req, 'Impossibile importare l\'immagine dall\'URL indicato.');
  }

  res.redirect('/profile');
}));

app.get('/users/:id', validate({ params: schemas.idParam }), (req, res) => {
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

// Ciclo di vita dei token API (V-08): durata breve, revoca esplicita e numero
// massimo di token attivi per utente (i più vecchi vengono revocati).
const API_TOKEN_TTL = 24 * 60 * 60;
const MAX_API_TOKENS = 5;

// Middleware autenticazione Bearer
function requireApiAuth(req, res, next) {
  const authorization = req.headers.authorization || '';
  const match = authorization.match(/^Bearer ([a-f0-9]{64})$/);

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
  req.apiTokenHash = tokenHash;
  next();
}

// LOGIN API
app.post('/api/login', authLimiter, validate({ body: schemas.login }), asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const user = await authenticate(email, password);

  if (!user) {
    return res.status(401).json({ error: LOGIN_FAILED });
  }

  const token = createToken();
  const now = Math.floor(Date.now() / 1000);

  db.transaction(() => {
    // Pulizia dei token scaduti dell'utente.
    db.prepare('DELETE FROM api_tokens WHERE user_id = ? AND expires_at <= ?')
      .run(user.id, now);

    db.prepare(`
      INSERT INTO api_tokens (user_id, token_hash, expires_at)
      VALUES (?, ?, ?)
    `).run(user.id, hashToken(token), now + API_TOKEN_TTL);

    // Restano attivi solo gli ultimi MAX_API_TOKENS token emessi.
    db.prepare(`
      DELETE FROM api_tokens
      WHERE user_id = ? AND id NOT IN (
        SELECT id FROM api_tokens WHERE user_id = ?
        ORDER BY id DESC LIMIT ?
      )
    `).run(user.id, user.id, MAX_API_TOKENS);
  })();

  res.json({
    token,
    token_type: 'Bearer',
    expires_in: API_TOKEN_TTL,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role
    }
  });
}));

// LOGOUT API: revoca il token usato nella richiesta.
app.post('/api/logout', requireApiAuth, (req, res) => {
  db.prepare('DELETE FROM api_tokens WHERE token_hash = ?').run(req.apiTokenHash);
  res.status(204).end();
});

// LOGOUT API da tutti i dispositivi: revoca tutti i token dell'utente.
app.post('/api/logout-all', requireApiAuth, (req, res) => {
  db.prepare('DELETE FROM api_tokens WHERE user_id = ?').run(req.apiUser.id);
  res.status(204).end();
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
app.get('/api/products/:id', validate({ params: schemas.idParam }), (req, res) => {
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
app.get('/api/orders/:id', requireApiAuth, validate({ params: schemas.idParam }), (req, res) => {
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
app.get('/api/users/:id', validate({ params: schemas.idParam }), (req, res) => {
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
// Lo schema strictObject sostituisce i controlli manuali: accetta solo
// bio e avatar_url, con tipo stringa e lunghezza massima (anti mass-assignment).
app.put('/api/profile', requireApiAuth, validate({ body: schemas.apiProfile }), asyncHandler(async (req, res) => {
  const current = db.prepare(
    'SELECT bio, avatar FROM users WHERE id = ?'
  ).get(req.apiUser.id);

  const bio = req.body.bio ?? current.bio;
  const imageUrl = req.body.avatar_url;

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
    console.error('Import immagine profilo (API)', error.message);
    res.status(400).json({
      error: 'Impossibile importare l\'immagine dall\'URL indicato'
    });
  }
}));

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

app.get('/admin/products/:id/edit', requireAdmin, validate({ params: schemas.idParam }), (req, res) => {
  const product = db.prepare(
    'SELECT * FROM products WHERE id = ?'
  ).get(req.params.id);

  if (!product) return res.status(404).send('Prodotto non trovato');

  res.render('admin/product-form', { product });
});

app.post('/admin/products', requireAdmin, upload.single('image'), validate({ body: schemas.product }, {
  // Redirect costruito solo da un id numerico validato, mai dall'input grezzo.
  redirect: req => (/^[1-9][0-9]{0,9}$/.test(req.body.id || '')
    ? `/admin/products/${req.body.id}/edit`
    : '/admin/products/new'),
  message: 'Dati prodotto non validi.'
}), (req, res) => {
  const {
    name, description, image_url,
    price: amount, stock: quantity
  } = req.body;
  const id = req.body.id || null;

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
    `).run(name, description, amount, quantity, image, id);
  } else {
    db.prepare(`
      INSERT INTO products (name, description, price, stock, image)
      VALUES (?, ?, ?, ?, ?)
    `).run(name, description, amount, quantity, image);
  }

  notice(req, 'Prodotto salvato.');
  res.redirect('/admin');
});

app.post('/admin/products/:id/delete', requireAdmin, validate({ params: schemas.idParam }), (req, res) => {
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
app.get('/admin/users', requireAdmin, validate({ query: schemas.adminUsersQuery }, {
  redirect: '/admin/users',
  message: 'Ricerca non valida.'
}), (req, res) => {
  const { q: search } = req.query;

  const users = db.prepare(`
    SELECT id, username, email, role, created_at
    FROM users
    WHERE username LIKE ? OR email LIKE ?
    ORDER BY id DESC
  `).all(`%${search}%`, `%${search}%`);

  res.render('admin/users', { users, search });
});

app.post('/admin/users/:id/role', requireAdmin,
  validate({ params: schemas.idParam, body: schemas.role }), (req, res) => {
  const { role } = req.body;
  const { id } = req.params;

  if (id === req.user.id && role !== 'admin') {
    notice(req, 'Non puoi rimuovere il tuo ruolo admin.');
    return res.redirect('/admin/users');
  }

  const result = db.prepare(
    'UPDATE users SET role = ? WHERE id = ?'
  ).run(role, id);

  if (!result.changes) {
    return res.status(404).send('Utente non trovato');
  }

  // Nessun aggiornamento delle sessioni necessario: sia le sessioni web sia i
  // token API rileggono il ruolo dal database a ogni richiesta (V-04).
  // Il commento originale dell'IA ("aggiorna i ruoli delle sessioni API al
  // successivo login") descriveva un comportamento che il codice non aveva.
  notice(req, 'Ruolo aggiornato.');
  res.redirect('/admin/users');
});

// --------------------------------------------------
// PAGAMENTO MOCK
// --------------------------------------------------

// Confronto a tempo costante: il tempo di risposta non rivela quanti
// caratteri iniziali della chiave sono corretti (V-21).
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Il provider simulato è montato solo fuori dalla produzione (V-21).
if (config.payment.mockEnabled) app.post('/mock-payments/charges', (req, res) => {
  const auth = req.headers.authorization || '';
  const expected = `Bearer ${config.payment.apiKey}`;

  if (!safeEqual(auth, expected)) {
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

// Gestore centrale: unico punto in cui gli errori diventano risposte.
// Il dettaglio resta nei log; il client riceve solo messaggi generici (V-13).
app.use((err, req, res, next) => {
  const isClientError =
    err.name === 'ValidationError' ||
    err.type === 'entity.parse.failed' ||
    err.type === 'entity.too.large' ||
    err instanceof multer.MulterError ||
    err.message === 'Formato immagine non supportato';

  if (isClientError) {
    console.warn(`Richiesta rifiutata ${req.method} ${req.path}:`, err.message);
  } else {
    console.error(`Errore ${req.method} ${req.path}:`, err);
  }

  if (res.headersSent) {
    return next(err);
  }

  if (req.path.startsWith('/api/')) {
    return res.status(isClientError ? 400 : 500).json({
      error: isClientError ? 'Richiesta non valida' : 'Errore interno del server'
    });
  }

  if (isClientError && (err instanceof multer.MulterError || err.message === 'Formato immagine non supportato')) {
    notice(req, 'Immagine non valida: usa un file JPEG, PNG, WebP o GIF fino a 3 MB.');
    // Destinazione fissa, non il Referer controllato dal client (V-20).
    return res.redirect(req.path.startsWith('/admin') ? '/admin' : '/profile');
  }

  res.status(isClientError ? 400 : 500)
    .send(isClientError ? 'Richiesta non valida' : 'Errore interno del server');
});

// Si accettano richieste solo dopo che il database è pronto (seed asincrono).
db.ready.then(() => {
  app.listen(PORT, () => {
    console.log(`ShopLab avviato su http://localhost:${PORT}`);
  });
});
