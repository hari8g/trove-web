/**
 * Materialize hoisted dependencies under apps/desktop/node_modules for electron-packager.
 * pnpm workspaces often keep transitive deps only at the monorepo root.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(__dirname, '..');
const rootDir = path.join(appDir, '../..');
const appNodeModules = path.join(appDir, 'node_modules');
const rootNodeModules = path.join(rootDir, 'node_modules');

function linkEntry(name) {
  const target = path.join(rootNodeModules, name);
  const dest = path.join(appNodeModules, name);

  if (!existsSync(target) || existsSync(dest)) {
    return;
  }

  const type = lstatSync(target).isDirectory() ? 'dir' : 'file';
  symlinkSync(target, dest, type);
}

function linkScoped(scope) {
  const scopeDir = path.join(rootNodeModules, scope);
  if (!existsSync(scopeDir)) return;

  const destScope = path.join(appNodeModules, scope);
  mkdirSync(destScope, { recursive: true });

  for (const name of readdirSync(scopeDir)) {
    linkEntry(path.join(scope, name));
  }
}

mkdirSync(appNodeModules, { recursive: true });

for (const name of readdirSync(rootNodeModules)) {
  if (name.startsWith('.')) continue;
  if (name.startsWith('@')) {
    linkScoped(name);
  } else {
    linkEntry(name);
  }
}

console.log('[prepare-packaging] linked root node_modules into apps/desktop/node_modules');
