import { useEffect, useRef, useState, type FormEvent } from 'react';
import { DEFAULT_CONFIG, formatShortDate, type LogItem } from '../../../shared/types';
import { EditableText } from '../components/EditableText';
import { Sparkline } from '../components/Charts';
import { fmtNumber, fmtSigned, parseNumberInput, signOf, withUnit } from '../format';
import type { WidgetProps } from './props';
import { AddButton, RowDelete } from './bits';

export function LogWidget({ widget, editing, actions }: WidgetProps<'log'>) {
  const items = widget.data.items ?? [];
  const unit = widget.config.unit ?? DEFAULT_CONFIG.log.unit;
  const showTotal = widget.config.showTotal ?? true;
  const showChart = widget.config.showChart ?? true;
  const total = items.reduce((s, it) => s + (typeof it.amount === 'number' ? it.amount : 0), 0);
  const cumulative: number[] = [0];
  for (const it of items) cumulative.push(cumulative[cumulative.length - 1] + (it.amount ?? 0));
  const tone = signOf(total);

  const listRef = useRef<HTMLDivElement>(null);
  const prevCount = useRef(items.length);
  useEffect(() => {
    if (items.length > prevCount.current && listRef.current) {
      listRef.current.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    }
    prevCount.current = items.length;
  }, [items.length]);

  const [adding, setAdding] = useState(false);

  return (
    <div className="log">
      {(showTotal || showChart) && (
        <div className="log-summary">
          {showTotal && (
            <div className="log-total">
              <div className={`num-lg tone-${tone === 'zero' ? 'neutral' : tone}`}>
                {withUnit(fmtSigned(total), unit)}
              </div>
              <div className="caption">
                Total · {items.length} {items.length === 1 ? 'entry' : 'entries'}
              </div>
            </div>
          )}
          {showChart && items.length > 0 && (
            <Sparkline values={cumulative} tone={tone === 'zero' ? 'neutral' : tone} className="log-spark" />
          )}
        </div>
      )}

      <div className="rows" ref={listRef}>
        {items.length === 0 && !adding && <div className="hint">No entries yet</div>}
        {items.map((it) => (
          <LogRow key={it.id} item={it} unit={unit} widgetId={widget.id} editing={editing} actions={actions} />
        ))}
        {adding && (
          <LogAdder
            onCancel={() => setAdding(false)}
            onSubmit={async (input) => {
              const ok = await actions.addItem(widget.id, input);
              if (ok) setAdding(false);
              return ok;
            }}
          />
        )}
      </div>
      {!adding && <AddButton label="Add row" onClick={() => setAdding(true)} />}
    </div>
  );
}

function LogRow({
  item,
  unit,
  widgetId,
  editing,
  actions,
}: {
  item: LogItem;
  unit?: string;
  widgetId: string;
  editing: boolean;
  actions: WidgetProps<'log'>['actions'];
}) {
  const amount = typeof item.amount === 'number' ? item.amount : undefined;
  const tone = amount === undefined ? 'neutral' : signOf(amount) === 'zero' ? 'neutral' : signOf(amount);
  return (
    <div className="row log-row">
      <EditableText
        className="log-date"
        value={item.date}
        ariaLabel="Date"
        onCommit={(v) => v.trim() && actions.patchItem(widgetId, item.id, { date: v.trim() })}
      />
      <div className="log-main">
        <EditableText
          className="log-label"
          value={item.label}
          ariaLabel="Description"
          placeholder="Description"
          onCommit={(v) => v.trim() && actions.patchItem(widgetId, item.id, { label: v.trim() })}
        />
        <EditableText
          className={`log-note ${item.note ? '' : 'add-note'}`}
          value={item.note ?? ''}
          placeholder="+ note"
          ariaLabel="Note"
          onCommit={(v) => actions.patchItem(widgetId, item.id, { note: v.trim() === '' ? null : v.trim() })}
        />
      </div>
      <EditableText
        className={`log-amount num tone-${tone}`}
        value={amount === undefined ? '' : String(amount)}
        display={amount === undefined ? '—' : withUnit(fmtSigned(amount), unit)}
        inputMode="decimal"
        inputClassName="right"
        ariaLabel="Amount"
        onCommit={(v) => {
          if (v.trim() === '') return actions.patchItem(widgetId, item.id, { amount: null });
          const n = parseNumberInput(v);
          if (n !== null) actions.patchItem(widgetId, item.id, { amount: n });
        }}
      />
      <RowDelete visible={editing} onClick={() => actions.deleteItem(widgetId, item.id)} />
    </div>
  );
}

function LogAdder({
  onSubmit,
  onCancel,
}: {
  onSubmit: (input: { label: string; amount?: number; date?: string; note?: string }) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const amountBad = amount.trim() !== '' && parseNumberInput(amount) === null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!label.trim() || amountBad || busy) return;
    setBusy(true);
    const n = parseNumberInput(amount);
    await onSubmit({
      label: label.trim(),
      ...(n !== null ? { amount: n } : {}),
      ...(date.trim() ? { date: date.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
  };

  return (
    <form className="adder no-drag" onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <div className="adder-line">
        <input
          autoFocus
          className="field grow"
          placeholder="Description"
          aria-label="Description"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <input
          className={`field amount ${amountBad ? 'bad' : ''}`}
          placeholder="Amount"
          aria-label="Amount"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </div>
      <div className="adder-line">
        <input
          className="field date"
          placeholder={formatShortDate(new Date())}
          aria-label="Date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <input
          className="field grow"
          placeholder="Note (optional)"
          aria-label="Note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <div className="adder-actions">
        <button type="button" className="btn-text" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn-pill" disabled={!label.trim() || amountBad || busy}>
          Add
        </button>
      </div>
      {amount.trim() !== '' && !amountBad && (
        <div className="caption preview">{fmtNumber(parseNumberInput(amount)!)}</div>
      )}
    </form>
  );
}
