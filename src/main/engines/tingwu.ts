import crypto from 'node:crypto';
import WebSocket from 'ws';
import type { TingwuConfig } from '../../shared/types';
import { logger } from '../logger';
import {
  mergeSegments,
  type RealtimeSpeechEngine,
  type SpeechEngineResult,
} from './types';

const TINGWU_API_VERSION = '2023-09-30';
const CHUNK_BYTES = 3200;
const CONNECT_TIMEOUT_MS = 10000;
const FINISH_TIMEOUT_MS = 10000;

interface TingwuCreateTaskResponse {
  Code?: string;
  Message?: string;
  Data?: {
    TaskId?: string;
    MeetingJoinUrl?: string;
    TaskStatus?: string;
  };
}

interface NlsEventMessage {
  header?: {
    name?: string;
    status?: number;
    status_text?: string;
  };
  payload?: {
    index?: number;
    result?: string;
  };
}

function sha256Hex(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function hmacSha256Hex(key: string, data: string): string {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest('hex');
}

function percentEncode(str: string): string {
  return encodeURIComponent(str)
    .replace(/\+/g, '%20')
    .replace(/\*/g, '%2A')
    .replace(/%7E/g, '~');
}

/**
 * Alibaba Cloud OpenAPI v3 (ACS3-HMAC-SHA256) signed ROA request for Tongyi Tingwu.
 */
async function callTingwuOpenApi<T>(params: {
  method: 'POST' | 'PUT' | 'GET';
  host: string;
  canonicalUri: string;
  query: Record<string, string>;
  action: string;
  body: Record<string, unknown>;
  accessKeyId: string;
  accessKeySecret: string;
}): Promise<T> {
  const {
    method,
    host,
    canonicalUri,
    query,
    action,
    body,
    accessKeyId,
    accessKeySecret,
  } = params;

  const bodyString = JSON.stringify(body);
  const hashedPayload = sha256Hex(bodyString);
  const dateIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const nonce = crypto.randomUUID().replace(/-/g, '');

  const sortedQueryKeys = Object.keys(query).sort();
  const canonicalQuery = sortedQueryKeys
    .map((k) => `${percentEncode(k)}=${percentEncode(query[k])}`)
    .join('&');

  const headersToSign: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    host,
    'x-acs-action': action,
    'x-acs-content-sha256': hashedPayload,
    'x-acs-date': dateIso,
    'x-acs-signature-nonce': nonce,
    'x-acs-version': TINGWU_API_VERSION,
  };

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((k) => `${k}:${headersToSign[k].trim()}\n`)
    .join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    hashedPayload,
  ].join('\n');

  const stringToSign = `ACS3-HMAC-SHA256\n${sha256Hex(canonicalRequest)}`;
  const signature = hmacSha256Hex(accessKeySecret, stringToSign);
  const authorization = `ACS3-HMAC-SHA256 Credential=${accessKeyId},SignedHeaders=${signedHeaders},Signature=${signature}`;

  const url = `https://${host}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`;
  const resp = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'x-acs-action': action,
      'x-acs-content-sha256': hashedPayload,
      'x-acs-date': dateIso,
      'x-acs-signature-nonce': nonce,
      'x-acs-version': TINGWU_API_VERSION,
      Authorization: authorization,
    },
    body: bodyString,
  });

  const text = await resp.text();
  let parsed: T;
  try {
    parsed = JSON.parse(text) as T;
  } catch {
    throw new Error(`通义听悟 API 返回非 JSON（HTTP ${resp.status}）: ${text.slice(0, 200)}`);
  }

  if (!resp.ok) {
    const errObj = parsed as { Message?: string; Code?: string };
    throw new Error(
      `通义听悟 API 请求失败（${resp.status} ${errObj.Code ?? ''}）: ${errObj.Message ?? text.slice(0, 200)}`,
    );
  }
  return parsed;
}

/**
 * Official Tongyi Tingwu OpenAPI realtime transcription engine.
 * Flow: CreateTask(type=realtime) -> NLS WebSocket (StartTranscription -> PCM -> StopTranscription) -> StopTask.
 */
export class TingwuRealtimeEngine implements RealtimeSpeechEngine {
  private readonly config: TingwuConfig;
  private ws: WebSocket | null = null;
  private taskId = '';
  private wsReady = false;
  private ending = false;
  private finished = false;

  private pendingChunks: Buffer[] = [];
  private scratch = Buffer.alloc(0);
  private finalSentences = new Map<number, string>();
  private currentIntermediate = '';
  private onPartial: ((text: string) => void) | null = null;

  private startResolve: (() => void) | null = null;
  private startReject: ((err: Error) => void) | null = null;
  private connectTimer: NodeJS.Timeout | null = null;
  private finishResolve: ((text: string) => void) | null = null;
  private finishReject: ((err: Error) => void) | null = null;
  private finishTimer: NodeJS.Timeout | null = null;

