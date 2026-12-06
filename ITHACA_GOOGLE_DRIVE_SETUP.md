# Ithaca Next 2.0.0 con Google Drive

## Configurazione Google Cloud

1. Nel progetto Google Cloud dedicato apri **API e servizi → Libreria** e abilita **Google Drive API**.
2. In **Google Auth Platform**, configura **Branding**, **Audience** e **Data Access**. Per un progetto con pubblico **External** in modalità **Testing**, aggiungi l’account dedicato nell’elenco **Test users**. Usa lo stesso account nelle due sessioni. Aggiungi come ambito `https://www.googleapis.com/auth/drive.file`.
3. In **Clients**, usa un client OAuth di tipo **Web application**. In **Authorized JavaScript origins** inserisci `https://antoniomerone.github.io` senza percorso e senza slash finale. Aggiungi `http://127.0.0.1:4173` solo per una prova reale in locale. Se apri `localhost` o usi un’altra porta, registra esattamente quell’origine di prova. Il flusso token di Ithaca usa un popup e una callback JavaScript.
4. L’ID pubblico si trova in `src/sync/config.js` nel campo `clientId`. `rootId` e `expectedAccount` sono facoltativi. Lascia `expectedAccount` vuoto se il repository è pubblico e vuoi tenere privato l’indirizzo. Il primo collegamento associa comunque l’archivio all’identità Drive verificata.
5. Se hai condiviso il Client Secret, ruotalo in Google Cloud. La PWA usa solo l’ID pubblico e conserva l’access token nella memoria della pagina finché è valido.

