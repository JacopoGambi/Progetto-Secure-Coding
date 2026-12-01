# THREAT_MODEL — ShopLab

Analisi delle minacce e delle vulnerabilità della **baseline insicura** di ShopLab, generata da ChatGPT.

| | |
|---|---|
| **Oggetto** | tag `v1-insecure` (commit `2da90be`) — cartella `app/` |
| **Metodologia** | DFD con trust boundary → STRIDE per componente → code review manuale + PoC dinamici → mappatura OWASP Top 10:2025 e CWE → valutazione CVSS v3.1 |
| **Strumenti** | lettura del codice, `curl`, script Node (`fetch`), Semgrep (SAST), Gitleaks (secret scanning), `npm audit` e `npm view` (SCA), vedi §9 |
| **Evidenze** | `poc/run_poc.sh` → `docs/evidence/poc_results.txt`, `docs/evidence/controlli_verificati.txt`, `docs/evidence/npm_audit_v1.json`, `docs/evidence/poc_dos_crash.log` |

> I numeri di riga si riferiscono ai file di `app/` nella versione `v1-insecure`.

---

## 1. Descrizione del sistema

ShopLab è un e-commerce monolitico **Node.js + Express 4**, con viste **EJS** renderizzate lato server, database
**SQLite** (`better-sqlite3`), sessioni persistite su SQLite (`connect-sqlite3`) e upload gestiti da **multer**.

Funzionalità: registrazione e login, ruoli `user`/`admin`, catalogo con ricerca e ordinamento, recensioni in
Markdown, ordini con pagamento tramite provider esterno (mockato), profilo con bio Markdown e immagine
(upload o download da URL), reset password, pannello admin (prodotti, utenti, ruoli, ordini), API REST
`/api/*` per app mobile con token Bearer.

### 1.1 Asset da proteggere

| ID | Asset | Proprietà | Dove risiede |
|---|---|---|---|
| AS1 | Credenziali utente (hash password) | C, I | `users.password` |
| AS2 | Sessioni web | C, I | cookie `connect.sid`, `data/sessions.sqlite` |
| AS3 | Token API e token di reset | C, I | `api_tokens`, `password_resets` (hash SHA-256), console del server |
| AS4 | Privilegi amministrativi | I | `users.role`, `req.session.user.role` |
| AS5 | Dati personali (email, bio, avatar, ordini) | C, I | `users`, `orders` |
| AS6 | Integrità economica (ordini, pagamenti, magazzino) | I | `orders`, `products.stock`, provider di pagamento |
| AS7 | Segreti applicativi (session secret, API key pagamenti) | C | `.env` / fallback nel codice |
| AS8 | Disponibilità del servizio | A | processo Node unico |
| AS9 | Rete interna del server | C | raggiungibile dal processo Node (SSRF) |

### 1.2 Attori e attaccanti

| ID | Attore | Capacità |
|---|---|---|
| T1 | Attaccante anonimo da Internet | richieste HTTP arbitrarie verso qualunque endpoint pubblico |
| T2 | Utente registrato malevolo | sessione web o token API validi, input arbitrari negli endpoint autenticati |
| T3 | Ex-amministratore / utente declassato | sessione ottenuta quando aveva privilegi maggiori |
| T4 | Attaccante con un token/cookie rubato | riuso di una credenziale di sessione sottratta |
| T5 | Attaccante che controlla un DNS/host esterno | può far rispondere un dominio con IP arbitrari (DNS rebinding) |

---

## 2. Data Flow Diagram e trust boundary

```mermaid
flowchart LR
    subgraph INTERNET["Zona non fidata — Internet"]
        U["Utente / Attaccante<br/>(browser)"]
        MOB["App mobile<br/>(Bearer token)"]
        ADM["Amministratore<br/>(browser)"]
    end

    subgraph SERVER["Zona applicativa — processo Node.js"]
        WEB["Route web EJS<br/>/login /register /orders /profile ..."]
        API["API REST<br/>/api/*"]
        ADMR["Route admin<br/>/admin/*"]
        AUTH["Autenticazione<br/>sessioni + token + reset"]
        IMG["Import immagini<br/>downloadRemoteImage()"]
        MOCK["Mock pagamenti<br/>/mock-payments/charges"]
    end

    subgraph DATA["Zona dati — file system del server"]
        DB[("shoplab.db<br/>users, orders, tokens")]
        SES[("sessions.sqlite")]
        UPL[["public/uploads<br/>(servita staticamente)"]]
        LOG[["console / log"]]
    end

    subgraph EXT["Servizi esterni"]
        HOST["Host immagini<br/>(URL scelto dall'utente)"]
        PAY["Provider di pagamento"]
    end

    U -- "HTTP form / cookie" --> WEB
    MOB -- "JSON + Bearer" --> API
    ADM -- "HTTP + cookie admin" --> ADMR
    WEB --> AUTH
    API --> AUTH
    ADMR --> AUTH
    AUTH --> DB
    AUTH --> SES
    AUTH -- "link di reset" --> LOG
    WEB --> DB
    API --> DB
    ADMR --> DB
    WEB -- "upload multer" --> UPL
    ADMR -- "upload multer" --> UPL
    WEB --> IMG
    API --> IMG
    IMG -- "GET verso URL utente" --> HOST
    IMG --> UPL
    WEB -- "charge + API key" --> PAY
    WEB -. "in sviluppo" .-> MOCK
    UPL -- "file statici" --> U
```

