const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  screen,
  shell
} = require('electron');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { MonitorEngine } = require('./monitor.cjs');
const win32 = require('./win32.cjs');

if (process.env.AGENTWATCH_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', String(process.env.AGENTWATCH_DEBUG_PORT));
}
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('in-process-gpu');

const ICON_NORMAL_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAA3ElEQVR4nO2XOw5CIRBFmRt7S9egpctxgS7HUtZg+VagoTMow9zhFxNv+ficAwEehLA4ohXuD6dnD8j2uBc5MhJsEcEseKlvzIKXGGiFH6+3JgnxCnwDx8uZXg/CwJnRWmSShEnAM80WEVWgBWqVSQIf23B2dj2n1jNr6AXXvncViBUIK4GecI8EwuLgLxAK8axoLaX+wDSy7vO8njYY1DpjJRi4SYCRYOEpy3/H+LmDKI44ijfl3s5APFcyMGAN5j03kBt5JFj4O0vywtFvg3ygqFUYCU9Z/jhdnhcaR3rJBcXtGAAAAABJRU5ErkJggg==';
const ICON_ALERT_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAA3ElEQVR4nO2XSw4CIRBEoeLeDYl38Eh6Pj2SdzBxMyfQsDNoN13NLybWcvi8BwEGQlicqBXuD8dnD8h2v4mcOBJsEcEsuNQ3ZsElBlrhj9O5SSJ6Bb6B0/VCr4fIwJnRWmSyhEnAM80WEVWgBWqVyQIf23B2dj2n1jNr6AXXvncVSBUIK4GecI8EwuLgLxCEeFa0Fqk/MI2s+7yspw0Gtc5YCQZuEmAkWHjO8t8xfu4gSiOO4k25tzMQz5UMDFiDec8NlEYeCRb+zopl4ei3QTlQ1CqMhOcsf5wuzwul13qF3pLhowAAAABJRU5ErkJggg==';

const DEFAULT_SETTINGS = require('../shared/default-settings.json');

const APP_ROOT = app.isPackaged
  ? process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath)
  : app.getAppPath();
try {
  const runtimeDir = path.join(APP_ROOT, 'runtime');
  fs.mkdirSync(runtimeDir, { recursive: true });
  app.setPath('userData', runtimeDir);
} catch {}
const SETTINGS_FILE = path.join(APP_ROOT, 'settings.json');
const LOG_DIR = path.join(APP_ROOT, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'events.jsonl');

let mainWindow = null;
let tray = null;
let engine = null;
let settings = { ...DEFAULT_SETTINGS };
let isQuitting = false;
let alertTimer = null;
let lastNotifyAt = 0;
let alertWindow = null;
let alertCloseTimer = null;

const normalIcon = nativeImage.createFromDataURL(`data:image/png;base64,${ICON_NORMAL_B64}`);
const alertIcon = nativeImage.createFromDataURL(`data:image/png;base64,${ICON_ALERT_B64}`);

function normalizeSettings(input) {
  const s = { ...DEFAULT_SETTINGS, ...(input || {}) };
  const list = (value, fallback) =>
    Array.isArray(value) ? value.map((x) => String(x).trim()).filter(Boolean) : fallback.slice();
  s.highProcesses = list(s.highProcesses, DEFAULT_SETTINGS.highProcesses);
  s.agentProcesses = list(s.agentProcesses, DEFAULT_SETTINGS.agentProcesses);
  s.services = list(s.services, DEFAULT_SETTINGS.services);
  s.drivers = list(s.drivers, DEFAULT_SETTINGS.drivers);
  s.managementEndpoints = Array.isArray(s.managementEndpoints)
    ? s.managementEndpoints
        .map((e) => ({ address: String((e && e.address) || '').trim(), port: Number(e && e.port) }))
        .filter((e) => e.address && Number.isFinite(e.port) && e.port > 0)
    : DEFAULT_SETTINGS.managementEndpoints.map((e) => ({ ...e }));
  const int = (value, fallback, min) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= min ? Math.round(n) : fallback;
  };
  s.processIntervalMs = int(s.processIntervalMs, DEFAULT_SETTINGS.processIntervalMs, 500);
  s.networkIntervalMs = int(s.networkIntervalMs, DEFAULT_SETTINGS.networkIntervalMs, 1000);
  s.serviceIntervalMs = int(s.serviceIntervalMs, DEFAULT_SETTINGS.serviceIntervalMs, 3000);
  s.heartbeatIntervalMs = int(s.heartbeatIntervalMs, DEFAULT_SETTINGS.heartbeatIntervalMs, 15000);
  s.notify = s.notify !== false;
  s.sound = s.sound !== false;
  s.minimizeToTray = s.minimizeToTray !== false;
  s.autoStart = s.autoStart === true;
  s.theme = s.theme === 'light' ? 'light' : 'dark';
  return s;
}

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      settings = normalizeSettings(JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')));
      return;
    }
  } catch {}
  settings = normalizeSettings(DEFAULT_SETTINGS);
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8');
  } catch {}
}

