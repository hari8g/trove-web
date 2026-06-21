#!/usr/bin/env node
/**
 * Creates placeholder macOS packaging assets (icon.icns + dmg-background.png).
 * Uses macOS `sips` / `iconutil` when available; skips gracefully elsewhere.
 */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.join(__dirname, '../assets');
const iconPng = path.join(assetsDir, 'icon.png');
const iconIcns = path.join(assetsDir, 'icon.icns');
const dmgBackground = path.join(assetsDir, 'dmg-background.png');
const iconsetDir = path.join(assetsDir, 'icon.iconset');

function run(cmd) {
  execSync(cmd, { stdio: 'inherit' });
}

function hasCommand(name) {
  try {
    execSync(`command -v ${name}`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

mkdirSync(assetsDir, { recursive: true });

if (process.platform !== 'darwin' || !hasCommand('sips')) {
  console.warn(
    '[trove-web] Skipping packaging asset generation (requires macOS with sips).',
  );
  console.warn('[trove-web] Add assets/icon.icns and assets/dmg-background.png manually for DMG builds.');
  process.exit(0);
}

if (!existsSync(iconPng)) {
  const genericIcon =
    '/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericApplicationIcon.icns';
  if (existsSync(genericIcon)) {
    run(`sips -s format png -z 512 512 "${genericIcon}" --out "${iconPng}"`);
  }
}

if (existsSync(iconPng) && !existsSync(iconIcns)) {
  rmSync(iconsetDir, { recursive: true, force: true });
  mkdirSync(iconsetDir, { recursive: true });

  const sizes = [16, 32, 128, 256, 512];
  for (const size of sizes) {
    run(`sips -z ${size} ${size} "${iconPng}" --out "${path.join(iconsetDir, `icon_${size}x${size}.png`)}"`);
    if (size <= 256) {
      const double = size * 2;
      run(
        `sips -z ${double} ${double} "${iconPng}" --out "${path.join(iconsetDir, `icon_${size}x${size}@2x.png`)}"`,
      );
    }
  }

  run(`iconutil -c icns "${iconsetDir}" -o "${iconIcns}"`);
  rmSync(iconsetDir, { recursive: true, force: true });
}

if (!existsSync(dmgBackground)) {
  // Solid dark background for DMG window (600×400)
  const tmpSvg = path.join(assetsDir, '.dmg-bg.svg');
  writeFileSync(
    tmpSvg,
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#0f0f0f"/></svg>`,
  );
  run(`sips -s format png "${tmpSvg}" --out "${dmgBackground}"`);
  rmSync(tmpSvg, { force: true });
}

console.log('[trove-web] Packaging assets ready in apps/desktop/assets/');
