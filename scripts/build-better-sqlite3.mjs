#!/usr/bin/env node
/**
 * Build better-sqlite3 for the current Node ABI.
 * Rebuilds when missing or compiled for a different Node version (common after nvm switch).
 */
import { spawnSync } from 'child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'packages/riaf/package.json'));

const binDir = join(root, 'scripts', 'bin');
const pythonWrapper = join(binDir, 'python3');
mkdirSync(binDir, { recursive: true });
if (existsSync(pythonWrapper)) {
  chmodSync(pythonWrapper, 0o755);
}

const nativePath = [
  binDir,
  '/usr/bin',
  '/bin',
  '/usr/sbin',
  '/sbin',
  '/opt/homebrew/bin',
  '/opt/homebrew/sbin',
].join(':');

const env = {
  ...process.env,
  PATH: nativePath,
  PYTHON: '/usr/bin/python3',
  npm_config_python: '/usr/bin/python3',
};

writeFileSync(
  join(root, '.env.local'),
  `PATH=${nativePath}\nPYTHON=/usr/bin/python3\nnpm_config_python=/usr/bin/python3\n`,
);

function findBetterSqlite3PackageDirs() {
  const dirs = new Set();

  try {
    dirs.add(dirname(require.resolve('better-sqlite3/package.json')));
  } catch {
    // not installed
  }

  const hoisted = join(root, 'node_modules', 'better-sqlite3');
  if (existsSync(join(hoisted, 'package.json'))) {
    dirs.add(hoisted);
  }

  const pnpmRoot = join(root, 'node_modules', '.pnpm');
  if (existsSync(pnpmRoot)) {
    for (const entry of readdirSync(pnpmRoot)) {
      if (!entry.startsWith('better-sqlite3@')) continue;
      const pkgDir = join(pnpmRoot, entry, 'node_modules', 'better-sqlite3');
      if (existsSync(join(pkgDir, 'package.json'))) {
        dirs.add(pkgDir);
      }
    }
  }

  return [...dirs];
}

function canLoadBetterSqlite3(pkgDir) {
  try {
    const pkgRequire = createRequire(join(pkgDir, 'package.json'));
    const Database = pkgRequire('./lib/database.js');
    const db = new Database(':memory:');
    db.close();
    return true;
  } catch {
    return false;
  }
}

function rebuildPackage(pkgDir) {
  const target = process.versions.node;
  console.log(
    `[trove-web] Building better-sqlite3 at ${pkgDir} for Node ${process.version} (target ${target})…`,
  );

  const buildDir = join(pkgDir, 'build');
  if (existsSync(buildDir)) {
    rmSync(buildDir, { recursive: true, force: true });
  }

  const nodeGypJs = join(root, 'node_modules', '@electron', 'node-gyp', 'bin', 'node-gyp.js');
  const result = spawnSync(process.execPath, [nodeGypJs, 'rebuild', '--release'], {
    cwd: pkgDir,
    env: {
      ...env,
      npm_config_target: target,
      npm_config_runtime: 'node',
      npm_config_disturl: 'https://nodejs.org/dist',
    },
    stdio: 'inherit',
  });
  return result.status === 0;
}

const packageDirs = findBetterSqlite3PackageDirs();
if (packageDirs.length === 0) {
  console.log('[trove-web] better-sqlite3 not installed yet; skipping native build');
  process.exit(0);
}

let failed = false;
for (const pkgDir of packageDirs) {
  if (canLoadBetterSqlite3(pkgDir)) {
    continue;
  }

  if (!rebuildPackage(pkgDir)) {
    failed = true;
    continue;
  }

  if (!canLoadBetterSqlite3(pkgDir)) {
    console.error(`[trove-web] better-sqlite3 still fails to load after build: ${pkgDir}`);
    failed = true;
  }
}

if (failed) {
  console.error(
    '[trove-web] better-sqlite3 build failed. Prefer Node 20 (`nvm use`) per .nvmrc, then run: pnpm install',
  );
  process.exit(1);
}

console.log('[trove-web] better-sqlite3 ready for Node', process.version);
