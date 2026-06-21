import { app, protocol } from 'electron';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

// Handle Squirrel startup events on Windows
if (require('electron-squirrel-startup')) {
  app.quit();
}

app.setName('Trove');
app.setPath('userData', path.join(app.getPath('appData'), 'trove-web'));

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'trove',
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
  {
    scheme: 'attachment',
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true },
  },
]);

app.on('ready', async () => {
  try {
    const { main } = await import('./main.js');
    await main();
  } catch (err) {
    console.error('[Trove] Failed to start:', err);
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', async () => {
  // macOS re-activate — window recreated by WindowService if needed
});
