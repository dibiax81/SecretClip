<p align="center"><img src="web/icons/icon.svg" width="112" alt="Icona di SecretClip"></p>

# SecretClip: appunti cifrati con sync su Google Drive o OneDrive

*[English](README.md) · Italiano*

App per appunti con testo formattato, immagini, OCR, quaderni e ricerca. Tutto viene cifrato
**sul dispositivo** prima di toccare il disco o il cloud (Google Drive o Microsoft OneDrive). Lo stesso codice (`web/`) gira:
- come **app desktop per Windows e macOS** (Tauri): installer / `.dmg`, nessun server da lanciare;
- come **PWA** nel browser (anche su telefono).

## Download
Ogni tag `v*` (es. `v0.2.0`, creato da GitHub → *Releases → Draft a new release*) compila le due app e le allega
alla release: `SecretClip_<versione>_universal.dmg` (macOS), l'installer Windows e `SecretClip-portable.exe`.
Senza tag, *Actions → Build Windows / Build macOS → Run workflow* produce gli stessi file come artifact.

## Novità della 0.2.0
- **Nuovo aspetto "C1"**: schermate di sblocco e di primo avvio con un quadrante a combinazione nei colori dei quaderni:
  gira mentre controlla la password, diventa **rosso** con uno scatto se è sbagliata e **verde** con un giro veloce
  quando viene accettata. Tutta l'app lo segue, con un **tema scuro quasi nero** e un **tema chiaro**; pulsante
  sole/luna per cambiare al volo.
- **Anelli di stato** nell'elenco delle note: rosso = nota bloccata (scatta al passaggio del mouse), verde = senza
  password o sbloccata.
- **OneDrive** in alternativa a Google Drive (account personali; Microsoft 365 tramite il tenant).
- **"Accedi con Google" semplice**: il client Google è incorporato nelle build desktop, nessuna chiave da inserire;
  schermata di consenso OAuth in produzione (niente utenti di prova, niente login settimanale).
- **Nuova icona** (il quadrante), release pubblicate in automatico.
- **Correzioni**: la versione locale di una nota poteva andare persa se l'archivio si bloccava durante una
  sincronizzazione con un conflitto; le finestre con contenuto decifrato (cronologia, visore PDF…) restavano visibili
  sopra la schermata di sblocco; il titolo scritto subito prima di proteggere una nota con password andava perso.


## App desktop (Tauri)

### Compilare sul tuo PC
```powershell
cd C:\projects\secretclip
powershell -ExecutionPolicy Bypass -File .\build-windows.ps1
```
La prima volta lo script installa con winget i prerequisiti: Visual Studio Build Tools C++ (~3 GB), Rust e Node.js.
Poi compila. La prima compilazione richiede 5-10 minuti, quelle successive meno di un minuto. Risultato:
- `src-tauri\target\release\secretclip.exe`: eseguibile portabile (~10 MB, da copiare dove vuoi)
- `src-tauri\target\release\bundle\nsis\SecretClip_0.2.0_x64-setup.exe`: installer (menu Start, disinstallazione)

Durante lo sviluppo: `npm run dev` apre l'app e la ricarica a ogni modifica dei file in `web/`.

### Oppure compilare su GitHub (niente da installare)
Carica il progetto in un repository GitHub (anche privato), apri **Actions → Build Windows → Run workflow**.
Dopo circa 10 minuti scarichi l'artifact `SecretClip-windows` con exe e installer.

### Differenze rispetto alla versione web
- **Login Google / Microsoft nativo**: il consenso si apre nel browser di sistema e si dà **una volta sola**. Il refresh
  token è salvato nel portachiavi di sistema (**Gestione credenziali di Windows**, **Portachiavi di macOS**), non nel
  database dell'app, e il token si rinnova da solo.
- Una sola istanza: se riapri l'app, torna in primo piano la finestra già aperta.
- I link (Ctrl+clic) si aprono nel browser predefinito.
- **Nota rapida da qualunque app**: la scorciatoia globale (predefinita **Ctrl+Alt+N**, modificabile o disattivabile
  in Impostazioni) porta SecretClip in primo piano e apre una nota nuova. Se l'archivio è bloccato, la nota si apre
  subito dopo lo sblocco.
