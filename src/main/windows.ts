import { app, BrowserWindow, screen } from 'electron';
import path from 'node:path';
import { IPC } from '../shared/channels';
import type { FloatingState, HistoryItem, RuntimeStatus } from '../shared/types';

const FLOATING_WIDTH = 420;
const FLOATING_HEIGHT = 112;
const FLOATING_BOTTOM_OFFSET = 64;

export class WindowManager {
  private mainWin: BrowserWindow | null = null;
  private floatingWin: BrowserWindow | null = null;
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
      width: 860,
      height: 660,
      minWidth: 720,
      minHeight: 540,
      title: '说话 · Shuohua',
      show: showImmediately,
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
      backgroundColor: '#f8fafc',
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    void win.loadFile(this.rendererFile('index.html'));

    win.on('close', (event) => {
      if (!this.isQuitting) {
        event.preventDefault();
        win.hide();
      }
    });

    win.on('closed', () => {
      this.mainWin = null;
    });

    this.mainWin = win;
    return win;
  }

  showMainWindow(): void {
    const win = this.createMainWindow(true);
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  createFloatingWindow(): BrowserWindow {
    if (this.floatingWin && !this.floatingWin.isDestroyed()) {
      return this.floatingWin;
    }

    const pos = this.computeFloatingPosition();
    const win = new BrowserWindow({
      width: FLOATING_WIDTH,
      height: FLOATING_HEIGHT,
      x: pos.x,
      y: pos.y,
      frame: false,
      transparent: true,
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
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      win.setAlwaysOnTop(true, 'floating');
    }

    void win.loadFile(this.rendererFile('floating.html'));

    win.on('close', (event) => {
      if (!this.isQuitting) {
        event.preventDefault();
        win.hide();
      }
    });

    win.on('closed', () => {
      this.floatingWin = null;
    });

    this.floatingWin = win;
    return win;
  }

  showFloating(): void {
    const win = this.createFloatingWindow();
    this.clearAutoHide();
    const pos = this.computeFloatingPosition();
    win.setPosition(pos.x, pos.y, false);
    // Crucial: showInactive avoids stealing focus from the user's target text input
    win.showInactive();
  }

  hideFloating(delayMs = 0): void {
    this.clearAutoHide();
    if (delayMs <= 0) {
      this.floatingWin?.hide();
      return;
    }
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

  broadcastStatus(status: RuntimeStatus): void {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send(IPC.STATUS_UPDATED, status);
    }
  }

  private clearAutoHide(): void {
    if (this.autoHideTimer) {
      clearTimeout(this.autoHideTimer);
      this.autoHideTimer = null;
    }
  }

  private computeFloatingPosition(): { x: number; y: number } {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const { x: waX, y: waY, width, height } = display.workArea;
    return {
      x: Math.round(waX + (width - FLOATING_WIDTH) / 2),
      y: Math.round(waY + height - FLOATING_HEIGHT - FLOATING_BOTTOM_OFFSET),
    };
  }
}
