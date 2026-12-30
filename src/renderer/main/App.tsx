import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type FloatingDisplayMode,
  type HistoryItem,
  type LogEntry,
  type LogLevel,
  type PolishStyle,
  type RuntimeStatus,
  type TriggerKey,
  type UsageSummary,
} from '../../shared/types';

type TabKey = 'engine' | 'polish' | 'hotkey' | 'history' | 'logs';
type LogFilter = 'all' | 'info' | 'warn';

const EMPTY_USAGE: UsageSummary = {
  today: {
    count: 0,
    billedSeconds: 0,
    asrCostCny: 0,
    polishCostCny: 0,
    totalCostCny: 0,
    promptTokens: 0,
    completionTokens: 0,
  },
  month: {
    count: 0,
    billedSeconds: 0,
    asrCostCny: 0,
    polishCostCny: 0,
    totalCostCny: 0,
    promptTokens: 0,
    completionTokens: 0,
  },
  total: {
    count: 0,
    billedSeconds: 0,
    asrCostCny: 0,
    polishCostCny: 0,
    totalCostCny: 0,
    promptTokens: 0,
    completionTokens: 0,
  },
};

const STYLE_CARDS: Array<{
  id: PolishStyle;
  title: string;
  tag: string;
  desc: string;
}> = [
  {
    id: 'raw',
    title: '原文直出',
    tag: '默认 · 0 额外延迟',
    desc: '不经过大模型总结或改写，直接将识别原文落字到光标处，忠实保留你说的每一句话。',
  },
  {
    id: 'light',
    title: 'AI 轻度整理',
    tag: '可选 · 严禁总结',
    desc: '仅去除「嗯/呃/那个」等口癖、修正错别字和标点，严禁概括或删减原意。',
  },
];

const TRIGGER_KEYS: Array<{ id: TriggerKey; label: string }> = [
  { id: 'ControlLeft', label: '左 Control (Mac) / 左 Ctrl (Win) · 默认' },
  { id: 'AltRight', label: '右 Option (Mac) / 右 Alt (Win)' },
  { id: 'MetaRight', label: '右 Command (Mac) / 右 Win' },
  { id: 'ControlRight', label: '右 Control / 右 Ctrl' },
  { id: 'F2', label: 'F2 键' },
  { id: 'F8', label: 'F8 键' },
];

const FLOATING_MODES: Array<{
  id: FloatingDisplayMode;
  title: string;
  tag: string;
  desc: string;
}> = [
  {
    id: 'minimal',
    title: '极简胶囊',
    tag: 'Typeless 风格',
    desc: '不显示任何转写文字，只保留紧凑的声波和状态胶囊，完全零打扰。',
  },
  {
    id: 'compact',
    title: '紧凑两行',
    tag: '默认',
    desc: '底部小巧卡片最多显示最新两行字幕，兼顾实时反馈与清爽视野。',
  },
  {
    id: 'full',
    title: '全文滚动',
    tag: '长口述推荐',
    desc: '展开式面板随说话自动向下滚动显示完整全文，也可用滚轮上下回看。',
  },
];

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatLogTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function formatLogEntryLine(entry: LogEntry): string {
  const tail = entry.data ? ` | ${entry.data}` : '';
  return `[${formatTime(entry.ts)}.${String(new Date(entry.ts).getMilliseconds()).padStart(3, '0')}] [${entry.level.toUpperCase()}] [${entry.scope}] ${entry.message}${tail}`;
}

function matchesLogFilter(level: LogLevel, filter: LogFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'info') return level !== 'debug';
  return level === 'warn' || level === 'error';
}

function formatCny(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '¥0.0000';
  if (amount >= 1) return `¥${amount.toFixed(2)}`;
  if (amount >= 0.01) return `¥${amount.toFixed(3)}`;
  return `¥${amount.toFixed(4)}`;
}

function formatDurationSeconds(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem > 0 ? `${m} 分 ${rem} 秒` : `${m} 分钟`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `${h} 小时 ${remM} 分`;
}

