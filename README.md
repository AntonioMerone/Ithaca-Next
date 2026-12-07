# Ithaca Next 2.2.0 — Viaggi condivisi e documenti

Ithaca Next organizza viaggi, informazioni, itinerari, spese e documenti in una PWA personale. L’archivio risiede in IndexedDB sul dispositivo. L’app usa HTML, CSS e JavaScript con moduli ES e funziona offline dopo la prima preparazione della cache.

Ithaca conserva nome originale, byte, tipo MIME e SHA-256 di ogni allegato. Tocca il nome per aprire il popup, verificare la disponibilità offline e scaricare l’originale. Le anteprime includono testo, PDF con navigazione e zoom, immagini, DOCX, XLSX con scelta del foglio, CSV e i formati audio e video del browser. I file già disponibili sul dispositivo si aprono offline. I formati non visualizzabili rimangono scaricabili.

L’interfaccia locale si apre appena IndexedDB è pronto. Drive prosegue separatamente. L’aggiornamento riutilizza lo stesso archivio locale e la coda esistente.

## Condividere un viaggio

Da un dispositivo associato all’archivio ufficiale, apri il Riepilogo del viaggio e scegli **Condividi viaggio**. Genera il link, copialo o usa la condivisione nativa. Chi apre il link può accettare il viaggio e modificarlo senza un account Google o il codice amministrativo. Il viaggio rimane nella homepage accanto a quelli locali e agli altri viaggi condivisi. L’accettazione attiva la sincronizzazione del viaggio invitato anche se il proprio archivio è impostato su **Solo memoria locale**.

Il link consente l’accesso anche a chi lo riceve per inoltro. **Revoca accessi** invalida il link e interrompe la sincronizzazione remota degli invitati. **Genera nuovo link** sostituisce quello precedente. Le copie già scaricate restano sui dispositivi. Solo i dispositivi associati come proprietari possono gestire il link ed eliminare il viaggio.

## Google Drive e sincronizzazione

L’archivio ufficiale è la modalità predefinita. Dopo l’attivazione del Worker da parte dell’amministratore, inserisci una volta il codice Ithaca in **Impostazioni → Google Drive e sincronizzazione**. I dispositivi accedono alla stessa cartella ITHACA e il Worker rinnova automaticamente l’accesso Google. Ogni viaggio ha `Documenti` per gli originali e `_sync` per il registro. Le preferenze di dispositivo e i suggerimenti per le categorie restano in locale.

In **Impostazioni avanzate** puoi scegliere Google Drive personale con OAuth oppure **Solo memoria locale**. Un dispositivo già associato conserva i dati e la coda del proprio archivio, anche quando sospendi la sincronizzazione. Per collegare una cartella o un account diverso usa un profilo browser separato. L’applicazione evita così di inviare dati a un altro archivio.

Le modifiche vengono registrate insieme al salvataggio locale e inviate quando Ithaca è aperta, online e autorizzata. Le modifiche indipendenti si integrano. Se due dispositivi modificano lo stesso campo, dal pannello Drive puoi confrontare le versioni. Le eliminazioni esplicite si propagano agli altri dispositivi. Per un allegato già sincronizzato puoi rimuovere soltanto la copia sul dispositivo dal menu del visualizzatore.

Mantieni almeno un backup indipendente dell’archivio. I backup completi scaricano gli allegati mancanti prima dell’esportazione. Dopo il ripristino, i viaggi appena importati restano locali fino alla conferma nel pannello Drive. [Configurazione e collaudo di Google Drive](ITHACA_GOOGLE_DRIVE_SETUP.md)

## Novità della 1.0.2

- Nel **Riepilogo** trovi il totale registrato per valuta e l’importo pagato, quando presente. La card apre **Spese**. La card **Note** mostra le due annotazioni più recenti e permette di salvarne una dal Riepilogo.
- **Note** apre direttamente il campo di scrittura e gli appunti già salvati. **Categorie e informazioni** e **Cose da fare** sono disponibili nella stessa pagina.
- Dal menu del viaggio scegli **Colore del viaggio**. Puoi provare dieci colori sulla testata e salvare o annullare la selezione. Le foto di copertina sono conservate.
- Favicon, logo e icone originali sono inclusi nella cache offline. L’aggiornamento riutilizza l’archivio locale della 1.0.1 allo stesso indirizzo.

## Avvio locale

Con Node.js 24 e PowerShell, dalla cartella del progetto:

```powershell
npm.cmd start
```

