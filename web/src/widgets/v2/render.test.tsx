import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { widgetMeta } from '../registry';
import { DEFAULT_SIZES, type WidgetType } from '../../../../shared/types';
const actions: any = { patchWidget() {}, addItem: async () => true, patchItem() {}, deleteItem() {}, deleteWidget() {}, createWidget: async () => null, saveLayout() {} };
const cases: [WidgetType, any][] = [
  ['image', { src: '' }], ['image', { src: 'javascript:alert(1)' }], ['image', { src: '/uploads/0123456789abcdef0123456789abcdef.png', caption: 'Deniz', fit: 'contain' }],
  ['embed', { url: '' }], ['embed', { url: 'https://youtu.be/dQw4w9WgXcQ' }], ['embed', { url: 'https://open.spotify.com/album/4uLU6hMCjMI75M1A2tKUQC' }], ['embed', { url: 'https://vimeo.com/1' }],
  ['web', { url: '' }], ['web', { url: 'https://example.com' }], ['web', { url: 'data:text/html,x' }],
  ['link', { url: '' }], ['link', { url: 'https://example.com', title: 'T', image: 'javascript:alert(1)' }],
  ['todo', { items: [] }], ['todo', { items: [{ id: 'a', text: 'x', done: true }, { id: 'b', text: 'y', done: false }] }],
  ['sticky', { text: 'merhaba', color: 'pink' }], ['sticky', { text: '' }], ['frame', { color: 'blue' }], ['frame', {}],
];
describe('v2 widgets render (SSR smoke)', () => {
  for (const [type, data] of cases) for (const editing of [false, true])
    it(`${type} ${JSON.stringify(data)} editing=${editing}`, () => {
      const C = widgetMeta(type).component as any;
      const w = { id: 'w', type, title: 'Başlık', x: 0, y: 0, ...DEFAULT_SIZES[type], z: 0, config: {}, data, updatedAt: '' };
      const html = renderToString(<C widget={w} editing={editing} actions={actions} />);
      expect(html.length).toBeGreaterThan(0);
      expect(html).not.toMatch(/(href|src)="(javascript:|data:)/);
      if (type === 'embed' && data.url.includes('youtu')) expect(html).toContain('youtube-nocookie.com/embed/dQw4w9WgXcQ');
      if (type === 'todo' && data.items.length) expect(html).toContain('1/2');
    });
});
