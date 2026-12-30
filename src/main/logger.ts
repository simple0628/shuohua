import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { LogEntry, LogLevel } from '../shared/types';

const MAX_BUFFER_ENTRIES = 800;
const MAX_LOG_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

const SECRET_KEY_RE = /(apiKey|accessKeySecret|authorization|secret|token|password)/i;
const SK_PREFIX_RE = /\bsk-[A-Za-z0-9_-]{8,}\b/g;

function formatLocalTimestamp(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
  );
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[MaxDepth]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.replace(SK_PREFIX_RE, 'sk-***');
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message.replace(SK_PREFIX_RE, 'sk-***'),
      stack: value.stack?.replace(SK_PREFIX_RE, 'sk-***'),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_RE.test(k) && typeof v === 'string') {
        out[k] = v ? `<redacted:${v.length}>` : '<empty>';
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function serializeData(data?: unknown): string | undefined {
  if (data === undefined) return undefined;
  try {
    const sanitized = sanitizeValue(data);
    if (typeof sanitized === 'string') return sanitized;
    return JSON.stringify(sanitized);
  } catch {
    return String(data);
  }
}

export function formatLogLine(entry: LogEntry): string {
  const lvl = entry.level.toUpperCase().padEnd(5, ' ');
  const tail = entry.data ? ` | ${entry.data}` : '';
  return `[${formatLocalTimestamp(entry.ts)}] [${lvl}] [${entry.scope}] ${entry.message}${tail}`;
}

class AppLogger {
  private seq = 0;
  private entries: LogEntry[] = [];
  private listeners = new Set<(entry: LogEntry) => void>();
  private resolvedLogFile: string | null = null;

  getLogDir(): string {
    try {
      const dir = path.join(app.getPath('userData'), 'logs');
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      return dir;
    } catch {
      return process.cwd();
    }
  }

  getLogFilePath(): string {
    if (!this.resolvedLogFile) {
      this.resolvedLogFile = path.join(this.getLogDir(), 'shuohua.log');
    }
    return this.resolvedLogFile;
  }

  subscribe(listener: (entry: LogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getEntries(): LogEntry[] {
    return [...this.entries];
  }

  formatAllAsText(): string {
    return this.entries.map(formatLogLine).join('\n');
  }

  clear(): void {
    this.entries = [];
    try {
      const file = this.getLogFilePath();
      fs.writeFileSync(file, '', 'utf-8');
    } catch {
      // ignore
    }
    this.info('logger', '日志已清空');
  }

  log(level: LogLevel, scope: string, message: string, data?: unknown): void {
    const entry: LogEntry = {
      id: ++this.seq,
      ts: Date.now(),
      level,
      scope,
      message: message.replace(SK_PREFIX_RE, 'sk-***'),
      data: serializeData(data),
    };

    this.entries.push(entry);
    if (this.entries.length > MAX_BUFFER_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_BUFFER_ENTRIES);
    }

    const line = formatLogLine(entry);
    this.writeToFile(line);

    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }

    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {
        // ignore listener failure
      }
    }
  }

  debug(scope: string, message: string, data?: unknown): void {
    this.log('debug', scope, message, data);
  }

  info(scope: string, message: string, data?: unknown): void {
    this.log('info', scope, message, data);
  }

  warn(scope: string, message: string, data?: unknown): void {
    this.log('warn', scope, message, data);
  }

  error(scope: string, message: string, data?: unknown): void {
    this.log('error', scope, message, data);
  }

  private writeToFile(line: string): void {
    try {
      const file = this.getLogFilePath();
      try {
        const stat = fs.statSync(file);
        if (stat.size >= MAX_LOG_FILE_BYTES) {
          const backup = `${file}.1`;
          if (fs.existsSync(backup)) {
            fs.unlinkSync(backup);
          }
          fs.renameSync(file, backup);
        }
      } catch {
        // file does not exist yet
      }
      fs.appendFileSync(file, `${line}\n`, 'utf-8');
    } catch {
      // never crash app if disk write fails
    }
  }
}

export const logger = new AppLogger();
