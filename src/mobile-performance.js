/**
 * Adaptive render-density controller for mobile GPUs.
 * It never changes physics time or vehicle simulation; only the canvas pixel
 * density is adjusted after sustained frame-time pressure.
 */
export function createMobileResolutionController({ enabled = false, onScaleChange = () => {} } = {}) {
  const scales = [1, 0.85, 0.7];
  let index = 0;
  let slowSeconds = 0;
  let fastSeconds = 0;
  let disposed = false;
  const getScale = () => scales[index];

  function update(dt) {
    if (!enabled || disposed || !Number.isFinite(dt) || dt <= 0 || dt > 0.12) return getScale();
    // Ignore brief spikes and use sustained frame-time windows to avoid
    // visibly oscillating resolution during ordinary traffic or collisions.
    if (dt > 1 / 38) {
      slowSeconds += dt;
      fastSeconds = 0;
      if (slowSeconds >= 2.5 && index < scales.length - 1) {
        index++;
        slowSeconds = 0;
        onScaleChange(scales[index]);
      }
    } else if (dt < 1 / 57) {
      fastSeconds += dt;
      slowSeconds = 0;
      if (fastSeconds >= 9 && index > 0) {
        index--;
        fastSeconds = 0;
        onScaleChange(scales[index]);
      }
    } else {
      slowSeconds = 0;
      fastSeconds = 0;
    }
    return getScale();
  }

  function dispose() {
    disposed = true;
    slowSeconds = 0;
    fastSeconds = 0;
  }

  return { update, getScale, dispose };
}
