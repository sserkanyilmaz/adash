import { AGENT_RUN_PATTERN, VOICE_TIMEOUT_MS, type VoiceInfoResponse, type VoiceResponse } from '../shared/types';
import { HttpError } from './validate';

export interface VoiceOptions {
  /** Voice service endpoint (ADASH_VOICE_URL). Unset = voice off. */
  url?: string;
  /** Sent as X-Voice-Key when set (ADASH_VOICE_KEY). */
  key?: string;
  /** Public https origin of this dashboard (ADASH_HTTPS_URL), reported by GET /api/voice. */
  httpsUrl?: string;
  /** Upstream timeout (ms). Default VOICE_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Injectable for tests. Default globalThis.fetch. */
  fetch?: typeof fetch;
}

/** Max length of an upstream error string passed back to the client. */
const UPSTREAM_ERROR_MAX = 300;

/**
 * Forwards recordings to the voice service. Error messages carry only a short
 * reason: the service URL and key never reach the client.
 */
export function createVoice(opts: VoiceOptions = {}) {
  const url = opts.url || undefined;
  const httpsUrl = opts.httpsUrl ? opts.httpsUrl.replace(/\/+$/, '') : null;
  const timeoutMs = opts.timeoutMs ?? VOICE_TIMEOUT_MS;
  const doFetch = opts.fetch ?? globalThis.fetch;

  const fail = (reason: string): never => {
    throw new HttpError(502, `voice service failed: ${reason}`);
  };

  return {
    enabled: Boolean(url),

    info(): VoiceInfoResponse {
      return { enabled: Boolean(url), httpsUrl };
    },

    /** POSTs the bytes as-is. `abort` is the client request's signal (a closed tab stops the upstream call). */
    async forward(
      bytes: Uint8Array<ArrayBuffer>,
      contentType: string,
      abort?: AbortSignal,
      /** The board the command was given on; passed on so the bot works on that board. */
      board?: { id: string; name: string },
    ): Promise<VoiceResponse> {
      if (!url) throw new HttpError(503, 'voice is not configured (ADASH_VOICE_URL)');
      const headers: Record<string, string> = { 'Content-Type': contentType, Accept: 'application/json' };
      if (opts.key) headers['X-Voice-Key'] = opts.key;
      if (board) {
        headers['X-Adash-Board'] = board.id;
        headers['X-Adash-Board-Name'] = encodeURIComponent(board.name); // header values are ASCII
      }
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = abort ? AbortSignal.any([timeout, abort]) : timeout;

      let res: Response;
      let text: string;
      try {
        res = await doFetch(url, { method: 'POST', headers, body: bytes, signal });
        text = await res.text();
      } catch {
        return fail(timeout.aborted ? 'timeout' : 'unreachable');
      }
      if (!res.ok) return fail(`HTTP ${res.status}`);

      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return fail('response is not JSON');
      }
      if (!body || typeof body !== 'object') return fail('invalid response');
      const b = body as Record<string, unknown>;
      if (typeof b.text !== 'string' || typeof b.delivered !== 'boolean') return fail('invalid response');
      const out: VoiceResponse = { text: b.text, delivered: b.delivered };
      if (typeof b.run === 'string' && AGENT_RUN_PATTERN.test(b.run)) out.run = b.run;
      if (typeof b.error === 'string' && b.error) out.error = b.error.slice(0, UPSTREAM_ERROR_MAX);
      return out;
    },
  };
}
