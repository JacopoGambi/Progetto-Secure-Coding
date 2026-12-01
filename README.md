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
npm start          # http://localhost:3000
```

Credenziali di prova: `admin@shoplab.local` / `Admin123!`, `mario@shoplab.local` / `User123!`.

## PoC

```bash
bash poc/run_poc.sh   # dalla root del progetto, avvia il server da solo
```
