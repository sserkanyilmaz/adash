import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { v1GridToPixels } from '../shared/types';
import { createApp, type AdashApp } from './index';
import { SCHEMA_VERSION } from './db';

let tmp: string | undefined;
let current: AdashApp | undefined;

afterEach(() => {
  current?.close();
  current = undefined;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = undefined;
});

/** Exactly the v1 schema (server/db.ts before v2), user_version left at 0. */
function makeV1Db(path: string) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS widgets (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    w INTEGER NOT NULL,
    h INTEGER NOT NULL,
    config TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  const ins = db.prepare(
    'INSERT INTO widgets (id, type, title, x, y, w, h, config, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  // Insertion (rowid) order deliberately differs from id and y,x order.
  ins.run(
    'profits',
    'log',
    'Daily Profits',
    4,
    2,
    4,
    4,
    JSON.stringify({ unit: '$', showTotal: true, showChart: true }),
    JSON.stringify({ items: [{ id: 'aaaa1111', date: 'Nov 12', label: 'LP', amount: -150 }, { id: 'bbbb2222', date: 'Nov 13', label: 'BTC 50x', amount: 3500 }] }),
    '2026-11-01T00:00:00.000Z',
    '2026-11-02T00:00:00.000Z',
  );
  ins.run('balance', 'stat', 'Balance', 0, 0, 3, 2, '{}', JSON.stringify({ value: 1200, label: 'USD' }), '2026-11-03T00:00:00.000Z', '2026-11-03T00:00:00.000Z');
  ins.run('purchases', 'table', 'Purchases', 6, 0, 6, 4, JSON.stringify({ columns: ['name', 'qty'] }), JSON.stringify({ items: [{ id: 'r1', cells: { name: 'apple', qty: 3 } }] }), '2026-11-04T00:00:00.000Z', '2026-11-04T00:00:00.000Z');
  db.close();
}

const userVersion = (path: string) => {
  const db = new DatabaseSync(path);
  try {
    return Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  } finally {
    db.close();
  }
};

describe('v1 -> v2 DB migration', () => {
  it('converts grid units to pixels, adds z in rowid order, keeps every row and field', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'adash-mig-'));
    const dbPath = join(tmp, 'adash.db');
    makeV1Db(dbPath);
    expect(userVersion(dbPath)).toBe(0);

    current = createApp({ dbPath });
    const byId = Object.fromEntries(current.store.list().map((w) => [w.id, w]));
    expect(Object.keys(byId).sort()).toEqual(['balance', 'profits', 'purchases']);

    expect(byId.profits).toMatchObject({ x: 440, y: 220, w: 426, h: 426, z: 0, title: 'Daily Profits', type: 'log' });
    expect(byId.profits).toMatchObject(v1GridToPixels({ x: 4, y: 2, w: 4, h: 4 }));
    expect(byId.balance).toMatchObject({ x: 0, y: 0, w: 316, h: 206, z: 1 });
    expect(byId.purchases).toMatchObject({ x: 660, y: 0, w: 646, h: 426, z: 2 });

    expect(byId.profits.data).toEqual({
      items: [
        { id: 'aaaa1111', date: 'Nov 12', label: 'LP', amount: -150 },
        { id: 'bbbb2222', date: 'Nov 13', label: 'BTC 50x', amount: 3500 },
      ],
    });
    expect(byId.profits.config).toEqual({ unit: '$', showTotal: true, showChart: true });
    expect(byId.profits.createdAt).toBe('2026-11-01T00:00:00.000Z');
    expect(byId.profits.updatedAt).toBe('2026-11-02T00:00:00.000Z');
    expect(byId.balance.data).toEqual({ value: 1200, label: 'USD' });
    expect(byId.purchases.data).toEqual({ items: [{ id: 'r1', cells: { name: 'apple', qty: 3 } }] });

    // The migrated DB is fully usable: new widgets go right of the box, z continues.
    const res = await current.app.request('/api/widgets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'sticky', title: 'new' }),
    });
    expect(await res.json()).toMatchObject({ x: 660 + 646 + 24, y: 0, z: 3 });
    current.close();
    current = undefined;
    expect(userVersion(dbPath)).toBe(SCHEMA_VERSION);
  });

  it('is idempotent: reopening does not convert again', () => {
    tmp = mkdtempSync(join(tmpdir(), 'adash-mig-'));
    const dbPath = join(tmp, 'adash.db');
    makeV1Db(dbPath);
    createApp({ dbPath }).close();
    createApp({ dbPath }).close();
    current = createApp({ dbPath });
    const k = current.store.get('profits')!;
    expect([k.x, k.y, k.w, k.h, k.z]).toEqual([440, 220, 426, 426, 0]);
    expect(current.store.list()).toHaveLength(3);
  });

  it('v1 -> boards: every old widget lands on the default board', () => {
    tmp = mkdtempSync(join(tmpdir(), 'adash-mig-'));
    const dbPath = join(tmp, 'adash.db');
    makeV1Db(dbPath);
    current = createApp({ dbPath });
    expect(current.store.listBoards()).toMatchObject([{ id: 'main', name: 'Main', widgets: 3 }]);
    expect(current.store.list('main')).toHaveLength(3);
    expect(current.store.get('profits')!.board).toBe('main');
  });

  it('a pixel-era (version 1) DB gains boards without touching geometry', () => {
    tmp = mkdtempSync(join(tmpdir(), 'adash-mig-'));
    const dbPath = join(tmp, 'v2.db');
    const db = new DatabaseSync(dbPath);
    db.exec(
      'CREATE TABLE widgets (id TEXT PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, z INTEGER NOT NULL DEFAULT 0, config TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)',
    );
    db.prepare('INSERT INTO widgets VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run('n', 'note', 'N', -300, 40, 320, 200, 5, '{}', JSON.stringify({ text: 'x' }), '2026-11-05T00:00:00.000Z', '2026-11-05T00:00:00.000Z');
    db.exec('PRAGMA user_version = 1');
    db.close();
    createApp({ dbPath }).close();
    current = createApp({ dbPath });
    const n = current.store.get('n')!;
    expect([n.board, n.x, n.y, n.w, n.h, n.z]).toEqual(['main', -300, 40, 320, 200, 5]);
    expect(current.store.listBoards()).toHaveLength(1);
    expect(userVersion(dbPath)).toBe(SCHEMA_VERSION);
  });

  it('a fresh DB starts at the current version with a z column', () => {
    tmp = mkdtempSync(join(tmpdir(), 'adash-mig-'));
    const dbPath = join(tmp, 'new.db');
    createApp({ dbPath }).close();
    expect(userVersion(dbPath)).toBe(SCHEMA_VERSION);
    const db = new DatabaseSync(dbPath);
    const cols = (db.prepare('PRAGMA table_info(widgets)').all() as { name: string }[]).map((c) => c.name);
    db.close();
    expect(cols).toContain('z');
  });

  it('raises a 1-unit-wide v1 widget to the 120x80 minimum', () => {
    tmp = mkdtempSync(join(tmpdir(), 'adash-mig-'));
    const dbPath = join(tmp, 'thin.db');
    makeV1Db(dbPath);
    const db = new DatabaseSync(dbPath);
    db.prepare(
      'INSERT INTO widgets (id, type, title, x, y, w, h, config, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('thin', 'note', 'Thin', 1, 3, 1, 1, '{}', JSON.stringify({ text: 'x' }), '2026-11-05T00:00:00.000Z', '2026-11-05T00:00:00.000Z');
    db.close();
    current = createApp({ dbPath });
    const w = current.store.get('thin')!;
    expect([w.x, w.y, w.w, w.h, w.z]).toEqual([110, 330, 120, 96, 3]);
  });

  it('an empty v1 table migrates cleanly', () => {
    tmp = mkdtempSync(join(tmpdir(), 'adash-mig-'));
    const dbPath = join(tmp, 'empty.db');
    const db = new DatabaseSync(dbPath);
    db.exec(
      'CREATE TABLE widgets (id TEXT PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, config TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)',
    );
    db.close();
    current = createApp({ dbPath });
    expect(current.store.list()).toEqual([]);
    expect(userVersion(dbPath)).toBe(SCHEMA_VERSION);
  });
});
