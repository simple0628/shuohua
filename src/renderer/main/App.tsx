import React, { useEffect, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type HistoryItem,
  type PolishStyle,
  type RuntimeStatus,
  type TriggerKey,
} from '../../shared/types';

type TabKey = 'engine' | 'polish' | 'hotkey' | 'history';

const STYLE_CARDS: Array<{ id: PolishStyle; title: string; desc: string }> = [
  { id: 'raw', title: '原文直出', desc: '跳过大模型润色，最快速度直接输出语音识别原文' },
  { id: 'light', title: '轻度润色', desc: '去除嗯/呃口癖、修正中途改口与标点，保留自然口吻' },
  { id: 'prompt', title: '清晰 Prompt', desc: '把大段口述整理成结构分明、可直接发给 AI 的指令' },
  { id: 'formal', title: '正式书面', desc: '适合邮件、文档与汇报，专业简洁有条理' },
];

const TRIGGER_KEYS: Array<{ id: TriggerKey; label: string }> = [
  { id: 'AltRight', label: '右 Option (Mac) / 右 Alt (Win)' },
  { id: 'MetaRight', label: '右 Command (Mac) / 右 Win' },
  { id: 'ControlRight', label: '右 Control' },
  { id: 'F2', label: 'F2 键' },
  { id: 'F8', label: 'F8 键' },
];

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function MainApp(): React.JSX.Element {
  const [tab, setTab] = useState<TabKey>('engine');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [glossaryText, setGlossaryText] = useState('');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [savedNotice, setSavedNotice] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Quick polish tester state
  const [testInput, setTestInput] = useState(
    '呃就是那个，帮我把登录页面的按钮颜色改一下，不对，改成深蓝色，然后明天下午三点之前发测试版。',
  );
  const [testOutput, setTestOutput] = useState('');
  const [testMeta, setTestMeta] = useState('');
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    void (async () => {
      const [s, h, st] = await Promise.all([
        window.shuohua.getSettings(),
        window.shuohua.listHistory(),
        window.shuohua.getStatus(),
      ]);
      setSettings(s);
      setGlossaryText(s.glossary.join('\n'));
      setHistory(h);
      setStatus(st);
    })();

    const offHistory = window.shuohua.onHistoryUpdated(setHistory);
    const offStatus = window.shuohua.onStatusUpdated(setStatus);
    return () => {
      offHistory();
      offStatus();
    };
  }, []);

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

  return (
    <div className="app-layout">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo">说</div>
          <div>
            <div className="brand-name">Shuohua</div>
            <div className="brand-sub">说话 · 中文 AI 语音输入</div>
          </div>
        </div>

        <nav className="nav">
          <button
            className={`nav-item ${tab === 'engine' ? 'active' : ''}`}
            onClick={() => setTab('engine')}
          >
            语音引擎
          </button>
          <button
            className={`nav-item ${tab === 'polish' ? 'active' : ''}`}
            onClick={() => setTab('polish')}
          >
            AI 润色与词典
          </button>
          <button
            className={`nav-item ${tab === 'hotkey' ? 'active' : ''}`}
            onClick={() => setTab('hotkey')}
          >
            快捷键与上屏
          </button>
          <button
            className={`nav-item ${tab === 'history' ? 'active' : ''}`}
            onClick={() => setTab('history')}
          >
            历史记录
            {history.length > 0 && <span className="nav-count">{history.length}</span>}
          </button>
        </nav>

        <div className="sidebar-footer">
          <button
            className={`record-btn ${status?.isRecording ? 'recording' : ''}`}
            onClick={() => void handleToggleDemoRecord()}
          >
            {status?.isRecording ? '停止录音并上屏' : '点击试说一句'}
          </button>
          <div className="runtime-pill">
            热键模式：
            {status?.hotkeyBackend === 'uiohook'
              ? settings.hotkey.mode === 'hold'
                ? '按住说话'
                : '单击切换'
              : status?.hotkeyBackend === 'globalShortcut'
                ? '组合键兜底'
                : '未激活'}
          </div>
        </div>
      </aside>

      <main className="content">
        {status?.platform === 'darwin' &&
          (!status.accessibilityGranted || status.microphoneStatus !== 'granted') && (
            <div className="perm-banner">
              <div>
                <strong>macOS 权限提醒：</strong>
                {!status.accessibilityGranted && '需要「辅助功能」权限以支持按住快捷键与自动粘贴；'}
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
            <h2>语音识别引擎</h2>
            <p className="hint">
              支持阿里云百炼（与通义听悟同源引擎，一把 Key 最省事）与通义听悟开放平台官方实时 API。
            </p>

            <div className="provider-switch">
              <button
                className={`provider-card ${settings.provider === 'bailian' ? 'selected' : ''}`}
                onClick={() => setSettings({ ...settings, provider: 'bailian' })}
              >
                <div className="provider-title">阿里云百炼实时 ASR（推荐）</div>
                <div className="provider-desc">
                  使用 `fun-asr-realtime` / `paraformer-realtime-v2`，只需一把 DASHSCOPE API Key，松手秒出字，并可复用同一把 Key 调用千问润色。
                </div>
              </button>

              <button
                className={`provider-card ${settings.provider === 'tingwu' ? 'selected' : ''}`}
                onClick={() => setSettings({ ...settings, provider: 'tingwu' })}
              >
                <div className="provider-title">通义听悟开放平台实时 API</div>
                <div className="provider-desc">
                  直连阿里云通义听悟 `CreateTask` 实时转写 WebSocket，使用 RAM AccessKey + AppKey 鉴权。
                </div>
              </button>
            </div>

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
                    <option value="fun-asr-realtime">fun-asr-realtime（推荐 · 中文/中英混排快且准）</option>
                    <option value="paraformer-realtime-v2">paraformer-realtime-v2（经典通义实时模型）</option>
                  </select>
                </label>

                <label className="field">
                  <span>热词表 ID（可选）</span>
                  <input
                    type="text"
                    placeholder="留空即可，如在百炼控制台创建了热词表可填 ID"
                    value={settings.bailian.vocabularyId}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        bailian: { ...settings.bailian, vocabularyId: e.target.value },
                      })
                    }
                  />
                </label>

                <label className="field">
                  <span>WebSocket 接入地址（默认北京公网，子业务空间/海外地域可按文档修改）</span>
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
                    placeholder="填写 RAM 账号 AccessKey Secret"
                    value={settings.tingwu.accessKeySecret}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        tingwu: { ...settings.tingwu, accessKeySecret: e.target.value },
                      })
                    }
                  />
                </label>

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
            <h2>AI 润色与个人词典</h2>
            <p className="hint">
              采用 KV-Cache 友好的两层提示词结构：去口癖、改口修正、还原中英术语，同时不擅自回答你的问题。
            </p>

            <div className="style-grid">
              {STYLE_CARDS.map((card) => (
                <button
                  key={card.id}
                  className={`style-card ${settings.polish.style === card.id ? 'selected' : ''}`}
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
                  <div className="style-title">{card.title}</div>
                  <div className="style-desc">{card.desc}</div>
                </button>
              ))}
            </div>

            <div className="form-grid">
              <div className="form-row">
                <label className="field">
                  <span>润色模型（OpenAI 兼容接口）</span>
                  <input
                    type="text"
                    value={settings.polish.model}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        polish: { ...settings.polish, model: e.target.value },
                      })
                    }
                    placeholder="qwen-flash / qwen-plus / deepseek-chat"
                  />
                </label>

                <label className="field">
                  <span>润色 API Key（留空则自动复用百炼 Key）</span>
                  <input
                    type="password"
                    value={settings.polish.apiKey}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        polish: { ...settings.polish, apiKey: e.target.value },
                      })
                    }
                    placeholder="留空即可自动复用百炼 API Key"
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
                <span>个人专有名词词典（每行一个词，帮助纠正同音误听）</span>
                <textarea
                  rows={4}
                  placeholder={'Shuohua\n通义听悟\nTypeScript\nCursor'}
                  value={glossaryText}
                  onChange={(e) => setGlossaryText(e.target.value)}
                />
              </label>
            </div>

            <div className="test-box">
              <div className="test-header">
                <span>在线试测润色效果</span>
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
                  {testing ? '润色中…' : '测试润色'}
                </button>
              </div>
              {testOutput && <div className="test-result">{testOutput}</div>}
            </div>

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
            <h2>快捷键与上屏行为</h2>
            <p className="hint">
              支持跨 macOS / Windows 按住说话（松手自动上屏），并自动还原你原本的剪贴板内容。
            </p>

            <div className="form-grid">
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
                  <option value="hold">按住说话，松开上屏（最接近 Typeless）</option>
                  <option value="toggle">按一次开始说话，再按一次停止</option>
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

              <label className="checkbox-row">
                <input
                  type="checkbox"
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
                <span>识别完成后自动粘贴到当前光标位置（关闭则仅复制到剪贴板）</span>
              </label>

              <label className="checkbox-row">
                <input
                  type="checkbox"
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
                <span>自动粘贴后无痕还原我原本的剪贴板内容</span>
              </label>
            </div>

            {status?.hotkeyError && (
              <div className="warn-note">{status.hotkeyError}</div>
            )}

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
                <h2>听写历史</h2>
                <p className="hint">所有历史仅保存在你的本地电脑，不上传任何第三方统计服务器。</p>
              </div>
              {history.length > 0 && (
                <button
                  className="btn-secondary"
                  onClick={() => void window.shuohua.clearHistory()}
                >
                  清空全部
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <div className="empty-state">
                还没有听写记录。配置好 API Key 后，按住快捷键说一句话试试吧！
              </div>
            ) : (
              <div className="history-list">
                {history.map((item) => (
                  <div key={item.id} className="history-card">
                    <div className="history-meta">
                      <span>{formatTime(item.createdAt)}</span>
                      <span>
                        {item.provider === 'tingwu' ? '通义听悟' : '百炼'} ·{' '}
                        {(item.durationMs / 1000).toFixed(1)}s
                        {item.polishMs > 0 ? ` · 润色 ${item.polishMs}ms` : ''}
                      </span>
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
                      <div className="history-raw">原文：{item.rawText}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
