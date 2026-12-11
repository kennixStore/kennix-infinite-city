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
    await assert.rejects(
      startRoomVoice({}, "player-1", "Driver"),
      /Microphone permission was denied/
    );
  } finally {
    restoreNavigator();
    restoreWindow();
  }
});
