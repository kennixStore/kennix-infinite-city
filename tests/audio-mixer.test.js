import test from "node:test";
import assert from "node:assert/strict";
import { AUDIO_MIX_DEFAULTS, normalizeAudioMix, parseAudioMix } from "../src/audio-mixer.js";

test("audio mixer provides balanced independent channel defaults", () => {
  const mix = normalizeAudioMix();
  assert.deepEqual(mix, { ...AUDIO_MIX_DEFAULTS });
  assert.equal(Object.keys(mix).length, 5);
});

test("audio mixer clamps channel values and restores invalid channels", () => {
  const mix = normalizeAudioMix({ master: 1.7, music: -0.2, engine: 0.4, effects: "bad" });
  assert.equal(mix.master, 1);
  assert.equal(mix.music, 0);
  assert.equal(mix.engine, 0.4);
  assert.equal(mix.effects, AUDIO_MIX_DEFAULTS.effects);
  assert.equal(mix.ambience, AUDIO_MIX_DEFAULTS.ambience);
});

test("saved audio mixer settings parse safely and reject corrupt JSON", () => {
  assert.deepEqual(parseAudioMix('{"master":0.5,"music":0.3}'), {
    ...AUDIO_MIX_DEFAULTS, master: 0.5, music: 0.3
  });
  assert.deepEqual(parseAudioMix("{broken"), { ...AUDIO_MIX_DEFAULTS });
  assert.deepEqual(parseAudioMix(null), { ...AUDIO_MIX_DEFAULTS });
});
