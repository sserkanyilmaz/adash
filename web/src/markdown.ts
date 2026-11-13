/**
 * Minimal markdown -> token tree. Never produces HTML strings: the renderer
 * (Markdown.tsx) maps tokens to React elements, so note text cannot inject markup.
 * Supported: # / ## / ### headings, - / * / 1. lists, - [ ] / - [x] tasks,
 * > quotes, **bold**, *italic* / _italic_, `code`, [text](https://link), bare blank-line paragraphs.
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[] };

export type Block =
  | { t: 'h'; level: 1 | 2 | 3; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'quote'; c: Inline[] }
  | { t: 'list'; ordered: boolean; items: { task: null | boolean; c: Inline[] }[] };

const SAFE_HREF = /^(https?:\/\/|mailto:)/i;

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const rest = src.slice(i);
    if (ch === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ t: 'code', v: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (rest.startsWith('**')) {
      const end = src.indexOf('**', i + 2);
      if (end > i + 2) {
        flush();
        out.push({ t: 'strong', c: parseInline(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if ((ch === '*' || ch === '_') && src[i + 1] !== ch && src[i + 1] !== ' ') {
      const end = src.indexOf(ch, i + 1);
      const prev = i > 0 ? src[i - 1] : ' ';
      if (end > i + 1 && src[end - 1] !== ' ' && (ch === '*' || !/\w/.test(prev))) {
        flush();
        out.push({ t: 'em', c: parseInline(src.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    if (ch === '[') {
      const m = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);
      if (m && SAFE_HREF.test(m[2])) {
        flush();
        out.push({ t: 'link', href: m[2], c: parseInline(m[1]) });
        i += m[0].length;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

export function parseMarkdown(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) blocks.push({ t: 'p', c: parseInline(para.join('\n')) });
    para = [];
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '') {
      flushPara();
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    if (h) {
      flushPara();
      blocks.push({ t: 'h', level: h[1].length as 1 | 2 | 3, c: parseInline(h[2]) });
      continue;
    }
    const q = /^>\s?(.*)$/.exec(trimmed);
    if (q) {
      flushPara();
      blocks.push({ t: 'quote', c: parseInline(q[1]) });
      continue;
    }
    const ul = /^[-*•]\s+(?:\[( |x|X)\]\s+)?(.*)$/.exec(trimmed);
    const ol = ul ? null : /^\d+[.)]\s+(.*)$/.exec(trimmed);
    if (ul || ol) {
      flushPara();
      const ordered = !!ol;
      const task = ul && ul[1] !== undefined ? ul[1].toLowerCase() === 'x' : null;
      const item = { task, c: parseInline(ul ? ul[2] : ol![1]) };
      const last = blocks[blocks.length - 1];
      if (last && last.t === 'list' && last.ordered === ordered) last.items.push(item);
      else blocks.push({ t: 'list', ordered, items: [item] });
      continue;
    }
    para.push(line);
  }
  flushPara();
  return blocks;
}
