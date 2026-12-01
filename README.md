# ShopLab — Progetto di Secure Coding

Progetto d'esame per il corso di **Laboratorio di Sicurezza e Privacy** (traccia *Secure Coding*).

Un piccolo e-commerce (Node.js + Express + SQLite + EJS) viene generato da un LLM (ChatGPT) a partire
da soli requisiti funzionali, analizzato criticamente e poi messo in sicurezza applicando pratiche di
Secure Coding. Ogni intervento è versionato in Git.

> ⚠️ **Attenzione — applicazione volutamente vulnerabile.**
> Le versioni taggate `v0-insecure` e `v1-insecure` contengono vulnerabilità reali, documentate
> e dimostrate dagli script in `poc/`. Eseguire l'applicazione **solo in locale**, a scopo didattico.
> Gli script PoC vanno usati esclusivamente contro la propria istanza locale.

## Struttura

| Percorso | Contenuto |
|---|---|
| `app/` | Codice dell'applicazione (baseline → versione sicura, tramite commit) |
| `docs/THREAT_MODEL.md` | DFD, analisi STRIDE e registro delle vulnerabilità (OWASP Top 10:2025, CWE, CVSS) |
| `docs/AI_LOG.md` | Registro dei prompt IA (ChatGPT per la generazione, Claude Code per analisi e hardening) con commento critico |
| `docs/prompts/` | Prompt usati per generare la baseline |
| `docs/evidence/` | Risposte grezze dell'IA, output di `npm audit`, risultati dei PoC, log |
| `poc/` | Proof of Concept riproducibili delle vulnerabilità |

## Versioni

| Tag | Descrizione |
|---|---|
| `v0-insecure` | Primo MVP generato da ChatGPT (prompt 01) |
| `v1-insecure` | Baseline definitiva dopo la seconda iterazione funzionale (prompt 02) — **codice originale** |

## Avvio

```bash
cd app
npm install
cp .env.example .env
```

Compila `.env`: l'applicazione **rifiuta di avviarsi** se un segreto manca, è troppo corto o è ancora
un segnaposto. Per generare i segreti:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

| Variabile | Requisito |
|---|---|
| `SESSION_SECRET` | almeno 32 caratteri casuali |
| `PAYMENT_API_KEY` | almeno 24 caratteri casuali |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | admin creato al primo avvio, password di almeno 12 caratteri |
| `SEED_DEMO_USERS`, `DEMO_USER_PASSWORD` | opzionali: crea `mario` e `giulia` (solo in sviluppo) |

```bash
npm start          # http://localhost:3000
```

Le credenziali sono quelle scelte nel `.env`: il codice non contiene password di default.

## Test

```bash
cd app
npm test                              # test funzionali e di sicurezza sul codice corrente
bash test/run-against-baseline.sh     # stessi test sulla baseline v1-insecure: i test di sicurezza falliscono
```

## PoC sulla baseline

I PoC dimostrano le vulnerabilità della baseline `v1-insecure` (vedi `docs/THREAT_MODEL.md`):

```bash
git checkout v1-insecure
bash poc/run_poc.sh   # dalla root del progetto, avvia il server da solo
git checkout main
```
