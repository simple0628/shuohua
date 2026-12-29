import React, { useEffect, useRef, useState } from 'react';
import type { FloatingState, PolishStyle } from '../../shared/types';
import { MicrophonePcmStreamer } from './audioCapture';

const STYLE_LABELS: Record<PolishStyle, string> = {
  raw: '原文',
  light: '轻度润色',
  prompt: 'AI Prompt',
  formal: '正式',
};

const INITIAL_STATE: FloatingState = {
  phase: 'idle',
  partialText: '',
  finalText: '',
  level: 0,
  style: 'light',
  provider: 'bailian',
  durationMs: 0,
};

export function FloatingApp(): React.JSX.Element {
  const [state, setState] = useState<FloatingState>(INITIAL_STATE);
  const streamerRef = useRef<MicrophonePcmStreamer | null>(null);

  useEffect(() => {
    const streamer = new MicrophonePcmStreamer();
    streamerRef.current = streamer;

    const offState = window.shuohua.onFloatingState((next) => {
      setState(next);
    });

    const offAudio = window.shuohua.onAudioCommand((cmd) => {
      if (cmd === 'start') {
        void streamer.start(
          (pcm) => window.shuohua.sendAudioChunk(pcm),
          (lvl) => window.shuohua.sendAudioLevel(lvl),
          (err) => window.shuohua.sendAudioError(err),
        );
      } else {
        streamer.stop();
      }
    });

    return () => {
      offState();
      offAudio();
      streamer.stop();
    };
  }, []);

  const bars = [0.45, 0.85, 1.0, 0.78, 0.5];
  const displayText =
    state.phase === 'error'
      ? state.error || '出现错误'
      : state.phase === 'done'
        ? state.error || state.finalText || '已上屏'
        : state.partialText ||
          (state.phase === 'connecting'
            ? '正在连接语音引擎…'
            : state.phase === 'polishing'
              ? '正在整理文字…'
              : '请直接说话…');

  const statusLabel =
    state.phase === 'connecting'
      ? '连接中'
      : state.phase === 'recording'
        ? '正在聆听'
        : state.phase === 'polishing'
          ? '润色中'
          : state.phase === 'done'
            ? '已完成'
            : state.phase === 'error'
              ? '提示'
              : '待命';

  return (
    <div className="pill-shell">
      <div className={`pill-card phase-${state.phase}`}>
        <div className="pill-top">
          <div className="pill-left">
            <span className={`status-dot dot-${state.phase}`} />
            <span className="status-text">{statusLabel}</span>
            <span className="pill-badge">
              {state.provider === 'tingwu' ? '通义听悟' : '阿里云百炼'} ·{' '}
              {STYLE_LABELS[state.style]}
            </span>
          </div>

          {state.phase === 'recording' && (
            <div className="waveform" aria-hidden="true">
              {bars.map((weight, idx) => {
                const h = Math.max(
                  4,
                  Math.min(18, Math.round(4 + state.level * 16 * weight)),
                );
                return (
                  <span
                    key={idx}
                    className="wave-bar"
                    style={{ height: `${h}px` }}
                  />
                );
              })}
            </div>
          )}

          {state.phase === 'polishing' && <span className="spinner" />}
        </div>

        <div className="pill-transcript" title={displayText}>
          {displayText}
        </div>
      </div>
    </div>
  );
}