| Trust boundary | Attraversato da | Controllo atteso |
|---|---|---|
| **TB1** Internet → processo Node | tutte le richieste HTTP | validazione input, autenticazione, rate limiting, gestione errori |
| **TB2** Utente → privilegi admin | route `/admin/*` | autorizzazione verticale ricalcolata a ogni richiesta |
| **TB3** Utente A → risorse dell'utente B | `/orders/:id`, `/api/orders/:id`, `/profile` | controllo di proprietà (anti-IDOR) |
| **TB4** Processo Node → rete (uscita) | `downloadRemoteImage`, `payment.charge` | allow-list di destinazioni, anti-SSRF |
| **TB5** Processo Node → file system | upload, DB, log | validazione del contenuto, nessun segreto nei log |

---

## 3. Superficie d'attacco

| Endpoint | Auth | Input controllati dall'utente | Riga |
|---|---|---|---|
| `POST /register` | — | `username`, `email`, `password` | 386 |
| `POST /login` | — | `email`, `password` | 432 |
| `POST /forgot-password` | — | `email` | 473 |
| `GET/POST /reset-password` | token | `token`, `password` | 511, 532 |
| `GET /` | — | `q`, `sort`, `order` | 596 |
| `GET /products/:id` | — | `id` | 633 |
| `POST /products/:id/reviews` | sessione | `rating`, `comment` (Markdown) | 664 |
| `POST /orders`, `GET /orders[/:id]` | sessione | `product_id`, `quantity`, `id` | 705–752 |
| `POST /orders/:id/pay`, `/cancel` | sessione | `id` | 765, 828 |
| `POST /profile` | sessione | `bio`, file `avatar`, `avatar_url` | 856 |
| `GET /users/:id` | — | `id` | 889 |
| `POST /api/login` | — | JSON `email`, `password` | 937 |
| `GET /api/products[/:id]`, `/api/users/:id` | — | `id` | 974–1041 |
| `GET /api/orders[/:id]` | Bearer | `id` | 1010, 1023 |
| `PUT /api/profile` | Bearer | JSON `bio`, `avatar_url` | 1057 |
| `/admin/*` | sessione admin | dati prodotto, file `image`, `q`, `role` | 1123–1245 |
| `POST /mock-payments/charges` | API key | JSON di pagamento | 1275 |
| `GET /uploads/*` | — | — (file serviti da `express.static`) | 43 |

---

## 4. Analisi STRIDE

| Componente | S — Spoofing | T — Tampering | R — Repudiation | I — Info disclosure | D — Denial of service | E — Elevation of privilege |
|---|---|---|---|---|---|---|
| **Autenticazione web/API** | brute force senza limiti (V-03); credenziali di default (V-02) | — | nessun log dei login falliti (V-19) | enumerazione utenti per timing/messaggi (V-06) | crash con un solo input di tipo errato (V-01) | — |
| **Sessioni e token** | riuso di sessioni rubate dopo il reset (V-05); token API validi 30 giorni e non revocabili (V-08) | session secret di default (V-09) | — | cookie senza `Secure` fuori da produzione (V-18) | — | ruolo memorizzato in sessione e mai ricontrollato (V-04) |
| **Reset password** | — | — | token stampati in console (V-19) | — | flooding di token senza limiti (V-07) | — |
| **Ordini e pagamenti** | — | doppio addebito per race condition (V-14) | nessuna traccia degli addebiti scartati (V-19) | errore del provider mostrato all'utente (V-13) | — | IDOR **non presente** (verificato) |
| **Upload e immagini** | — | contenuto non verificato (V-11) | — | oracolo di rete negli errori (V-13) | — | SSRF verso la rete interna (V-12) |
| **Pannello admin** | — | — | cambi di ruolo non tracciati (V-19) | — | — | accesso mantenuto dopo il declassamento (V-04) |
| **Configurazione HTTP** | — | assenza di token CSRF (V-10) | — | `X-Powered-By`, nessuna CSP (V-10) | — | — |
| **Dipendenze** | — | — | — | — | CVE di DoS in multer 1.x (V-15) | — |