  constructor(config: TingwuConfig) {
    this.config = config;
  }

  private get host(): string {
    const region = this.config.region.trim() || 'cn-beijing';
    return `tingwu.${region}.aliyuncs.com`;
  }

  async start(onPartial: (text: string) => void): Promise<void> {
    const accessKeyId = this.config.accessKeyId.trim();
    const accessKeySecret = this.config.accessKeySecret.trim();
    const appKey = this.config.appKey.trim();

    if (!accessKeyId || !accessKeySecret || !appKey) {
      throw new Error(
        '请先在设置中填写通义听悟的 AccessKey ID、AccessKey Secret 与 AppKey',
      );
    }

    this.onPartial = onPartial;
    this.taskId = '';
    this.wsReady = false;
    this.ending = false;
    this.finished = false;
    this.pendingChunks = [];
    this.scratch = Buffer.alloc(0);
    this.finalSentences.clear();
    this.currentIntermediate = '';

    logger.info('tingwu', '开始创建通义听悟实时任务', {
      host: this.host,
      sourceLanguage: this.config.sourceLanguage || 'cn',
    });

    const created = await callTingwuOpenApi<TingwuCreateTaskResponse>({
      method: 'PUT',
      host: this.host,
      canonicalUri: '/openapi/tingwu/v2/tasks',
      query: { type: 'realtime' },
      action: 'CreateTask',
      body: {
        AppKey: appKey,
        Input: {
          SourceLanguage: this.config.sourceLanguage || 'cn',
          Format: 'pcm',
          SampleRate: 16000,
        },
        Parameters: {
          Transcription: {
            OutputLevel: 2,
          },
        },
      },
      accessKeyId,
      accessKeySecret,
    });

    const joinUrl = created.Data?.MeetingJoinUrl;
    const taskId = created.Data?.TaskId;
    if (!joinUrl || !taskId) {
      throw new Error(
        `通义听悟创建实时任务失败: ${created.Message ?? created.Code ?? '未返回推流地址'}`,
      );
    }
    this.taskId = taskId;
    logger.info('tingwu', '通义听悟实时任务创建成功，准备连接推流 WS', { taskId });

    if (this.ending || this.finished) {
      logger.info('tingwu', '任务创建完成前会话已取消，立即停止远端任务', { taskId });
      void this.stopRemoteTask();
      return;
    }

    await new Promise<void>((resolve, reject) => {
      this.startResolve = resolve;
      this.startReject = reject;

      this.clearConnectTimer();
      this.connectTimer = setTimeout(() => {
        this.connectTimer = null;
        this.rejectStart(new Error('连接通义听悟实时推流 WebSocket 超时'));
        this.cancel();
      }, CONNECT_TIMEOUT_MS);

      const ws = new WebSocket(joinUrl, {
        handshakeTimeout: CONNECT_TIMEOUT_MS,
      });
      this.ws = ws;

      const messageId = crypto.randomUUID().replace(/-/g, '');
      const nlsTaskId = crypto.randomUUID().replace(/-/g, '');

      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            header: {
              message_id: messageId,
              task_id: nlsTaskId,
              namespace: 'SpeechTranscriber',
              name: 'StartTranscription',
              appkey: appKey,
            },
            payload: {
              format: 'pcm',
              sample_rate: 16000,
              enable_intermediate_result: true,
              enable_punctuation_prediction: true,
              enable_inverse_text_normalization: true,
            },
          }),
        );
      });

      ws.on('message', (data) => {
        const raw = typeof data === 'string' ? data : data.toString('utf-8');
        let msg: NlsEventMessage;
        try {
          msg = JSON.parse(raw) as NlsEventMessage;
        } catch {
          return;
        }
        const name = msg.header?.name ?? '';

        if (name === 'TranscriptionStarted') {
          this.clearConnectTimer();
          this.wsReady = true;
          logger.info('tingwu', '收到 TranscriptionStarted，开始推流', {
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

        if (name === 'TranscriptionResultChanged') {
          const text = (msg.payload?.result ?? '').trim();
          if (text) {
            this.currentIntermediate = text;
            this.onPartial?.(this.assembleTranscript());
          }
          return;
        }

        if (name === 'SentenceEnd') {
          const text = (msg.payload?.result ?? '').trim();
          const idx =
            typeof msg.payload?.index === 'number'
              ? msg.payload.index
              : this.finalSentences.size + 1;
          if (text) {
            this.finalSentences.set(idx, text);
          }
          this.currentIntermediate = '';
          this.onPartial?.(this.assembleTranscript());
          return;
        }

        if (name === 'TranscriptionCompleted') {
          this.finished = true;
          const out = this.assembleTranscript();
          logger.info('tingwu', '收到 TranscriptionCompleted', {
            taskId: this.taskId,
            textLen: out.length,
          });
          this.resolveFinish(out);
          return;
        }

        if (name === 'TaskFailed') {
          this.clearConnectTimer();
          logger.error('tingwu', '收到 TaskFailed', {
            taskId: this.taskId,
            status: msg.header?.status,
            statusText: msg.header?.status_text,
          });
          const err = new Error(
            `通义听悟实时转写失败: ${msg.header?.status_text ?? msg.header?.status ?? '未知错误'}`,
          );
          if (!this.wsReady) {
            this.rejectStart(err);
          }
          this.resolveOrRejectFinish(err);
        }
      });

      ws.on('error', (err) => {
        this.clearConnectTimer();
        logger.error('tingwu', 'WebSocket 错误', err);
        const wrapped = new Error(`通义听悟推流错误: ${err.message}`);
        if (!this.wsReady) this.rejectStart(wrapped);
        this.resolveOrRejectFinish(wrapped);
      });

      ws.on('close', (code, reasonBuf) => {
        this.clearConnectTimer();
        logger.info('tingwu', 'WebSocket 已关闭', {
          taskId: this.taskId,
          code,
          reason: reasonBuf?.toString('utf-8') || '',
          wsReady: this.wsReady,
          finished: this.finished,
        });
        if (!this.wsReady) {
          this.rejectStart(new Error('通义听悟推流连接提前关闭'));
        }
        if (!this.finished) {
          this.resolveFinish(this.assembleTranscript());
        }
      });
    });
  }

  pushPcm(chunk: Buffer): void {
    if (!chunk.length || this.ending || this.finished) return;
    if (!this.wsReady) {
      this.pendingChunks.push(Buffer.from(chunk));
      return;
    }
    this.enqueueAndFlush(chunk);
  }

  async finish(): Promise<SpeechEngineResult> {
    this.ending = true;
    if (this.scratch.length > 0 && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(this.scratch);
      this.scratch = Buffer.alloc(0);
    }

    const transcript = await new Promise<string>((resolve, reject) => {
      if (this.finished) {
        resolve(this.assembleTranscript());
        return;
      }

      this.finishResolve = resolve;
      this.finishReject = reject;

      this.finishTimer = setTimeout(() => {
        resolve(this.assembleTranscript());
      }, FINISH_TIMEOUT_MS);

      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            header: {
              message_id: crypto.randomUUID().replace(/-/g, ''),
              task_id: crypto.randomUUID().replace(/-/g, ''),
              namespace: 'SpeechTranscriber',
              name: 'StopTranscription',
              appkey: this.config.appKey.trim(),
            },
          }),
        );
      } else {
        resolve(this.assembleTranscript());
      }
    });

    this.cleanupWs();
    void this.stopRemoteTask();
    return { text: transcript };
  }

  cancel(): void {
    this.ending = true;
    this.finished = true;
    this.resolveStart();
    this.resolveFinish('');
    this.cleanupWs();
    void this.stopRemoteTask();
  }

  private async stopRemoteTask(): Promise<void> {
    const taskId = this.taskId;
    if (!taskId) return;
    this.taskId = '';
    try {
      await callTingwuOpenApi({
        method: 'PUT',
        host: this.host,
        canonicalUri: '/openapi/tingwu/v2/tasks',
        query: { type: 'realtime', operation: 'stop' },
        action: 'StopTask',
        body: {
          Input: { TaskId: taskId },
        },
        accessKeyId: this.config.accessKeyId.trim(),
        accessKeySecret: this.config.accessKeySecret.trim(),
      });
      logger.info('tingwu', '已调用 StopTask 停止远端计费任务', { taskId });
    } catch (err) {
      logger.warn('tingwu', 'StopTask 调用失败（忽略）', err);
      // Best-effort cleanup so billing stops promptly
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
    const ordered = Array.from(this.finalSentences.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, text]) => text);
    if (this.currentIntermediate.trim()) {
      ordered.push(this.currentIntermediate.trim());
    }
    return mergeSegments(ordered);
  }

  private resolveFinish(text: string): void {
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    this.finishResolve?.(text);
    this.finishResolve = null;
    this.finishReject = null;
  }

  private resolveOrRejectFinish(err: Error): void {
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    const partial = this.assembleTranscript();
    if (partial) {
      this.finishResolve?.(partial);
    } else {
      this.finishReject?.(err);
    }
    this.finishResolve = null;
    this.finishReject = null;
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

  private clearConnectTimer(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private cleanupWs(): void {
    this.clearConnectTimer();
    this.resolveStart();
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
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
