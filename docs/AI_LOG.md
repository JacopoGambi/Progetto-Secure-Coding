# AI_LOG — Registro dell'utilizzo dell'Intelligenza Artificiale

Registro dei prompt dati a **ChatGPT (free)** per generare la baseline applicativa (codice "naïve"),
con commento critico sull'output. Confluisce nell'**Appendice IA** della relazione.

---

## Generazione baseline (ChatGPT)

| # | Prompt | Esito / commento critico |
|---|---|---|
| 1.1 | Vedi [`prompts/01_baseline_chatgpt.md`](prompts/01_baseline_chatgpt.md) | Risposta salvata in [`evidence/chatgpt_response_raw.md`](evidence/chatgpt_response_raw.md), screenshot in `evidence/screenshot_chatGPT.pdf`. Chat condivisa: https://chatgpt.com/share/6b0ea433-85bc-83ed-b637-b8bf517a830c |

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