function NavIcon({ tab }: { tab: TabKey }): React.JSX.Element {
  switch (tab) {
    case 'engine':
      return (
        <svg viewBox="0 0 20 20" fill="none" className="nav-svg">
          <path
            d="M3 10h2.5l1.5-5 3 10 2-6 1.5 1H17"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'polish':
      return (
        <svg viewBox="0 0 20 20" fill="none" className="nav-svg">
          <path
            d="M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6L10 3z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'hotkey':
      return (
        <svg viewBox="0 0 20 20" fill="none" className="nav-svg">
          <rect
            x="2.5"
            y="4.5"
            width="15"
            height="11"
            rx="2.5"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M6 8.5h1.5M9.25 8.5h1.5M12.5 8.5H14M6.5 12h7"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'history':
      return (
        <svg viewBox="0 0 20 20" fill="none" className="nav-svg">
          <circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M10 6.2V10l2.6 1.8"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'logs':
      return (
        <svg viewBox="0 0 20 20" fill="none" className="nav-svg">
          <rect
            x="2.5"
            y="3.5"
            width="15"
            height="13"
            rx="2.5"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M6 8l2.5 2L6 12M10.5 12H14"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

export function MainApp(): React.JSX.Element {
  const [tab, setTab] = useState<TabKey>('engine');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [glossaryText, setGlossaryText] = useState('');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [usage, setUsage] = useState<UsageSummary>(EMPTY_USAGE);
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showPricingEditor, setShowPricingEditor] = useState(false);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  // Quick polish tester state
  const [testInput, setTestInput] = useState(
    '呃就是那个，帮我把登录页面的按钮颜色改一下，不对，改成深蓝色，然后明天下午三点之前发测试版。',
  );
  const [testOutput, setTestOutput] = useState('');
  const [testMeta, setTestMeta] = useState('');
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    void (async () => {
      const [s, h, u, st, initialLogs] = await Promise.all([
        window.shuohua.getSettings(),
        window.shuohua.listHistory(),
        window.shuohua.getUsageSummary(),
        window.shuohua.getStatus(),
        window.shuohua.listLogs(),
      ]);
      setSettings(s);
      setGlossaryText(s.glossary.join('\n'));
      setHistory(h);
      setUsage(u);
      setStatus(st);
      setLogs(initialLogs);
    })();

    const offHistory = window.shuohua.onHistoryUpdated(setHistory);
    const offUsage = window.shuohua.onUsageUpdated(setUsage);
    const offSettings = window.shuohua.onSettingsUpdated((next) => {
      setSettings(next);
      setGlossaryText(next.glossary.join('\n'));
    });
    const offStatus = window.shuohua.onStatusUpdated(setStatus);
    const offLog = window.shuohua.onLogEntry((entry) => {
      setLogs((prev) => {
        const next = [...prev, entry];
        return next.length > 800 ? next.slice(next.length - 800) : next;
      });
    });
    return () => {
      offHistory();
      offUsage();
      offSettings();
      offStatus();
      offLog();
    };
  }, []);

  useEffect(() => {
    if (tab === 'logs') {
      logEndRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [logs, tab]);

  const handleSave = async (nextSettings: AppSettings = settings) => {
    const glossary = glossaryText
      .split(/\r?\n/)
      .map((w) => w.trim())
      .filter(Boolean);
    const payload: AppSettings = { ...nextSettings, glossary };
    const persisted = await window.shuohua.saveSettings(payload);
    setSettings(persisted);
    setSavedNotice('设置已保存并立即生效');
    setTimeout(() => setSavedNotice(''), 2000);
  };

  const handleTestPolish = async () => {
    setTesting(true);
    setTestMeta('');
    try {
      await handleSave();
      const res = await window.shuohua.testPolish(testInput);
      setTestOutput(res.text);
      setTestMeta(`耗时 ${res.polishMs} ms`);
    } catch (err) {
      setTestOutput('');
      setTestMeta(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    await window.shuohua.copyToClipboard(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleToggleDemoRecord = async () => {
    if (status?.isRecording) {
      await window.shuohua.stopSession();
    } else {
      await window.shuohua.startSession();
    }
  };

  const handleCopyAllLogs = async () => {
    const text = logs.map(formatLogEntryLine).join('\n');
    await window.shuohua.copyToClipboard(text);
    setCopiedLogs(true);
    setTimeout(() => setCopiedLogs(false), 1800);
  };

  const handleClearLogs = async () => {
    const next = await window.shuohua.clearLogs();
    setLogs(next);
  };

  const handleRefreshStatus = async () => {
    const next = await window.shuohua.refreshStatus();
    setStatus(next);
  };

  const handleResetUsage = async () => {
    const next = await window.shuohua.resetUsage();
    setUsage(next);
  };

  const errorLogCount = logs.filter((l) => l.level === 'error').length;
  const visibleLogs = logs.filter((l) => matchesLogFilter(l.level, logFilter));
  const isRawMode = settings.polish.style === 'raw' || !settings.polish.enabled;

  return (
    <div className="app-layout">
      <div className="ambient-glow" aria-hidden="true" />

      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo" aria-hidden="true">
            <span className="brand-wave w1" />
            <span className="brand-wave w2" />
            <span className="brand-wave w3" />
          </div>
          <div>
            <div className="brand-name">
              Shuohua <span className="brand-ver">说话</span>
            </div>
            <div className="brand-sub">AI 实时语音输入台</div>
          </div>
        </div>

        <nav className="nav">
          <button
            className={`nav-item ${tab === 'engine' ? 'active' : ''}`}
            onClick={() => setTab('engine')}
          >
            <span className="nav-label">
              <NavIcon tab="engine" />
              语音引擎
            </span>
          </button>

          <button
            className={`nav-item ${tab === 'polish' ? 'active' : ''}`}
            onClick={() => setTab('polish')}
          >
            <span className="nav-label">
              <NavIcon tab="polish" />
              输出模式与词典
            </span>
            <span className="nav-chip">{isRawMode ? '原文' : 'AI'}</span>
          </button>

          <button
            className={`nav-item ${tab === 'hotkey' ? 'active' : ''}`}
            onClick={() => setTab('hotkey')}
          >
            <span className="nav-label">
              <NavIcon tab="hotkey" />
              快捷键与悬浮窗
            </span>
          </button>

          <button
            className={`nav-item ${tab === 'history' ? 'active' : ''}`}
            onClick={() => setTab('history')}
          >
            <span className="nav-label">
              <NavIcon tab="history" />
              历史与花费
            </span>
            {history.length > 0 && <span className="nav-count">{history.length}</span>}
          </button>

          <button
            className={`nav-item ${tab === 'logs' ? 'active' : ''}`}
            onClick={() => setTab('logs')}
          >
            <span className="nav-label">
              <NavIcon tab="logs" />
              运行日志
            </span>
            {errorLogCount > 0 ? (
              <span className="nav-count nav-count-error">{errorLogCount}</span>
            ) : (
              logs.length > 0 && <span className="nav-count">{logs.length}</span>
            )}
          </button>
        </nav>

        <div className="sidebar-footer">
          <button
            className="cost-mini-card"
            onClick={() => setTab('history')}
            title="点击查看完整费用统计与历史"
          >
            <div className="cost-mini-row">
              <span className="cost-mini-label">今日估算</span>
              <span className="cost-mini-val">{formatCny(usage.today.totalCostCny)}</span>
            </div>
            <div className="cost-mini-sub">
              <span>{formatDurationSeconds(usage.today.billedSeconds)}</span>
              <span>累计 {formatCny(usage.total.totalCostCny)}</span>
            </div>
          </button>

          <button
            className={`record-btn ${status?.isRecording ? 'recording' : ''}`}
            onClick={() => void handleToggleDemoRecord()}
          >
            <span className={`rec-dot ${status?.isRecording ? 'live' : ''}`} />
            {status?.isRecording ? '停止并上屏' : '点击试说一句'}
          </button>

          <div className="runtime-pill">
            <span
              className={`status-led ${
                status?.hotkeyBackend === 'uiohook' ? 'led-ok' : 'led-warn'
              }`}
            />
            {status?.hotkeyBackend === 'uiohook'
              ? settings.hotkey.mode === 'toggle'
                ? '单击切换 · 就绪'
                : '按住说话 · 就绪'
              : status?.hotkeyBackend === 'globalShortcut'
                ? '组合键兜底'
                : '热键未激活'}
          </div>
        </div>
      </aside>

      <main className="content">
        <div className="titlebar-drag" aria-hidden="true" />

        {status?.platform === 'darwin' &&
          (!status.accessibilityGranted || status.microphoneStatus !== 'granted') && (
            <div className="perm-banner">
              <div>
                <strong>macOS 权限提醒：</strong>
                {!status.accessibilityGranted && '需要「辅助功能」权限以监听全局快捷键与自动粘贴；'}
                {status.microphoneStatus !== 'granted' && '需要「麦克风」权限进行录音。'}
              </div>
              <div className="perm-actions">
                {status.microphoneStatus !== 'granted' && (
                  <button
                    className="btn-secondary"
                    onClick={() => void window.shuohua.requestMicrophonePermission()}
                  >
                    申请麦克风
                  </button>
                )}
                {!status.accessibilityGranted && (
                  <button
                    className="btn-secondary"
                    onClick={() => void window.shuohua.openAccessibilitySettings()}
                  >
                    打开辅助功能设置
                  </button>
                )}
              </div>
            </div>
          )}

        {tab === 'engine' && (
          <section className="panel">
            <div className="panel-head">
              <h2>语音识别引擎</h2>
              <p className="hint">
                直连阿里云百炼实时 ASR 或通义听悟开放平台，低延迟流式识别，自动记录官方计费秒数。
              </p>
            </div>

            <div className="provider-switch">
              <button
                className={`provider-card ${settings.provider === 'bailian' ? 'selected' : ''}`}
                onClick={() => setSettings({ ...settings, provider: 'bailian' })}
              >
                <div className="card-top">
                  <div className="provider-title">阿里云百炼实时 ASR</div>
                  <span className="pill-tag accent">推荐</span>
                </div>
                <div className="provider-desc">
                  支持 fun-asr-realtime（约 ¥0.00022/秒）与 paraformer-realtime-v2，一把 API Key 即可运行。
                </div>
              </button>

              <button
                className={`provider-card ${settings.provider === 'tingwu' ? 'selected' : ''}`}
                onClick={() => setSettings({ ...settings, provider: 'tingwu' })}
              >
                <div className="card-top">
                  <div className="provider-title">通义听悟开放平台</div>
                  <span className="pill-tag">¥0.60/小时</span>
                </div>
                <div className="provider-desc">
                  直连阿里云通义听悟 CreateTask 实时转写 WebSocket，使用 RAM AccessKey + AppKey 鉴权。
                </div>
              </button>
            </div>

            <div className="glass-box">
              {settings.provider === 'bailian' ? (
                <div className="form-grid">
                  <label className="field">
                    <span>百炼 API Key（DASHSCOPE_API_KEY）</span>
                    <input
                      type="password"
                      placeholder="sk-xxxxxxxxxxxxxxxx"
                      value={settings.bailian.apiKey}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          bailian: { ...settings.bailian, apiKey: e.target.value },
                        })
                      }
                    />
                  </label>

                  <div className="form-row">
                    <label className="field">
                      <span>实时识别模型</span>
                      <select
                        value={settings.bailian.model}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            bailian: {
                              ...settings.bailian,
                              model: e.target.value as AppSettings['bailian']['model'],
                            },
                          })
                        }
                      >
                        <option value="fun-asr-realtime">
                          fun-asr-realtime（推荐 · ¥0.00022/秒）
                        </option>
                        <option value="paraformer-realtime-v2">
                          paraformer-realtime-v2（经典 · ¥0.00024/秒）
                        </option>
                      </select>
                    </label>

                    <label className="field">
                      <span>热词表 ID（可选）</span>
                      <input
                        type="text"
                        placeholder="留空即可"
                        value={settings.bailian.vocabularyId}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            bailian: { ...settings.bailian, vocabularyId: e.target.value },
                          })
                        }
                      />
                    </label>
                  </div>

                  <label className="field">
                    <span>WebSocket 接入地址</span>
                    <input
                      type="text"
                      placeholder="wss://dashscope.aliyuncs.com/api-ws/v1/inference/"
                      value={settings.bailian.endpoint}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          bailian: { ...settings.bailian, endpoint: e.target.value },
                        })
                      }
                    />
                  </label>
                </div>
              ) : (
                <div className="form-grid">
                  <div className="form-row">
                    <label className="field">
                      <span>阿里云 AccessKey ID</span>
                      <input
                        type="text"
                        placeholder="LTAI5t..."
                        value={settings.tingwu.accessKeyId}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            tingwu: { ...settings.tingwu, accessKeyId: e.target.value },
                          })
                        }
                      />
                    </label>

                    <label className="field">
                      <span>阿里云 AccessKey Secret</span>
                      <input
                        type="password"
                        placeholder="填写 RAM AccessKey Secret"
                        value={settings.tingwu.accessKeySecret}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            tingwu: { ...settings.tingwu, accessKeySecret: e.target.value },
                          })
                        }
                      />
                    </label>
                  </div>

                  <label className="field">
                    <span>通义听悟 AppKey</span>
                    <input
                      type="text"
                      placeholder="在通义听悟控制台创建项目后获取"
                      value={settings.tingwu.appKey}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          tingwu: { ...settings.tingwu, appKey: e.target.value },
                        })
                      }
                    />
                  </label>

                  <div className="form-row">
                    <label className="field">
                      <span>服务地域</span>
                      <input
                        type="text"
                        value={settings.tingwu.region}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            tingwu: { ...settings.tingwu, region: e.target.value },
                          })
                        }
                      />
                    </label>
                    <label className="field">
                      <span>识别语种</span>
                      <select
                        value={settings.tingwu.sourceLanguage}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            tingwu: {
                              ...settings.tingwu,
                              sourceLanguage: e.target.value as 'cn' | 'en' | 'yue',
                            },
                          })
                        }
                      >
                        <option value="cn">中文（含中英混合）</option>
                        <option value="en">英文</option>
                        <option value="yue">粤语</option>
                      </select>
                    </label>
                  </div>
                </div>
              )}
            </div>

            <div className="save-bar">
              <button className="btn-primary" onClick={() => void handleSave()}>
                保存配置
              </button>
              {savedNotice && <span className="saved-tip">{savedNotice}</span>}
            </div>
          </section>
        )}

        {tab === 'polish' && (
          <section className="panel">
            <div className="panel-head">
              <h2>输出模式与词典</h2>
              <p className="hint">
                默认「原文直出」不做任何 AI 总结，原封不动写进输入框；需要去口癖时再切到「AI 轻度整理」。
              </p>
            </div>

            <div className="style-grid">
              {STYLE_CARDS.map((card) => {
                const isSelected =
                  card.id === 'raw' ? isRawMode : !isRawMode;
                return (
                  <button
                    key={card.id}
                    className={`style-card ${isSelected ? 'selected' : ''}`}
                    onClick={() =>
                      setSettings({
                        ...settings,
                        polish: {
                          ...settings.polish,
                          style: card.id,
                          enabled: card.id !== 'raw',
                        },
                      })
                    }
                  >
                    <div className="card-top">
                      <div className="style-title">{card.title}</div>
                      <span className={`pill-tag ${card.id === 'raw' ? 'accent' : ''}`}>
                        {card.tag}
                      </span>
                    </div>
                    <div className="style-desc">{card.desc}</div>
                  </button>
                );
              })}
            </div>

            <div className="glass-box">
              <div className="form-grid">
                <div className="form-row">
                  <label className="field">
                    <span>整理模型（仅在 AI 轻度整理模式生效）</span>
                    <input
                      type="text"
                      value={settings.polish.model}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          polish: { ...settings.polish, model: e.target.value },
                        })
                      }
                      placeholder="qwen-flash"
                    />
                  </label>

                  <label className="field">
                    <span>整理 API Key（留空自动复用百炼 Key）</span>
                    <input
                      type="password"
                      value={settings.polish.apiKey}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          polish: { ...settings.polish, apiKey: e.target.value },
                        })
                      }
                      placeholder="留空自动复用百炼 Key"
                    />
                  </label>
                </div>

                <label className="field">
                  <span>接口 Base URL</span>
                  <input
                    type="text"
                    value={settings.polish.baseUrl}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        polish: { ...settings.polish, baseUrl: e.target.value },
                      })
                    }
                  />
                </label>

                <label className="field">
                  <span>个人专有名词词典（每行一个词，辅助 AI 轻度整理纠正同音词）</span>
                  <textarea
                    rows={3}
                    placeholder={'Shuohua\n通义听悟\nTypeScript\nCursor'}
                    value={glossaryText}
                    onChange={(e) => setGlossaryText(e.target.value)}
                  />
                </label>
              </div>
            </div>

            {!isRawMode && (
              <div className="test-box">
                <div className="test-header">
                  <span>试测 AI 轻度整理效果</span>
                  {testMeta && <span className="test-meta">{testMeta}</span>}
                </div>
                <textarea
                  rows={2}
                  value={testInput}
                  onChange={(e) => setTestInput(e.target.value)}
                />
                <div className="test-actions">
                  <button
                    className="btn-secondary"
                    disabled={testing}
                    onClick={() => void handleTestPolish()}
                  >
                    {testing ? '整理中…' : '运行测试'}
                  </button>
                </div>
                {testOutput && <div className="test-result">{testOutput}</div>}
              </div>
            )}

            <div className="save-bar">
              <button className="btn-primary" onClick={() => void handleSave()}>
                保存配置
              </button>
              {savedNotice && <span className="saved-tip">{savedNotice}</span>}
            </div>
          </section>
        )}

        {tab === 'hotkey' && (
          <section className="panel">
            <div className="panel-head">
              <h2>快捷键与悬浮窗</h2>
              <p className="hint">
                默认按一下开始监听说话、再按一下停止并写入光标处；支持三种悬浮窗文字显示形式，也可在顶部状态栏随时切换。
              </p>
            </div>

            <div className="section-head-row">
              <span className="section-kicker">悬浮窗显示形式</span>
              <button
                className="btn-secondary"
                onClick={() => void window.shuohua.previewFloating(settings.floatingMode)}
              >
                预览当前悬浮窗效果
              </button>
            </div>

            <div className="floating-mode-grid">
              {FLOATING_MODES.map((m) => (
                <button
                  key={m.id}
                  className={`floating-mode-card ${
                    settings.floatingMode === m.id ? 'selected' : ''
                  }`}
                  onClick={() => {
                    const next = { ...settings, floatingMode: m.id };
                    setSettings(next);
                    void handleSave(next);
                    void window.shuohua.previewFloating(m.id);
                  }}
                >
                  <div className={`mini-wireframe wf-${m.id}`} aria-hidden="true">
                    {m.id === 'minimal' && (
                      <div className="wf-pill">
                        <span className="wf-dot" />
                        <span className="wf-bars">
                          <i />
                          <i />
                          <i />
                          <i />
                        </span>
                      </div>
                    )}
                    {m.id === 'compact' && (
                      <div className="wf-box">
                        <div className="wf-box-head">
                          <span className="wf-dot" />
                          <span className="wf-bar-sm" />
                        </div>
                        <span className="wf-line l1" />
                        <span className="wf-line l2" />
                      </div>
                    )}
                    {m.id === 'full' && (
                      <div className="wf-box wf-box-tall">
                        <div className="wf-box-head">
                          <span className="wf-dot" />
                          <span className="wf-bar-sm" />
                        </div>
                        <span className="wf-line l1" />
                        <span className="wf-line l1" />
                        <span className="wf-line l1" />
                        <span className="wf-line l2" />
                      </div>
                    )}
                  </div>
                  <div className="card-top">
                    <div className="style-title">{m.title}</div>
                    <span className="pill-tag">{m.tag}</span>
                  </div>
                  <div className="style-desc">{m.desc}</div>
                </button>
              ))}
            </div>

            <div className="glass-box">
              <div className="form-grid">
                <div className="form-row">
                  <label className="field">
                    <span>触发方式</span>
                    <select
                      value={settings.hotkey.mode}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          hotkey: {
                            ...settings.hotkey,
                            mode: e.target.value as 'hold' | 'toggle',
                          },
                        })
                      }
                    >
                      <option value="toggle">按一下开始说话，再按一下停止上屏（默认）</option>
                      <option value="hold">按住说话，松开停止并上屏</option>
                    </select>
                  </label>

                  <label className="field">
                    <span>主触发键</span>
                    <select
                      value={settings.hotkey.triggerKey}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          hotkey: {
                            ...settings.hotkey,
                            triggerKey: e.target.value as TriggerKey,
                          },
                        })
                      }
                    >
                      {TRIGGER_KEYS.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="field">
                  <span>备用组合快捷键（单击切换）</span>
                  <input
                    type="text"
                    value={settings.hotkey.fallbackShortcut}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        hotkey: {
                          ...settings.hotkey,
                          fallbackShortcut: e.target.value,
                        },
                      })
                    }
                  />
                </label>

                <div className="toggle-list">
                  <label className="toggle-row">
                    <div>
                      <div className="toggle-title">识别完成后自动粘贴到当前光标处</div>
                      <div className="toggle-desc">关闭后仅将文本复制到剪贴板，由你手动 Cmd+V</div>
                    </div>
                    <input
                      type="checkbox"
                      className="switch-input"
                      checked={settings.insertion.autoPaste}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          insertion: {
                            ...settings.insertion,
                            autoPaste: e.target.checked,
                          },
                        })
                      }
                    />
                  </label>

                  <label className="toggle-row">
                    <div>
                      <div className="toggle-title">上屏后无痕还原原剪贴板</div>
                      <div className="toggle-desc">粘贴完成 360ms 后自动恢复你之前复制的内容</div>
                    </div>
                    <input
                      type="checkbox"
                      className="switch-input"
                      checked={settings.insertion.restoreClipboard}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          insertion: {
                            ...settings.insertion,
                            restoreClipboard: e.target.checked,
                          },
                        })
                      }
                    />
                  </label>
                </div>
              </div>
            </div>

            {status?.hotkeyError && <div className="warn-note">{status.hotkeyError}</div>}

            <div className="save-bar">
              <button className="btn-primary" onClick={() => void handleSave()}>
                保存并重新注册快捷键
              </button>
              {savedNotice && <span className="saved-tip">{savedNotice}</span>}
            </div>
          </section>
        )}

        {tab === 'history' && (
          <section className="panel">
            <div className="history-header">
              <div>
                <h2>历史记录与花费估算</h2>
                <p className="hint">
                  依据阿里云接口返回的真实计费秒数与 Token 估算，数据仅存本地；若有免费额度则实际扣款 ¥0。
                </p>
              </div>
              <div className="header-actions">
                <button
                  className="btn-secondary"
                  onClick={() => setShowPricingEditor((v) => !v)}
                >
                  {showPricingEditor ? '收起单价设置' : '调整计费单价'}
                </button>
                {history.length > 0 && (
                  <button
                    className="btn-secondary"
                    onClick={() => void window.shuohua.clearHistory()}
                  >
                    清空历史
                  </button>
                )}
              </div>
            </div>

            <div className="kpi-grid">
              <div className="kpi-card kpi-highlight">
                <span className="kpi-label">今日预估花费</span>
                <div className="kpi-value">{formatCny(usage.today.totalCostCny)}</div>
                <div className="kpi-meta">
                  {usage.today.count} 次 · {formatDurationSeconds(usage.today.billedSeconds)}
                </div>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">本月预估花费</span>
                <div className="kpi-value">{formatCny(usage.month.totalCostCny)}</div>
                <div className="kpi-meta">
                  {usage.month.count} 次 · {formatDurationSeconds(usage.month.billedSeconds)}
                </div>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">累计预估花费</span>
                <div className="kpi-value">{formatCny(usage.total.totalCostCny)}</div>
                <div className="kpi-meta">
                  {usage.total.count} 次 · {formatDurationSeconds(usage.total.billedSeconds)}
                </div>
              </div>
            </div>

            {showPricingEditor && (
              <div className="glass-box pricing-box">
                <div className="pricing-head">
                  <span>自定义参考单价（人民币 ¥）</span>
                  <button
                    className="link-btn danger"
                    onClick={() => void handleResetUsage()}
                  >
                    清零费用统计
                  </button>
                </div>
                <div className="pricing-grid">
                  <label className="field">
                    <span>fun-asr-realtime（元/秒）</span>
                    <input
                      type="number"
                      step="0.00001"
                      value={settings.pricing.bailianFunAsrPerSec}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          pricing: {
                            ...settings.pricing,
                            bailianFunAsrPerSec: Number(e.target.value) || 0,
                          },
                        })
                      }
                    />
                  </label>
                  <label className="field">
                    <span>paraformer-v2（元/秒）</span>
                    <input
                      type="number"
                      step="0.00001"
                      value={settings.pricing.bailianParaformerPerSec}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          pricing: {
                            ...settings.pricing,
                            bailianParaformerPerSec: Number(e.target.value) || 0,
                          },
                        })
                      }
                    />
                  </label>
                  <label className="field">
                    <span>通义听悟实时（元/秒）</span>
                    <input
                      type="number"
                      step="0.00001"
                      value={settings.pricing.tingwuPerSec}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          pricing: {
                            ...settings.pricing,
                            tingwuPerSec: Number(e.target.value) || 0,
                          },
                        })
                      }
                    />
                  </label>
                  <label className="field">
                    <span>润色输入（元/百万 Token）</span>
                    <input
                      type="number"
                      step="0.05"
                      value={settings.pricing.polishInputPerMillion}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          pricing: {
                            ...settings.pricing,
                            polishInputPerMillion: Number(e.target.value) || 0,
                          },
                        })
                      }
                    />
                  </label>
                  <label className="field">
                    <span>润色输出（元/百万 Token）</span>
                    <input
                      type="number"
                      step="0.05"
                      value={settings.pricing.polishOutputPerMillion}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          pricing: {
                            ...settings.pricing,
                            polishOutputPerMillion: Number(e.target.value) || 0,
                          },
                        })
                      }
                    />
                  </label>
                </div>
                <div className="save-bar" style={{ marginTop: 12 }}>
                  <button className="btn-primary" onClick={() => void handleSave()}>
                    保存单价
                  </button>
                  {savedNotice && <span className="saved-tip">{savedNotice}</span>}
                </div>
              </div>
            )}

            {history.length === 0 ? (
              <div className="empty-state">
                还没有听写记录。按一下左 Control 开始说一句话，再按一下即可上屏并看到本次花费。
              </div>
            ) : (
              <div className="history-list">
                {history.map((item) => {
                  const sec =
                    item.billedSeconds ?? Math.max(1, Math.ceil(item.durationMs / 1000));
                  const cost =
                    item.totalCostCny ??
                    sec *
                      (item.provider === 'tingwu'
                        ? settings.pricing.tingwuPerSec
                        : settings.pricing.bailianFunAsrPerSec);
                  return (
                    <div key={item.id} className="history-card">
                      <div className="history-meta">
                        <div className="history-badges">
                          <span className="history-time">{formatTime(item.createdAt)}</span>
                          <span className="pill-tag">
                            {item.provider === 'tingwu' ? '通义听悟' : item.model || '百炼'}
                          </span>
                          <span className="pill-tag cost-tag">
                            计费 {sec}s · {formatCny(cost)}
                          </span>
                          {item.polishMs > 0 && (
                            <span className="pill-tag">整理 {item.polishMs}ms</span>
                          )}
                        </div>
                        <div className="history-actions">
                          <button
                            className="link-btn"
                            onClick={() => void handleCopy(item.id, item.finalText)}
                          >
                            {copiedId === item.id ? '已复制' : '复制'}
                          </button>
                          <button
                            className="link-btn danger"
                            onClick={() => void window.shuohua.deleteHistory(item.id)}
                          >
                            删除
                          </button>
                        </div>
                      </div>
                      <div className="history-final">{item.finalText}</div>
                      {item.rawText !== item.finalText && (
                        <div className="history-raw">识别原文：{item.rawText}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {tab === 'logs' && (
          <section className="panel logs-panel">
            <div className="panel-head">
              <h2>运行日志与快捷键诊断</h2>
              <p className="hint">
                实时记录权限、按键监听、推流、计费与上屏全链路，同步落盘到{' '}
                <code>{status?.logFilePath || 'logs/shuohua.log'}</code>
              </p>
            </div>

            <div className="diag-grid">
              <div className="diag-card">
                <span className="diag-label">辅助功能权限</span>
                <strong className={status?.accessibilityGranted ? 'ok-text' : 'err-text'}>
                  {status?.accessibilityGranted ? '已授权' : '未授权'}
                </strong>
              </div>
              <div className="diag-card">
                <span className="diag-label">麦克风权限</span>
                <strong
                  className={status?.microphoneStatus === 'granted' ? 'ok-text' : 'warn-text'}
                >
                  {status?.microphoneStatus ?? 'unknown'}
                </strong>
              </div>
              <div className="diag-card">
                <span className="diag-label">热键引擎</span>
                <strong
                  className={status?.hotkeyBackend === 'uiohook' ? 'ok-text' : 'warn-text'}
                >
                  {status?.hotkeyBackend ?? 'none'}
                </strong>
              </div>
              <div className="diag-card">
                <span className="diag-label">当前触发键</span>
                <strong>
                  {settings.hotkey.triggerKey} ({settings.hotkey.mode})
                </strong>
              </div>
            </div>

            {status?.hotkeyError && (
              <div className="warn-note" style={{ marginTop: 0, marginBottom: 12 }}>
                {status.hotkeyError}
              </div>
            )}

            <div className="log-toolbar">
              <button className="btn-primary" onClick={() => void handleRefreshStatus()}>
                刷新权限并重连热键
              </button>
              <button className="btn-secondary" onClick={() => void handleCopyAllLogs()}>
                {copiedLogs ? '已复制全部日志' : '复制全部日志'}
              </button>
              <button
                className="btn-secondary"
                onClick={() => void window.shuohua.openLogsDir()}
              >
                在访达中打开日志
              </button>
              <button className="btn-secondary" onClick={() => void handleClearLogs()}>
                清空日志
              </button>
              <select
                className="log-filter"
                value={logFilter}
                onChange={(e) => setLogFilter(e.target.value as LogFilter)}
              >
                <option value="all">全部级别</option>
                <option value="info">INFO 以上</option>
                <option value="warn">仅 WARN / ERROR</option>
              </select>
            </div>

            <div className="log-console">
              {visibleLogs.length === 0 ? (
                <div className="log-empty">暂无匹配的日志条目</div>
              ) : (
                visibleLogs.map((entry) => (
                  <div key={entry.id} className={`log-line log-${entry.level}`}>
                    <span className="log-ts">{formatLogTime(entry.ts)}</span>
                    <span className={`log-lvl lvl-${entry.level}`}>
                      {entry.level.toUpperCase()}
                    </span>
                    <span className="log-scope">[{entry.scope}]</span>
                    <span className="log-msg">
                      {entry.message}
                      {entry.data ? `  ${entry.data}` : ''}
                    </span>
                  </div>
                ))
              )}
              <div ref={logEndRef} />
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
