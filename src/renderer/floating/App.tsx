import React, { useEffect, useRef, useState } from 'react';
import type { FloatingState, PolishStyle } from '../../shared/types';
import { MicrophonePcmStreamer } from './audioCapture';

const STYLE_LABELS: Record<PolishStyle, string> = {
  raw: '原文直出',
  light: 'AI 整理',
  prompt: 'AI 整理',
  formal: 'AI 整理',
};

const INITIAL_STATE: FloatingState = {
  phase: 'idle',
  partialText: '',
  finalText: '',
  level: 0,
  style: 'raw',
  provider: 'bailian',
  durationMs: 0,
  displayMode: 'compact',
};

function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function FloatingApp(): React.JSX.Element {
  const [state, setState] = useState<FloatingState>(INITIAL_STATE);
  const streamerRef = useRef<MicrophonePcmStreamer | null>(null);
  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);

  useEffect(() => {
    const streamer = new MicrophonePcmStreamer();
    streamerRef.current = streamer;

    const offState = window.shuohua.onFloatingState((next) => {
      setState((prev) => {
        if (prev.phase !== next.phase && (next.phase === 'connecting' || next.phase === 'idle')) {
          stickToBottomRef.current = true;
        }
        return next;
      });
    });

    const offAudio = window.shuohua.onAudioCommand((cmd) => {
      window.shuohua.sendRendererLog('debug', 'audio', `悬浮窗收到音频命令: ${cmd}`);
      if (cmd === 'start') {
        stickToBottomRef.current = true;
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
              : '正在聆听，请直接说话…');

  const charCount =
    state.phase === 'done'
      ? state.finalText.length
      : state.partialText.length;

  useEffect(() => {
    const el = scrollBoxRef.current;
    if (!el) return;
    if (state.displayMode === 'compact') {
      // Keep the latest 2 lines visible as speech streams in
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (state.displayMode === 'full' && stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [displayText, state.displayMode]);

  const handleFullScroll = () => {
    if (state.displayMode !== 'full') return;
    const el = scrollBoxRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distFromBottom <= 20;
  };

  const bars = [0.35, 0.72, 1.0, 0.85, 0.95, 0.65, 0.38];

  const statusLabel =
    state.phase === 'connecting'
      ? '连接中'
      : state.phase === 'recording'
        ? '聆听中'
        : state.phase === 'polishing'
          ? '整理中'
          : state.phase === 'done'
            ? '已上屏'
            : state.phase === 'error'
              ? state.error || '出错'
              : '待命';

  const mode = state.displayMode || 'compact';

  if (mode === 'minimal') {
    return (
      <div className="pill-shell shell-minimal">
        <div className={`pill-card mode-minimal phase-${state.phase}`}>
          <div className="pill-top">
            <div className="pill-left minimal-left">
              <span className={`status-dot dot-${state.phase}`} />
              <span className="status-text minimal-status" title={statusLabel}>
                {statusLabel}
              </span>
            </div>

            <div className="pill-right">
              {state.phase === 'recording' && (
                <>
                  <span className="pill-timer">{formatElapsed(state.durationMs)}</span>
                  <div className="waveform" aria-hidden="true">
                    {bars.map((weight, idx) => {
                      const h = Math.max(
                        4,
                        Math.min(18, Math.round(4 + state.level * 17 * weight)),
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
                </>
              )}
              {state.phase === 'polishing' && <span className="spinner" />}
              {state.phase === 'done' && <span className="minimal-done-tag">完成</span>}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`pill-shell shell-${mode}`}>
      <div className={`pill-card mode-${mode} phase-${state.phase}`}>
        <div className="pill-top">
          <div className="pill-left">
            <span className={`status-dot dot-${state.phase}`} />
            <span className="status-text">{statusLabel}</span>
            <span className="pill-badge">{STYLE_LABELS[state.style]}</span>
            {mode === 'full' && charCount > 0 && (
              <span className="pill-count">{charCount} 字</span>
            )}
          </div>

          <div className="pill-right">
            {state.phase === 'recording' && (
              <>
                <span className="pill-timer">{formatElapsed(state.durationMs)}</span>
                <div className="waveform" aria-hidden="true">
                  {bars.map((weight, idx) => {
                    const h = Math.max(
                      4,
                      Math.min(18, Math.round(4 + state.level * 17 * weight)),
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
              </>
            )}

            {state.phase === 'polishing' && <span className="spinner" />}
          </div>
        </div>

        <div
          ref={scrollBoxRef}
          className={`pill-transcript transcript-${mode}`}
          onScroll={handleFullScroll}
        >
          {displayText}
        </div>
      </div>
    </div>
  );
}
