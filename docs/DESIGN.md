# adash design brief: smooth, eye-friendly, Apple-native board

Date: 2026-11-12. Scope: `web/src/styles.css`, `web/src/canvas/canvas.css`, `web/src/canvas/Board.tsx`.
Rule: every value has a source URL, or says **[est]** (my estimate, not verified against a source).
Helper scripts written for this brief (rerunnable, outside the repo):
- `.../scratchpad/tools/spring-linear.mjs`: SwiftUI spring to CSS `linear()` (formula checked against Apple's own example, see §4)
- `.../scratchpad/tools/contrast.mjs` + `tokens-check.mjs`: WCAG 2 ratio and APCA Lc for every token pair in §2

(`...` = `/tmp/adash-build`)

---

## 0. What adash already does right (keep it)

- The world layer gets a transform written in rAF, with no React re-render (`Board.tsx:200-212`). xyflow does the same thing: "transform changes every pan/zoom frame, so write it to the DOM directly to keep React out of the hot path" (https://github.com/xyflow/xyflow/blob/main/packages/react/src/container/Viewport/index.tsx).
- `will-change: transform` is set only while a gesture or wheel is active (`canvas.css:46-49`). This matches Chrome's guidance (§3.2).
- Native `wheel` listener with `{passive:false}` on the root and on window (`Board.tsx:774-775`). This is required, see §3.5.
- An iframe shield during gestures (`canvas.css:188-201`), plus `loading="lazy"` on embeds and images.
- Selection ring and handles use `--iz = 1/zoom` to keep a constant on-screen width.

Main problems found (each one fixed in §5):
1. **Every `.card` has `backdrop-filter: blur(30px) saturate(180%)` (`styles.css:248`), and cards sit inside the moving world layer.** Every pan frame changes every card's backdrop, so the browser must re-blur N regions each frame. This is the biggest smoothness cost.
2. The dot grid is painted by changing `background-position`/`background-size` on `.board` every frame (`Board.tsx:206-207`). That is a full-viewport main-thread repaint on each pan frame, not a compositor move.
3. `--iz` is written on `.world` every frame, even during a pure pan (`Board.tsx:204`). An inherited custom property change invalidates style for the whole subtree **[est: Blink may skip identical string values; guard it anyway]**.
4. Light theme: label `rgba(0,0,0,.88)` over a `.62`-alpha material over saturated pastel blobs (`#ffd8c4`, `#c7d6ff`). Text contrast changes across the board, and the colour noise tires the eyes over a full day.
5. Easing is ad-hoc (`cubic-bezier(0.2,0.9,0.3,1.1)`, `0.15s ease`). There is no shared motion token and only partial `prefers-reduced-motion` coverage (`canvas.css:592`).

---

## 1. Apple HIG reference values

### 1.1 Materials and vibrancy
- HIG: "**Don't use Liquid Glass in the content layer** … use standard materials for elements in the content layer." Glass is for "a distinct functional layer for controls and navigation" (https://developer.apple.com/design/human-interface-guidelines/materials).
  → In adash, **cards = content layer**, so they get an opaque or thick material without live blur. **Toolbar, add menu, zoom controls, settings sheet = functional layer**, and those get blur.
- "Thicker materials, which are more opaque, can provide better contrast for text" (same page). iOS has four materials: ultraThin, thin, regular (default), thick.
- Label levels on materials: label, secondaryLabel, tertiaryLabel, quaternaryLabel. "avoid using quaternary on top of the thin and ultraThin materials" (same page).
- Clear glass over bright content: "consider adding a dark dimming layer of 35% opacity" (same page). Use this for the toolbar when it floats over photos.
- Web recipe for the functional layer **[est, tuned to Apple's look]**: `background: rgba(250,250,250,.72); backdrop-filter: blur(20px) saturate(170%)` in light, and `rgba(36,36,38,.70)` with the same filter in dark. Plus a 0.5px hairline `inset 0 0 0 .5px rgba(255,255,255,.5)` (light) or `rgba(255,255,255,.08)` (dark).

### 1.2 Widget anatomy
- Margin: "16 points for most widgets … margins of 11 points can work well" for tighter content groupings (https://developer.apple.com/design/human-interface-guidelines/widgets).
- Minimum text size: "display text using fonts at 11 points or larger" (same page).
- Reference sizes in points: small 158×158, medium 338×158, large 338×354 (iPhone 393×852), visionOS XL 450×338 (same page). adash defaults (stat 300×200 and so on) are fine. Corner radius: HIG gives no number ("use … `ContainerRelativeShape`", same page).
- Radius **[est]**: an iOS small widget visually reads as about 22pt on a 158pt tile (≈14% of the short side). Recommendation: card radius = `clamp(16px, 0.09 × min(w,h), 28px)` → 22px for most cards. Inner elements use radius = outer − padding (concentric rule; this is what ContainerRelativeShape does, same page).

### 1.3 Continuous corners (squircle) in CSS
- `corner-shape: squircle` = `superellipse(2)`. The radius still comes from `border-radius`. `box-shadow`, `border`, `outline`, `overflow`, `backdrop-filter` and backgrounds all follow the shape. Content does not (https://developer.mozilla.org/en-US/docs/Web/CSS/corner-shape).
- Support: shipped in **Chromium 139+ only**. Safari: vendor position "support", not shipped (behind a flag in Tech Preview). Firefox: no signal (https://squircle.js.org/blog/squircles-in-css, https://web-platform-dx.github.io/web-features-explorer/features/corner-shape). On the owner's Mac in Safari it does nothing today.
- Figma's "iOS" smoothing preset = 60% (https://help.figma.com/hc/en-us/articles/360050986854). No CSS property maps to it. The exact fallback is an SVG `clip-path: path()` regenerated on resize (https://github.com/phamfoo/figma-squircle), but a clip cuts off the box-shadow (same source).
- **Recommendation:** keep plain `border-radius: 22px` as the base (it also works in Safari). Add progressive enhancement:
  ```css
  @supports (corner-shape: squircle) { .card { border-radius: 34px; corner-shape: squircle; } }
  ```
  A squircle with the same radius looks visibly tighter, so ≈1.55× the radius gives a similar corner size **[est; the current code uses 22→36 (1.64×), also fine]**. Do **not** use a clip-path squircle on board cards: it kills the shadow and costs a path computation per resize.

### 1.4 Typography
iOS Dynamic Type "Large" (size/leading pt) and macOS styles (https://developer.apple.com/design/human-interface-guidelines/typography):

| Style | iOS | macOS | Use in adash (CSS px) |
|---|---|---|---|
| Large Title | 34/41 Regular | 26/32 | stat big numeral: 34px, weight 600, rounded |
| Title 2 | 22/28 | 17/22 | frame label: 22px 700 |
| Title 3 | 20/25 | 15/20 | — |
| Headline | 17/22 Semibold | 13/16 Bold | card title: 15px 600 **[est, between iOS and macOS]** |
| Body | 17/22 | 13/16 | card body: 14px/20px **[est; desktop reading distance]** |
| Subhead | 15/20 | 11/14 | secondary rows: 13px/18px |
| Footnote | 13/18 | 10/13 | timestamps: 12px/16px |
| Caption 1 | 12/16 | 10/13 | uppercase eyebrow: 11px 600 |
| Caption 2 | 11/13 | 10/13 | minimum. Never go below 11px (widgets HIG) |

SF Pro tracking (same page). In CSS, `letter-spacing` em = value/1000:

| px | 11 | 12 | 13 | 15 | 16 | 17 | 20 | 22 | 28 | 34 | 48 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| em | +0.006 | 0 | −0.006 | −0.016 | −0.020 | −0.026 | −0.023 | −0.012 | +0.014 | +0.012 | +0.008 |

Note: Safari and Chrome on macOS already apply SF's optical tracking for `-apple-system`/`system-ui` **[est]**. Add explicit `letter-spacing` only where the text is visibly loose (14–17px body). Eyebrows in all caps: `letter-spacing: .04em` **[est]**.

Font stack (the current one is fine; tightened version below):
```css
--font: -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI Variable Text", "Segoe UI", Inter, Roboto, "Helvetica Neue", sans-serif;
--font-rounded: ui-rounded, "SF Pro Rounded", var(--font);   /* ui-rounded: Safari 13.1+ https://webkit.org/blog/10247/new-webkit-features-in-safari-13-1/ */
--font-mono: ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace;
```
Drop the explicit `'SF Pro Text'`/`'SF Pro Display'` names. They only match when the font is installed locally, and they bypass the automatic Text/Display optical switch **[est]**. Numerals: `font-variant-numeric: tabular-nums` (already set globally). Large stat numbers look better with `font-feature-settings: "ss01"` off and weight 600, not 700 **[est]**.

### 1.5 System colours (default contrast; HIG 2025+ values)
Source: https://developer.apple.com/design/human-interface-guidelines/color

| | light | dark |
|---|---|---|
| red | `#FF383C` | `#FF4245` |
| orange | `#FF8D28` | `#FF9230` |
| yellow | `#FFCC00` | `#FFD600` |
| green | `#34C759` | `#30D158` |
| mint | `#00C8B3` | `#00DAC3` |
| teal | `#00C3D0` | `#00D2E0` |
| cyan | `#00C0E8` | `#3CD3FE` |
| blue | `#0088FF` | `#0091FF` |
| indigo | `#6155F5` | `#6D7CFF` |
| purple | `#CB30E0` | `#DB34F2` |
| pink | `#FF2D55` | `#FF375F` |
| brown | `#AC7F5E` | `#B78A66` |

Semantic UIKit colours (https://sarunw.com/posts/dark-color-cheat-sheet/; light separator 0.29 also in WebKit's `-apple-system-separator` test, https://webkit.googlesource.com/WebKit/+/master/LayoutTests/fast/css/apple-system-control-colors-expected.txt):

| | light | dark |
|---|---|---|
| label | `#000000` | `#FFFFFF` |
| secondaryLabel | `rgba(60,60,67,.60)` | `rgba(235,235,245,.60)` |
| tertiaryLabel | `rgba(60,60,67,.30)` | `rgba(235,235,245,.30)` |
| quaternaryLabel | `rgba(60,60,67,.18)` | `rgba(235,235,245,.18)` |
| separator | `rgba(60,60,67,.29)` | `rgba(84,84,88,.60)` (some sources say .30; disputed) |
| opaqueSeparator | `#C6C6C8` | `#38383A` |
| systemBackground | `#FFFFFF` | `#000000` |
| secondarySystemBackground | `#F2F2F7` | `#1C1C1E` |
| tertiarySystemBackground | `#FFFFFF` | `#2C2C2E` |
| systemGray / 2 / 3 / 4 / 5 / 6 | `#8E8E93 #AEAEB2 #C7C7CC #D1D1D6 #E5E5EA #F2F2F7` | `#8E8E93 #636366 #48484A #3A3A3C #2C2C2E #1C1C1E` |

Apple's own caveat: values "may change between releases" (HIG colour page). Use them as anchors, not as dogma. Saturated system colours (`#34C759`, `#FF383C`) fail 4.5:1 as **text** on white, so §2 uses darker text variants and keeps the system hue for fills and dots.

### 1.6 Shadows and elevation
HIG gives no shadow numbers. The values below are **[est]**, modelled on macOS widgets and Freeform cards: a 0.5px hairline plus a tight contact shadow plus a soft ambient shadow. Dark mode separates layers by a lighter surface and a hairline, not by shadow (a shadow on near-black is invisible).

---

## 2. Eye comfort: rules and ONE token set

### 2.1 Rules (with sources)
- Avoid pure `#000` page backgrounds in dark mode. Material recommends `#121212` surfaces because "light text on a dark grey surface has less contrast than … on black", which reduces strain. Avoid saturated colours on dark surfaces, since they fail 4.5:1 (https://m2.material.io/design/color/dark-theme.html, via search summary). Pure black behind bright text causes halation (smearing), especially for readers with astigmatism (secondary: https://uxcel.com/blog/12-principles-of-dark-mode-design-627).
- Avoid pure `#FFF` text in dark mode. Use about 87–92% white (same secondary sources). The token set uses `rgba(245,245,247,.92)`.
- Contrast targets: WCAG body ≥ 4.5:1, preferred ≥ 7:1 for all-day reading. APCA body text **Lc ≥ 75 minimum, Lc 90 preferred**, other content text Lc ≥ 60 (https://a11yreadtech.github.io/ARC/tests/bronze-simple-mode, https://github.com/Myndex/SAPC-APCA/blob/master/documentation/WhyAPCA.md). For a calm theme, avoid going far above 16:1 in light mode **[est]**: `#1D1D1F` on `#FBFBFA` = 16.25:1 is the ceiling used here.
- Background luminance: the light wallpaper sits at CIE L* ≈ 94 and cards at L* ≈ 98.6 (not 100). The dark wallpaper sits at L* ≈ 6 and cards at L* ≈ 12–14. A step of ≈ 5–8 L* between wallpaper and card is enough with a hairline **[est; numbers computed by `tokens-check.mjs`]**.
- Saturation: large areas (wallpaper, stickies, frames) at OKLCH chroma ≤ 0.04 in light and ≤ 0.035 in dark **[est]**. Reserve full system hues for small marks: dots, chart lines, badges.
- Warm vs cool: Apple neutrals are slightly blue (`#F2F2F7`). For all-day use, a slightly **warm** wallpaper (`#EEEDEA`) with neutral cards reduces the "screen glare" look. Night Shift / True Tone push warm anyway **[est]**. Keep cards neutral so photos render true.
- Translucency hurts readability. A blurred backdrop changes the text's background from card to card, which is why HIG says thick materials give better contrast (§1.1). Cards are opaque in this set.
- Dark-mode weight: light-on-dark text looks bolder. Keep body at 400, and do **not** step weights up in dark mode. `-webkit-font-smoothing: antialiased` (already set, `styles.css:91`) thins macOS text. That helps dark mode, but makes light-mode text slightly weaker **[est]**. Option: apply `antialiased` only under the dark theme.
- `prefers-reduced-transparency: reduce` exists in Chromium 118+. Safari does not support it (https://developer.chrome.com/blog/css-prefers-reduced-transparency). Honour it anyway: set every blur to `none` and every material to solid.

### 2.2 Token set
Contrast was verified with `tools/tokens-check.mjs`. The results are inline as WCAG ratio / APCA Lc against the card colour.

```css
:root {
  color-scheme: light dark;

  /* wallpaper + board */
  --wall: #EEEDEA;                         /* L*93.7, warm neutral */
  --wall-glow-a: oklch(0.95 0.025 60);     /* 2 soft glows max, chroma <=0.03 [est] */
  --wall-glow-b: oklch(0.95 0.025 250);
  --dot: rgba(60, 60, 67, 0.18);           /* 1.35:1 on wall, visible but quiet */
  --dot-size: 1.1px;  --dot-gap: 24px;

  /* card material (content layer: opaque, no blur) */
  --card: #FBFBFA;                         /* L*98.6, never #FFF */
  --card-2: #F4F4F2;                       /* inset fields, table zebra */
  --card-hairline: rgba(0, 0, 0, 0.07);    /* 0.5px outer ring */
  --card-highlight: rgba(255, 255, 255, 0.8); /* 0.5px inset top edge */
  --separator: rgba(60, 60, 67, 0.16);
  --fill: rgba(120, 120, 128, 0.12);
  --fill-2: rgba(120, 120, 128, 0.20);

  /* functional layer (toolbar, menus, sheets): blurred */
  --chrome: rgba(250, 250, 249, 0.74);
  --chrome-blur: blur(20px) saturate(170%);
  --chrome-hairline: rgba(0, 0, 0, 0.08);

  /* text */
  --label:   #1D1D1F;                      /* 16.25:1 / Lc 101 */
  --label-2: rgba(60, 60, 67, 0.76);       /*  5.21:1 / Lc 74.5 */
  --label-3: rgba(60, 60, 67, 0.50);       /*  2.66:1 / Lc 51: placeholders/disabled only */

  /* accent + amounts (text-safe variants; system hue for fills) */
  --accent: #0066D6;                       /*  5.24:1 / Lc 74 */
  --accent-fill: #0088FF;                  /* HIG blue, for buttons/fills with white text */
  --accent-soft: rgba(0, 136, 255, 0.12);
  --pos: #1A7F37;                          /*  4.90:1 / Lc 72 */
  --neg: #C7252A;                          /*  5.44:1 / Lc 74 */
  --pos-dot: #34C759;  --neg-dot: #FF383C; /* HIG green/red, for marks only */

  /* stickies: label #1D1D1F on each >= 12.6:1 */
  --sticky-yellow: #FCEFA8;  --sticky-pink: #FAD6DF;  --sticky-green: #D4F0D2;
  --sticky-blue:   #D3E6FB;  --sticky-purple: #E6DAF7; --sticky-gray: #E8E8EA;

  /* frames: tint = hue at low alpha, border = same hue stronger */
  --frame-alpha: 0.07;  --frame-border-alpha: 0.22;   /* e.g. rgb(0 136 255 / var(--frame-alpha)) */
  --frame-label: var(--label-2);

  /* selection */
  --ring: #0088FF;  --ring-width: 2px;  --ring-gap: 3px;
  --band-fill: rgba(0, 136, 255, 0.08);  --band-border: rgba(0, 136, 255, 0.5);

  /* elevation [est] */
  --shadow-rest: 0 0 0 0.5px var(--card-hairline), 0 1px 2px rgba(0,0,0,0.04), 0 4px 14px rgba(0,0,0,0.05);
  --shadow-hover: 0 0 0 0.5px var(--card-hairline), 0 2px 4px rgba(0,0,0,0.05), 0 8px 24px rgba(0,0,0,0.08);
  --shadow-lift: 0 0 0 0.5px rgba(0,0,0,0.05), 0 6px 12px rgba(0,0,0,0.06), 0 22px 48px rgba(0,0,0,0.14);
  --shadow-chrome: 0 0 0 0.5px var(--chrome-hairline), 0 8px 30px rgba(0,0,0,0.12);

  --radius: 22px;  --radius-inner: 12px;  --pad: 16px;  --pad-tight: 11px;
}

:root[data-theme="dark"], .dark-tokens {   /* also under @media (prefers-color-scheme: dark) :root:not([data-theme="light"]) */
  --wall: #141416;                         /* L*6.3, not #000 */
  --wall-glow-a: oklch(0.22 0.03 280);
  --wall-glow-b: oklch(0.22 0.03 200);
  --dot: rgba(235, 235, 245, 0.12);

  --card: #1F1F22;                         /* L*~12.5; between #1C1C1E and #2C2C2E */
  --card-2: #28282B;
  --card-hairline: rgba(255, 255, 255, 0.08);
  --card-highlight: rgba(255, 255, 255, 0.06);
  --separator: rgba(84, 84, 88, 0.55);
  --fill: rgba(118, 118, 128, 0.22);
  --fill-2: rgba(118, 118, 128, 0.32);

  --chrome: rgba(38, 38, 41, 0.72);
  --chrome-hairline: rgba(255, 255, 255, 0.09);

  --label:   rgba(245, 245, 247, 0.92);    /* 13.1:1 / Lc -88.5 (on #1E1E21) */
  --label-2: rgba(235, 235, 245, 0.72);    /* ~7.5:1 / Lc ~-59 */
  --label-3: rgba(235, 235, 245, 0.46);    /* ~4.0:1: placeholders only */

  --accent: #4DA3FF;                       /* 5.97:1 / Lc -48 (links, large text) */
  --accent-fill: #0091FF;
  --accent-soft: rgba(0, 145, 255, 0.18);
  --pos: #4CD47A;                          /* 8.21:1 / Lc -64 */
  --neg: #FF7A70;                          /* 6.17:1 / Lc -50 */
  --pos-dot: #30D158;  --neg-dot: #FF4245;

  /* stickies: label on each 7.7–9.1:1, Lc ~-80; dim paper, not neon */
  --sticky-yellow: #4A4325;  --sticky-pink: #4D2F37;  --sticky-green: #2D4431;
  --sticky-blue:   #2A3B52;  --sticky-purple: #3D3252; --sticky-gray: #3A3A3D;

  --frame-alpha: 0.10;  --frame-border-alpha: 0.28;
  --ring: #0091FF;
  --band-fill: rgba(0, 145, 255, 0.12);  --band-border: rgba(0, 145, 255, 0.6);

  --shadow-rest: 0 0 0 0.5px var(--card-hairline), inset 0 0.5px 0 var(--card-highlight), 0 2px 8px rgba(0,0,0,0.35);
  --shadow-hover: 0 0 0 0.5px rgba(255,255,255,0.12), inset 0 0.5px 0 var(--card-highlight), 0 6px 18px rgba(0,0,0,0.45);
  --shadow-lift: 0 0 0 0.5px rgba(255,255,255,0.12), 0 18px 44px rgba(0,0,0,0.6);
  --shadow-chrome: 0 0 0 0.5px var(--chrome-hairline), 0 10px 34px rgba(0,0,0,0.5);
}
```
Note: dark label-2, label-3 and accent were measured on `#232326` and `#1E1E21`. `#1F1F22` lands between those two, so the values hold within ±0.3:1. The `accent` dark Lc (−48) is below 60, so use it for links and ≥ 16px semibold only. Apple's own `#0A84FF` scores lower.

---

## 3. Smoothness

### 3.1 Compositor-only motion
- Animate only `transform` and `opacity` during pan, zoom and drag. Anything else (box-shadow, background-position, width/height, filter radius, custom properties consumed by layout or paint) runs on the main thread (general; https://developer.chrome.com/blog/re-rastering-composite).
- **Shadow on drag lift:** do not transition `box-shadow`. Put `--shadow-lift` on a `::after` pseudo-element (`inset:0; border-radius:inherit; opacity:0`) and animate its `opacity` 0→1. Animate the card itself with `transform: scale(1.02)` **[est; standard technique]**.

### 3.2 `will-change` and blurry text under scale
- Chrome: content without `will-change: transform` is "re-rastered when its transform scale changes", which keeps it crisp but costs time. With `will-change`, content is rastered once and scaled as a bitmap, which is fast but blurry when zoomed in. Recipe: remove `will-change` to get a crisp re-raster on the next frame, then re-add it in a later rAF if animation continues. Add `translateZ(0)` if the layer must stay composited (https://developer.chrome.com/blog/re-rastering-composite). adash's toggle on `is-gesturing`/`is-wheeling` is exactly this. Keep the 160ms wheel-idle timeout (`Board.tsx:744`), or use 120–200ms **[est]**.
- Safari can allocate too-small backing stores for composited scaled layers, which blurs text (https://bugs.webkit.org/show_bug.cgi?id=264954). The same toggle fixes it at rest.
- tldraw: the camera transform goes on one HTML layer: `scale(z) translate(x+offset, y+offset)`. A tiny zoom-dependent offset fixes 1px registration (https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/utils/getHtmlLayerTransform.ts). Zoom-dependent CSS (`--tl-zoom`) is fed from `getEfficientZoomLevel()`, which stays **stable during camera movement** once a page has >500 shapes (https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/hooks/useZoomCss.ts, https://tldraw.dev/sdk-features/performance).
  → adash: write `--iz` only when zoom changes. During a continuous pinch, write it at most every 100ms and once at gesture end.
- Excalidraw is canvas-rendered. While zooming it sets `shouldCacheIgnoreZoom: true` (it reuses cached element bitmaps at the old zoom) and re-renders crisp via a 300ms debounce (`resetShouldCacheIgnoreZoomDebounced = debounce(…, 300)`, https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/components/App.tsx). Same idea: blurry while moving, sharp at rest.
- Pixel snapping: round `x`, `y` to device pixels at rest: `Math.round(v * dpr) / dpr`. This avoids half-pixel text blur at zoom = 1 **[est]**.

### 3.3 `backdrop-filter` cost
- The cost scales with blurred area × number of elements × how often the backdrop changes. Many blurred elements over moving content is the worst case (WebRender bug: https://bugzilla.mozilla.org/show_bug.cgi?id=1718471, WebKit lock-up with many blurred elements: https://bugs.webkit.org/show_bug.cgi?id=249314). No authoritative benchmark exists, so profile.
- Mitigations, in order:
  1. **No backdrop-filter on board cards** (HIG agrees, §1.1). Opaque `--card`.
  2. Blur only the fixed chrome: toolbar, zoom pill, add menu, settings sheet. Their backdrop changes during pan, but they are few and small.
  3. If translucent cards are ever wanted: `.board.is-gesturing .card, .board.is-wheeling .card { backdrop-filter: none; background: var(--card); }`, and below zoom 0.5 always none. The swap pops visibly, which is why option 1 is preferred.
  4. Never animate the blur radius.
  5. `@media (prefers-reduced-transparency: reduce) { * { backdrop-filter: none !important; } }`.

### 3.4 rAF-batched input
- Pointer and wheel handlers only mutate a store. One rAF applies the transform (adash does this). Use `getCoalescedEvents()` only for freehand drawing, not for pan **[est]**.
- Pointer capture on the board root during drag (already done).

### 3.5 Wheel: passive, pinch, mouse vs trackpad
- Chrome 73+ treats `wheel` listeners on window/document/body as **passive by default**. Pass `{passive:false}` to be able to `preventDefault()` browser zoom (https://developer.chrome.com/blog/scrolling-intervention-2/). React 17+ attaches `onWheel` passively, so use `addEventListener` (adash already does).
- Pinch on a macOS trackpad arrives as `wheel` with `ctrlKey=true`. xyflow: "macos sets ctrlKey=true for pinch gesture on a trackpad". Its zoom delta: `-deltaY * (deltaMode===1 ? 0.05 : deltaMode ? 1 : 0.002) * (ctrlKey && isMac ? 10 : 1)`, applied as `zoom * 2^delta` (https://github.com/xyflow/xyflow/blob/main/packages/system/src/xypanzoom/utils.ts, https://github.com/xyflow/xyflow/blob/main/packages/system/src/xypanzoom/eventhandler.ts).
- tldraw clamps each wheel-zoom step: `MAX_ZOOM_STEP = 10`, `deltaZ = clamp(deltaY, ±10) / 100`. Shift+wheel maps to horizontal pan off-Mac only (https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/utils/normalizeWheel.ts).
- Excalidraw: `MAX_STEP` clamp, plus extra zoom step when zoomed in: `+ log10(max(1,zoom)) * -sign * min(1, |delta|/20)`. Its listener is `{passive:false}` on the container (https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/components/App.wheel.ts).
- Firefox `deltaMode===1` (lines): multiply by about 16–20 px (xyflow uses 20).
- Mouse wheel vs trackpad heuristic **[est]**: treat it as a mouse wheel if `deltaMode===1`, or if `deltaX===0 && Number.isInteger(deltaY) && Math.abs(deltaY) >= 50` for the first event of a burst. For a mouse, pan by `deltaY` with a smooth rAF tween of 120ms. For a trackpad, apply deltas 1:1 with no tween, because the OS already smooths and adds momentum.
- Safari also fires `gesturestart/gesturechange` with `e.scale`. Ignore them (`preventDefault`) and rely on ctrl+wheel. Otherwise you get double zoom **[est]**.

### 3.6 Inertia
- The macOS trackpad already sends momentum wheel events. **Do not add inertia to wheel input.**
- Add inertia only for drag-pan (space+drag, middle button, touch). Sample velocity over the last 80ms of pointermove. On release, decay with `v *= 0.998^dtMs` (UIScrollView `.normal`; `.fast` = 0.99. These numbers are widely cited but not shown on Apple's page **[unverified]**). Stop when |v| < 0.02 px/ms. Cancel on any new pointerdown or wheel.

### 3.7 Off-screen widgets
- tldraw culls with a spatial index and `display:none` on off-screen shapes. Selected and editing shapes are never culled (https://tldraw.dev/sdk-features/performance, https://github.com/tldraw/tldraw/blob/main/packages/editor/src/lib/hooks/useShapeCulling.tsx). xyflow has the `onlyRenderVisibleElements` prop. tldraw also uses `contain: size layout` on shapes and `contain: strict` on the canvas (https://github.com/tldraw/tldraw/blob/main/packages/editor/editor.css).
- adash: compute visible world rect + 1 viewport margin at gesture end (and every 250ms during a long pan). Set `content-visibility: hidden` on non-visible `.cv-item`s (this keeps DOM and state, and skips paint and layout). Never cull selected items, items being edited, or **playing** embeds. Use `contain: layout paint style` on `.cv-item`. Add `paint` to the current `layout style` only if nothing (ring, handles, toolbar) overflows the item. The ring is inside, so move overflowing chrome to an overlay first **[est]**.
- Images: request a size based on on-screen size (tldraw passes `steppedScreenScale`, rounded up to a power of two, to its asset resolver; same page). With `/uploads`, serve 1× and 2× and switch at zoom > 1.5 **[est]**.

### 3.8 Iframes (YouTube, Spotify, browser card)
- An iframe swallows wheel and pointer events over itself. tldraw sets `pointerEvents: isInteractive ? 'auto' : 'none'`, where interactive = editing, or hovering while editing the same shape (https://github.com/tldraw/tldraw/blob/main/packages/tldraw/src/lib/shapes/embed/EmbedShapeUtil.tsx). adash's `.cv-shield` matches this.
- An iframe forces its own compositor layer. Under a scaled world, it re-rasters on zoom. adash accepts that cost: iframes (web, custom, embed) stay rendered during zoom, pan and when zoomed far out. Do not hide, `display:none`, poster-swap or unmount them for level of detail (owner decision; an `.is-zooming` `display:none` rule was removed for this).

---

## 4. Motion

### 4.1 Spring model
Apple: `Spring(duration: 0.5, bounce: 0.3)` → mass 1, stiffness 157.9, damping 17.6 (https://developer.apple.com/documentation/swiftui/spring). That matches stiffness = (2π/duration)², damping = 4π(1−bounce)/duration, which `spring-linear.mjs` reproduces exactly (157.91, 17.59). SwiftUI default `duration = 0.5`, `bounce = 0`. `.smooth`, `.snappy` and `.bouncy` also default to `duration 0.5` (https://developer.apple.com/documentation/swiftui/spring/smooth(duration:extrabounce:), …/snappy…, …/bouncy…). Their base bounce values are not on the doc pages. WWDC23 "Animate with springs" puts snappy at about 0.15 and bouncy at about 0.3: "~15% barely feels bouncy, ~30% noticeable" (https://developer.apple.com/videos/play/wwdc2023/10158/, via secondary notes **[unverified exact]**).

The curve shape depends only on bounce. Duration scales it. CSS duration = settle time (|1−x| < 0.001): ≈ 1.48×d for bounce 0, ≈ 1.40×d for 0.15, ≈ 1.29×d for 0.25. Browser support for `linear()`: Chrome 113, Firefox 112, Safari 17.2 (https://developer.chrome.com/docs/css-ui/css-linear-easing-function).

```css
:root {
  /* bounce 0 (SwiftUI .smooth) */
  --ease-smooth: linear(0, 0.005 1.2%, 0.02 2.3%, 0.046 3.7%, 0.08 5%, 0.113 6.2%, 0.16 7.7%, 0.363 13.7%, 0.464 16.8%, 0.513 18.5%, 0.559 20.2%, 0.638 23.3%, 0.675 25%, 0.709 26.7%, 0.767 30%, 0.817 33.5%, 0.861 37.3%, 0.9 41.8%, 0.93 46.7%, 0.954 52.2%, 0.972 58.3%, 0.984 65.2%, 0.992 73.5%, 0.996 83%, 1);
  /* bounce 0.15 (≈ .snappy) */
  --ease-snappy: linear(0, 0.002 0.7%, 0.006 1.3%, 0.024 2.7%, 0.055 4.2%, 0.094 5.7%, 0.134 7%, 0.189 8.7%, 0.413 15%, 0.514 18%, 0.61 21.2%, 0.656 22.8%, 0.694 24.3%, 0.729 25.8%, 0.765 27.5%, 0.824 30.7%, 0.873 34%, 0.914 37.5%, 0.946 41.3%, 0.971 45.5%, 0.988 50.2%, 1 55.7%, 1.005 61%, 1.006 67.7%, 1);
  /* bounce 0.25 (between snappy and bouncy) */
  --ease-bouncy: linear(0, 0.001 0.7%, 0.007 1.5%, 0.026 3%, 0.059 4.7%, 0.106 6.5%, 0.151 8%, 0.211 9.8%, 0.451 16.7%, 0.557 19.8%, 0.609 21.5%, 0.658 23.2%, 0.704 24.8%, 0.742 26.3%, 0.809 29.3%, 0.839 30.8%, 0.868 32.5%, 0.916 35.7%, 0.954 39%, 0.984 42.5%, 1.006 46.3%, 1.02 50.5%, 1.027 55.3%, 1.027 63%, 1.008 84%, 1);
  --ease-out-quick: cubic-bezier(0.25, 0.1, 0.25, 1); /* fallback / exits [est] */
}
```
Regenerate any curve with `node tools/spring-linear.mjs <duration> <bounce>`.

### 4.2 Interaction table [est: parameters chosen to feel like iOS/Freeform, built on the curves above]
| Interaction | Property | Value | Curve | CSS duration |
|---|---|---|---|---|
| press (button, card tap) | transform | scale(0.97) | smooth, d=0.2 | 300ms in, release snappy 420ms |
| select | ring opacity + scale 0.98→1 | — | snappy d=0.3 | 420ms |
| hover (pointer) | shadow-rest→hover via ::after opacity | — | smooth d=0.2 | 300ms |
| drag lift | transform scale(1.02) + lift ::after opacity 1 | — | smooth d=0.25 (≈interactiveSpring) | 370ms |
| drop settle | scale 1.02→1, lift opacity→0 | — | snappy d=0.4 | 560ms |
| snap/align nudge | translate | ≤ 8px | snappy d=0.3 | 420ms |
| add widget | opacity 0→1, scale 0.92→1 | — | bouncy d=0.45 | 580ms |
| remove widget | opacity→0, scale→0.96 | — | ease-out-quick | 180ms (exits fast, no spring) |
| menu/popover | opacity 0→1, scale 0.96→1, origin = anchor | — | snappy d=0.3 | 420ms; exit 150ms ease-out |
| sheet (settings) | translateY(16px)→0 + opacity | — | smooth d=0.5 | 740ms (opacity finishes at 250ms) |
| zoom-to-fit / zoom buttons | world transform via JS spring (rAF) | — | smooth d=0.45 | settle |

For JS-driven camera animations (`Board.tsx:254`), replace the current ease with the closed-form spring (function `pos` in `spring-linear.mjs`). It can carry velocity in from a pinch.

### 4.3 Reduced motion
```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 1ms !important; animation-iteration-count: 1 !important;
    transition-duration: 1ms !important; scroll-behavior: auto !important; }
}
```
Keep opacity fades at 150ms if desired (fades are not vestibular triggers) **[est]**. In JS, check `matchMedia('(prefers-reduced-motion: reduce)')`: jump the camera without tweening, and skip inertia.

---

## 5. Prioritized checklist (by visible impact)

1. `styles.css:248-249`: remove `backdrop-filter` from `.card`; set `background: var(--card)` (opaque). This is the largest pan/zoom FPS win and matches HIG "no glass in the content layer".
2. Replace the `:root` and dark token blocks in `styles.css:1-70` with §2.2 (wallpaper `#EEEDEA`/`#141416`, card `#FBFBFA`/`#1F1F22`, labels, accent, pos/neg).
3. `styles.css:121-124`: cut the four saturated wallpaper blobs to two, using `--wall-glow-a/b` (chroma ≤ 0.03), or drop them entirely.
4. Dot grid: move from `.board` background to a child `.grid` with `inset:-48px` and `transform: translate3d(x mod s, y mod s, 0)` written in `apply()` (`Board.tsx:206-207`). Change `background-size` only on zoom change.
5. `Board.tsx:204`: write `--iz` only when `v.zoom` changed (`if (v.zoom !== lastZoom)`). During a pinch, throttle it to 100ms and flush on gesture end.
6. Card shadow: `box-shadow: var(--shadow-rest)`. Hover and lift go through `.card::after { box-shadow: var(--shadow-lift); opacity: 0; transition: opacity 370ms var(--ease-smooth) }`. Delete `transition: box-shadow` (`styles.css:252`).
7. Drag lift (`canvas.css` `.board.is-dragging .cv-item.is-selected > .card`): `transform: scale(1.02)` plus `::after` opacity 1. On drop: `transition: transform 560ms var(--ease-snappy)`.
8. Add `--ease-smooth/--ease-snappy/--ease-bouncy` (§4.1) to `:root`. Replace every `cubic-bezier(0.2,0.9,0.3,1.1)` and `0.15s ease` per the §4.2 table.
9. Text levels: card body 14px/20px, title 15px/600, footnote 12px. No text below 11px. Uppercase eyebrows 11px/600/`letter-spacing:.04em`.
10. Font stack: replace `--font*` with §1.4 (drop `'SF Pro Text'/'SF Pro Display'`, add the Segoe UI Variable fallback).
11. Pos/neg amounts: use text-safe `--pos #1A7F37 / --neg #C7252A` (light) and `#4CD47A / #FF7A70` (dark). Use HIG `--pos-dot/--neg-dot` only for dots and chart strokes.
12. Stickies: map the `yellow|pink|green|blue|purple|gray` classes to `--sticky-*`. Text `var(--label)`. Shadow `--shadow-rest`. Drop the shadow when zoom < 0.35 (tldraw does the same LOD).
13. Frames: `background: rgb(<hue> / var(--frame-alpha)); border: 1px dashed rgb(<hue> / var(--frame-border-alpha))`. Label 22px/700 `--frame-label`.
14. Chrome (toolbar, add menu, zoom pill, settings): `background: var(--chrome); backdrop-filter: var(--chrome-blur); box-shadow: var(--shadow-chrome)`. Use the same recipe everywhere (`styles.css:160,205,1253,1348,1514`; `canvas.css:219,350,421`).
15. Add the `prefers-reduced-transparency` block (§3.3, item 5) and the global `prefers-reduced-motion` block (§4.3). Remove the partial block at `canvas.css:592`.
16. Culling: at gesture end, compute visible rect + 1 viewport margin and toggle `.is-offscreen { content-visibility: hidden }` on `.cv-item`. Exempt selected, editing and playing items.
17. Iframes: keep the `<iframe>` rendered at every zoom and during pan/zoom gestures (no poster swap, no `display:none`; see §3.8).
18. Selection ring: `--ring-width 2px`, `--ring-gap 3px`, colour `--ring`. Animate in with opacity + scale 0.98→1, 420ms `--ease-snappy`.
19. Squircle: card base `border-radius: 22px`. In `@supports (corner-shape: squircle)` use `34px`. Ring radius = card radius + gap, with the same `corner-shape`.
20. Pixel snap: at gesture end round `v.x, v.y` to `1/devicePixelRatio`, and re-apply without `will-change` (crisp text at rest).
21. Mouse-wheel detection (§3.5 heuristic): mouse wheel pans with a 120ms rAF tween, trackpad applies 1:1. Clamp the zoom step per event to ±10 deltaY units (tldraw).
22. Drag-pan inertia: velocity from the last 80ms, decay `0.998^dt`, stop below 0.02 px/ms. Never on wheel.
23. Dark-only `-webkit-font-smoothing: antialiased`. Light mode uses `auto` (test both on the owner's Mac. Keep whichever reads better).
24. Add/remove widget animations: add = opacity + scale 0.92→1 over 580ms `--ease-bouncy`. Remove = 180ms `--ease-out-quick` to opacity 0 / scale 0.96, then unmount.
25. Camera animations (`Board.tsx:240-257`, zoom buttons, fit): replace the tween with the closed-form spring (d=0.45, bounce 0), seeded with the current pinch velocity.

How to prove each step: Chrome DevTools > Performance, record a 5s trackpad pan over 30+ cards. Target: no frame > 16.7ms, "Paint" ≈ 0 during pan after items 1 and 4. Rerun `node tools/tokens-check.mjs` after any colour change.
