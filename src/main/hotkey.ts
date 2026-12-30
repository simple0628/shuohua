import { globalShortcut, systemPreferences } from 'electron';
import type { HotkeyConfig, TriggerKey } from '../shared/types';
import { logger } from './logger';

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

/** Wait briefly before starting hold-to-talk so quick taps and Ctrl+X combos don't flash UI or open sockets */
const HOLD_ACTIVATION_MS = 140;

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
  private holdStarted = false;
  private holdTimer: NodeJS.Timeout | null = null;
  private comboCancelled = false;
  private registeredAccelerator: string | null = null;
  private keyNameMap = new Map<number, string>();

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
    const accessibilityGranted =
      process.platform !== 'darwin' ||
      systemPreferences.isTrustedAccessibilityClient(false);

    logger.info('hotkey', '开始初始化全局快捷键', {
      platform: process.platform,
      accessibilityGranted,
      mode: this.config.mode,
      triggerKey: this.config.triggerKey,
      fallbackShortcut: this.config.fallbackShortcut,
    });

    if (accessibilityGranted && this.tryStartUiohook()) {
      this.backend = 'uiohook';
      // Also register fallback shortcut as a convenient backup toggle if valid
      const fallbackOk = this.tryRegisterFallbackShortcut(false);
      logger.info('hotkey', 'uiohook 全局按键监听启动成功', {
        triggerKey: this.config.triggerKey,
        mode: this.config.mode,
        fallbackRegistered: fallbackOk,
        fallbackShortcut: this.registeredAccelerator,
      });
      return;
    }

    if (process.platform === 'darwin' && !accessibilityGranted) {
      this.lastError = '未授予 macOS 辅助功能权限，已临时切换为组合快捷键模式';
      logger.warn('hotkey', this.lastError, {
        hint: '请在「系统设置 → 隐私与安全性 → 辅助功能」重新勾选 Shuohua（无签名重打包后需重新授权）',
      });
    }

    if (this.tryRegisterFallbackShortcut(true)) {
      this.backend = 'globalShortcut';
      logger.info('hotkey', '已降级为 Electron globalShortcut 组合键模式', {
        accelerator: this.registeredAccelerator,
      });
    } else {
      this.backend = 'none';
      logger.error('hotkey', '所有快捷键方案均启动失败', {
        lastError: this.lastError,
      });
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
    this.clearHoldTimer();
    this.keyDownHandler = null;
    this.keyUpHandler = null;
    this.isHeld = false;
    this.holdStarted = false;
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
      ControlLeft: UiohookKey.Ctrl,
      AltRight: UiohookKey.AltRight,
      MetaRight: UiohookKey.MetaRight,
      ControlRight: UiohookKey.CtrlRight,
      F2: UiohookKey.F2,
      F8: UiohookKey.F8,
    };
    return map[key] ?? UiohookKey.Ctrl;
  }

  private buildTrackedKeyNames(UiohookKey: Record<string, number>): void {
    this.keyNameMap.clear();
    const interesting = [
      'Ctrl',
      'CtrlRight',
      'Alt',
      'AltRight',
      'Meta',
      'MetaRight',
      'Shift',
      'ShiftRight',
      'CapsLock',
      'F1',
      'F2',
      'F3',
      'F4',
      'F5',
      'F6',
      'F7',
      'F8',
      'F9',
      'F10',
      'F11',
      'F12',
    ];
    for (const name of interesting) {
      const code = UiohookKey[name];
      if (typeof code === 'number') {
        this.keyNameMap.set(code, name);
      }
    }
  }

  private tryStartUiohook(): boolean {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('uiohook-napi') as UiohookModule;
      this.uiohookMod = mod;
      this.buildTrackedKeyNames(mod.UiohookKey);
      const targetCode = this.resolveKeyCode(mod.UiohookKey, this.config.triggerKey);

      logger.info('hotkey', '加载 uiohook-napi 并绑定触发键', {
        triggerKey: this.config.triggerKey,
        targetCode,
        targetKeyName: this.keyNameMap.get(targetCode) ?? String(targetCode),
        mode: this.config.mode,
        holdActivationMs: HOLD_ACTIVATION_MS,
      });

      this.keyDownHandler = (e) => {
        const trackedName = this.keyNameMap.get(e.keycode);
        if (e.keycode === targetCode) {
          if (this.isHeld) return; // ignore OS key-repeat while holding
          this.isHeld = true;
          this.heldSince = Date.now();
          this.holdStarted = false;
          this.comboCancelled = false;

          logger.info('hotkey', '检测到触发键按下 (keydown)', {
            keycode: e.keycode,
            keyName: trackedName ?? this.config.triggerKey,
            mode: this.config.mode,
          });

          if (this.config.mode === 'hold') {
            this.clearHoldTimer();
            this.holdTimer = setTimeout(() => {
              this.holdTimer = null;
              if (!this.isHeld || this.comboCancelled) return;
              this.holdStarted = true;
              logger.info('hotkey', '按住达到阈值，开始录音 (onStart)', {
                heldMs: Date.now() - this.heldSince,
              });
              this.callbacks.onStart();
            }, HOLD_ACTIVATION_MS);
          }
          // In 'toggle' mode we wait for clean keyup (no other key pressed) so Ctrl+C / Ctrl+Space combos never misfire
          return;
        }

        // If user presses another key while holding a modifier trigger, treat it as a normal OS combo
        if (this.isHeld && !this.comboCancelled) {
          this.comboCancelled = true;
          this.clearHoldTimer();
          logger.info('hotkey', '按住期间检测到其他按键，判定为系统组合键并忽略本次触发', {
            otherKeycode: e.keycode,
            otherKeyName: trackedName ?? 'non-modifier',
            mode: this.config.mode,
            wasRecordingStarted: this.holdStarted,
            heldMs: Date.now() - this.heldSince,
          });
          if (this.config.mode === 'hold' && this.holdStarted) {
            this.holdStarted = false;
            this.callbacks.onCancel();
          }
          return;
        }

        // Log modifier/function keys so user can verify what keycode macOS/Windows emits
        if (trackedName) {
          logger.debug('hotkey', '收到修饰/功能键按下 (非当前触发键)', {
            keycode: e.keycode,
            keyName: trackedName,
            expectedTargetCode: targetCode,
            expectedTriggerKey: this.config.triggerKey,
          });
        }
      };

      this.keyUpHandler = (e) => {
        if (e.keycode !== targetCode) return;
        if (!this.isHeld) return;
        const elapsed = Date.now() - this.heldSince;
        const started = this.holdStarted;
        const wasCancelled = this.comboCancelled;
        this.clearHoldTimer();
        this.isHeld = false;
        this.holdStarted = false;
        this.comboCancelled = false;

        logger.info('hotkey', '检测到触发键松开 (keyup)', {
          keycode: e.keycode,
          elapsedMs: elapsed,
          mode: this.config.mode,
          started,
          wasCancelled,
        });

        if (this.config.mode === 'toggle') {
          if (wasCancelled) {
            logger.debug('hotkey', '组合键松开，忽略切换');
            return;
          }
          logger.info('hotkey', '单击切换触发 (onToggle)', { elapsedMs: elapsed });
          this.callbacks.onToggle();
          return;
        }

        if (wasCancelled || !started) {
          if (!wasCancelled && !started) {
            logger.info('hotkey', '短按未达按住阈值，已忽略（如需单击启停请切到「单击切换」模式）', {
              elapsedMs: elapsed,
              thresholdMs: HOLD_ACTIVATION_MS,
            });
          }
          return;
        }
        this.callbacks.onStop();
      };

      mod.uIOhook.on('keydown', this.keyDownHandler);
      mod.uIOhook.on('keyup', this.keyUpHandler);
      mod.uIOhook.start();
      return true;
    } catch (err) {
      this.lastError = `全局按键监听初始化失败，已降级到组合快捷键: ${
        err instanceof Error ? err.message : String(err)
      }`;
      logger.error('hotkey', 'uiohook-napi 初始化异常', err);
      return false;
    }
  }

  private clearHoldTimer(): void {
    if (this.holdTimer) {
      clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
  }

  private tryRegisterFallbackShortcut(reportError: boolean): boolean {
    const acc = this.config.fallbackShortcut.trim() || 'CommandOrControl+Shift+Space';
    try {
      const ok = globalShortcut.register(acc, () => {
        logger.info('hotkey', '备用组合快捷键触发 (globalShortcut)', { accelerator: acc });
        this.callbacks.onToggle();
      });
      if (ok) {
        this.registeredAccelerator = acc;
        return true;
      }
      if (reportError) {
        this.lastError = `快捷键 ${acc} 注册失败（可能被其他软件占用）`;
        logger.warn('hotkey', this.lastError);
      }
      return false;
    } catch (err) {
      if (reportError) {
        this.lastError = `快捷键注册异常: ${err instanceof Error ? err.message : String(err)}`;
        logger.error('hotkey', this.lastError, err);
      }
      return false;
    }
  }
}