---

## 5. Controlli già presenti (verificati)

L'analisi critica riguarda anche ciò che l'IA ha fatto **bene**. I controlli seguenti sono stati verificati
dinamicamente (`docs/evidence/controlli_verificati.txt`) e restano nella versione sicura, eventualmente rafforzati.

| Controllo | Implementazione | Verifica |
|---|---|---|
| Hash delle password | `bcrypt` cost 12 alla registrazione (cost 10 nel seed) | da codice |
| Query parametrizzate | `better-sqlite3` con `?` in tutte le query | `q=' OR 1=1--` → nessun risultato |
| `ORDER BY` sicuro | allow-list `allowedSort` + direzione binaria | `sort=(SELECT password FROM users)` ignorato |
| Output encoding | EJS `<%= %>` ovunque, `<%- %>` solo su HTML sanificato | da codice |
| Sanificazione Markdown | `marked` + `sanitize-html`, schemi `http/https/mailto` | `javascript:`, `onerror`, `<svg onload>` rimossi |
| Anti-IDOR | `WHERE id = ? AND user_id = ?` su web e API | ordine di un altro utente → `404` |
| Autorizzazione verticale | `requireAdmin` lato server | utente → `/admin` = `403` |
| Anti mass-assignment | allow-list dei campi in `PUT /api/profile` | `{"role":"admin"}` → `400` |
| Session fixation | `req.session.regenerate()` al login | da codice |
| Token robusti | `crypto.randomBytes(32)`, salvati come hash SHA-256 con scadenza | da codice |
| Mitigazione SSRF di base | blocco di IP non-unicast, redirect validati, limite dimensione, magic byte | `127.0.0.1`, `10.0.0.1` bloccati |

---

## 6. Registro delle vulnerabilità

Severità secondo **CVSS v3.1** (base score). Dove il CVSS non rappresenta bene il rischio (problemi di
difesa in profondità o di processo), la severità è qualitativa.

| ID | Vulnerabilità | OWASP 2025 | CWE | CVSS | Sev. | PoC |
|---|---|---|---|---|---|---|
| V-01 | DoS da type confusion: eccezione non gestita in handler `async` | A10 | 248, 1287, 20 | 7.5 | 🔴 Alta | 01, 02, 03, 17 |
| V-02 | Credenziali di default note (admin e utenti demo) | A07 | 1392, 798 | 9.1 | 🔴 Critica | 10 |
| V-03 | Nessuna protezione contro il brute force | A07 | 307 | 7.4 | 🔴 Alta | 04 |
| V-04 | Privilegio "stantio": ruolo letto dalla sessione | A01 | 863, 613 | 6.8 | 🟠 Media | 07 |
| V-05 | Sessioni web non invalidate dopo il reset della password | A07 | 613 | 6.5 | 🟠 Media | 08 |
| V-06 | User enumeration (timing e messaggio di registrazione) | A07 | 204, 208 | 5.3 | 🟠 Media | 05, 06 |
| V-07 | `/forgot-password` senza rate limit | A07 | 770 | 5.3 | 🟠 Media | 15 |
| V-08 | Token API: 30 giorni, nessuna revoca, numero illimitato | A07 | 613 | 4.8 | 🟠 Media | 09 |
| V-09 | Segreti hardcoded come fallback (session secret, API key) | A04 | 798, 321 | 4.8 | 🟠 Media | 10 |
| V-10 | Header di sicurezza assenti, fingerprinting, nessun token CSRF | A02 | 693, 1021, 352, 200 | 4.2 | 🟠 Media | 11 |
| V-11 | Upload: fiducia nel MIME dichiarato, contenuto non verificato | A06 | 434, 345 | 4.3 | 🟠 Media | 12 |
| V-12 | SSRF residua via DNS rebinding (TOCTOU) | A01 | 918, 367 | 3.5 | 🟢 Bassa | 14 (analisi) |
| V-13 | Messaggi d'errore con dettagli interni (oracolo di rete) | A10 | 209 | 4.3 | 🟠 Media | 13 |
| V-14 | Race condition nel pagamento: doppio addebito | A06 | 362 | 3.1 | 🟠 Media* | 16 |
| V-15 | Dipendenze vulnerabili o deprecate | A03 | 1395, 1104 | — | 🟠 Media | `npm audit` |
| V-16 | Policy password debole e troncamento bcrypt a 72 byte | A07 | 521 | — | 🟢 Bassa | da codice |
| V-17 | Validazione input non basata su allow-list | A05 | 20 | — | 🟠 Media | causa di V-01 |
| V-18 | Configurazione del cookie di sessione debole | A07 | 614, 613 | — | 🟢 Bassa | 11 |
| V-19 | Logging e alerting di sicurezza assenti; token nei log | A09 | 778, 532 | — | 🟢 Bassa | 15 |
| V-20 | Open redirect tramite `Referer` nel gestore errori | A01 | 601 | — | ⚪ Info | da codice |
| V-21 | Mock di pagamento esposto, confronto API key non a tempo costante | A02 | 489, 208 | — | ⚪ Info | 10 |

