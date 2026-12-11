import test from "node:test";
import assert from "node:assert/strict";
import { createMobileResolutionController } from "../src/mobile-performance.js";

test("disabled controller never changes resolution", () => {
  const changes = [];
  const controller = createMobileResolutionController({ onScaleChange: scale => changes.push(scale) });
  for (let i = 0; i < 200; i++) controller.update(0.06);
  assert.equal(controller.getScale(), 1);
  assert.deepEqual(changes, []);
});

test("reduces render density only after sustained slow frames", () => {
  const changes = [];
  const controller = createMobileResolutionController({ enabled: true, onScaleChange: scale => changes.push(scale) });
  controller.update(0.2); // invalid long frame is ignored
  assert.equal(controller.getScale(), 1);
  for (let i = 0; i < 45; i++) controller.update(0.06);
  assert.equal(controller.getScale(), 0.85);
  assert.deepEqual(changes, [0.85]);
  for (let i = 0; i < 45; i++) controller.update(0.06);
  assert.equal(controller.getScale(), 0.7);
  assert.deepEqual(changes, [0.85, 0.7]);
});

test("restores resolution gradually after sustained fast frames", () => {
  const changes = [];
  const controller = createMobileResolutionController({ enabled: true, onScaleChange: scale => changes.push(scale) });
  for (let i = 0; i < 90; i++) controller.update(0.06);
  assert.equal(controller.getScale(), 0.7);
  for (let i = 0; i < 1200; i++) controller.update(0.016);
  assert.equal(controller.getScale(), 1);
  assert.deepEqual(changes, [0.85, 0.7, 0.85, 1]);
});

test("dispose freezes the controller", () => {
  const changes = [];
  const controller = createMobileResolutionController({ enabled: true, onScaleChange: scale => changes.push(scale) });
  controller.dispose();
  for (let i = 0; i < 100; i++) controller.update(0.06);
  assert.equal(controller.getScale(), 1);
  assert.deepEqual(changes, []);
});
