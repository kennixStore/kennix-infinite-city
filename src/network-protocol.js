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

/** Accept room chat only from a current member and use the presence-owned name. */
export function sanitizeRoomChat(payload, roomMembers, ownUserId = "") {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const userId = String(payload.user_id || "").trim().slice(0, MAX_ID_LENGTH);
  if (!userId || userId === ownUserId || !roomMembers?.has?.(userId)) return null;
  const message = String(payload.message || "").trim().slice(0, 180);
  if (!message) return null;
  const member = roomMembers.get(userId);
  const sentAt = Number(payload.sent_at);
  return {
    userId,
    displayName: String(member?.displayName || "Driver").slice(0, 24),
    message,
    sentAt: Number.isFinite(sentAt) && sentAt > 0 ? sentAt : Date.now()
  };
}

/** Reject realtime vehicle updates unless their sender is currently in this room. */
export function sanitizeRoomDriverSnapshot(payload, roomMembers, ownUserId = "") {
  const snapshot = sanitizeDriverSnapshot(payload);
  if (!snapshot || snapshot.userId === ownUserId || !roomMembers?.has?.(snapshot.userId)) return null;
  return snapshot;
}