\* V-14 ha un CVSS basso ma un impatto economico diretto, perciò è classificata Media.

---

## 7. Dettaglio delle vulnerabilità

### V-01 — DoS da type confusion (eccezione non gestita)

- **Dove:** `app.js:386-388` (`/register`), `432-441` (`/login`), `532-534` (`/reset-password`), `937-945` (`/api/login`).
- **Descrizione:** il codice presume che i campi siano stringhe. `express.urlencoded({ extended: true })`
  trasforma `password[a]=1` in un oggetto e `express.json()` accetta `{"email": 1}`. Chiamare `.trim()` su un
  numero, o passare un oggetto a `bcrypt.compare`/`bcrypt.hash`, lancia un'eccezione **dentro un handler
  `async`**. Express 4 non intercetta le Promise rifiutate, e Node 22 termina il processo per
  `unhandledRejection`.
  ```js
  app.post('/api/login', async (req, res) => {
    const email = (req.body.email || '').trim().toLowerCase();   // email = 1 → TypeError
  ```
- **Origine:** il difetto è presente già in `v0` (`/login`, `/register`, verificato rieseguendo il test su
  quella versione). La seconda iterazione lo replica nei nuovi endpoint `/api/login` e `/reset-password`.
- **Osservazione:** negli handler sincroni (es. `/products/:id/reviews`) lo stesso errore viene catturato da
  Express e produce solo un `500`. È il passaggio ad `async`, introdotto dall'IA, che trasforma un bug in un crash.
- **Requisiti dell'attaccante:** nessuno, basta **una** richiesta anonima.
- **Impatto:** l'intero servizio va giù per tutti gli utenti, e la richiesta si può ripetere all'infinito.
  `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H` = **7.5**.
- **Mitigazione prevista:** validazione per schema con controllo dei tipi (allow-list) su ogni input; wrapper
  per gli handler `async` che inoltri gli errori al gestore centrale; gestore centrale che risponde in modo
  generico senza far terminare il processo.

### V-02 — Credenziali di default note

- **Dove:** `database.js:111` (`ADMIN_PASSWORD || 'Admin123!'`), `120`, `127` (`User123!`), `.env.example`.
- **Descrizione:** al primo avvio vengono creati un admin e due utenti con password fisse, pubblicate nel
  README e nella risposta dell'IA. Anche `.env.example`, che le istruzioni dicono di copiare così com'è,
  contiene `ADMIN_PASSWORD=Admin123!`.
- **Impatto:** un'installazione fatta seguendo le istruzioni espone un **account admin con password nota**.
  `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N` = **9.1**.
- **Mitigazione prevista:** nessuna password di default; seed degli utenti demo solo in sviluppo; admin creato
  solo se `ADMIN_PASSWORD` è impostata e robusta, altrimenti l'avvio fallisce.

### V-03 — Nessuna protezione contro il brute force

- **Dove:** `/login` (432), `/api/login` (937).
- **Descrizione:** non c'è rate limiting né blocco dell'account. Il PoC esegue 40 tentativi consecutivi senza
  ricevere né un `429` né un blocco.
- **Impatto:** attacchi a dizionario e credential stuffing, aggravati dalla policy password debole (V-16).
  `CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N` = **7.4**.
- **Mitigazione prevista:** rate limiting per IP e per account; blocco temporaneo progressivo dopo N
  fallimenti; risposta `429` uniforme.

### V-04 — Privilegio "stantio" in sessione

- **Dove:** `app.js:454` (il ruolo viene copiato nella sessione al login), `119` (`requireAdmin` legge
  `req.session.user.role`), `1245` (il cambio di ruolo non tocca le sessioni attive).
- **Descrizione:** l'autorizzazione si basa su un valore in cache e non sul database. Un admin declassato
  resta admin finché la sessione non scade, cioè fino a 7 giorni (V-18).
- **Impatto:** violazione dell'autorizzazione verticale.
  `CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:H/I:H/A:N` = **6.8**.
- **Commento sull'IA:** in quel punto il codice ha il commento "Aggiorna i ruoli delle sessioni API al
  successivo login", che è fuorviante: le API leggono già il ruolo dal database, mentre il problema riguarda
  le sessioni web, che il commento non nomina.
