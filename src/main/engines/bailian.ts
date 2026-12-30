import crypto from 'node:crypto';
import WebSocket from 'ws';
import type { BailianConfig } from '../../shared/types';
import { logger } from '../logger';
import {
  mergeSegments,
  type RealtimeSpeechEngine,
  type SpeechEngineResult,
} from './types';

const DEFAULT_ENDPOINT = 'wss://dashscope.aliyuncs.com/api-ws/v1/inference/';
/** 100 ms of 16 kHz / 16-bit / mono PCM */
const CHUNK_BYTES = 3200;
const CONNECT_TIMEOUT_MS = 8000;
const FINISH_TIMEOUT_MS = 10000;

interface BailianEventPayload {
  header?: {
    event?: string;
    task_id?: string;
    error_message?: string;
    error_code?: string;
  };
  payload?: {
    output?: {
      sentence?: {
        sentence_id?: number;
        text?: string;
        sentence_end?: boolean;
        end_time?: number | null;
        heartbeat?: boolean;
      };
    };
    usage?: {
      duration?: number;
    } | null;
  };
}

/**
 * Alibaba Cloud Bailian (DashScope) realtime streaming ASR engine.
 * Supports `fun-asr-realtime` and `paraformer-realtime-v2` over duplex WebSocket.
 */
export class BailianRealtimeEngine implements RealtimeSpeechEngine {
  private readonly config: BailianConfig;
  private ws: WebSocket | null = null;
  private taskId = '';
  private taskStarted = false;
  private taskFinished = false;
  private ending = false;

  private pendingChunks: Buffer[] = [];
  private scratch = Buffer.alloc(0);

  private finalSegments = new Map<number, string>();
  private partialSegments = new Map<number, string>();
  private sentenceDurations = new Map<number, number>();
  private taskTotalDuration?: number;
  private fallbackText = '';
  private onPartial: ((text: string) => void) | null = null;

  private startResolve: (() => void) | null = null;
  private startReject: ((err: Error) => void) | null = null;
  private connectTimer: NodeJS.Timeout | null = null;
  private finishResolve: ((result: SpeechEngineResult) => void) | null = null;
  private finishReject: ((err: Error) => void) | null = null;
  private finishTimer: NodeJS.Timeout | null = null;

  constructor(config: BailianConfig) {
    this.config = config;
  }

