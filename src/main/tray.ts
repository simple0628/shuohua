import { Menu, Tray, nativeImage } from 'electron';
import type { PolishStyle } from '../shared/types';

function makeTrayIcon(recording: boolean): Electron.NativeImage {
  const fill = recording ? '#ef4444' : '#111827';
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18">
      <rect x="6.2" y="2.2" width="5.6" height="8.6" rx="2.8" fill="${fill}" />
      <path d="M4.2 8.8a4.8 4.8 0 0 0 9.6 0" fill="none" stroke="${fill}" stroke-width="1.6" stroke-linecap="round"/>
      <line x1="9" y1="13.6" x2="9" y2="16" stroke="${fill}" stroke-width="1.6" stroke-linecap="round"/>
      <line x1="6.6" y1="16" x2="11.4" y2="16" stroke="${fill}" stroke-width="1.5" stroke-linecap="round"/>
    </svg>
  `.trim();
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  const img = nativeImage.createFromDataURL(dataUrl);
  if (process.platform === 'darwin' && !recording) {
    img.setTemplateImage(true);
  }
  return img;
}

export interface TrayCallbacks {
  onToggleRecording: () => void;
  onSelectStyle: (style: PolishStyle) => void;
  onOpenWindow: () => void;
  onQuit: () => void;
}

export class TrayManager {
  private tray: Tray | null = null;
  private readonly callbacks: TrayCallbacks;
  private isRecording = false;
  private currentStyle: PolishStyle = 'light';

  constructor(callbacks: TrayCallbacks) {
    this.callbacks = callbacks;
  }

  create(initialStyle: PolishStyle): void {
    this.currentStyle = initialStyle;
    this.tray = new Tray(makeTrayIcon(false));
    this.tray.setToolTip('说话 · Shuohua — AI 中文语音输入');
    this.tray.on('double-click', () => this.callbacks.onOpenWindow());
    this.rebuildMenu();
  }

  update(params: { isRecording?: boolean; style?: PolishStyle }): void {
    if (params.isRecording !== undefined) {
      this.isRecording = params.isRecording;
      this.tray?.setImage(makeTrayIcon(this.isRecording));
    }
    if (params.style !== undefined) {
      this.currentStyle = params.style;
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
      { id: 'raw', label: '原文直出（不润色）' },
      { id: 'light', label: '轻度润色（去口癖）' },
      { id: 'prompt', label: '清晰结构（AI Prompt）' },
      { id: 'formal', label: '正式书面' },
    ];

    const menu = Menu.buildFromTemplate([
      {
        label: this.isRecording ? '停止说话并上屏' : '开始说话',
        click: () => this.callbacks.onToggleRecording(),
      },
      { type: 'separator' },
      {
        label: '润色风格',
        submenu: styles.map((s) => ({
          label: s.label,
          type: 'radio',
          checked: this.currentStyle === s.id,
          click: () => this.callbacks.onSelectStyle(s.id),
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