- **Mitigazione prevista:** ricaricare utente e ruolo dal database a ogni richiesta autenticata; invalidare
  le sessioni dell'utente quando cambia il ruolo.

### V-05 — Sessioni non invalidate dopo il reset della password

- **Dove:** `app.js:569-579`: dopo il reset vengono cancellati i token API ma **non** le sessioni web.
- **Impatto:** chi ha rubato un cookie di sessione mantiene l'accesso anche dopo che la vittima ha cambiato
  la password, cioè proprio la contromisura che la vittima applica.
  `CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:L/A:N` = **6.5**.
- **Mitigazione prevista:** contatore `session_version` sull'utente, verificato a ogni richiesta e
  incrementato a ogni reset o cambio password.

### V-06 — User enumeration

- **Dove:** `/login` e `/api/login`: `bcrypt.compare` viene eseguito solo se l'email esiste. `/register`
  (riga 423) risponde "Username o email già utilizzati".
- **Prova:** circa 81 ms per un'email esistente contro circa 23 ms per una inesistente (media su 15 richieste).
- **Impatto:** l'attaccante ottiene la lista degli account validi, utile per brute force e phishing mirato.
  `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N` = **5.3**.
- **Mitigazione prevista:** `bcrypt.compare` su un hash fittizio quando l'utente non esiste, in modo che il
  tempo sia costante; registrazione con risposta indistinguibile.

### V-07 — `/forgot-password` senza rate limit

- **Dove:** `app.js:473-502`.
- **Prova:** 20 richieste producono 20 token di reset validi.
- **Impatto:** flooding di email (quando ci sarà un servizio di invio vero), crescita incontrollata della
  tabella `password_resets`, abuso del servizio.
  `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L` = **5.3**.
- **Mitigazione prevista:** rate limit per IP e per email, cooldown tra le richieste.

### V-08 — Token API a lunga durata e non revocabili

- **Dove:** `app.js:937-968`: `expires_in` di 30 giorni, nessun endpoint `/api/logout`, nessun limite al
  numero di token per utente.
- **Impatto:** un token rubato resta valido per un mese e l'utente non ha modo di revocarlo.
  `CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:L/A:N` = **4.8**.
- **Mitigazione prevista:** durata ridotta, endpoint di revoca, limite al numero di token attivi.

### V-09 — Segreti hardcoded come fallback

- **Dove:** `app.js:50` (`SESSION_SECRET || 'shoplab-development-secret'`), `payment.js:4` e `app.js:1278`
  (`PAYMENT_API_KEY || 'shoplab-development-key'`).
- **Descrizione:** se la variabile d'ambiente manca, l'app parte comunque con un segreto pubblico. Il controllo
  "fail-fast" c'è solo se `NODE_ENV === 'production'`, e `.env.example` imposta `development`.
- **Regressione introdotta dall'IA:** in `v0` l'avvio in produzione veniva bloccato anche se `SESSION_SECRET`
  conteneva ancora il segnaposto `change-this-to-a-long-random-secret` di `.env.example`. Nella seconda
  iterazione ChatGPT ha riscritto il controllo lasciando solo `!process.env.SESSION_SECRET`, quindi ora in
  produzione viene accettato anche il segnaposto pubblico copiato da `.env.example`.
- **Impatto:** firma dei cookie con chiave nota; API key del provider nota.
  `CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:L/A:N` = **4.8**.
- **Mitigazione prevista:** nessun fallback; avvio negato se i segreti mancano o sono deboli; `.env.example`
  con soli segnaposto.

### V-10 — Header di sicurezza assenti, fingerprinting, nessun token CSRF

- **Prova:** mancano `Content-Security-Policy`, `X-Frame-Options`, `Strict-Transport-Security` e
  `X-Content-Type-Options`; è presente `X-Powered-By: Express`.
- **CSRF:** nessun form POST ha un token. Il cookie `SameSite=Lax` blocca le POST cross-site nei browser
  moderni, quindi oggi il rischio è contenuto, ma la protezione dipende interamente dal browser.
- **Impatto:** nessuna difesa in profondità contro XSS, clickjacking e downgrade a HTTP.
  `CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:L/A:N` = **4.2**.
- **Mitigazione prevista:** `helmet` con una CSP restrittiva, `frame-ancestors 'none'`, HSTS e `nosniff`;
  `x-powered-by` disabilitato; token CSRF (synchronizer token pattern) su tutti i form.

### V-11 — Upload senza verifica del contenuto

- **Dove:** `app.js:337-374` (multer `fileFilter` basato su `file.mimetype`).
- **Descrizione:** `file.mimetype` è il `Content-Type` dichiarato dal client. Un file di testo inviato come
  `image/png` viene salvato e servito pubblicamente da `/uploads`.