- **Appunti riservati**: ciò che copi da SecretClip viene escluso dalla cronologia degli appunti di Windows (Win+V)
  e dagli appunti cloud, e allo scadere del tempo viene cancellato solo se negli appunti c'è ancora quello.
- I dati locali stanno in `%LOCALAPPDATA%\it.secretclip.app`, separati da quelli della versione web:
  i due mondi si allineano tramite la sync su Drive.

### macOS (build non firmata con GitHub Actions)
Apri **Actions → Build macOS → Run workflow** (oppure pubblica una release): dopo circa 10 minuti scarichi l'artifact
`SecretClip-macos`, che contiene un `.dmg` universale (Apple Silicon + Intel, macOS 11 o successivo; viene compilato
sul runner Intel, sempre disponibile). L'app non è firmata con un Apple Developer ID, quindi la prima volta Gatekeeper
la blocca: esegui `xattr -cr /Applications/SecretClip.app`, oppure apri *Impostazioni di Sistema → Privacy e
sicurezza → Apri comunque*. Sul Mac la scorciatoia della nota rapida è **⌘⌥N**, la finestra usa i
semafori nativi sopra la barra laterale e tutte le scorciatoie mostrate nell'interfaccia usano ⌘.
Non disponibili nell'app Mac: sblocco con Touch ID ed esclusione dalla cronologia appunti (funzioni solo Windows).

## Aspetto e temi
Interfaccia "C1" con font Inter e icone Lucide (entrambi inclusi in `web/vendor`, nulla viene caricato dal web):
pannelli pieni con bordo sottile, controlli a pillola, pallini dei quaderni disegnati come anelli e un mini quadrante
come logo. **Impostazioni → Aspetto → Tema**: Automatico (segue il sistema), Chiaro o Scuro, oppure il pulsante
sole/luna nella barra laterale e nella schermata di sblocco; nell'app desktop si adegua anche la barra del titolo.
Il quadrante della schermata di sblocco reagisce alla password (gira, rosso + scatto se è sbagliata, verde + giro
veloce se è giusta; solo colori con "riduci movimento"). Nell'elenco delle note un anello mostra lo stato di ogni
nota: **rosso** = bloccata, **verde** = senza password o sbloccata. Ogni quaderno ha un suo colore (pulsante tavolozza accanto al nome del quaderno), visibile nella
barra laterale, nell'elenco delle note e nell'editor.

## Versione web (PWA)
```bash
cd web
python -m http.server 8765      # oppure dalla radice: npm run web
```
Apri http://localhost:8765. Serve un server HTTP: aprendo `index.html` come file i moduli ES non si caricano.

## Funzioni del prototipo
- Archivio protetto da password, con blocco automatico per inattività (impostabile) e pulsante 🔒
- Quaderni (crea, rinomina, elimina) e note
- Editor: grassetto/corsivo/sottolineato/barrato, H1/H2, elenchi, checklist cliccabili, codice, link
- **Editing a blocchi**: ogni paragrafo, titolo, elenco, immagine o riquadro OCR è un blocco. Ogni blocco ha sempre
  la sua maniglia ⋮⋮ a sinistra (evidenziata sul blocco sotto il mouse o col cursore):
  clic = seleziona · Shift+clic = seleziona un intervallo · Ctrl+clic = aggiungi/togli · trascina = sposta.
  Con blocchi selezionati: **Canc/Backspace** elimina, **Alt+↑/↓** sposta, **Ctrl+D** duplica, **Esc** deseleziona,
  **Ctrl+Z** annulla. Un clic su un'immagine la seleziona come blocco (Canc la elimina)
