import { Fragment, type ReactNode } from 'react';
import { parseMarkdown, type Inline } from '../markdown';

/** Renders note text as React elements only (no dangerouslySetInnerHTML anywhere). */
function renderInline(nodes: Inline[], keyPrefix = ''): ReactNode[] {
  return nodes.map((n, i) => {
    const key = `${keyPrefix}${i}`;
    switch (n.t) {
      case 'text': {
        const parts = n.v.split('\n');
        return (
          <Fragment key={key}>
            {parts.map((p, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {p}
              </Fragment>
            ))}
          </Fragment>
        );
      }
      case 'strong':
        return <strong key={key}>{renderInline(n.c, key + '.')}</strong>;
      case 'em':
        return <em key={key}>{renderInline(n.c, key + '.')}</em>;
      case 'code':
        return <code key={key}>{n.v}</code>;
      case 'link':
        return (
          <a
            key={key}
            href={n.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
          >
            {renderInline(n.c, key + '.')}
          </a>
        );
    }
  });
}

export function Markdown({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  return (
    <div className="md">
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'h': {
            const Tag = (`h${b.level + 2}` as 'h3' | 'h4' | 'h5');
            return <Tag key={i}>{renderInline(b.c)}</Tag>;
          }
          case 'p':
            return <p key={i}>{renderInline(b.c)}</p>;
          case 'quote':
            return <blockquote key={i}>{renderInline(b.c)}</blockquote>;
          case 'list': {
            const Tag = b.ordered ? 'ol' : 'ul';
            return (
              <Tag key={i} className={b.items.some((it) => it.task !== null) ? 'tasks' : undefined}>
                {b.items.map((it, j) => (
                  <li key={j} className={it.task === null ? undefined : it.task ? 'task done' : 'task'}>
                    {it.task !== null && <span className="check" aria-hidden="true" />}
                    <span>{renderInline(it.c)}</span>
                  </li>
                ))}
              </Tag>
            );
          }
        }
      })}
    </div>
  );
}