- **Evoluzione:** nella versione `v0` l'estensione originale veniva mantenuta, e un file `.html` veniva servito
  come `text/html`, con **stored XSS** sullo stesso origin. Nella seconda iterazione l'IA ha ricavato
  l'estensione dal MIME, chiudendo quel vettore, ma il contenuto continua a non essere verificato.
  Paradossalmente, la stessa iterazione verifica i magic byte per le immagini **scaricate da URL** ma non per
  quelle **caricate dall'utente**.
- **Impatto:** hosting di contenuti arbitrari sul dominio dell'app, base per attacchi di tipo polyglot.
  `CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:L/A:N` = **4.3**.
- **Mitigazione prevista:** verifica dei magic byte sul file reale, ricodifica dell'immagine, salvataggio
  fuori dalla webroot, `nosniff`.

### V-12 — SSRF residua via DNS rebinding

- **Dove:** `validateRemoteUrl()` (`app.js:157`) risolve l'host con `dns.lookup` (183), mentre `fetch()` (216)
  **risolve di nuovo** il nome in modo indipendente.
- **Descrizione:** è un TOCTOU. Un dominio controllato dall'attaccante con TTL 0 può rispondere con un IP
  pubblico alla validazione e con `127.0.0.1` alla connessione vera e propria (servizi come `rbndr.us`
  alternano due IP).
- **Limiti:** l'SSRF è *blind*, perché la risposta viene accettata solo se `Content-Type` e magic byte
  corrispondono a un'immagine. Serve comunque a scansionare servizi interni e a inviare loro GET arbitrarie.
  Non è stata eseguita una PoC live, perché richiede un DNS sotto controllo dell'attaccante.
- `CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:C/C:L/I:N/A:N` = **3.5**.
- **Mitigazione prevista:** risolvere una sola volta e connettersi all'IP già validato (lookup personalizzato
  nell'agent HTTP); limitare a 80/443; disabilitare i redirect o rivalidare a ogni hop sullo stesso IP.

### V-13 — Messaggi d'errore con dettagli interni

- **Dove:** `app.js:883` (`'Errore immagine: ' + error.message`), `822` (`'Pagamento non riuscito: ' + error.message`),
  e la risposta d'errore di `PUT /api/profile`.
- **Prova:** con un IP interno il messaggio è "Indirizzo di rete non consentito", con un host inesistente è
  `getaddrinfo ENOTFOUND nonexistent.invalid`. Questo è un oracolo per mappare la rete e la risoluzione DNS
  del server.
- `CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:N/A:N` = **4.3**.
- **Mitigazione prevista:** messaggi generici per l'utente e dettagli solo nei log del server.

### V-14 — Race condition nel pagamento

- **Dove:** `app.js:765-781`: lo stato `pending` viene controllato, poi viene chiamato `payment.charge()`, e
  **solo dopo** parte la transazione che aggiorna l'ordine.
- **Prova:** con 10 richieste concorrenti sullo stesso ordine, il provider riceve **10 addebiti**, 1 ordine
  viene pagato e 9 addebiti restano orfani.
- **Commento sull'IA:** ChatGPT cita da solo la "gestione idempotente" tra le migliorie consigliate, senza
  implementarla.
- `CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:L/A:N` = **3.1**, impatto economico diretto.
- **Mitigazione prevista:** passaggio atomico `pending → processing`
  (`UPDATE … WHERE status = 'pending'` con controllo di `changes`) **prima** dell'addebito; chiave di
  idempotenza verso il provider.

### V-15 — Dipendenze vulnerabili o deprecate

- **`npm audit`:** 7 vulnerabilità (1 critical, 4 high, 2 low), tutte nella catena
  `connect-sqlite3 → sqlite3 → node-gyp → tar / make-fetch-happen`. Sono strumenti usati in fase di build e
  installazione, quindi poco sfruttabili a runtime, ma rientrano nella supply chain.
