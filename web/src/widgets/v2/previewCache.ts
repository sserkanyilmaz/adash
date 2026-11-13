/**
 * Client-side memo of GET /api/preview so remounts, re-renders and several
 * widgets on the same URL make one request. Pure: fetcher and clock injected.
 * A failed request (endpoint missing, network) resolves to null and is cached
 * for a shorter time so it is retried later.
 */
import type { PreviewResponse } from '../../../../shared/types';

export interface PreviewCache {
  get(url: string): Promise<PreviewResponse | null>;
  /** Synchronous peek at a settled, unexpired entry (undefined = not known yet). */
  peek(url: string): PreviewResponse | null | undefined;
}

export function createPreviewCache(
  fetcher: (url: string) => Promise<PreviewResponse>,
  opts: { ttlMs?: number; failTtlMs?: number; now?: () => number; max?: number } = {},
): PreviewCache {
  const ttl = opts.ttlMs ?? 10 * 60_000;
  const failTtl = opts.failTtlMs ?? 30_000;
  const now = opts.now ?? Date.now;
  const max = opts.max ?? 200;
  const entries = new Map<string, { at: number; ttl: number; promise: Promise<PreviewResponse | null>; value?: PreviewResponse | null; settled: boolean }>();

  const fresh = (url: string) => {
    const e = entries.get(url);
    if (!e) return undefined;
    if (e.settled && now() - e.at > e.ttl) {
      entries.delete(url);
      return undefined;
    }
    return e;
  };

  return {
    get(url) {
      const hit = fresh(url);
      if (hit) return hit.promise;
      if (entries.size >= max) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      const entry = { at: now(), ttl, settled: false } as {
        at: number;
        ttl: number;
        promise: Promise<PreviewResponse | null>;
        value?: PreviewResponse | null;
        settled: boolean;
      };
      entry.promise = fetcher(url).then(
        (v) => {
          entry.value = v;
          entry.settled = true;
          entry.at = now();
          if (v.error) entry.ttl = failTtl;
          return v;
        },
        () => {
          entry.value = null;
          entry.settled = true;
          entry.at = now();
          entry.ttl = failTtl;
          return null;
        },
      );
      entries.set(url, entry);
      return entry.promise;
    },
    peek(url) {
      const e = fresh(url);
      return e && e.settled ? e.value : undefined;
    },
  };
}
