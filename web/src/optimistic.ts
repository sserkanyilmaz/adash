/** Pure helpers that apply a pending mutation to a local widget copy (optimistic UI). */
import { isRowWidgetType, type AnyItem, type ItemPatch, type UpdateWidgetBody, type Widget } from '../../shared/types';

/** Mirrors the server's PATCH /api/widgets/:id: top-level fields replaced, config/data shallow-merged. */
export function applyWidgetPatch(w: Widget, body: UpdateWidgetBody): Widget {
  const next = { ...w } as Record<string, unknown>;
  for (const k of ['title', 'x', 'y', 'w', 'h', 'z'] as const) {
    if (body[k] !== undefined) next[k] = body[k];
  }
  if (body.config) next.config = mergeDroppingNull(w.config, body.config);
  if (body.data) next.data = mergeDroppingNull(w.data, body.data);
  return next as unknown as Widget;
}

/** Same rule as the server's shallowMerge: `null` deletes the key. */
function mergeDroppingNull(base: object, patch: object): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Mirrors PATCH .../items/:itemId: fields replaced, `null` removes log amount/note, table cells merged. */
export function applyItemPatch(item: AnyItem, patch: ItemPatch): AnyItem {
  const next = { ...item } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) {
      delete next[k];
    } else if (k === 'cells' && 'cells' in item && typeof v === 'object') {
      next.cells = { ...item.cells, ...(v as Record<string, string | number>) };
    } else {
      next[k] = v;
    }
  }
  return next as unknown as AnyItem;
}

function itemsOf(w: Widget): AnyItem[] | null {
  if (!isRowWidgetType(w.type)) return null;
  const items = (w.data as { items?: unknown }).items;
  return Array.isArray(items) ? (items as AnyItem[]) : [];
}

function withItems(w: Widget, items: AnyItem[]): Widget {
  return { ...w, data: { ...w.data, items } } as Widget;
}

export function patchItemIn(w: Widget, itemId: string, patch: ItemPatch): Widget {
  const items = itemsOf(w);
  if (!items) return w;
  return withItems(
    w,
    items.map((it) => (it.id === itemId ? applyItemPatch(it, patch) : it)),
  );
}

export function removeItemIn(w: Widget, itemId: string): Widget {
  const items = itemsOf(w);
  if (!items) return w;
  return withItems(
    w,
    items.filter((it) => it.id !== itemId),
  );
}

export function appendItemIn(w: Widget, item: AnyItem): Widget {
  const items = itemsOf(w);
  if (!items || items.some((it) => it.id === item.id)) return w;
  return withItems(w, [...items, item]);
}
