/**
 * Device-aware visibility and shadow budgets for authored city assets.
 * Distances are squared at the call site so the per-frame loop avoids sqrt.
 */
export function createVisualQualityProfile({ mobile = false, quality = "balanced" } = {}) {
  const preset = quality === "performance" ? "performance" : quality === "high" ? "high" : "balanced";
  const budgets = {
    performance: mobile ? { visible: 210, shadows: 78 } : { visible: 390, shadows: 135 },
    balanced: mobile ? { visible: 290, shadows: 112 } : { visible: 560, shadows: 190 },
    high: mobile ? { visible: 360, shadows: 145 } : { visible: 760, shadows: 270 }
  };
  const selected = budgets[preset];
  return Object.freeze({
    mobile: Boolean(mobile),
    quality: preset,
    maxVisibleDistanceSquared: selected.visible * selected.visible,
    shadowDistanceSquared: selected.shadows * selected.shadows
  });
}

export function shouldRenderVisualAsset(distanceSquared, profile) {
  return Number.isFinite(distanceSquared) && distanceSquared <= profile.maxVisibleDistanceSquared;
}

export function shouldCastVisualAssetShadow(distanceSquared, profile) {
  return Number.isFinite(distanceSquared) && distanceSquared <= profile.shadowDistanceSquared;
}

export function setVisualAssetShadowState(renderComponents, enabled) {
  for (const component of renderComponents || []) {
    component.castShadows = Boolean(enabled);
    component.receiveShadows = true;
    for (const instance of component.meshInstances || []) {
      instance.castShadow = Boolean(enabled);
      instance.receiveShadow = true;
    }
  }
}
