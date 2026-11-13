import { describe, expect, it } from 'vitest';
import {
  CANVAS_COLORS,
  DEFAULT_CONFIG,
  DEFAULT_DATA,
  DEFAULT_SIZES,
  MIN_SIZES,
  ROW_WIDGET_TYPES,
  UPLOAD_EXT,
  UPLOAD_MIME_TYPES,
  UPLOAD_NAME_PATTERN,
  WIDGET_GROUP_OF,
  WIDGET_GROUPS,
  WIDGET_ID_PATTERN,
  WIDGET_TYPES,
  WIDGET_TYPE_NAMES_TR,
  formatTrDate,
  isCanvasColor,
  isRowWidgetType,
  isUploadMimeType,
  isWidgetType,
  v1GridToPixels,
  type CreateWidgetBody,
  type ItemPatch,
  type LayoutItemInput,
  type Widget,
} from './types';

describe('shared contract', () => {
  it('has 13 types with names, groups, defaults and min sizes', () => {
    expect(WIDGET_TYPES).toHaveLength(13);
    for (const t of WIDGET_TYPES) {
      expect(WIDGET_TYPE_NAMES_TR[t]).toBeTruthy();
      expect(WIDGET_GROUPS).toContain(WIDGET_GROUP_OF[t]);
      expect(DEFAULT_CONFIG[t]).toBeTypeOf('object');
      expect(DEFAULT_DATA[t]).toBeTypeOf('object');
      expect(DEFAULT_SIZES[t].w).toBeGreaterThanOrEqual(MIN_SIZES[t].w);
      expect(DEFAULT_SIZES[t].h).toBeGreaterThanOrEqual(MIN_SIZES[t].h);
    }
    for (const g of WIDGET_GROUPS) expect(WIDGET_TYPES.some((t) => WIDGET_GROUP_OF[t] === g)).toBe(true);
  });

  it('uses the SPEC-v2 pixel sizes', () => {
    expect(DEFAULT_SIZES.log).toEqual({ w: 420, h: 440 });
    expect(DEFAULT_SIZES.stat).toEqual({ w: 300, h: 200 });
    expect(DEFAULT_SIZES.link).toEqual({ w: 340, h: 120 });
    expect(MIN_SIZES.note).toEqual({ w: 120, h: 80 });
    expect(MIN_SIZES.sticky).toEqual({ w: 60, h: 60 });
    expect(MIN_SIZES.frame).toEqual({ w: 60, h: 60 });
    expect(MIN_SIZES.image).toEqual({ w: 60, h: 60 });
  });

  it('migrates v1 grid units to pixels', () => {
    expect(v1GridToPixels({ x: 4, y: 2, w: 4, h: 4 })).toEqual({ x: 440, y: 220, w: 426, h: 426 });
    expect(v1GridToPixels({ x: 0, y: 0, w: 1, h: 1 })).toEqual({ x: 0, y: 0, w: 96, h: 96 });
  });

  it('row-based types include todo', () => {
    expect([...ROW_WIDGET_TYPES]).toEqual(['log', 'chart', 'table', 'todo']);
    expect(isRowWidgetType('todo')).toBe(true);
    expect(isRowWidgetType('sticky')).toBe(false);
  });

  it('formats Turkish dates as "D MMMM"', () => {
    expect(formatTrDate(new Date(2026, 10, 12))).toBe('12 Kasım');
    expect(formatTrDate(new Date(2026, 1, 3))).toBe('3 Şubat');
  });

  it('guards and id pattern', () => {
    expect(isWidgetType('log')).toBe(true);
    expect(isWidgetType('frame')).toBe(true);
    expect(isWidgetType('nope')).toBe(false);
    expect(isRowWidgetType('stat')).toBe(false);
    expect(isCanvasColor('pink')).toBe(true);
    expect(isCanvasColor('red')).toBe(false);
    expect(CANVAS_COLORS).toContain('yellow');
    expect(WIDGET_ID_PATTERN.test('karlar')).toBe(true);
    expect(WIDGET_ID_PATTERN.test('gunluk-karlar-2')).toBe(true);
    expect(WIDGET_ID_PATTERN.test('Bad_Id')).toBe(false);
    expect(WIDGET_ID_PATTERN.test('-x')).toBe(false);
  });

  it('upload constants agree with each other', () => {
    for (const t of UPLOAD_MIME_TYPES) {
      expect(isUploadMimeType(t)).toBe(true);
      expect(UPLOAD_NAME_PATTERN.test(`${'0'.repeat(32)}.${UPLOAD_EXT[t]}`)).toBe(true);
    }
    expect(isUploadMimeType('image/svg+xml')).toBe(false);
    expect(UPLOAD_NAME_PATTERN.test(`${'0'.repeat(32)}.svg`)).toBe(false);
    expect(UPLOAD_NAME_PATTERN.test('../etc/passwd')).toBe(false);
  });

  it('narrows the Widget union on type (compile-time check)', () => {
    const body: CreateWidgetBody = { type: 'log', title: 'Günlük Kârlar', id: 'karlar', config: { unit: '$' } };
    const sticky: CreateWidgetBody = { type: 'sticky', title: 'Not', x: -200, y: 40, data: { text: 'hi', color: 'pink' } };
    const w = {
      id: 'karlar', type: 'log', title: 'x', x: 0, y: 0, w: 420, h: 440, z: 1,
      config: { unit: '$' }, data: { items: [{ id: 'a1', date: '12 Kasım', label: 'LP', amount: -150 }] },
      createdAt: '', updatedAt: '',
    } as Widget;
    let total = 0;
    if (w.type === 'log') total = w.data.items.reduce((s, i) => s + (i.amount ?? 0), 0);
    const todoPatch: ItemPatch<'todo'> = { done: true };
    const move: LayoutItemInput = { id: 'karlar', z: 5 };
    expect(body.type).toBe('log');
    expect(sticky.type).toBe('sticky');
    expect(total).toBe(-150);
    expect(todoPatch.done).toBe(true);
    expect(move.x).toBeUndefined();
  });
});
