'use strict';

/**
 * Validazione degli input con approccio allow-list (V-01, V-17).
 *
 * Ogni endpoint dichiara uno schema per body, params e query: sono accettati
 * solo i campi previsti, con il tipo, la lunghezza e il set di caratteri attesi.
 * Qualunque altro input (oggetti al posto di stringhe, array, campi extra)
 * viene rifiutato prima di arrivare alla logica applicativa.
 */

const fs = require('fs');
const { z } = require('zod');

// --------------------------------------------------
// Tipi di base
// --------------------------------------------------

const id = z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number);

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());

const username = z.string().trim().regex(/^[A-Za-z0-9_.-]{3,30}$/);

// La robustezza della password è gestita in lib/passwords.js:
// qui si controlla solo che sia una stringa di lunghezza ragionevole.
const passwordInput = z.string().min(1).max(256);

const resetToken = z.string().regex(/^[a-f0-9]{64}$/);

const httpUrl = z.string().trim().max(2048).refine(value => {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) &&
      !url.username && !url.password;
  } catch {
    return false;
  }
});

const optionalUrl = z.union([z.literal(''), httpUrl]).default('');

const freeText = max => z.string().trim().max(max);

const intRange = (min, max) =>
  z.string().regex(/^[0-9]{1,9}$/).transform(Number)
    .pipe(z.number().int().min(min).max(max));

const priceString = z.string().trim().regex(/^[0-9]{1,7}(\.[0-9]{1,2})?$/)
  .transform(Number);

// --------------------------------------------------
// Schemi per endpoint
// --------------------------------------------------

const schemas = {
  idParam: z.strictObject({ id }),

  register: z.strictObject({
    username,
    email,
    password: passwordInput
  }),

  login: z.strictObject({
    email,
    password: passwordInput
  }),

  forgotPassword: z.strictObject({ email }),

  resetQuery: z.strictObject({ token: resetToken }),

  resetBody: z.strictObject({
    token: resetToken,
    password: passwordInput
  }),

  catalogQuery: z.strictObject({
    q: freeText(100).default(''),
    sort: z.enum(['name', 'price', 'date']).default('date'),
    order: z.enum(['asc', 'desc']).default('desc')
  }),

  review: z.strictObject({
    rating: intRange(1, 5),
    comment: freeText(1000).min(1)
  }),

  newOrder: z.strictObject({
    product_id: id,
    quantity: intRange(1, 99)
  }),

  profile: z.strictObject({
    bio: freeText(1000).default(''),
    avatar_url: optionalUrl
  }),

  apiProfile: z.strictObject({
    bio: freeText(1000).optional(),
    avatar_url: z.union([z.literal(''), httpUrl]).optional()
  }).refine(body => Object.keys(body).length > 0),

  product: z.strictObject({
    id: z.union([z.literal(''), id]).optional(),
    name: freeText(120).min(1),
    description: freeText(5000).min(1),
    price: priceString,
    stock: intRange(0, 100000),
    image_url: optionalUrl
  }),

  adminUsersQuery: z.strictObject({
    q: freeText(100).default('')
  }),

  role: z.strictObject({
    role: z.enum(['user', 'admin'])
  }),

  empty: z.strictObject({})
};

// --------------------------------------------------
// Middleware
// --------------------------------------------------

class ValidationError extends Error {
  constructor(issues) {
    super('Richiesta non valida');
    this.name = 'ValidationError';
    this.status = 400;
    this.issues = issues;
  }
}

/**
 * Valida e sostituisce req.body / req.params / req.query con i dati ripuliti.
 * options.redirect: per le pagine web, dove reindirizzare (stringa o funzione)
 * options.message: messaggio generico da mostrare all'utente
 */
function validate(parts, options = {}) {
  return (req, res, next) => {
    for (const [source, schema] of Object.entries(parts)) {
      const result = schema.safeParse(req[source] ?? {});

      if (!result.success) {
        if (req.file) {
          fs.unlink(req.file.path, () => {});
        }

        if (options.redirect) {
          req.session.message = options.message || 'Controlla i dati inseriti.';
          const target = typeof options.redirect === 'function'
            ? options.redirect(req)
            : options.redirect;
          return res.redirect(target);
        }

        return next(new ValidationError(result.error.issues));
      }

      req[source] = result.data;
    }

    next();
  };
}

/**
 * Express 4 non intercetta le Promise rifiutate: un'eccezione in un handler
 * async diventa una unhandledRejection che termina il processo (V-01).
 * Il wrapper inoltra l'errore al gestore centrale.
 */
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

module.exports = { schemas, validate, asyncHandler, ValidationError };
