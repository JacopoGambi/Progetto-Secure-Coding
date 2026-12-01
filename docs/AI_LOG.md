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
> I testi dei prompt 01 e 02 sono stati redatti con l'aiuto di Claude Code (vedi Parte 2) e inviati a
> ChatGPT in una chat nuova, senza memoria né istruzioni personalizzate.

---

# Parte 2 — Analisi e hardening (Claude Code)

L'IA ha accesso in locale ai file del progetto e al terminale: legge il codice, formula ipotesi, esegue
PoC e tool, redige i documenti. Si riportano solo i **prompt chiave per fase**: *(v)* = verbatim,
*(s)* = sintesi della richiesta. La conversazione di contorno (gestione Git, scelta della traccia) è omessa.
Nessuna affermazione dell'IA è stata accettata senza una verifica dinamica (PoC/test) o un riscontro nel codice.

| # | Fase | Prompt | Attività svolta dall'IA | Verifica e commento critico |
|---|---|---|---|---|
| 2.1 | Impostazione | *(s)* "Prepara un prompt per un altro LLM che generi l'app richiesta dalla traccia (requisiti a–h) senza mai nominare la sicurezza" | redatto il prompt 01 (solo requisiti funzionali) | scelta metodologica: se la baseline fosse generata dallo stesso assistente che poi la corregge, le vulnerabilità risulterebbero artificiali; per questo si è usato un LLM diverso in una chat pulita |
| 2.2 | Analisi `v0` | *(s)* "Estrai il codice dalla risposta di ChatGPT senza modificarlo, verifica che l'app funzioni e cerca le vulnerabilità, confermandole con PoC" | estrazione dei file con script, smoke test dei flussi, 6 PoC con `curl` (upload `.html` → XSS, brute force, timing, messaggio di registrazione, ruolo stantio, header) | la review iniziale ha **mancato** il DoS su `/login` e `/register`, già presente in `v0`: emerso solo più tardi, rieseguendo il test su quella versione |
| 2.3 | Seconda iterazione | *(v)* "si" (in risposta alla proposta dell'IA) | invece di inserire vulnerabilità a mano, proposto e redatto il prompt 02 (6 nuove funzionalità, nessun riferimento alla sicurezza) | la baseline resta interamente codice prodotto da ChatGPT, senza modifiche manuali |
| 2.4 | Analisi `v1` | *(s)* "Applica le modifiche di ChatGPT e verifica le vulnerabilità con attacchi reali" | suite di 15 PoC (`poc/run_poc.sh`), scoperta del DoS da type confusion | errori dell'IA corretti durante l'esecuzione: un controllo "server vivo" sbagliato nel primo script (il server non veniva riavviato); un PoC di upload fallito per un problema di `curl` multipart, rifatto in Node; un PoC rimasto senza login dopo una riscrittura |
| 2.5 | Threat model | *(v)* "procedi con il threat model" | DFD, STRIDE, 21 vulnerabilità mappate su OWASP Top 10:2025 (versione verificata sulle slide del corso) e CWE, CVSS v3.1 calcolati con uno script, 2 nuovi PoC (race sul pagamento, crash su `/register`) | tre affermazioni dell'IA si sono rivelate **sbagliate** e sono state corrette: (a) che `marked` contribuisse al DoS e che la sanificazione fosse dubbia → smentito con payload XSS reali; (b) che il DoS fosse nato con la seconda iterazione → smentito rieseguendo il test sulla `v0`; (c) che i token API non riflettessero i cambi di ruolo → smentito leggendo `requireApiAuth` |
| 2.6 | Metodo | *(v)* "ma tutti queste vulnerabilità come le hai trovate nel concreto?" | spiegato il metodo (review manuale + PoC dinamici) | la domanda di controllo ha fatto emergere che gli strumenti SAST previsti nel piano **non erano ancora stati eseguiti** |
| 2.7 | SAST e secret scanning | *(v)* "installali" (Semgrep e Gitleaks) | installati ed eseguiti Semgrep (208 regole), Gitleaks (storia e file), `npm audit`; confronto con la review manuale (THREAT_MODEL §9) | i tool coprono 3 vulnerabilità su 21, nessuna delle 4 più gravi; 3 falsi positivi su 9 finding Semgrep; la regola CSRF di Semgrep suggerisce `csurf`, pacchetto deprecato |

### Hardening

| # | Intervento | Prompt | Attività svolta dall'IA | Verifica e commento critico |
|---|---|---|---|---|
| | *da compilare durante la fase 4* | | | |
