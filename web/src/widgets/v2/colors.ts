import {
  CANVAS_COLORS,
  DEFAULT_FRAME_COLOR,
  DEFAULT_STICKY_COLOR,
  isCanvasColor,
  type CanvasColor,
} from '../../../../shared/types';

export const COLOR_NAMES: Readonly<Record<CanvasColor, string>> = {
  yellow: 'Yellow',
  pink: 'Pink',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
  gray: 'Gray',
};

export { CANVAS_COLORS };

export function stickyColor(v: unknown): CanvasColor {
  return isCanvasColor(v) ? v : DEFAULT_STICKY_COLOR;
}

export function frameColor(v: unknown): CanvasColor {
  return isCanvasColor(v) ? v : DEFAULT_FRAME_COLOR;
}
