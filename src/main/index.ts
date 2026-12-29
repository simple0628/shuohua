import {
  app,
  clipboard,
  ipcMain,
  shell,
  systemPreferences,
} from 'electron';
import crypto from 'node:crypto';
import { IPC } from '../shared/channels';
import type {
  AppSettings,
  FloatingState,
  HistoryItem,
  PolishStyle,
  RuntimeStatus,
} from '../shared/types';
import { BailianRealtimeEngine } from './engines/bailian';
import { TingwuRealtimeEngine } from './engines/tingwu';
import type { RealtimeSpeechEngine } from './engines/types';
import { HotkeyManager } from './hotkey';
import { insertTextAtCursor } from './insertion';
import { polishTranscript } from './polish';
import { AppStorage } from './storage';
import { TrayManager } from './tray';
import { WindowManager } from './windows';

class ShuohuaController {
  private readonly storage = new AppStorage();
  private readonly windows = new WindowManager();
  private readonly tray: TrayManager;
  private hotkey: HotkeyManager | null = null;

  private settings: AppSettings;
  private engine: RealtimeSpeechEngine | null = null;
  private activeSessionId = 0;
  private sessionStartedAt = 0;
  private isRecording = false;
  private isProcessing = false;
  private currentPartial = '';
  private currentLevel = 0;

  constructor() {
    this.settings = this.storage.loadSettings();
    this.tray = new TrayManager({
      onToggleRecording: () => {
        void this.toggleSession();
      },
      onSelectStyle: (style) => {
        this.updateStyle(style);
      },
      onOpenWindow: () => {
        this.windows.showMainWindow();
      },
      onQuit: () => {
        this.windows.setQuitting(true);
        app.quit();
      },
    });
  }

  init(): void {
    this.registerIpc();
    this.tray.create(this.settings.polish.style);
    // Pre-create hidden floating window so audio capture starts with zero delay
    this.windows.createFloatingWindow();
    this.windows.createMainWindow(true);

    this.hotkey = new HotkeyManager(this.settings.hotkey, {
      onStart: () => {
        void this.startSession();
      },
      onStop: () => {
        void this.stopSession();
      },
      onCancel: () => {
        this.cancelSession();
      },
      onToggle: () => {
        void this.toggleSession();
      },
    });
    this.hotkey.start();
    this.broadcastStatus();
  }

  cleanup(): void {
    this.windows.setQuitting(true);
    this.cancelSession();
    this.hotkey?.stop();
    this.tray.destroy();
  }

  onActivate(): void {
    this.windows.showMainWindow();
  }

  private getRuntimeStatus(): RuntimeStatus {
    const accessibilityGranted =
      process.platform === 'darwin'
        ? systemPreferences.isTrustedAccessibilityClient(false)
        : true;
    const microphoneStatus =
      process.platform === 'darwin'
        ? systemPreferences.getMediaAccessStatus('microphone')
        : 'granted';
    const hk = this.hotkey?.status ?? { backend: 'none' as const };
    return {
      platform: process.platform,
      accessibilityGranted,
      microphoneStatus,
      hotkeyBackend: hk.backend,
      hotkeyError: hk.error,
      isRecording: this.isRecording,
    };
  }

  private broadcastStatus(): void {
    this.windows.broadcastStatus(this.getRuntimeStatus());
  }

  private pushFloating(partial: Partial<FloatingState> & { phase: FloatingState['phase'] }): void {
    this.windows.sendFloatingState({
      phase: partial.phase,
      partialText: partial.partialText ?? this.currentPartial,
      finalText: partial.finalText ?? '',
      error: partial.error,
      level: partial.level ?? this.currentLevel,
      style: this.settings.polish.style,
      provider: this.settings.provider,
      durationMs:
        partial.durationMs ??
        (this.sessionStartedAt > 0 ? Date.now() - this.sessionStartedAt : 0),
    });
  }

