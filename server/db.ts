import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_BOARD_ID,
  DEFAULT_BOARD_NAME,
  MIN_SIZE,
  V1_CELL_PX,
  V1_GAP_PX,
  type Board,
  type LayoutEntry,
  type Widget,
  type WidgetType,
} from '../shared/types';

/** PRAGMA user_version of the current schema. 0 = v1 (grid units, no z), 1 = v2 (pixels + z), 2 = boards. */
export const SCHEMA_VERSION = 2;

interface WidgetRow {
  id: string;
  board: string;
  type: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  config: string;
  data: string;
  created_at: string;
  updated_at: string;
}

function rowToWidget(r: WidgetRow): Widget {
  return {
    id: r.id,
    board: r.board ?? DEFAULT_BOARD_ID,
    type: r.type as WidgetType,
    title: r.title,
    x: Number(r.x),
    y: Number(r.y),
    w: Number(r.w),
    h: Number(r.h),
    z: Number(r.z ?? 0),
    config: JSON.parse(r.config),
    data: JSON.parse(r.data),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  } as Widget;
}

/** Thin synchronous storage layer. All SQL is parameterized. */
export class Store {
  readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA busy_timeout = 5000');
    if (dbPath !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL');
    this.migrate();
  }

  /**
   * Brings the file to SCHEMA_VERSION in one transaction. Idempotent: a DB that
   * is already at SCHEMA_VERSION is left alone.
   * - no table yet: create the v2 table.
   * - v1 table (user_version 0): add z, convert grid units to pixels
   *   (x*110, y*110, w*110-14, h*110-14), z = rowid order.
   */
  private migrate(): void {
    const version = Number((this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
    if (version >= SCHEMA_VERSION) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (version < 1) {
        const hasTable =
          this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'widgets'").get() !== undefined;
        if (!hasTable) {
          this.db.exec(`CREATE TABLE widgets (
            id TEXT PRIMARY KEY,
            type TEXT NOT NULL,
            title TEXT NOT NULL,
            x INTEGER NOT NULL,
            y INTEGER NOT NULL,
            w INTEGER NOT NULL,
            h INTEGER NOT NULL,
            z INTEGER NOT NULL DEFAULT 0,
            config TEXT NOT NULL,
            data TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )`);
        } else {
          const cols = this.db.prepare('PRAGMA table_info(widgets)').all() as unknown as { name: string }[];
          if (!cols.some((c) => c.name === 'z')) this.db.exec('ALTER TABLE widgets ADD COLUMN z INTEGER NOT NULL DEFAULT 0');
          const cell = V1_CELL_PX;
          const gap = V1_GAP_PX;
          // v1 only had the six 120x80-minimum types; a 1-unit-wide v1 widget
          // (1*110-14 = 96px) is raised to that minimum here so no row lands
          // below what the server would accept on its next write.
          this.db.exec(
            `UPDATE widgets SET
               x = x * ${cell},
               y = y * ${cell},
               w = MAX(w * ${cell} - ${gap}, ${MIN_SIZE.w}),
               h = MAX(h * ${cell} - ${gap}, ${MIN_SIZE.h}),
               z = (SELECT COUNT(*) FROM widgets AS o WHERE o.rowid < widgets.rowid)`,
          );
        }
      }
      if (version < 2) {
        // Boards: every existing widget lands on the default board.
        const cols = this.db.prepare('PRAGMA table_info(widgets)').all() as unknown as { name: string }[];
        if (!cols.some((c) => c.name === 'board')) {
          this.db.exec(`ALTER TABLE widgets ADD COLUMN board TEXT NOT NULL DEFAULT '${DEFAULT_BOARD_ID}'`);
        }
        this.db.exec('CREATE INDEX IF NOT EXISTS widgets_board ON widgets (board)');
        this.db.exec(`CREATE TABLE IF NOT EXISTS boards (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          pos INTEGER NOT NULL,
          created_at TEXT NOT NULL
        )`);
        this.db
          .prepare('INSERT OR IGNORE INTO boards (id, name, pos, created_at) VALUES (?, ?, 0, ?)')
          .run(DEFAULT_BOARD_ID, DEFAULT_BOARD_NAME, new Date().toISOString());
      }
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** All widgets, or only those of one board; back to front. */
  list(board?: string): Widget[] {
    const rows = (
      board === undefined
        ? this.db.prepare('SELECT * FROM widgets ORDER BY z, created_at, id').all()
        : this.db.prepare('SELECT * FROM widgets WHERE board = ? ORDER BY z, created_at, id').all(board)
    ) as unknown as WidgetRow[];
    return rows.map(rowToWidget);
  }

  // --- boards ---------------------------------------------------------------

  listBoards(): Board[] {
    const rows = this.db
      .prepare(
        `SELECT b.id, b.name, b.pos, b.created_at, (SELECT COUNT(*) FROM widgets w WHERE w.board = b.id) AS n
         FROM boards b ORDER BY b.pos, b.created_at, b.id`,
      )
      .all() as unknown as { id: string; name: string; pos: number; created_at: string; n: number }[];
    return rows.map((r, i) => ({ id: r.id, name: r.name, pos: i, widgets: Number(r.n), createdAt: r.created_at }));
  }

  getBoard(id: string): Board | undefined {
    return this.listBoards().find((b) => b.id === id);
  }

  boardExists(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM boards WHERE id = ?').get(id) !== undefined;
  }

  /** Appends a board after the last one. */
  insertBoard(id: string, name: string, createdAt: string): void {
    const r = this.db.prepare('SELECT COALESCE(MAX(pos), -1) + 1 AS pos FROM boards').get() as { pos: number };
    this.db.prepare('INSERT INTO boards (id, name, pos, created_at) VALUES (?, ?, ?, ?)').run(id, name, Number(r.pos), createdAt);
  }

  renameBoard(id: string, name: string): void {
    this.db.prepare('UPDATE boards SET name = ? WHERE id = ?').run(name, id);
  }

  /** Deletes a board together with its widgets, in one transaction. Returns the deleted widget ids. */
  deleteBoard(id: string): string[] {
    this.db.exec('BEGIN');
    try {
      const ids = (this.db.prepare('SELECT id FROM widgets WHERE board = ?').all(id) as { id: string }[]).map((r) => r.id);
      this.db.prepare('DELETE FROM widgets WHERE board = ?').run(id);
      this.db.prepare('DELETE FROM boards WHERE id = ?').run(id);
      this.db.exec('COMMIT');
      return ids;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  get(id: string): Widget | undefined {
    const row = this.db.prepare('SELECT * FROM widgets WHERE id = ?').get(id) as unknown as
      | WidgetRow
      | undefined;
    return row ? rowToWidget(row) : undefined;
  }

  exists(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM widgets WHERE id = ?').get(id) !== undefined;
  }

  insert(w: Widget): void {
    this.db
      .prepare(
        `INSERT INTO widgets (id, board, type, title, x, y, w, h, z, config, data, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        w.id,
        w.board,
        w.type,
        w.title,
        w.x,
        w.y,
        w.w,
        w.h,
        w.z,
        JSON.stringify(w.config),
        JSON.stringify(w.data),
        w.createdAt,
        w.updatedAt,
      );
  }

  /** Overwrites every mutable column of an existing widget. */
  update(w: Widget): void {
    this.db
      .prepare(
        `UPDATE widgets SET board = ?, title = ?, x = ?, y = ?, w = ?, h = ?, z = ?, config = ?, data = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(w.board, w.title, w.x, w.y, w.w, w.h, w.z, JSON.stringify(w.config), JSON.stringify(w.data), w.updatedAt, w.id);
  }

  delete(id: string): boolean {
    const res = this.db.prepare('DELETE FROM widgets WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  /** Bounding box + z range of one board's widgets, or null when it has none. */
  extent(board: string): { minX: number; minY: number; maxRight: number; maxBottom: number; minZ: number; maxZ: number } | null {
    const r = this.db
      .prepare(
        'SELECT COUNT(*) AS n, MIN(x) AS minX, MIN(y) AS minY, MAX(x + w) AS maxRight, MAX(y + h) AS maxBottom, MIN(z) AS minZ, MAX(z) AS maxZ FROM widgets WHERE board = ?',
      )
      .get(board) as Record<string, number | null>;
    if (!Number(r.n)) return null;
    return {
      minX: Number(r.minX),
      minY: Number(r.minY),
      maxRight: Number(r.maxRight),
      maxBottom: Number(r.maxBottom),
      minZ: Number(r.minZ),
      maxZ: Number(r.maxZ),
    };
  }

  /**
   * Renumbers one board's z to 1..n by current order (z, then id), in one transaction.
   * Returns the new max z (0 when empty).
   */
  renumberZ(board: string): number {
    const rows = this.db.prepare('SELECT id FROM widgets WHERE board = ? ORDER BY z, id').all(board) as { id: string }[];
    const stmt = this.db.prepare('UPDATE widgets SET z = ? WHERE id = ?');
    this.db.exec('BEGIN');
    try {
      rows.forEach((r, i) => stmt.run(i + 1, r.id));
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return rows.length;
  }

  /** Applies all entries in one transaction. Caller has validated ids. */
  updateLayout(entries: LayoutEntry[], now: string): void {
    const stmt = this.db.prepare('UPDATE widgets SET x = ?, y = ?, w = ?, h = ?, z = ?, updated_at = ? WHERE id = ?');
    this.db.exec('BEGIN');
    try {
      for (const e of entries) stmt.run(e.x, e.y, e.w, e.h, e.z, now, e.id);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }
}
