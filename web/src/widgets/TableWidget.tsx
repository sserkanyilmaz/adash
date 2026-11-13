import { useState, type FormEvent } from 'react';
import type { TableCell } from '../../../shared/types';
import { EditableText } from '../components/EditableText';
import { fmtValue, numberOrText } from '../format';
import type { WidgetProps } from './props';
import { AddButton, RowDelete } from './bits';

function parseColumns(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

export function TableWidget({ widget, editing, actions }: WidgetProps<'table'>) {
  const columns = Array.isArray(widget.config.columns) ? widget.config.columns : [];
  const items = widget.data.items ?? [];
  const [adding, setAdding] = useState(false);

  if (columns.length === 0) {
    return (
      <div className="table-setup">
        <div className="hint">Önce sütunları yaz (virgülle ayır)</div>
        <EditableText
          className="setup-field"
          value=""
          placeholder="ör. Varlık, Adet, Fiyat"
          ariaLabel="Sütunlar"
          onCommit={(v) => {
            const cols = parseColumns(v);
            if (cols.length) actions.patchWidget(widget.id, { config: { columns: cols } });
          }}
        />
      </div>
    );
  }

  // A column is numeric when every filled cell in it is a number: right-aligned like a spreadsheet.
  const numericCol = new Set(
    columns.filter((c) => {
      const vals = items.map((it) => it.cells?.[c]).filter((v) => v !== undefined && v !== '');
      return vals.length > 0 && vals.every((v) => typeof v === 'number');
    }),
  );

  return (
    <div className="table">
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c} className={numericCol.has(c) ? 'right' : undefined} scope="col">
                  {c}
                </th>
              ))}
              <th className="del-col" aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id}>
                {columns.map((c) => {
                  const v: TableCell | undefined = it.cells?.[c];
                  return (
                    <td key={c} className={numericCol.has(c) ? 'right num' : undefined}>
                      <EditableText
                        value={v === undefined ? '' : String(v)}
                        display={fmtValue(v)}
                        ariaLabel={c}
                        inputClassName={numericCol.has(c) ? 'right' : undefined}
                        onCommit={(nv) => actions.patchItem(widget.id, it.id, { cells: { [c]: numberOrText(nv) } })}
                      />
                    </td>
                  );
                })}
                <td className="del-col">
                  <RowDelete visible={editing} onClick={() => actions.deleteItem(widget.id, it.id)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {items.length === 0 && !adding && <div className="hint pad">Henüz satır yok</div>}
      </div>
      {adding ? (
        <TableAdder
          columns={columns}
          onCancel={() => setAdding(false)}
          onSubmit={async (cells) => {
            const ok = await actions.addItem(widget.id, { cells });
            if (ok) setAdding(false);
          }}
        />
      ) : (
        <AddButton label="Satır ekle" onClick={() => setAdding(true)} />
      )}
    </div>
  );
}

function TableAdder({
  columns,
  onSubmit,
  onCancel,
}: {
  columns: string[];
  onSubmit: (cells: Record<string, TableCell>) => Promise<void>;
  onCancel: () => void;
}) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const filled = columns.some((c) => (vals[c] ?? '').trim() !== '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!filled) return;
    const cells: Record<string, TableCell> = {};
    for (const c of columns) {
      const raw = (vals[c] ?? '').trim();
      if (raw !== '') cells[c] = numberOrText(raw);
    }
    void onSubmit(cells);
  };
  return (
    <form className="adder no-drag" onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <div className="adder-line wrap">
        {columns.map((c, i) => (
          <input
            key={c}
            autoFocus={i === 0}
            className="field grow"
            placeholder={c}
            aria-label={c}
            value={vals[c] ?? ''}
            onChange={(e) => setVals((v) => ({ ...v, [c]: e.target.value }))}
          />
        ))}
      </div>
      <div className="adder-actions">
        <button type="button" className="btn-text" onClick={onCancel}>
          Vazgeç
        </button>
        <button type="submit" className="btn-pill" disabled={!filled}>
          Ekle
        </button>
      </div>
    </form>
  );
}
