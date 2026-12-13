import test from "node:test";
import assert from "node:assert/strict";
import { bindTouchControls } from "../src/mobile-input.js";

function mockButton(control) {
  const handlers = new Map();
  const classes = new Set();
  const captures = new Set();
  return {
    dataset: { control }, disabled: false,
    classList: {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value)
    },
    addEventListener(type, handler) { handlers.set(type, handler); },
    removeEventListener(type) { handlers.delete(type); },
    setPointerCapture(id) { captures.add(id); },
    hasPointerCapture(id) { return captures.has(id); },
    releasePointerCapture(id) { captures.delete(id); handlers.get("lostpointercapture")?.({ pointerId: id }); },
    fire(type, pointerId) { handlers.get(type)?.({ pointerId, preventDefault() {} }); },
    hasListener: type => handlers.has(type)
  };
}

test("touch controls support simultaneous gas and steering pointers", () => {
  const gas = mockButton("gas"), left = mockButton("left"), held = new Set();
  const controls = bindTouchControls([gas, left], held);
  gas.fire("pointerdown", 1);
  left.fire("pointerdown", 2);
  assert.deepEqual([...held].sort(), ["gas", "left"]);
  assert.equal(gas.classList.contains("is-pressed"), true);
  gas.fire("pointerup", 1);
  assert.deepEqual([...held], ["left"]);
  left.fire("pointercancel", 2);
  assert.equal(held.size, 0);
  controls.dispose();
});

test("multiple pointers on one pedal keep it held until the final release", () => {
  const gas = mockButton("gas"), held = new Set();
  const controls = bindTouchControls([gas], held);
  gas.fire("pointerdown", 10);
  gas.fire("pointerdown", 11);
  gas.fire("pointerup", 10);
  assert.equal(held.has("gas"), true);
  gas.fire("lostpointercapture", 11);
  assert.equal(held.has("gas"), false);
  assert.equal(gas.classList.contains("is-pressed"), false);
  controls.dispose();
});

test("clear releases every held input after app interruption", () => {
  const gas = mockButton("gas"), brake = mockButton("brake"), held = new Set();
  const controls = bindTouchControls([gas, brake], held);
  gas.fire("pointerdown", 1);
  brake.fire("pointerdown", 2);
  controls.clear();
  assert.equal(held.size, 0);
  assert.equal(gas.classList.contains("is-pressed"), false);
  assert.equal(brake.classList.contains("is-pressed"), false);
  assert.equal(gas.hasPointerCapture(1), false);
  assert.equal(brake.hasPointerCapture(2), false);
  controls.dispose();
});

test("toggle controls delegate once without entering held state", () => {
  const hazard = mockButton("hazards"), held = new Set();
  let toggles = 0;
  const controls = bindTouchControls([hazard], held, { onToggle: id => { if (id !== "hazards") return false; toggles++; return true; } });
  hazard.fire("pointerdown", 1);
  assert.equal(toggles, 1);
  assert.equal(held.size, 0);
  controls.dispose();
});

test("dispose removes event listeners and clears held inputs", () => {
  const gas = mockButton("gas"), held = new Set();
  const controls = bindTouchControls([gas], held);
  gas.fire("pointerdown", 4);
  controls.dispose();
  assert.equal(held.size, 0);
  assert.equal(gas.hasListener("pointerdown"), false);
});
