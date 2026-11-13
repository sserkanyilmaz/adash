import type { Widget, WidgetType } from '../../../shared/types';
import type { Actions } from '../useDashboard';

export interface WidgetProps<T extends WidgetType> {
  widget: Widget<T>;
  /**
   * v1: board-wide edit mode. v2 has no edit mode; the canvas passes true while
   * this widget is selected (so inline title/settings affordances may show).
   */
  editing: boolean;
  actions: Actions;
}

/** Props of a per-type settings panel (opened from the widget's chrome). */
export interface SettingsProps<T extends WidgetType> {
  widget: Widget<T>;
  actions: Actions;
  onClose: () => void;
}