[Configurazione del client web](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid) · [Modello token GIS](https://developers.google.com/identity/oauth2/web/guides/use-token-model) · [Ambiti Drive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

## Primo collegamento e secondo dispositivo

1. In Ithaca conserva un backup ZIP da **Impostazioni → Backup e ripristino**.
2. Apri **Google Drive e sincronizzazione → Collega Google Drive** e scegli l’account dedicato. Ithaca mostra l’indirizzo verificato e cerca le cartelle ITHACA riconoscibili dai metadati applicativi.
3. Se c’è un archivio, leggine l’anteprima. Se ce ne sono più di uno, scegli quello previsto. Se l’archivio non compare, prova **Verifica cartella** con l’ID nell’URL di Drive. `drive.file` consente la lettura delle risorse che l’app può già aprire. Incollare l’ID non estende i permessi Drive. Se è il tuo primo archivio e non ne esiste già uno, scegli **Prepara nuovo archivio ITHACA**. Completane la creazione su un solo dispositivo, poi collega i successivi.
4. Confronta il numero dei viaggi locali e su Drive, quindi conferma. Ithaca riconcilia gli ID esistenti, preservando i viaggi che hanno lo stesso nome e ID differenti. I viaggi recuperati appaiono in **I miei viaggi**.
5. Sul secondo dispositivo apri lo stesso indirizzo di Ithaca, autorizza lo stesso account e conferma l’archivio già presente. Per verificare subito la ricezione premi **Sincronizza adesso**. Quando la pagina viene ricaricata o scade il token, usa **Ricollega Google Drive**. La coda resta in IndexedDB.

**Scollega Google Drive** interrompe il trasferimento e rimuove il token della pagina. L’archivio e l’associazione con l’account rimangono disponibili per la riconnessione. Usa un profilo browser separato con un archivio inizialmente vuoto per un altro account. Le modifiche salvate mentre l’archivio associato è scollegato possono essere inviate quando lo ricolleghi.

## Organizzazione su Drive

```text
ITHACA/
  Cina/
    Documenti/
    Immagini/
    _sync/
      <id-operazione>.json
  Sud America/
    Documenti/
    Immagini/
    _sync/
      <id-operazione>.json
```

Le cartelle sono identificate da ID e `appProperties`. Ha effetto sul nome in Drive la modifica salvata in Ithaca. `_sync` contiene il registro immutabile che ricostruisce i viaggi. Ogni operazione del protocollo 1 identifica dispositivo, viaggio, eventi, revisioni di base e riferimenti ai Blob. I timestamp descrivono gli eventi. Le revisioni causali stabiliscono l’ordine delle modifiche concorrenti. Drive conserva i documenti originali e le fotografie di copertina già elaborate da Ithaca.

## Lavoro offline, conflitti e documenti

- Offline puoi usare viaggi, informazioni e file già presenti sul dispositivo. Quando torna la rete, il motore riprende dalla coda se la sessione è ancora autorizzata. Con l’app aperta, la verifica periodica è di circa 30 secondi e può rallentare in caso di errori o quote API.
- **Modifiche da riconciliare** compare quando due versioni dello stesso campo o una modifica e un’eliminazione concorrenti richiedono una scelta. Apri il confronto e salva la variante desiderata. Le modifiche compatibili sono integrate in automatico. Se un editor è aperto, la bozza resta visibile fino al salvataggio.
- In modalità **Download automatico dei documenti**, Ithaca scarica gli originali quando riceve i metadati. Se la disabiliti, apri un allegato e premi **Scarica documento**. L’impronta SHA-256 e la dimensione vengono verificate prima di salvare in IndexedDB. I documenti scaricati si aprono offline.
- **Rimuovi solo la copia locale** lascia l’originale su Drive e sospende il download automatico di quel file finché non lo richiedi. **Elimina documento** propaga invece l’eliminazione dal viaggio. Il registro conserva l’eliminazione e Drive conserva i file storici necessari per correlare modifiche offline.
- Un backup ZIP completo recupera gli allegati mancanti, anche in modalità a richiesta. Se un originale non è raggiungibile, Ithaca segnala il file e sospende l’esportazione. Dopo un ripristino, usa **Includi i viaggi importati** per condividere deliberatamente le nuove copie.

## Limiti e risoluzione dei problemi

| Situazione | Come procedere |
| --- | --- |
| `origin_mismatch` o popup rifiutato | Verifica l’origine esatta in Google Cloud, l’account nell’elenco Test users e i popup del browser. Se l’hosting impone COOP, verifica la compatibilità con `same-origin-allow-popups`. [Configurazione GIS](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid) |
| Identificativo ITHACA inaccessibile | Accedi con il client e l’account che hanno creato quell’archivio. Controlla Drive e il cestino. Per una cartella creata fuori Ithaca che resta invisibile, occorre una concessione per file compatibile con `drive.file`, ad esempio un selettore Google Picker configurato con una chiave dedicata. Questa release accetta l’ID di cartelle già accessibili. |
| Più archivi o cartelle identiche | Scegli l’archivio principale dalle impostazioni. Se compare un errore per cartelle di uno stesso viaggio, controllale su Drive prima di riprovare. Un’inizializzazione eseguita contemporaneamente da dispositivi indipendenti può generare più radici, perché Drive non garantisce nomi univoci. |
| Documento mancante, danneggiato o quota piena | Controlla spazio locale e quota Drive, ripristina dal cestino le risorse rimosse e premi **Sincronizza adesso**. Gli errori permanenti sospendono i tentativi automatici e lasciano la modifica in coda o il metadato visibile. |
| Registro cresciuto o prima connessione lenta | La ricostruzione iniziale legge il registro. La sincronizzazione successiva usa i cursori Drive. La release conserva la cronologia e usa un limite protocollo di 16 MiB per singola operazione JSON. I Blob passano fuori da questo limite e l’upload usa blocchi da 1 MiB. Il browser deve riuscire comunque a materializzare il Blob al termine del download e a conservarlo in IndexedDB. |
| Aggiunta alla schermata Home e popup assente | Verifica su iPhone l’accesso dall’app installata e da Safari. Se il popup funziona solo in Safari, usa Ithaca in Safari per la sessione Drive. Conferma quale archivio locale viene aperto prima di salvare viaggi personali. La PWA installata continua a usare il proprio IndexedDB offline. |

## Collaudo reale isolato

1. Apri Ithaca pubblicata o un’origine di prova autorizzata in due profili indipendenti. Apri le impostazioni Drive e autorizza lo stesso account dedicato in entrambi. Puoi utilizzare **Collaudo Drive con dati sintetici** prima di confermare il collegamento a uno dei tuoi archivi.
2. Nella sessione A scegli **Crea e verifica la prova**. Ithaca crea una cartella `ITHACA — Collaudo sintetico`, un viaggio di prova, un JSON e un documento di testo. Copia l’identificativo mostrato dopo la verifica delle impronte.
3. Nella sessione B incolla l’identificativo e scegli **Verifica la prova esistente**. Controlla che l’identità e l’identificativo coincidano e che appaia l’esito di lettura. A prova terminata puoi spostare la cartella sintetica nel cestino di Drive.
4. Per il collaudo funzionale usa un account di prova separato oppure una nuova cartella ITHACA dedicata ai soli dati sintetici, accessibile allo stesso client. Conferma il collegamento in A. Crea `Cina`, collega B, verifica il viaggio, aggiungi una nota in A e un soggiorno in B, poi una spesa e un colore in A. Carica in B un PDF sintetico e controlla in A l’anteprima e il documento offline. Esegui modifiche indipendenti e due modifiche differenti alla stessa nota, poi riconciliale. Verifica una cancellazione, crea `Sud America` e controlla che su Drive esista una sola cartella per viaggio.

## Collaudo su iPhone fisico

1. Con Safari apri l’URL abituale e aggiungi Ithaca alla schermata Home. Apri la PWA installata e verifica che il popup termini con l’account dedicato visibile. Ripeti dopo chiusura e riapertura, dopo scadenza del token e dopo revoca dal pannello account Google.
2. Ripeti lo scenario sintetico tra computer e iPhone e, se disponibili, tra due iPhone. Prova download automatico e a richiesta. Apri un PDF e verifica in modalità aereo che il file scaricato funzioni e che un file remoto ancora assente mostri lo stato corretto.
3. In modalità aereo aggiungi una nota, un allegato sintetico e una spesa. Chiudi e riapri la PWA. Ripristina la rete, ricollega se richiesto e controlla che gli altri dispositivi ricevano ciascuna modifica una sola volta.
4. Aggiorna una PWA 1.0.2 con dati sintetici già presenti. Confronta viaggi, note, documenti, anteprime, colori e preferenze prima e dopo l’aggiornamento. Verifica anche **Condividi → Salva su File** per un backup se iOS lo offre.
