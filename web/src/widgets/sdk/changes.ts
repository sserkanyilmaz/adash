import { SSE_EVENT_NAME, type ChangeEvent } from '../../../../shared/types';

/**
 * Board change feed for live JS cards. useDashboard keeps its EventSource
 * private, so all live cards on the page share ONE extra /api/events
 * connection, opened when the first card mounts and closed with the last.
 */
type Listener = (e: ChangeEvent) => void;

const listeners = new Set<Listener>();
let source: EventSource | null = null;

function onEvent(ev: Event): void {
  let data: ChangeEvent;
  try {
    data = JSON.parse((ev as MessageEvent<string>).data) as ChangeEvent;
  } catch {
    return;
  }
  if (!data || typeof data.kind !== 'string' || typeof data.id !== 'string') return;
  for (const l of [...listeners]) l(data);
}

export function subscribeChanges(fn: Listener): () => void {
  listeners.add(fn);
  if (!source && typeof EventSource !== 'undefined') {
    source = new EventSource('/api/events');
    source.addEventListener(SSE_EVENT_NAME, onEvent);
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0 && source) {
      source.close();
      source = null;
    }
  };
}
