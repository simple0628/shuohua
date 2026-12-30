import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type HistoryItem,
  type UsageBucket,
  type UsageSummary,
} from '../shared/types';
import { logger } from './logger';

interface UsageLedgerEntry {
  ts: number;
  provider: string;
  model: string;
  billedSeconds: number;
  promptTokens: number;
  completionTokens: number;
  asrCostCny: number;
  polishCostCny: number;
  totalCostCny: number;
}

function emptyBucket(): UsageBucket {
  return {
    count: 0,
    billedSeconds: 0,
    asrCostCny: 0,
    polishCostCny: 0,
    totalCostCny: 0,
    promptTokens: 0,
    completionTokens: 0,
  };
}

function addToBucket(bucket: UsageBucket, entry: UsageLedgerEntry): void {
  bucket.count += 1;
  bucket.billedSeconds += entry.billedSeconds;
  bucket.asrCostCny += entry.asrCostCny;
  bucket.polishCostCny += entry.polishCostCny;
  bucket.totalCostCny += entry.totalCostCny;
  bucket.promptTokens += entry.promptTokens;
  bucket.completionTokens += entry.completionTokens;
}

const MAX_HISTORY_ITEMS = 200;
const ENC_PREFIX = 'enc:v1:';

/**
 * Legacy decryption for v0.1.0/v0.1.1 configs that used OS safeStorage.
 * New saves write with strict 0600 user-only file permissions so unsigned/rebuilt
 * macOS & Windows updates never lose the user's API keys when binary CDHash changes.
 */
function readSecret(stored: string, fieldName: string): string {
  if (!stored) return '';
  if (!stored.startsWith(ENC_PREFIX)) return stored;
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const buf = Buffer.from(stored.slice(ENC_PREFIX.length), 'base64');
      return safeStorage.decryptString(buf);
    }
    logger.warn('storage', `无法解密旧版 safeStorage 密钥 (${fieldName}): 系统加密不可用`);
  } catch (err) {
    logger.warn('storage', `解密旧版 safeStorage 密钥失败 (${fieldName})，请重新填写并保存设置`, err);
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
    pricing: {
      ...DEFAULT_SETTINGS.pricing,
      ...(partial.pricing ?? {}),
    },
    floatingMode:
      partial.floatingMode === 'minimal' ||
      partial.floatingMode === 'compact' ||
      partial.floatingMode === 'full'
        ? partial.floatingMode
        : DEFAULT_SETTINGS.floatingMode,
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

  private get usagePath(): string {
    return path.join(this.dataDir, 'usage.json');
  }

  loadSettings(): AppSettings {
    try {
      if (!fs.existsSync(this.settingsPath)) {
        return structuredClone(DEFAULT_SETTINGS);
      }
      const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf-8')) as Partial<AppSettings>;
      const merged = deepMergeSettings(raw);
      merged.bailian.apiKey = readSecret(merged.bailian.apiKey, 'bailian.apiKey');
      merged.tingwu.accessKeySecret = readSecret(merged.tingwu.accessKeySecret, 'tingwu.accessKeySecret');
      merged.polish.apiKey = readSecret(merged.polish.apiKey, 'polish.apiKey');
      // Migrate deprecated default qwen-turbo on DashScope to qwen-flash
      if (
        merged.polish.model === 'qwen-turbo' &&
        merged.polish.baseUrl.includes('dashscope.aliyuncs.com')
      ) {
        merged.polish.model = 'qwen-flash';
      }
      logger.info('storage', '已加载本地设置', {
        path: this.settingsPath,
        provider: merged.provider,
        bailianModel: merged.bailian.model,
        bailianApiKeySet: Boolean(merged.bailian.apiKey),
        tingwuConfigured: Boolean(
          merged.tingwu.accessKeyId && merged.tingwu.accessKeySecret && merged.tingwu.appKey,
        ),
        polishStyle: merged.polish.style,
        polishModel: merged.polish.model,
        hotkey: merged.hotkey,
        insertion: merged.insertion,
      });
      return merged;
    } catch (err) {
      logger.error('storage', '加载设置失败，回退默认配置', err);
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  saveSettings(settings: AppSettings): AppSettings {
    const clean = deepMergeSettings(settings);
    clean.bailian.apiKey = clean.bailian.apiKey.trim();
    clean.tingwu.accessKeySecret = clean.tingwu.accessKeySecret.trim();
    clean.polish.apiKey = clean.polish.apiKey.trim();

    fs.writeFileSync(
      this.settingsPath,
      JSON.stringify(clean, null, 2),
      { encoding: 'utf-8', mode: 0o600 },
    );
    try {
      fs.chmodSync(this.settingsPath, 0o600);
    } catch {
      // chmod may be a no-op on Windows
    }
    logger.info('storage', '配置已保存', {
      provider: clean.provider,
      bailianApiKeySet: Boolean(clean.bailian.apiKey),
      hotkey: clean.hotkey,
      polishStyle: clean.polish.style,
      insertion: clean.insertion,
    });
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

  private loadUsageLedger(): UsageLedgerEntry[] {
    try {
      if (fs.existsSync(this.usagePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.usagePath, 'utf-8'));
        return Array.isArray(parsed) ? (parsed as UsageLedgerEntry[]) : [];
      }
      // First-time migration: estimate existing history items so stats aren't blank
      const history = this.loadHistory();
      if (history.length > 0) {
        const migrated: UsageLedgerEntry[] = history.map((item) => {
          const sec =
            item.billedSeconds ?? Math.max(1, Math.ceil((item.durationMs || 0) / 1000));
          const perSec =
            item.provider === 'tingwu'
              ? DEFAULT_SETTINGS.pricing.tingwuPerSec
              : DEFAULT_SETTINGS.pricing.bailianFunAsrPerSec;
          const asrCost = item.asrCostCny ?? sec * perSec;
          const polishCost = item.polishCostCny ?? 0;
          return {
            ts: item.createdAt,
            provider: item.provider,
            model: item.model ?? (item.provider === 'tingwu' ? 'tingwu' : 'fun-asr-realtime'),
            billedSeconds: sec,
            promptTokens: item.promptTokens ?? 0,
            completionTokens: item.completionTokens ?? 0,
            asrCostCny: asrCost,
            polishCostCny: polishCost,
            totalCostCny: item.totalCostCny ?? asrCost + polishCost,
          };
        });
        fs.writeFileSync(this.usagePath, JSON.stringify(migrated, null, 2), 'utf-8');
        return migrated;
      }
      return [];
    } catch {
      return [];
    }
  }

  appendUsage(entry: UsageLedgerEntry): UsageSummary {
    const ledger = this.loadUsageLedger();
    ledger.push(entry);
    fs.writeFileSync(this.usagePath, JSON.stringify(ledger, null, 2), 'utf-8');
    return this.summarizeUsage(ledger);
  }

  getUsageSummary(): UsageSummary {
    return this.summarizeUsage(this.loadUsageLedger());
  }

  resetUsage(): UsageSummary {
    fs.writeFileSync(this.usagePath, '[]', 'utf-8');
    logger.info('storage', '本地用量与费用统计已重置');
    return this.summarizeUsage([]);
  }

  private summarizeUsage(ledger: UsageLedgerEntry[]): UsageSummary {
    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    ).getTime();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    const today = emptyBucket();
    const month = emptyBucket();
    const total = emptyBucket();

    for (const entry of ledger) {
      addToBucket(total, entry);
      if (entry.ts >= startOfMonth) {
        addToBucket(month, entry);
      }
      if (entry.ts >= startOfToday) {
        addToBucket(today, entry);
      }
    }

    return { today, month, total };
  }
}
