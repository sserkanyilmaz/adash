/**
 * Single place that maps a widget type to its renderer and canvas metadata.
 * Nothing else in web/ should switch on widget.type to pick a component.
 *
 * Widget lanes edit only their own component file (keeping its exports);
 * the canvas reads the flags below to decide chrome, drag handle and iframe shield.
 */
import type { ComponentType } from 'react';
import {
  WIDGET_GROUPS,
  WIDGET_GROUP_OF,
  WIDGET_TYPES,
  WIDGET_TYPE_NAMES_TR,
  isRowWidgetType,
  type Widget,
  type WidgetGroup,
  type WidgetType,
} from '../../../shared/types';
import type { SettingsProps, WidgetProps } from './props';
import { WidgetSettings, hasSettings } from '../components/WidgetSettings';
import { LogWidget } from './LogWidget';
import { StatWidget } from './StatWidget';
import { ChartWidget } from './ChartWidget';
import { NoteWidget } from './NoteWidget';
import { TableWidget } from './TableWidget';
import { CustomWidget } from './CustomWidget';
import { ImageSettings, ImageWidget } from './ImageWidget';
import { EmbedSettings, EmbedWidget } from './EmbedWidget';
import { WebSettings, WebWidget } from './WebWidget';
import { LinkSettings, LinkWidget } from './LinkWidget';
import { TodoSettings, TodoWidget } from './TodoWidget';
import { StickySettings, StickyWidget } from './StickyWidget';
import { FrameSettings, FrameWidget } from './FrameWidget';
import { embedMode } from './v2/url';

export interface WidgetMeta<T extends WidgetType = WidgetType> {
  type: T;
  component: ComponentType<WidgetProps<T>>;
  /** Settings panel, or null when the type has nothing beyond inline editing. */
  settings: ComponentType<SettingsProps<T>> | null;
  nameTr: string;
  group: WidgetGroup;
  /** Short Turkish description for the add menu. */
  description: string;
  rowBased: boolean;
  /** Drag by the whole body (unless editing text) instead of only the header strip. */
  dragByBody: boolean;
  /** Renders an iframe: the canvas must cover it with a pointer shield unless selected / during drag-pan-resize. */
  hasIframe: boolean;
  /** No card chrome (no material card, no header strip); the component draws its own surface. */
  noChrome: boolean;
}

type MetaInput<T extends WidgetType> = Omit<WidgetMeta<T>, 'type' | 'nameTr' | 'group' | 'rowBased'>;

/** v1 settings sheet, used for v1 types that have settings. */
const v1Settings = <T extends WidgetType>(t: T): ComponentType<SettingsProps<T>> | null =>
  hasSettings(t) ? (WidgetSettings as ComponentType<SettingsProps<T>>) : null;

const flags = { dragByBody: false, hasIframe: false, noChrome: false };

const INPUT: { readonly [K in WidgetType]: MetaInput<K> } = {
  log: { component: LogWidget, settings: v1Settings('log'), description: 'Tarihli satırlar, işaretli tutarlar, toplam', ...flags },
  stat: { component: StatWidget, settings: v1Settings('stat'), description: 'Tek büyük sayı, değişimiyle', ...flags },
  chart: { component: ChartWidget, settings: v1Settings('chart'), description: 'Çizgi ya da sütun grafik', ...flags },
  note: { component: NoteWidget, settings: v1Settings('note'), description: 'Kısa metin, basit markdown', ...flags },
  table: { component: TableWidget, settings: v1Settings('table'), description: 'Sütunlu satırlar', ...flags },
  custom: {
    component: CustomWidget,
    settings: v1Settings('custom'),
    description: 'Ajanın yazdığı serbest HTML',
    ...flags,
    hasIframe: true,
  },
  image: {
    component: ImageWidget,
    settings: ImageSettings,
    description: 'Fotoğraf yükle, sürükle ya da yapıştır',
    dragByBody: true,
    hasIframe: false,
    noChrome: true,
  },
  embed: {
    component: EmbedWidget,
    settings: EmbedSettings,
    description: 'YouTube videosu ya da Spotify',
    ...flags,
    hasIframe: true,
  },
  web: {
    component: WebWidget,
    settings: WebSettings,
    description: 'Küçük tarayıcı: bir sayfayı panoda aç',
    ...flags,
    hasIframe: true,
  },
  link: { component: LinkWidget, settings: LinkSettings, description: 'Önizlemeli bağlantı kartı', ...flags },
  todo: { component: TodoWidget, settings: TodoSettings, description: 'İşaretlenebilir yapılacaklar listesi', ...flags },
  sticky: {
    component: StickyWidget,
    settings: StickySettings,
    description: 'Renkli kâğıt not',
    dragByBody: true,
    hasIframe: false,
    noChrome: true,
  },
  frame: {
    component: FrameWidget,
    settings: FrameSettings,
    description: 'Widgetları gruplayan başlıklı alan',
    dragByBody: true,
    hasIframe: false,
    noChrome: true,
  },
};

