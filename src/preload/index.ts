import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/channels';
import type {
  AppSettings,
  FloatingState,
  HistoryItem,
  RuntimeStatus,
} from '../shared/types';

export interface ShuohuaBridge {
  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;
  listHistory: () => Promise<HistoryItem[]>;
  deleteHistory: (id: string) => Promise<HistoryItem[]>;
  clearHistory: () => Promise<HistoryItem[]>;
  getStatus: () => Promise<RuntimeStatus>;
  openAccessibilitySettings: () => Promise<void>;
  requestMicrophonePermission: () => Promise<boolean>;
  startSession: () => Promise<void>;
  stopSession: () => Promise<void>;
  cancelSession: () => Promise<void>;
  copyToClipboard: (text: string) => Promise<void>;
  testPolish: (rawText: string) => Promise<{ text: string; polishMs: number }>;

  // Audio streaming from floating renderer to main
  sendAudioChunk: (pcm16: ArrayBuffer) => void;
  sendAudioLevel: (level: number) => void;
  sendAudioError: (message: string) => void;

  // Subscriptions
  onFloatingState: (cb: (state: FloatingState) => void) => () => void;
  onAudioCommand: (cb: (cmd: 'start' | 'stop') => void) => () => void;
  onHistoryUpdated: (cb: (items: HistoryItem[]) => void) => () => void;
  onStatusUpdated: (cb: (status: RuntimeStatus) => void) => () => void;
}

const api: ShuohuaBridge = {
  getSettings: () => ipcRenderer.invoke(IPC.SETTINGS_GET),
  saveSettings: (settings) => ipcRenderer.invoke(IPC.SETTINGS_SAVE, settings),
  listHistory: () => ipcRenderer.invoke(IPC.HISTORY_LIST),
  deleteHistory: (id) => ipcRenderer.invoke(IPC.HISTORY_DELETE, id),
  clearHistory: () => ipcRenderer.invoke(IPC.HISTORY_CLEAR),
  getStatus: () => ipcRenderer.invoke(IPC.STATUS_GET),
  openAccessibilitySettings: () =>
    ipcRenderer.invoke(IPC.PERMISSION_OPEN_ACCESSIBILITY),
  requestMicrophonePermission: () =>
    ipcRenderer.invoke(IPC.PERMISSION_REQUEST_MIC),
  startSession: () => ipcRenderer.invoke(IPC.SESSION_START),
  stopSession: () => ipcRenderer.invoke(IPC.SESSION_STOP),
  cancelSession: () => ipcRenderer.invoke(IPC.SESSION_CANCEL),
  copyToClipboard: (text) => ipcRenderer.invoke(IPC.CLIPBOARD_COPY, text),
  testPolish: (rawText) => ipcRenderer.invoke(IPC.TEST_POLISH, rawText),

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
  onStatusUpdated: (cb) => {
    const handler = (_: Electron.IpcRendererEvent, status: RuntimeStatus) =>
      cb(status);
    ipcRenderer.on(IPC.STATUS_UPDATED, handler);
    return () => ipcRenderer.removeListener(IPC.STATUS_UPDATED, handler);
  },
};

contextBridge.exposeInMainWorld('shuohua', api);
