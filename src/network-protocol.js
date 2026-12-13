const MAX_COORDINATE = 10000;
const MAX_ID_LENGTH = 64;
const MAX_VEHICLE_LENGTH = 32;

/** Validate untrusted realtime driver packets before they reach scene entities. */
export function sanitizeDriverSnapshot(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const userId = String(payload.user_id || "").trim().slice(0, MAX_ID_LENGTH);
  const x = Number(payload.x);
  const z = Number(payload.z);
  const heading = Number(payload.heading);
  const sentAt = Number(payload.sent_at);
  const sequence = Number(payload.sequence ?? payload.sent_at);
  if (!userId || ![x, z, heading, sentAt, sequence].every(Number.isFinite)) return null;
  if (Math.abs(x) > MAX_COORDINATE || Math.abs(z) > MAX_COORDINATE) return null;
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sentAt < 1) return null;
  return {
    userId,
    x,
    z,
    heading,
    vehicle: String(payload.vehicle || "kx-sport").slice(0, MAX_VEHICLE_LENGTH),
    sentAt,
    sequence
  };
}

/** Convert shared driver heading into the PlayCanvas vehicle yaw convention. */
export function toVehicleYawDegrees(headingDegrees) {
  const heading = Number(headingDegrees);
  return Number.isFinite(heading) ? -heading : 0;
}
