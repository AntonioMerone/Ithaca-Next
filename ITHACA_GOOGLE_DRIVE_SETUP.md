# Ithaca Next 2.2.0 con Google Drive

Il Worker ufficiale usa `https://ithaca-next-drive.ithacamemory.workers.dev`. Gli inviti persistono nella tabella `trip_invites` del database D1 `ithaca-next-invitations`. Per aggiornamenti futuri, esegui le migrazioni prima del deploy. Il Worker conserva l’associazione con la radice ITHACA esistente e i segreti configurati.

```powershell
npx.cmd wrangler@4 d1 migrations apply INVITATIONS --remote --config worker/wrangler.toml
npx.cmd wrangler@4 deploy --keep-vars --config worker/wrangler.toml
npm.cmd run release:static
```

## Attivazione dell’archivio ufficiale

L’amministratore autorizza una volta l’account Google dedicato. Il Worker usa il refresh token per rinnovare autonomamente l’accesso a Drive. Ogni dispositivo entra nell’archivio con il codice Ithaca alla prima associazione, poi riutilizza la propria sessione.

1. Nel progetto Google Cloud del client web già usato da Ithaca, verifica **Drive API** attiva, scope `drive.file` e, per un pubblico **External**, stato **In production**. Aggiungi `http://127.0.0.1:53682/oauth/callback` agli **URI di reindirizzamento autorizzati** dello stesso client. In modalità External/Testing Google rilascia per `drive.file` refresh token che scadono dopo sette giorni. La pagina pubblica non consente di verificare lo stato del progetto nella console privata. [Google OAuth e scadenza dei refresh token](https://developers.google.com/identity/protocols/oauth2#expiration) · [Flusso server Google OAuth](https://developers.google.com/identity/protocols/oauth2/web-server)
2. Copia `.env.example` in `.env` e imposta lì il segreto del client web. Se il segreto è stato condiviso, ruotalo prima in Google Cloud. Il programma riutilizza automaticamente l’ID client pubblico. Esegui `node worker/authorize.mjs`, apri il collegamento stampato e autorizza l’account ufficiale. Il comando recupera l’unico ITHACA già riconosciuto. Per indicare una cartella esistente usa `node worker/authorize.mjs --archive ID`. Usa `--create-root` solo per creare un archivio nuovo. Il programma salva le credenziali in `worker/.dev.vars` e mostra il codice Ithaca al primo rilascio. Conserva quel codice e consegnalo soltanto ai dispositivi autorizzati.
3. Nel tuo account **Cloudflare Workers Free**, accedi con `npx.cmd wrangler@4 login`, quindi esegui il deploy del Worker e dei segreti con il comando seguente. Mantieni il piano Free. [Segreti dei Workers](https://developers.cloudflare.com/workers/configuration/secrets/) · [Quote Workers Free](https://developers.cloudflare.com/workers/platform/limits/)

   ```powershell
   npx.cmd wrangler@4 deploy --config worker/wrangler.toml --secrets-file worker/.dev.vars
   ```

4. Verifica che il solo URL HTTPS del Worker compaia in `officialEndpoint` in `src/sync/config.js`, senza slash finale. Rigenera il pacchetto con `npm.cmd run release:static` e pubblicalo sul percorso GitHub Pages già in uso.

### Verifica reale dopo il deploy

Apri la 2.2.0 in due profili indipendenti. Nel primo usa **Autorizza e collega** con il codice Ithaca e crea un viaggio sintetico. Verifica che contenga `Documenti` e `_sync` su Drive. Carica un TXT e un PDF, usa **Condividi viaggio** e apri il link nel secondo profilo. Verifica anteprime, originali e SHA-256. Aggiungi una nota offline dal secondo profilo, torna online e verifica che arrivi una volta nel primo. Revoca gli accessi e controlla che lo stesso link rifiuti una nuova apertura. Le copie offline già presenti rimangono accessibili.

In caso di revoca da parte di Google o di cambio del segreto, ripeti l’autorizzazione amministrativa con lo stesso account e la stessa cartella, poi ridistribuisci i segreti. Se `worker/.dev.vars` viene conservato, lo script mantiene le sessioni dei dispositivi. Per revocarle tutte, ruota `ITHACA_DEVICE_KEY` sul Worker. Se il codice Ithaca è stato esposto, sostituisci anche `ITHACA_PAIRING_HASH` con l’hash di un nuovo codice casuale di 32 byte in Base64url. Il collegamento **Apri archivio** apre il sito Google Drive, dove valgono i permessi Google dell’utente. L’autorizzazione Ithaca da sola consente l’accesso tramite la PWA.

## Google Drive personale facoltativo

### Configurazione Google Cloud per il Drive personale

1. Nel progetto Google Cloud dedicato apri **API e servizi → Libreria** e abilita **Google Drive API**.
2. In **Google Auth Platform**, configura **Branding**, **Audience** e **Data Access**. Per un progetto con pubblico **External** in modalità **Testing**, aggiungi l’account dedicato nell’elenco **Test users**. Usa lo stesso account nelle due sessioni. Aggiungi come ambito `https://www.googleapis.com/auth/drive.file`.
3. In **Clients**, usa un client OAuth di tipo **Web application**. In **Authorized JavaScript origins** inserisci `https://antoniomerone.github.io` senza percorso e senza slash finale. Aggiungi `http://127.0.0.1:4173` solo per una prova reale in locale. Se apri `localhost` o usi un’altra porta, registra esattamente quell’origine di prova. Il flusso token di Ithaca usa un popup e una callback JavaScript.
4. L’ID pubblico si trova in `src/sync/config.js` nel campo `clientId`. `rootId` e `expectedAccount` sono facoltativi. Lascia `expectedAccount` vuoto se il repository è pubblico e vuoi tenere privato l’indirizzo. Il primo collegamento associa comunque l’archivio all’identità Drive verificata.
5. Se hai condiviso il Client Secret, ruotalo in Google Cloud. La PWA usa solo l’ID pubblico e conserva l’access token nella memoria della pagina finché è valido.

[Configurazione del client web](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid) · [Modello token GIS](https://developers.google.com/identity/oauth2/web/guides/use-token-model) · [Ambiti Drive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

## Primo collegamento e secondo dispositivo

1. In Ithaca conserva un backup ZIP da **Impostazioni → Backup e ripristino**.
2. Apri **Google Drive e sincronizzazione → Impostazioni avanzate**, seleziona **Google Drive personale** e premi **Collega Google Drive**. Ithaca mostra l’indirizzo verificato e cerca le cartelle ITHACA riconoscibili dai metadati applicativi.
3. Se c’è un archivio, leggine l’anteprima. Se ce ne sono più di uno, scegli quello previsto. Se l’archivio non compare, prova **Verifica cartella** con l’ID nell’URL di Drive. `drive.file` consente la lettura delle risorse che l’app può già aprire. Incollare l’ID non estende i permessi Drive. Se è il tuo primo archivio e non ne esiste già uno, scegli **Prepara nuovo archivio ITHACA**. Completane la creazione su un solo dispositivo, poi collega i successivi.
4. Confronta il numero dei viaggi locali e su Drive, quindi conferma. Ithaca riconcilia gli ID esistenti, preservando i viaggi che hanno lo stesso nome e ID differenti. I viaggi recuperati appaiono in **I miei viaggi**.
5. Sul secondo dispositivo apri lo stesso indirizzo di Ithaca, autorizza lo stesso account e conferma l’archivio già presente. Per verificare subito la ricezione premi **Sincronizza adesso**. Quando la pagina viene ricaricata o scade il token, usa **Ricollega Google Drive**. La coda resta in IndexedDB.

**Scollega Google Drive** interrompe il trasferimento e rimuove il token della pagina. L’archivio e l’associazione con l’account rimangono disponibili per la riconnessione. Usa un profilo browser separato con un archivio inizialmente vuoto per un altro account. Le modifiche salvate mentre l’archivio associato è scollegato possono essere inviate quando lo ricolleghi.

## Organizzazione su Drive

```text
ITHACA/
  Cina/
    Documenti/
    _sync/
      <id-operazione>.json
  Sud America/
    Documenti/
    _sync/
      <id-operazione>.json
```

Le cartelle sono identificate da ID e `appProperties`. Un viaggio nuovo ottiene `Documenti` e `_sync` anche se è vuoto, appena Drive è collegato, autorizzato e la sincronizzazione automatica è attiva. Le code già presenti usano la stessa procedura. La rinomina mantiene l’identificativo. I file e le copertine già presenti nella cartella storica `Immagini` vengono trasferiti in `Documenti` mediante modifica della cartella padre, mantenendo identificativo, nome e contenuto. La cartella precedente e i file estranei all’archivio restano in Drive. `_sync` contiene il registro immutabile che ricostruisce i viaggi. Il protocollo 1 identifica dispositivo, viaggio, revisioni, eventi e riferimenti ai Blob.

Nelle impostazioni, **Apri archivio su Google Drive** e **Apri cartella del viaggio** usano gli identificativi confermati. I conteggi distinguono copie locali, documenti confermati e file in attesa di caricamento. In caso di errore, annota la fase, il codice HTTP e l’eventuale motivo riportati nel pannello. Questi dati bastano per identificare l’operazione senza condividere token o credenziali.

## Lavoro offline, conflitti e documenti

- Offline puoi usare viaggi, informazioni e file già presenti sul dispositivo. Quando torna la rete, il motore riprende dalla coda se la sessione è ancora autorizzata. Con l’app aperta, la verifica periodica è di circa 30 secondi e può rallentare in caso di errori o quote API.
- **Modifiche da riconciliare** compare quando due versioni dello stesso campo o una modifica e un’eliminazione concorrenti richiedono una scelta. Apri il confronto e salva la variante desiderata. Le modifiche compatibili sono integrate in automatico. Se un editor è aperto, la bozza resta visibile fino al salvataggio.
- In modalità **Download automatico dei documenti**, Ithaca scarica gli originali quando riceve i metadati. Se la disabiliti, apri un allegato e premi **Scarica documento**. L’impronta SHA-256 e la dimensione vengono verificate prima di salvare in IndexedDB. I documenti scaricati si aprono offline.
- Ogni tipo di file resta archiviabile. **Scarica originale** usa il nome originale. **Condividi** compare quando il dispositivo accetta il formato. Video e audio si riproducono con i controlli nativi se il browser dispone del codec. Aggiorna entrambi i dispositivi alla 2.0.2 prima di usare i nuovi formati.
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

1. Apri la 2.0.2 pubblicata oppure un’origine di prova autorizzata in due profili indipendenti. Nelle impostazioni Drive completa il consenso Google per lo stesso account. La sezione **Collaudo Drive con dati sintetici** è disponibile prima di associare gli archivi dei viaggi.
2. Nella sessione A scegli **Crea e verifica la prova**. In Google Drive apri `ITHACA — Collaudo sintetico` e controlla il viaggio di prova, `Documenti` e `_sync`. La prova carica un TXT, un CSV, un binario senza estensione e il registro JSON. Conserva gli ID e le impronte SHA-256 riportati nel pannello.
3. Nella sessione B incolla l’ID della cartella di prova e premi **Verifica la prova esistente**. Controlla che coincida ogni ID e che la verifica rilegga tutte le impronte. La seconda sessione legge le stesse risorse già create.
4. Per collaudare la coda e la sincronizzazione completa, usa un account Google di prova abilitato all’OAuth e due profili vuoti. In A crea `Cina` senza file e conferma il collegamento a ITHACA. Usa il link del viaggio per verificare fisicamente `Documenti` e `_sync`. Collega B alla stessa radice.
5. In A carica PDF, DOCX, ZIP e PKPASS sintetici, con due file diversi dallo stesso nome. Verifica i conteggi e le copie in `Documenti`. Scarica gli originali in B e confronta le impronte, ad esempio con `Get-FileHash -Algorithm SHA256 -LiteralPath 'file-sintetico'`. In B aggiungi una nota e verifica la sua comparsa in A. Rinomina `Cina`, crea offline `Sud America`, torna online e sincronizza due volte. Verifica che l’ID di `Cina` sia invariato e che il numero di cartelle e documenti coincida.
6. Conserva gli ID effettivi dall’URL di Drive, le impronte e l’esito di ogni passaggio. Per un errore, usa il codice HTTP e la fase nelle impostazioni. Se consulti la scheda Rete del browser, registra solo metodo, percorso senza query e stato HTTP. A prova conclusa puoi spostare nel cestino le sole risorse sintetiche.

## Collaudo su iPhone fisico

1. Con Safari apri l’URL abituale e aggiungi Ithaca alla schermata Home. Apri la PWA installata e verifica che il popup termini con l’account dedicato visibile. Ripeti dopo chiusura e riapertura, dopo scadenza del token e dopo revoca dal pannello account Google.
2. Ripeti lo scenario sintetico tra computer e iPhone e, se disponibili, tra due iPhone. Prova download automatico e a richiesta. Apri un PDF e verifica in modalità aereo che il file scaricato funzioni e che un file remoto ancora assente mostri lo stato corretto.
3. In modalità aereo aggiungi una nota, un allegato sintetico e una spesa. Chiudi e riapri la PWA. Ripristina la rete, ricollega se richiesto e controlla che gli altri dispositivi ricevano ciascuna modifica una sola volta.
4. Aggiorna una PWA 1.0.2 con dati sintetici già presenti. Confronta viaggi, note, documenti, anteprime, colori e preferenze prima e dopo l’aggiornamento. Verifica anche **Condividi → Salva su File** per un backup se iOS lo offre.
