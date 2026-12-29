import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type HistoryItem,
} from '../shared/types';

const MAX_HISTORY_ITEMS = 200;
const ENC_PREFIX = 'enc:v1:';

function encryptSecret(plain: string): string {
  if (!plain) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const buf = safeStorage.encryptString(plain);
      return ENC_PREFIX + buf.toString('base64');
    }
  } catch {
    // Fallback to plain storage if OS keychain is unavailable in dev/CI
  }
  return plain;
}

function decryptSecret(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith(ENC_PREFIX)) return stored;
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const buf = Buffer.from(stored.slice(ENC_PREFIX.length), 'base64');
      return safeStorage.decryptString(buf);
    }
  } catch {
    return '';
  }
  return '';
}

function deepMergeSettings(partial: Partial<AppSettings>): AppSettings {
  return {
    provider: partial.provider ?? DEFAULT_SETTINGS.provider,
    bailian: {
      ...DEFAULT_SETTINGS.bailian,
      ...(partial.bailian ?? {}),
    },
    tingwu: {
      ...DEFAULT_SETTINGS.tingwu,
      ...(partial.tingwu ?? {}),
    },
    polish: {
      ...DEFAULT_SETTINGS.polish,
      ...(partial.polish ?? {}),
    },
    glossary: Array.isArray(partial.glossary)
      ? partial.glossary.filter((w) => typeof w === 'string' && w.trim().length > 0)
      : DEFAULT_SETTINGS.glossary,
    hotkey: {
      ...DEFAULT_SETTINGS.hotkey,
      ...(partial.hotkey ?? {}),
    },
    insertion: {
      ...DEFAULT_SETTINGS.insertion,
      ...(partial.insertion ?? {}),
    },
  };
}

export class AppStorage {
  private get dataDir(): string {
    const dir = app.getPath('userData');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  private get settingsPath(): string {
    return path.join(this.dataDir, 'settings.json');
  }

  private get historyPath(): string {
    return path.join(this.dataDir, 'history.json');
  }

  loadSettings(): AppSettings {
    try {
      if (!fs.existsSync(this.settingsPath)) {
        return structuredClone(DEFAULT_SETTINGS);
      }
      const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf-8')) as Partial<AppSettings>;
      const merged = deepMergeSettings(raw);
      merged.bailian.apiKey = decryptSecret(merged.bailian.apiKey);
      merged.tingwu.accessKeySecret = decryptSecret(merged.tingwu.accessKeySecret);
      merged.polish.apiKey = decryptSecret(merged.polish.apiKey);
      // Migrate deprecated default qwen-turbo on DashScope to qwen-flash
      if (
        merged.polish.model === 'qwen-turbo' &&
        merged.polish.baseUrl.includes('dashscope.aliyuncs.com')
      ) {
        merged.polish.model = 'qwen-flash';
      }
      return merged;
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  saveSettings(settings: AppSettings): AppSettings {
    const clean = deepMergeSettings(settings);
    const toPersist: AppSettings = structuredClone(clean);
    toPersist.bailian.apiKey = encryptSecret(clean.bailian.apiKey.trim());
    toPersist.tingwu.accessKeySecret = encryptSecret(clean.tingwu.accessKeySecret.trim());
    toPersist.polish.apiKey = encryptSecret(clean.polish.apiKey.trim());
    fs.writeFileSync(this.settingsPath, JSON.stringify(toPersist, null, 2), 'utf-8');
    return clean;
  }

  loadHistory(): HistoryItem[] {
    try {
      if (!fs.existsSync(this.historyPath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.historyPath, 'utf-8'));
      return Array.isArray(parsed) ? (parsed as HistoryItem[]) : [];
    } catch {
      return [];
    }
  }

  appendHistory(item: HistoryItem): HistoryItem[] {
    const current = this.loadHistory();
    const next = [item, ...current].slice(0, MAX_HISTORY_ITEMS);
    fs.writeFileSync(this.historyPath, JSON.stringify(next, null, 2), 'utf-8');
    return next;
  }

  deleteHistory(id: string): HistoryItem[] {
    const next = this.loadHistory().filter((item) => item.id !== id);
    fs.writeFileSync(this.historyPath, JSON.stringify(next, null, 2), 'utf-8');
    return next;
  }

  clearHistory(): HistoryItem[] {
    fs.writeFileSync(this.historyPath, '[]', 'utf-8');
    return [];
  }
}
