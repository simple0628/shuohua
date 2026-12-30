import { Menu, Tray, nativeImage } from 'electron';
import zlib from 'node:zlib';
import type { FloatingDisplayMode, PolishStyle } from '../shared/types';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaToPng(width: number, height: number, rgba: Buffer): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Render a crisp 36x36 (@2x 18pt) microphone icon as real PNG bytes.
 * Electron nativeImage does not decode SVG data URLs reliably on macOS/Windows.
 */
function makeTrayIcon(recording: boolean): Electron.NativeImage {
  const size = 36;
  const rgba = Buffer.alloc(size * size * 4, 0);
  const r = recording ? 239 : 17;
  const g = recording ? 68 : 24;
  const b = recording ? 68 : 39;

  const setPixel = (x: number, y: number, alpha = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    if (alpha > rgba[idx + 3]) {
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = alpha;
    }
  };

  const cx = 18;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 1. Microphone capsule (rounded rect centered at x=18, y=6..21, halfWidth=5.2)
      const capTop = 10.5;
      const capBot = 17.5;
      const capR = 5.2;
      const dyCap = y < capTop ? capTop - y : y > capBot ? y - capBot : 0;
      const dxCap = x - cx;
      const distCap = Math.hypot(dxCap, dyCap);
      if (distCap <= capR + 0.6) {
        const a = Math.round(Math.max(0, Math.min(1, capR + 0.6 - distCap)) * 255);
        setPixel(x, y, a);
      }

      // 2. U-shaped arc cradle around lower half of mic (center y=17.5, radius=9.2, thickness=2.6)
      if (y >= 16) {
        const distArc = Math.hypot(x - cx, y - 17.5);
        const ring = Math.abs(distArc - 9.0);
        if (ring <= 1.55) {
          const a = Math.round(Math.max(0, Math.min(1, 1.55 - ring)) * 255);
          setPixel(x, y, a);
        }
      }

      // 3. Stem (x=18, y=26..31)
      if (y >= 26 && y <= 31 && Math.abs(x - cx) <= 1.45) {
        setPixel(x, y, 255);
      }

      // 4. Base foot (y=31, x=13..23)
      if (Math.abs(y - 31) <= 1.35 && Math.abs(x - cx) <= 5.2) {
        setPixel(x, y, 255);
      }
    }
  }

  const png = encodeRgbaToPng(size, size, rgba);
  const img = nativeImage.createFromBuffer(png, { scaleFactor: 2 });
  if (process.platform === 'darwin' && !recording) {
    img.setTemplateImage(true);
  }
  return img;
}

export interface TrayCallbacks {
  onToggleRecording: () => void;
  onSelectStyle: (style: PolishStyle) => void;
  onSelectFloatingMode: (mode: FloatingDisplayMode) => void;
  onOpenWindow: () => void;
  onQuit: () => void;
}

export class TrayManager {
  private tray: Tray | null = null;
  private readonly callbacks: TrayCallbacks;
  private isRecording = false;
  private currentStyle: PolishStyle = 'raw';
  private currentFloatingMode: FloatingDisplayMode = 'compact';

  constructor(callbacks: TrayCallbacks) {
    this.callbacks = callbacks;
  }

  create(initialStyle: PolishStyle, initialFloatingMode: FloatingDisplayMode = 'compact'): void {
    this.currentStyle = initialStyle;
    this.currentFloatingMode = initialFloatingMode;
    this.tray = new Tray(makeTrayIcon(false));
    this.tray.setToolTip('说话 · Shuohua — AI 中文语音输入');
    this.tray.on('double-click', () => this.callbacks.onOpenWindow());
    this.rebuildMenu();
  }

  update(params: {
    isRecording?: boolean;
    style?: PolishStyle;
    floatingMode?: FloatingDisplayMode;
  }): void {
    if (params.isRecording !== undefined) {
      this.isRecording = params.isRecording;
      this.tray?.setImage(makeTrayIcon(this.isRecording));
      if (process.platform === 'darwin') {
        this.tray?.setTitle(this.isRecording ? ' 说话中' : '');
      }
    }
    if (params.style !== undefined) {
      this.currentStyle = params.style;
    }
    if (params.floatingMode !== undefined) {
      this.currentFloatingMode = params.floatingMode;
    }
    this.rebuildMenu();
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }

  private rebuildMenu(): void {
    if (!this.tray) return;

    const styles: Array<{ id: PolishStyle; label: string }> = [
      { id: 'raw', label: '原文直出（默认 · 不总结）' },
      { id: 'light', label: 'AI 轻度整理（去口癖 · 不总结）' },
    ];

    const floatingModes: Array<{ id: FloatingDisplayMode; label: string }> = [
      { id: 'minimal', label: '极简胶囊（无文字 · Typeless 风格）' },
      { id: 'compact', label: '紧凑字幕（最多两行）' },
      { id: 'full', label: '全文滚动（向下滚动看全文）' },
    ];

    const normalizedStyle: PolishStyle = this.currentStyle === 'raw' ? 'raw' : 'light';

    const menu = Menu.buildFromTemplate([
      {
        label: this.isRecording ? '停止说话并上屏' : '开始说话',
        click: () => this.callbacks.onToggleRecording(),
      },
      { type: 'separator' },
      {
        label: '输出模式',
        submenu: styles.map((s) => ({
          label: s.label,
          type: 'radio',
          checked: normalizedStyle === s.id,
          click: () => this.callbacks.onSelectStyle(s.id),
        })),
      },
      {
        label: '悬浮窗样式',
        submenu: floatingModes.map((m) => ({
          label: m.label,
          type: 'radio',
          checked: this.currentFloatingMode === m.id,
          click: () => this.callbacks.onSelectFloatingMode(m.id),
        })),
      },
      { type: 'separator' },
      {
        label: '打开设置与历史',
        click: () => this.callbacks.onOpenWindow(),
      },
      {
        label: '退出 Shuohua',
        click: () => this.callbacks.onQuit(),
      },
    ]);

    this.tray.setContextMenu(menu);
  }
}
