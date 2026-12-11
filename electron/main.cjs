// Electron shell for macOS / Windows. The app itself is the web build in dist/.
// It is served from a fixed app:// origin so IndexedDB data stays in one place across updates.
const { app, BrowserWindow, protocol, net, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const DIST = path.join(__dirname, '..', 'dist');

function createWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'Travelologist POS',
    backgroundColor: '#f4f1ea',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadURL('app://pos/index.html');
}

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
    if (!file.startsWith(DIST)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // Save a text file (CSV export, data backup) through the native save dialog.
  ipcMain.handle('save-file', async (_e, { name, content }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({ defaultPath: name });
    if (canceled || !filePath) return { ok: false };
    fs.writeFileSync(filePath, content, 'utf8');
    return { ok: true, path: filePath };
  });

  // Cloud calls go through the main process: the CloudBase gateway does not send CORS headers,
  // so the page (origin app://pos) could not read the responses itself.
  ipcMain.handle('cloud-post', async (_e, { url, body }) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return { error: 'bad-url' };
    try {
      const r = await net.fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: String(body ?? ''),
        signal: AbortSignal.timeout(12000),
      });
      return { status: r.status, text: await r.text() };
    } catch {
      return { error: 'network' };
    }
  });

  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: 'appMenu' },
        { role: 'editMenu' },
        { label: '视图', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] },
        { role: 'windowMenu' },
      ]),
    );
  }

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
