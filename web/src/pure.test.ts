import { describe, expect, it } from 'vitest';
import { fmtSigned, fmtNumber, parseNumberInput, withUnit, numberOrText, MINUS } from './format';
import { parseInline, parseMarkdown } from './markdown';
import { applyItemPatch, applyWidgetPatch, appendItemIn, patchItemIn, removeItemIn } from './optimistic';
import type { LogWidget, TodoWidget, Widget } from '../../shared/types';

describe('format', () => {
  it('formats the target scenario total in en-US style', () => {
    expect(withUnit(fmtSigned(-150 + 3500), '$')).toBe('+3,350 $');
    expect(fmtSigned(-150)).toBe(`${MINUS}150`);
    expect(fmtSigned(0)).toBe('0');
    expect(fmtNumber(1234.5)).toBe('1,234.5');
  });

  it('parses typed numbers en-US first, comma decimals still accepted', () => {
    expect(parseNumberInput('3500')).toBe(3500);
    expect(parseNumberInput('-150')).toBe(-150);
    expect(parseNumberInput('−150')).toBe(-150);
    expect(parseNumberInput('+20')).toBe(20);
    expect(parseNumberInput('3,5')).toBe(3.5);
    expect(parseNumberInput('3.5')).toBe(3.5);
    expect(parseNumberInput('3.500')).toBe(3.5);
    expect(parseNumberInput('1,234')).toBe(1234);
    expect(parseNumberInput('1.234.567')).toBe(1234567);
    expect(parseNumberInput('3.500,25')).toBe(3500.25);
    expect(parseNumberInput('1,250.5')).toBe(1250.5);
    expect(parseNumberInput('1 250')).toBe(1250);
    expect(parseNumberInput('abc')).toBeNull();
    expect(parseNumberInput('')).toBeNull();
    expect(numberOrText('Open')).toBe('Open');
    expect(numberOrText('42')).toBe(42);
  });
});

describe('markdown', () => {
  it('turns html-looking text into plain text tokens', () => {
    const blocks = parseMarkdown('<img src=x onerror=alert(1)> **bold**');
    expect(blocks).toHaveLength(1);
    const p = blocks[0];
    expect(p.t).toBe('p');
    if (p.t !== 'p') return;
    expect(p.c[0]).toEqual({ t: 'text', v: '<img src=x onerror=alert(1)> ' });
    expect(p.c[1]).toEqual({ t: 'strong', c: [{ t: 'text', v: 'bold' }] });
  });

  it('refuses javascript: links', () => {
    expect(parseInline('[x](javascript:alert(1))').every((n) => n.t === 'text')).toBe(true);
    expect(parseInline('[x](https://a.b)')[0]).toMatchObject({ t: 'link', href: 'https://a.b' });
  });

  it('parses headings, lists and tasks', () => {
    const b = parseMarkdown('# Title\n- one\n- [x] two\n\nparagraph');
    expect(b.map((x) => x.t)).toEqual(['h', 'list', 'p']);
    const list = b[1];
    if (list.t === 'list') expect(list.items.map((i) => i.task)).toEqual([null, true]);
  });
});

describe('optimistic', () => {
  const log: LogWidget = {
    id: 'profits',
    board: 'main',
    type: 'log',
    title: 'Daily Profits',
    x: 0,
    y: 0,
    w: 4,
    h: 4,
    z: 0,
    config: { unit: '$' },
    data: { items: [{ id: 'i1', date: 'Nov 12', label: 'LP', amount: -150, note: 'n' }] },
    createdAt: '',
    updatedAt: '',
  };

  it('removes log fields on null and merges table cells', () => {
    const it0 = log.data.items[0];
    expect(applyItemPatch(it0, { amount: null, note: null })).toEqual({ id: 'i1', date: 'Nov 12', label: 'LP' });
    expect(applyItemPatch({ id: 't', cells: { a: 1, b: 'x' } }, { cells: { b: 'y' } })).toEqual({
      id: 't',
      cells: { a: 1, b: 'y' },
    });
  });

  it('appends/removes items and shallow-merges data', () => {
    const w2 = appendItemIn(log, { id: 'i2', date: 'Nov 13', label: 'BTC 50x', amount: 3500 }) as LogWidget;
    expect(w2.data.items.map((i) => i.id)).toEqual(['i1', 'i2']);
    expect((removeItemIn(w2, 'i1') as LogWidget).data.items.map((i) => i.id)).toEqual(['i2']);
    const patched = applyWidgetPatch(log as Widget, { title: 'X', config: { showChart: false } }) as LogWidget;
    expect(patched.title).toBe('X');
    expect(patched.config).toEqual({ unit: '$', showChart: false });
  });

  it('applies pixel geometry and z from a widget patch', () => {
    const moved = applyWidgetPatch(log as Widget, { x: -240, y: 16, w: 420, h: 440, z: 7 });
    expect(moved).toMatchObject({ x: -240, y: 16, w: 420, h: 440, z: 7 });
    expect(log.z).toBe(0);
  });

  it('toggles and edits todo rows', () => {
    const todo: TodoWidget = {
      ...(log as unknown as TodoWidget),
      id: 'todo',
      type: 'todo',
      config: {},
      data: { items: [{ id: 'a', text: 'Taxes', done: false }] },
    };
    const done = patchItemIn(todo, 'a', { done: true }) as TodoWidget;
    expect(done.data.items[0]).toEqual({ id: 'a', text: 'Taxes', done: true });
    const added = appendItemIn(done, { id: 'b', text: '', done: false }) as TodoWidget;
    expect(added.data.items.map((i) => i.id)).toEqual(['a', 'b']);
  });
});
