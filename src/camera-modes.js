export const CAMERA_MODES = Object.freeze(["chase", "far", "bonnet", "cockpit"]);

const CAMERA_LABELS = Object.freeze({
  chase: "NORMAL",
  far: "FAR VIEW",
  bonnet: "BONNET",
  cockpit: "COCKPIT"
});

export function normalizeCameraMode(mode) {
  return CAMERA_MODES.includes(mode) ? mode : "chase";
}

export function cameraModeLabel(mode) {
  return CAMERA_LABELS[normalizeCameraMode(mode)];
}

export function nextCameraMode(mode) {
  const current = normalizeCameraMode(mode);
  return CAMERA_MODES[(CAMERA_MODES.indexOf(current) + 1) % CAMERA_MODES.length];
}