- **`multer@1.4.5-lts.2`:** il registro npm lo marca *deprecated* ("Multer 1.x is impacted by a number of
  vulnerabilities, which have been patched in 2.x") ma **`npm audit` non lo segnala**. È un limite dei tool
  di SCA da tenere presente.
- **Mitigazione prevista:** `multer` 2.x; uno store di sessione basato su `better-sqlite3` per eliminare la
  catena nativa di `sqlite3`; verifica con `npm audit` e con le deprecazioni.

### V-16 — Policy password debole

- **Dove:** `app.js:389-395`: minimo 8 caratteri, nessun controllo contro password comuni, massimo 128
  caratteri, ma **bcrypt considera solo i primi 72 byte**.
- **Mitigazione prevista:** minimo 12 caratteri, blocco delle password più comuni, migrazione ad **Argon2id**
  (raccomandato da OWASP, senza il limite dei 72 byte), rehash trasparente degli hash bcrypt al login.

### V-17 — Validazione input non basata su allow-list

- `username` accetta qualunque carattere (spazi, Unicode, omoglifi, HTML), l'email è controllata da una regex
  permissiva, i parametri `:id` non sono validati come interi e nessun campo ha un controllo di tipo.
- È la **causa radice** di V-01. La traccia richiede esplicitamente un approccio allow-list.
- **Mitigazione prevista:** schemi di validazione dichiarativi (es. `zod`) per ogni endpoint, con tipi,
  lunghezze e set di caratteri ammessi.

### V-18 — Configurazione del cookie di sessione

- `secure` vale `true` solo in produzione (default `development`), la durata assoluta è di 7 giorni senza
  timeout di inattività, e il nome è quello di default `connect.sid` (fingerprinting).
- **Mitigazione prevista:** nome dedicato, `secure` attivo, timeout di inattività (es. 30 minuti) più durata
  assoluta ridotta.

### V-19 — Logging e alerting di sicurezza assenti

- Non vengono registrati login falliti, blocchi, cambi di ruolo, reset o errori di autorizzazione. Gli unici
  output sono `console.error` e i **token di reset stampati in chiaro** (righe 498-502). Sono previsti dal
  mock, ma vanno esclusi in produzione.
- **Mitigazione prevista:** log strutturato degli eventi di sicurezza, senza segreti né token.

### V-20 — Open redirect tramite `Referer`

- `app.js:1332`: `res.redirect(req.get('referer') || '/')`. Non è sfruttabile cross-site, perché le route
  interessate richiedono una sessione e il cookie è `SameSite=Lax`, ma resta un pattern da eliminare.
- **Mitigazione prevista:** redirect verso un path interno fisso.

### V-21 — Mock di pagamento esposto

- `/mock-payments/charges` è montato in ogni ambiente, e la API key viene confrontata con `!==`, che non è a
  tempo costante.
- **Mitigazione prevista:** montarlo solo in sviluppo; usare `crypto.timingSafeEqual`.

---

## 8. Piano di remediation

Ordine di intervento, una correzione per commit, dal rischio più alto:

| # | Intervento | Vulnerabilità |
|---|---|---|
| 1 | Validazione allow-list per schema + gestione centralizzata degli errori `async` | V-01, V-17, V-13, V-20 |
| 2 | Rimozione delle credenziali di default e dei segreti hardcoded, avvio fail-fast | V-02, V-09, V-21 |
| 3 | Rate limiting e blocco degli account (login, API, forgot-password) | V-03, V-07 |
| 4 | Login a tempo costante e registrazione senza enumerazione | V-06 |
| 5 | Password: Argon2id, policy più forte, rehash | V-16 |
| 6 | Autorizzazione basata sul database a ogni richiesta + `session_version` | V-04, V-05 |
| 7 | Token API: durata ridotta, revoca, limite | V-08 |
| 8 | Hardening del cookie di sessione | V-18 |
| 9 | Header di sicurezza (`helmet`) + token CSRF | V-10 |
| 10 | Upload: magic byte, ricodifica, `nosniff` | V-11 |
| 11 | SSRF: pinning dell'IP validato | V-12 |
| 12 | Pagamento atomico e idempotente | V-14 |
| 13 | Aggiornamento delle dipendenze | V-15 |
| 14 | Logging degli eventi di sicurezza | V-19 |

Ogni intervento sarà accompagnato da un test automatico che riproduce la PoC: fallisce sulla baseline e passa
sul codice corretto.

## 9. Confronto con gli strumenti automatici

Oltre alla review manuale, la baseline è stata analizzata con tre strumenti automatici, per misurare quanto
avrebbero rilevato da soli.

| Strumento | Tipo | Configurazione | Output |
|---|---|---|---|
| **Semgrep** 1.187.0 | SAST | `p/javascript`, `p/nodejs`, `p/expressjs`, `p/owasp-top-ten`, `p/secrets` (112 regole) + `p/security-audit`, `p/default`, `p/xss`, `p/sql-injection` (208 regole), `--metrics=off` | `evidence/sast/semgrep_v1*.json` |
| **Gitleaks** 8.30.1 | Secret scanning | `gitleaks git` (intera storia, 6 commit) e `gitleaks dir app` | `evidence/sast/gitleaks_*.json` (redatti) |
| **npm audit** | SCA | `npm audit --json` | `evidence/npm_audit_v1.json` |

### 9.1 Finding dei tool

| Tool | Finding | Valutazione |
|---|---|---|
| Semgrep | `express-cookie-session-no-secure` / `-default-name` / `-no-expires` (riga 45) | ✅ vero positivo → V-18 |
| Semgrep | `express-cookie-session-no-domain` / `-no-path` (riga 45) | ⚠️ non è una vulnerabilità: un cookie *host-only*, senza `Domain`, è anzi la scelta più sicura |
| Semgrep | `express-check-csurf-middleware-usage` (riga 20, INFO) | ✅ vero positivo → V-10 (CSRF). La regola suggerisce `csurf`, che però è **deprecato** |
| Semgrep | `path-join-resolve-traversal` (riga 323) | ❌ falso positivo: il nome del file è generato dal server (`Date.now()` + `randomUUID()`) |
| Semgrep | `template-explicit-unescape` (`product.ejs:118`, `public-profile.ejs:21`) | ❌ falso positivo: `<%-` stampa HTML già sanificato da `sanitize-html`, verificato con payload XSS |
| Gitleaks | 43× `generic-api-key` in `evidence/poc_server.log` (stesso file in due commit) | ✅ conferma indiretta di **V-19**: i token di reset stampati dall'app finiscono nei log |
| Gitleaks | 1× `curl-auth-header` in `poc/run_poc.sh` | ✅ è la API key di default (V-09) usata dal PoC, non un segreto reale |
| npm audit | 7 vulnerabilità (`tar`, `cacache`, `make-fetch-happen`, …) | ✅ vero positivo → V-15, ma **non segnala `multer` 1.x**, che il registro dichiara vulnerabile |

### 9.2 Copertura: review manuale + PoC contro strumenti

| ID | Vulnerabilità | Semgrep | Gitleaks | npm audit |
|---|---|:-:|:-:|:-:|
| V-01 | DoS da type confusion | ❌ | — | — |
| V-02 | Credenziali di default | ❌ | ❌ | — |
| V-03 | Brute force | ❌ | — | — |
| V-04 | Privilegio stantio | ❌ | — | — |
| V-05 | Sessioni dopo il reset | ❌ | — | — |
| V-06 | User enumeration | ❌ | — | — |
| V-07 | Forgot-password senza limiti | ❌ | — | — |
| V-08 | Token API non revocabili | ❌ | — | — |
| V-09 | Segreti hardcoded come fallback | ❌ | ❌ | — |
| V-10 | Header / CSRF | 🟡 solo CSRF | — | — |
| V-11 | Upload senza verifica del contenuto | ❌ | — | — |
| V-12 | SSRF (DNS rebinding) | ❌ | — | — |
| V-13 | Errori con dettagli interni | ❌ | — | — |
| V-14 | Race condition nel pagamento | ❌ | — | — |
| V-15 | Dipendenze | — | — | 🟡 manca `multer` |
| V-16 | Policy password | ❌ | — | — |
| V-17 | Validazione non allow-list | ❌ | — | — |
| V-18 | Cookie di sessione | ✅ | — | — |
| V-19 | Logging / token nei log | ❌ | 🟡 indiretto | — |
| V-20 | Open redirect | ❌ | — | — |
| V-21 | Mock di pagamento esposto | ❌ | 🟡 nel PoC | — |

**Considerazioni:**
- I tool rilevano **3 vulnerabilità su 21** in modo pieno o parziale, tutte di gravità media o bassa. Nessuna
  delle 4 più gravi (V-01, V-02, V-03, V-04) viene segnalata.
- Le vulnerabilità mancate sono di **logica e di design**: autorizzazione, stato della sessione, concorrenza,
  gestione delle eccezioni, controlli assenti. La SAST basata su pattern non le vede perché il codice è
  sintatticamente "pulito", e ChatGPT evita proprio gli anti-pattern classici (query concatenate, `eval`, MD5)
  che le regole cercano.
- Gitleaks non segnala i segreti hardcoded nel codice (`'shoplab-development-secret'`, `'Admin123!'`), perché
  hanno bassa entropia e non corrispondono a formati noti di chiavi.
- Su 9 finding di Semgrep, 3 sono falsi positivi e 2 non sono vulnerabilità. Anche il suggerimento della
  regola CSRF (`csurf`) indica un pacchetto deprecato.
- **Conclusione:** con codice generato da un LLM moderno, gli strumenti automatici sono necessari ma non
  sufficienti. Il grosso delle vulnerabilità è emerso solo dalla review manuale guidata dal threat model e
  verificata con PoC dinamici.

## 10. Fuori ambito

- Sicurezza dell'host, del sistema operativo e della rete (firewall, TLS terminato da un reverse proxy).
- Integrazione con un provider di pagamento reale (webhook firmati).
- Sicurezza dell'app mobile client.
