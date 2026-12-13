// The Linux app (build 46, so Linux can join WiFi games with Windows and Android; Michael asked 2026-12-12 for
// "cross play ie. Windows, linux, and android"): the same Electron app as Windows (offline/app), for 64-bit Linux.
// usage: node build.mjs && node offline/build-linux.mjs     makes dist/Highline-Run-Linux.tar.gz
// Unpack it and run "Highline Run.sh" (or highline-run --no-sandbox): a downloaded Electron cannot use Chromium's
// setuid sandbox, and Ubuntu 24.04 and later block the other one for apps that are not installed.
import { writeFileSync, mkdirSync, existsSync, rmSync, renameSync, cpSync, statSync, readdirSync, chmodSync, readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { offlinePage } from './page.mjs';

const ELECTRON = '45.4.1', VERSION = '1.46.0', NAME = 'Highline Run', DIR = 'Highline-Run';
const here = (p) => new URL(p, import.meta.url).pathname;
const dist = (p) => new URL('../dist/' + p, import.meta.url).pathname;

const page = offlinePage();
mkdirSync(here('.cache'), { recursive: true });
const zip = here(`.cache/electron-v${ELECTRON}-linux-x64.zip`);
if (!existsSync(zip)) execFileSync('curl', ['-sSfL', '-o', zip, `https://github.com/electron/electron/releases/download/v${ELECTRON}/electron-v${ELECTRON}-linux-x64.zip`], { stdio: 'inherit' });
const out = dist('linux'), dir = out + '/' + DIR;
rmSync(out, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
execFileSync('unzip', ['-q', zip, '-d', dir]);
renameSync(dir + '/electron', dir + '/highline-run');
rmSync(dir + '/resources/default_app.asar', { force: true });
for (const f of readdirSync(dir + '/locales')) if (f !== 'en-US.pak') rmSync(dir + '/locales/' + f);
const app = dir + '/resources/app'; mkdirSync(app, { recursive: true });
writeFileSync(app + '/package.json', JSON.stringify({ name: 'highline-run', productName: NAME, version: VERSION, main: 'main.js' }, null, 2));
for (const f of ['main.js', 'preload.js', 'lan.js']) cpSync(here('app/' + f), app + '/' + f);
writeFileSync(app + '/index.html', page);
writeFileSync(app + '/icon.png', readFileSync(here('icons/icon-256.png')));
cpSync(here('icons/icon-256.png'), dir + '/icon.png');
writeFileSync(dir + '/Highline Run.sh', '#!/bin/sh\n# Highline Run for Linux: starts the game from this folder\ncd "$(dirname "$0")" && exec ./highline-run --no-sandbox "$@"\n');
writeFileSync(dir + '/HOW TO PLAY.txt', [
  'Highline Run for Linux (64-bit)', '',
  'Run "Highline Run.sh" in this folder (double-click it and choose Run, or type ./"Highline Run.sh" in a terminal).',
  'No internet is needed. F11 switches full screen. Esc opens the menu; Controls in the menu changes keys and buttons.', '',
  'WiFi games: menu, Two players, then Host or Join. If a firewall is on (for example ufw), allow TCP 47800 and UDP 47801:',
  '  sudo ufw allow 47800/tcp && sudo ufw allow 47801/udp', '',
  'Progress is saved on this computer (in ~/.config/Highline Run).', '',
].join('\n'));
for (const f of ['highline-run', 'Highline Run.sh', 'chrome_crashpad_handler']) if (existsSync(dir + '/' + f)) chmodSync(dir + '/' + f, 0o755);
const tgz = dist('Highline-Run-Linux.tar.gz'); rmSync(tgz, { force: true });
execFileSync('tar', ['-czf', tgz, DIR], { cwd: out });
console.log('Highline-Run-Linux.tar.gz', (statSync(tgz).size / 1048576).toFixed(1) + ' MB');