Apri [Ithaca Next in locale](http://127.0.0.1:4173/ithaca-next/). L’archivio parte vuoto. Puoi creare un viaggio o aprire **Impostazioni → Backup e ripristino**. L’app non richiede una build né l’installazione di pacchetti per l’avvio. Il server di sviluppo accetta una porta facoltativa con `npm.cmd start -- 4174`.

Il database `ithaca-next`, le preferenze `ithaca-next:*`, il manifest e le cache con prefisso legato allo scope sono dedicati a questa app. Cambiare origine (protocollo, host o porta) apre un archivio locale distinto.

## Struttura

| Percorso | Contenuto |
|---|---|
| `index.html`, `assets/`, `manifest.webmanifest` | Shell, design system, icone e manifest |
| `sw.js`, `sw-assets.js` | Cache offline per scope, aggiornamento su richiesta |
| `src/app.js`, `src/application.js`, `src/router.js`, `src/ui.js` | Avvio e diagnostica, interfaccia locale, navigazione hash e componenti |
| `src/db.js`, `src/model.js` | Schema, migrazioni, transazioni e vincoli |
| `src/sync/` | OAuth, API Drive, coda transazionale, riconciliazione e trasferimenti |
| `worker/` | Gateway Cloudflare per l’archivio ufficiale e autorizzazione amministrativa locale |
| `src/dates.js`, `src/money.js`, `src/projections.js` | Date civili, fusi espliciti, valute e viste derivate |
| `src/views/` | Schermate e azioni dell’applicazione |
| `src/files.js`, `src/backup.js`, `src/zip-index.js`, `src/legacy.js` | Allegati, convalida ZIP e adattatore JSON storico |
| `vendor/` | fflate 0.8.2, PDF.js 5.4.624, moduli SHA-256 di noble-hashes 2.2.0 e relative licenze |
| `tests/` | Fixture sintetiche, test di dominio, collaudo Edge e server di sviluppo |
| `screenshots/` | Schermate catturate dall’app con fixture sintetiche |

## Modello dati

- **Trip** ha nome, colore e date indipendentemente facoltative. La **Cover** appartiene a un viaggio e ha un Blob separato.
- **Category** appartiene a un solo viaggio. La categoria Generale è creata insieme al viaggio. I suggerimenti globali conservano le proprietà riusabili e non cambiano le categorie già create.
- **Item** è l’entità universale, associata a una categoria del viaggio. Contiene campi comuni, un costo facoltativo e i dati specializzati del profilo Trasporto o Soggiorno. Ogni tratta conserva il proprio ID, date locali, orari, fusi espliciti e ruolo facoltativo.
- **Costo** conserva `amount` e `paid` in unità minime intere, con `paid: null` per il pagamento non indicato. Il calcolo dei totali usa interi a precisione arbitraria e mantiene separate le valute. La tabella locale segue le unità minime pubblicate dall’ente di manutenzione ISO 4217. [SIX, elenco delle valute e delle unità minime](https://www.six-group.com/en/products-services/financial-information/market-reference-data/data-standards.html)
- **Note** contiene gli appunti cronologici e alimenta sia la pagina Note sia il Riepilogo. La conversione salva l’Item e rimuove l’appunto in una sola transazione. **DayMeta** conserva solo le giornate personalizzate o importate. Le giornate del periodo sono calcolate a partire dalle date del viaggio.
- **File** conserva metadati e relazione canonica `itemId` facoltativa. Il Blob originale risiede nello store `blobs`. Documenti, Riepilogo e dettaglio leggono la stessa relazione.
- I file con MIME assente o non valido sono conservati come `application/octet-stream`. Le copie Drive in `Immagini` create dalle versioni precedenti vengono spostate in `Documenti` mantenendo il loro ID. Aggiorna i dispositivi collegati alla 2.0.2 prima di sincronizzare o ripristinare file in formati introdotti da questa versione.
- **Backup ZIP v1** contiene manifest, dati JSON, documenti originali e copertine. Il formato **v2 in più parti** associa un indice a uno o più ZIP di contenuto. In entrambi i casi il ripristino verifica percorsi, riferimenti, dimensioni, CRC e impronte SHA-256 prima di aggiungere copie con ID rigenerati.

## Spazio e backup

I documenti originali sono salvati come Blob in IndexedDB. La capacità dipende dal dispositivo e dalla quota che il browser concede. In **Impostazioni** trovi lo spazio occupato dai documenti, la stima del browser se disponibile e la richiesta di archiviazione persistente. Puoi eliminare manualmente un documento dall’app. La liberazione effettiva dei byte è gestita dal browser.

In **Impostazioni → Backup e ripristino**, prepara lo ZIP di tutti i viaggi o di un singolo viaggio, quindi scegli **Scarica ZIP**. Se il browser ammette la condivisione di ZIP, puoi scegliere **Condividi** e usare **Salva su File** quando offerto dal sistema. Le impronte e i controlli ZIP vengono calcolati a blocchi; fflate conserva il formato ZIP classico per l’esportazione singola. [Web Share API, MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Share_API) · [fflate, documentazione del progetto](https://github.com/101arrowz/fflate)

Se lo ZIP supera la capacità del formato classico, o il browser segnala spazio o memoria insufficienti per comporlo, Ithaca propone l’esportazione in più parti. Puoi sceglierla anche direttamente. Prepara e salva ogni parte, conserva l’indice insieme agli altri ZIP e seleziona **tutti** i file dello stesso insieme per il ripristino. Le parti di contenuto contengono fino a 64 MiB di dati ciascuna e possono contenere frammenti di uno stesso documento. I backup in parti e gli ZIP oltre 250 MB richiedono almeno la 1.0.1. Gli archivi con Bordeaux, Ocra, Antracite o Azzurro richiedono almeno la 1.0.2.

## Test

```powershell
npm.cmd test
npm.cmd ci
npm.cmd run test:browser
```

Il collaudo browser usa Edge e profili temporanei. Per un altro canale Chromium compatibile, imposta `ITHACA_BROWSER_CHANNEL`. I test usano dati sintetici e simulano Google alle spalle del Worker. Le prove partono dalle versioni 1.0.2, 2.0.1, 2.0.2 e 2.1.0 dalla cronologia Git e passano alla 2.2.0 sullo stesso indirizzo. Esegui `npm.cmd run test:static` con OpenSSL nel PATH o indicato da `ITHACA_OPENSSL` per verificare la build in HTTPS su `/Ithaca-Next/`. [Esiti simulati e reali](ITHACA_NEXT_REPORT.md)

## Commit e push

Da PowerShell, nella cartella del progetto, aggiungi esplicitamente i file del progetto e rivedi l’elenco prima del commit.

```powershell
$ithacaRepo = (Get-Location).Path
function Invoke-IthacaGit { & git -c "safe.directory=$ithacaRepo" -C $ithacaRepo @args }
Invoke-IthacaGit status --short --branch
Invoke-IthacaGit add -- .gitignore .env.example .nojekyll README.md ITHACA_NEXT_REPORT.md ITHACA_GOOGLE_DRIVE_SETUP.md index.html assets/app.css sw.js sw-assets.js package.json package-lock.json src tests worker
Invoke-IthacaGit diff --cached --name-status
Invoke-IthacaGit diff --cached --check
Invoke-IthacaGit commit -m "Release Ithaca Next 2.2.0"
Invoke-IthacaGit remote get-url origin
Invoke-IthacaGit push origin Main
```

Il ramo locale `Main` segue `origin/Main`. Il push usa il remoto e l’upstream già configurati.

## Pubblicazione statica HTTPS

1. Esegui `npm.cmd run release:static`. Il comando rigenera la precache e copia le risorse pubbliche, le licenze e `.nojekyll` in `dist/ithaca-next/`. Worker, credenziali, backup, `node_modules`, test e screenshot restano fuori dall’artefatto. La configurazione pubblica della 2.2.0 punta al Worker esistente. [Gestione del Worker](ITHACA_GOOGLE_DRIVE_SETUP.md#attivazione-dellarchivio-ufficiale)
2. In **Settings → Pages**, mantieni la sorgente già configurata e il percorso pubblico `/Ithaca-Next/`. Se usi **Deploy from a branch** con `Main` e `/(root)`, verifica che `.nojekyll` sia incluso nel commit alla radice. Il push attiva la pubblicazione. Se pubblichi l’artefatto `dist/ithaca-next/`, includi anche lì `.nojekyll`. [Sorgenti GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
3. Attendi il completamento del deploy. Verifica che i due moduli SHA-256 rispondano con HTTP 200 e un tipo MIME JavaScript. Riapri [Ithaca Next](https://antoniomerone.github.io/Ithaca-Next/), accetta l’aggiornamento quando compare e controlla **Impostazioni**, i viaggi esistenti e la riapertura offline.

```powershell
$ithacaSite = [uri]'https://antoniomerone.github.io/Ithaca-Next/'
foreach ($path in @('vendor/noble-hashes-2.2.0/_md.js', 'vendor/noble-hashes-2.2.0/_u64.js')) {
    $files = Invoke-WebRequest -Method Head -Uri ([uri]::new($ithacaSite, $path))
    "$($files.StatusCode) $($files.Headers['Content-Type']) $path"
}
```
