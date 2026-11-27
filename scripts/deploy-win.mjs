// Copies dist/ to a Windows folder (when building inside WSL) so Chrome on Windows
// loads the extension from a native path: faster file access, and a rebuild never
// pulls files out from under a running extension.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ps = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
if (!fs.existsSync(ps)) {
  console.log('[deploy:win] Not running under WSL: nothing to do.');
  process.exit(0);
}
const profile = execFileSync(ps, ['-NoProfile', '-Command', '$env:USERPROFILE'], { cwd: '/mnt/c' }).toString().trim();
const winTarget = `${profile}\\InstaMod\\dist`;
const target = execFileSync('wslpath', ['-u', winTarget]).toString().trim();

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.cpSync('dist', target, { recursive: true });
console.log(`[deploy:win] Copied to ${winTarget}`);
console.log('[deploy:win] In chrome://extensions → Load unpacked → choose that folder (once), then just press Reload after each deploy.');
