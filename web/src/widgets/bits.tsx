/** Small shared pieces used by several widget renderers. */

export function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="add-row no-drag" onClick={onClick} aria-label={label}>
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <path d="M7 2.5v9M2.5 7h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <span>{label}</span>
    </button>
  );
}

export function RowDelete({ onClick, visible }: { onClick: () => void; visible: boolean }) {
  return (
    <button
      type="button"
      className={`row-del no-drag ${visible ? 'show' : ''}`}
      aria-label="Delete row"
      title="Delete"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    </button>
  );
}
