import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerDMG } from '@electron-forge/maker-dmg';
import { MakerZIP } from '@electron-forge/maker-zip';
import { AutoUnpackNativesPlugin } from '@electron-forge/plugin-auto-unpack-natives';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.join(__dirname, 'assets');
const iconIcns = path.join(assetsDir, 'icon.icns');
const dmgBackground = path.join(assetsDir, 'dmg-background.png');

const signingIdentity = process.env.APPLE_SIGNING_IDENTITY;
const appleId = process.env.APPLE_ID;

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    derefSymlinks: true,
    name: 'Trove',
    executableName: 'Trove',
    appBundleId: 'com.trove.desktop',
    ...(existsSync(iconIcns) ? { icon: path.join(assetsDir, 'icon') } : {}),
    ...(signingIdentity
      ? {
          osxSign: {
            identity: signingIdentity,
          },
        }
      : {}),
    ...(appleId && process.env.APPLE_ID_PASSWORD && process.env.APPLE_TEAM_ID
      ? {
          osxNotarize: {
            appleId,
            appleIdPassword: process.env.APPLE_ID_PASSWORD,
            teamId: process.env.APPLE_TEAM_ID,
          },
        }
      : {}),
    ...(existsSync(assetsDir) ? { extraResource: [assetsDir] } : {}),
    ignore: [
      /^\/src(\/|$)/,
      /^\/scripts(\/|$)/,
      /^\/assets\/README\.md$/,
      /^\/forge\.config\.ts$/,
      /^\/vite\.ui\.config\.ts$/,
      /^\/tsconfig.*\.json$/,
      /^\/node_modules\/\.vite(\/|$)/,
    ],
  },
  rebuildConfig: {},
  makers: [
    ...(existsSync(iconIcns) && existsSync(dmgBackground)
      ? [
          new MakerDMG({
            background: dmgBackground,
            icon: iconIcns,
            iconSize: 80,
          }),
        ]
      : []),
    new MakerZIP({}, ['darwin']),
  ],
  plugins: [new AutoUnpackNativesPlugin({})],
};

export default config;
