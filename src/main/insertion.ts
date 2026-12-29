import { clipboard, systemPreferences } from 'electron';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { InsertionConfig } from '../shared/types';

const execFileAsync = promisify(execFile);

interface ClipboardSnapshot {
  text?: string;
  html?: string;
  rtf?: string;
}

function captureClipboard(): ClipboardSnapshot {
  try {
    const formats = clipboard.availableFormats();
    const snap: ClipboardSnapshot = {};
    if (formats.some((f) => f.includes('text/plain'))) {
      snap.text = clipboard.readText();
    }
    if (formats.some((f) => f.includes('text/html'))) {
      snap.html = clipboard.readHTML();
    }
    if (formats.some((f) => f.includes('text/rtf'))) {
      snap.rtf = clipboard.readRTF();
    }
    return snap;
  } catch {
    return {};
  }
}

function restoreClipboard(snap: ClipboardSnapshot): void {
  try {
    if (snap.text === undefined && snap.html === undefined && snap.rtf === undefined) {
      return;
    }
    clipboard.write({
      text: snap.text,
      html: snap.html,
      rtf: snap.rtf,
    });
  } catch {
    // ignore restore errors
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function triggerSystemPaste(): Promise<void> {
  if (process.platform === 'darwin') {
    await execFileAsync('osascript', [
      '-e',
      'tell application "System Events" to keystroke "v" using command down',
    ]);
    return;
  }

  if (process.platform === 'win32') {
    await execFileAsync(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        "$ws = New-Object -ComObject WScript.Shell; $ws.SendKeys('^v')",
      ],
      { windowsHide: true },
    );
    return;
  }

  await execFileAsync('xdotool', ['key', '--clearmodifiers', 'ctrl+v']);
}

export interface InsertResult {
  inserted: boolean;
  copiedToClipboard: boolean;
  reason?: string;
}

/**
 * Cross-platform cursor text insertion via clipboard + synthetic paste,
 * with OpenLess-inspired guarded clipboard restoration so user clipboard is preserved.
 */
export async function insertTextAtCursor(
  text: string,
  config: InsertionConfig,
): Promise<InsertResult> {
  if (!text) {
    return { inserted: false, copiedToClipboard: false };
  }

  const snapshot = config.restoreClipboard ? captureClipboard() : null;
  clipboard.writeText(text);

  if (!config.autoPaste) {
    return { inserted: false, copiedToClipboard: true, reason: '已复制到剪贴板' };
  }

  if (
    process.platform === 'darwin' &&
    !systemPreferences.isTrustedAccessibilityClient(false)
  ) {
    return {
      inserted: false,
      copiedToClipboard: true,
      reason: '未开启辅助功能权限，结果已复制到剪贴板（请手动 Cmd+V）',
    };
  }

  try {
    await delay(40);
    await triggerSystemPaste();

    if (config.restoreClipboard && snapshot) {
      setTimeout(() => {
        // Only restore if the user has not copied something else in the meantime
        if (clipboard.readText() === text) {
          restoreClipboard(snapshot);
        }
      }, 360);
    }

    return { inserted: true, copiedToClipboard: true };
  } catch (err) {
    return {
      inserted: false,
      copiedToClipboard: true,
      reason: `自动粘贴失败，已保留在剪贴板: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}
