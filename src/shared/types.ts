export type EngineProvider = 'bailian' | 'tingwu';

export type PolishStyle = 'raw' | 'light' | 'prompt' | 'formal';

export type TriggerMode = 'hold' | 'toggle';

export type TriggerKey =
  | 'AltRight'
  | 'MetaRight'
  | 'ControlRight'
  | 'F2'
  | 'F8';

export interface BailianConfig {
  apiKey: string;
  model: 'fun-asr-realtime' | 'paraformer-realtime-v2';
  endpoint: string;
  vocabularyId: string;
}

export interface TingwuConfig {
  accessKeyId: string;
  accessKeySecret: string;
  appKey: string;
  region: string;
  sourceLanguage: 'cn' | 'en' | 'yue';
}

export interface PolishConfig {
  enabled: boolean;
  style: PolishStyle;
  baseUrl: string;
  /** Leave empty to reuse bailian.apiKey automatically */
  apiKey: string;
  model: string;
  customInstruction: string;
}

export interface HotkeyConfig {
  mode: TriggerMode;
  triggerKey: TriggerKey;
  /** Fallback Electron globalShortcut when uiohook is unavailable */
  fallbackShortcut: string;
}

export interface InsertionConfig {
  autoPaste: boolean;
  restoreClipboard: boolean;
}

export interface AppSettings {
  provider: EngineProvider;
  bailian: BailianConfig;
  tingwu: TingwuConfig;
  polish: PolishConfig;
  glossary: string[];
  hotkey: HotkeyConfig;
  insertion: InsertionConfig;
}

export interface HistoryItem {
  id: string;
  createdAt: number;
  durationMs: number;
  provider: EngineProvider;
  style: PolishStyle;
  rawText: string;
  finalText: string;
  polishMs: number;
  inserted: boolean;
}

export type FloatingPhase =
  | 'idle'
  | 'connecting'
  | 'recording'
  | 'polishing'
  | 'done'
  | 'error';

export interface FloatingState {
  phase: FloatingPhase;
  partialText: string;
  finalText: string;
  error?: string;
  level: number;
  style: PolishStyle;
  provider: EngineProvider;
  durationMs: number;
}

export interface RuntimeStatus {
  platform: NodeJS.Platform;
  accessibilityGranted: boolean;
  microphoneStatus: string;
  hotkeyBackend: 'uiohook' | 'globalShortcut' | 'none';
  hotkeyError?: string;
  isRecording: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  provider: 'bailian',
  bailian: {
    apiKey: '',
    model: 'fun-asr-realtime',
    endpoint: 'wss://dashscope.aliyuncs.com/api-ws/v1/inference/',
    vocabularyId: '',
  },
  tingwu: {
    accessKeyId: '',
    accessKeySecret: '',
    appKey: '',
    region: 'cn-beijing',
    sourceLanguage: 'cn',
  },
  polish: {
    enabled: true,
    style: 'light',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: '',
    model: 'qwen-flash',
    customInstruction: '',
  },
  glossary: [],
  hotkey: {
    mode: 'hold',
    triggerKey: 'AltRight',
    fallbackShortcut: 'CommandOrControl+Shift+Space',
  },
  insertion: {
    autoPaste: true,
    restoreClipboard: true,
  },
};
