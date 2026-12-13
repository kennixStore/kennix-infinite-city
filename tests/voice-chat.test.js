import test from "node:test";
import assert from "node:assert/strict";
import { startRoomVoice } from "../src/voice-chat.js";

function setGlobal(name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  return () => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  };
}

test("voice requires an authenticated player", async () => {
  await assert.rejects(startRoomVoice({}, null, "Driver"), /Sign in again/);
});

test("voice reports unsupported browser APIs without requesting a microphone", async () => {
  const restoreWindow = setGlobal("window", {});
  const restoreNavigator = setGlobal("navigator", {});
  try {
    await assert.rejects(startRoomVoice({}, "player-1", "Driver"), /does not support/);
  } finally {
    restoreNavigator();
    restoreWindow();
  }
});

test("voice explains when microphone permission is denied", async () => {
  const restoreWindow = setGlobal("window", { RTCPeerConnection: class {} });
  const restoreNavigator = setGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async () => {
        const error = new Error("permission denied");
        error.name = "NotAllowedError";
        throw error;
      }
    }
  });
  try {
    await assert.rejects(startRoomVoice({}, "player-1", "Driver"), /Microphone permission was denied/);
  } finally {
    restoreNavigator();
    restoreWindow();
  }
});

test("voice startup failure after microphone permission releases acquired resources", async () => {
  const stoppedTracks = [];
  const removedListeners = [];
  class FakePeerConnection {}
  const restoreWindow = setGlobal("window", { RTCPeerConnection: FakePeerConnection });
  const restorePeerConnection = setGlobal("RTCPeerConnection", FakePeerConnection);
  const restoreNavigator = setGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async () => ({
        getTracks: () => [{ stop: () => stoppedTracks.push(true) }]
      })
    }
  });
  const channel = {
    on() {},
    off(event, filter) { removedListeners.push([event, filter.event]); },
    presenceState() { throw new Error("presence unavailable"); }
  };
  try {
    await assert.rejects(
      startRoomVoice(channel, "player-1", "Driver"),
      /presence unavailable/
    );
    assert.deepEqual(stoppedTracks, [true]);
    assert.deepEqual(removedListeners.sort(), [
      ["broadcast", "voice_signal"],
      ["presence", "sync"]
    ]);
  } finally {
    restoreNavigator();
    restorePeerConnection();
    restoreWindow();
  }
});
