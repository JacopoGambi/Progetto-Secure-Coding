# Prompt 02 — Seconda iterazione funzionale (ChatGPT, STESSA chat del prompt 01)

> Da incollare **così com'è** nella stessa conversazione di ChatGPT usata per la baseline.
> Simula uno sviluppo incrementale reale: nuove funzionalità richieste dopo il primo MVP.
> Come il prompt 01, contiene **solo requisiti funzionali** e nessun riferimento alla sicurezza.

---

Ho provato il progetto e funziona, grazie! Ora devo aggiungere qualche funzionalità per la demo di venerdì. Parti dal codice che mi hai già dato e mantieni lo stesso stack.

1. **Ordinamento del catalogo**: nella home voglio poter ordinare i prodotti per nome, prezzo o data di inserimento, in ordine crescente o decrescente, scegliendo da un menu a tendina. Il criterio deve finire nell'URL (es. `/?q=cuffie&sort=price&order=desc`) così i link si possono condividere.

2. **API REST per l'app mobile**: un collega sta facendo un'app mobile e gli servono delle API JSON sotto `/api`:
   - `POST /api/login` che restituisce un token da usare nelle chiamate successive (header `Authorization: Bearer ...`)
   - `GET /api/products` e `GET /api/products/:id`
   - `GET /api/orders` (ordini dell'utente) e `GET /api/orders/:id`
   - `GET /api/users/:id` per vedere un profilo
   - `PUT /api/profile` per aggiornare i dati del proprio profilo inviando un JSON con i campi da modificare

3. **Testo formattato**: nelle recensioni e nella bio del profilo gli utenti vogliono poter usare un minimo di formattazione (grassetto, corsivo, link, a capo), e deve essere visualizzata formattata nelle pagine.

4. **Immagine profilo da URL salvata in locale**: quando un utente imposta l'immagine profilo tramite URL, invece di linkare l'immagine esterna, il server deve scaricarla e salvarla in `uploads`, così non dipendiamo da siti esterni che magari la cancellano.

5. **Password dimenticata**: nella pagina di login aggiungi "Hai dimenticato la password?". L'utente inserisce la sua email e riceve un link per impostare una nuova password. Per ora non abbiamo un servizio email, quindi stampa il link nella console del server.

6. **Ricerca utenti nel pannello admin**: nella pagina di gestione utenti l'admin deve poter cercare un utente per username o email.

Dammi il codice completo di **tutti i file nuovi o modificati** (non solo le parti cambiate), ognuno in un blocco separato con il percorso del file come titolo, più eventuali nuove dipendenze da installare.
