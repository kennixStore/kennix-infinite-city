/**
 * Pointer-safe touch control binding for mobile driving.
 * Tracks each pointer independently so multi-touch works and interrupted
 * gestures cannot leave acceleration, braking or steering held indefinitely.
 */
export function bindTouchControls(buttons, held, { onToggle = () => false } = {}) {
  const activePointers = new Map();
  const listeners = [];

  function listen(button, type, handler) {
    button.addEventListener(type, handler);
    listeners.push(() => button.removeEventListener(type, handler));
  }

  function release(button, pointerId) {
    const pointers = activePointers.get(button);
    if (!pointers || !pointers.delete(pointerId)) return;
    if (pointers.size === 0) {
      activePointers.delete(button);
      held.delete(button.dataset.control);
      button.classList.remove("is-pressed");
    }
  }

  for (const button of buttons || []) {
    const id = button.dataset.control;
    if (!id) continue;
    listen(button, "pointerdown", event => {
      if (button.disabled) return;
      event.preventDefault();
      if (onToggle(id, button)) return;
      let pointers = activePointers.get(button);
      if (!pointers) {
        pointers = new Set();
        activePointers.set(button, pointers);
      }
      if (pointers.has(event.pointerId)) return;
      pointers.add(event.pointerId);
      held.add(id);
      button.classList.add("is-pressed");
      try { button.setPointerCapture(event.pointerId); } catch {}
    });
    const onRelease = event => release(button, event.pointerId);
    listen(button, "pointerup", onRelease);
    listen(button, "pointercancel", onRelease);
    listen(button, "lostpointercapture", onRelease);
  }

  function clear() {
    for (const [button, pointers] of activePointers) {
      for (const pointerId of pointers) {
        try {
          if (button.hasPointerCapture?.(pointerId)) button.releasePointerCapture(pointerId);
        } catch {}
      }
      held.delete(button.dataset.control);
      button.classList.remove("is-pressed");
    }
    activePointers.clear();
  }

  function dispose() {
    clear();
    listeners.splice(0).forEach(remove => remove());
  }

  return { clear, dispose };
}
