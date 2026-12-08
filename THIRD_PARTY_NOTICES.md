# Third-party notices

SecretClip is released under the GNU Affero General Public License v3.0 (see `LICENSE`).
It includes or uses the following third-party components, each under its own license. The full license texts are
in the folders listed below; they are compatible with distribution alongside AGPL-3.0 code.

## Bundled in `web/vendor/`

| Component | License | License file |
|---|---|---|
| fflate (Arjun Barrett) | MIT | `web/vendor/fflate/LICENSE` |
| hash-wasm, Argon2 (Dani Biró) | MIT | `web/vendor/hash-wasm/LICENSE` |
| highlight.js (Ivan Sagalaev and contributors) | BSD-3-Clause | `web/vendor/hljs/LICENSE` |
| Inter font (The Inter Project Authors) | SIL Open Font License 1.1 | `web/vendor/inter/LICENSE` |
| jsQR (jsQR contributors) | Apache-2.0 | `web/vendor/jsqr/LICENSE` |
| KaTeX and its fonts (Khan Academy and contributors) | MIT | `web/vendor/katex/LICENSE` |
| Lucide icons, subset in `web/js/icons.js` (Lucide Contributors) | ISC | `web/vendor/lucide/LICENSE` |
| marked (MarkedJS, Christopher Jeffrey) | MIT | `web/vendor/marked/LICENSE` |
| Mermaid (Knut Sveidqvist and contributors) | MIT | `web/vendor/mermaid/LICENSE` |
| PDF.js (Mozilla Foundation) | Apache-2.0 | `web/vendor/pdfjs/LICENSE` |
| PDF.js CMaps (Adobe) | BSD-3-Clause | `web/vendor/pdfjs/cmaps/LICENSE` |
| PDF.js ICC profiles | CC0-1.0 | `web/vendor/pdfjs/iccs/LICENSE` |
| PDF.js standard fonts (Foxit / PDFium; Liberation by Red Hat) | BSD-3-Clause; GPL-2.0 with font exception (separate font files, shipped unmodified) | `web/vendor/pdfjs/standard_fonts/` |
| PDF.js WebAssembly modules (JBIG2, OpenJPEG, QCMS, QuickJS) | Apache-2.0 / BSD-2-Clause / MIT | `web/vendor/pdfjs/wasm/` |
| QR Code Generator (Kazuhiko Arase) | MIT | `web/vendor/qrcode/LICENSE` |
| Tesseract.js, tesseract-core and trained data `eng`/`ita` | Apache-2.0 | `web/vendor/tesseract/LICENSE-tesseract.js.txt` |
| Transformers.js (Hugging Face) | Apache-2.0 | `web/vendor/transformers/LICENSE` |
| ONNX Runtime Web loader (Microsoft) | MIT | `web/vendor/transformers/LICENSE-onnxruntime` |

## Downloaded at runtime (only when the user turns the feature on)

| Component | Source | License |
|---|---|---|
| ONNX Runtime Web engine (`.wasm`), checked against a pinned SHA-256 | cdn.jsdelivr.net (npm `onnxruntime-web`) | MIT |
| Whisper speech-recognition models (`onnx-community/whisper-*`) | huggingface.co | MIT (OpenAI Whisper) |

## Desktop app (Rust crates, `src-tauri/Cargo.lock`)

The desktop app is built with [Tauri](https://tauri.app) and about 600 Rust crates. They are all under permissive or
weak-copyleft licenses: mostly MIT and/or Apache-2.0, plus BSD-2/3-Clause, ISC, Zlib, BSL-1.0, Unicode-3.0,
CDLA-Permissive-2.0 (`webpki-roots`), MPL-2.0 (`cssparser`, `selectors`, `dtoa-short`, `option-ext`) and
Unlicense/CC0 dual licenses. MPL-2.0 sources are available unmodified from crates.io.
To list every crate with its license: `cd src-tauri && cargo metadata --format-version 1`
(or `cargo install cargo-about && cargo about generate`).

## Services

SecretClip can talk to Google Drive, Microsoft OneDrive (Microsoft Graph), WebDAV servers, S3-compatible storage
and the Have I Been Pwned "Pwned Passwords" range API (`api.pwnedpasswords.com`, by Troy Hunt, data under
CC BY 4.0). Names and trademarks belong to their owners; SecretClip is not affiliated with or endorsed by them.
"QR Code" is a registered trademark of DENSO WAVE INCORPORATED. Evernote, OneNote and Joplin are mentioned only to
describe import formats and inspiration.
