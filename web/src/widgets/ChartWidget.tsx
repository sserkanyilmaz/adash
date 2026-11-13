import { useState, type FormEvent } from 'react';
import { BarChart, LineChart, type SeriesPoint } from '../components/Charts';
import { EditableText } from '../components/EditableText';
import { fmtNumber, fmtSigned, parseNumberInput, signOf, withUnit } from '../format';
import type { WidgetProps } from './props';
import { AddButton, RowDelete } from './bits';

export function ChartWidget({ widget, actions }: WidgetProps<'chart'>) {
  const items = widget.data.items ?? [];
  const kind = widget.config.kind === 'bar' ? 'bar' : 'line';
  const unit = widget.config.unit;
  const [hover, setHover] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const points: SeriesPoint[] = items.map((it) => ({ id: it.id, label: it.x, value: it.y }));
  const selected = selectedId ? items.find((it) => it.id === selectedId) : undefined;
  const focusIdx = hover ?? (selected ? items.indexOf(selected) : items.length - 1);
  const focus = items[focusIdx];
  const first = items[0];
  // Line: change since the first point. Bar (e.g. weekly PnL): the sum is what matters.
  const change = kind === 'line' && items.length > 1 && focus && first ? focus.y - first.y : null;
  const total = kind === 'bar' && items.length > 1 ? items.reduce((s, it) => s + it.y, 0) : null;

  const Chart = kind === 'bar' ? BarChart : LineChart;

  return (
    <div className="chart">
      <div className="chart-head">
        {focus ? (
          <>
            <span className="num-lg">{withUnit(fmtNumber(focus.y), unit)}</span>
            <span className="caption">
              {focus.x}
              {change !== null && hover === null && !selected && (
                <span className={`chart-change tone-${signOf(change) === 'zero' ? 'neutral' : 'accent-muted'}`}>
                  {' · '}
                  {fmtSigned(change)}
                </span>
              )}
              {total !== null && hover === null && !selected && (
                <span className={`chart-change tone-${signOf(total) === 'pos' ? 'pos' : signOf(total) === 'neg' ? 'neg' : 'neutral'}`}>
                  {' · Toplam '}
                  {withUnit(fmtSigned(total), unit)}
                </span>
              )}
            </span>
          </>
        ) : (
          <span className="hint">Henüz veri yok</span>
        )}
      </div>
      {items.length > 0 && (
        <Chart points={points} selectedId={selectedId} onSelect={setSelectedId} onHover={setHover} />
      )}
      {selected && (
        <div className="row chart-edit no-drag">
          <EditableText
            className="chart-x"
            value={selected.x}
            ariaLabel="Etiket"
            onCommit={(v) => v.trim() && actions.patchItem(widget.id, selected.id, { x: v.trim() })}
          />
          <EditableText
            className="num chart-y"
            value={String(selected.y)}
            display={withUnit(fmtNumber(selected.y), unit)}
            inputMode="decimal"
            inputClassName="right"
            ariaLabel="Değer"
            onCommit={(v) => {
              const n = parseNumberInput(v);
              if (n !== null) actions.patchItem(widget.id, selected.id, { y: n });
            }}
          />
          <RowDelete
            visible
            onClick={() => {
              actions.deleteItem(widget.id, selected.id);
              setSelectedId(null);
            }}
          />
        </div>
      )}
      {adding ? (
        <ChartAdder
          onCancel={() => setAdding(false)}
          onSubmit={async (x, y) => {
            const ok = await actions.addItem(widget.id, { x, y });
            if (ok) setAdding(false);
          }}
        />
      ) : (
        !selected && <AddButton label="Nokta ekle" onClick={() => setAdding(true)} />
      )}
    </div>
  );
}

/** Line / bar switch, shown in the card header while editing. */
export function ChartKindToggle({ widget, actions }: WidgetProps<'chart'>) {
  const kind = widget.config.kind === 'bar' ? 'bar' : 'line';
  return (
    <div className="segmented no-drag" role="radiogroup" aria-label="Grafik türü">
      {(
        [
          ['line', 'Çizgi'],
          ['bar', 'Sütun'],
        ] as const
      ).map(([k, name]) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={kind === k}
          className={kind === k ? 'on' : ''}
          onClick={() => kind !== k && actions.patchWidget(widget.id, { config: { kind: k } })}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

function ChartAdder({ onSubmit, onCancel }: { onSubmit: (x: string, y: number) => Promise<void>; onCancel: () => void }) {
  const [x, setX] = useState('');
  const [y, setY] = useState('');
  const n = parseNumberInput(y);
  const ok = x.trim() !== '' && n !== null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ok) void onSubmit(x.trim(), n);
  };
  return (
    <form className="adder no-drag" onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <div className="adder-line">
        <input autoFocus className="field grow" placeholder="Etiket (ör. Pzt)" aria-label="Etiket" value={x} onChange={(e) => setX(e.target.value)} />
        <input
          className={`field amount ${y.trim() && n === null ? 'bad' : ''}`}
          placeholder="Değer"
          aria-label="Değer"
          inputMode="decimal"
          value={y}
          onChange={(e) => setY(e.target.value)}
        />
        <button type="button" className="btn-text" onClick={onCancel}>
          Vazgeç
        </button>
        <button type="submit" className="btn-pill" disabled={!ok}>
          Ekle
        </button>
      </div>
    </form>
  );
}
