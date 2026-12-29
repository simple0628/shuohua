import { globalShortcut, systemPreferences } from 'electron';
import type { HotkeyConfig, TriggerKey } from '../shared/types';

export type HotkeyBackend = 'uiohook' | 'globalShortcut' | 'none';

interface HotkeyCallbacks {
  onStart: () => void;
  onStop: () => void;
  onCancel: () => void;
  onToggle: () => void;
}

interface UiohookModule {
  uIOhook: {
    on: (event: string, listener: (e: { keycode: number }) => void) => void;
    off: (event: string, listener: (e: { keycode: number }) => void) => void;
    start: () => void;
    stop: () => void;
  };
  UiohookKey: Record<string, number>;
}

const MIN_HOLD_MS = 180;

export class HotkeyManager {
  private config: HotkeyConfig;
  private callbacks: HotkeyCallbacks;
  private backend: HotkeyBackend = 'none';
  private lastError?: string;

  private uiohookMod: UiohookModule | null = null;
  private keyDownHandler: ((e: { keycode: number }) => void) | null = null;
  private keyUpHandler: ((e: { keycode: number }) => void) | null = null;

  private isHeld = false;
  private heldSince = 0;
  private comboCancelled = false;
  private registeredAccelerator: string | null = null;

  constructor(config: HotkeyConfig, callbacks: HotkeyCallbacks) {
    this.config = config;
    this.callbacks = callbacks;
  }

  get status(): { backend: HotkeyBackend; error?: string } {
    return { backend: this.backend, error: this.lastError };
  }

  start(config?: HotkeyConfig): void {
    if (config) this.config = config;
    this.stop();
    this.lastError = undefined;

    // On macOS, uiohook requires Accessibility permission to read global key events reliably.
    const canTryUiohook =
      process.platform !== 'darwin' ||
      systemPreferences.isTrustedAccessibilityClient(false);

    if (canTryUiohook && this.tryStartUiohook()) {
      this.backend = 'uiohook';
      // Also register fallback shortcut as a convenient backup toggle if valid
      this.tryRegisterFallbackShortcut(false);
      return;
    }

    if (process.platform === 'darwin' && !canTryUiohook) {
      this.lastError = '未授予 macOS 辅助功能权限，已临时切换为组合快捷键模式';
    }

    if (this.tryRegisterFallbackShortcut(true)) {
      this.backend = 'globalShortcut';
    } else {
      this.backend = 'none';
    }
  }

  stop(): void {
    if (this.uiohookMod && this.keyDownHandler && this.keyUpHandler) {
      try {
        this.uiohookMod.uIOhook.off('keydown', this.keyDownHandler);
        this.uiohookMod.uIOhook.off('keyup', this.keyUpHandler);
        this.uiohookMod.uIOhook.stop();
      } catch {
        // ignore cleanup error
      }
    }
    this.keyDownHandler = null;
    this.keyUpHandler = null;
    this.isHeld = false;
    this.comboCancelled = false;

    if (this.registeredAccelerator) {
      try {
        globalShortcut.unregister(this.registeredAccelerator);
      } catch {
        // ignore
      }
      this.registeredAccelerator = null;
    }
    this.backend = 'none';
  }

  private resolveKeyCode(UiohookKey: Record<string, number>, key: TriggerKey): number {
    const map: Record<TriggerKey, number> = {
      AltRight: UiohookKey.AltRight,
      MetaRight: UiohookKey.MetaRight,
      ControlRight: UiohookKey.CtrlRight,
      F2: UiohookKey.F2,
      F8: UiohookKey.F8,
    };
    return map[key] ?? UiohookKey.AltRight;
  }

  private tryStartUiohook(): boolean {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('uiohook-napi') as UiohookModule;
      this.uiohookMod = mod;
      const targetCode = this.resolveKeyCode(mod.UiohookKey, this.config.triggerKey);

      this.keyDownHandler = (e) => {
        if (e.keycode === targetCode) {
          if (this.isHeld) return; // ignore OS key-repeat while holding
          this.isHeld = true;
          this.heldSince = Date.now();
          this.comboCancelled = false;

          if (this.config.mode === 'hold') {
            this.callbacks.onStart();
          } else {
            this.callbacks.onToggle();
          }
          return;
        }

        // If user presses another key while holding a modifier trigger, treat it as a normal OS combo and cancel dictation
        if (this.isHeld && this.config.mode === 'hold' && !this.comboCancelled) {
          this.comboCancelled = true;
          this.callbacks.onCancel();
        }
      };

      this.keyUpHandler = (e) => {
        if (e.keycode !== targetCode) return;
        if (!this.isHeld) return;
        const elapsed = Date.now() - this.heldSince;
        const wasCancelled = this.comboCancelled;
        this.isHeld = false;
        this.comboCancelled = false;

        if (this.config.mode !== 'hold' || wasCancelled) {
          return;
        }
        if (elapsed < MIN_HOLD_MS) {
          this.callbacks.onCancel();
        } else {
          this.callbacks.onStop();
        }
      };

      mod.uIOhook.on('keydown', this.keyDownHandler);
      mod.uIOhook.on('keyup', this.keyUpHandler);
      mod.uIOhook.start();
      return true;
    } catch (err) {
      this.lastError = `全局按键监听初始化失败，已降级到组合快捷键: ${
        err instanceof Error ? err.message : String(err)
      }`;
      return false;
    }
  }

  private tryRegisterFallbackShortcut(reportError: boolean): boolean {
    const acc = this.config.fallbackShortcut.trim() || 'CommandOrControl+Shift+Space';
    try {
      const ok = globalShortcut.register(acc, () => {
        this.callbacks.onToggle();
      });
      if (ok) {
        this.registeredAccelerator = acc;
        return true;
      }
      if (reportError) {
        this.lastError = `快捷键 ${acc} 注册失败（可能被其他软件占用）`;
      }
      return false;
    } catch (err) {
      if (reportError) {
        this.lastError = `快捷键注册异常: ${err instanceof Error ? err.message : String(err)}`;
      }
      return false;
    }
  }
}
