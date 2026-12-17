import { useEffect, useState } from 'react';
import type { WidgetProps } from './props';
import { LiveCard } from './sdk/LiveCard';
import './sdk/sdk.css';

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** The iframe's own prefers-color-scheme does not reliably follow the page, so the page tells it. */
function useDark(): boolean {
  const [dark, setDark] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(DARK_QUERY).matches);
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const mq = matchMedia(DARK_QUERY);
    const on = () => setDark(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return dark;
}

/**
 * Base styles for fragments. Prepended only when the agent sent a fragment
 * (no <html>/<!doctype>), so full documents stay untouched.
 */
function base(dark: boolean): string {
  const scheme = dark ? 'dark' : 'light';
  const color = dark ? '#f5f5f7' : '#1d1d1f';
  return `<!doctype html><html data-theme="${scheme}"><head><meta charset="utf-8"><meta name="color-scheme" content="${scheme}"><style>
html,body{margin:0;height:100%;background:transparent;color-scheme:${scheme};font:14px/1.4 -apple-system,"SF Pro Text",system-ui,sans-serif;font-variant-numeric:tabular-nums;color:${color}}
body{padding:0;box-sizing:border-box;overflow:auto}
</style></head><body>`;
}

function toDoc(html: string, dark: boolean): string {
  return /<!doctype|<html[\s>]/i.test(html) ? html : `${base(dark)}${html}</body></html>`;
}

/**
 * Agent-supplied HTML. Rendered ONLY inside a sandboxed iframe with
 * allow-scripts and never allow-same-origin, so it cannot read the page,
 * its cookies or storage, or call the API with the user's origin.
 */
export function CustomWidget({ widget, editing }: WidgetProps<'custom'>) {
  const dark = useDark();
  const html = typeof widget.data.html === 'string' ? widget.data.html : '';
  // Live JS card: SDK bootstrap + data.js, still sandbox="allow-scripts" only (see sdk/).
  if (typeof widget.data.js === 'string' && widget.data.js.trim()) {
    return <LiveCard widget={widget} dark={dark} editing={editing} />;
  }
  if (!html.trim()) {
    return (
      <div className="custom-empty">
        <div className="hint">This widget's HTML is empty.</div>
        <code className="cli">adash html {widget.id} page.html</code>
      </div>
    );
  }
  return (
    <iframe
      className="custom-frame"
      title={widget.title}
      sandbox="allow-scripts"
      srcDoc={toDoc(html, dark)}
      referrerPolicy="no-referrer"
    />
  );
}
