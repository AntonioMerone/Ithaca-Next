# Ithaca Next 2.0.0 — Google Drive Sync

Ithaca Next organizza viaggi, informazioni, itinerari, spese e documenti in una PWA personale. L’archivio risiede in IndexedDB sul dispositivo. L’app usa HTML, CSS e JavaScript con moduli ES e funziona offline dopo la prima preparazione della cache.

## Google Drive e sincronizzazione

Apri **Impostazioni → Google Drive e sincronizzazione**, autorizza l’account dedicato e verifica l’anteprima del primo collegamento. Sul secondo dispositivo usa lo stesso account e seleziona il medesimo archivio ITHACA. Copertine, documenti e modifiche ai viaggi passano per Drive. Le preferenze di dispositivo e i suggerimenti per le categorie restano in locale.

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
| `src/app.js`, `src/router.js`, `src/ui.js` | Avvio, navigazione hash, transizioni e componenti |
| `src/db.js`, `src/model.js` | Schema, migrazioni, transazioni e vincoli |
| `src/sync/` | OAuth, API Drive, coda transazionale, riconciliazione e trasferimenti |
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

Il collaudo browser usa Edge installato e profili temporanei. Per un altro canale Chromium compatibile, imposta `ITHACA_BROWSER_CHANNEL`. I test usano dati sintetici e un adattatore Drive simulato. La prova di aggiornamento serve il commit `19555ad` della 1.0.2, poi passa alla 2.0.0 sullo stesso indirizzo. Per la verifica HTTPS locale, con OpenSSL nel PATH oppure indicato da `ITHACA_OPENSSL`, esegui `npm.cmd run test:static`. Il [report finale](ITHACA_NEXT_REPORT.md) distingue verifiche automatiche e collaudo reale.

## Commit e push

Da PowerShell, nella cartella del progetto, aggiungi esplicitamente i file del progetto e rivedi l’elenco prima del commit.

```powershell
$ithacaRepo = (Get-Location).Path
function Invoke-IthacaGit { & git -c "safe.directory=$ithacaRepo" -C $ithacaRepo @args }
Invoke-IthacaGit status --short --branch
Invoke-IthacaGit add -- README.md ITHACA_NEXT_REPORT.md ITHACA_GOOGLE_DRIVE_SETUP.md index.html sw.js sw-assets.js package.json package-lock.json src tests screenshots/12-google-drive-impostazioni.png screenshots/13-google-drive-indicatore.png
Invoke-IthacaGit diff --cached --name-status
Invoke-IthacaGit diff --cached --check
Invoke-IthacaGit commit -m "Release Ithaca Next 2.0.0 - Google Drive Sync"
Invoke-IthacaGit remote get-url origin
Invoke-IthacaGit push origin Main
```

Il ramo locale `Main` segue `origin/Main`. Il push usa il remoto e l’upstream già configurati.

## Pubblicazione statica HTTPS

1. Esegui `npm.cmd run release:static`. Il comando rigenera la precache e copia le sole risorse pubbliche e le licenze in `dist/ithaca-next/`. Backup, archivi personali, `node_modules`, file temporanei, test e screenshot restano fuori dalla cartella pubblica.
2. In **Settings → Pages**, verifica la sorgente già configurata per il progetto e mantieni lo stesso percorso pubblico. Se il sito usa **Deploy from a branch** con `Main` e `/(root)`, il push attiva la pubblicazione. Quella modalità pubblica anche documentazione e test versionati. Per pubblicare soltanto la selezione verificata in `dist/ithaca-next/`, usa quel contenuto come radice dell’artefatto Pages, conservando l’URL del progetto. [Sorgenti GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
3. Riapri l’indirizzo abituale, accetta l’aggiornamento quando è pronto e verifica versione, viaggi esistenti e riapertura offline. Conferma l’origine Google Cloud `https://antoniomerone.github.io` e completa il collaudo sintetico prima di collegare l’archivio personale. [Origini OAuth e popup](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid)
