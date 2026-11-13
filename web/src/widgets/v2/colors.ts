import {
  CANVAS_COLORS,
  DEFAULT_FRAME_COLOR,
  DEFAULT_STICKY_COLOR,
  isCanvasColor,
  type CanvasColor,
} from '../../../../shared/types';

export const COLOR_NAMES_TR: Readonly<Record<CanvasColor, string>> = {
  yellow: 'Sarı',
  pink: 'Pembe',
  green: 'Yeşil',
  blue: 'Mavi',
  purple: 'Mor',
  gray: 'Gri',
};

export { CANVAS_COLORS };

export function stickyColor(v: unknown): CanvasColor {
  return isCanvasColor(v) ? v : DEFAULT_STICKY_COLOR;
}

export function frameColor(v: unknown): CanvasColor {
  return isCanvasColor(v) ? v : DEFAULT_FRAME_COLOR;
}
