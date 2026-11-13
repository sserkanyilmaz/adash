import { EditableText } from '../components/EditableText';
import { fmtCompact, fmtNumber, fmtSigned, fmtValue, numberOrText, signOf } from '../format';
import type { CSSProperties } from 'react';
import type { WidgetProps } from './props';

/** Above this many characters the full number cannot be read in a widget; show the compact form (full value in the tooltip). */
const COMPACT_AFTER = 9;

export function StatWidget({ widget, actions }: WidgetProps<'stat'>) {
  const { value, label, delta, unit } = widget.data;
  const isNum = typeof value === 'number';
  const deltaNum = typeof delta === 'number' && Number.isFinite(delta) ? delta : undefined;
  const dTone = deltaNum === undefined ? 'neutral' : signOf(deltaNum) === 'zero' ? 'neutral' : signOf(deltaNum);
  const full = fmtValue(value);
  const shown = isNum && full.length > COMPACT_AFTER ? fmtCompact(value) : full;
  // Font size depends on how many characters must fit (the unit renders at 0.45em).
  const len = Math.max(3, shown.length + (unit ? unit.length * 0.5 + 0.3 : 0));
  const style = { '--len': len } as CSSProperties;

  return (
    <div className="stat">
      <div className="stat-value-wrap" style={style} title={shown !== full ? `${full}${unit ? ` ${unit}` : ''}` : undefined}>
        <EditableText
          className={`stat-value ${isNum ? 'num' : 'text'}`}
          value={value === undefined || value === null ? '' : String(value)}
          display={
            <>
              {shown}
              {unit ? <span className="stat-unit">{unit}</span> : null}
            </>
          }
          inputMode={isNum ? 'decimal' : 'text'}
          inputClassName="stat-input"
          ariaLabel="Değer"
          onCommit={(v) => actions.patchWidget(widget.id, { data: { value: numberOrText(v) } })}
        />
      </div>
      <div className="stat-foot">
        {deltaNum !== undefined && (
          <span className={`stat-delta tone-${dTone}`}>
            <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true" className={deltaNum < 0 ? 'down' : ''}>
              {deltaNum === 0 ? <circle cx="5" cy="5" r="2.5" fill="currentColor" /> : <path d="M5 1.5L9 8H1z" fill="currentColor" />}
            </svg>
            {deltaNum === 0 ? fmtNumber(0) : fmtSigned(deltaNum)}
          </span>
        )}
        <EditableText
          className="stat-label"
          value={label ?? ''}
          placeholder="Etiket ekle"
          ariaLabel="Etiket"
          onCommit={(v) => actions.patchWidget(widget.id, { data: { label: v.trim() } })}
        />
      </div>
    </div>
  );
}