  async start(onPartial: (text: string) => void): Promise<void> {
    const apiKey = this.config.apiKey.trim();
    if (!apiKey) {
      throw new Error('请先在设置中填写阿里云百炼 API Key（DASHSCOPE_API_KEY）');
    }

    this.onPartial = onPartial;
    this.taskId = crypto.randomUUID().replace(/-/g, '');
    this.taskStarted = false;
    this.taskFinished = false;
    this.ending = false;
    this.pendingChunks = [];
    this.scratch = Buffer.alloc(0);
    this.finalSegments.clear();
    this.partialSegments.clear();
    this.sentenceDurations.clear();
    this.taskTotalDuration = undefined;
    this.fallbackText = '';

    const endpoint = this.config.endpoint.trim() || DEFAULT_ENDPOINT;
    const model = this.config.model.trim() || 'fun-asr-realtime';

    logger.info('bailian', '正在连接百炼实时 ASR WebSocket', {
      taskId: this.taskId,
      endpoint,
      model,
      hasVocab: Boolean(this.config.vocabularyId.trim()),
    });

    await new Promise<void>((resolve, reject) => {
      this.startResolve = resolve;
      this.startReject = reject;

      this.clearConnectTimer();
      this.connectTimer = setTimeout(() => {
        this.connectTimer = null;
        logger.error('bailian', '连接百炼实时 ASR 超时', { taskId: this.taskId, timeoutMs: CONNECT_TIMEOUT_MS });
        this.rejectStart(new Error('连接阿里云百炼实时语音服务超时，请检查网络'));
        this.cancel();
      }, CONNECT_TIMEOUT_MS);

      const ws = new WebSocket(endpoint, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        handshakeTimeout: CONNECT_TIMEOUT_MS,
      });
      this.ws = ws;

      ws.on('open', () => {
        logger.info('bailian', 'WebSocket 已建立，发送 run-task', { taskId: this.taskId });
        const parameters: Record<string, unknown> = {
          sample_rate: 16000,
          format: 'pcm',
        };
        const vocab = this.config.vocabularyId.trim();
        if (vocab) {
          parameters.vocabulary_id = vocab;
        }
        const runTask = {
          header: {
            action: 'run-task',
            task_id: this.taskId,
            streaming: 'duplex',
          },
          payload: {
            task_group: 'audio',
            task: 'asr',
            function: 'recognition',
            model,
            parameters,
            input: {},
          },
        };
        ws.send(JSON.stringify(runTask));
      });

      ws.on('message', (data) => {
        const raw = typeof data === 'string' ? data : data.toString('utf-8');
        this.handleMessage(raw);
      });

      ws.on('error', (err) => {
        this.clearConnectTimer();
        logger.error('bailian', 'WebSocket 错误', err);
        const wrapped = new Error(`百炼 WebSocket 错误: ${err.message}`);
        this.rejectStart(wrapped);
        this.resolveOrRejectFinish(wrapped);
      });

      ws.on('close', (code, reasonBuf) => {
        this.clearConnectTimer();
        const reason = reasonBuf?.toString('utf-8') || '';
        logger.info('bailian', 'WebSocket 已关闭', {
          taskId: this.taskId,
          code,
          reason,
          taskStarted: this.taskStarted,
          taskFinished: this.taskFinished,
        });
        if (!this.taskStarted) {
          this.rejectStart(new Error('百炼语音连接已关闭（请检查 API Key 是否有效）'));
        }
        if (!this.taskFinished) {
          const res = this.assembleResult();
          if (res.text) {
            this.resolveFinish(res);
          } else {
            this.resolveOrRejectFinish(new Error('语音连接提前关闭，未收到识别结果'));
          }
        }
      });
    });
  }

  pushPcm(chunk: Buffer): void {
    if (!chunk.length || this.ending || this.taskFinished) return;
    if (!this.taskStarted) {
      this.pendingChunks.push(Buffer.from(chunk));
      return;
    }
    this.enqueueAndFlush(chunk);
  }

  async finish(): Promise<SpeechEngineResult> {
    this.ending = true;
    if (this.taskFinished) {
      return this.assembleResult();
    }

    // Flush any tail PCM bytes before sending finish-task
    if (this.scratch.length > 0 && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(this.scratch);
      this.scratch = Buffer.alloc(0);
    }

    return await new Promise<SpeechEngineResult>((resolve, reject) => {
      this.finishResolve = resolve;
      this.finishReject = reject;

      this.finishTimer = setTimeout(() => {
        const res = this.assembleResult();
        this.cleanup();
        resolve(res);
      }, FINISH_TIMEOUT_MS);

      if (this.ws?.readyState === WebSocket.OPEN) {
        logger.info('bailian', '发送 finish-task 等待最终结果', { taskId: this.taskId });
        this.ws.send(
          JSON.stringify({
            header: {
              action: 'finish-task',
              task_id: this.taskId,
              streaming: 'duplex',
            },
            payload: { input: {} },
          }),
        );
      } else {
        const res = this.assembleResult();
        logger.warn('bailian', 'finish() 时 WebSocket 非 OPEN 状态，直接清理', {
          readyState: this.ws?.readyState,
          assembledLen: res.text.length,
        });
        this.cleanup();
        resolve(res);
      }
    });
  }

  cancel(): void {
    this.ending = true;
    this.taskFinished = true;
    this.resolveStart();
    this.resolveFinish({ text: '' });
    this.cleanup();
  }

  private handleMessage(raw: string): void {
    let msg: BailianEventPayload;
    try {
      msg = JSON.parse(raw) as BailianEventPayload;
    } catch {
      return;
    }

    const event = msg.header?.event ?? '';
    if (event === 'task-started') {
      this.clearConnectTimer();
      this.taskStarted = true;
      logger.info('bailian', '收到 task-started，开始推流', {
        taskId: this.taskId,
        bufferedChunks: this.pendingChunks.length,
      });
      this.resolveStart();
      if (this.pendingChunks.length > 0) {
        const merged = Buffer.concat(this.pendingChunks);
        this.pendingChunks = [];
        this.enqueueAndFlush(merged);
      }
      return;
    }

    if (event === 'result-generated') {
      const sentence = msg.payload?.output?.sentence;
      if (!sentence || sentence.heartbeat) return;
      const text = (sentence.text ?? '').trim();
      if (!text) return;

      const sentenceId =
        typeof sentence.sentence_id === 'number'
          ? sentence.sentence_id
          : this.finalSegments.size;
      const isFinal =
        typeof sentence.sentence_end === 'boolean'
          ? sentence.sentence_end
          : typeof sentence.end_time === 'number' && sentence.end_time > 0;

      this.fallbackText = text;
      if (isFinal) {
        this.partialSegments.delete(sentenceId);
        this.finalSegments.set(sentenceId, text);
        const dur = msg.payload?.usage?.duration;
        if (typeof dur === 'number' && dur > 0) {
          this.sentenceDurations.set(sentenceId, dur);
        }
      } else {
        this.partialSegments.set(sentenceId, text);
      }
      this.onPartial?.(this.assembleTranscript());
      return;
    }

    if (event === 'task-finished') {
      this.taskFinished = true;
      const finishDur = msg.payload?.usage?.duration;
      if (typeof finishDur === 'number' && finishDur > 0) {
        this.taskTotalDuration = finishDur;
      }
      const result = this.assembleResult();
      logger.info('bailian', '收到 task-finished', {
        taskId: this.taskId,
        textLen: result.text.length,
        billedSeconds: result.billedSeconds,
      });
      this.resolveFinish(result);
      this.cleanup();
      return;
    }

    if (event === 'task-failed') {
      this.clearConnectTimer();
      this.taskFinished = true;
      const errMsg = msg.header?.error_message || msg.header?.error_code || '识别任务失败';
      logger.error('bailian', '收到 task-failed', {
        taskId: this.taskId,
        errorCode: msg.header?.error_code,
        errorMessage: msg.header?.error_message,
      });
      const err = new Error(`百炼识别失败: ${errMsg}`);
      this.rejectStart(err);
      this.resolveOrRejectFinish(err);
      this.cleanup();
    }
  }

  private enqueueAndFlush(chunk: Buffer): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.scratch = Buffer.concat([this.scratch, chunk]);
    while (this.scratch.length >= CHUNK_BYTES) {
      const frame = this.scratch.subarray(0, CHUNK_BYTES);
      this.scratch = this.scratch.subarray(CHUNK_BYTES);
      this.ws.send(frame);
    }
  }

  private assembleTranscript(): string {
    const combined = new Map<number, string>();
    for (const [id, seg] of this.finalSegments.entries()) {
      combined.set(id, seg);
    }
    for (const [id, seg] of this.partialSegments.entries()) {
      combined.set(id, seg);
    }
    if (combined.size === 0) {
      return this.fallbackText.trim();
    }
    const ordered = Array.from(combined.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, text]) => text);
    return mergeSegments(ordered);
  }

  private assembleResult(): SpeechEngineResult {
    const text = this.assembleTranscript();
    let billedSeconds = this.taskTotalDuration;
    if (billedSeconds === undefined && this.sentenceDurations.size > 0) {
      let sum = 0;
      for (const sec of this.sentenceDurations.values()) {
        sum += sec;
      }
      if (sum > 0) billedSeconds = sum;
    }
    return { text, billedSeconds };
  }

  private resolveStart(): void {
    this.startResolve?.();
    this.startResolve = null;
    this.startReject = null;
  }

  private rejectStart(err: Error): void {
    this.startReject?.(err);
    this.startResolve = null;
    this.startReject = null;
  }

  private resolveFinish(result: SpeechEngineResult): void {
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    this.finishResolve?.(result);
    this.finishResolve = null;
    this.finishReject = null;
  }

  private resolveOrRejectFinish(err: Error): void {
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    const partial = this.assembleResult();
    if (partial.text) {
      this.finishResolve?.(partial);
    } else {
      this.finishReject?.(err);
    }
    this.finishResolve = null;
    this.finishReject = null;
  }

  private clearConnectTimer(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private cleanup(): void {
    this.clearConnectTimer();
    this.resolveStart();
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      const stateBefore = ws.readyState;
      logger.debug('bailian', '清理 WebSocket 资源', {
        taskId: this.taskId,
        readyState: stateBefore,
      });
      try {
        ws.removeAllListeners();
        // Keep a no-op error listener so closing a CONNECTING socket does not
        // throw an uncaughtException when `ws` emits its async abortHandshake error.
        ws.on('error', () => {
          // ignore expected abort error during teardown
        });
        if (ws.readyState === WebSocket.CONNECTING) {
          ws.terminate();
        } else if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      } catch {
        // ignore
      }
    }
  }
}