  private createEngine(): RealtimeSpeechEngine {
    if (this.settings.provider === 'tingwu') {
      return new TingwuRealtimeEngine(this.settings.tingwu);
    }
    return new BailianRealtimeEngine(this.settings.bailian);
  }

  private async toggleSession(): Promise<void> {
    if (this.isRecording) {
      await this.stopSession();
    } else if (!this.isProcessing) {
      await this.startSession();
    }
  }

  private async startSession(): Promise<void> {
    if (this.isRecording || this.isProcessing) return;

    const sessionId = ++this.activeSessionId;
    this.isRecording = true;
    this.sessionStartedAt = Date.now();
    this.currentPartial = '';
    this.currentLevel = 0;

    this.tray.update({ isRecording: true });
    this.broadcastStatus();
    this.windows.showFloating();
    this.pushFloating({ phase: 'connecting', partialText: '' });

    // Start microphone capture immediately so the first syllables are buffered while WS handshakes
    this.windows.sendAudioCommand('start');

    const engine = this.createEngine();
    this.engine = engine;

    try {
      await engine.start((partialText) => {
        if (sessionId !== this.activeSessionId) return;
        this.currentPartial = partialText;
        this.pushFloating({ phase: 'recording', partialText });
      });

      if (sessionId !== this.activeSessionId) {
        engine.cancel();
        return;
      }

      this.pushFloating({ phase: 'recording' });
    } catch (err) {
      if (sessionId !== this.activeSessionId) return;
      this.isRecording = false;
      this.engine = null;
      this.windows.sendAudioCommand('stop');
      this.tray.update({ isRecording: false });
      this.broadcastStatus();
      const message = err instanceof Error ? err.message : String(err);
      this.pushFloating({ phase: 'error', error: message });
      this.windows.hideFloating(3200);
    }
  }

  private async stopSession(): Promise<void> {
    if (!this.isRecording) return;
    const sessionId = this.activeSessionId;
    const engine = this.engine;
    const durationMs = Math.max(0, Date.now() - this.sessionStartedAt);

    this.isRecording = false;
    this.isProcessing = true;
    this.engine = null;
    this.windows.sendAudioCommand('stop');
    this.tray.update({ isRecording: false });
    this.broadcastStatus();

    if (!engine) {
      this.isProcessing = false;
      this.windows.hideFloating();
      return;
    }

    this.pushFloating({ phase: 'polishing', durationMs });

    try {
      const rawText = (await engine.finish()).trim();
      if (sessionId !== this.activeSessionId) return;

      if (!rawText) {
        this.pushFloating({ phase: 'error', error: '未检测到有效语音内容', durationMs });
        this.windows.hideFloating(1800);
        return;
      }

      let finalText = rawText;
      let polishMs = 0;

      if (this.settings.polish.enabled && this.settings.polish.style !== 'raw') {
        try {
          const polished = await polishTranscript(rawText, this.settings);
          finalText = polished.text;
          polishMs = polished.polishMs;
        } catch {
          // Graceful fallback: never lose user speech if LLM polish fails
          finalText = rawText;
        }
      }

      if (sessionId !== this.activeSessionId) return;

      const insertRes = await insertTextAtCursor(finalText, this.settings.insertion);

      const record: HistoryItem = {
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        durationMs,
        provider: this.settings.provider,
        style: this.settings.polish.enabled ? this.settings.polish.style : 'raw',
        rawText,
        finalText,
        polishMs,
        inserted: insertRes.inserted,
      };
      const history = this.storage.appendHistory(record);
      this.windows.broadcastHistory(history);

      this.pushFloating({
        phase: 'done',
        partialText: rawText,
        finalText,
        error: insertRes.inserted ? undefined : insertRes.reason,
        durationMs,
      });
      this.windows.hideFloating(insertRes.inserted ? 1200 : 2800);
    } catch (err) {
      if (sessionId !== this.activeSessionId) return;
      const message = err instanceof Error ? err.message : String(err);
      this.pushFloating({ phase: 'error', error: message, durationMs });
      this.windows.hideFloating(3200);
    } finally {
      if (sessionId === this.activeSessionId) {
        this.isProcessing = false;
      }
    }
  }

