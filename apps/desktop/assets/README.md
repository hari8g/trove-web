# Trove desktop packaging assets

Required for **DMG** builds (optional for ZIP):

| File | Purpose |
|------|---------|
| `icon.icns` | macOS app icon |
| `icon.png` | Source PNG (512×512+) used to generate `.icns` |
| `dmg-background.png` | DMG window background (600×400 recommended) |

Generate placeholders on macOS:

```bash
pnpm --filter trove-web generate:assets
```

## Build distributables

From the repo root (Node 20 recommended, see `.nvmrc`):

```bash
pnpm package   # .app bundle in apps/desktop/out/
pnpm make      # DMG + ZIP in apps/desktop/out/make/
```

`prepackage` builds workspace deps, the renderer, packaging assets, DMG native helpers, and rebuilds Electron native modules (`better-sqlite3`, `node-pty`).

Replace placeholder assets with branded artwork before release. For signed/notarized builds, set:

- `APPLE_SIGNING_IDENTITY`
- `APPLE_ID`, `APPLE_ID_PASSWORD`, `APPLE_TEAM_ID` (notarization)
