import { app, BrowserWindow, screen } from 'electron';
import path from 'node:path';
import { IPC } from '../shared/channels';
import type {
  AppSettings,
  FloatingDisplayMode,
  FloatingState,
  HistoryItem,
  LogEntry,
  RuntimeStatus,
  UsageSummary,
} from '../shared/types';
import { logger } from './logger';

const FLOATING_SIZES: Record<FloatingDisplayMode, { width: number; height: number }> = {
  minimal: { width: 292, height: 78 },
  compact: { width: 448, height: 128 },
  full: { width: 492, height: 268 },
};
const FLOATING_BOTTOM_OFFSET = 56;

export class WindowManager {
  private mainWin: BrowserWindow | null = null;
  private floatingWin: BrowserWindow | null = null;
  private floatingMode: FloatingDisplayMode = 'compact';
  private autoHideTimer: NodeJS.Timeout | null = null;
  private isQuitting = false;

  setQuitting(quitting: boolean): void {
    this.isQuitting = quitting;
  }

  private get preloadPath(): string {
    return path.join(__dirname, '../preload/index.js');
  }

  private rendererFile(name: 'index.html' | 'floating.html'): string {
    return path.join(app.getAppPath(), 'dist-renderer', name);
  }

  createMainWindow(showImmediately = true): BrowserWindow {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      if (showImmediately) {
        this.mainWin.show();
        this.mainWin.focus();
      }
      return this.mainWin;
    }

    const win = new BrowserWindow({
      width: 920,
      height: 680,
      minWidth: 780,
      minHeight: 560,
      title: '说话 · Shuohua',
      show: false,
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
      backgroundColor: '#09090b',
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    if (showImmediately) {
      win.once('ready-to-show', () => {
        if (process.platform === 'darwin') {
          void app.dock?.show();
          app.focus({ steal: true });
        }
        win.show();
        win.focus();
      });
    }

    this.attachWebContentsDiagnostics(win, 'main');
    void win.loadFile(this.rendererFile('index.html'));

    win.on('close', (event) => {
      if (!this.isQuitting) {
        event.preventDefault();
        logger.debug('window', '主窗口关闭被拦截，转为隐藏到托盘');
        win.hide();
      }
    });

    win.on('closed', () => {
      logger.info('window', '主窗口已销毁');
      this.mainWin = null;
    });

    this.mainWin = win;
    logger.info('window', '主窗口已创建', { showImmediately });
    return win;
  }

  showMainWindow(): void {
    const win = this.createMainWindow(true);
    if (process.platform === 'darwin') {
      void app.dock?.show();
      app.focus({ steal: true });
    }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  createFloatingWindow(mode: FloatingDisplayMode = this.floatingMode): BrowserWindow {
    this.floatingMode = mode;
    if (this.floatingWin && !this.floatingWin.isDestroyed()) {
      return this.floatingWin;
    }

    const bounds = this.computeFloatingBounds(mode);
    const win = new BrowserWindow({
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      roundedCorners: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      show: false,
      hasShadow: false,
      focusable: false,
      fullscreenable: false,
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });

    if (process.platform === 'darwin') {
      // Do NOT pass visibleOnFullScreen:true here — on macOS it switches the entire
      // Electron app to accessory mode and hides the Dock icon / main window.
      win.setAlwaysOnTop(true, 'floating');
    }

    this.attachWebContentsDiagnostics(win, 'floating');
    void win.loadFile(this.rendererFile('floating.html'));

    win.on('close', (event) => {
      if (!this.isQuitting) {
        event.preventDefault();
        win.hide();
      }
    });

    win.on('closed', () => {
      logger.info('window', '悬浮窗已销毁');
      this.floatingWin = null;
    });

    this.floatingWin = win;
    logger.info('window', '悬浮窗已创建', { mode, ...bounds });
    return win;
  }

  resizeFloating(mode: FloatingDisplayMode): void {
    this.floatingMode = mode;
    if (!this.floatingWin || this.floatingWin.isDestroyed()) return;
    const bounds = this.computeFloatingBounds(mode);
    this.floatingWin.setBounds(bounds, false);
    logger.debug('window', '更新悬浮窗尺寸与位置', { mode, ...bounds });
  }

  showFloating(mode: FloatingDisplayMode = this.floatingMode): void {
    this.floatingMode = mode;
    const win = this.createFloatingWindow(mode);
    this.clearAutoHide();
    const bounds = this.computeFloatingBounds(mode);
    win.setBounds(bounds, false);
    // Crucial: showInactive avoids stealing focus from the user's target text input
    win.showInactive();
    logger.debug('window', '显示悬浮窗', {
      mode,
      ...bounds,
      isVisible: win.isVisible(),
    });
  }

  hideFloating(delayMs = 0): void {
    this.clearAutoHide();
    if (delayMs <= 0) {
      this.floatingWin?.hide();
      logger.debug('window', '立即隐藏悬浮窗');
      return;
    }
    logger.debug('window', '计划延迟隐藏悬浮窗', { delayMs });
    this.autoHideTimer = setTimeout(() => {
      this.floatingWin?.hide();
      this.autoHideTimer = null;
    }, delayMs);
  }

  sendFloatingState(state: FloatingState): void {
    if (this.floatingWin && !this.floatingWin.isDestroyed()) {
      this.floatingWin.webContents.send(IPC.FLOATING_STATE, state);
    }
  }

  sendAudioCommand(cmd: 'start' | 'stop'): void {
    const win = this.createFloatingWindow();
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.AUDIO_COMMAND, cmd);
    }
  }

  broadcastHistory(items: HistoryItem[]): void {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send(IPC.HISTORY_UPDATED, items);
    }
  }

  broadcastUsage(summary: UsageSummary): void {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send(IPC.USAGE_UPDATED, summary);
    }
  }

  broadcastSettings(settings: AppSettings): void {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send(IPC.SETTINGS_UPDATED, settings);
    }
  }

  broadcastStatus(status: RuntimeStatus): void {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send(IPC.STATUS_UPDATED, status);
    }
  }

  broadcastLogEntry(entry: LogEntry): void {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send(IPC.LOG_ENTRY, entry);
    }
  }

  private attachWebContentsDiagnostics(win: BrowserWindow, label: string): void {
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
      logger.error(`renderer:${label}`, '页面加载失败 (did-fail-load)', {
        errorCode,
        errorDescription,
        validatedURL,
      });
    });
    win.webContents.on('render-process-gone', (_event, details) => {
      logger.error(`renderer:${label}`, '渲染进程异常退出 (render-process-gone)', details);
    });
    win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
      if (level >= 2) {
        logger.log(
          level >= 3 ? 'error' : 'warn',
          `renderer:${label}`,
          `console: ${message}`,
          { line, sourceId },
        );
      }
    });
  }

  private clearAutoHide(): void {
    if (this.autoHideTimer) {
      clearTimeout(this.autoHideTimer);
      this.autoHideTimer = null;
    }
  }

  private computeFloatingBounds(
    mode: FloatingDisplayMode,
  ): { x: number; y: number; width: number; height: number } {
    const { width, height } = FLOATING_SIZES[mode] ?? FLOATING_SIZES.compact;
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const { x: waX, y: waY, width: waW, height: waH } = display.workArea;
    return {
      width,
      height,
      x: Math.round(waX + (waW - width) / 2),
      y: Math.round(waY + waH - height - FLOATING_BOTTOM_OFFSET),
    };
  }
}
