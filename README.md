# Ithaca Next 1.0.2

Ithaca Next organizza viaggi, informazioni, itinerari, spese e documenti in una PWA personale. L’archivio risiede in IndexedDB sul dispositivo. L’app usa HTML, CSS e JavaScript con moduli ES e funziona offline dopo la prima preparazione della cache.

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

Il collaudo browser usa Edge installato e un profilo temporaneo. Per un altro canale Chromium compatibile, imposta la variabile `ITHACA_BROWSER_CHANNEL`. I test usano dati sintetici. La prova di aggiornamento serve il commit `586f226` della 1.0.1 dalla cronologia Git, poi passa alla 1.0.2 sullo stesso indirizzo. Per la verifica HTTPS locale, con OpenSSL disponibile nel PATH oppure indicato da `ITHACA_OPENSSL`, esegui `npm.cmd run test:static`. Il [report finale](ITHACA_NEXT_REPORT.md) riporta gli esiti e i controlli previsti sull’iPhone fisico.

## Commit e push

Da PowerShell, nella cartella del progetto, aggiungi esplicitamente i file del progetto e rivedi l’elenco prima del commit.

```powershell
$ithacaRepo = (Get-Location).Path
function Invoke-IthacaGit { & git -c "safe.directory=$ithacaRepo" -C $ithacaRepo @args }
Invoke-IthacaGit status --short --branch
Invoke-IthacaGit add -- .gitignore README.md ITHACA_NEXT_REPORT.md index.html manifest.webmanifest sw.js sw-assets.js package.json package-lock.json assets src vendor tests screenshots
Invoke-IthacaGit diff --cached --name-status
Invoke-IthacaGit commit -m "Release Ithaca Next 1.0.2"
Invoke-IthacaGit remote get-url origin
Invoke-IthacaGit push
```

Il ramo locale `Main` segue `origin/Main`. Il push usa il remoto e l’upstream già configurati.

## Pubblicazione statica HTTPS

1. Esegui `npm.cmd run release:static`. Il comando rigenera la precache e copia le sole risorse pubbliche e le licenze in `dist/ithaca-next/`. Backup, archivi personali, `node_modules`, file temporanei, test e screenshot restano fuori dalla cartella pubblica.
2. Pubblica il contenuto di `dist/ithaca-next/` sullo stesso hosting, origine e percorso HTTPS della 1.0.1, con `index.html`, `sw.js` e `manifest.webmanifest` allo stesso livello. Mantieni i MIME corretti per JavaScript, manifest e WebAssembly e la rivalidazione di `sw.js` e `sw-assets.js`.
3. Riapri l’indirizzo abituale, accetta l’aggiornamento della PWA quando è pronto e verifica **Impostazioni**, l’archivio esistente e la riapertura offline.
