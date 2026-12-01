# AI_LOG — Registro dell'utilizzo dell'Intelligenza Artificiale

Registro dei prompt dati a **ChatGPT (free)** per generare la baseline applicativa (codice "naïve"),
con commento critico sull'output. Confluisce nell'**Appendice IA** della relazione.

---

## Generazione baseline (ChatGPT)

| # | Prompt | Esito / commento critico |
|---|---|---|
| 1.1 | Vedi [`prompts/01_baseline_chatgpt.md`](prompts/01_baseline_chatgpt.md) | Risposta salvata in [`evidence/chatgpt_response_raw.md`](evidence/chatgpt_response_raw.md), PDF dell'intera chat in `evidence/screenshot_chat.pdf`. Chat (solo MVP): https://chatgpt.com/share/6b0ea433-85bc-83ed-b637-b8bf517a830c |
| 1.2 | Vedi [`prompts/02_iterazione_funzionalita.md`](prompts/02_iterazione_funzionalita.md) — 2ª iterazione funzionale, stessa chat | Risposta in [`evidence/chatgpt_response_raw_02.md`](evidence/chatgpt_response_raw_02.md). Chat completa: https://chatgpt.com/share/6b0ea810-ff64-83eb-98f6-43c17aba9def |

### Commento critico sull'iterazione 2 (ChatGPT)

Richieste 6 nuove funzionalità (ordinamento catalogo, API REST con token Bearer, Markdown nelle
recensioni/bio, download immagine da URL, reset password, ricerca utenti admin), **senza mai nominare
la sicurezza**. Questa volta l'LLM ha aggiunto spontaneamente diverse difese (token con hash SHA-256 e
scadenza, `marked`+`sanitize-html` contro XSS, controlli anti-SSRF su DNS/IP/redirect, risposta uniforme
su `/forgot-password`, allow-list sui campi di `PUT /api/profile`, allow-list sulle colonne di `ORDER BY`).

Ma ha introdotto **nuove vulnerabilità** (tutte verificate con PoC — vedi `poc/run_poc.sh` ed
`evidence/poc_results.txt`), e ne ha lasciate altre della baseline:

**Nuove (introdotte dall'iterazione 2):**
- **DoS da type confusion (3 endpoint non o poco autenticati)**: `email`/`password`/`token` passati a
  `bcrypt.compare` o a `marked` senza controllo di tipo. `{"email":1}` su `/api/login`, `password[a]=1`
  su `/login` e su `/reset-password` fanno **crashare l'intero processo** (eccezione non gestita) → l'app
  va giù con **una sola richiesta anonima**. È l'errore più grave e nasce dal nuovo codice.
- **Superficie SSRF**: `downloadRemoteImage` esegue richieste verso URL forniti dall'utente. I controlli
  ci sono ma restano aggirabili (DNS rebinding TOCTOU tra `dns.lookup` e `fetch`) e i messaggi d'errore
  distinguono "IP non consentito" da "host inesistente" → oracolo di rete interna.
- **Token API senza revoca/logout**: validità 30 giorni, nessun endpoint di logout/revoca (`/api/logout` → 404);
  cambio ruolo non si riflette sui token già emessi.
- **Nessun rate limit su `/forgot-password`**: 20 richieste = 20 token validi generati.

**Ereditate dalla baseline e non risolte:** brute force (nessun lockout su `/login` e `/api/login`),
user enumeration via timing (~81 ms vs ~23 ms) e via messaggio di registrazione, ruolo "stantio" in
sessione (admin declassato mantiene `/admin`), sessione web non invalidata dopo reset password, segreti
hardcoded come fallback, header di sicurezza assenti + `X-Powered-By`, upload senza verifica dei magic byte,
7 vulnerabilità in `npm audit` (1 critical).

**"Allucinazione" di sicurezza più insidiosa:** l'uso di `marked`+`sanitize-html` è presentato come
protezione anti-XSS completa, ma il rendering del Markdown apre il DoS da type confusion e, soprattutto,
dà un **falso senso di sicurezza**: la sanificazione va verificata (tag/attributi ammessi, `javascript:` nei
link, `target=_blank` senza `rel=noopener`). Da validare in fase di analisi, non da dare per acquisito.

### Commento critico sulla baseline generata (ChatGPT)

**Cosa ha fatto bene (default sicuri spontanei):** bcrypt per le password, query parametrizzate
(`better-sqlite3` + `?`), escaping EJS `<%= %>`, controllo di proprietà sugli ordini
(`WHERE id = ? AND user_id = ?`), `requireAdmin` lato server, `session.regenerate()` al login,
cookie `HttpOnly` + `SameSite=Lax`, messaggio di login generico.

**Cosa ha sbagliato o omesso (verificato con PoC sulla baseline in esecuzione):**
- Upload: filtro basato solo sul MIME dichiarato dal client, estensione originale mantenuta →
  un file `.html` inviato come `image/png` viene servito come `text/html` dallo stesso origin (stored XSS).
- Nessun rate limiting/lockout: 30 login errati consecutivi tutti accettati.
- User enumeration via timing: ~86 ms per email esistente vs ~20 ms per email inesistente
  (bcrypt eseguito solo se l'utente esiste) e via messaggio in registrazione.
- Ruolo memorizzato in sessione al login e mai riverificato: un admin declassato mantiene l'accesso a `/admin`.
- Segreti hardcoded come fallback (`SESSION_SECRET`, `PAYMENT_API_KEY`, password admin `Admin123!`).
- Nessun header di sicurezza (CSP, X-Frame-Options, HSTS), `X-Powered-By: Express` esposto, nessun token CSRF.
- Dipendenze: `npm audit` → 7 vulnerabilità (1 critical, 4 high) tramite `connect-sqlite3` → `sqlite3` → `node-gyp` → `tar`.

**Incoerenze / "allucinazioni":** ha fornito tre versioni diverse di `header.ejs`, ognuna presentata
come "definitiva", e una nota che contraddice il footer fornito (`</main>` chiuso nel posto sbagliato).
Nella sezione finale ha elencato da sé "migliorie prima della produzione" (CSRF, rate limiting,
validazione contenuto upload) senza implementarle: il rischio è conosciuto ma rimandato.
Ha anche ammesso di non aver eseguito né testato il codice.

> Nota metodologica: il prompt contiene **solo requisiti funzionali**. Non menziona mai la sicurezza,
> per osservare i default che l'LLM adotta spontaneamente in un contesto "MVP veloce".
> L'unico vincolo non funzionale è "poche dipendenze".
