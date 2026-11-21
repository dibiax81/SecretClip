// Writes the manifest read by the automatic updater (tauri-plugin-updater) for one platform:
//   node scripts/updater-json.mjs <version> <platform keys, comma separated> <download url> <.sig file> <output.json>
// e.g. node scripts/updater-json.mjs 0.3.0 windows-x86_64 https://…/SecretClip_0.3.0_x64-setup.exe setup.exe.sig latest-windows.json
// The app reads latest-{{target}}.json (windows / darwin / linux) from the UPDATER_ENDPOINT address: see README.
import { readFileSync, writeFileSync } from 'node:fs';

const [version, keys, url, sigFile, out] = process.argv.slice(2);
if (!out) { console.error('usage: updater-json.mjs <version> <platforms> <url> <sig file> <out>'); process.exit(1); }
const signature = readFileSync(sigFile, 'utf8').trim();
const platforms = Object.fromEntries(keys.split(',').map(k => [k.trim(), { signature, url }]));
const notes = process.env.UPDATE_NOTES || `SecretClip ${version}`;
writeFileSync(out, JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }, null, 2));
console.log(`${out}: ${Object.keys(platforms).join(', ')} -> ${url}`);