export const WIDGET_REGISTRY = Object.fromEntries(
  WIDGET_TYPES.map((t) => [
    t,
    { ...INPUT[t], type: t, nameTr: WIDGET_TYPE_NAMES_TR[t], group: WIDGET_GROUP_OF[t], rowBased: isRowWidgetType(t) },
  ]),
) as unknown as { readonly [K in WidgetType]: WidgetMeta<K> };

export function widgetMeta<T extends WidgetType>(type: T): WidgetMeta<T> {
  return WIDGET_REGISTRY[type] as WidgetMeta<T>;
}

/** Look up by an untrusted type string (e.g. from the wire); undefined for unknown types. */
export function findWidgetMeta(type: string): WidgetMeta | undefined {
  return (WIDGET_REGISTRY as Record<string, WidgetMeta | undefined>)[type];
}

/** Component for a widget, typed to accept any widget (the registry guarantees type match). */
export function widgetComponent(w: Widget): ComponentType<WidgetProps<WidgetType>> | undefined {
  return findWidgetMeta(w.type)?.component as ComponentType<WidgetProps<WidgetType>> | undefined;
}

export function widgetSettings(w: Widget): ComponentType<SettingsProps<WidgetType>> | null {
  return (findWidgetMeta(w.type)?.settings as ComponentType<SettingsProps<WidgetType>> | null | undefined) ?? null;
}

/** Types per add-menu group, in WIDGET_TYPES order. */
export const WIDGETS_BY_GROUP: Readonly<Record<WidgetGroup, readonly WidgetType[]>> = Object.fromEntries(
  WIDGET_GROUPS.map((g) => [g, WIDGET_TYPES.filter((t) => WIDGET_GROUP_OF[t] === g)]),
) as Record<WidgetGroup, WidgetType[]>;

/**
 * Provider of an embed widget that renders a YouTube or Spotify player. Such a
 * card runs edge to edge: no header strip, the player is the whole card, and the
 * canvas adds a grab strip and keeps the card at a size the player fills.
 * null for every other widget (including an embed that is empty or falls back to "web").
 */
export function playerProvider(w: Pick<Widget, 'type' | 'data'>): 'youtube' | 'spotify' | null {
  if (w.type !== 'embed') return null;
  const url = (w.data as { url?: unknown }).url;
  const mode = embedMode(typeof url === 'string' ? url : '');
  return mode.kind === 'player' ? mode.provider : null;
}

/**
 * How the canvas sizes a player card (geometry PlayerProvider): YouTube, a Spotify
 * track/episode (fixed 152 or 352 tall) or a Spotify list (playlist, album, artist,
 * show: may grow past 352). null when the widget is not a player.
 */
export function playerFit(w: Pick<Widget, 'type' | 'data'>): 'youtube' | 'spotify' | 'spotify-list' | null {
  if (w.type !== 'embed') return null;
  const url = (w.data as { url?: unknown }).url;
  const mode = embedMode(typeof url === 'string' ? url : '');
  if (mode.kind !== 'player') return null;
  if (mode.provider === 'youtube') return 'youtube';
  return /\/embed\/(playlist|album|artist|show)\//.test(mode.src) ? 'spotify-list' : 'spotify';
}
