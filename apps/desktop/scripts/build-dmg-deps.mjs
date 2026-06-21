#!/usr/bin/env node
/**
 * Build native modules required by @electron-forge/maker-dmg (appdmg).
 * Resolve from maker-dmg so we compile the same copy Forge loads at runtime.
 */
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'darwin') {
  process.exit(0);
}

const forgeRequire = createRequire(
  import.meta.resolve('@electron-forge/maker-dmg/package.json'),
);

function ensureNativeBuilt(name, artifact) {
  let pkgDir;
  try {
    pkgDir = path.dirname(forgeRequire.resolve(`${name}/package.json`));
  } catch {
    console.warn(`[build-dmg-deps] ${name} not installed; skipping.`);
    return;
  }

  const builtFile = path.join(pkgDir, artifact);
  if (existsSync(builtFile)) {
    return;
  }

  console.log(`[build-dmg-deps] Building ${name} at ${pkgDir}…`);
  execSync('npx node-gyp rebuild', {
    cwd: pkgDir,
    stdio: 'inherit',
  });
}

ensureNativeBuilt('macos-alias', 'build/Release/volume.node');
ensureNativeBuilt('fs-xattr', 'build/Release/xattr.node');