  private cancelSession(): void {
    this.activeSessionId++;
    this.isRecording = false;
    this.isProcessing = false;
    this.windows.sendAudioCommand('stop');
    this.engine?.cancel();
    this.engine = null;
    this.tray.update({ isRecording: false });
    this.broadcastStatus();
    this.windows.hideFloating();
  }

  private updateStyle(style: PolishStyle): void {
    const next: AppSettings = {
      ...this.settings,
      polish: {
        ...this.settings.polish,
        style,
        enabled: style !== 'raw',
      },
    };
    this.settings = this.storage.saveSettings(next);
    this.tray.update({ style });
  }

  private registerIpc(): void {
    ipcMain.handle(IPC.SETTINGS_GET, () => this.settings);

    ipcMain.handle(IPC.SETTINGS_SAVE, (_e, incoming: AppSettings) => {
      this.settings = this.storage.saveSettings(incoming);
      this.tray.update({ style: this.settings.polish.style });
      this.hotkey?.start(this.settings.hotkey);
      this.broadcastStatus();
      return this.settings;
    });

    ipcMain.handle(IPC.HISTORY_LIST, () => this.storage.loadHistory());

    ipcMain.handle(IPC.HISTORY_DELETE, (_e, id: string) => {
      const next = this.storage.deleteHistory(id);
      this.windows.broadcastHistory(next);
      return next;
    });

    ipcMain.handle(IPC.HISTORY_CLEAR, () => {
      const next = this.storage.clearHistory();
      this.windows.broadcastHistory(next);
      return next;
    });

    ipcMain.handle(IPC.STATUS_GET, () => this.getRuntimeStatus());

    ipcMain.handle(IPC.PERMISSION_OPEN_ACCESSIBILITY, async () => {
      if (process.platform === 'darwin') {
        systemPreferences.isTrustedAccessibilityClient(true);
        await shell.openExternal(
          'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
        );
      }
    });

    ipcMain.handle(IPC.PERMISSION_REQUEST_MIC, async () => {
      if (process.platform === 'darwin') {
        const granted = await systemPreferences.askForMediaAccess('microphone');
        this.broadcastStatus();
        return granted;
      }
      return true;
    });

    ipcMain.handle(IPC.SESSION_START, () => this.startSession());
    ipcMain.handle(IPC.SESSION_STOP, () => this.stopSession());
    ipcMain.handle(IPC.SESSION_CANCEL, () => {
      this.cancelSession();
    });

    ipcMain.handle(IPC.CLIPBOARD_COPY, (_e, text: string) => {
      clipboard.writeText(text);
    });

    ipcMain.handle(IPC.TEST_POLISH, async (_e, rawText: string) => {
      return await polishTranscript(rawText, this.settings);
    });

    ipcMain.on(IPC.AUDIO_CHUNK, (_e, buf: Buffer) => {
      if (this.isRecording && this.engine) {
        this.engine.pushPcm(Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
      }
    });

    ipcMain.on(IPC.AUDIO_LEVEL, (_e, level: number) => {
      this.currentLevel = level;
      if (this.isRecording) {
        this.pushFloating({ phase: 'recording', level });
      }
    });

    ipcMain.on(IPC.AUDIO_CAPTURE_ERROR, (_e, message: string) => {
      if (this.isRecording) {
        this.cancelSession();
        this.windows.showFloating();
        this.pushFloating({ phase: 'error', error: `麦克风采集失败: ${message}` });
        this.windows.hideFloating(3200);
      }
    });
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  const controller = new ShuohuaController();

  app.on('second-instance', () => {
    controller.onActivate();
  });

  app.whenReady().then(() => {
    controller.init();
  });

  app.on('activate', () => {
    controller.onActivate();
  });

  app.on('before-quit', () => {
    controller.cleanup();
  });

  app.on('window-all-closed', () => {
    // Keep app running in system tray on both macOS and Windows
  });
}