function saveSettings(next) {
  settings = normalizeSettings(next);
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8');
  } catch (e) {
    console.error('save settings failed', e);
  }
}

function applyAutoStart(enabled) {
  try {
    const args = app.isPackaged ? ['--hidden'] : [APP_ROOT, '--hidden'];
    app.setLoginItemSettings({
      openAtLogin: !!enabled,
      path: process.execPath,
      args
    });
  } catch (e) {
    console.error('setLoginItemSettings failed', e);
  }
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(false);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function sendToWindow(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function buildTrayMenu() {
  if (!tray) return;
  const paused = engine ? engine.paused : false;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示主窗口', click: showWindow },
      {
        label: paused ? '恢复监控' : '暂停监控',
        click: async () => {
          if (!engine) return;
          if (engine.paused) await engine.resume();
          else engine.pause();
          updateTray(false);
        }
      },
      { type: 'separator' },
      { label: '打开日志目录', click: () => shell.openPath(LOG_DIR) },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ])
  );
}

function updateTray(alert) {
  if (!tray) return;
  tray.setImage(alert ? alertIcon : normalIcon);
  const paused = engine ? engine.paused : false;
  tray.setToolTip(`AgentWatch · ${paused ? '已暂停' : '监控中'}`);
  buildTrayMenu();
}

function createTray() {
  tray = new Tray(normalIcon);
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  updateTray(false);
}

let lastSoundAt = 0;

function playAlertSound(level) {
  const now = Date.now();
  if (now - lastSoundAt < 800) return;
  lastSoundAt = now;
  if (win32.beep) {
    try {
      if (win32.beep(level)) return;
    } catch {}
  }
  const sound = level === 'high' ? 'Exclamation' : 'Asterisk';
  const script = `[System.Media.SystemSounds]::${sound}.Play(); Start-Sleep -Milliseconds 700`;
  try {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
      { windowsHide: true, timeout: 3000 },
      () => {}
    );
  } catch {}
}

function showCustomAlert(ev) {
  if (!settings.notify || !engine || engine.paused) return;
  if (ev.severity !== 'high' && ev.severity !== 'medium') return;
  const now = Date.now();
  if (now - lastNotifyAt < 1200) return;
  lastNotifyAt = now;

  const isHigh = ev.severity === 'high';
  if (settings.sound) playAlertSound(isHigh ? 'high' : 'medium');
  if (isHigh) {
    updateTray(true);
    if (alertTimer) clearTimeout(alertTimer);
    alertTimer = setTimeout(() => updateTray(false), 30000);
  }

  if (alertWindow && !alertWindow.isDestroyed()) {
    alertWindow.close();
    alertWindow = null;
  }
  if (alertCloseTimer) clearTimeout(alertCloseTimer);

  const width = 440;
  const height = 164;
  const area = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    width,
    height,
    x: area.x + area.width - width - 24,
    y: area.y + area.height - height - 24,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    focusable: true,
    hasShadow: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  alertWindow = win;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.on('closed', () => {
    if (alertWindow === win) alertWindow = null;
  });
  const title = isHigh ? 'AgentWatch 有情况' : 'AgentWatch 提醒';
  win.loadFile(path.join(__dirname, 'alert.html'), {
    query: {
      title,
      message: ev.message || '',
      severity: ev.severity
    }
  });
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.showInactive();
  });
  alertCloseTimer = setTimeout(() => {
    if (!win.isDestroyed()) win.close();
  }, isHigh ? 9000 : 6000);
}

