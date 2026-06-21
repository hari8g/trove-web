#!/usr/bin/env node
/**
 * Rebuild native addons (better-sqlite3, node-pty) for the Electron version in apps/desktop.
 */
import { spawnSync } from 'child_process';
import { chmodSync, existsSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const desktopDir = join(root, 'apps/desktop');
const binDir = join(root, 'scripts/bin');
const pythonWrapper = join(binDir, 'python3');

mkdirSync(binDir, { recursive: true });
if (existsSync(pythonWrapper)) {
  chmodSync(pythonWrapper, 0o755);
}

const env = {
  ...process.env,
  PATH: [
    binDir,
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
  ].join(':'),
  PYTHON: '/usr/bin/python3',
  npm_config_python: '/usr/bin/python3',
};

console.log('[trove-web] Rebuilding native modules for Electron…');

const result = spawnSync(
  'pnpm',
  ['exec', 'electron-rebuild', '-f', '-w', 'better-sqlite3,node-pty'],
  { cwd: desktopDir, env, stdio: 'inherit' },
);

if (result.status !== 0) {
  console.error('[trove-web] electron-rebuild failed');
  process.exit(result.status ?? 1);
}

console.log('[trove-web] Electron native modules rebuilt successfully');
