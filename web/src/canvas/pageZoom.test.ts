import { describe, expect, it } from 'vitest';
import { isLevelZoomedLikely, isPinchZoomed, yieldZoomResetKey } from './pageZoom';

describe('page zoom detection', () => {
  it('pinch zoom = visual viewport scale off 1', () => {
    expect(isPinchZoomed({ scale: 1 })).toBe(false);
    expect(isPinchZoomed({ scale: 1.005 })).toBe(false);
    expect(isPinchZoomed({ scale: 1.6 })).toBe(true);
    expect(isPinchZoomed({ scale: 0.8 })).toBe(true);
    expect(isPinchZoomed({ scale: Number.NaN })).toBe(false);
  });

  it('browser zoom level hint from outer/inner width; unknown sizes are not zoomed', () => {
    expect(isLevelZoomedLikely({ scale: 1, outerWidth: 1440, innerWidth: 1440 })).toBe(false);
    expect(isLevelZoomedLikely({ scale: 1, outerWidth: 1440, innerWidth: 1200 })).toBe(true); // 120%
    expect(isLevelZoomedLikely({ scale: 1, outerWidth: 1440, innerWidth: 1600 })).toBe(true); // 90%
    expect(isLevelZoomedLikely({ scale: 1, outerWidth: 0, innerWidth: 1440 })).toBe(false);
  });

  it('⌘0 goes to the browser whenever the page may be zoomed', () => {
    expect(yieldZoomResetKey({ scale: 1, outerWidth: 1440, innerWidth: 1440 })).toBe(false);
    expect(yieldZoomResetKey({ scale: 2, outerWidth: 1440, innerWidth: 1440 })).toBe(true);
    expect(yieldZoomResetKey({ scale: 1, outerWidth: 1440, innerWidth: 1152 })).toBe(true);
  });
});
