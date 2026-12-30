export type EngineProvider = 'bailian' | 'tingwu';

export type PolishStyle = 'raw' | 'light' | 'prompt' | 'formal';

export type TriggerMode = 'hold' | 'toggle';

export type FloatingDisplayMode = 'minimal' | 'compact' | 'full';

export type TriggerKey =
  | 'ControlLeft'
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

export interface PricingConfig {
  bailianFunAsrPerSec: number;
  bailianParaformerPerSec: number;
  tingwuPerSec: number;
  polishInputPerMillion: number;
  polishOutputPerMillion: number;
}

export interface AppSettings {
  provider: EngineProvider;
  bailian: BailianConfig;
  tingwu: TingwuConfig;
  polish: PolishConfig;
  glossary: string[];
  hotkey: HotkeyConfig;
  insertion: InsertionConfig;
  pricing: PricingConfig;
  floatingMode: FloatingDisplayMode;
}

export interface HistoryItem {
  id: string;
  createdAt: number;
  durationMs: number;
  provider: EngineProvider;
  model?: string;
  style: PolishStyle;
  rawText: string;
  finalText: string;
  polishMs: number;
  inserted: boolean;
  billedSeconds?: number;
  billedSource?: 'server' | 'estimated';
  promptTokens?: number;
  completionTokens?: number;
  asrCostCny?: number;
  polishCostCny?: number;
  totalCostCny?: number;
}

export interface UsageBucket {
  count: number;
  billedSeconds: number;
  asrCostCny: number;
  polishCostCny: number;
  totalCostCny: number;
  promptTokens: number;
  completionTokens: number;
}

export interface UsageSummary {
  today: UsageBucket;
  month: UsageBucket;
  total: UsageBucket;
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
  displayMode: FloatingDisplayMode;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  id: number;
  ts: number;
  level: LogLevel;
  scope: string;
  message: string;
  data?: string;
}

export interface RuntimeStatus {
  platform: NodeJS.Platform;
  accessibilityGranted: boolean;
  microphoneStatus: string;
  hotkeyBackend: 'uiohook' | 'globalShortcut' | 'none';
  hotkeyError?: string;
  isRecording: boolean;
  logFilePath: string;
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
    enabled: false,
    style: 'raw',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: '',
    model: 'qwen-flash',
    customInstruction: '',
  },
  glossary: [],
  hotkey: {
    mode: 'toggle',
    triggerKey: 'ControlLeft',
    fallbackShortcut: 'CommandOrControl+Shift+Space',
  },
  insertion: {
    autoPaste: true,
    restoreClipboard: true,
  },
  pricing: {
    bailianFunAsrPerSec: 0.00022,
    bailianParaformerPerSec: 0.00024,
    tingwuPerSec: 0.000167,
    polishInputPerMillion: 0.8,
    polishOutputPerMillion: 2.7,
  },
  floatingMode: 'compact',
};
