import { Menu, app, shell, type BrowserWindow } from 'electron';

export type AppMenuActions = {
  onNewAgent: () => void;
  onOpenFolder: () => void;
  onOpenSettings: () => void;
  onAnalyseRepository: () => void;
  onCancelRun: () => void;
  onSave: () => void;
  getWindow: () => BrowserWindow | null;
};

export function buildNativeMacOSMenu(actions: AppMenuActions): void {
  if (process.platform !== 'darwin') return;

  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        {
          label: 'Settings…',
          accelerator: 'CmdOrCtrl+,',
          click: () => actions.onOpenSettings(),
        },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        {
          label: 'New Agent',
          accelerator: 'CmdOrCtrl+N',
          click: () => actions.onNewAgent(),
        },
        {
          label: 'Open Folder…',
          accelerator: 'CmdOrCtrl+O',
          click: () => actions.onOpenFolder(),
        },
        { type: 'separator' },
        {
          label: 'Save',
          accelerator: 'CmdOrCtrl+S',
          click: () => actions.onSave(),
        },
      ],
    },
    { label: 'Edit', role: 'editMenu' },
    { label: 'View', role: 'viewMenu' },
    {
      label: 'Agent',
      submenu: [
        {
          label: 'Analyse Repository',
          accelerator: 'CmdOrCtrl+Shift+K',
          click: () => actions.onAnalyseRepository(),
        },
        {
          label: 'Cancel Run',
          accelerator: 'Escape',
          click: () => actions.onCancelRun(),
        },
      ],
    },
    { label: 'Window', role: 'windowMenu' },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Documentation',
          click: () => void shell.openExternal('https://github.com/hari8g/trove_v1'),
        },
        {
          label: 'Toggle Dev Tools',
          accelerator: 'CmdOrCtrl+Option+I',
          click: () => actions.getWindow()?.webContents.toggleDevTools(),
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

export function sendMenuAction(window: BrowserWindow | null, action: string): void {
  if (!window || window.isDestroyed()) return;
  window.webContents.send('app:menu-action', action);
}
