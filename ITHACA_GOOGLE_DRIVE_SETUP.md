# Collegamento diretto a Google Drive in Ithaca 3.0.0

## Configurazione Google

Ithaca usa il client OAuth web già definito in `src/sync/config.js` e comunica direttamente con la Drive API. Nel medesimo progetto abilita **Google Drive API** e controlla che il client web abbia `https://antoniomerone.github.io` tra le origini JavaScript autorizzate. Per il collaudo aggiungi l’origine esatta del server di test se usi davvero Google da localhost. Se il progetto OAuth è in **Testing**, inserisci i due account tra gli utenti di test o verifica lo stato di pubblicazione prima dell’uso quotidiano. La PWA usa soltanto `drive.file`. L’associazione dell’account e gli ID si conservano in IndexedDB. Il token di accesso rimane in memoria e, quando scade, si rinnova tramite **Ricollega Google Drive**. [Modello token di Google Identity Services](https://developers.google.com/identity/oauth2/web/guides/use-token-model) · [Scope Drive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

### Google Picker facoltativo

Per autorizzare cartelle e file esistenti che `drive.file` non rende visibili, abilita **Google Picker API** nel medesimo progetto. Crea una chiave browser con restrizioni alle origini previste, incluse `https://antoniomerone.github.io/*` e `https://docs.google.com/*` secondo la documentazione Picker. Limita la chiave alle API Google necessarie. Inserisci il valore pubblico in `pickerKey` in `src/sync/config.js` e rigenera il pacchetto. Il builder usa il numero del progetto ricavato dal client ID esistente. Per un’integrazione **Apri con Ithaca** nella UI Drive, il percorso pubblico accetta anche lo stato `open` di Google con ID e resource key. [Configurazione Google Picker](https://developers.google.com/workspace/drive/picker/guides/web-picker) · [Integrazione con la UI Drive](https://developers.google.com/workspace/drive/api/guides/enable-sdk)

## Collegare e migrare un archivio

1. Apri **Collega Google Drive** e scegli l’account Google proprietario della cartella ITHACA. Ithaca riusa l’ID già associato a quell’account. Se ci sono più cartelle ITHACA autorizzate, verifica gli ID e scegli quella corretta. Se una cartella esistente non compare, autorizzala con Picker o con l’integrazione Drive e poi indicala per ID. Crea un archivio solo se l’account ne è effettivamente privo.
2. Dopo l’aggiornamento dalla 2.2.0, l’archivio associato conserva i viaggi, gli originali locali, il registro e le operazioni in attesa. Usa **Sincronizza adesso** per riprovare eventuali trasferimenti. I viaggi ricevuti tramite inviti precedenti restano locali e mantengono le operazioni pendenti fino all’accettazione del nuovo link dello stesso viaggio.
3. Con **Cambia account** passi all’archivio associato alla nuova identità, o ne scegli uno per quell’identità. Le code già assegnate restano con i propri account. Per gli originali presenti solo in remoto, ricollega l’account a cui appartengono.

## Condivisione tra account

Dal Riepilogo, il proprietario usa **Condividi viaggio** e conferma il permesso Editor tramite possesso del link. Ithaca applica la condivisione soltanto alla cartella di quel viaggio. L’invitato apre il link, accede con il proprio account e sceglie **Accetta viaggio**. Un link può contenere la resource key restituita da Google. Ithaca la include nelle richieste API che riguardano quella risorsa, insieme alla normale verifica dei permessi Google. Il possesso del solo ID della cartella non concede accesso. [Permessi Drive](https://developers.google.com/workspace/drive/api/guides/manage-sharing) · [Resource key](https://developers.google.com/workspace/drive/api/guides/resource-keys)

Se Google Workspace blocca il ruolo Editor tramite link, il proprietario può aprire **Gestisci permessi in Google Drive**, assegnare il permesso Editor al secondo account e usare **Copia link** in Ithaca. In caso di accesso API negato, apri prima la cartella in Drive con lo stesso account, quindi autorizza con Picker la cartella e gli eventuali contenuti che Google non rende disponibili, compresi `_sync` e `Documenti`. Un permesso sulla cartella e il consenso OAuth per i singoli file sono controlli distinti. I criteri dell’organizzazione possono impedire l’accesso anche con un link valido.

**Revoca accessi** rimuove il permesso Editor tramite link. Per rimuovere un permesso nominativo usa la gestione permessi di Drive. Google decide l’accesso effettivo e può riutilizzare lo stesso URL se il proprietario riattiva il link. Le copie offline già scaricate rimangono sui dispositivi.

## Collaudo dei due account

Su due profili indipendenti, accedi prima con l’account proprietario e poi con un secondo account Google. Usa un viaggio sintetico, un TXT e un PDF. Controlla la creazione delle cartelle `Documenti` e `_sync`, l’apertura degli originali, l’assenza di altri viaggi condivisi e le modifiche in entrambe le direzioni. Sul secondo profilo aggiungi un documento offline, torna online, verifica il trasferimento dal primo profilo e poi revoca il permesso tramite link. Ripeti il controllo se l’account appartiene a un’organizzazione Workspace e applica criteri di condivisione diversi.

## Dismissione dell’infrastruttura 2.2

1. Pubblica la 3.0.0, verifica la collaborazione su due account reali, consegna i nuovi link e controlla che i dispositivi della 2.2 abbiano sincronizzato le ultime modifiche o conservato un backup ZIP.
2. Dopo la conferma, disabilita l’endpoint del Worker `ithaca-next-drive` nella dashboard Cloudflare. Conserva temporaneamente il database `ithaca-next-invitations` per un eventuale ripristino degli inviti precedenti. Gli originali e il registro sono in Google Drive.
3. Quando il ripristino non serve più, elimina il Worker e il D1 dalla dashboard e rimuovi i segreti dedicati al vecchio Worker. Mantieni l’archivio Drive e il client OAuth web usato dalla 3.0. La revoca dell’intera autorizzazione Google al client condiviso può richiedere un nuovo consenso sui dispositivi 3.0. Il codice della vecchia infrastruttura resta nella cronologia Git della 2.2.0.
