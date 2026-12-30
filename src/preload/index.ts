import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/channels';
import type {
  AppSettings,
  FloatingDisplayMode,
  FloatingState,
  HistoryItem,
  LogEntry,
  LogLevel,
  RuntimeStatus,
  UsageSummary,
} from '../shared/types';

export interface ShuohuaBridge {
  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;
  listHistory: () => Promise<HistoryItem[]>;
  deleteHistory: (id: string) => Promise<HistoryItem[]>;
  clearHistory: () => Promise<HistoryItem[]>;
  getUsageSummary: () => Promise<UsageSummary>;
  resetUsage: () => Promise<UsageSummary>;
  getStatus: () => Promise<RuntimeStatus>;
  refreshStatus: () => Promise<RuntimeStatus>;
  openAccessibilitySettings: () => Promise<void>;
  requestMicrophonePermission: () => Promise<boolean>;
  startSession: () => Promise<void>;
  stopSession: () => Promise<void>;
  cancelSession: () => Promise<void>;
  copyToClipboard: (text: string) => Promise<void>;
  testPolish: (rawText: string) => Promise<{ text: string; polishMs: number }>;
  previewFloating: (mode: FloatingDisplayMode) => Promise<void>;
  listLogs: () => Promise<LogEntry[]>;
  clearLogs: () => Promise<LogEntry[]>;
  openLogsDir: () => Promise<void>;
  sendRendererLog: (level: LogLevel, scope: string, message: string, data?: unknown) => void;

  // Audio streaming from floating renderer to main
  sendAudioChunk: (pcm16: ArrayBuffer) => void;
  sendAudioLevel: (level: number) => void;
  sendAudioError: (message: string) => void;

  // Subscriptions
  onFloatingState: (cb: (state: FloatingState) => void) => () => void;
  onAudioCommand: (cb: (cmd: 'start' | 'stop') => void) => () => void;
  onHistoryUpdated: (cb: (items: HistoryItem[]) => void) => () => void;
  onUsageUpdated: (cb: (summary: UsageSummary) => void) => () => void;
  onSettingsUpdated: (cb: (settings: AppSettings) => void) => () => void;
  onStatusUpdated: (cb: (status: RuntimeStatus) => void) => () => void;
  onLogEntry: (cb: (entry: LogEntry) => void) => () => void;
}

const api: ShuohuaBridge = {
  getSettings: () => ipcRenderer.invoke(IPC.SETTINGS_GET),
  saveSettings: (settings) => ipcRenderer.invoke(IPC.SETTINGS_SAVE, settings),
  listHistory: () => ipcRenderer.invoke(IPC.HISTORY_LIST),
  deleteHistory: (id) => ipcRenderer.invoke(IPC.HISTORY_DELETE, id),
  clearHistory: () => ipcRenderer.invoke(IPC.HISTORY_CLEAR),
  getUsageSummary: () => ipcRenderer.invoke(IPC.USAGE_GET),
  resetUsage: () => ipcRenderer.invoke(IPC.USAGE_RESET),
  getStatus: () => ipcRenderer.invoke(IPC.STATUS_GET),
  refreshStatus: () => ipcRenderer.invoke(IPC.STATUS_REFRESH),
  openAccessibilitySettings: () =>
    ipcRenderer.invoke(IPC.PERMISSION_OPEN_ACCESSIBILITY),
  requestMicrophonePermission: () =>
    ipcRenderer.invoke(IPC.PERMISSION_REQUEST_MIC),
  startSession: () => ipcRenderer.invoke(IPC.SESSION_START),
  stopSession: () => ipcRenderer.invoke(IPC.SESSION_STOP),
  cancelSession: () => ipcRenderer.invoke(IPC.SESSION_CANCEL),
  copyToClipboard: (text) => ipcRenderer.invoke(IPC.CLIPBOARD_COPY, text),
  testPolish: (rawText) => ipcRenderer.invoke(IPC.TEST_POLISH, rawText),
  previewFloating: (mode) => ipcRenderer.invoke(IPC.FLOATING_PREVIEW, mode),
  listLogs: () => ipcRenderer.invoke(IPC.LOGS_LIST),
  clearLogs: () => ipcRenderer.invoke(IPC.LOGS_CLEAR),
  openLogsDir: () => ipcRenderer.invoke(IPC.LOGS_OPEN_DIR),
  sendRendererLog: (level, scope, message, data) => {
    ipcRenderer.send(IPC.LOG_FROM_RENDERER, { level, scope, message, data });
  },

  sendAudioChunk: (pcm16) => {
    ipcRenderer.send(IPC.AUDIO_CHUNK, Buffer.from(pcm16));
  },
  sendAudioLevel: (level) => {
    ipcRenderer.send(IPC.AUDIO_LEVEL, level);
  },
  sendAudioError: (message) => {
    ipcRenderer.send(IPC.AUDIO_CAPTURE_ERROR, message);
  },

  onFloatingState: (cb) => {
    const handler = (_: Electron.IpcRendererEvent, state: FloatingState) =>
      cb(state);
    ipcRenderer.on(IPC.FLOATING_STATE, handler);
    return () => ipcRenderer.removeListener(IPC.FLOATING_STATE, handler);
  },
  onAudioCommand: (cb) => {
    const handler = (_: Electron.IpcRendererEvent, cmd: 'start' | 'stop') =>
      cb(cmd);
    ipcRenderer.on(IPC.AUDIO_COMMAND, handler);
    return () => ipcRenderer.removeListener(IPC.AUDIO_COMMAND, handler);
  },
  onHistoryUpdated: (cb) => {
    const handler = (_: Electron.IpcRendererEvent, items: HistoryItem[]) =>
      cb(items);
    ipcRenderer.on(IPC.HISTORY_UPDATED, handler);
    return () => ipcRenderer.removeListener(IPC.HISTORY_UPDATED, handler);
  },
  onUsageUpdated: (cb) => {
    const handler = (_: Electron.IpcRendererEvent, summary: UsageSummary) =>
      cb(summary);
    ipcRenderer.on(IPC.USAGE_UPDATED, handler);
    return () => ipcRenderer.removeListener(IPC.USAGE_UPDATED, handler);
  },
  onSettingsUpdated: (cb) => {
    const handler = (_: Electron.IpcRendererEvent, settings: AppSettings) =>
      cb(settings);
    ipcRenderer.on(IPC.SETTINGS_UPDATED, handler);
    return () => ipcRenderer.removeListener(IPC.SETTINGS_UPDATED, handler);
  },
  onStatusUpdated: (cb) => {
    const handler = (_: Electron.IpcRendererEvent, status: RuntimeStatus) =>
      cb(status);
    ipcRenderer.on(IPC.STATUS_UPDATED, handler);
    return () => ipcRenderer.removeListener(IPC.STATUS_UPDATED, handler);
  },
  onLogEntry: (cb) => {
    const handler = (_: Electron.IpcRendererEvent, entry: LogEntry) =>
      cb(entry);
    ipcRenderer.on(IPC.LOG_ENTRY, handler);
    return () => ipcRenderer.removeListener(IPC.LOG_ENTRY, handler);
  },
};

contextBridge.exposeInMainWorld('shuohua', api);
