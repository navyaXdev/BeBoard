import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import {
  type DesktopMenuCommand,
  type DesktopRecentProject,
} from './shared/ipcChannels';
import { computeNextZoomFactor } from './shared/shortcuts';

export interface ApplicationMenuDeps {
  sendCommand: (command: DesktopMenuCommand, filePath?: string) => void;
  getRecentProjects: () => DesktopRecentProject[];
  clearRecentProjects: () => void;
  reloadWindow: () => void;
  toggleFullscreen: () => void;
  applyZoom: (action: 'in' | 'out' | 'reset') => void;
  minimizeWindow: () => void;
  toggleMaximizeWindow: () => void;
  isWindowMaximized: () => boolean;
  exitApplication: () => void;
}

const MAX_RECENT_IN_MENU = 10;

function formatRecentLabel(entry: DesktopRecentProject): string {
  const safeName = entry.name.replace(/&/g, '&&').slice(0, 60);
  return entry.available ? safeName : `${safeName} (Missing)`;
}

/**
 * Pure builder for the native Windows application menu template.
 * Keeps menu structure, labels, accelerators, and action routing unit-testable.
 */
export function buildApplicationMenuTemplate(
  deps: ApplicationMenuDeps
): MenuItemConstructorOptions[] {
  const recent = deps.getRecentProjects().slice(0, MAX_RECENT_IN_MENU);
  const recentSubmenu: MenuItemConstructorOptions[] =
    recent.length > 0
      ? [
          ...recent.map((entry) => ({
            label: formatRecentLabel(entry),
            enabled: entry.available,
            toolTip: entry.filePath,
            click: () => deps.sendCommand('open-recent', entry.filePath),
          })),
          { type: 'separator' },
          {
            label: 'Clear Recent List',
            click: () => deps.clearRecentProjects(),
          },
        ]
      : [
          {
            label: 'No Recent Projects',
            enabled: false,
          },
        ];

  return [
    {
      label: '&File',
      submenu: [
        {
          label: 'New Project',
          accelerator: 'CmdOrCtrl+N',
          click: () => deps.sendCommand('new-project'),
        },
        {
          label: 'Open Project…',
          accelerator: 'CmdOrCtrl+O',
          click: () => deps.sendCommand('open-project'),
        },
        {
          label: 'Open Recent',
          submenu: recentSubmenu,
        },
        { type: 'separator' },
        {
          label: 'Save',
          accelerator: 'CmdOrCtrl+S',
          click: () => deps.sendCommand('save-project'),
        },
        {
          label: 'Save As…',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => deps.sendCommand('save-project-as'),
        },
        { type: 'separator' },
        {
          label: 'Import Project…',
          accelerator: 'CmdOrCtrl+I',
          click: () => deps.sendCommand('import-project'),
        },
        {
          label: 'Export Project…',
          accelerator: 'CmdOrCtrl+E',
          click: () => deps.sendCommand('export-project'),
        },
        { type: 'separator' },
        {
          label: 'Close Project',
          accelerator: 'CmdOrCtrl+Shift+W',
          click: () => deps.sendCommand('close-project'),
        },
        { type: 'separator' },
        {
          label: 'Exit',
          accelerator: 'Alt+F4',
          click: () => deps.exitApplication(),
        },
      ],
    },
    {
      label: '&Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          registerAccelerator: false,
          click: () => deps.sendCommand('edit-undo'),
        },
        {
          label: 'Redo',
          accelerator: 'CmdOrCtrl+Y',
          registerAccelerator: false,
          click: () => deps.sendCommand('edit-redo'),
        },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: '&View',
      submenu: [
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => deps.reloadWindow(),
        },
        {
          label: 'Toggle Fullscreen',
          accelerator: 'F11',
          click: () => deps.toggleFullscreen(),
        },
        { type: 'separator' },
        {
          label: 'Zoom In',
          accelerator: 'CmdOrCtrl+Plus',
          click: () => deps.applyZoom('in'),
        },
        {
          label: 'Zoom Out',
          accelerator: 'CmdOrCtrl+-',
          click: () => deps.applyZoom('out'),
        },
        {
          label: 'Reset Zoom',
          accelerator: 'CmdOrCtrl+0',
          click: () => deps.applyZoom('reset'),
        },
      ],
    },
    {
      label: '&Window',
      submenu: [
        {
          label: 'Minimize',
          click: () => deps.minimizeWindow(),
        },
        {
          label: deps.isWindowMaximized() ? 'Restore' : 'Maximize',
          click: () => deps.toggleMaximizeWindow(),
        },
      ],
    },
    {
      label: '&Help',
      submenu: [
        {
          label: 'About BeBoard',
          click: () => deps.sendCommand('open-about'),
        },
        {
          label: 'Release Notes',
          click: () => deps.sendCommand('open-release-notes'),
        },
        {
          label: 'Documentation',
          click: () => deps.sendCommand('open-documentation'),
        },
        { type: 'separator' },
        {
          label: 'Check for Updates…',
          click: () => deps.sendCommand('check-for-updates'),
        },
      ],
    },
  ];
}

export function installApplicationMenu(params: {
  getMainWindow: () => BrowserWindow | null;
  sendCommand: (command: DesktopMenuCommand, filePath?: string) => void;
  getRecentProjects: () => DesktopRecentProject[];
  clearRecentProjects: () => void;
}): () => void {
  const rebuild = () => {
    const template = buildApplicationMenuTemplate({
      sendCommand: params.sendCommand,
      getRecentProjects: params.getRecentProjects,
      clearRecentProjects: () => {
        params.clearRecentProjects();
        rebuild();
      },
      reloadWindow: () => {
        const win = params.getMainWindow();
        if (win && !win.isDestroyed()) win.webContents.reload();
      },
      toggleFullscreen: () => {
        const win = params.getMainWindow();
        if (win && !win.isDestroyed()) win.setFullScreen(!win.isFullScreen());
      },
      applyZoom: (action) => {
        const win = params.getMainWindow();
        if (!win || win.isDestroyed()) return;
        const current = win.webContents.getZoomFactor();
        win.webContents.setZoomFactor(computeNextZoomFactor(current, action));
      },
      minimizeWindow: () => {
        const win = params.getMainWindow();
        if (win && !win.isDestroyed()) win.minimize();
      },
      toggleMaximizeWindow: () => {
        const win = params.getMainWindow();
        if (!win || win.isDestroyed()) return;
        if (win.isMaximized()) {
          win.unmaximize();
        } else {
          win.maximize();
        }
        rebuild();
      },
      isWindowMaximized: () => {
        const win = params.getMainWindow();
        return Boolean(win && !win.isDestroyed() && win.isMaximized());
      },
      exitApplication: () => {
        const win = params.getMainWindow();
        if (win && !win.isDestroyed()) {
          win.close();
        }
      },
    });
    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
  };

  rebuild();
  return rebuild;
}
