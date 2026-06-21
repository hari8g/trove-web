#!/usr/bin/env node
/**
 * Waits for the Vite dev server, then launches Electron.
 * Used by `pnpm dev:full` so one command starts everything.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const VITE_URL = 'http://localhost:5173';
const MAX_ATTEMPTS = 60;
const INTERVAL_MS = 500;

async function waitForVite() {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(VITE_URL);
      if (res.ok) {
        console.log('[dev:full] Vite ready — launching Electron…');
        return;
      }
    } catch {
      // not ready yet
    }
    if (attempt === 1) {
      console.log('[dev:full] Waiting for Vite at http://localhost:5173 …');
    }
    await new Promise((r) => setTimeout(r, INTERVAL_MS));
  }
  console.error('[dev:full] Timed out waiting for Vite. Check the renderer terminal for errors.');
  process.exit(1);
}

await waitForVite();

const { spawnSync } = await import('node:child_process');
const ensureNative = spawnSync(
  process.execPath,
  [path.join(desktopRoot, '../../scripts/ensure-electron-native.mjs')],
  { cwd: desktopRoot, stdio: 'inherit' },
);
if (ensureNative.status !== 0) {
  process.exit(ensureNative.status ?? 1);
}

const backendEntry = path.join(desktopRoot, 'dist/backend/index.js');
if (!fs.existsSync(backendEntry)) {
  console.log('[dev:full] Compiling backend…');
  await new Promise((resolve, reject) => {
    const tsc = spawn('pnpm', ['exec', 'tsc', '-p', 'tsconfig.backend.json'], {
      cwd: desktopRoot,
      stdio: 'inherit',
      shell: true,
    });
    tsc.on('exit', (code) => (code === 0 ? resolve(undefined) : reject(new Error('tsc failed'))));
  });
}

const electronPath = require('electron');
const child = spawn(electronPath, [backendEntry], {
  cwd: desktopRoot,
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: 'development' },
});

child.on('exit', (code) => process.exit(code ?? 0));
