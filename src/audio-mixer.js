export const AUDIO_MIX_DEFAULTS = Object.freeze({
  master: 0.82,
  music: 0.62,
  engine: 0.9,
  effects: 0.82,
  ambience: 0.28
});

const CHANNELS = Object.keys(AUDIO_MIX_DEFAULTS);

export function normalizeAudioMix(input = {}) {
  const result = {};
  for (const channel of CHANNELS) {
    const raw = Number(input?.[channel]);
    result[channel] = Number.isFinite(raw)
      ? Math.min(1, Math.max(0, raw))
      : AUDIO_MIX_DEFAULTS[channel];
  }
  return result;
}

export function parseAudioMix(serialized) {
  if (!serialized) return { ...AUDIO_MIX_DEFAULTS };
  try {
    return normalizeAudioMix(JSON.parse(serialized));
  } catch {
    return { ...AUDIO_MIX_DEFAULTS };
  }
}

/**
 * Resolve output gain without mutating saved player preferences.
 * Browser backgrounding silences the master output, then restores the
 * configured mix when the game becomes visible again.
 */
export function getAudioOutputLevels(input = {}, enabled = true, focused = true) {
  const mix = normalizeAudioMix(input);
  return {
    master: enabled && focused ? 1.8 * mix.master : 0,
    music: mix.music,
    engine: mix.engine,
    effects: mix.effects,
    ambience: mix.ambience
  };
}
