<p align="center"><img src="web/icons/icon.svg" width="112" alt="SecretClip icon"></p>

# SecretClip: encrypted notes synced with Google Drive or OneDrive

*English · [Italiano](README.it.md)*

[![Ko-fi](https://img.shields.io/badge/Ko--fi-☕%20Buy%20me%20a%20coffee-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/dibiax81)

A notes app with rich text, images, OCR, notebooks and search. Everything is encrypted **on the device**
before it touches the disk or the cloud (Google Drive or Microsoft OneDrive). The same code (`web/`) runs:
- as a **desktop app for Windows and macOS** (Tauri): installer / `.dmg`, no server to start;
- as a **PWA** in the browser (phones too).

## Download
Every `v*` tag (e.g. `v0.2.0`, created from GitHub → *Releases → Draft a new release*) builds both apps and attaches
them to the release: `SecretClip_<version>_universal.dmg` (macOS), the Windows installers (`.exe` and `.msi`, Italian and English) and `SecretClip-portable.exe`.
Without a tag, *Actions → Build Windows / Build macOS / Build Linux → Run workflow* gives the same files as artifacts.
Linux: `SecretClip_<version>_amd64.AppImage` and `.deb`.

## What's new in 0.5.0
- **Several vaults on the same device** (lock screen → *vault ▾*): each with its own password, recovery kit, notes and
  sync. In the cloud every vault has its own **subfolder** (the first vault keeps the root, so nothing changes for
  existing installations). Switching vault reloads the app: nothing decrypted carries over.
- **Vault files (`.secretclip`)**: a vault can live in a file you choose (desktop app: any folder; browser: Chrome/Edge),
  updated a few seconds after every change. Copy it, keep it on a USB stick or in a synced folder and open it on another
  device with *Open vault file…*; if two copies were changed, the newest version of each note wins.
- **Recovery kit offered right away**: just after the vault is created, and a sidebar reminder until it exists.
- **Open a backup on a new device**: *Open a backup saved on this device…* on the first screen.

## What's new in 0.4.1
- **Public repository**, released under the **GNU AGPL-3.0** license (see [License](#license)).
- **Plain "Sign in with Microsoft"** for OneDrive in the desktop builds: the app client is built in, nothing to
  configure (personal accounts and Microsoft 365; some organizations require admin consent).
- Updated privacy policy (OneDrive, WebDAV/S3/folder, password breach check, speech models, web clipper).
- Third-party licenses collected in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## What's new in 0.4.0

Inspired by Joplin, Evernote and OneNote.

**Organisation and search**
- **Command palette / Go to…** (Ctrl+K, commands with Ctrl+Shift+P): notes, notebooks, tags, saved searches and commands with fuzzy search. `>` commands only, `#` tags, `@` notebooks.
- **Tasks**: every checklist item of every note in one view, grouped by due date (write `@31/12`, `@31/12/2026` or `@2026-12-31` in the item). Tick from here, add on the fly.
- **Unlinked mentions**: under the backlinks, the notes that mention the title without a link, with a button to turn the mention into a link.
- **Home**: greeting, encrypted scratch pad, tasks due, recent, pinned notes and reminders.
- **Sub-pages** (OneNote): ⋯ → New sub-page / Sub-page of…; indented and collapsible in the list, with a breadcrumb at the top of the note.
- **Link graph** of the notes (and sub-pages).
- **Edit as Markdown** (special elements stay intact), **print/PDF of a whole notebook**, **location** of a note, **custom CSS**.

**Security**
- **Recovery kit**: 32-character code + QR to print; on the lock screen “Forgot your password?” lets you set a new one (Argon2id, same master key). It is offered right after the vault is created, and the sidebar reminds you until it exists (“Later” hides the reminder for 7 days).
- **Decoy vault**: a second password opens a harmless vault; the real notes stay invisible. It protects against someone looking at the screen, not against forensic analysis of the files.
- **Self-destructing notes** at a chosen time, on every device; **expiry of `.scnote` files**.
- **Breach check** with Have I Been Pwned (k-anonymity: only 5 characters of the SHA-1 fingerprint leave the device).

**Images, drawing, capture**
- **Annotate images** (right click): pen, highlighter, arrows, boxes, text, blur of sensitive data, crop.
- **Hand drawing** with pen pressure; strokes stay editable.
- **Document scanner**: camera or photo, page edges found automatically (adjustable corners), perspective correction, filters (enhanced, grey, B/W), several pages → one PDF with OCR.
- **Screen clip**: native capture on Windows/macOS with a global shortcut (default Ctrl+Alt+S); elsewhere from the Insert menu.
- **Audio notes**: encrypted recording with a player; **on-device transcription with Whisper** (the ONNX engine is downloaded once and checked with SHA-256), clickable timestamps, searchable text.

**Sync and sharing**
- New targets: **WebDAV/Nextcloud**, **local folder** (Syncthing, Dropbox, iCloud…) and **S3-compatible** (AWS, B2, R2, MinIO). WebDAV and S3 in the desktop app; the folder also in the browser (Chrome/Edge).
- **End-to-end encrypted shared notebooks**: ⋯ on the notebook → Share. Every person has an invite code (public key) with a fingerprint to compare; the notebook key is encrypted for each member; the files live in a common folder (WebDAV, synced folder or S3). Removing a member doesn't revoke what they already have: for a clean cut, create a new shared notebook.
- **Web clipper**: extension for Chrome/Edge/Firefox in [`clipper/`](clipper/README.md) (article, selection, page, screenshot, link, context menu). It sends only to the desktop app on `127.0.0.1`, with a pairing code (Settings → Web clipper).

## What's new in 0.3.0
- **Resizable columns**: drag the handle between sidebar, note list and editor (double-click = default width).
- **Note list**: sort by modified/created date or title; **multiple selection** (Ctrl/⌘+click, Shift+click) to move,
  tag, pin or trash several notes at once, also by dragging them onto a notebook.
- **Editor**: find and replace (Ctrl+F / Ctrl+H, match case, whole word), **outline** of the headings,
  **highlighter and text colour** (Ctrl+Shift+H), **focus mode** (Ctrl+Shift+F), **print / save as PDF** of a note
  (Ctrl+P), full-screen **image viewer** (double-click an image: zoom, pan, ←/→).
- **Recurring reminders**: every day, on weekdays, every week, month or year.
- **Paste keeping the formatting**: bold, colours, highlights, lists and tables from Word, Outlook and web pages; code from VS Code becomes a code block. After each paste a *Paste as: Formatted · Plain text · Snippet* bar appears (Ctrl+Shift+V = plain text). Copying from SecretClip keeps colours and code blocks in Word/Outlook too.
- **Auto-lock** picked from a list (1 minute … 4 hours) or **Never**.
- **2FA codes (TOTP)** inside notes (Insert → 2FA code): from the secret key, an `otpauth://` address or a
  **QR code screenshot**; live code with countdown, click to copy. The key stays inside the encrypted note.
- **Password generator** (characters, PIN, pronounceable words, with entropy) and **password check**: reused and weak
  passwords written in the notes (`Password: …`, `PIN = …`), checked only in memory.
- **Share a note as an encrypted file** (`.scnote`, AES-256-GCM, own password): import it from *Settings → Import*.
- **Automatic merge of sync conflicts**: three-way, block by block, against the common version in the history.
  If nothing collides the merge happens by itself; otherwise "⇄ Merge both versions" keeps both variants of the parts
  changed on both devices.
- **Images as separate encrypted attachments** (like PDFs): editing the text of a note no longer re-uploads its photos.
  Older notes are converted the first time they are saved. Attachments can be **downloaded only when opened**
  (*Settings → Cloud sync → Attachments*). In protected notes images stay inside the doubly encrypted content.
- **Argon2id** (64 MiB, 3 passes, WebAssembly) for new vaults; existing vaults switch with one click in
  *Settings → Security* (same password, notes not re-encrypted). **Update every device to 0.3 before switching.**
- **Desktop**: icon in the system tray / menu bar (open, new note, lock, quit) and the option to keep SecretClip in the
  tray when closing the window; **Linux build** (AppImage + .deb); ready for **automatic updates** (see below).

## What's new in 0.2.0
- **New look "C1"**: unlock and first-run screens with a combination dial in the notebook colours: it spins while the
  password is checked, turns **red** with a shake on a wrong password and **green** with a quick turn when it is accepted.
  The whole app follows it, in a **near-black dark theme** and a **light theme**; sun/moon button for a quick switch.
- **Lock-state rings** in the note list: red = locked note (shakes on hover), green = no password or unlocked.
- **OneDrive** as an alternative to Google Drive (personal accounts; Microsoft 365 via tenant setting).
- **Plain "sign in with Google"**: the Google client is embedded in the desktop builds, no keys to type in;
  OAuth consent screen in production (no test users, no weekly sign-in).
- **New app icon** (the dial), releases published automatically.
- **Fixes**: a note's local version could be lost if the vault locked during a sync with a conflict; dialogs with
  decrypted content (history, PDF viewer…) stayed visible over the lock screen; the title typed just before
  protecting a note with a password was lost.


The interface is available in **English and Italian** (Settings → Language, also on the unlock screen);
by default it follows the system language.

## Desktop app (Tauri)

### Build on your PC
```powershell
cd C:\projects\secretclip
powershell -ExecutionPolicy Bypass -File .\build-windows.ps1
```
The first time, the script installs the prerequisites with winget: Visual Studio Build Tools C++ (~3 GB), Rust and Node.js.
Then it builds. The first build takes 5-10 minutes, later ones less than a minute. Result:
- `src-tauri\target\release\secretclip.exe`: portable executable (~10 MB, copy it wherever you like)
- `src-tauri\target\release\bundle\nsis\SecretClip_0.2.0_x64-setup.exe`: installer (Start menu, uninstall)

During development: `npm run dev` opens the app and reloads it on every change to the files in `web/`.

### Or build on GitHub (nothing to install)
Fork the repository (or upload the project to your own, private is fine), open **Actions → Build Windows → Run workflow**.
After about 10 minutes download the `SecretClip-windows` artifact with the exe and the installer.

### Differences from the web version
- **Native Google / Microsoft sign-in**: consent opens in the system browser and is given **only once**. The refresh
  token is stored in the system keychain (**Windows Credential Manager**, **macOS Keychain**), not in the app
  database, and the token renews itself.
- Single instance: if you open the app again, the window already open comes to the foreground.
- Links (Ctrl+click) open in the default browser.
- **Quick note from any app**: the global shortcut (default **Ctrl+Alt+N**, can be changed or turned off in Settings)
  brings SecretClip to the foreground and opens a new note. If the vault is locked, the note opens right after unlocking.
- **Private clipboard**: what you copy from SecretClip is kept out of the Windows clipboard history (Win+V) and the cloud
  clipboard, and when time is up it's erased only if the clipboard still holds it.
- Local data lives in `%LOCALAPPDATA%\it.secretclip.app`, separate from the web version's:
  the two stay aligned through the Drive sync.

### macOS (unsigned build via GitHub Actions)
Open **Actions → Build macOS → Run workflow** (or publish a release): after about 10 minutes download the
`SecretClip-macos` artifact, which contains a universal `.dmg` (Apple Silicon + Intel, macOS 11 or later; it is built
on the Intel runner, which is always available). The app is not signed with an Apple Developer ID, so the first
time Gatekeeper blocks it: run `xattr -cr /Applications/SecretClip.app`, or open *System Settings → Privacy &
Security → Open Anyway*. On the Mac the quick-note shortcut is **⌘⌥N**, the window uses the
native traffic lights over the sidebar, and every shortcut shown in the interface uses ⌘.
Not available on the Mac app: Touch ID unlock and the exclusion from clipboard history (Windows-only features).

## Look and themes
Interface "C1" with the Inter typeface and Lucide icons (both bundled in `web/vendor`, nothing loaded from the web):
solid panels with hairline borders, pill controls, notebook dots drawn as rings and a mini dial as logo.
**Settings → Appearance → Theme**: Automatic (follows the system), Light or Dark, or the sun/moon button in the sidebar
and on the unlock screen; on the desktop app the window title bar follows too. The unlock screen's dial reacts to the
password (spins, red + shake when wrong, green + quick turn when accepted; only colours with "reduce motion").
In the note list a ring shows each note's state: **red** = locked, **green** = no password or unlocked. Each notebook has its own colour (palette button next to the notebook name), shown in the sidebar,
in the note list and in the editor.

## Web version (PWA)
```bash
cd web
python -m http.server 8765      # or from the root: npm run web
```
Open http://localhost:8765. You need an HTTP server: opening `index.html` as a file, ES modules don't load.

## Features
- Password-protected vault, with auto-lock on inactivity (configurable) and a 🔒 button
- Notebooks (create, rename, delete) and notes
- Editor: bold/italic/underline/strikethrough, H1/H2, lists, clickable checklists, code, links
- **Block editing**: every paragraph, heading, list, image or OCR box is a block. Each block always has
  its ⋮⋮ handle on the left (highlighted on the block under the mouse or the caret):
  click = select · Shift+click = select a range · Ctrl+click = add/remove · drag = move.
  With blocks selected: **Del/Backspace** deletes, **Alt+↑/↓** moves, **Ctrl+D** duplicates, **Esc** deselects,
  **Ctrl+Z** undoes. Clicking an image selects it as a block (Del deletes it)
- Images from the button, **paste** (Ctrl+V of a screenshot) or **drag**. They're resized to max 1600 px
- Full-text search (on the content decrypted in memory), including the text extracted from images
- **Always-on local OCR** (Tesseract.js, Italian + English): each inserted image is recognised in the
  background ("🔤 indexing…" indicator in the toolbar). The text stays **hidden** in the image, encrypted and synced
  with the note, and **search finds it** (the list shows "🔤 in the image: …"). Old notes are indexed
  when you open them. The 🔤 OCR button **shows** the text in a box below the images; pressing it again **hides** it
  and keeps your corrections. Click an image first to act on that one only. In a note without images it opens the file
  picker (on phones the camera too) and shows the text right away. Images never leave the device
- **Single-note password 🔑**: a second layer of encryption. The content is encrypted with a key derived from the
  note's password (PBKDF2, own salt) and then, like everything, with the vault master key. The title stays visible;
  the content (and its OCR text) is left out of search while the note is locked. The note locks again by itself when
  you switch note or lock the vault. From the 🔑: *Lock now*, *Change password*, *Remove protection*
- **Automatic links**: anything starting with `http://` or `https://` becomes a link (while typing, as soon as you finish
  the address; when pasting; in existing notes). Ctrl+click opens the link. **Right click** on the link: *Open in the
  default browser*, *Open with* one of the installed browsers (desktop app: read from the Windows registry), *Copy link*,
  *Edit link*, *Remove link*. In code blocks addresses stay plain text
- **Duplicate removal 🧹** (toolbar or block bar): removes repeated items from the list with the caret,
  from the selected blocks or from all the lists in the note. Comparison ignores case/spaces, the first occurrence stays,
  sub-items of the duplicates move to the item that stays. Also works on lines separated by Shift+Enter. Ctrl+Z undoes
- **Trash 🗑**: the 🗑 button moves the note to the trash (with "Undo" in the message). In the trash the note opens
  read-only with **Restore** and **Delete permanently**; there's also **Empty trash**. After 30 days notes
  are erased automatically. Trash and restore sync with your other devices.
  Untitled notes show the beginning of their text in the list, or of the text recognised in the image
- **Pinned notes 📌**: they stay at the top of the list (coloured edge). Checklists show their progress
  in the list (☑ 3/5)
- **Tags**: below the title, type and press Enter or comma (it suggests the ones already used; Backspace in an empty field
  removes the last one). Tags appear in the sidebar: one click filters the notes. They stay visible in protected notes too, like the title
- **Templates** (▾ menu next to "＋ Note"): Meeting minutes, Journal, Checklist, Project, Credentials/account.
  "Save the open note as a template" creates personal templates (encrypted and synced). Placeholders: `{{date}}`,
  `{{date-iso}}`, `{{time}}`, `{{day}}`, `{{month}}` (the Italian names `{{data}}`, `{{ora}}`… work too)
- **Links between notes**: type `[[` (or press 📄[[) and pick the note from the list with ↑/↓ and Enter, or
  "＋ Create note…". A complete `[[Title]]` also becomes a link (and creates the note if it doesn't exist).
  One click opens the linked note. The link uses the note id, so it stays valid if you rename the note (the text
  updates). At the bottom of the note, **"↩ Linked from"** lists the notes pointing to the open one. Links to
  deleted notes are shown struck through
- **Advanced search** (the **?** button next to the search box shows the help; clicking a row adds it):
  `word`, `"exact phrase"`, `-exclude`, `tag:work`, `notebook:home`, `title:minutes`,
  `created:2026-10` / `created:>2026-10` / `created:<2026-10` / `created:<=2026-10`, `modified:7d` (also `today`, `yesterday`,
  `2w`, `3m`), `is:pinned`, `is:todo`, `is:done`, `is:protected`, `is:reminder`, `is:overdue`, `has:image`, `has:pdf`,
  `has:link`, `has:checklist`, `has:tag`, `has:table`, `has:code`, `has:math`, `has:diagram` (the Italian names work too).
  Filters combine; case and accents don't matter. **☆** saves the search in the sidebar (★ = already saved,
  click to remove it)
- **Quick note**: **Ctrl+Alt+N** creates a new note (in the desktop app it works even with SecretClip in the background)
- **Nested notebooks (folders)**: ＋ next to a selected notebook creates a sub-notebook; ▸/▾ collapses and expands.
  A notebook also shows the notes of its sub-notebooks. **Drag** a note from the list onto a notebook to move it, or a
  notebook onto another (or onto "All notes" to bring it back to the top level). Deleting a notebook, its notes and
  sub-notebooks move to the parent notebook. The `notebook:` search looks at the whole path (e.g. `notebook:work/projects`)
- **Version history 🕘**: before a note is edited, SecretClip saves its previous version (at most one
  every 10 minutes of editing, up to 50 per note), encrypted and synced. In the dialog you see the word-by-word
  **differences** from the current version (red = removed, green = added) or the **preview**, and you can **restore** it
  (the current version stays in the history). Versions are decrypted only when you open them
- **Sync conflicts**: if the same note was edited on two devices, the note shows ⚠ and a
  "Compare and choose" banner: the two versions side by side with the differences highlighted, and **Keep this one** /
  **Keep both**. The discarded version goes into the history
- **Reminders ⏰**: date and time on the note (shortcuts +1 hour, tonight, tomorrow, Monday). At the right time a system
  notification arrives (browser: service worker; desktop: Windows notifications) plus an in-app alert; reminders that fell due
  while the app was closed arrive at the next unlock. "⏰ Reminders" view in the sidebar, "✓ Done" in the note banner,
  `is:reminder` / `is:overdue` search. Works with SecretClip open (even minimised or locked: in that case the
  notification doesn't show the title)
- **Notebook password 🔑** (🔑 icon on the selected notebook): the notebook's notes are encrypted with an extra
  password. Once unlocked (by opening one of its notes) it stays open until the vault is locked or "Lock now". Moving a
  note into/out of the notebook encrypts/decrypts it. Sub-notebooks don't inherit the protection
- **Encrypted text 🔏** (Insert → Encrypt the selected text): like in Evernote, a piece of text (a PIN, a password)
  becomes a 🔒 box that opens only with its own password; from there you can copy it or decrypt it back into the note
- **"＋ Insert" menu**: **tables** (right click on a cell for rows/columns, Tab to move to the next cell),
  **highlighted code** (highlight.js, 20 languages or auto-detection; right click to change the language),
  LaTeX **formulas** with KaTeX (inline or block, with preview), Mermaid **diagrams** (flowcharts, sequences, Gantt, mind
  maps…, with preview). Click a formula or diagram to edit it. The note stores only the source
- **PDF attachments 📄** (Insert → PDF, drag or paste): thumbnail of the first page, page count,
  full-screen viewer with zoom and "Download". The PDF text is indexed for search; scanned pages go through the
  local OCR. PDFs (up to 30 MB) are stored encrypted in 2.5 MB chunks, synced like notes
- **Sharing from Android**: with the PWA installed, "Share → SecretClip" from any app (text, links, photos, PDFs).
  The content is set aside until you unlock the vault, then it becomes a note tagged `shared`
- **Biometric unlock 🖐** (Settings, optional): Windows Hello, fingerprint or face through a passkey with the PRF extension.
  The password is not stored; it's turned on per device and the password keeps working
- **Language**: English or Italian (Settings → Language, also from the unlock screen); default = system language.
  Native-side messages and the Google sign-in pages follow the chosen language too
- Autosave, offline use (service worker), installable on PC and phone
- Google Drive sync: restore on a new device, side-by-side conflicts, propagation of deletions
- Password change, backup/restore from file (encrypted)
- **Extra security** (Settings → Security):
  - **Clear the clipboard** after copying (default 30 seconds, 0 = never). Applies to text, title and "Copy link",
    and the clipboard is also cleared when you lock the vault. In the web version the browser allows it only
    if SecretClip is in the foreground when time is up; the desktop app always does it
  - **Lock when the app goes to the background** (minimised, app switch on the phone, tab switch):
    never / immediately / after 30 s / 1 min (default) / 5 min. It doesn't fire while you pick a photo or a file
  - Auto-lock on inactivity, as before
- **Import and export** (Settings → Backup, import and export):
  - **⬇ Encrypted backup (.zip)**: the whole vault (notes, versions, attachments), restored with the same password: on a new device from the first screen with *Open a backup saved on this device…*, into an open vault with *Import…*
  - **⬇ Export to Markdown** (NOT encrypted, asks for confirmation): one folder per notebook, front matter with title, tags,
    dates and reminder, images and PDFs in `_resources/`, links between notes as relative links, `- [ ]` lists, tables,
    ```` ``` ```` code, `$$` formulas, ```` ```mermaid ```` diagrams. Protected notes still locked are skipped
  - **⬆ Import…**: SecretClip backups (.zip/.json), **Evernote** `.enex` (images, PDFs, checkboxes, tags, dates, reminders;
    Evernote encrypted text can't be imported), **Joplin** `.jex` (nested notebooks, tags, links between notes, images,
    to-dos with a due date → reminders), **Markdown** (single .md files or a folder in a .zip: subfolders → notebooks,
    relative images, front matter)

## Security model
| Item | Choice |
|---|---|
| Key derivation | PBKDF2-SHA256, 600,000 iterations, random 16 B salt |
| Master key | random AES-256, wrapped with AES-KW by the password-derived key |
| Data | AES-256-GCM, random IV for every save, AAD = record id (prevents record swapping) |
| Protected notes / notebooks | 2nd layer: AES-256-GCM with a PBKDF2 (600k) key from the note's or notebook's password, AAD = "note:"+id |
| In memory | **non-extractable** `CryptoKey` master key, dropped on lock; note/notebook keys only while open |
| On disk / Drive | only `salt`, the wrapped master key and encrypted blobs |
| Google Drive | `drive.appdata` scope: the app sees **only its own hidden folder**, not the rest of the Drive |
| HTML | allow-list sanitising on paste/load + restrictive Content-Security-Policy |

**The password cannot be recovered.** If you lose it, nobody (not even you) can read the notes. Changing the password
re-encrypts only the master key, so it's instant.

What stays visible to someone with access to your Drive: the number of notes, their sizes and modification timestamps. Titles and contents don't.

## Setting up Google Drive (once, about 10 minutes)
With **the same Google Cloud project** you create two OAuth clients: a *Web application* one (PWA) and a *Desktop app* one (Tauri).
The hidden Drive folder belongs to the project, so web and desktop see the same data.

1. Go to https://console.cloud.google.com and create a project (e.g. "SecretClip").
2. **APIs & Services → Library** and enable the **Google Drive API**.
3. **OAuth consent screen**: type *External*, fill in the app name and email, add the scope
   `.../auth/drive.appdata`. Leave the app in **Testing** mode and add your Gmail account among the *test users*
   (in Testing mode no Google verification is needed).
4. **Credentials → Create credentials → OAuth client ID → Web application**.
   Under *Authorized JavaScript origins* add `http://localhost:8765` and the URL where you'll publish the app
   (e.g. `https://yourname.github.io`).
5. Copy the **Client ID** (`xxxx.apps.googleusercontent.com`) into SecretClip → ⚙ Settings → *Connect Drive*.
6. **For the desktop app**: *Create credentials → OAuth client ID → Desktop app*. Copy the **Client ID** and **Client secret**
   into the desktop app settings. For installed apps Google doesn't treat the client secret as secret:
   protection comes from PKCE.

**Embedding the client in the desktop app (recommended).** So that users just press *Connect Drive* and sign in
with Google, with no Client ID to type: in the GitHub repository open *Settings → Secrets and variables → Actions*
and add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (the *Desktop app* client). The macOS and Windows builds
embed them and hide the Client ID fields. For a local build set the environment variables
`SECRETCLIP_GOOGLE_CLIENT_ID` and `SECRETCLIP_GOOGLE_CLIENT_SECRET` before `npm run build`.
Every user signs in with their own Google account and their notes go to their own Drive: the owner of the
Google Cloud project sees nothing. While the consent screen is in *Testing* mode, only the listed test users
can sign in and the sign-in expires after 7 days.

On a second device: on the start screen paste the Client ID and press **Restore from Google Drive**,
then unlock with the same password.

Web version: the Google token lasts about 1 hour. When it expires, the status shows "press Sync" and one click renews it.
The desktop app renews it by itself.

## Setting up OneDrive (alternative to Google Drive, about 10 minutes)
SecretClip syncs with **one service at a time**: choose it in ⚙ Settings → *Cloud sync*. Switching service
copies the whole vault to the new one; the files on the old one stay where they are.
The encrypted files go to the `Apps/SecretClip` folder of the user's OneDrive (the app sees only that folder).

1. Go to https://entra.microsoft.com (or https://portal.azure.com) → **App registrations → New registration**.
2. Name: `SecretClip` (it becomes the folder name). Supported account types:
   **Accounts in any organizational directory and personal Microsoft accounts** (works for both personal
   accounts and Microsoft 365).
3. **Authentication → Add a platform → Mobile and desktop applications**, custom redirect URIs
   `http://localhost` and `http://127.0.0.1` (the port is chosen at sign-in). No client secret is needed:
   it is a public client protected by PKCE.
4. **API permissions → Add → Microsoft Graph → Delegated**: `Files.ReadWrite.AppFolder` (and `offline_access`).
5. Copy the **Application (client) ID** into the GitHub repository: *Settings → Secrets and variables →
   Actions → New repository secret* `MS_CLIENT_ID`. The macOS and Windows builds embed it.
6. Web version (optional): **Add a platform → Single-page application** with redirect URI
   `https://<your-site>/auth-ms.html`, then type the Client ID in the settings. Microsoft keeps web
   sign-ins for about a day: after that, one click on Sync.

**Microsoft 365 for work** is already supported by the default tenant `common`. Notes:
- many organisations allow third-party apps only after **admin consent**: the IT admin grants it once
  for everyone in *Enterprise applications → SecretClip → Permissions*;
- for one organisation only, set the repository variable `MS_TENANT` (its domain or tenant ID) or change
  it in ⚙ Settings → *Microsoft 365 for work (advanced)*;
- if the organisation's policy rejects the app-folder permission, choose *The whole OneDrive* there
  (repository variable `MS_SCOPE=Files.ReadWrite`) and add that permission to the app registration;
- a *verified publisher* (Microsoft AI Cloud Partner Program) removes the "unverified" label on the consent page.

## Publishing (to use it from your phone)
Any static HTTPS hosting works: GitHub Pages, Cloudflare Pages, Netlify. Upload the `web/` folder as it is
and add the URL to the authorized origins. On the phone, open the site and choose "Add to Home screen" to install it.

## Structure
```
build-windows.ps1     Windows build with automatic installation of the prerequisites
package.json          Tauri CLI (npm run dev / build)
.github/workflows/    Windows, macOS and Linux builds on GitHub Actions
src-tauri/            desktop app (Rust): config, icons, Google PKCE sign-in + keychain
  src/oauth.rs        sign-in Google / Microsoft (PKCE, keychain)
  src/lib.rs          Google, browser, clipboard, quick-note shortcut and language commands
  src/clipboard.rs    clipboard kept out of the history + conditional clearing (arboard)
  src/browsers.rs     detection of installed browsers (Windows registry, /Applications, PATH)
  src/tray.rs         system tray icon, "stay in the tray" when closing
  src/updates.rs      automatic updates (active only with the signing key)
  src/i18n.rs         language of native messages (tr / trf!)
  tauri.conf.json     window, NSIS bundle (English/Italian), identifier it.secretclip.app
web/                  the app itself (identical for desktop and web)
  index.html          interface + CSP
  styles.css          responsive layout (3 columns on desktop, 1 on mobile), light/dark theme
  js/panes.js         resizable columns
  js/features.js      find & replace, outline, highlighter, focus mode, print, image viewer
  js/vault-extras.js  2FA codes (TOTP, QR), password generator and check, .scnote sharing
  js/merge.js         automatic three-way conflict merge (by blocks)
  vendor/jsqr, hash-wasm   QR reader (Apache 2.0) and Argon2id in WebAssembly (MIT)
  js/app.js           UI, editor, images, search, auto-lock, settings
  js/i18n.js          interface language: T('Italian text') → translation, language selector
  js/i18n-en.js       English dictionary (key = Italian text)
  js/crypto.js        vault, key derivation, AES-GCM encryption
  js/db.js            IndexedDB (encrypted data only)
  js/drive.js         OAuth (GIS on the web, native commands on desktop) + Drive REST v3
  js/onedrive.js      Microsoft sign-in (PKCE) + Graph app folder, metadata in the file name
  js/cloud.js         chosen service (Google Drive / OneDrive)
  js/vaults.js        list of the vaults on this device (database, cloud folder, file)
  js/vaultsui.js      vault switcher, .secretclip vault files
  js/sync.js          last-writer-wins sync, conflicts, tombstones
  js/blocks.js        block editing (handle, selection, dragging, undo)
  js/links.js         automatic links and the link context menu
  js/ocr.js           local OCR (Tesseract.js in a Web Worker)
  js/search.js        advanced search syntax (tag:, created:>…, is:, has:, -exclusions)
  js/notelinks.js     [[…]] links between notes with autocomplete
  js/templates.js     built-in templates (per language) and {{date}}… placeholders
  js/clipboard.js     private clipboard with automatic clearing
  js/diff.js          word-by-word comparison (history and conflicts)
  js/embeds.js        tables, highlighted code, formulas, diagrams, encrypted text, "Insert" dialogs
  js/pdfview.js       PDFs: thumbnail, text, OCR of scans, viewer (pdf.js)
  js/bio.js           unlock with Windows Hello / fingerprint (WebAuthn PRF)
  js/importers.js     Evernote/Joplin/Markdown/zip import, Markdown export
  sw.js               offline cache, Android share target, notification clicks
  vendor/tesseract/   WebAssembly OCR engine + ita/eng models (Apache 2.0), loaded only on first use
  vendor/inter, lucide   Inter typeface (OFL) and Lucide icons (ISC), used by js/icons.js
  vendor/pdfjs, katex, mermaid, hljs, fflate, marked   open source libraries, loaded only on first use
```

## Automatic updates (optional)
The desktop apps can update themselves (tauri-plugin-updater). Every update is verified with your public key, so
it is active only in builds made with your update signing key:
1. Generate the keys once: `npx tauri signer generate -w ~/.tauri/secretclip.key` (keep the private key and its
   password safe: losing it means users must reinstall by hand).
2. Repository *Settings → Secrets and variables → Actions*: secret `TAURI_SIGNING_PRIVATE_KEY` (content of the
   private key) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`; variable `UPDATER_PUBKEY` (content of the `.pub` file);
   variable `UPDATER_ENDPOINT`, a **public** address such as `https://example.org/secretclip/latest-{{target}}.json`
   (`{{target}}` becomes `windows`, `darwin` or `linux`).
3. On each `v*` tag the workflows attach `latest-windows.json`, `latest-darwin.json`, `latest-linux.json` and the
   `.sig` files to the release. The repository is public, so the releases can be the update source directly:
   `UPDATER_ENDPOINT` = `https://github.com/dibiax81/SecretClip/releases/latest/download/latest-{{target}}.json`
   (leave `UPDATER_DOWNLOAD_BASE` unset: the default is the GitHub releases). Forks or private copies can instead
   publish those files elsewhere and point `UPDATER_ENDPOINT` / `UPDATER_DOWNLOAD_BASE` there.

Without these settings the button *Settings → Desktop app → Check for updates* says updates are not active.

## Known limitations of the prototype
- Conflicts are merged block by block (paragraph, list, table…): two different changes inside the same paragraph
  are kept as two paragraphs, to be tidied up by hand.
- Attachments (images, PDFs) are encrypted with the vault key only, not with the password of a protected notebook
  (in notes with their own password images stay inside the note). Removing an image or PDF from a note leaves its
  encrypted file in the vault until the note is permanently deleted.
- With "download when opened", attachments not opened yet are not available offline.
- Printing from the macOS app is not supported by the system webview (it works in the browser and on Windows/Linux).
- Reminders notify only with SecretClip open (even minimised); no server sends push notifications.
- Biometric unlock needs PRF support: up-to-date Windows 11 with Windows Hello, Android with Google Password Manager,
  recent Chrome/Edge. In the desktop app it depends on the WebView2 version.
- The editor uses `contenteditable` + `execCommand`: fine for an MVP, but it should be replaced.
- Passwords of single notes, notebooks and encrypted text still use PBKDF2 (600k / 310k iterations); the vault password uses Argon2id.

## Roadmap
**Phase 1: PWA (this prototype)**
- [x] Images as separate encrypted attachments with on-demand loading
- [ ] TipTap/ProseMirror editor (tables, highlighter, block drag & drop)
- [x] Argon2id via WASM, one-click migration of existing vaults
- [x] Find & replace, outline, highlighter, focus mode, print, multiple selection, sorting, recurring reminders
- [x] 2FA codes (TOTP), password generator and check, encrypted note sharing, automatic conflict merge
- [x] Tags, pinned notes, trash, templates, links between notes, advanced search and saved searches
- [x] Version history, side-by-side conflicts, reminders, nested and protected notebooks, encrypted text
- [x] Encrypted PDF attachments, tables, code, formulas, diagrams, import/export, Android sharing
- [x] Biometric unlock (WebAuthn PRF) on supporting devices
- [x] English / Italian interface
- [x] OneDrive sync as an alternative to Google Drive (personal accounts, Microsoft 365 ready)

**Phase 2: Desktop with Tauri** ✅ base ready (loopback PKCE sign-in, refresh token in the keychain, single instance)
- [x] Global "quick note" shortcut
- [x] System tray icon
- [x] Automatic updates (tauri-plugin-updater, signed): ready, needs your signing key and a public address
- [ ] Code signing of the exe (avoids the SmartScreen warning)
- [x] macOS build (universal `.dmg`), automatic GitHub releases
- [x] Linux build (AppImage + .deb)

**Phase 3: Android with Capacitor**
- Same web code packaged as a native app.
- OAuth with the native Google Sign-In plugin (Android-type client ID + SHA-1).
- On top: fingerprint unlock (BiometricPrompt + Android Keystore),
  FLAG_SECURE to block screenshots and previews in the recent apps.

The data format (vault.json + item-*.json) is identical on all three platforms, so sync works across all of them.

## License
Copyright (C) 2026 dibiax81

SecretClip is free software: you can redistribute it and/or modify it under the terms of the
**GNU Affero General Public License v3.0** as published by the Free Software Foundation (see [`LICENSE`](LICENSE)).
If you distribute a modified version, or offer it to others over a network, you must make its source code
available under the same license.

It is distributed **without any warranty**, not even the implied warranty of merchantability or fitness for a
particular purpose. In particular: SecretClip encrypts your notes with your password, and **a forgotten password
cannot be recovered** by anyone. Keep the recovery kit and regular backups.

Third-party components and their licenses: [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
Privacy policy: https://dibiax81.github.io/secretclip-site/privacy.html
