# AI_LOG — Registro dell'utilizzo dell'Intelligenza Artificiale

Registro dei prompt usati nel progetto, con commento critico sull'output. Confluisce
nell'**Appendice IA** della relazione.

| Parte | Strumento | Uso |
|---|---|---|
| 1 | **ChatGPT (free)** | generazione della baseline applicativa (codice "naïve"), prompt riportati integralmente |
| 2 | **Claude Code** (CLI, modello Claude Opus, eseguito in locale sul progetto) | individuazione e analisi delle vulnerabilità, PoC, threat model, hardening, test. Prompt chiave in forma sintetica |

---

# Parte 1 — Generazione della baseline (ChatGPT)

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

**Nuove o estese dall'iterazione 2:**
- **DoS da type confusion esteso a nuovi endpoint**: il difetto esisteva già in `v0` (`/login` e
  `/register`, handler `async` che chiamano `.trim()` su input non tipizzati). L'iterazione 2 lo ha
  replicato nel nuovo codice: `{"email":1}` su `/api/login` e `password[a]=1` su `/reset-password` fanno
  **crashare l'intero processo** (eccezione non gestita in un handler `async` di Express 4). In totale 4
  endpoint, e basta **una sola richiesta anonima** per mandare giù l'app. L'IA ha ripetuto lo stesso pattern
  difettoso invece di correggerlo.
- **Superficie SSRF**: `downloadRemoteImage` esegue richieste verso URL forniti dall'utente. I controlli
  ci sono ma restano aggirabili (DNS rebinding TOCTOU tra `dns.lookup` e `fetch`) e i messaggi d'errore
  distinguono "IP non consentito" da "host inesistente" → oracolo di rete interna.
- **Token API senza revoca/logout**: validità 30 giorni, nessun endpoint di logout/revoca (`/api/logout` → 404),
  nessun limite al numero di token per utente.
- **Nessun rate limit su `/forgot-password`**: 20 richieste = 20 token validi generati.
- **Regressione sul controllo del segreto di sessione**: in `v0` l'avvio in produzione veniva bloccato anche
  con il segnaposto `change-this-to-a-long-random-secret`; nell'iterazione 2 il controllo è stato riscritto
  verificando solo che la variabile esista, quindi il segnaposto pubblico viene accettato.
- **Race condition nel pagamento**: 10 richieste concorrenti sullo stesso ordine producono 10 addebiti,
  di cui 9 orfani. L'IA cita la "gestione idempotente" tra le migliorie consigliate, senza implementarla.

**Ereditate dalla baseline e non risolte:** brute force (nessun lockout su `/login` e `/api/login`),
user enumeration via timing (~81 ms vs ~23 ms) e via messaggio di registrazione, ruolo "stantio" in
sessione (admin declassato mantiene `/admin`), sessione web non invalidata dopo reset password, segreti
hardcoded come fallback, header di sicurezza assenti + `X-Powered-By`, upload senza verifica dei magic byte,
7 vulnerabilità in `npm audit` (1 critical).

**Controlli dichiarati dall'IA e verificati:** la sanificazione Markdown (`marked` + `sanitize-html`) è
stata testata con payload XSS (`javascript:` anche offuscato, `onerror`, `<svg onload>`): regge, e i link
ricevono `rel="noopener noreferrer"`. Anche anti-IDOR, anti mass-assignment, `ORDER BY` in allow-list e
autorizzazione verticale sono stati confermati (`evidence/controlli_verificati.txt`). Le affermazioni
dell'IA sulla sicurezza vanno comunque verificate una per una: in questa stessa risposta, accanto a
controlli corretti, ci sono una regressione (segreto di sessione), un DoS replicato e un commento di codice
fuorviante ("Aggiorna i ruoli delle sessioni API al successivo login", mentre il problema reale riguarda le
sessioni web, che conservano il ruolo vecchio).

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
- DoS: `email[a]=1` su `/login` o `username[a]=1` su `/register` fanno crashare il processo (`.trim()` su un
  oggetto dentro un handler `async`, eccezione non gestita). Rilevato in fase di analisi, rieseguendo il test
  sulla `v0`.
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
> Ho redatto i testi dei prompt 01 e 02 con l'aiuto di Claude Code (vedi Parte 2) e li ho inviati a
> ChatGPT in una chat nuova, senza memoria né istruzioni personalizzate.

