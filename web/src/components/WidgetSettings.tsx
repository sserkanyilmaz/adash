import { useState, type FormEvent } from 'react';
import type { UpdateWidgetBody, Widget } from '../../../shared/types';
import type { Actions } from '../useDashboard';
import { parseNumberInput } from '../format';

/** Widget types that have settings beyond what is editable inline. */
export function hasSettings(type: Widget['type']): boolean {
  return type !== 'note';
}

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

/**
 * Per-widget settings sheet (edit mode): everything an agent can set through the
 * CLI/API config, editable by hand. One save = one PATCH; `null` removes a key.
 */
export function WidgetSettings({ widget, actions, onClose }: { widget: Widget; actions: Actions; onClose: () => void }) {
  const cfg = widget.config as unknown as Record<string, unknown>;
  const data = widget.data as unknown as Record<string, unknown>;
  const [unit, setUnit] = useState(
    String((widget.type === 'stat' ? data.unit : cfg.unit) ?? (widget.type === 'log' ? '$' : '')),
  );
  const [showTotal, setShowTotal] = useState(cfg.showTotal !== false);
  const [showChart, setShowChart] = useState(cfg.showChart !== false);
  const [delta, setDelta] = useState(typeof data.delta === 'number' ? String(data.delta) : '');
  const [columns, setColumns] = useState(Array.isArray(cfg.columns) ? (cfg.columns as string[]).join(', ') : '');
  const [html, setHtml] = useState(typeof data.html === 'string' ? data.html : '');

  const deltaNum = delta.trim() === '' ? null : parseNumberInput(delta);
  const deltaBad = delta.trim() !== '' && deltaNum === null;
  const unitVal = unit.trim();

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (deltaBad) return;
    let body: Record<string, unknown> | null = null;
    switch (widget.type) {
      case 'log':
        body = { config: { unit: unitVal, showTotal, showChart } };
        break;
      case 'chart':
        body = { config: { unit: unitVal || null } };
        break;
      case 'stat':
        body = { data: { unit: unitVal || null, delta: deltaNum } };
        break;
      case 'table': {
        const cols = parseColumns(columns);
        if (cols.length) body = { config: { columns: cols } };
        break;
      }
      case 'custom':
        body = { data: { html } };
        break;
    }
    if (body) actions.patchWidget(widget.id, body as UpdateWidgetBody);
    onClose();
  };

  return (
    <form
      className="settings no-drag"
      role="dialog"
      aria-label={`${widget.title} ayarları`}
      onSubmit={save}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className="settings-title">Ayarlar</div>
      <div className="settings-fields">
        {(widget.type === 'log' || widget.type === 'chart' || widget.type === 'stat') && (
          <label className="settings-row">
            <span>Birim</span>
            <input
              className="field"
              value={unit}
              maxLength={20}
              placeholder="ör. $, ₺, %"
              onChange={(e) => setUnit(e.target.value)}
            />
          </label>
        )}
        {widget.type === 'stat' && (
          <label className="settings-row">
            <span>Değişim</span>
            <input
              className={`field ${deltaBad ? 'bad' : ''}`}
              value={delta}
              inputMode="decimal"
              placeholder="ör. -3,5 (boş = yok)"
              onChange={(e) => setDelta(e.target.value)}
            />
          </label>
        )}
        {widget.type === 'log' && (
          <>
            <label className="settings-check">
              <input type="checkbox" checked={showTotal} onChange={(e) => setShowTotal(e.target.checked)} />
              <span>Toplamı göster</span>
            </label>
            <label className="settings-check">
              <input type="checkbox" checked={showChart} onChange={(e) => setShowChart(e.target.checked)} />
              <span>Grafiği göster</span>
            </label>
          </>
        )}
        {widget.type === 'table' && (
          <label className="settings-row column">
            <span>Sütunlar (virgülle)</span>
            <input className="field" value={columns} placeholder="ör. Varlık, Adet, Fiyat" onChange={(e) => setColumns(e.target.value)} />
            <span className="settings-note">Hücreler sütun adıyla eşleşir; adı değişen sütunun eski değerleri silinmez.</span>
          </label>
        )}
        {widget.type === 'custom' && (
          <label className="settings-row column">
            <span>HTML</span>
            <textarea className="field code" value={html} rows={8} spellCheck={false} onChange={(e) => setHtml(e.target.value)} />
          </label>
        )}
      </div>
      <div className="confirm-actions">
        <button type="button" className="btn-text" onClick={onClose}>
          Vazgeç
        </button>
        <button type="submit" className="btn-pill" disabled={deltaBad}>
          Kaydet
        </button>
      </div>
    </form>
  );
}
