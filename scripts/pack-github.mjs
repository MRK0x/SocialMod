// Builds the GitHub release package: dist/ zipped as release/SocialMod-<version>.zip.
// Unlike the store package it keeps the manifest `key`, so a "Load unpacked" install gets
// the fixed extension id the SocialMod MCP companion pairs with.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const manifest = JSON.parse(fs.readFileSync('dist/manifest.json', 'utf8'));
const version = manifest.version;
if (!manifest.key) throw new Error('dist/manifest.json has no key: the release would get a random extension id');
fs.mkdirSync('release', { recursive: true });
const zip = path.resolve('release', `SocialMod-${version}.zip`);
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-qr9X', zip, '.', '-x', '*.DS_Store', '*.map'], { cwd: 'dist' });
console.log(`[pack:github] ${zip} (${(fs.statSync(zip).size / 1048576).toFixed(1)} MB)`);
