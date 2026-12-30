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
  FloatingDisplayMode,
  FloatingState,
  HistoryItem,
  LogLevel,
  PolishStyle,
  RuntimeStatus,
} from '../shared/types';
import { BailianRealtimeEngine } from './engines/bailian';
import { TingwuRealtimeEngine } from './engines/tingwu';
import type { RealtimeSpeechEngine } from './engines/types';
import { HotkeyManager } from './hotkey';
import { insertTextAtCursor } from './insertion';
import { logger } from './logger';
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
  private audioChunkCount = 0;
  private audioTotalBytes = 0;
  private unsubscribeLog: (() => void) | null = null;

  constructor() {
    this.settings = this.storage.loadSettings();
    this.tray = new TrayManager({
      onToggleRecording: () => {
        void this.toggleSession();
      },
      onSelectStyle: (style) => {
        this.updateStyle(style);
      },
      onSelectFloatingMode: (mode) => {
        this.updateFloatingMode(mode);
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
    this.unsubscribeLog = logger.subscribe((entry) => {
      this.windows.broadcastLogEntry(entry);
    });

    logger.info('app', 'Shuohua 启动初始化', {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      pid: process.pid,
      appPath: app.getAppPath(),
      userData: app.getPath('userData'),
      logFile: logger.getLogFilePath(),
    });

    this.registerIpc();
    this.tray.create(this.settings.polish.style, this.settings.floatingMode);
    // Pre-create hidden floating window so audio capture starts with zero delay
    this.windows.createFloatingWindow(this.settings.floatingMode);
    this.windows.createMainWindow(true);

    this.hotkey = new HotkeyManager(this.settings.hotkey, {
      onStart: () => {
        void this.startSession();
      },
      onStop: () => {
        void this.stopSession();
      },
      onCancel: () => {
        this.cancelSession('hotkey');
      },
      onToggle: () => {
        void this.toggleSession();
      },
    });
    this.hotkey.start();
    const status = this.getRuntimeStatus();
    logger.info('app', '初始化完成，运行状态快照', status);
    this.broadcastStatus();
  }

  cleanup(): void {
    logger.info('app', '应用即将退出，清理资源');
    this.windows.setQuitting(true);
    this.cancelSession('app-quit');
    this.hotkey?.stop();
    this.tray.destroy();
    this.unsubscribeLog?.();
    this.unsubscribeLog = null;
  }

  onActivate(): void {
    logger.debug('app', '收到 activate 事件，显示主窗口');
    this.windows.showMainWindow();
    this.recheckPermissionsAndHotkey('activate');
  }

  recheckPermissionsAndHotkey(reason: string): RuntimeStatus {
    const status = this.getRuntimeStatus();
    if (
      status.accessibilityGranted &&
      this.hotkey &&
      this.hotkey.status.backend !== 'uiohook'
    ) {
      logger.info('app', `检测到辅助功能权限已就绪 (${reason})，自动重启热键引擎`);
      this.hotkey.start(this.settings.hotkey);
    }
    const next = this.getRuntimeStatus();
    this.broadcastStatus();
    return next;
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
      logFilePath: logger.getLogFilePath(),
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
      displayMode: partial.displayMode ?? this.settings.floatingMode,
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
    if (this.isRecording || this.isProcessing) {
      logger.warn('session', '忽略 startSession：当前已有进行中的会话', {
        isRecording: this.isRecording,
        isProcessing: this.isProcessing,
      });
      return;
    }

    const sessionId = ++this.activeSessionId;
    this.isRecording = true;
    this.sessionStartedAt = Date.now();
    this.currentPartial = '';
    this.currentLevel = 0;
    this.audioChunkCount = 0;
    this.audioTotalBytes = 0;

    logger.info('session', '开始新的语音会话', {
      sessionId,
      provider: this.settings.provider,
      style: this.settings.polish.style,
    });

    this.tray.update({ isRecording: true });
    this.broadcastStatus();
    this.windows.showFloating(this.settings.floatingMode);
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

      if (sessionId !== this.activeSessionId || !this.isRecording) {
        logger.debug('session', 'engine.start 返回时会话已结束或被替换', {
          sessionId,
          activeSessionId: this.activeSessionId,
          isRecording: this.isRecording,
        });
        if (sessionId !== this.activeSessionId) {
          engine.cancel();
        }
        return;
      }

      logger.info('session', '语音引擎连接就绪，进入录音态', { sessionId });
      this.pushFloating({ phase: 'recording' });
    } catch (err) {
      if (sessionId !== this.activeSessionId) return;
      this.isRecording = false;
      this.engine = null;
      this.windows.sendAudioCommand('stop');
      this.tray.update({ isRecording: false });
      this.broadcastStatus();
      const message = err instanceof Error ? err.message : String(err);
      logger.error('session', '启动语音会话失败', { sessionId, message, err });
      this.pushFloating({ phase: 'error', error: message });
      this.windows.hideFloating(3200);
    }
  }

  private async stopSession(): Promise<void> {
    if (!this.isRecording) {
      logger.debug('session', '忽略 stopSession：当前未在录音');
      return;
    }
    const sessionId = this.activeSessionId;
    const engine = this.engine;
    const durationMs = Math.max(0, Date.now() - this.sessionStartedAt);

    logger.info('session', '结束录音，等待识别与润色', {
      sessionId,
      durationMs,
      audioChunks: this.audioChunkCount,
      audioBytes: this.audioTotalBytes,
    });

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
      const asrResult = await engine.finish();
      const rawText = asrResult.text.trim();
      if (sessionId !== this.activeSessionId) return;

      const billedSeconds =
        asrResult.billedSeconds ??
        Math.max(1, Math.ceil(durationMs / 1000));
      const billedSource: 'server' | 'estimated' =
        asrResult.billedSeconds !== undefined ? 'server' : 'estimated';
      const activeModel =
        this.settings.provider === 'tingwu'
          ? 'tingwu-realtime'
          : this.settings.bailian.model;

      logger.info('session', 'ASR 转写结束', {
        sessionId,
        rawLen: rawText.length,
        billedSeconds,
        billedSource,
        rawPreview: rawText.slice(0, 60),
      });

      if (!rawText) {
        logger.warn('session', '未检测到有效语音内容', {
          sessionId,
          durationMs,
          audioChunks: this.audioChunkCount,
          audioBytes: this.audioTotalBytes,
        });
        this.pushFloating({ phase: 'error', error: '未检测到有效语音内容', durationMs });
        this.windows.hideFloating(1800);
        return;
      }

      let finalText = rawText;
      let polishMs = 0;
      let promptTokens = 0;
      let completionTokens = 0;

      if (this.settings.polish.enabled && this.settings.polish.style !== 'raw') {
        try {
          const polished = await polishTranscript(rawText, this.settings);
          finalText = polished.text;
          polishMs = polished.polishMs;
          promptTokens = polished.promptTokens;
          completionTokens = polished.completionTokens;
        } catch (err) {
          logger.warn('session', 'AI 润色失败，自动降级为输出识别原文', err);
          // Graceful fallback: never lose user speech if LLM polish fails
          finalText = rawText;
        }
      }

      if (sessionId !== this.activeSessionId) return;

      const pricing = this.settings.pricing;
      const asrRatePerSec =
        this.settings.provider === 'tingwu'
          ? pricing.tingwuPerSec
          : this.settings.bailian.model === 'paraformer-realtime-v2'
            ? pricing.bailianParaformerPerSec
            : pricing.bailianFunAsrPerSec;
      const asrCostCny = billedSeconds * asrRatePerSec;
      const polishCostCny =
        (promptTokens / 1_000_000) * pricing.polishInputPerMillion +
        (completionTokens / 1_000_000) * pricing.polishOutputPerMillion;
      const totalCostCny = asrCostCny + polishCostCny;

      const insertRes = await insertTextAtCursor(finalText, this.settings.insertion);
      logger.info('session', '语音会话完成', {
        sessionId,
        durationMs,
        billedSeconds,
        billedSource,
        polishMs,
        promptTokens,
        completionTokens,
        asrCostCny: Number(asrCostCny.toFixed(6)),
        polishCostCny: Number(polishCostCny.toFixed(6)),
        totalCostCny: Number(totalCostCny.toFixed(6)),
        inserted: insertRes.inserted,
        reason: insertRes.reason,
      });

      const createdAt = Date.now();
      const record: HistoryItem = {
        id: crypto.randomUUID(),
        createdAt,
        durationMs,
        provider: this.settings.provider,
        model: activeModel,
        style: this.settings.polish.enabled ? this.settings.polish.style : 'raw',
        rawText,
        finalText,
        polishMs,
        inserted: insertRes.inserted,
        billedSeconds,
        billedSource,
        promptTokens,
        completionTokens,
        asrCostCny,
        polishCostCny,
        totalCostCny,
      };
      const history = this.storage.appendHistory(record);
      this.windows.broadcastHistory(history);

      const usageSummary = this.storage.appendUsage({
        ts: createdAt,
        provider: this.settings.provider,
        model: activeModel,
        billedSeconds,
        promptTokens,
        completionTokens,
        asrCostCny,
        polishCostCny,
        totalCostCny,
      });
      this.windows.broadcastUsage(usageSummary);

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
      logger.error('session', '处理语音会话失败', { sessionId, message, err });
      this.pushFloating({ phase: 'error', error: message, durationMs });
      this.windows.hideFloating(3200);
    } finally {
      if (sessionId === this.activeSessionId) {
        this.isProcessing = false;
      }
    }
  }

  private cancelSession(reason = 'manual'): void {
    const hadActive = this.isRecording || this.isProcessing || this.engine !== null;
    this.activeSessionId++;
    this.isRecording = false;
    this.isProcessing = false;
    this.windows.sendAudioCommand('stop');
    this.engine?.cancel();
    this.engine = null;
    this.tray.update({ isRecording: false });
    this.broadcastStatus();
    this.windows.hideFloating();
    if (hadActive) {
      logger.info('session', '语音会话已取消', {
        reason,
        audioChunks: this.audioChunkCount,
        audioBytes: this.audioTotalBytes,
      });
    }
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
    this.windows.broadcastSettings(this.settings);
  }

  private updateFloatingMode(mode: FloatingDisplayMode): void {
    const next: AppSettings = {
      ...this.settings,
      floatingMode: mode,
    };
    this.settings = this.storage.saveSettings(next);
    this.tray.update({ floatingMode: mode });
    this.windows.resizeFloating(mode);
    this.windows.broadcastSettings(this.settings);
    if (this.isRecording) {
      this.pushFloating({ phase: 'recording', displayMode: mode });
    }
  }

  private previewFloating(mode: FloatingDisplayMode): void {
    if (this.isRecording || this.isProcessing) return;
    const sampleText =
      '这是一段悬浮窗样式预览文本：极简模式下不显示任何文字，像 Typeless 一样轻巧无打扰；两行模式紧凑展示最新两行内容；全文滚动模式支持在长段口述时自动向下滚动，也可以用滚轮或触控板自由上下回看整段识别全文。';
    this.windows.showFloating(mode);
    this.pushFloating({
      phase: 'recording',
      partialText: sampleText,
      level: 0.58,
      durationMs: 12_000,
      displayMode: mode,
    });
    this.windows.hideFloating(3800);
  }

  private registerIpc(): void {
    ipcMain.handle(IPC.SETTINGS_GET, () => this.settings);

    ipcMain.handle(IPC.SETTINGS_SAVE, (_e, incoming: AppSettings) => {
      this.settings = this.storage.saveSettings(incoming);
      this.tray.update({
        style: this.settings.polish.style,
        floatingMode: this.settings.floatingMode,
      });
      this.windows.resizeFloating(this.settings.floatingMode);
      this.hotkey?.start(this.settings.hotkey);
      this.broadcastStatus();
      return this.settings;
    });

    ipcMain.handle(IPC.FLOATING_PREVIEW, (_e, mode: FloatingDisplayMode) => {
      this.previewFloating(mode);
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

    ipcMain.handle(IPC.USAGE_GET, () => this.storage.getUsageSummary());

    ipcMain.handle(IPC.USAGE_RESET, () => {
      const next = this.storage.resetUsage();
      this.windows.broadcastUsage(next);
      return next;
    });

    ipcMain.handle(IPC.STATUS_GET, () => this.getRuntimeStatus());

    ipcMain.handle(IPC.STATUS_REFRESH, () => {
      logger.info('app', '用户手动触发刷新权限与热键重连');
      this.hotkey?.start(this.settings.hotkey);
      const next = this.getRuntimeStatus();
      logger.info('app', '刷新后的运行状态', next);
      this.broadcastStatus();
      return next;
    });

    ipcMain.handle(IPC.LOGS_LIST, () => logger.getEntries());

    ipcMain.handle(IPC.LOGS_CLEAR, () => {
      logger.clear();
      return logger.getEntries();
    });

    ipcMain.handle(IPC.LOGS_OPEN_DIR, () => {
      shell.showItemInFolder(logger.getLogFilePath());
    });

    ipcMain.on(
      IPC.LOG_FROM_RENDERER,
      (
        _e,
        payload: { level: LogLevel; scope: string; message: string; data?: unknown },
      ) => {
        if (!payload || typeof payload.message !== 'string') return;
        logger.log(
          payload.level || 'info',
          payload.scope || 'renderer',
          payload.message,
          payload.data,
        );
      },
    );

    ipcMain.handle(IPC.PERMISSION_OPEN_ACCESSIBILITY, async () => {
      if (process.platform === 'darwin') {
        logger.info('permission', '请求打开 macOS 辅助功能设置');
        systemPreferences.isTrustedAccessibilityClient(true);
        await shell.openExternal(
          'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
        );
      }
    });

    ipcMain.handle(IPC.PERMISSION_REQUEST_MIC, async () => {
      if (process.platform === 'darwin') {
        logger.info('permission', '申请 macOS 麦克风权限');
        const granted = await systemPreferences.askForMediaAccess('microphone');
        logger.info('permission', 'macOS 麦克风权限结果', { granted });
        this.broadcastStatus();
        return granted;
      }
      return true;
    });

    ipcMain.handle(IPC.SESSION_START, () => this.startSession());
    ipcMain.handle(IPC.SESSION_STOP, () => this.stopSession());
    ipcMain.handle(IPC.SESSION_CANCEL, () => {
      this.cancelSession('ipc');
    });

    ipcMain.handle(IPC.CLIPBOARD_COPY, (_e, text: string) => {
      clipboard.writeText(text);
    });

    ipcMain.handle(IPC.TEST_POLISH, async (_e, rawText: string) => {
      return await polishTranscript(rawText, this.settings);
    });

    ipcMain.on(IPC.AUDIO_CHUNK, (_e, buf: Buffer) => {
      if (this.isRecording && this.engine) {
        const pcm = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
        this.audioChunkCount += 1;
        this.audioTotalBytes += pcm.length;
        if (this.audioChunkCount === 1) {
          logger.info('audio', '收到首帧麦克风 PCM 音频数据', {
            bytes: pcm.length,
          });
        }
        this.engine.pushPcm(pcm);
      }
    });

    ipcMain.on(IPC.AUDIO_LEVEL, (_e, level: number) => {
      this.currentLevel = level;
      if (this.isRecording) {
        this.pushFloating({ phase: 'recording', level });
      }
    });

    ipcMain.on(IPC.AUDIO_CAPTURE_ERROR, (_e, message: string) => {
      logger.error('audio', '渲染进程上报麦克风采集失败', { message });
      if (this.isRecording) {
        this.cancelSession('audio-error');
        this.windows.showFloating();
        this.pushFloating({ phase: 'error', error: `麦克风采集失败: ${message}` });
        this.windows.hideFloating(3200);
      }
    });
  }
}

process.on('uncaughtException', (err) => {
  logger.error('process', '捕获到未处理异常 (uncaughtException)', err);
});

process.on('unhandledRejection', (reason) => {
  logger.error('process', '捕获到未处理 Promise 拒绝 (unhandledRejection)', reason);
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  logger.warn('app', '检测到已有 Shuohua 实例在运行，当前新实例退出');
  app.quit();
} else {
  const controller = new ShuohuaController();

  app.on('second-instance', () => {
    logger.info('app', '收到 second-instance，唤起主窗口');
    controller.onActivate();
  });

  app.whenReady().then(() => {
    controller.init();
  });

  app.on('activate', () => {
    controller.onActivate();
  });

  app.on('browser-window-focus', () => {
    controller.recheckPermissionsAndHotkey('window-focus');
  });

  app.on('before-quit', () => {
    controller.cleanup();
  });

  app.on('window-all-closed', () => {
    logger.debug('app', '所有窗口已关闭，继续驻留系统托盘');
    // Keep app running in system tray on both macOS and Windows
  });
}
