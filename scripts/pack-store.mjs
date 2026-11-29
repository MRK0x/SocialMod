// Builds the Chrome Web Store package: dist/ without the development `key`
// (the store assigns its own id), zipped into release/socialmod-<version>.zip.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const manifest = JSON.parse(fs.readFileSync('dist/manifest.json', 'utf8'));
const version = manifest.version;
const stage = path.join('release', `socialmod-${version}`);
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync('release', { recursive: true });
fs.cpSync('dist', stage, { recursive: true });

delete manifest.key;
if (manifest.description.length > 132) throw new Error('manifest description must be at most 132 characters');
fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2));

const zip = path.resolve('release', `socialmod-${version}.zip`);
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-qr9X', zip, '.', '-x', '*.DS_Store', '*.map'], { cwd: stage });
fs.rmSync(stage, { recursive: true, force: true });
console.log(`[pack:store] ${zip} (${(fs.statSync(zip).size / 1048576).toFixed(1)} MB)`);
