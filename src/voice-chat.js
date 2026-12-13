// Peer-to-peer room voice. Supabase Realtime carries signalling only;
// audio travels directly between browsers. STUN is configured; there is no TURN relay.
export async function startRoomVoice(channel, userId, displayName, onStatus = () => {}, onPeerState = () => {}) {
  if (!userId) throw new Error("Sign in again before enabling voice chat.");
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
    throw new Error("This browser does not support in-game voice chat.");
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false
    });
  } catch (error) {
    if (error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError") {
      throw new Error("Microphone permission was denied. Allow microphone access in your browser settings.");
    }
    if (error?.name === "NotFoundError") throw new Error("No microphone was found on this device.");
    throw new Error("Could not start your microphone: " + (error?.message || "unknown error"));
  }

  const peers = new Map();
  const allowedPeers = new Set();
  // A hosting/backend layer may inject short-lived TURN credentials at runtime.
  // Never bake permanent TURN credentials into this public browser bundle.
  const runtimeIceServers = Array.isArray(globalThis.KENNIX_TURN_SERVERS)
    ? globalThis.KENNIX_TURN_SERVERS.filter(server =>
        server && (typeof server.urls === "string" || Array.isArray(server.urls)) &&
        server.username && server.credential
      )
    : [];
  const iceServers = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    ...runtimeIceServers
  ];
  let stopped = false;
  let muted = false;
  let speakerEnabled = true;
  let audioContext = null;
  const say = message => { if (!stopped) onStatus(message); };
  const send = async payload => {
    if (stopped) return;
    const result = await channel.send({
      type: "broadcast",
      event: "voice_signal",
      payload: { ...payload, from: userId }
    });
    if (result !== "ok") throw new Error("Voice connection signalling failed.");
  };

  function disposePeer(peerId, state) {
    if (state.disconnectTimer) clearTimeout(state.disconnectTimer);
    if (state.meterFrame) cancelAnimationFrame(state.meterFrame);
    state.source?.disconnect();
    state.pc.ontrack = null;
    state.pc.onicecandidate = null;
    state.pc.onconnectionstatechange = null;
    state.pc.close();
    state.audio?.pause();
    state.audio?.remove();
    onPeerState(peerId, false, true, "left");
  }

  function makePeer(peerId) {
    if (peers.has(peerId)) return peers.get(peerId);
    const pc = new RTCPeerConnection({ iceServers });
    const state = {
      pc, pendingCandidates: [], audio: null, analyser: null, source: null,
      meterFrame: 0, speaking: false, makingOffer: false, ignoreOffer: false,
      polite: userId.localeCompare(peerId) > 0, disconnectTimer: 0, restartAttempts: 0
    };
    peers.set(peerId, state);
    stream.getTracks().forEach(track => pc.addTrack(track, stream));

    pc.onicecandidate = event => {
      if (event.candidate) {
        send({ to: peerId, type: "candidate", candidate: event.candidate.toJSON() })
          .catch(error => say(error.message));
      }
    };

    pc.onnegotiationneeded = async () => {
      try {
        state.makingOffer = true;
        if (pc.signalingState !== "stable") return;
        await pc.setLocalDescription();
        await send({ to: peerId, type: "description", description: pc.localDescription });
      } catch (error) {
        say("Could not negotiate voice with a driver: " + error.message);
      } finally {
        state.makingOffer = false;
      }
    };

    pc.ontrack = event => {
      if (!state.audio) {
        state.audio = document.createElement("audio");
        state.audio.autoplay = true;
        state.audio.playsInline = true;
        state.audio.dataset.voicePeer = peerId;
        document.body.appendChild(state.audio);
      }
      state.audio.srcObject = event.streams[0] || new MediaStream([event.track]);
      state.audio.muted = !speakerEnabled;
      state.audio.play().catch(() => say("Tap ENABLE VOICE again if your browser blocks speaker playback."));
      try {
        audioContext ||= new AudioContext();
        if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
        state.analyser = audioContext.createAnalyser();
        state.analyser.fftSize = 512;
        state.source = audioContext.createMediaStreamSource(state.audio.srcObject);
        state.source.connect(state.analyser);
        const samples = new Uint8Array(state.analyser.fftSize);
        const measure = () => {
          if (stopped || !peers.has(peerId) || !state.analyser) return;
          state.analyser.getByteTimeDomainData(samples);
          let energy = 0;
          for (const sample of samples) {
            const value = (sample - 128) / 128;
            energy += value * value;
          }
          const speaking = Math.sqrt(energy / samples.length) > 0.035;
          if (speaking !== state.speaking) {
            state.speaking = speaking;
            onPeerState(peerId, speaking, false, "connected");
          }
          state.meterFrame = requestAnimationFrame(measure);
        };
        measure();
      } catch {
        // Audio playback remains available if speech metering is unsupported.
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        if (state.disconnectTimer) clearTimeout(state.disconnectTimer);
        state.disconnectTimer = 0;
        state.restartAttempts = 0;
        say("Voice connected • " + peers.size + " other driver(s).");
        onPeerState(peerId, state.speaking, false, "connected");
      } else if (pc.connectionState === "connecting" || pc.connectionState === "new") {
        onPeerState(peerId, false, false, "connecting");
      } else if (pc.connectionState === "disconnected") {
        onPeerState(peerId, false, false, "reconnecting");
        if (!state.disconnectTimer) {
          state.disconnectTimer = setTimeout(() => {
            state.disconnectTimer = 0;
            if (stopped || pc.connectionState !== "disconnected") return;
            if (state.restartAttempts < 1) {
              state.restartAttempts += 1;
              try { pc.restartIce(); say("Trying to restore a voice connection…"); }
              catch { say("Voice connection interrupted. Rejoin voice chat to retry."); }
            }
          }, 4500);
        }
      } else if (pc.connectionState === "failed") {
        onPeerState(peerId, false, false, "failed");
        if (state.restartAttempts < 1) {
          state.restartAttempts += 1;
          try { pc.restartIce(); say("Voice link failed; trying one ICE restart…"); }
          catch { say("Voice link failed. This network may need a TURN relay."); }
        } else {
          say("Voice link failed. This network may need a TURN relay.");
        }
      }
    };
    return state;
  }

  async function flushCandidates(state) {
    for (const candidate of state.pendingCandidates.splice(0)) {
      try { await state.pc.addIceCandidate(candidate); } catch {}
    }
  }

  async function reconcile(presence) {
    if (stopped) return;
    const roster = Object.values(presence || {}).flat()
      .map(entry => String(entry.user_id || ""))
      .filter(Boolean);
    const voiceRoster = [...new Set(roster)].sort().slice(0, 5);
    if (!voiceRoster.includes(userId)) {
      for (const [id, state] of peers) {
        disposePeer(id, state);
        peers.delete(id);
      }
      say("Voice supports up to five drivers at once. You can still drive and use room chat.");
      return;
    }
    const wanted = new Set(voiceRoster.filter(id => id !== userId));
    allowedPeers.clear();
    wanted.forEach(id => allowedPeers.add(id));
    for (const [id, state] of peers) {
      if (!wanted.has(id)) {
        disposePeer(id, state);
        peers.delete(id);
      }
    }
    for (const id of wanted) {
      if (!peers.has(id)) {
        makePeer(id);
        onPeerState(id, false, false, "connecting");
      }
    }
    if (roster.length > 5) say("Voice room limit: first five drivers are connected to voice.");
  }

  const voiceSignalHandler = async ({ payload }) => {
    if (stopped || !payload || payload.to !== userId || !payload.from || payload.from === userId) return;
    const peerId = String(payload.from).slice(0, 64);
    if (!allowedPeers.has(peerId)) return;
    const state = makePeer(peerId);
    const pc = state.pc;
    try {
      if (payload.type === "description" && payload.description) {
        const description = payload.description;
        const readyForOffer = !state.makingOffer &&
          pc.signalingState === "stable";
        const offerCollision = description.type === "offer" && !readyForOffer;
        state.ignoreOffer = !state.polite && offerCollision;
        if (state.ignoreOffer) return;
        if (offerCollision) await pc.setLocalDescription({ type: "rollback" });
        await pc.setRemoteDescription(description);
        await flushCandidates(state);
        if (description.type === "offer") {
          await pc.setLocalDescription();
          await send({ to: peerId, type: "description", description: pc.localDescription });
        }
      } else if (payload.type === "candidate" && payload.candidate) {
        if (pc.remoteDescription) {
          try { await pc.addIceCandidate(payload.candidate); }
          catch (error) { if (!state.ignoreOffer) throw error; }
        } else {
          state.pendingCandidates.push(payload.candidate);
        }
      }
    } catch (error) {
      say("Voice setup issue: " + error.message);
    }
  };
  const presenceSyncHandler = () => {
    reconcile(channel.presenceState()).catch(error => say(error.message));
  };
  channel.on("broadcast", { event: "voice_signal" }, voiceSignalHandler);
  channel.on("presence", { event: "sync" }, presenceSyncHandler);
  try {
    await reconcile(channel.presenceState());
  } catch (error) {
    stopped = true;
    channel.off("broadcast", { event: "voice_signal" });
    channel.off("presence", { event: "sync" });
    for (const [peerId, state] of peers) {
      if (state.disconnectTimer) clearTimeout(state.disconnectTimer);
      if (state.meterFrame) cancelAnimationFrame(state.meterFrame);
      state.source?.disconnect();
      state.pc.close();
      state.audio?.pause();
      state.audio?.remove();
      peers.delete(peerId);
    }
    stream.getTracks().forEach(track => track.stop());
    if (audioContext && audioContext.state !== "closed") {
      try { await audioContext.close(); } catch {}
    }
    throw error;
  }
  say("Microphone enabled • connecting to room drivers.");

  return {
    setMuted(value) {
      muted = Boolean(value);
      stream.getAudioTracks().forEach(track => { track.enabled = !muted; });
      say(muted ? "Microphone muted." : "Microphone live.");
      return muted;
    },
    get muted() { return muted; },
    setSpeakerEnabled(value) {
      speakerEnabled = Boolean(value);
      peers.forEach(state => { if (state.audio) state.audio.muted = !speakerEnabled; });
      say(speakerEnabled ? "Speakers on." : "Speakers off.");
      return speakerEnabled;
    },
    async stop() {
      if (stopped) return;
      say("Voice chat ended.");
      channel.off("broadcast", { event: "voice_signal" });
      channel.off("presence", { event: "sync" });
      for (const [id, state] of peers) disposePeer(id, state);
      peers.clear();
      allowedPeers.clear();
      stopped = true;
      stream.getTracks().forEach(track => track.stop());
      if (audioContext && audioContext.state !== "closed") {
        try { await audioContext.close(); } catch {}
      }
    }
  };
}
