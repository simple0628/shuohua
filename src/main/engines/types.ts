export interface SpeechEngineResult {
  text: string;
  /** Official billed audio duration in seconds returned by server when available */
  billedSeconds?: number;
}

export interface RealtimeSpeechEngine {
  /** Open session and prepare to stream 16 kHz / 16-bit / mono PCM audio */
  start(onPartial: (text: string) => void): Promise<void>;
  /** Push a raw PCM16LE 16 kHz mono buffer */
  pushPcm(chunk: Buffer): void;
  /** Signal end of speech and wait for the finalized transcript & usage */
  finish(): Promise<SpeechEngineResult>;
  /** Immediately abort and release resources */
  cancel(): void;
}

/**
 * Join sentence segments while deduplicating overlapping boundaries (min 2 chars).
 * Inspired by OpenLess's Bailian segment merger.
 */
export function mergeSegments(segments: string[]): string {
  let result = '';
  for (const raw of segments) {
    const seg = raw.trim();
    if (!seg) continue;
    if (!result) {
      result = seg;
      continue;
    }
    const resChars = Array.from(result);
    const segChars = Array.from(seg);
    const maxOverlap = Math.min(resChars.length, segChars.length);
    let overlap = 0;
    for (let n = maxOverlap; n >= 2; n--) {
      const tail = resChars.slice(resChars.length - n).join('');
      const head = segChars.slice(0, n).join('');
      if (tail === head) {
        overlap = n;
        break;
      }
    }
    result += segChars.slice(overlap).join('');
  }
  return result;
}
