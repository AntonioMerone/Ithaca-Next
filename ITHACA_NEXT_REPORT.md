# Report di consegna Ithaca Next 3.0.0

## Google Drive diretto e migrazione

La PWA usa Google Identity Services e l’API Drive con il client OAuth web esistente e lo scope `drive.file`. L’associazione dell’account e gli identificativi delle risorse sono persistenti. Il token Google rimane in memoria. Scollegare o cambiare account conserva viaggi, originali locali e code distinte. L’aggiornamento dalla 2.2.0 conserva anche i dati e le modifiche locali dei viaggi invitati, che tornano sincronizzabili quando l’utente accetta il nuovo link Drive dello stesso viaggio. La configurazione e il pacchetto della 3.0.0 sono statici e il codice del vecchio gateway resta nella cronologia Git.

Gli upload resumable passano direttamente a Google, in blocchi da 1 MiB. Il client interpreta la risposta intermedia HTTP 200 con override 308 e usa l’intervallo confermato da Drive. Conferma dimensione e SHA-256 prima di registrare l’originale come trasferito. I viaggi invitati leggono il solo `_sync` della cartella selezionata e gli allegati sotto il relativo `Documenti`. I permessi Editor e la revoca sono gestiti da Google Drive. Ithaca supporta le resource key e può usare Google Picker con una chiave browser limitata e configurata. [Upload resumable](https://developers.google.com/workspace/drive/api/guides/manage-uploads) · [Resource key](https://developers.google.com/workspace/drive/api/guides/resource-keys)

## Collaudo reale

Il pulsante della PWA ha aperto il popup OAuth Google in Edge. Per il collaudo dei file è stato riutilizzato un token Google ottenuto tramite l’autorizzazione già disponibile. Nel profilo temporaneo sono state verificate la radice ITHACA esistente, una nuova cartella viaggio sintetica con `Documenti` e `_sync`, il caricamento diretto di TXT, PDF e di un file senza estensione trasferito in più blocchi, con confronto SHA-256. Gli originali scaricati si sono aperti nel visualizzatore. Google ha confermato la creazione e la rimozione del permesso Editor tramite link sulla sola cartella sintetica, poi spostata nel cestino.

Il consenso interattivo e lo scambio effettivo con un secondo account Google restano da collaudare. Google non ha restituito una resource key per la cartella sintetica reale. La trasmissione della chiave, la lettura e scrittura tra due identità, l’isolamento e la revoca sono verificati nelle prove con Drive simulato. Se il secondo account vede la cartella in Drive ma l’API nega i contenuti, bisogna autorizzare i file necessari con Picker o con l’integrazione **Apri con Ithaca**. Lo scope resta `drive.file`. [Configurazione e collaudo a due account](ITHACA_GOOGLE_DRIVE_SETUP.md)

## Regressioni e pacchetto

Sono passate 17 prove di dominio e 27 verifiche Edge con dati sintetici, contando la ripetizione mirata dei due casi aggiornati per il flusso Google e i link Drive. Le prove hanno verificato cambi account, recupero degli allegati locali, inviti multipli, ripresa offline, antecedenti del registro, backup e aggiornamenti dalla 1.0.2 alla 2.2.0. La migrazione dalla 2.2.0 ha conservato anche il viaggio invitato e la coda pendente, rimuovendo il vecchio codice di invito dal profilo di prova.

`npm.cmd run release:static` ha generato 255 file e 239 risorse in precache. Il pacchetto ha superato la verifica HTTPS locale su `/Ithaca-Next/`, l’avvio offline e il controllo di `.nojekyll`. I valori riservati verificati sono assenti dall’artefatto. `.env` e `worker/.dev.vars` restano esclusi da Git.

## Pubblicazione e dismissione

L’artefatto per GitHub Pages è in `dist/ithaca-next/`. Worker, D1 e archivio Drive della 2.2.0 restano disponibili. La dismissione va eseguita dopo il collaudo con il secondo account, la sostituzione degli inviti e la riconciliazione delle code sui dispositivi interessati. [Pubblicazione](README.md#pubblicazione-statica-https) · [Dismissione](ITHACA_GOOGLE_DRIVE_SETUP.md#dismissione-dellinfrastruttura-22)

## Cronologia della versione 2.2.0

## Sincronizzazione e causa del blocco

La copia pubblicata su GitHub Pages aveva `officialEndpoint` vuoto, quindi l’archivio ufficiale non riceveva le modifiche locali. Il Worker rispondeva HTTP 503. Con la stessa autorizzazione Google, il rinnovo diretto funzionava, mentre il runtime Cloudflare rifiutava `redirect: 'error'` alla data di compatibilità configurata. La 2.2.0 imposta l’endpoint ufficiale e usa redirect manuali lato Worker, senza inoltrare segreti o seguire redirect. Per gli upload a blocchi il Worker può rispondere HTTP 202 durante la ripresa, che il client interpreta come l’HTTP 308 previsto dal protocollo Drive. [Compatibilità dei redirect Cloudflare](https://developers.cloudflare.com/changelog/post/2026-11-28-fetch-redirect-error/) · [Upload resumable di Google Drive](https://developers.google.com/workspace/drive/api/guides/manage-uploads)

La coda IndexedDB, il registro `_sync`, gli ID e le impronte SHA-256 sono riutilizzati. Alla prima associazione, la coda include anche gli allegati già salvati sul dispositivo. I file vengono caricati in `Documenti` sotto il relativo viaggio, con blocchi da 1 MiB. Si applicano le quote di archiviazione e i limiti reali di browser, Drive e Cloudflare Free. [Quote Workers](https://developers.cloudflare.com/workers/platform/limits/)

## Collaborazione e anteprime

- Il proprietario genera, copia, condivide e revoca il link dal Riepilogo. D1 conserva l’impronta dell’invito e il riferimento alla singola cartella. Il Worker verifica l’invito a ogni richiesta, limita gli accessi alla gerarchia di quel viaggio e respinge le operazioni che ne chiedono l’eliminazione. La revoca interrompe le richieste successive e lascia intatte le copie locali.
- Un profilo può accettare più viaggi con inviti indipendenti. La coda dei viaggi invitati riutilizza le transazioni e le regole dei conflitti, separandosi dall’archivio personale. I log condivisi vengono letti per singolo viaggio e la frequenza e il numero di richieste restano soggetti alle quote Cloudflare Free. Il proprietario può sostituire da un altro dispositivo un link di cui non conserva più il valore.
- Il popup mostra disponibilità, stato remoto e download dell’originale. Le anteprime di DOCX e XLSX leggono solo i dati testuali o tabellari necessari. I documenti HTML attivi e i formati legacy non supportati offrono il download diretto. I limiti di memoria delle anteprime non limitano gli allegati archiviabili.

## Verifiche sull’infrastruttura reale

La migrazione `0001_invites.sql` è stata applicata a D1. Il Worker esistente è stato aggiornato alla versione Cloudflare `9e7275e2-555f-4154-a76d-128930cd4490` e ha aperto la radice ITHACA già autorizzata. Con dati sintetici ha creato `Documenti` e `_sync`, caricato e riletto TXT, PDF e un file senza estensione inviato in più blocchi, verificando le SHA-256. Sono stati verificati accettazione dell’invito, esclusione di un viaggio estraneo, lettura dal lato proprietario di una nota scritta come invitato e rifiuto delle richieste dopo la revoca. Un profilo Edge isolato ha aperto il link e il TXT dalla build statica contro il vero Worker e ha salvato una nota verificata su Drive. Le sole cartelle sintetiche sono state spostate nel cestino. Il collaudo del Worker ha riutilizzato l’autorizzazione Google esistente. [Worker ufficiale](https://ithaca-next-drive.ithacamemory.workers.dev)

## Verifiche automatiche e pacchetto statico

- 19 prove di dominio e 26 prove Edge superate con dati sintetici. Le prove browser automatizzate simulano Google dietro il Worker. Verificano più inviti, modifiche del viaggio durante l’uso offline e invio alla riconnessione, revoca, TXT, PDF con zoom, DOCX, XLSX con più fogli e CSV. Gli aggiornamenti da 1.0.2, 2.0.1, 2.0.2 e 2.1.0 hanno conservato dati locali, file e coda dove presente.
- La ripetizione mirata ha verificato la sincronizzazione dei documenti allegati prima del collegamento ufficiale e la convivenza di viaggi accettati tramite invito e viaggi propri impostati su **Solo memoria locale**.
- `npm.cmd run release:static` ha generato 254 file, con 238 risorse in precache. La verifica HTTPS locale su `/Ithaca-Next/` ha controllato scope PWA, moduli SHA-256, avvio offline, `.nojekyll` ed esclusioni. I valori riservati sono assenti dal pacchetto. `.env` e `worker/.dev.vars` risultano esclusi da Git.

Il frontend 2.2.0 resta da pubblicare su GitHub Pages tramite il commit e il push manuali descritti nel README. [Pubblicazione statica](README.md#pubblicazione-statica-https)

## Cronologia della versione 2.1.0

## Integrazione e associazione degli archivi

- L’archivio ufficiale è la modalità iniziale della PWA. Un Worker Cloudflare riceve il codice Ithaca alla prima associazione, emette una sessione per il dispositivo e accede a Google Drive con un refresh token conservato lato server. Verifica l’identità Google a ogni rinnovo e accetta solo richieste autenticate dirette alla radice ITHACA e alla sua gerarchia di viaggi. [Google OAuth lato server](https://developers.google.com/identity/protocols/oauth2/web-server) · [Segreti dei Cloudflare Workers](https://developers.cloudflare.com/workers/configuration/secrets/)
- Il protocollo Drive, il registro `_sync`, gli ID e la coda IndexedDB sono riutilizzati. Le chiamate di sincronizzazione passano al Worker attraverso il client Drive esistente. Gli upload resumable passano in blocchi da 1 MiB e il Worker restituisce biglietti cifrati associati alla sessione del dispositivo. L’URL di upload Google e i token Google rimangono lato server. I download sono in streaming dal Worker. Gli originali vengono verificati con SHA-256 come nella 2.0.2.
- Nelle impostazioni avanzate si può scegliere il Drive personale con l’OAuth esistente oppure sospendere la sincronizzazione con **Solo memoria locale**. La modalità locale lascia disponibile la coda per un’eventuale riattivazione dello stesso archivio. Per collegare una radice o un account diverso da quello già associato si usa un profilo browser separato. Il registro e le sue modifiche pendenti sono legati al loro archivio di origine.
- Worker e utilità di autorizzazione sono in `worker/`. Il client ufficiale è in `src/sync/official.js`, con integrazione nei moduli `engine`, `storage`, `config` e `drive-client` e nel pannello Drive. Origine, scope PWA, manifest e schema IndexedDB restano quelli esistenti. Il pacchetto statico include `.nojekyll` e la nuova precache.

## Verifiche di sicurezza e preparazione alla pubblicazione

Il controllo della cronologia Git visibile non ha trovato file di configurazione riservati né occorrenze dei formati cercati per Client Secret Google, refresh token e chiavi private. `.env.example` contiene solo nomi e valori pubblici o vuoti. I file `.env` e `.dev.vars` sono ignorati. L’artefatto per GitHub Pages contiene le risorse pubbliche della PWA. Le credenziali effettive e lo stato dell’audience OAuth della console Google non sono disponibili in questo ambiente.

Wrangler ha compilato il Worker in modalità `--dry-run`, senza pubblicarlo. **Il collaudo con Google Drive reale rimane aperto.** L’amministratore deve confermare lo stato OAuth, autorizzare l’account ufficiale, pubblicare il Worker e impostarne l’URL pubblico nella PWA. L’app resta operativa in locale finché il collegamento ufficiale non viene attivato. [Attivazione e prova su due dispositivi](ITHACA_GOOGLE_DRIVE_SETUP.md#attivazione-dellarchivio-ufficiale)

## Esito delle regressioni 2.1.0

- **18 prove di dominio superate**, comprese le 15 della 2.0.2. I nuovi casi verificano autorizzazione, rinnovo simulato del token Google, isolamento della cartella ITHACA, ripresa degli upload e integrità degli originali.
- **24 prove Edge superate**, comprese le 22 della 2.0.2. Con Google simulato, due profili indipendenti hanno verificato il recupero dei viaggi, l’invio in entrambe le direzioni, la ripresa della coda offline e la riapertura senza login Google. Un terzo profilo ha verificato il rifiuto del collegamento a un archivio diverso. Gli aggiornamenti dalla 1.0.2, 2.0.1 e 2.0.2 hanno conservato record e file offline, oltre ad associazione e coda dove presenti. Per il PDF sintetico da 260 MiB è stato adeguato il tempo di attesa del test dopo un timeout durante il salvataggio.
- **Verifica statica HTTPS superata** su `/Ithaca-Next/` con un server locale. Il pacchetto contiene 252 file, di cui 236 risorse in precache. Il test ha verificato scope e avvio offline, risposta 404 per configurazioni riservate, esclusione dei sorgenti del Worker e disponibilità dei moduli SHA-256.

## Cronologia della versione 2.0.2

## Diagnosi della sincronizzazione

Gli otto file pubblici controllati su GitHub Pages, compresi configurazione OAuth, motore e client Drive e precache, hanno restituito HTTP 200 e coincidono byte per byte con il commit 2.0.1 `9898b99`. Nella sessione reale già aperta in Brave, le impostazioni 2.0.1 mostravano **Google Drive scollegato** e il pulsante **Collega Google Drive**. In quel profilo mancava l’associazione con ITHACA, quindi il motore non poteva creare le cartelle. In Edge isolato, Google Identity Services ha restituito HTTP 200 e il popup ha raggiunto la pagina di accesso Google. L’app usa lo scope `drive.file` e verifica l’account tramite `about.get`. Le risorse private sono verificabili dopo il consenso. [Produzione Ithaca Next](https://antoniomerone.github.io/Ithaca-Next/) · [Ambiti OAuth Drive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

Un secondo difetto riguarda l’ordine delle operazioni nella 2.0.1. La creazione delle cartelle avveniva dopo una lettura obbligatoria di `changes.list`. Se quella chiamata falliva, la coda locale rimaneva valida ma la creazione delle cartelle non partiva. Nella 2.0.2, verificato l’archivio associato, il motore crea le cartelle dei viaggi pendenti prima di leggere il registro. Il test intercetta un errore 403 nella lettura e verifica che `Cina`, `Documenti` e `_sync` esistano già. Quel test conferma il difetto nel codice senza attribuire un errore HTTP al profilo Brave.

## Risultato e compatibilità

- Entrambi i selettori archiviano tutti i formati del sistema, compresi file binari sconosciuti, senza estensione e da zero byte. Il Blob conserva i byte originali, il MIME utilizzabile, il nome originale e le associazioni. SHA-256 è calcolata a blocchi per i nuovi documenti. Le anteprime usano PDF.js e i visualizzatori nativi supportati. HTML e altri contenuti attivi restano allegati scaricabili.
- Drive usa `ITHACA/<viaggio>/Documenti` per i file e `ITHACA/<viaggio>/_sync` per il registro immutabile. I vecchi allegati in `Immagini` vengono trasferiti attraverso il cambio della cartella padre, con lo stesso ID e senza eliminare risorse. Caricamenti resumable, ID pregenerati e confronti di dimensione e SHA-256 proteggono la ripresa e la deduplicazione. [Upload Drive](https://developers.google.com/workspace/drive/api/guides/manage-uploads)
- Il pannello mostra account, archivio, cartelle confermate, copie locali, conteggi confermati, file in attesa, attività e diagnostica HTTP. I link usano gli ID restituiti da Drive. La prova sintetica opzionale mostra anche gli ID dei file e le impronte rilette.
- Schema IndexedDB 3, manifest, scope e formati ZIP singolo e in più parti vengono riutilizzati. La 2.0.1 applicava un filtro MIME anche alla lettura. I dispositivi collegati devono essere aggiornati alla 2.0.2 prima di condividere i nuovi formati. I limiti pratici dipendono dal dispositivo e dalla quota Drive. La visualizzazione e la condivisione dipendono anche dai codec e dalle funzioni disponibili sul sistema.

## File interessati

- Allegati e integrità in `src/model.js`, `src/files.js`, `src/db.js`, `src/backup.js`, `src/zip-index.js` e `src/zip-write.js`.
- Sincronizzazione e protocollo in `src/sync/{archive,drive-client,engine,operations,storage}.js`. Selettori, anteprime e pannello in `src/views/{documents,items,drive}.js` e autorizzazione CSP dei media locali in `index.html`.
- Versione e release in `src/preferences.js`, `package.json`, `package-lock.json` e `sw-assets.js`. Prove in `tests/{browser,drive-fixture,universal.test}.mjs`. Guide in `README.md` e `ITHACA_GOOGLE_DRIVE_SETUP.md`.

## Collaudo reale ancora da completare

La verifica della pagina pubblica e dell’apertura del popup è reale. La creazione di risorse private, la rilettura degli originali da una seconda sessione, la propagazione di una modifica e il controllo dei duplicati sul servizio reale richiedono l’autorizzazione interattiva. La procedura parte da un archivio sintetico separato e produce identificativi e impronte verificabili. [Collaudo Google Drive](ITHACA_GOOGLE_DRIVE_SETUP.md#collaudo-reale-isolato)

## Esito delle regressioni 2.0.2

- **15 prove di dominio e 22 prove Edge superate**, incluse le regressioni della 2.0.1. Il nuovo scenario ha verificato in due profili isolati le cartelle di un viaggio vuoto, il trasferimento di originali eterogenei, i nomi duplicati con contenuti diversi, la migrazione da `Immagini` con lo stesso ID, il download senza anteprima, l’anteprima PDF con MIME generico e l’audio WAV nativo. Drive e OAuth sono simulati in questi test.
- L’aggiornamento dalla 2.0.1 ha confrontato record, impronte degli allegati e copertine, preferenze, associazione Drive e operazioni pendenti prima e dopo l’aggiornamento. I dati sono rimasti consultabili offline. È passata anche la regressione di migrazione dalla 1.0.2.
- `npm run test:static` ha verificato HTTPS sul percorso `/Ithaca-Next/`. L’artefatto locale contiene **251 file**, inclusa `.nojekyll`, e la precache comprende **235 risorse**. Commit e pubblicazione restano a carico dell’utente.

## Cronologia della versione 2.0.1

## Guasto riprodotto su GitHub Pages

In un profilo Edge temporaneo, [l’URL di produzione](https://antoniomerone.github.io/Ithaca-Next/) mostrava ancora «Apertura di Ithaca…». `index.html`, `src/app.js`, `sw.js` e `sw-assets.js` corrispondevano alla build pubblicata dal commit `afe661a`. Le richieste ai moduli `vendor/noble-hashes-2.2.0/_md.js` e `vendor/noble-hashes-2.2.0/_u64.js` restituivano HTTP 404. Il nuovo import statico per gli allegati Drive rendeva i due file necessari alla valutazione del modulo d’ingresso. In quel profilo l’esecuzione si fermava prima di aprire IndexedDB, inizializzare Drive, richiedere OAuth o registrare il service worker. Entrambi i file mancanti figuravano anche nella precache e avrebbero impedito la preparazione offline della nuova release. L’esclusione dei nomi che iniziano per `_` corrisponde al comportamento predefinito di Jekyll. [Regole di Jekyll](https://jekyllrb.com/docs/structure/) · [Distribuzione statica di GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

Il confronto SHA-256 ha incluso le 234 voci di precache e i due script del service worker. Tutte le 234 risposte HTTP 200 coincidevano con i byte del commit. Le sole due differenze erano i 404 dei moduli sopra indicati.

## Correzione 2.0.1

- `.nojekyll` è presente sia alla radice del repository sia nell’artefatto. Il caricamento SHA-256 dall’integrazione Drive è differito fino al trasferimento di un allegato.
- L’entry point `src/app.js` resta stabile anche quando il browser ha ancora l’HTML della 2.0.0. Registra le fasi dei moduli, di IndexedDB e dell’interfaccia. Un errore di caricamento mostra un messaggio e il comando di ricarica. Se l’attesa si prolunga, la diagnostica indica la fase corrente.
- Il router apre l’interfaccia dopo la lettura locale. La lettura dello stato Sync inizia successivamente. Google Identity Services viene richiesto dalla schermata Drive come prima. L’aggiornamento mantiene origine, manifest, scope, schema 3 e archivio IndexedDB esistente.
- Le verifiche mirate coprono un archivio vuoto, una lettura Sync sospesa, Google Identity Services indisponibile, riapertura offline con un viaggio persistito e compatibilità della shell 2.0.0. Il collaudo HTTPS locale usa `/Ithaca-Next/` e verifica i due file SHA-256, l’inclusione nella cache e l’hash di un campione calcolato offline.

In una prova separata, un profilo Edge ha aperto l’URL esatto di produzione con le richieste intercettate e servite dall’artefatto locale 2.0.1. La homepage si è aperta anche simulando la stessa esclusione dei due moduli SHA-256. Questa prova verifica i percorsi e l’indipendenza dell’avvio locale. La verifica della 2.0.1 servita da GitHub Pages resta da effettuare dopo la pubblicazione.

## Esito delle regressioni 2.0.1

- `npm test` ha superato **14 prove su 14**. `npm run test:browser` ha superato **20 prove su 20** in Edge, compreso Drive simulato in due profili indipendenti.
- L’aggiornamento dalla build 1.0.2 ha mostrato il messaggio previsto quando un’altra scheda teneva aperto IndexedDB. Dopo la sua chiusura, lo schema è passato da 2 a 3. Record, impronte dei Blob, preferenze, manifest e icone sono stati verificati con riapertura offline.
- `npm run test:static` ha superato il collaudo HTTPS su `/Ithaca-Next/`. L’artefatto `dist/ithaca-next/` contiene 251 file e la precache comprende 235 risorse. I file dell’artefatto corrispondono ai sorgenti.

## Cronologia della versione 2.0.0 — Google Drive Sync

## Sincronizzazione e archivio locale

- **Local-first.** IndexedDB `ithaca-next` passa dallo schema 2 al 3 aggiungendo store per associazione, journal, coda, revisioni, conflitti, metadati remoti e trasferimenti. I salvataggi condivisi e le rispettive operazioni sono atomici. L’app resta utilizzabile offline e senza associazione Drive. Manifest, scope relativo, preferenze locali e record esistenti sono riutilizzati.
- **OAuth e Drive.** Google Identity Services richiede `drive.file`. L’identità restituita da Drive è associata alla radice scelta. L’access token rimane nella pagina e viene scartato alla disconnessione o alla scadenza. La prova tecnica consente a due sessioni di verificare JSON e documento in una cartella sintetica separata.
- **Protocollo 1.** Risorse marcate con `appProperties` per archivio, tipo, viaggio, identificativo logico e, per i Blob, impronta SHA-256. `_sync/<id-operazione>.json` contiene dispositivo, timestamp e mutazioni con revisione causale di base. Le operazioni sono immutabili, deduplicate per ID e caricate con ID Drive pregenerato. La lettura iniziale ottiene il cursore prima dell’elenco e applica le pagine Changes prima di avanzare il cursore. La risoluzione esplicita produce una nuova revisione. Lo stesso registro contiene le eliminazioni.
- **Documenti e backup.** Gli upload riprendono a blocchi nella sessione attiva. Le impronte proteggono la copia originale prima di renderla disponibile offline. L’utente può scaricare in automatico, scaricare a richiesta o rimuovere soltanto la copia locale. ZIP v1 e v2 mantengono formato e verifiche. La preparazione richiede la disponibilità degli originali e i viaggi ripristinati attendono una conferma prima della pubblicazione su Drive.

## Verifiche della 2.0.0

La baseline 1.0.2 ha superato 10 prove di dominio, 17 prove browser e la distribuzione statica HTTPS con 241 file prima dell’intervento. La 2.0.0 include 234 risorse in precache e 249 file nell’artefatto statico.

| Verifica | Evidenza |
| --- | --- |
| Dominio | 14 prove con Node.js 24.11.1. Dieci regressioni esistenti e quattro prove su registro causale, eliminazione concorrente, impronte divergenti e riferimenti invalidi. |
| Edge con Drive simulato | Due profili indipendenti con IndexedDB separati. Autorizzazione, prova tecnica sintetica e lettura dalla seconda sessione, anteprima locale/remota, Cina e Sud America creato offline, rinomina con ID invariato, nota, soggiorno, importo e colore, originale PDF con SHA-256 verificata e rifiuto della copia alterata, upload e download interrotti, quota Drive, rollback locale, conflitto offline e sua risoluzione, cancellazioni anche con modifiche in coda, token revocato, account diverso e importazione su conferma. |
| Regressioni Edge | Conservate le 17 prove funzionali che coprono i layout, la consultazione offline, l’aggiornamento della PWA, la migrazione IndexedDB, il PDF sintetico da 260 MiB, lo ZIP oltre 250 MB, i backup in parti e la condivisione nativa simulata. |
| Aggiornamento reale dalla build 1.0.2 | Il test serve il commit `19555ad` e lo aggiorna sullo stesso indirizzo alla 2.0.0. Confronta integralmente record, Blob e relative impronte, preferenza valutaria, rotazione colori e identità del manifest. Verifica lo schema 2 → 3 e l’avvio offline con il logo e le icone originali. |
| Distribuzione HTTPS | La suite verifica l’artefatto locale `dist/ithaca-next/`, la registrazione PWA sotto il percorso del progetto, la cache offline e le esclusioni di backup, test, dipendenze e file temporanei. L’origine OAuth configurata pubblicamente è `https://antoniomerone.github.io`. |
| Google Drive reale e iPhone fisico | In attesa dell’autorizzazione interattiva Google e della prova su iPhone. La registrazione dell’origine nella console Google Cloud resta da verificare. La guida separa prova tecnica, collaudo funzionale con due sessioni e verifiche standalone su iPhone. |

## File della 2.0.0

- Moduli Drive in `src/sync/{config,google-auth,drive-client,archive,engine,operations,storage}.js`. Integrazione locale in `src/db.js` e `src/app.js`.
- Impostazioni Drive in `src/views/drive.js`. Integrazioni nel visualizzatore, nei backup, negli editor e negli indicatori in `src/views/{documents,settings,items,notes,trips}.js` e `src/ui.js`.
- Configurazione e build in `index.html`, `src/preferences.js`, `package.json`, `package-lock.json`, `sw.js` e `sw-assets.js`.
- Prove e dati sintetici in `tests/{browser,drive-fixture,static-https,sync.test}.mjs`. Istruzioni operative in `README.md` e `ITHACA_GOOGLE_DRIVE_SETUP.md`.

## Impostazioni e indicatore

[Impostazioni Drive con account sintetico](screenshots/12-google-drive-impostazioni.png) · [Indicatore nel Riepilogo di Cina](screenshots/13-google-drive-indicatore.png)

## Limiti operativi

Il collegamento a una cartella creata fuori dall’app richiede che sia già visibile con `drive.file`. La guida spiega la differenza tra selezione per ID e concessione di accesso per file. La radice si inizializza su un solo dispositivo. Il protocollo conserva cronologia e file storici dopo le eliminazioni logiche. La cache e il registro possono quindi crescere con l’uso. Se lo spazio diventa insufficiente l’operazione interessata si ferma e i dati locali già salvati restano disponibili. Gli upload riprendono durante la sessione e riutilizzano gli stessi ID quando si ritenta dopo un riavvio. I download richiedono memoria e quota sufficienti per il Blob finale. Per l’origine e la configurazione dei popup si applica il flusso ufficiale di Google. [Guida e collaudo reale](ITHACA_GOOGLE_DRIVE_SETUP.md) · [Google Identity Services](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid)

## Storico della versione 1.0.2

## Esito delle cinque modifiche

| Intervento | Risultato |
|---|---|
| Totale spese | La terza card bianca del Riepilogo mostra il totale registrato e, quando presente, il pagato per ogni valuta. Apre Spese. Una prenotazione multi-tratta contribuisce una volta sola |
| Accesso alle Note | Note apre il campo multilinea, Salva nota e l’elenco cronologico dell’archivio esistente. Modifica, eliminazione, ricerca e conversione sono disponibili. Categorie e informazioni e Cose da fare restano due azioni secondarie |
| Anteprime nel Riepilogo | La card a tutta larghezza mostra le ultime due note con data e ora. Il popup salva nello stesso archivio. Le anteprime aprono il testo integrale nella pagina Note |
| Asset originali | Logo nell’intestazione, favicon, icona Apple e icone PWA ripresi dalla precedente Ithaca e inclusi nella precache |
| Colore del viaggio | Dieci campioni nel modulo Modifica viaggio, collegamento dal menu, anteprima in tempo reale, salvataggio e annullamento. Colore indipendente per viaggio e copertina conservata |

Il confronto con lo screenshot di riferimento conferma la testata colorata, la card bianca delle date, la tipografia, lo sfondo crema, le ombre, le icone di sezione e le quattro azioni di navigazione. Sul desktop le tre statistiche sono affiancate e i due riquadri logistici restano in due colonne. Su smartphone la spesa va a tutta larghezza sotto le due statistiche delle date. La card Note precede Voli e trasporti e Dove dormi.

## Asset ufficiali

Copiati dalla cartella `assets/icons` della precedente Ithaca con SHA-256 coincidente per ciascun file. Sono `favicon-32x32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `maskable-192.png` e `maskable-512.png`. L’immagine `icon-512.png` coincide byte per byte con `assets/brand/ithaca-logo.png` e viene usata anche come logo nell’intestazione. Tutti gli asset necessari sono stati reperiti.

## File modificati

- Interfaccia e comportamento in `src/app.js`, `src/views/trips.js`, `src/views/notes.js`, `src/views/search.js` e `assets/app.css`.
- Palette dei viaggi in `src/model.js`. Versione in `src/preferences.js`, `package.json` e `package-lock.json`.
- Branding in `assets/`, riferimenti in `index.html` e `manifest.webmanifest`, elenco e versione della cache in `sw-assets.js`.
- Verifiche in `tests/browser.mjs`, `tests/domain.test.mjs` e `tests/server.mjs`. Documentazione in `README.md` e in questo report. Sei catture di rilascio sono elencate nella sezione Screenshot.

## Intervento di archiviazione e backup

- I documenti continuano a essere salvati come Blob originali in IndexedDB. I 50 MB per allegato sono stati rimossi. La capacità effettiva dipende dalla quota del browser e dal dispositivo. L’app controlla lo spazio stimato, intercetta gli errori di quota e memoria e conserva scritture e rimozioni transazionali.
- Il tetto di 250 MB per lo ZIP è stato rimosso. La scrittura conserva fflate e il formato v1 per lo ZIP singolo. CRC e SHA-256 vengono calcolati a blocchi da 256 KiB. I dati dei documenti nel file ZIP sono composti da Blob originali o loro porzioni.
- Il backup v2 in più parti separa un indice e parti di contenuto da un massimo di 64 MiB di dati ciascuna. Può suddividere anche un singolo allegato. Il ripristino ricompone i documenti per intero e verifica appartenenza, completezza, dimensioni e impronte di tutte le parti prima di scrivere.
- Il backup pronto può essere scaricato o condiviso tramite Web Share quando il browser accetta il file ZIP. La prova automatica verifica l’invocazione da un gesto dell’utente e l’alternativa disponibile dopo l’annullamento. [Web Share API, MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Share_API)
- I PDF vengono letti a intervalli dal Blob locale. Il visualizzatore conserva l’esportazione dell’originale anche quando l’anteprima non è disponibile. [PDFDataRangeTransport, PDF.js](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFDataRangeTransport.html)

## Funzionalità implementate

| Area | Risultato |
|---|---|
| I miei viaggi | Evidenza distinta del viaggio in corso e della prossima partenza, conto alla rovescia nelle card future, archivio dei passati e date indipendentemente facoltative |
| Riepilogo | Trasporti principali per tratta, soggiorni, accesso diretto agli allegati, liste compatte espandibili e griglia di quattro sezioni |
| Note e informazioni | Categorie per viaggio, suggerimenti, inserimento rapido, riordino, editor unico con tre profili, appunti convertibili e checklist aggregata |
| Itinerario | Date derivate, panoramica, località e appunti del giorno, eventi di trasporto e soggiorno, assegnazione delle attività, Da programmare, Fuori periodo e giornate storiche relative |
| Spese | Totali per valuta, importi in unità minime, residui noti, pagamenti da indicare, filtri per stato e dettaglio modificabile |
| Documenti | File multipli, relazione canonica, ricerca, filtri, rinomina, cambio associazione, esportazione e anteprima locale; condivisione nativa quando disponibile |
| Ricerca e impostazioni | Ricerca nel viaggio, valuta predefinita, suggerimenti per le categorie, stima dello spazio, persistenza e installazione |
| Backup e PWA | ZIP completo o singolo, verifiche d’integrità, ripristino atomico, importazione JSON storica, cache offline e aggiornamento controllato |

Il progetto è indipendente dalla vecchia Ithaca. I backup storici sono stati letti per verificare la conversione. Le fixture sintetiche si trovano nei test e l’app parte con un archivio vuoto. Il progetto è stato consegnato nel workspace senza operazioni di pubblicazione, commit o push.

## Decisioni di implementazione

- Il master prompt prevale sulle precedenti decisioni del Word. Il ritorno può esistere da solo, i ruoli delle tratte sono espliciti, il Riepilogo usa solo la griglia delle sezioni e le voci datate fuori viaggio restano raggiungibili in **Fuori periodo**.
- Una partenza resta senza evidenza di «Prossima partenza» quando i fusi, gli orari o le date mancanti non permettono di ordinare le tratte con certezza. Le card del viaggio con sola partenza futura mostrano il conto alla rovescia. Lo stato «in corso» usa entrambi gli estremi del periodo.
- L’itinerario mostra una finestra di giornate nel selettore, con ingresso a qualsiasi data tramite il campo data. La panoramica pagina gli intervalli lunghi. Lo spostamento tra giornate conserva la durata degli intervalli.
- Il visualizzatore PDF usa PDF.js locale con rendering su canvas, accesso esplicito alla provenienza e download dell’originale. Le immagini HEIC/HEIF dipendono dai codec del browser. [PDF.js, compatibilità dei browser](https://github.com/mozilla/pdf.js/wiki/Frequently-Asked-Questions)
- Il backup ZIP usa fflate per la scrittura e noble-hashes per mantenere l’impronta SHA-256 compatibile con i backup esistenti senza leggere per intero gli allegati. [fflate](https://github.com/101arrowz/fflate) · [noble-hashes](https://github.com/paulmillr/noble-hashes)
- Le categorie e le informazioni si riordinano con **Sposta su** e **Sposta giù**. I suggerimenti gestiti nelle impostazioni modificano le proposte future.

## Compatibilità storica

L’adattatore supporta i backup JSON Ithaca **1, 3 e 4**. Il collaudo della versione 1.0.0 aveva verificato dieci file storici disponibili. La suite di regressione di questo intervento ha usato esclusivamente fixture sintetiche, compreso uno ZIP v1 con impronte SHA-256 generate tramite Web Crypto.

I gruppi diventano categorie del viaggio. L’adattatore preserva i profili, le tratte, le informazioni economiche, le checklist, gli appunti, le fotografie incorporate decodificabili e i metadati delle giornate relative. Gli elementi senza una conversione diretta restano consultabili nei **Dati originali di Ithaca**. Il report mostrato prima dell’importazione segnala anomalie e può essere salvato come file di testo. Per verificare una versione storica diversa occorre un suo backup rappresentativo.

## Test automatici di dominio

La baseline 1.0.1 ha superato **9 prove su 9** prima dell’intervento. La 1.0.2 ha superato **10 prove su 10** con Node.js 24.11.1. La nuova prova verifica il round trip ZIP con nuovi colori, ordine cronologico delle note e copertina byte per byte. Sono state rieseguite tutte le prove su date, costi, ricerca, archivi corrotti, backup in parti e migrazione JSON.

## Collaudo browser

Microsoft Edge 158.0.4370.61 su Windows. Baseline 1.0.1 **13 su 13**. Versione 1.0.2 **17 su 17**.

| Controllo | Esito |
|---|---|
| 320, 375, 390, 430, 768 e 1280 px | Sei prove superate. Creazione con solo ritorno, inserimento rapido consecutivo, nomi lunghi, ricerca, ritorno esplicito, cronologia del browser e controllo dell’overflow |
| Proiezioni e offline | Riepilogo, spese per valuta, itinerario, documenti, caricamento multiplo offline, anteprima PDF con cambio pagina, download con confronto SHA-256, rinomina e reimportazione ZIP senza sovrascrittura |
| Note e integrità | Categorie indipendenti, checklist, conversione di un appunto, spostamento in Generale, cancellazioni correlate di informazioni e viaggi |
| IndexedDB | Migrazione da schema 1 a 2. Quota stimata insufficiente, `QuotaExceededError` e `RangeError` di memoria iniettati durante la seconda scrittura binaria. Rollback verificato sull’IndexedDB reale |
| Documenti e ZIP grandi | PDF multipagina sintetico da circa 260 MiB. Caricamento, anteprima, eliminazione con scomparsa del Blob e azzeramento del conteggio documentale, backup ZIP oltre 250 MB e ritorno al file originale con la stessa SHA-256, tutto offline |
| Esportazione alternativa e condivisione | Errore di memoria iniettato durante la composizione dello ZIP, ripiego in più parti, rifiuto del ripristino incompleto, ripristino completo con impronta intatta e chiamata a Web Share simulata da un gesto attivo |
| Editor e pagamenti | Trasporto con due tratte e un costo, modifica del pagamento, validazione inline delle date e compressione della copertina |
| Aggiornamento | Requisiti di installabilità accettati da Edge in un profilo temporaneo, avviso di nuova versione, aggiornamento sospeso durante la modifica, riapertura offline con i dati salvati |
| Spese nel Riepilogo | Totale zero, EUR e JPY separati, pagato, assenza di doppio conteggio, apertura di Spese e aggiornamento dopo inserimento, modifica ed eliminazione |
| Note e popup | Apertura diretta, salvataggi consecutivi, rifiuto di testo vuoto, ordine, modifica con data originale, eliminazione, anteprime sincronizzate, ricerca e collegamenti secondari. Popup visibile e utilizzabile a 320 × 360 px con campo focalizzato |
| Colori | Dieci colori verificati, contrasto del gradiente con il testo, anteprima, annullamento, aggiornamento di homepage e testata, ricaricamento, indipendenza dei viaggi e corrispondenza dei Blob delle copertine |
| Aggiornamento reale 1.0.1 → 1.0.2 | Build precedente dal commit `586f226`. Stessa origine e scope. Record, impronte dei Blob, metadato di rotazione e preferenza valutaria corrispondenti. Note già salvate disponibili dopo aggiornamento e icone e logo caricati offline |

Il primo PDF grande di prova conteneva un lungo spazio di riempimento dopo l’ultimo oggetto della pagina. PDF.js lo percorreva durante l’anteprima. La fixture definitiva colloca il riempimento in uno stream PDF dichiarato e verifica entrambe le pagine. Lo spazio fisico recuperato e la pressione effettiva di memoria dipendono dal browser. Le prove misurano il rilascio del Blob da IndexedDB e simulano gli errori.

## Distribuzione statica HTTPS

La cartella `dist/ithaca-next/` contiene 241 file pubblici e licenze. La precache rigenerata include 226 risorse. La prova HTTPS locale ha verificato la versione 1.0.2, lo scope del service worker, i tipi di file, l’avvio offline e l’esclusione di archivi personali, test, temporanei, configurazione Git e `node_modules`. Il manifest conserva nome, identificativo, URL iniziale e scope della 1.0.1. Commit, push e pubblicazione manuali sono descritti nel [README](README.md#commit-e-push).

## Screenshot

[Riepilogo desktop](screenshots/10-riepilogo-desktop.png) · [Riepilogo smartphone](screenshots/02-riepilogo-mobile.png) · [Note](screenshots/03-note-mobile.png) · [Popup Aggiungi nota](screenshots/09-aggiungi-nota-mobile.png) · [Selezione del colore](screenshots/11-colore-viaggio-mobile.png) · [Homepage con viaggi di colori differenti](screenshots/01-homepage-desktop.png)

## Verifiche ancora necessarie

Il formato ZIP classico singolo ha una capacità di circa 4 GiB e Ithaca applica un massimo di 10.000 voci per ZIP. La modalità in parti gestisce questi casi entro il limite di 10.000 parti. Restano inoltre i limiti di 30 MB per i metadati JSON e 5 MB per le copertine. L’importazione ammette fino a 64 MiB di espansione per ZIP ricompressi esternamente. Gli ZIP esportati da Ithaca conservano i documenti senza ricomprimerli.

Su iPhone fisico restano da verificare l’icona sulla schermata Home, il popup con la tastiera di iOS, VoiceOver, la modalità standalone, l’anteprima di PDF grandi e HEIC, la condivisione verso File, la selezione di più parti e il comportamento con spazio o memoria effettivamente esauriti. La prova Edge del popup usa un viewport ridotto per simulare lo spazio sottratto dalla tastiera. Per ripristinare un archivio che include uno dei quattro nuovi colori serve la 1.0.2 o una versione successiva.

## Procedura su iPhone fisico

1. Rendi disponibile la cartella statica su un indirizzo **HTTPS di collaudo** raggiungibile dall’iPhone, sotto una sottocartella dedicata. L’indirizzo loopback del PC appartiene al PC.
2. Apri Ithaca in Safari con connessione. Da **Condividi** scegli **Aggiungi alla schermata Home**, attiva **Apri come app web** e avvia l’app dall’icona. [Manuale Apple per iPhone](https://support.apple.com/it-it/guide/iphone/iphea86e5236/ios)
3. Crea un viaggio di prova e carica documenti sintetici, compresi un PDF multipagina superiore a 50 MB, un PDF scansionato, un JPEG e un HEIC. Apri i PDF dall’archivio e da una graffetta del Riepilogo. Verifica cambio pagina, ritorno esplicito, esportazione in File e condivisione quando disponibile.
4. Attiva la modalità aereo, chiudi l’app e riaprila dalla Home. Controlla che l’archivio e i PDF siano accessibili. Salva un’informazione e un file, chiudi e riapri, quindi controlla che siano ancora presenti.
5. Se lo spazio lo consente, prepara uno ZIP superiore a 250 MB. Tocca **Condividi → Salva su File** e prova anche **Scarica ZIP**. Ripeti con il backup in parti. Salva l’indice e ogni parte, poi selezionali insieme in **Verifica e importa**. Controlla la seconda copia del viaggio e confronta l’impronta SHA-256 di un originale e della copia esportata.
6. Su una build successiva nello stesso ambiente, prepara un aggiornamento mentre è aperto un editor con modifiche. Verifica che il comando di aggiornamento resti disabilitato fino al salvataggio o alla chiusura dell’editor. Dopo l’aggiornamento riapri l’app in modalità aereo.
7. Nel Riepilogo tocca **Aggiungi nota**, scrivi con tastiera aperta e verifica che **Salva** e **Annulla** restino raggiungibili. Controlla l’icona del progetto nella schermata Home, VoiceOver, testo ingrandito, orientamento orizzontale e safe area. Registra modello, versione iOS e l’esito di ogni passaggio.