function notifyForEvent(ev) {
  showCustomAlert(ev);
}

function wireEngine() {
  engine.on('state', (snapshot) => sendToWindow('agentwatch:state', snapshot));
  engine.on('event', (ev) => {
    sendToWindow('agentwatch:event', ev);
    notifyForEvent(ev);
  });
}

function csvEscape(value) {
  const s = value == null ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function registerIpc() {
  ipcMain.handle('agentwatch:get-state', () => ({
    settings,
    snapshot: engine.getSnapshot(),
    events: engine.getEvents(),
    appInfo: {
      version: app.getVersion(),
      root: APP_ROOT,
      logFile: LOG_FILE,
      isPackaged: app.isPackaged
    }
  }));

  ipcMain.handle('agentwatch:set-paused', async (_event, paused) => {
    if (!engine) return null;
    if (paused) engine.pause();
    else await engine.resume();
    updateTray(false);
    return engine.getSnapshot();
  });

  ipcMain.handle('agentwatch:save-settings', async (_event, next) => {
    saveSettings(next);
    if (engine) await engine.updateSettings(settings);
    applyAutoStart(settings.autoStart);
    sendToWindow('agentwatch:settings', settings);
    updateTray(false);
    return settings;
  });

  ipcMain.handle('agentwatch:export-events', async (_event, format) => {
    const ext = format === 'csv' ? 'csv' : 'json';
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出事件',
      defaultPath: path.join(APP_ROOT, `agentwatch-events.${ext}`),
      filters:
        ext === 'csv'
          ? [{ name: 'CSV', extensions: ['csv'] }]
          : [{ name: 'JSON', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return { ok: false };
    const events = engine.getEvents();
    if (ext === 'csv') {
      const header = ['time', 'severity', 'type', 'message', 'process', 'pid', 'remote', 'port', 'service', 'driver', 'old', 'new'];
      const rows = events.map((ev) =>
        header.map((key) => csvEscape(ev[key])).join(',')
      );
      fs.writeFileSync(result.filePath, `${header.join(',')}\r\n${rows.join('\r\n')}\r\n`, 'utf8');
    } else {
      fs.writeFileSync(result.filePath, JSON.stringify(events, null, 2), 'utf8');
    }
    return { ok: true, path: result.filePath };
  });

  ipcMain.handle('agentwatch:open-logs', () => shell.openPath(LOG_DIR));

  ipcMain.handle('agentwatch:test-alert', () => {
    showCustomAlert({
      type: 'test',
      severity: 'high',
      message: '测试一下：提醒弹窗和提示音都正常'
    });
    return true;
  });
}

function createWindow(hidden) {
  const win = new BrowserWindow({
    width: 1220,
    height: 800,
    minWidth: 980,
    minHeight: 640,
    show: false,
    backgroundColor: '#0b1220',
    title: 'AgentWatch',
    icon: normalIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  mainWindow = win;

  win.once('ready-to-show', () => {
    if (!hidden) win.show();
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.on('close', (event) => {
    if (!isQuitting && settings.minimizeToTray) {
      event.preventDefault();
      mainWindow = null;
      win.destroy();
    }
  });

  if (process.env.VITE_DEV_SERVER_URL && !app.isPackaged) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(app.getAppPath(), 'dist', 'index.html')).catch((e) => {
      console.error('load window failed', e);
    });
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.jzf.agentwatch');
    loadSettings();
    engine = new MonitorEngine({ logFile: LOG_FILE, settings, loadHistory: true });
    wireEngine();
    registerIpc();
    if (!process.argv.includes('--hidden')) createWindow(false);
    createTray();
    applyAutoStart(settings.autoStart);
    try {
      await engine.start();
    } catch (e) {
      engine.reportError('startup', e);
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (alertTimer) clearTimeout(alertTimer);
    if (alertCloseTimer) clearTimeout(alertCloseTimer);
    if (alertWindow && !alertWindow.isDestroyed()) alertWindow.close();
    if (engine) engine.stop();
  });

  app.on('window-all-closed', () => {
    // Keep running in the tray on Windows.
  });
}
