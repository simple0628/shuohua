const TARGET_SAMPLE_RATE = 16000;

function downsampleToInt16(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number,
): Int16Array {
  if (inputSampleRate === targetSampleRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(newLength);

  for (let i = 0; i < newLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    const sample = count > 0 ? sum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  return out;
}

export class MicrophonePcmStreamer {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private active = false;
  private lastLevelSent = 0;

  async start(
    onPcm: (pcm16: ArrayBuffer) => void,
    onLevel: (level: number) => void,
    onError: (message: string) => void,
  ): Promise<void> {
    if (this.active) return;
    this.active = true;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      if (!this.active) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const audioCtx = new AudioContext();
      window.shuohua.sendRendererLog('info', 'audio', '麦克风采集已启动', {
        sampleRate: audioCtx.sampleRate,
        trackLabel: stream.getAudioTracks()[0]?.label || 'unknown',
      });
      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(2048, 1, 1);

      processor.onaudioprocess = (event) => {
        if (!this.active) return;
        const input = event.inputBuffer.getChannelData(0);

        // Compute normalized RMS level for the waveform capsule (~20 fps)
        const now = performance.now();
        if (now - this.lastLevelSent > 50) {
          let sumSq = 0;
          for (let i = 0; i < input.length; i++) {
            sumSq += input[i] * input[i];
          }
          const rms = Math.sqrt(sumSq / input.length);
          const level = Math.min(1, rms * 6.5);
          this.lastLevelSent = now;
          onLevel(level);
        }

        const pcm = downsampleToInt16(
          input,
          audioCtx.sampleRate,
          TARGET_SAMPLE_RATE,
        );
        const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        onPcm(bytes.slice().buffer);
      };

      source.connect(processor);
      // Connect to destination with zeroed output buffer to keep processor alive in Chromium
      processor.connect(audioCtx.destination);

      this.stream = stream;
      this.audioCtx = audioCtx;
      this.source = source;
      this.processor = processor;
    } catch (err) {
      this.stop();
      onError(err instanceof Error ? err.message : String(err));
    }
  }

  stop(): void {
    this.active = false;
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
      this.stream?.getTracks().forEach((t) => t.stop());
      if (this.audioCtx && this.audioCtx.state !== 'closed') {
        void this.audioCtx.close();
      }
    } catch {
      // ignore cleanup issues
    }
    this.processor = null;
    this.source = null;
    this.stream = null;
    this.audioCtx = null;
  }
}
