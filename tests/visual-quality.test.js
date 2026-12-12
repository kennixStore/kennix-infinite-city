import test from "node:test";
import assert from "node:assert/strict";
import {
  createVisualQualityProfile,
  shouldRenderVisualAsset,
  shouldCastVisualAssetShadow,
  setVisualAssetShadowState
} from "../src/visual-quality.js";

test("Android performance profile uses a tighter authored-asset budget", () => {
  const mobile = createVisualQualityProfile({ mobile: true, quality: "performance" });
  const desktop = createVisualQualityProfile({ mobile: false, quality: "balanced" });
  assert.ok(mobile.maxVisibleDistanceSquared < desktop.maxVisibleDistanceSquared);
  assert.ok(mobile.shadowDistanceSquared < desktop.shadowDistanceSquared);
});

test("high quality desktop profile expands visibility and shadow distance", () => {
  const balanced = createVisualQualityProfile({ mobile: false, quality: "balanced" });
  const high = createVisualQualityProfile({ mobile: false, quality: "high" });
  assert.ok(high.maxVisibleDistanceSquared > balanced.maxVisibleDistanceSquared);
  assert.ok(high.shadowDistanceSquared > balanced.shadowDistanceSquared);
});

test("authored assets are culled only beyond their selected visibility radius", () => {
  const profile = createVisualQualityProfile({ mobile: true, quality: "balanced" });
  assert.equal(shouldRenderVisualAsset(100 * 100, profile), true);
  assert.equal(shouldRenderVisualAsset(400 * 400, profile), false);
  assert.equal(shouldRenderVisualAsset(Number.NaN, profile), false);
});

test("distant assets stop casting expensive shadows but still receive them", () => {
  const profile = createVisualQualityProfile({ mobile: true, quality: "balanced" });
  assert.equal(shouldCastVisualAssetShadow(70 * 70, profile), true);
  assert.equal(shouldCastVisualAssetShadow(180 * 180, profile), false);
});

test("shadow budget updates render components and mesh instances together", () => {
  const instance = {};
  const component = { meshInstances: [instance] };
  setVisualAssetShadowState([component], false);
  assert.equal(component.castShadows, false);
  assert.equal(component.receiveShadows, true);
  assert.equal(instance.castShadow, false);
  assert.equal(instance.receiveShadow, true);
});
