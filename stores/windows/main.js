const { app, BrowserWindow, Menu } = require('electron');
const path = require('path');
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({ width: 1280, height: 820, minWidth: 400, minHeight: 600, backgroundColor: '#123324' });
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
});
app.on('window-all-closed', () => app.quit());