- Immagini da pulsante, **incolla** (Ctrl+V di uno screenshot) o **trascina**. Vengono ridimensionate a max 1600 px
- Ricerca full-text (sul contenuto decifrato in memoria), incluso il testo estratto dalle immagini
- **OCR locale sempre attivo** (Tesseract.js, italiano + inglese): ogni immagine inserita viene riconosciuta in
  background (indicatore "🔤 indicizzo…" nella barra). Il testo resta **nascosto** nell'immagine, cifrato e sincronizzato
  con la nota, e la **ricerca lo trova** (nell'elenco compare "🔤 nell'immagine: …"). Le note vecchie si indicizzano
  quando le apri. Il pulsante 🔤 OCR **mostra** il testo in un riquadro sotto le immagini; ripremendolo lo **nasconde**
  e conserva le correzioni. Clicca prima un'immagine per agire solo su quella. In una nota senza immagini apre la scelta
  del file (sul telefono anche la fotocamera) e mostra subito il testo. Le immagini non lasciano mai il dispositivo
- **Password della singola nota 🔑**: secondo livello di cifratura. Il contenuto è cifrato con una chiave derivata dalla
  password della nota (PBKDF2, salt proprio) e poi, come tutto, con la master key dell'archivio. Il titolo resta visibile,
  il contenuto (e il suo testo OCR) è escluso dalla ricerca finché la nota è bloccata. La nota si richiude da sola quando
  passi a un'altra nota o blocchi l'archivio. Dal 🔑: *Blocca ora*, *Cambia password*, *Rimuovi protezione*
- **Link automatici**: tutto ciò che inizia con `http://` o `https://` diventa un link (mentre scrivi, appena finisci
  l'indirizzo; quando incolli; nelle note già esistenti). Ctrl+clic apre il link. **Clic destro** sul link: *Apri nel
  browser predefinito*, *Apri con* uno dei browser installati (app desktop: letti dal registro di Windows), *Copia link*,
  *Modifica link*, *Rimuovi link*. Nei blocchi di codice gli indirizzi restano testo
- **Rimozione duplicati 🧹** (barra degli strumenti o barra dei blocchi): toglie le voci ripetute dalla lista col cursore,
  dai blocchi selezionati o da tutte le liste della nota. Confronto senza maiuscole/spazi, resta la prima occorrenza,
  le sotto-voci dei doppioni passano alla voce che resta. Funziona anche su righe separate da Shift+Invio. Ctrl+Z annulla
- **Cestino 🗑**: il pulsante 🗑 sposta la nota nel cestino (con "Annulla" nel messaggio). Nel cestino la nota si apre in
  sola lettura con **Ripristina** ed **Elimina definitivamente**; c'è anche **Svuota cestino**. Dopo 30 giorni le note
  vengono cancellate da sole. Cestino e ripristino si sincronizzano con gli altri dispositivi.
  Le note senza titolo mostrano in elenco l'inizio del testo, o del testo riconosciuto nell'immagine
- **Note fissate 📌**: restano in cima all'elenco (bordo colorato). Le liste di controllo mostrano in elenco
  l'avanzamento (☑ 3/5)
- **Tag**: sotto il titolo, scrivi e premi Invio o virgola (suggerisce quelli già usati; Backspace a campo vuoto toglie
  l'ultimo). I tag compaiono nella barra laterale: un clic filtra le note. Restano visibili anche nelle note protette, come il titolo
- **Modelli** (menu ▾ accanto a "＋ Nota"): Verbale di riunione, Diario, Lista di controllo, Progetto, Credenziali/account.
  "Salva la nota aperta come modello" crea modelli personali (cifrati e sincronizzati). Segnaposto: `{{data}}`,
  `{{data-iso}}`, `{{ora}}`, `{{giorno}}`, `{{mese}}`
- **Collegamenti tra note**: scrivi `[[` (o premi 📄[[) e scegli la nota dall'elenco con ↑/↓ e Invio, oppure
  "＋ Crea nota…". Anche `[[Titolo]]` scritto per intero diventa un collegamento (e crea la nota se non c'è).
  Un clic apre la nota collegata. Il collegamento usa l'id della nota, quindi resta valido se la rinomini (il testo
  si aggiorna). In fondo alla nota, **"↩ Collegata da"** elenca le note che puntano a quella aperta. I collegamenti a
  note eliminate appaiono barrati
- **Ricerca avanzata** (pulsante **?** accanto alla ricerca per la guida; un clic su una riga la aggiunge):
  `parola`, `"frase esatta"`, `-escludi`, `tag:lavoro`, `quaderno:casa`, `titolo:verbale`,
  `creata:2026-10` / `creata:>2026-10` / `creata:<2026-10` / `creata:<=2026-10`, `modificata:7g` (anche `oggi`, `ieri`,
  `2s`, `3m`), `is:fissata`, `is:todo`, `is:fatta`, `is:protetta`, `has:immagine`, `has:link`, `has:lista`, `has:tag`.
  I filtri si combinano; maiuscole e accenti non contano. **☆** salva la ricerca nella barra laterale (★ = già salvata,
  clic per toglierla)
- **Nota rapida**: **Ctrl+Alt+N** crea una nota nuova (nell'app desktop funziona anche con SecretClip in secondo piano)
- **Quaderni annidati (cartelle)**: ＋ accanto a un quaderno selezionato crea un sottoquaderno; ▸/▾ comprime ed espande.
  Un quaderno mostra anche le note dei sottoquaderni. **Trascina** una nota dall'elenco su un quaderno per spostarla, o un
  quaderno su un altro (o su "Tutte le note" per riportarlo al primo livello). Eliminando un quaderno, note e sottoquaderni
  passano al quaderno superiore. La ricerca `quaderno:` guarda tutto il percorso (es. `quaderno:lavoro/progetti`)
- **Cronologia delle versioni 🕘**: prima di modificare una nota SecretClip ne salva la versione precedente (al massimo una
  ogni 10 minuti di modifiche, fino a 50 per nota), cifrata e sincronizzata. Nel dialog vedi le **differenze** parola per
  parola rispetto alla versione attuale (rosso = tolto, verde = aggiunto) o l'**anteprima**, e puoi **ripristinarla**
  (la versione attuale resta nella cronologia). Le versioni si decifrano solo quando le apri
- **Conflitti di sincronizzazione**: se la stessa nota è stata modificata su due dispositivi, la nota mostra ⚠ e un banner
  "Confronta e scegli": le due versioni affiancate con le differenze evidenziate, e **Tieni questa** / **Tieni entrambe**.
  La versione scartata finisce nella cronologia
- **Promemoria ⏰**: data e ora sulla nota (scorciatoie +1 ora, stasera, domani, lunedì). All'ora giusta arriva una notifica
  del sistema (browser: service worker; desktop: notifiche di Windows) e un avviso nell'app; i promemoria scaduti mentre
  l'app era chiusa arrivano al successivo sblocco. Vista "⏰ Promemoria" nella barra laterale, "✓ Fatto" nel banner della nota,
  ricerca `is:promemoria` / `is:scaduto`. Funziona con SecretClip aperto (anche ridotto a icona o bloccato: in quel caso la
  notifica non mostra il titolo)
- **Password del quaderno 🔑** (icona 🔑 sul quaderno selezionato): le note del quaderno vengono cifrate con una password in
  più. Una volta sbloccato (aprendo una sua nota) resta aperto fino al blocco dell'archivio o a "Blocca ora". Spostando una
  nota dentro/fuori dal quaderno viene cifrata/decifrata. I sottoquaderni non ereditano la protezione
- **Testo cifrato 🔏** (Inserisci → Cifra il testo selezionato): come in Evernote, un pezzo di testo (un PIN, una password)
  diventa un riquadro 🔒 che si apre solo con la sua password; da lì puoi copiarlo o rimetterlo in chiaro
- **Menu "＋ Inserisci"**: **tabelle** (tasto destro su una cella per righe/colonne, Tab per passare alla cella successiva),
  **codice colorato** (highlight.js, 20 linguaggi o riconoscimento automatico; tasto destro per cambiare linguaggio),
  **formule** LaTeX con KaTeX (in linea o a blocco, con anteprima), **diagrammi** Mermaid (flussi, sequenze, Gantt, mappe
  mentali…, con anteprima). Clic su formula o diagramma per modificarli. Nella nota si salva solo il sorgente
- **Allegati PDF 📄** (Inserisci → PDF, trascinamento o incolla): miniatura della prima pagina, numero di pagine,
  visualizzatore a schermo intero con zoom e "Scarica". Il testo del PDF viene indicizzato per la ricerca; le pagine
  scansionate passano dall'OCR locale. I PDF (fino a 30 MB) sono salvati cifrati a pezzi da 2,5 MB, sincronizzati come le note
- **Condivisione da Android**: con la PWA installata, "Condividi → SecretClip" da qualunque app (testo, link, foto, PDF).
  Il contenuto resta da parte finché non sblocchi l'archivio, poi diventa una nota con il tag `condiviso`
- **Sblocco biometrico 🖐** (Impostazioni, facoltativo): Windows Hello, impronta o volto tramite passkey con estensione PRF.
  La password non viene salvata; si attiva per dispositivo e la password continua a funzionare
- **Lingua**: italiano o inglese (Impostazioni → Lingua, anche dalla schermata di sblocco); predefinita la lingua del sistema.
  Anche i messaggi della parte nativa e le pagine del login Google seguono la lingua scelta
- Salvataggio automatico, uso offline (service worker), installabile su PC e telefono
- Sync Google Drive: ripristino su un nuovo dispositivo, conflitti affiancati, propagazione delle eliminazioni
- Cambio password, backup/ripristino da file (cifrato)
- **Sicurezza extra** (Impostazioni → Sicurezza):
  - **Svuota gli appunti** dopo una copia (predefinito 30 secondi, 0 = mai). Vale per testo, titolo e "Copia link",
    e gli appunti si svuotano anche quando blocchi l'archivio. Nella versione web il browser lo permette solo
    se SecretClip è in primo piano allo scadere; l'app desktop lo fa sempre
  - **Blocca quando l'app va in secondo piano** (ridotta a icona, cambio app sul telefono, cambio scheda):
    mai / subito / dopo 30 s / 1 min (predefinito) / 5 min. Non scatta mentre scegli una foto o un file
  - Blocco per inattività, come prima
- **Import ed export** (Impostazioni → Backup, import ed export):
  - **⬇ Backup cifrato (.zip)**: tutto l'archivio (note, versioni, allegati), si ripristina con la stessa password
  - **⬇ Esporta in Markdown** (NON cifrato, con conferma): una cartella per quaderno, front matter con titolo, tag, date e
    promemoria, immagini e PDF in `_resources/`, link tra note come link relativi, liste `- [ ]`, tabelle, ```` ``` ````
    codice, `$$` formule, ```` ```mermaid ```` diagrammi. Le note protette ancora bloccate vengono saltate
  - **⬆ Importa…**: backup di SecretClip (.zip/.json), **Evernote** `.enex` (immagini, PDF, caselle, tag, date, promemoria;
    il testo cifrato di Evernote non è importabile), **Joplin** `.jex` (quaderni annidati, tag, link tra note, immagini,
    to-do con scadenza → promemoria), **Markdown** (.md singoli o una cartella in .zip: sottocartelle → quaderni,
    immagini relative, front matter)

## Modello di sicurezza
| Elemento | Scelta |
|---|---|
| Derivazione chiave | PBKDF2-SHA256, 600.000 iterazioni, salt casuale 16 B |
| Master key | AES-256 casuale, cifrata con AES-KW dalla chiave derivata dalla password |
| Dati | AES-256-GCM, IV casuale per ogni salvataggio, AAD = id del record (impedisce lo scambio di record) |
| Note protette | 2° livello: AES-256-GCM con chiave PBKDF2 (600k) dalla password della nota, AAD = "note:"+id |
| In memoria | master key `CryptoKey` **non estraibile**, eliminata al blocco; chiavi delle note solo finché sono aperte |
| Su disco / Drive | solo `salt`, master key cifrata e blob cifrati |
| Google Drive | scope `drive.appdata`: l'app vede **solo la propria cartella nascosta**, non il resto del Drive |
| HTML | sanitizzazione allow-list su incolla/caricamento + Content-Security-Policy restrittiva |

**La password non è recuperabile.** Se la perdi, nessuno (nemmeno tu) può leggere le note. Il cambio password
ri-cifra solo la master key, quindi è istantaneo.

Cosa resta visibile a chi accede al tuo Drive: il numero di note, le dimensioni e i timestamp di modifica. Titoli e contenuti no.

## Configurare Google Drive (una volta, circa 10 minuti)
Con **lo stesso progetto Google Cloud** crei due client OAuth: uno *Applicazione web* (PWA) e uno *App desktop* (Tauri).
La cartella nascosta su Drive appartiene al progetto, quindi web e desktop vedono gli stessi dati.

1. Vai su https://console.cloud.google.com e crea un progetto (es. "SecretClip").
2. **API e servizi → Libreria** e abilita **Google Drive API**.
3. **Schermata consenso OAuth**: tipo *Esterno*, compila nome app ed email, aggiungi lo scope
   `.../auth/drive.appdata`. Lascia l'app in modalità **Test** e aggiungi il tuo account Gmail tra gli *utenti di test*
   (in modalità Test non serve la verifica di Google).
4. **Credenziali → Crea credenziali → ID client OAuth → Applicazione web**.
   In *Origini JavaScript autorizzate* aggiungi `http://localhost:8765` e l'URL dove pubblicherai l'app
   (es. `https://tuonome.github.io`).
5. Copia il **Client ID** (`xxxx.apps.googleusercontent.com`) in SecretClip → ⚙ Impostazioni → *Collega Drive*.
6. **Per l'app desktop**: *Crea credenziali → ID client OAuth → App desktop*. Copia **Client ID** e **Client secret**
   nelle impostazioni dell'app desktop. Per le app installate Google non considera segreto il client secret:
   la protezione la fornisce il PKCE.

**Client incorporato nell'app desktop (consigliato).** Così gli utenti premono *Collega Drive* e accedono con
Google, senza Client ID da inserire: nel repository GitHub apri *Settings → Secrets and variables → Actions* e
aggiungi `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` (il client *App desktop*). Le build macOS e Windows li
incorporano e nascondono i campi Client ID. Per una build locale imposta le variabili d'ambiente
`SECRETCLIP_GOOGLE_CLIENT_ID` e `SECRETCLIP_GOOGLE_CLIENT_SECRET` prima di `npm run build`.
Ogni utente accede con il proprio account Google e le note vanno sul suo Drive: chi possiede il progetto
Google Cloud non vede nulla. Finché la schermata di consenso è in modalità *Test*, possono accedere solo gli
utenti di prova elencati e l'accesso scade dopo 7 giorni.

Su un secondo dispositivo: nella schermata iniziale incolla il Client ID e premi **Ripristina da Google Drive**,
poi sblocca con la stessa password.

Versione web: il token Google dura circa 1 ora. Quando scade, lo stato mostra "premi Sincronizza" e un clic lo rinnova.
L'app desktop lo rinnova da sola.

## Configurare OneDrive (alternativa a Google Drive, circa 10 minuti)
SecretClip si sincronizza con **un servizio alla volta**: lo scegli in ⚙ Impostazioni → *Sincronizzazione nel
cloud*. Cambiando servizio l'intero archivio viene copiato sul nuovo; i file su quello vecchio restano dove sono.
I file cifrati vanno nella cartella `App/SecretClip` del OneDrive dell'utente (l'app vede solo quella).

1. Vai su https://entra.microsoft.com (o https://portal.azure.com) → **Registrazioni app → Nuova registrazione**.
2. Nome: `SecretClip` (diventa il nome della cartella). Tipi di account supportati:
   **Account in qualsiasi directory organizzativa e account Microsoft personali** (vale sia per gli account
   personali sia per Microsoft 365).
3. **Autenticazione → Aggiungi una piattaforma → Applicazioni per dispositivi mobili e desktop**, URI di
   reindirizzamento personalizzati `http://localhost` e `http://127.0.0.1` (la porta viene scelta all'accesso).
   Non serve un client secret: è un client pubblico protetto da PKCE.
4. **Autorizzazioni API → Aggiungi → Microsoft Graph → Delegate**: `Files.ReadWrite.AppFolder` (e `offline_access`).
5. Copia l'**ID applicazione (client)** nel repository GitHub: *Settings → Secrets and variables → Actions →
   New repository secret* `MS_CLIENT_ID`. Le build macOS e Windows lo incorporano.
6. Versione web (facoltativa): **Aggiungi una piattaforma → Applicazione a pagina singola** con URI
   `https://<tuo-sito>/auth-ms.html`, poi inserisci il Client ID nelle impostazioni. Microsoft fa durare
   l'accesso web circa un giorno: dopo basta un clic su Sincronizza.

**Microsoft 365 aziendale** è già supportato dal tenant predefinito `common`. Da sapere:
- molte organizzazioni consentono app di terze parti solo con il **consenso dell'amministratore**: l'IT lo
  concede una volta per tutti in *Applicazioni aziendali → SecretClip → Autorizzazioni*;
- per una sola organizzazione imposta la variabile del repository `MS_TENANT` (dominio o ID tenant) oppure
  cambiala in ⚙ Impostazioni → *Microsoft 365 aziendale (avanzate)*;
- se la policy dell'organizzazione rifiuta il permesso limitato alla cartella dell'app, scegli lì *Tutto il
  OneDrive* (variabile `MS_SCOPE=Files.ReadWrite`) e aggiungi quel permesso alla registrazione;
- un *editore verificato* (Microsoft AI Cloud Partner Program) toglie la scritta "non verificata" dalla
  pagina di consenso.

## Pubblicazione (per usarla dal telefono)
Qualsiasi hosting statico HTTPS va bene: GitHub Pages, Cloudflare Pages, Netlify. Carica la cartella `web/` così com'è
e aggiungi l'URL alle origini autorizzate. Dal telefono, apri il sito e scegli "Aggiungi a schermata Home" per installarla.

## Struttura
```
build-windows.ps1     build Windows con installazione automatica dei prerequisiti
package.json          CLI di Tauri (npm run dev / build)
.github/workflows/    build Windows su GitHub Actions
src-tauri/            app desktop (Rust): config, icone, login Google PKCE + portachiavi
  src/oauth.rs        accesso Google / Microsoft (PKCE, portachiavi)
  src/lib.rs          comandi Google, browser, appunti, scorciatoia nota rapida (set_quick_shortcut)
  src/clipboard.rs    appunti esclusi dalla cronologia + svuotamento condizionato (arboard)
  src/browsers.rs     rilevamento browser installati (registro Windows, /Applications, PATH)
  src/i18n.rs         lingua dei messaggi nativi (tr / trf!)
  tauri.conf.json     finestra, bundle NSIS, identificatore it.secretclip.app
web/                  l'app vera e propria (identica per desktop e web)
  index.html          interfaccia + CSP
  styles.css          layout responsive (3 colonne su desktop, 1 su mobile), tema chiaro/scuro
  js/crypto.js        vault, derivazione chiave, cifratura AES-GCM
  js/db.js            IndexedDB (solo dati cifrati)
  js/drive.js         OAuth (GIS sul web, comandi nativi su desktop) + Drive REST v3
  js/onedrive.js      accesso Microsoft (PKCE) + cartella app Graph, metadati nel nome file
  js/cloud.js         servizio scelto (Google Drive / OneDrive)
  js/sync.js          sincronizzazione last-writer-wins, conflitti, tombstone
  js/blocks.js        editing a blocchi (maniglia, selezione, trascinamento, annulla)
  js/links.js         link automatici e menu contestuale dei link
  js/ocr.js           OCR locale (Tesseract.js in un Web Worker)
  js/search.js        sintassi della ricerca avanzata (tag:, creata:>…, is:, has:, -esclusioni)
  js/notelinks.js     collegamenti [[…]] tra note con autocompletamento
  js/templates.js     modelli predefiniti e segnaposto {{data}}…
  js/clipboard.js     appunti riservati con svuotamento automatico
  js/diff.js          confronto parola per parola (cronologia e conflitti)
  js/embeds.js        tabelle, codice colorato, formule, diagrammi, testo cifrato, dialog "Inserisci"
  js/pdfview.js       PDF: miniatura, testo, OCR delle scansioni, visualizzatore (pdf.js)
  js/bio.js           sblocco con Windows Hello / impronta (WebAuthn PRF)
  js/importers.js     import Evernote/Joplin/Markdown/zip, export Markdown
  js/i18n.js          lingua dell'interfaccia: T('testo italiano') → traduzione, selettore lingua
  js/i18n-en.js       dizionario inglese (chiave = testo italiano)
  vendor/inter, lucide   font Inter (OFL) e icone Lucide (ISC), usate da js/icons.js
  vendor/pdfjs, katex, mermaid, hljs, fflate, marked   librerie open source, caricate solo al primo utilizzo
  js/app.js           UI, editor, immagini, ricerca, auto-blocco, impostazioni
  sw.js               cache offline
  vendor/tesseract/   motore OCR WebAssembly + modelli ita/eng (Apache 2.0), caricati solo al primo uso
```

## Limiti noti del prototipo
- Le immagini sono incorporate nella nota: note con molte foto diventano pesanti da sincronizzare
  (prossimo passo: allegati come file cifrati separati).
- I conflitti si risolvono per nota intera (scegli una delle due versioni), senza unione automatica riga per riga.
- I promemoria notificano solo con SecretClip aperto (anche ridotto a icona); nessun server invia notifiche push.
- Se togli un PDF da una nota, il file cifrato resta nell'archivio finché la nota non viene eliminata definitivamente.
- Lo sblocco biometrico richiede il supporto PRF: Windows 11 aggiornato con Windows Hello, Android con Google Password Manager,
  Chrome/Edge recenti. Nell'app desktop dipende dalla versione di WebView2.
- L'editor usa `contenteditable` + `execCommand`: va bene per un MVP, ma va sostituito.
- PBKDF2 è nativo nel browser. Argon2id (via WASM) resiste meglio agli attacchi con GPU.

## Roadmap
**Fase 1: PWA (questo prototipo)**
- [ ] Immagini come allegati cifrati separati (i PDF lo sono già) con caricamento on-demand
- [ ] Editor TipTap/ProseMirror (tabelle, evidenziatore, drag&drop dei blocchi)
- [ ] Argon2id via WASM con migrazione trasparente dei vault esistenti
- [x] Tag, note fissate, cestino, modelli, collegamenti tra note, ricerca avanzata e ricerche salvate
- [x] Cronologia delle versioni, conflitti affiancati, promemoria, quaderni annidati e protetti, testo cifrato
- [x] Allegati PDF cifrati, tabelle, codice, formule, diagrammi, import/export, condivisione Android
- [x] Sblocco biometrico (WebAuthn PRF) sui dispositivi che lo supportano
- [x] Interfaccia italiano / inglese
- [x] Sync su OneDrive in alternativa a Google Drive (account personali, pronto per Microsoft 365)

**Fase 2: Desktop con Tauri** ✅ base pronta (login PKCE loopback, refresh token nel portachiavi, istanza singola)
- [x] Scorciatoia globale "nota rapida"
- [ ] Icona nella barra di sistema
- [ ] Aggiornamenti automatici (tauri-plugin-updater, con firma)
- [ ] Firma del codice dell'exe (evita l'avviso SmartScreen)
- [x] Build macOS (`.dmg` universale), release GitHub automatiche
- [ ] Build Linux (stesso progetto)

**Fase 3: Android con Capacitor**
- Stesso codice web impacchettato come app nativa.
- OAuth con il plugin nativo Google Sign-In (client ID di tipo Android + SHA-1).
- In più: sblocco con impronta (BiometricPrompt + Android Keystore), condivisione verso l'app ("Condividi → SecretClip"),
  FLAG_SECURE per bloccare screenshot e anteprime nelle app recenti.

Il formato dei dati (vault.json + item-*.json) resta identico su tutte e tre le piattaforme, quindi la sincronizzazione funziona tra tutte.
