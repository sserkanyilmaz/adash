/**
 * The free-form infinite board (docs/ARCHITECTURE.md).
 *
 * - World layer: one div with transform translate(x,y) scale(zoom); widgets are
 *   absolutely positioned in world pixels inside it.
 * - Viewport lives in a tiny external store and is written to the DOM in rAF,
 *   so panning and zooming never re-render React.
 * - Drag/resize write element styles directly and commit to React state (and a
 *   debounced PUT /api/layout) on pointerup.
 * Hand-written pointer handling; no pan/zoom or canvas library.
 */
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  DEFAULT_SIZES,
  WIDGET_TYPE_NAMES,
  type CreateWidgetBody,
  type LayoutItemInput,
  type Widget,
  type WidgetType,
} from '../../../shared/types';
import { ApiError, uploadImage } from '../api';
import type { Actions } from '../useDashboard';
import { AddMenu } from '../components/AddMenu';
import { usePresence } from '../components/usePresence';
import { findWidgetMeta, playerFit } from '../widgets/registry';
import { CanvasItem, SelectionFrame, applyRect, type ItemHost } from './CanvasItem';
import { ZoomControls } from './ZoomControls';
import { canScrollInside, isEditableTarget, isInteractive, naturalImageSize, prefersReducedMotion } from './dom';
import {
  DEFAULT_VIEWPORT,
  bandHits,
  boundsOf,
  bringToFront,
  dotSpacing,
  dragSet,
  fanOut,
  fitPlayerRect,
  fitViewport,
  freeSpot,
  imageFitSize,
  isCorner,
  minSizeOf,
  normalizeWheel,
  paintOrder,
  panBy,
  pinchViewport,
  placeCentered,
  playerHeightFix,
  rectFromPoints,
  resizeRect,
  screenToWorld,
  sendToBack,
  snappedDelta,
  wheelZoomFactor,
  zoomAt,
  type Corner,
  type Placed,
  type PlayerProvider,
  type Point,
  type Rect,
  type Viewport,
} from './geometry';
import { classifyText, droppedUrl, isUploadableImage, titleFromFileName, type NewWidgetSpec } from './paste';
import { pageIsPinchZoomed, probe, yieldZoomResetKey } from './pageZoom';
import { createViewportStore, loadViewport, saveViewport, type ViewportStore } from './viewport';
import { CULL_INTERVAL_MS, cullDiff, cullRect, offscreenIds } from './cull';
import {
  classifyWheel,
  gridOffset,
  inertiaStep,
  pinchZoomFactor,
  pushSample,
  releaseVelocity,
  snapToDevice,
  springDone,
  springProgress,
  tweenStep,
  type PanSample,
  type WheelBurst,
  type WheelTween,
} from './motion';
import './canvas.css';
import './perf.css';

export interface BoardHandle {
  /** Open the add menu anchored at a client point; new widgets go to the viewport center. */
  openAdd(anchor?: Point): void;
  fitAll(): void;
}

interface BoardProps {
  /** Which board this is; its viewport is remembered under this id. Constant for the life of the component. */
  boardId: string;
  widgets: Widget[];
  ready: boolean;
  actions: Actions;
  setInteracting: (v: boolean) => void;
  /** Delete with undo (the app shows the "Undo" toast and delays the real DELETE). */
  onDelete: (ids: string[]) => void;
  notify: (text: string) => void;
  onError: (msg: string, status: number) => void;
}

type Gesture =
  | {
      kind: 'press';
      pointerId: number;
      id: string;
      start: Point;
      dragZone: boolean;
      shift: boolean;
      wasSelected: boolean;
      selection: ReadonlySet<string>;
      touch: boolean;
      /**
       * Press on the shield of an unselected iframe card: the selection is applied only on
       * release or once the drag starts, so the shield stays under the pointer for the whole press.
       */
      deferSelect: boolean;
    }
  | { kind: 'drag'; pointerId: number; primary: string; start: Point; zoom: number; origin: Map<string, Rect> }
  | {
      kind: 'resize';
      pointerId: number;
      id: string;
      type: WidgetType;
      corner: Corner;
      start: Point;
      zoom: number;
      origin: Rect;
      /** Edge-to-edge player: the card keeps a size the player fills (geometry fitPlayerRect). */
      player: PlayerProvider | null;
    }
  | {
      kind: 'pan';
      pointerId: number;
      start: Point;
      startVp: Viewport;
      moved: boolean;
      shift: boolean;
      /** Recent pointer positions (screen px) for the release glide. */
      samples: PanSample[];
    }
  | { kind: 'band'; pointerId: number; start: Point; base: ReadonlySet<string>; last: string }
  | { kind: 'pinch'; ids: [number, number]; startVp: Viewport; c0: Point; d0: number };

const FIT_PAD = { top: 88, right: 48, bottom: 96, left: 48 };
const DRAG_THRESHOLD = 4;
const TOUCH_THRESHOLD = 8;
const DOUBLE_TAP_MS = 350;
const ZOOM_STEP = 1.25;
/** The viewport counts as settled this long after its last change (re-raster crisp, re-cull, write --iz). */
const SETTLE_MS = 160;
/** The dot-grid layer overhangs the board by this much on every side (>= the largest dot spacing, 24 * ZOOM_MAX). Must match perf.css. */
const GRID_INSET = 80;
/** Exit time of a deleted widget before it is dropped. Must match --dur-remove in styles.css. */
const REMOVE_MS = 180;
/** Below this zoom the board is "far": shadows drop (perf.css .board.is-far). */
const FAR_ZOOM = 0.35;

const toPlaced = (w: Widget): Placed => ({ id: w.id, type: w.type, x: w.x, y: w.y, w: w.w, h: w.h, z: w.z ?? 0 });
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/**
 * Memoized: the app re-renders for toasts and the clock; the board only needs
 * to when its own props change (they are all stable callbacks or memoized lists).
 */