---

# Parte 2 — Analisi e hardening (Claude Code)

Per l'analisi e la messa in sicurezza ho usato **Claude Code**, un assistente eseguito in locale sul
progetto, con accesso ai file e al terminale. Riporto in forma sintetica i prompt principali di ogni fase.
Non ho accettato nessuna affermazione dell'IA senza verificarla con un PoC, un test o un riscontro
diretto nel codice.

| # | Fase | Prompt (sintesi) | Output dell'IA | Verifica e commento critico |
|---|---|---|---|---|
| 2.1 | Prompt per la baseline | "Scrivi un prompt per un LLM che generi un e-commerce Node.js/Express/SQLite/EJS con i requisiti a–h della traccia, descrivendo solo le funzionalità e senza alcun riferimento alla sicurezza." | prompt 01; in seguito il prompt 02 con 6 nuove funzionalità | Ho fatto generare la baseline a un LLM diverso, in una chat pulita: se l'avesse scritta lo stesso assistente che poi la corregge, le vulnerabilità sarebbero risultate artificiali. Quando la prima versione si è rivelata più robusta del previsto, invece di inserire difetti a mano ho chiesto nuove funzionalità: la baseline resta interamente codice prodotto da ChatGPT. |
| 2.2 | Analisi della baseline | "Analizza il codice generato da ChatGPT seguendo ogni input dal punto di ingresso fino a query, template, file system e richieste di rete. Per ogni possibile vulnerabilità formula un'ipotesi e verificala con un PoC contro l'app in esecuzione in locale." | 17 PoC riproducibili (`poc/run_poc.sh`), tra cui il DoS da type confusion e la race sul pagamento | La prima analisi della `v0` ha **mancato** il DoS su `/login` e `/register`, che ho individuato solo in seguito rieseguendo il test su quella versione. Negli script dell'IA ho trovato e fatto correggere tre difetti: un controllo "server attivo" sbagliato (il server non veniva riavviato dopo il crash), un PoC di upload che falliva per un problema di `curl` multipart (rifatto in Node), un PoC rimasto senza login dopo una riscrittura. |
| 2.3 | Threat model | "Redigi il threat model della baseline: asset, attaccanti, DFD con trust boundary, analisi STRIDE e, per ogni vulnerabilità, posizione nel codice, categoria OWASP Top 10:2025, CWE, CVSS v3.1, PoC e mitigazione prevista. Includi anche i controlli già presenti, verificandoli." | `THREAT_MODEL.md` con 21 vulnerabilità | Ho controllato sulle slide del corso che si usasse la Top 10 **2025** e ho fatto calcolare i CVSS con uno script invece che a mano. Verificandole, tre affermazioni dell'IA si sono rivelate **sbagliate**: (a) che `marked` contribuisse al DoS e che la sanificazione Markdown fosse dubbia, smentito da payload XSS reali; (b) che il DoS fosse nato con la seconda iterazione, smentito dal test sulla `v0`; (c) che i token API non risentissero dei cambi di ruolo, smentito dal codice di `requireApiAuth`. |
| 2.4 | SAST e secret scanning | "Esegui Semgrep, Gitleaks e npm audit sulla baseline e confronta i risultati con la review manuale, distinguendo veri positivi, falsi positivi e vulnerabilità non rilevate." | THREAT_MODEL §9, output in `evidence/sast/` | I tool coprono 3 vulnerabilità su 21, nessuna delle 4 più gravi; 3 dei 9 finding di Semgrep sono falsi positivi. La regola CSRF di Semgrep suggerisce `csurf`, un pacchetto deprecato: anche i suggerimenti degli strumenti vanno verificati. |

### Hardening

| # | Intervento | Prompt (sintesi) | Output dell'IA | Verifica e commento critico |
|---|---|---|---|---|
| | *da compilare durante la fase 4* | | | |
