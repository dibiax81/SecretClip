# SecretClip Web Clipper

Browser extension (Chrome, Edge, Brave, Firefox 121+) that saves pages, selections, screenshots and links
into **SecretClip desktop**. The extension sends the content only to the app on the same computer
(`http://127.0.0.1:47615`), protected by a pairing code; the app encrypts it as a note.

## Install (developer mode)

1. SecretClip desktop → **Settings → Web clipper** → turn it on and copy the pairing code.
2. Chrome/Edge: open `chrome://extensions`, turn on *Developer mode*, **Load unpacked** → this `clipper` folder.
   Firefox: `about:debugging` → *This Firefox* → **Load Temporary Add-on** → `manifest.json`.
3. Click the SecretClip icon in the toolbar, open **Pairing**, paste the code, **Save**.

Use the popup buttons (Article, Selection, Whole page, Screenshot, Link only) or the right-click menu.
"Embed images" asks for permission to read the images of the sites, so they are stored inside the note
(the app itself never loads anything from the internet).
