// Peer-to-peer room voice. Signalling uses the existing Supabase Realtime room;
// audio itself travels directly between browsers (STUN only; no TURN relay).
export async function startRoomVoice(channel, userId, displayName, onStatus = () => {}, onPeerState = () => {}) {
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
  let stopped = false;
  let muted = false;
  let speakerEnabled = true;
  let audioContext = null;

  const say = message => { if (!stopped) onStatus(message); };
  const send = async payload => {
    if (stopped) return;
    const result = await channel.send({ type: "broadcast", event: "voice_signal", payload: { ...payload, from: userId } });
    if (result !== "ok") throw new Error("Voice connection signalling failed.");
  };

  function makePeer(peerId) {
    if (peers.has(peerId)) return peers.get(peerId);
    const pc = new RTCPeerConnection({
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" }
      ]
    });
    const state = { pc, pendingCandidates: [], audio: null, analyser: null, source: null, meterFrame: 0, speaking: false };
    peers.set(peerId, state);
    stream.getTracks().forEach(track => pc.addTrack(track, stream));
    pc.onicecandidate = event => {
      if (event.candidate) send({ to: peerId, type: "candidate", candidate: event.candidate.toJSON() }).catch(() => {});
    };
    pc.onnegotiationneeded = async () => {
      if (stopped || pc.signalingState !== "stable") return;
      try {
        const offer = await pc.createOffer();
        if (stopped || pc.signalingState !== "stable") return;
        await pc.setLocalDescription(offer);
        await send({ to: peerId, type: "offer", description: pc.localDescription });
      } catch (error) {
        say("Could not negotiate voice with a driver: " + error.message);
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
        state.analyser = audioContext.createAnalyser();
        state.analyser.fftSize = 512;
        state.source = audioContext.createMediaStreamSource(state.audio.srcObject);
        state.source.connect(state.analyser);
        const samples = new Uint8Array(state.analyser.fftSize);
        const measure = () => {
          if (stopped || !peers.has(peerId) || !state.analyser) return;
          state.analyser.getByteTimeDomainData(samples);
          let energy = 0;
          for (const sample of samples) { const value = (sample - 128) / 128; energy += value * value; }
          const speaking = Math.sqrt(energy / samples.length) > 0.035;
          if (speaking !== state.speaking) {
            state.speaking = speaking;
            onPeerState(peerId, speaking);
          }
          state.meterFrame = requestAnimationFrame(measure);
        };
        measure();
      } catch { /* Audio playback remains available if speech metering is unsupported. */ }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") say("Voice connected • " + peers.size + " driver(s).");
      if (pc.connectionState === "failed") say("Voice link failed. This network may need a TURN relay.");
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
    const ids = Object.values(presence || {}).flat().map(entry => String(entry.user_id || "")).filter(id => id && id !== userId);
    const wanted = new Set(ids);
    for (const [id, state] of peers) {
      if (!wanted.has(id)) {
        state.pc.close();
        if (state.meterFrame) cancelAnimationFrame(state.meterFrame);
        state.source?.disconnect();
        state.audio?.remove();
        onPeerState(id, false, true);
        peers.delete(id);
      }
    }
    for (const id of wanted) {
      if (peers.has(id)) continue;
      // A stable lexical initiator prevents both peers offering simultaneously.
      // The offer is created by onnegotiationneeded after local tracks are attached.
      makePeer(id);
    }
  }

  channel.on("broadcast", { event: "voice_signal" }, async ({ payload }) => {
    if (stopped || !payload || payload.to !== userId || !payload.from || payload.from === userId) return;
    const peerId = String(payload.from).slice(0, 64);
    const state = makePeer(peerId);
    try {
      if (payload.type === "offer" && payload.description) {
        if (userId.localeCompare(peerId) < 0) return;
        if (state.pc.signalingState !== "stable") await state.pc.setLocalDescription({ type: "rollback" });
        await state.pc.setRemoteDescription(payload.description);
        await flushCandidates(state);
        const answer = await state.pc.createAnswer();
        await state.pc.setLocalDescription(answer);
        await send({ to: peerId, type: "answer", description: state.pc.localDescription });
      } else if (payload.type === "answer" && payload.description && state.pc.signalingState === "have-local-offer") {
        await state.pc.setRemoteDescription(payload.description);
        await flushCandidates(state);
      } else if (payload.type === "candidate" && payload.candidate) {
        if (state.pc.remoteDescription) await state.pc.addIceCandidate(payload.candidate);
        else state.pendingCandidates.push(payload.candidate);
      }
    } catch (error) {
      say("Voice setup issue: " + error.message);
    }
  });
  channel.on("presence", { event: "sync" }, () => reconcile(channel.presenceState()).catch(error => say(error.message)));
  await reconcile(channel.presenceState());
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
      stopped = true;
      peers.forEach(state => { state.pc.close(); state.audio?.remove(); });
      peers.clear();
      stream.getTracks().forEach(track => track.stop());
      if (audioContext && audioContext.state !== "closed") await audioContext.close();
      peers.forEach((state, id) => onPeerState(id, false, true));
      say("Voice chat ended.");
    }
  };
}
