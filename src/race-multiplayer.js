import { supabase } from "./backend.js";

const SAFE_TRACKS = new Set(["rural-ridge","rural-valley","downtown-loop","city-riverfront","urban-expressway","elevated-ring"]);
const SAFE_WEATHER = new Set(["clear","rain","fog","storm"]);
const SAFE_TIMES = new Set(["day","dusk","night"]);

// Every client sees the same host, regardless of device clock or join timestamp.
export function electRaceHost(userIds) {
  return [...new Set((userIds || []).filter(id => typeof id === "string" && id.length > 0))].sort()[0] || null;
}

export function sanitizeOnlineRaceConfig(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const track = String(value.track || "");
  const weather = String(value.weather || "clear");
  const time = String(value.time || "day");
  const laps = Math.max(1, Math.min(10, Math.floor(Number(value.laps) || 3)));
  if (!SAFE_TRACKS.has(track) || !SAFE_WEATHER.has(weather) || !SAFE_TIMES.has(time)) return null;
  return { track, weather, time, laps };
}

export async function joinRaceLobby(roomCode, callbacks = {}) {
  if (!supabase) throw new Error("Online services are not configured.");
  const room = String(roomCode || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 32);
  if (!room) throw new Error("Enter a valid race room code.");
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!auth.user) throw new Error("Sign in before joining an online race.");

  const userId = auth.user.id;
  const displayName = String(auth.user.user_metadata?.display_name || "Driver").slice(0, 24);
  const channel = supabase.channel("race-lobby:" + room, {
    config: { presence: { key: userId }, broadcast: { self: false } }
  });
  const players = new Map();
  const ready = new Set();
  const lastSequenceByUser = new Map();
  let hostId = null;
  let closed = false;
  let isReady = false;
  let lastSnapshotAt = 0;
  let snapshotInFlight = false;
  let snapshotSequence = 0;

  const publishLobby = () => {
    const list = [...players.values()].sort((a, b) => a.userId.localeCompare(b.userId));
    hostId = electRaceHost(list.map(player => player.userId));
    callbacks.onLobby?.({
      room, hostId, isHost: hostId === userId,
      players: list.map(player => ({ ...player, ready: ready.has(player.userId) }))
    });
  };

  channel.on("presence", { event: "sync" }, () => {
    players.clear();
    const state = channel.presenceState();
    for (const entries of Object.values(state)) for (const entry of entries) {
      if (typeof entry.user_id !== "string" || !entry.user_id) continue;
      players.set(entry.user_id, {
        userId: entry.user_id,
        displayName: String(entry.display_name || "Driver").slice(0, 24),
        joinedAt: String(entry.joined_at || "")
      });
      if (entry.ready === true) ready.add(entry.user_id);
      else ready.delete(entry.user_id);
    }
    for (const id of ready) if (!players.has(id)) ready.delete(id);
    for (const id of lastSequenceByUser.keys()) if (!players.has(id)) lastSequenceByUser.delete(id);
    publishLobby();
  });

  channel.on("broadcast", { event: "race_ready" }, ({ payload }) => {
    if (payload?.user_id !== userId && players.has(payload?.user_id)) {
      if (payload.ready) ready.add(payload.user_id);
      else ready.delete(payload.user_id);
      publishLobby();
    }
  });

  channel.on("broadcast", { event: "race_start" }, ({ payload }) => {
    // Reject starts from anyone except the deterministically elected host.
    if (!payload || payload.host_id !== hostId) return;
    const config = sanitizeOnlineRaceConfig(payload.config);
    if (!config) return;
    callbacks.onRaceStart?.({ config, hostId, startedAt: Number(payload.started_at) || Date.now() });
  });

  channel.on("broadcast", { event: "race_snapshot" }, ({ payload }) => {
    if (!payload || payload.user_id === userId || !players.has(payload.user_id)) return;
    const sequence = Number(payload.sequence);
    const previousSequence = lastSequenceByUser.get(payload.user_id) || 0;
    if (!Number.isSafeInteger(sequence) || sequence <= previousSequence) return;
    const snapshot = {
      userId: payload.user_id,
      x: Number(payload.x), z: Number(payload.z), heading: Number(payload.heading),
      speed: Math.max(0, Math.min(100, Number(payload.speed) || 0)),
      lap: Math.max(1, Math.min(10, Math.floor(Number(payload.lap) || 1))),
      progress: Math.max(0, Math.min(100000, Number(payload.progress) || 0)),
      sentAt: Number(payload.sent_at) || Date.now()
    };
    if (![snapshot.x, snapshot.z, snapshot.heading].every(Number.isFinite)) return;
    lastSequenceByUser.set(payload.user_id, sequence);
    callbacks.onDriverSnapshot?.(snapshot);
  });

  channel.on("broadcast", { event: "race_finish" }, ({ payload }) => {
    if (payload?.user_id && players.has(payload.user_id)) callbacks.onRaceFinish?.({
      userId: payload.user_id,
      time: Math.max(0, Number(payload.time) || 0),
      position: Math.max(1, Math.min(16, Math.floor(Number(payload.position) || 1)))
    });
  });

  await new Promise((resolve, reject) => {
    let settled = false;
    let tracking = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("Race lobby connection timed out."));
    }, 12000);
    channel.subscribe(async status => {
      callbacks.onConnectionState?.(status);
      if (status === "SUBSCRIBED") {
        if (tracking || settled) return;
        tracking = true;
        try {
          const result = await channel.track({
            user_id: userId,
            display_name: displayName,
            joined_at: new Date().toISOString(),
            ready: isReady
          });
          if (result !== "ok") throw new Error("Could not publish race lobby presence.");
          settled = true;
          clearTimeout(timeout);
          resolve();
        } catch (error) {
          settled = true;
          clearTimeout(timeout);
          reject(error);
        }
      } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
        tracking = false;
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error("Race lobby connection failed: " + status));
        }
      }
    });
  }).catch(async error => {
    await supabase.removeChannel(channel);
    throw error;
  });

  return {
    room,
    channel,
    userId,
    displayName,
    get isHost() { return hostId === userId; },
    get isReady() { return isReady; },
    async setReady(value) {
      isReady = Boolean(value);
      if (isReady) ready.add(userId);
      else ready.delete(userId);
      publishLobby();
      const tracked = await channel.track({
        user_id: userId, display_name: displayName,
        joined_at: new Date().toISOString(), ready: isReady
      });
      if (tracked !== "ok") throw new Error("Could not update race readiness.");
      const result = await channel.send({
        type: "broadcast", event: "race_ready",
        payload: { user_id: userId, ready: isReady }
      });
      if (result !== "ok") throw new Error("Could not update race readiness.");
    },
    async start(config) {
      if (hostId !== userId) throw new Error("Only the race host can start this event.");
      const safeConfig = sanitizeOnlineRaceConfig(config);
      if (!safeConfig) throw new Error("Race settings are invalid.");
      const currentPlayers = [...players.keys()];
      if (currentPlayers.length < 2) throw new Error("At least two drivers must join the lobby.");
      if (currentPlayers.some(id => !ready.has(id))) throw new Error("Every driver must be ready before the race starts.");
      const payload = { host_id: userId, config: safeConfig, started_at: Date.now() + 15000 };
      const result = await channel.send({ type: "broadcast", event: "race_start", payload });
      if (result !== "ok") throw new Error("Could not start the online race.");
      callbacks.onRaceStart?.({ config: safeConfig, hostId: userId, startedAt: payload.started_at });
    },
    async sendSnapshot(snapshot) {
      const now = Date.now();
      if (closed || snapshotInFlight || now - lastSnapshotAt < 100) return;
      const payload = {
        user_id: userId,
        sequence: ++snapshotSequence,
        x: Number(snapshot?.x), z: Number(snapshot?.z), heading: Number(snapshot?.heading),
        speed: Number(snapshot?.speed) || 0, lap: Number(snapshot?.lap) || 1,
        progress: Number(snapshot?.progress) || 0, sent_at: now
      };
      if (![payload.x, payload.z, payload.heading].every(Number.isFinite)) return;
      snapshotInFlight = true;
      try {
        const result = await channel.send({ type: "broadcast", event: "race_snapshot", payload });
        if (result !== "ok") throw new Error("Race position update failed.");
        lastSnapshotAt = now;
      } finally {
        snapshotInFlight = false;
      }
    },
    async finish(time, position) {
      const result = await channel.send({
        type: "broadcast", event: "race_finish",
        payload: { user_id: userId, time: Number(time) || 0, position: Number(position) || 1 }
      });
      if (result !== "ok") throw new Error("Could not publish race result.");
    },
    async leave() {
      if (closed) return;
      closed = true;
      ready.clear();
      players.clear();
      lastSequenceByUser.clear();
      await supabase.removeChannel(channel);
    }
  };
}
