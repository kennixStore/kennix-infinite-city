/**
 * Distance-based world section streaming.
 * Factories are called only when a section enters loadDistance; their cleanup
 * callbacks run after the player leaves unloadDistance (hysteresis prevents churn).
 */
export function createWorldStreamer({ sections, loadDistance = 620, unloadDistance = 820, onLoad }) {
  if (!Array.isArray(sections) || typeof onLoad !== "function") {
    throw new TypeError("World streamer requires sections and an onLoad callback.");
  }
  if (!(loadDistance > 0) || !(unloadDistance > loadDistance)) {
    throw new RangeError("unloadDistance must be greater than loadDistance.");
  }
  const active = new Map();
  let disposed = false;

  function update(position) {
    if (disposed || !position) return;
    const px = Number(position.x), pz = Number(position.z);
    if (!Number.isFinite(px) || !Number.isFinite(pz)) return;

    for (const section of sections) {
      const distance = Math.hypot(px - section.x, pz - section.z);
      const key = section.id;
      if (!active.has(key) && distance <= loadDistance) {
        const cleanup = onLoad(section);
        active.set(key, typeof cleanup === "function" ? cleanup : () => {});
      } else if (active.has(key) && distance >= unloadDistance) {
        active.get(key)();
        active.delete(key);
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const cleanup of active.values()) cleanup();
    active.clear();
  }

  return {
    update,
    dispose,
    getActiveIds: () => [...active.keys()]
  };
}