export const Board = memo(
  forwardRef<BoardHandle, BoardProps>(function Board(
  { boardId, widgets, ready, actions, setInteracting, onDelete, notify, onError },
  handleRef,
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const bandRef = useRef<HTMLDivElement>(null);
  /** Board rect, refreshed on resize: reading layout in every wheel/pointer event could force a sync style+layout. */
  const rootRect = useRef<DOMRect | null>(null);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const savedViewport = useMemo(() => loadViewport(boardId), []);
  const storeRef = useRef<ViewportStore | null>(null);
  storeRef.current ??= createViewportStore(savedViewport ?? DEFAULT_VIEWPORT);
  const store = storeRef.current;

  const [selected, setSelectedState] = useState<ReadonlySet<string>>(() => new Set());
  const selectedRef = useRef(selected);
  const setSelected = useCallback((next: ReadonlySet<string>) => {
    if (sameSet(next, selectedRef.current)) return;
    selectedRef.current = next;
    setSelectedState(next);
  }, []);
  const [menu, setMenu] = useState<{ client: Point; world: Point } | null>(null);
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const settingsRef = useRef(settingsFor);
  settingsRef.current = settingsFor;

  const menuView = usePresence(menu);
  const widgetsRef = useRef(widgets);
  widgetsRef.current = widgets;

  const placed = useMemo(() => widgets.map(toPlaced), [widgets]);
  const placedRef = useRef(placed);
  placedRef.current = placed;
  const order = useMemo(() => paintOrder(placed), [placed]);

  const els = useRef(new Map<string, HTMLDivElement>());
  const selEls = useRef(new Map<string, HTMLDivElement>());
  // Add animation: a widget pops in when it mounts after the first load and was not in the last
  // committed list (created here, by an agent, or restored by undo). A full reload keeps ids: no pop.
  const booted = useRef(false);
  const committedIds = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    committedIds.current = new Set(widgets.map((w) => w.id));
    if (ready) booted.current = true;
  }, [widgets, ready]);
  const host = useMemo<ItemHost>(
    () => ({
      live: new Map(),
      register(id, el) {
        if (el) els.current.set(id, el);
        else els.current.delete(id);
      },
      registerSel(id, el) {
        if (el) selEls.current.set(id, el);
        else selEls.current.delete(id);
      },
      shouldEnter(id) {
        return booted.current && !committedIds.current.has(id);
      },
    }),
    [],
  );

  // Delete animation: mark the widgets leaving, let the exit play, then hand them to onDelete
  // (which hides them at once and offers undo). Reduced motion skips the wait.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
  const leavingRef = useRef(leaving);
  leavingRef.current = leaving;
  const deleteAnimated = useCallback(
    (ids: string[]) => {
      const todo = ids.filter((id) => !leavingRef.current.has(id));
      if (todo.length === 0) return;
      const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce) {
        onDelete(todo);
        return;
      }
      setSelected(new Set());
      setLeaving((prev) => new Set([...prev, ...todo]));
      window.setTimeout(() => {
        setLeaving((prev) => {
          const next = new Set(prev);
          for (const id of todo) next.delete(id);
          return next;
        });
        onDelete(todo);
      }, REMOVE_MS);
    },
    [onDelete, setSelected],
  );
  /** Write a live rect to a widget and its selection overlay (no React render). */
  const paint = useCallback((id: string, r: Rect) => {
    const el = els.current.get(id);
    if (el) applyRect(el, r);
    const sel = selEls.current.get(id);
    if (sel) applyRect(sel, r);
  }, []);

  const playerOf = (id: string): PlayerProvider | null => {
    const w = widgetsRef.current.find((x) => x.id === id);
    return w ? playerFit(w) : null;
  };

  // A Spotify card off its layouts (152px compact, 352px full; lists may grow) shows an empty band
  // under the player: snap it once (e.g. one created by the CLI at the old default 232px).
  const playerFixTried = useRef(new Set<string>());
  useEffect(() => {
    if (!ready) return;
    const fixes: LayoutItemInput[] = [];
    for (const w of widgets) {
      const provider = playerFit(w);
      if (!provider || host.live.has(w.id)) continue;
      const h = playerHeightFix(provider, w.h);
      const key = `${w.id}:${w.h}`;
      if (h === null || playerFixTried.current.has(key)) continue;
      playerFixTried.current.add(key);
      fixes.push({ id: w.id, h });
    }
    if (fixes.length) actions.saveLayout(fixes);
  }, [widgets, ready, actions, host]);

  const gesture = useRef<Gesture | null>(null);
  const touches = useRef(new Map<number, Point>());
  const lastPointer = useRef<Point | null>(null);
  const lastTap = useRef<{ t: number; p: Point } | null>(null);
  const spaceHeld = useRef(false);
  const gesturing = useRef(false);
  const anim = useRef(0);

  // Selection follows the widget list (remote deletes, undo-able deletes).
  useEffect(() => {
    const ids = new Set(widgets.map((w) => w.id));
    const sel = selectedRef.current;
    if ([...sel].some((id) => !ids.has(id))) setSelected(new Set([...sel].filter((id) => ids.has(id))));
  }, [widgets, setSelected]);

  useEffect(() => {
    if (settingsFor && !(selected.size === 1 && selected.has(settingsFor))) setSettingsFor(null);
  }, [selected, settingsFor]);

  // ---------------------------------------------------------------------------
  // Viewport -> DOM
  // ---------------------------------------------------------------------------

  // Off-screen culling (content-visibility: hidden; DOM, state and iframes stay alive).
  const culled = useRef<Set<string>>(new Set());
  const cull = useCallback(() => {
    const r = rootRect.current;
    const size = { w: r?.width ?? window.innerWidth, h: r?.height ?? window.innerHeight };
    const active = document.activeElement;
    const editing = active instanceof HTMLElement ? active.closest<HTMLElement>('.cv-item')?.dataset.id : undefined;
    const sel = selectedRef.current;
    const types = new Map(placedRef.current.map((p) => [p.id, p.type]));
    // Embeds may be playing audio/video: never touch them.
    const keep = (id: string) =>
      sel.has(id) || host.live.has(id) || id === settingsRef.current || id === editing || types.get(id) === 'embed';
    const next = offscreenIds(placedRef.current, cullRect(store.get(), size), keep);
    const { show } = cullDiff(culled.current, next);
    // Re-assert every hidden id (a React className update may have dropped the class); add() is a no-op when present.
    for (const id of next) els.current.get(id)?.classList.add('is-offscreen');
    for (const id of show) els.current.get(id)?.classList.remove('is-offscreen');
    culled.current = next;
  }, [host, store]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const world = worldRef.current;
    const grid = gridRef.current;
    if (!root || !world) return;
    let raf = 0;
    let saveTimer: number | undefined;
    let settleTimer: number | undefined;
    let lastZoom = Number.NaN; // zoom of the last frame written
    let worldIz = Number.NaN; // zoom whose --iz sits on .world (written only at rest)
    let settledZoom = store.get().zoom;
    let gridSpacing = Number.NaN;
    let cullAt = 0;
    let cullZoom = Number.NaN;

    const setIz = (el: HTMLElement, zoom: number) => el.style.setProperty('--iz', String(1 / zoom));
    const apply = () => {
      raf = 0;
      const v = store.get();
      const dpr = window.devicePixelRatio || 1;
      // Device-pixel snapped pan: no half-pixel text blur at zoom 1.
      world.style.transform = `translate3d(${snapToDevice(v.x, dpr)}px, ${snapToDevice(v.y, dpr)}px, 0) scale(${v.zoom})`;
      if (v.zoom !== lastZoom) {
        if (Number.isNaN(worldIz)) {
          setIz(world, v.zoom);
          worldIz = v.zoom;
        } else {
          // --iz is inherited: writing it on .world restyles every widget. While zoom moves, update only
          // its consumers (selection rings/handles and the toolbar); .world gets it once the zoom settles.
          for (const el of world.querySelectorAll<HTMLElement>(':scope > .cv-sel, :scope > .cv-toolbar')) setIz(el, v.zoom);
        }
        lastZoom = v.zoom;
        // Level of detail: far out, drop shadows (perf.css). Only on zoom change, so it is cheap.
        root.classList.toggle('is-far', v.zoom < FAR_ZOOM);
      }
      if (grid) {
        // Dots live on their own compositor layer: panning moves it with a transform (no repaint);
        // only a zoom change repaints it, via background-size.
        const s = dotSpacing(v.zoom);
        if (s !== gridSpacing) {
          grid.style.backgroundSize = `${s}px ${s}px`;
          gridSpacing = s;
        }
        const gx = snapToDevice(gridOffset(v.x, s, GRID_INSET), dpr);
        const gy = snapToDevice(gridOffset(v.y, s, GRID_INSET), dpr);
        grid.style.transform = `translate3d(${gx}px, ${gy}px, 0)`;
      }
      const now = performance.now();
      // Re-cull during long moves; at once when zooming out (that reveals more world).
      if (now - cullAt >= CULL_INTERVAL_MS || v.zoom < cullZoom * 0.9) {
        cullAt = now;
        cullZoom = v.zoom;
        cull();
      }
    };
    const settle = () => {
      settleTimer = undefined;
      const v = store.get();
      if (v.zoom !== worldIz) {
        setIz(world, v.zoom);
        worldIz = v.zoom;
      }
      settledZoom = v.zoom;
      root.classList.remove('is-moving', 'is-zooming');
      cullAt = performance.now();
      cullZoom = v.zoom;
      cull();
    };
    apply();
    const unsub = store.subscribe((v) => {
      if (!raf) raf = requestAnimationFrame(apply);
      // State classes for CSS (perf.css): promote the world while it moves, drop it at rest so text re-rasters crisp.
      root.classList.add('is-moving');
      if (v.zoom !== settledZoom) root.classList.add('is-zooming');
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(settle, SETTLE_MS);
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => saveViewport(store.get(), boardId), 250);
    });
    const measure = () => {
      rootRect.current = root.getBoundingClientRect();
    };
    measure();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(root);
    window.addEventListener('resize', measure);
    return () => {
      unsub();
      ro?.disconnect();
      window.removeEventListener('resize', measure);
      cancelAnimationFrame(raf);
      window.clearTimeout(saveTimer);
      window.clearTimeout(settleTimer);
      saveViewport(store.get(), boardId);
    };
  }, [store, cull]);

  // New/removed widgets, selection or settings changes: refresh which items are culled.
  useEffect(() => {
    cull();
  }, [placed, selected, settingsFor, cull]);

  const rect = () => rootRect.current ?? rootRef.current?.getBoundingClientRect() ?? null;
  const boardSize = () => {
    const r = rect();
    return { w: r?.width ?? window.innerWidth, h: r?.height ?? window.innerHeight };
  };
  const toLocal = (clientX: number, clientY: number): Point => {
    const r = rect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
  };
  const centerLocal = (): Point => {
    const s = boardSize();
    return { x: s.w / 2, y: s.h / 2 };
  };

  const cancelAnim = () => {
    cancelAnimationFrame(anim.current);
    anim.current = 0;
  };

  /**
   * Animate to a viewport with a critically damped spring (SwiftUI .smooth,
   * d = 0.45 s); `anchor` keeps that screen point fixed while zooming.
   * Reduced motion jumps.
   */
  const animateTo = useCallback(
    (target: Viewport, anchor?: Point) => {
      cancelAnimationFrame(anim.current);
      anim.current = 0;
      if (prefersReducedMotion()) {
        store.set(target);
        return;
      }
      const from = store.get();
      const t0 = performance.now();
      const step = (t: number) => {
        const elapsed = t - t0;
        if (springDone(elapsed)) {
          anim.current = 0;
          store.set(target);
          return;
        }
        const e = springProgress(elapsed);
        const zoom = from.zoom * Math.pow(target.zoom / from.zoom, e);
        if (anchor) store.set(zoomAt(from, anchor, zoom));
        else store.set({ zoom, x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e });
        anim.current = requestAnimationFrame(step);
      };
      anim.current = requestAnimationFrame(step);
    },
    [store],
  );

  /** Release glide after a drag-pan (never after wheel input: the OS already adds momentum there). */
  const glide = useCallback(
    (v0: Point) => {
      cancelAnimationFrame(anim.current);
      anim.current = 0;
      if ((v0.x === 0 && v0.y === 0) || prefersReducedMotion()) return;
      let v = v0;
      let last = performance.now();
      const step = (t: number) => {
        const s = inertiaStep(v, Math.min(64, t - last));
        last = t;
        v = s.v;
        store.set(panBy(store.get(), s.dx, s.dy));
        anim.current = s.done ? 0 : requestAnimationFrame(step);
      };
      anim.current = requestAnimationFrame(step);
    },
    [store],
  );

  const zoomBy = useCallback(
    (factor: number, anchor?: Point) => {
      const at = anchor ?? centerLocal();
      animateTo(zoomAt(store.get(), at, store.get().zoom * factor), at);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [animateTo, store],
  );

  const fitAll = useCallback(() => {
    const v = fitViewport(placedRef.current, boardSize(), FIT_PAD);
    animateTo(v ?? DEFAULT_VIEWPORT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animateTo]);

  const resetZoom = useCallback(() => {
    const at = centerLocal();
    animateTo(zoomAt(store.get(), at, 1), at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animateTo, store]);

  // First load in a browser with no remembered viewport: show everything.
  const didInitialFit = useRef(false);
  useEffect(() => {
    if (!ready || didInitialFit.current) return;
    didInitialFit.current = true;
    if (savedViewport || placedRef.current.length === 0) return;
    const v = fitViewport(placedRef.current, boardSize(), FIT_PAD);
    if (v) store.set(v);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // ---------------------------------------------------------------------------
  // Creating widgets
  // ---------------------------------------------------------------------------

  const create = useCallback(
    async (body: CreateWidgetBody): Promise<Widget | null> => {
      const w = await actions.createWidget(body);
      return w;
    },
    [actions],
  );

  const createSpec = useCallback(
    async (spec: NewWidgetSpec, center: Point) => {
      // Nudge off existing widgets so repeated pastes/drops never stack exactly.
      const p = freeSpot(placeCentered(center, spec.size), spec.size, placedRef.current);
      const w = await create({
        type: spec.type,
        title: spec.title,
        data: spec.data,
        x: p.x,
        y: p.y,
        w: spec.size.w,
        h: spec.size.h,
      } as CreateWidgetBody);
      if (w) setSelected(new Set([w.id]));
    },
    [create, setSelected],
  );

  const addImageFiles = useCallback(
    async (files: File[], center: Point) => {
      const imgs = files.filter((f) => isUploadableImage(f.type, f.name));
      if (imgs.length === 0) {
        if (files.length) notify('Only photos can be added (PNG, JPEG, WebP, GIF, AVIF)');
        return;
      }
      const sizes = await Promise.all(
        imgs.map(async (f) => {
          const n = await naturalImageSize(f);
          return n ? imageFitSize(n.width, n.height) : { ...DEFAULT_SIZES.image };
        }),
      );
      const taken: Rect[] = [...placedRef.current];
      const spots = fanOut(center, sizes).map((p, i) => {
        const spot = freeSpot(p, sizes[i], taken);
        taken.push({ ...spot, ...sizes[i] });
        return spot;
      });
      const total = imgs.reduce((s, f) => s + f.size, 0);
      if (imgs.length > 1 || total > 2 * 1024 * 1024) notify(`Uploading ${imgs.length} photo${imgs.length === 1 ? '' : 's'}…`);
      const made = await Promise.all(
        imgs.map(async (f, i) => {
          try {
            const up = await uploadImage(f);
            return await create({
              type: 'image',
              title: titleFromFileName(f.name),
              data: { src: up.url },
              x: spots[i].x,
              y: spots[i].y,
              w: sizes[i].w,
              h: sizes[i].h,
            });
          } catch (e) {
            if (e instanceof ApiError) onError(e.message, e.status);
            else onError(String(e), 0);
            return null;
          }
        }),
      );
      const ids = made.filter((w): w is Widget => !!w).map((w) => w.id);
      if (ids.length) setSelected(new Set(ids));
    },
    [create, notify, onError, setSelected],
  );

  const worldAt = (local: Point) => screenToWorld(store.get(), local);
  /** Where pasted things go: the last pointer position over the board, else the viewport center. */
  const pastePoint = () => worldAt(lastPointer.current ?? centerLocal());

  const openMenu = useCallback((client: Point, world: Point) => setMenu({ client, world }), []);

  const pick = useCallback(
    async (type: WidgetType) => {
      const m = menuRef.current;
      setMenu(null);
      if (!m) return;
      const size = DEFAULT_SIZES[type];
      await createSpec({ type, title: WIDGET_TYPE_NAMES[type], data: {}, size: { ...size } }, m.world);
    },
    [createSpec],
  );

  useImperativeHandle(
    handleRef,
    () => ({
      openAdd(anchor) {
        const c = centerLocal();
        const r = rect();
        const client = anchor ?? { x: c.x + (r?.left ?? 0) - 150, y: c.y + (r?.top ?? 0) - 200 };
        openMenu(client, worldAt(c));
      },
      fitAll,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openMenu, fitAll],
  );

  // ---------------------------------------------------------------------------
  // Gestures
  // ---------------------------------------------------------------------------

  const beginGesture = useCallback(
    (cls: string) => {
      const root = rootRef.current;
      if (root) root.classList.add('is-gesturing', cls);
      if (!gesturing.current) {
        gesturing.current = true;
        setInteracting(true);
        window.getSelection()?.removeAllRanges();
      }
    },
    [setInteracting],
  );

  const endGesture = useCallback(() => {
    rootRef.current?.classList.remove('is-gesturing', 'is-panning', 'is-dragging', 'is-resizing', 'is-banding');
    if (gesturing.current) {
      gesturing.current = false;
      setInteracting(false);
    }
  }, [setInteracting]);

  /** The click that follows a drag must not reach the widget (it would start title editing, toggle a checkbox…). */
  const swallowNextClick = () => {
    const stop = (e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener('click', stop, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
  };

  const commitLive = useCallback(
    (ids: Iterable<string>, origin: (id: string) => Rect | undefined) => {
      const entries: LayoutItemInput[] = [];
      for (const id of ids) {
        const r = host.live.get(id);
        host.live.delete(id);
        const o = origin(id);
        if (!r || !o) continue;
        paint(id, r);
        const e: LayoutItemInput = { id };
        if (r.x !== o.x) e.x = r.x;
        if (r.y !== o.y) e.y = r.y;
        if (r.w !== o.w) e.w = r.w;
        if (r.h !== o.h) e.h = r.h;
        if (Object.keys(e).length > 1) entries.push(e);
      }
      if (entries.length) actions.saveLayout(entries);
    },
    [actions, host, paint],
  );

  const onPointerDownCapture = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    if (target.closest('.cv-ui')) return;
    cancelAnim();
    cancelTween();
    const local = toLocal(e.clientX, e.clientY);
    lastPointer.current = local;

    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, local);
      if (touches.current.size === 2) {
        const g = gesture.current;
        if (!g || g.kind === 'pan' || (g.kind === 'press' && !g.dragZone)) {
          const [a, b] = [...touches.current.entries()];
          gesture.current = { kind: 'pinch', ids: [a[0], b[0]], startVp: store.get(), c0: mid(a[1], b[1]), d0: dist(a[1], b[1]) };
          beginGesture('is-panning');
          e.preventDefault();
        }
        return;
      }
    }
    if (gesture.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;

    const startPan = (shift: boolean) => {
      gesture.current = {
        kind: 'pan',
        pointerId: e.pointerId,
        start: local,
        startVp: store.get(),
        moved: false,
        shift,
        samples: [{ t: e.timeStamp, x: local.x, y: local.y }],
      };
    };

    // Space+drag or middle button: pan from anywhere, widgets never see it.
    if (spaceHeld.current || e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
      startPan(false);
      beginGesture('is-panning');
      return;
    }

    // Resize handles live in the selection overlay layer, above every widget.
    const handle = target.closest<HTMLElement>('[data-handle]');
    const handleFor = handle?.closest<HTMLElement>('[data-sel]')?.dataset.sel;
    const hw = handleFor ? placedRef.current.find((p) => p.id === handleFor) : undefined;
    if (handle && hw && isCorner(handle.dataset.handle) && rootRef.current?.contains(handle)) {
      e.preventDefault();
      e.stopPropagation();
      gesture.current = {
        kind: 'resize',
        pointerId: e.pointerId,
        id: hw.id,
        type: hw.type,
        corner: handle.dataset.handle,
        start: local,
        zoom: store.get().zoom,
        origin: { x: hw.x, y: hw.y, w: hw.w, h: hw.h },
        player: playerOf(hw.id),
      };
      beginGesture('is-resizing');
      rootRef.current?.setPointerCapture(e.pointerId);
      return;
    }

    const itemEl = target.closest<HTMLElement>('.cv-item');
    if (!itemEl || !rootRef.current?.contains(itemEl)) {
      // Background. Leave any open inline edit (pointerdown here never moves focus by itself).
      const active = document.activeElement;
      if (active instanceof HTMLElement && rootRef.current?.contains(active)) active.blur();
      if (e.shiftKey) {
        gesture.current = { kind: 'band', pointerId: e.pointerId, start: local, base: selectedRef.current, last: '' };
      } else {
        startPan(false);
      }
      return;
    }

    const id = itemEl.dataset.id ?? '';
    const w = placedRef.current.find((p) => p.id === id);
    if (!w) return;

    const sel = selectedRef.current;
    const wasSelected = sel.has(id);
    let next = sel;
    if (e.shiftKey) {
      if (!wasSelected) next = new Set([...sel, id]);
    } else if (!wasSelected) {
      next = new Set([id]);
    }
    const meta = findWidgetMeta(w.type);
    const isShield = !!target.closest('.cv-shield');
    // Selecting hides the shield; while pressed on it, keep it until release or drag start.
    const deferSelect = isShield && next !== sel;
    if (!deferSelect) setSelected(next);
    const inBody = !!target.closest('.card-body');
    const dragZone = isShield || (!isInteractive(target, itemEl) && (!!meta?.dragByBody || !inBody));
    gesture.current = {
      kind: 'press',
      pointerId: e.pointerId,
      id,
      start: local,
      dragZone,
      shift: e.shiftKey,
      wasSelected,
      selection: next,
      touch: e.pointerType === 'touch',
      deferSelect,
    };
    // Selecting an iframe widget removes its shield under the pointer: without capture the
    // pointerup lands in the (cross-origin) iframe, the board never sees it, and the stale
    // press turns the next pointer move into a drag of the card.
    if (isShield) {
      try {
        rootRef.current?.setPointerCapture(e.pointerId);
      } catch {
        /* pointer already gone */
      }
    }
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const local = toLocal(e.clientX, e.clientY);
      if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) touches.current.set(e.pointerId, local);
      const root = rootRef.current;
      if (root && e.target instanceof Node && root.contains(e.target)) lastPointer.current = local;
      const g = gesture.current;
      if (!g) return;

      if (g.kind === 'pinch') {
        const a = touches.current.get(g.ids[0]);
        const b = touches.current.get(g.ids[1]);
        if (a && b) store.set(pinchViewport(g.startVp, g.c0, g.d0, mid(a, b), dist(a, b)));
        return;
      }
      if (e.pointerId !== g.pointerId) return;

      switch (g.kind) {
        case 'press': {
          // A mouse press whose release we never saw (it ended inside an iframe): drop it.
          if (e.pointerType === 'mouse' && e.buttons === 0) {
            gesture.current = null;
            if (g.deferSelect) setSelected(g.selection);
            return;
          }
          if (dist(local, g.start) < (g.touch ? TOUCH_THRESHOLD : DRAG_THRESHOLD)) return;
          if (g.deferSelect) setSelected(g.selection);
          if (!g.dragZone) {
            gesture.current = null;
            return;
          }
          const ids = dragSet(g.selection, placedRef.current);
          const byId = new Map(placedRef.current.map((p) => [p.id, p]));
          const origin = new Map<string, Rect>();
          for (const id of ids) {
            const p = byId.get(id);
            if (p) origin.set(id, { x: p.x, y: p.y, w: p.w, h: p.h });
          }
          gesture.current = { kind: 'drag', pointerId: g.pointerId, primary: g.id, start: g.start, zoom: store.get().zoom, origin };
          beginGesture('is-dragging');
          try {
            root?.setPointerCapture(e.pointerId);
          } catch {
            /* pointer already gone */
          }
          onMove(e);
          return;
        }
        case 'drag': {
          const p0 = g.origin.get(g.primary);
          if (!p0) return;
          const d = snappedDelta(p0, (local.x - g.start.x) / g.zoom, (local.y - g.start.y) / g.zoom, !e.altKey);
          for (const [id, o] of g.origin) {
            const r = { x: o.x + d.x, y: o.y + d.y, w: o.w, h: o.h };
            host.live.set(id, r);
            paint(id, r);
          }
          return;
        }
        case 'resize': {
          const keepAspect = !g.player && (g.type === 'image') !== e.shiftKey;
          let r = resizeRect(
            g.origin,
            g.corner,
            (local.x - g.start.x) / g.zoom,
            (local.y - g.start.y) / g.zoom,
            minSizeOf(g.type),
            { snap: !e.altKey, keepAspect },
          );
          // Spotify snaps to its compact/full layout heights, YouTube keeps 16:9 (Shift: free, letterboxed).
          if (g.player) r = fitPlayerRect(g.origin, r, g.corner, g.player, e.shiftKey);
          host.live.set(g.id, r);
          paint(g.id, r);
          return;
        }
        case 'pan': {
          pushSample(g.samples, { t: e.timeStamp, x: local.x, y: local.y });
          if (!g.moved) {
            if (dist(local, g.start) < (e.pointerType === 'touch' ? TOUCH_THRESHOLD : 3)) return;
            g.moved = true;
            beginGesture('is-panning');
          }
          store.set(panBy(g.startVp, local.x - g.start.x, local.y - g.start.y));
          return;
        }
        case 'band': {
          const band = bandRef.current;
          if (!band) return;
          if (!root?.classList.contains('is-banding')) beginGesture('is-banding');
          const r = rectFromPoints(g.start, local);
          band.style.transform = `translate(${r.x}px, ${r.y}px)`;
          band.style.width = `${r.w}px`;
          band.style.height = `${r.h}px`;
          const v = store.get();
          const a = screenToWorld(v, g.start);
          const b = screenToWorld(v, local);
          const hits = bandHits(rectFromPoints(a, b), placedRef.current);
          const key = hits.join('\n');
          if (key !== g.last) {
            g.last = key;
            setSelected(new Set([...g.base, ...hits]));
          }
          return;
        }
      }
    };

    const onUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') touches.current.delete(e.pointerId);
      const g = gesture.current;
      if (!g) return;

      if (g.kind === 'pinch') {
        if (!g.ids.includes(e.pointerId)) return;
        const rest = [...touches.current.entries()];
        if (rest.length === 1) {
          gesture.current = {
            kind: 'pan',
            pointerId: rest[0][0],
            start: rest[0][1],
            startVp: store.get(),
            moved: true,
            shift: false,
            samples: [],
          };
        } else {
          gesture.current = null;
          endGesture();
        }
        return;
      }
      if (e.pointerId !== g.pointerId) return;
      gesture.current = null;
      const local = toLocal(e.clientX, e.clientY);

      switch (g.kind) {
        case 'press': {
          // A click without movement: Shift toggles, a plain click narrows a multi-selection.
          if (g.deferSelect) setSelected(g.selection);
          else if (g.shift && g.wasSelected) {
            const next = new Set(selectedRef.current);
            next.delete(g.id);
            setSelected(next);
          } else if (!g.shift && g.wasSelected && selectedRef.current.size > 1) {
            setSelected(new Set([g.id]));
          }
          break;
        }
        case 'drag':
          commitLive(g.origin.keys(), (id) => g.origin.get(id));
          swallowNextClick();
          break;
        case 'resize':
          commitLive([g.id], () => g.origin);
          swallowNextClick();
          break;
        case 'pan': {
          if (g.moved && e.type !== 'pointercancel') {
            pushSample(g.samples, { t: e.timeStamp, x: local.x, y: local.y });
            glide(releaseVelocity(g.samples, e.timeStamp));
            break;
          }
          if (g.moved || e.type === 'pointercancel') break;
          // Tap on empty board: clear selection; a second tap opens the add menu there.
          setSelected(new Set());
          setSettingsFor(null);
          const now = performance.now();
          const prev = lastTap.current;
          if (prev && now - prev.t < DOUBLE_TAP_MS && dist(prev.p, local) < 24) {
            lastTap.current = null;
            openMenu({ x: e.clientX, y: e.clientY }, worldAt(local));
          } else {
            lastTap.current = { t: now, p: local };
          }
          break;
        }
        case 'band': {
          const band = bandRef.current;
          // Shift+click on the background without dragging keeps the selection as it was.
          if (band) band.style.width = band.style.height = '0px';
          break;
        }
      }
      endGesture();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beginGesture, endGesture, commitLive, host, store, setSelected, openMenu, paint, glide]);

  // Mouse-wheel tween (a notched wheel jumps 100px per event; a trackpad is applied 1:1).
  const tween = useRef<{ t: WheelTween; anchor: Point; raf: number; last: number } | null>(null);
  const cancelTween = () => {
    if (tween.current) cancelAnimationFrame(tween.current.raf);
    tween.current = null;
  };

  // Wheel: pan both axes; ctrl (trackpad pinch) / ⌘ + wheel zooms toward the pointer.
  // Safari trackpad pinch arrives as gesture events too; while one runs, ctrl+wheel zoom is ignored (no double zoom).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let wheelTimer: number | undefined;
    let burst: WheelBurst | null = null;
    let safariPinch = false;
    const wheeling = () => {
      root.classList.add('is-wheeling');
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => root.classList.remove('is-wheeling'), SETTLE_MS);
    };
    const runTween = (t: number) => {
      const tw = tween.current;
      if (!tw) return;
      const s = tweenStep(tw.t, Math.min(64, t - tw.last));
      tw.last = t;
      const v = store.get();
      let next = panBy(v, s.apply.x, s.apply.y);
      if (s.apply.lnZoom) next = zoomAt(next, tw.anchor, next.zoom * Math.exp(s.apply.lnZoom));
      store.set(next);
      if (s.rest) {
        tw.t = s.rest;
        tw.raf = requestAnimationFrame(runTween);
      } else {
        tween.current = null;
      }
      wheeling();
    };
    const onWheel = (e: WheelEvent) => {
      const d = normalizeWheel(e, window.innerHeight);
      const zoom = e.ctrlKey || e.metaKey;
      // The page itself is pinch-zoomed (it got past us, e.g. over a third-party iframe):
      // let this pinch reach the browser so pinching out restores it.
      if (zoom && pageIsPinchZoomed()) return;
      if (!zoom && e.target instanceof Element && canScrollInside(e.target, d.x, d.y)) return;
      e.preventDefault();
      if (zoom && safariPinch) return;
      cancelAnim();
      burst = classifyWheel(e, e.timeStamp, burst);
      const local = toLocal(e.clientX, e.clientY);
      if (burst.source === 'mouse' && !prefersReducedMotion()) {
        // Accumulate into the running tween so fast notches add up instead of restarting.
        const add: WheelTween = zoom ? { x: 0, y: 0, lnZoom: Math.log(wheelZoomFactor(d.y)) } : { x: -d.x, y: -d.y, lnZoom: 0 };
        const tw = tween.current;
        if (tw) {
          tw.t = { x: tw.t.x + add.x, y: tw.t.y + add.y, lnZoom: tw.t.lnZoom + add.lnZoom };
          tw.anchor = local;
        } else {
          tween.current = { t: add, anchor: local, last: performance.now(), raf: requestAnimationFrame(runTween) };
        }
        wheeling();
        return;
      }
      const v = store.get();
      if (zoom) store.set(zoomAt(v, local, v.zoom * (burst.source === 'mouse' ? wheelZoomFactor(d.y) : pinchZoomFactor(d.y))));
      else store.set(panBy(v, -d.x, -d.y));
      wheeling();
    };
    /** A modal surface (add menu, sheet) is open over the point: page zoom is blocked, the board does not zoom. */
    const overModal = (t: EventTarget | null) => t instanceof Element && !!t.closest('.add-catcher, .scrim');

    // Safari (macOS trackpad, iOS) pinch: gesture events, document-wide so a pinch over the bars
    // zooms the board instead of the page. While the page is already zoomed they pass through.
    let gStart = 1;
    let gestureToBoard = false;
    type GestureEv = UIEvent & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => {
      if (pageIsPinchZoomed()) return;
      e.preventDefault();
      safariPinch = true;
      gestureToBoard = !overModal(e.target);
      cancelTween();
      gStart = store.get().zoom;
    };
    const onGestureChange = (e: Event) => {
      if (!safariPinch) return;
      e.preventDefault();
      // iOS touch pinch: the pointer pinch (pinchViewport) already zooms and pans; applying the
      // gesture scale too makes the two fight. Gesture events only drive trackpad pinches.
      if (!gestureToBoard || touches.current.size > 0) return;
      const g = e as GestureEv;
      store.set(zoomAt(store.get(), toLocal(g.clientX, g.clientY), gStart * g.scale));
      wheeling();
    };
    const onGestureEnd = (e: Event) => {
      if (!safariPinch) return;
      e.preventDefault();
      safariPinch = false;
    };
    // One document-level, non-passive wheel listener: inside the board it pans/zooms; anywhere else
    // (top bar, zoom pill, toolbar, menus) ctrl/⌘+wheel and trackpad pinch never zoom the page:
    // they zoom the board at the pointer, or do nothing over a menu or sheet.
    const onDocWheel = (e: WheelEvent) => {
      if (e.target instanceof Node && root.contains(e.target)) {
        onWheel(e);
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || pageIsPinchZoomed()) return;
      e.preventDefault();
      if (!overModal(e.target)) onWheel(e);
    };
    document.addEventListener('wheel', onDocWheel, { passive: false });
    document.addEventListener('gesturestart', onGestureStart);
    document.addEventListener('gesturechange', onGestureChange);
    document.addEventListener('gestureend', onGestureEnd);
    // Native image/link drag would steal the pointer from a widget drag.
    const onDragStart = (e: Event) => {
      const t = e.target as Element | null;
      if (t instanceof Element && t.closest('.cv-item') && !isEditableTarget(t)) e.preventDefault();
    };
    root.addEventListener('dragstart', onDragStart);
    return () => {
      document.removeEventListener('wheel', onDocWheel);
      document.removeEventListener('gesturestart', onGestureStart);
      document.removeEventListener('gesturechange', onGestureChange);
      document.removeEventListener('gestureend', onGestureEnd);
      root.removeEventListener('dragstart', onDragStart);
      window.clearTimeout(wheelTimer);
      cancelTween();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  // ---------------------------------------------------------------------------
  // Keyboard
  // ---------------------------------------------------------------------------

  const nudge = useCallback(
    (dx: number, dy: number) => {
      const ids = dragSet(selectedRef.current, placedRef.current);
      const byId = new Map(placedRef.current.map((p) => [p.id, p]));
      const entries = ids.flatMap((id) => {
        const p = byId.get(id);
        return p ? [{ id, x: p.x + dx, y: p.y + dy }] : [];
      });
      actions.saveLayout(entries);
    },
    [actions],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || menuRef.current) return;
      if (isEditableTarget(e.target) || document.querySelector('.scrim')) return;
      const mod = e.metaKey || e.ctrlKey;
      const sel = selectedRef.current;

      if (mod) {
        if (e.key === '0') {
          // ⌘0 is also the browser's zoom reset: leave it to the browser when the page may be zoomed.
          if (yieldZoomResetKey(probe())) return;
          e.preventDefault();
          fitAll();
        } else if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          zoomBy(ZOOM_STEP);
        } else if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          zoomBy(1 / ZOOM_STEP);
        } else if (e.key.toLowerCase() === 'a') {
          e.preventDefault();
          setSelected(new Set(placedRef.current.map((p) => p.id)));
        }
        return;
      }

      switch (e.key) {
        case ' ':
          if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement) return;
          e.preventDefault();
          if (!e.repeat) {
            spaceHeld.current = true;
            rootRef.current?.classList.add('is-space');
          }
          return;
        case 'Escape':
          if (sel.size) {
            e.preventDefault();
            setSelected(new Set());
            setSettingsFor(null);
          }
          return;
        case 'Delete':
        case 'Backspace':
          if (sel.size) {
            e.preventDefault();
            deleteAnimated([...sel]);
          }
          return;
        case 'ArrowLeft':
        case 'ArrowRight':
        case 'ArrowUp':
        case 'ArrowDown': {
          if (!sel.size) return;
          e.preventDefault();
          const step = e.shiftKey ? 10 : 1;
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
          const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
          nudge(dx, dy);
          return;
        }
      }
    };
    const releaseSpace = () => {
      spaceHeld.current = false;
      rootRef.current?.classList.remove('is-space');
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') releaseSpace();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseSpace);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseSpace);
    };
  }, [fitAll, zoomBy, nudge, deleteAnimated, setSelected]);

  // ---------------------------------------------------------------------------
  // Paste and drop
  // ---------------------------------------------------------------------------

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;
      if (document.querySelector('.scrim')) return;
      const cd = e.clipboardData;
      if (!cd) return;
      const files = [...cd.files].filter((f) => isUploadableImage(f.type, f.name));
      const at = pastePoint();
      if (files.length) {
        e.preventDefault();
        setMenu(null);
        void addImageFiles(files, at);
        return;
      }
      const spec = classifyText(cd.getData('text/plain'));
      if (!spec) return;
      e.preventDefault();
      setMenu(null);
      void createSpec(spec, at);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addImageFiles, createSpec]);

  const acceptsDrop = (e: DragEvent) => {
    const types = [...e.dataTransfer.types];
    return types.includes('Files') || types.includes('text/uri-list') || types.includes('text/plain');
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!acceptsDrop(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    rootRef.current?.classList.add('is-drop-target');
  };
  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.relatedTarget instanceof Node && rootRef.current?.contains(e.relatedTarget)) return;
    rootRef.current?.classList.remove('is-drop-target');
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    rootRef.current?.classList.remove('is-drop-target');
    if (!acceptsDrop(e)) return;
    e.preventDefault();
    const at = worldAt(toLocal(e.clientX, e.clientY));
    const files = [...e.dataTransfer.files];
    if (files.length) {
      void addImageFiles(files, at);
      return;
    }
    const url = droppedUrl(e.dataTransfer.getData('text/uri-list'), e.dataTransfer.getData('text/plain'));
    const spec = classifyText(url ?? e.dataTransfer.getData('text/plain'));
    if (spec) void createSpec(spec, at);
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const closeSettings = useCallback(() => setSettingsFor(null), []);
  const selBounds = useMemo(() => {
    if (selected.size === 0) return null;
    return boundsOf(placed.filter((p) => selected.has(p.id)));
  }, [placed, selected]);
  const single = selected.size === 1 ? placed.find((p) => selected.has(p.id)) : undefined;
  const singleHasSettings = !!(single && findWidgetMeta(single.type)?.settings);
  const isEmpty = ready && widgets.length === 0;

  return (
    <>
      <div
        ref={rootRef}
        className="board"
        onPointerDownCapture={onPointerDownCapture}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') lastPointer.current = null;
        }}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        onContextMenu={(e) => {
          if (!(e.target as Element).closest('.cv-item')) e.preventDefault();
        }}
      >
        <div ref={gridRef} className="cv-grid" aria-hidden="true" />
        <div ref={worldRef} className="world">
          {widgets.map((w) => (
            <CanvasItem
              key={w.id}
              widget={w}
              selected={selected.has(w.id)}
              zIndex={order.get(w.id) ?? 1}
              actions={actions}
              settingsOpen={settingsFor === w.id}
              onCloseSettings={closeSettings}
              host={host}
              leaving={leaving.has(w.id)}
            />
          ))}
          {widgets.map((w) =>
            selected.has(w.id) ? <SelectionFrame key={`sel-${w.id}`} widget={w} zIndex={order.size + 5} host={host} /> : null,
          )}
          {selBounds && !menu && (
            <div
              className="cv-toolbar cv-ui"
              role="toolbar"
              aria-label="Selection"
              style={{ left: selBounds.x + selBounds.w / 2, top: selBounds.y, zIndex: order.size + 10 }}
            >
              {selected.size > 1 && <span className="cv-count">{selected.size} items</span>}
              <ToolButton label="Bring to front" onClick={() => actions.saveLayout(bringToFront(selected, placed))}>
                <path d="M4 9.5l4-4 4 4M8 5.5V14M3 2.5h10" />
              </ToolButton>
              <ToolButton label="Send to back" onClick={() => actions.saveLayout(sendToBack(selected, placed))}>
                <path d="M4 6.5l4 4 4-4M8 10.5V2M3 13.5h10" />
              </ToolButton>
              {singleHasSettings && single && (
                <ToolButton label="Settings" onClick={() => setSettingsFor(settingsFor === single.id ? null : single.id)}>
                  <path d="M2.5 5h11M2.5 11h11" />
                  <circle cx="6" cy="5" r="1.8" />
                  <circle cx="10" cy="11" r="1.8" />
                </ToolButton>
              )}
              <ToolButton label="Delete" danger onClick={() => deleteAnimated([...selected])}>
                <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
              </ToolButton>
            </div>
          )}
        </div>
        <div ref={bandRef} className="cv-band" aria-hidden="true" />
        {isEmpty && (
          <div className="board-empty">
            <div className="empty-card cv-ui">
              <div className="empty-icons" aria-hidden="true">
                <span />
                <span />
                <span />
                <span />
              </div>
              <h2>Empty board, no limits</h2>
              <ul className="empty-hints">
                <li>Drag and drop a photo</li>
                <li>Paste a link or text (⌘V)</li>
                <li>Double-click an empty spot</li>
              </ul>
              <p>or have an agent add it from the terminal:</p>
              <pre className="cli-block">
                {`adash img ~/Desktop/photo.jpg
adash sticky "Tomorrow: check the BTC close"
adash new log "Daily Profits" --id profits`}
              </pre>
              <button
                type="button"
                className="btn-pill"
                onClick={() => {
                  const c = centerLocal();
                  openMenu({ x: c.x - 150, y: c.y - 120 }, worldAt(c));
                }}
              >
                Add widget
              </button>
            </div>
          </div>
        )}
      </div>
      <ZoomControls
        store={store}
        onZoomIn={() => zoomBy(ZOOM_STEP)}
        onZoomOut={() => zoomBy(1 / ZOOM_STEP)}
        onReset={resetZoom}
        onFit={fitAll}
      />
      {menuView.value && (
        <AddMenu
          at={menuView.value.client}
          closing={menuView.closing}
          onPick={(t) => void pick(t)}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
  }),
);

function ToolButton({
  label,
  onClick,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button type="button" className={`cv-tool ${danger ? 'danger' : ''}`} onClick={onClick} aria-label={label} title={label}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {children}
        </g>
      </svg>
    </button>
  );
}
