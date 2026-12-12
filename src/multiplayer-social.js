export function buildRoomRoster(players = [], ownUserId = "") {
  const seen = new Set();
  return (Array.isArray(players) ? players : [])
    .filter(player => player && typeof player === "object")
    .map(player => ({
      userId: String(player.userId || "").slice(0, 64),
      displayName: String(player.displayName || "Driver").trim().slice(0, 24) || "Driver",
      vehicle: String(player.vehicle || "kx-sport").slice(0, 32),
      isYou: Boolean(ownUserId && player.userId === ownUserId)
    }))
    .filter(player => {
      if (!player.userId || seen.has(player.userId)) return false;
      seen.add(player.userId);
      return true;
    })
    .sort((a, b) => Number(b.isYou) - Number(a.isYou) || a.displayName.localeCompare(b.displayName))
    .slice(0, 32);
}

export function createRoomInviteMessage(roomCode, gameUrl = "") {
  const room = String(roomCode || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 32);
  if (!room) throw new Error("A valid room code is required.");
  let url = "";
  try {
    const parsed = new URL(gameUrl);
    parsed.searchParams.set("room", room);
    url = parsed.toString();
  } catch {
    url = "";
  }
  return "Join my KENNIX Infinite City room: " + room.toUpperCase() + (url ? "\n" + url : "");
}
