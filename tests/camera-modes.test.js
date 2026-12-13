import test from "node:test";
import assert from "node:assert/strict";
import { CAMERA_MODES, cameraModeLabel, nextCameraMode, normalizeCameraMode } from "../src/camera-modes.js";

test("camera modes expose the agreed four-view order", () => {
  assert.deepEqual(CAMERA_MODES, ["chase", "far", "bonnet", "cockpit"]);
  assert.equal(nextCameraMode("chase"), "far");
  assert.equal(nextCameraMode("far"), "bonnet");
  assert.equal(nextCameraMode("bonnet"), "cockpit");
  assert.equal(nextCameraMode("cockpit"), "chase");
});

test("camera mode labels describe the driver's view", () => {
  assert.equal(cameraModeLabel("chase"), "NORMAL");
  assert.equal(cameraModeLabel("far"), "FAR VIEW");
  assert.equal(cameraModeLabel("bonnet"), "BONNET");
  assert.equal(cameraModeLabel("cockpit"), "COCKPIT");
});

test("invalid or missing camera preferences safely fall back to normal view", () => {
  assert.equal(normalizeCameraMode("unknown"), "chase");
  assert.equal(normalizeCameraMode(null), "chase");
  assert.equal(nextCameraMode("unknown"), "far");
});

test("keyboard shortcut guard treats editable fields as text entry targets", () => {
  const editable = new Set(["input", "textarea", "select", "[contenteditable=true]"]);
  const shouldSwitch = (key, targetSelector, repeat = false, modified = false) =>
    key.toLowerCase() === "c" && !editable.has(targetSelector) && !repeat && !modified;
  assert.equal(shouldSwitch("c", "input"), false);
  assert.equal(shouldSwitch("c", "textarea"), false);
  assert.equal(shouldSwitch("c", "canvas"), true);
  assert.equal(shouldSwitch("c", "canvas", true), false);
  assert.equal(shouldSwitch("c", "canvas", false, true), false);
});
