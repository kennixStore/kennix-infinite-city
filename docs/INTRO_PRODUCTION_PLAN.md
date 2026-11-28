# KENNIX: INFINITE CITY — Intro Production Plan

Status: pre-production / footage clearance in progress. This document is a plan, not a claim that a new intro has been rendered or integrated.

## Creative direction

Create an original, approximately 60-second, 16:9 cinematic opening for KENNIX: INFINITE CITY. It should feel like a premium open-world driving game reveal: grounded, realistic, restrained and atmospheric. Avoid toy-like CGI, generic neon overload, unrelated game footage, visible creator watermarks, HUDs, social-media overlays and third-party game/franchise branding.

The five user-submitted videos are visual references only. Do not reuse them in the shipped intro because the reviewed copies contain TikTok watermarks and/or third-party game branding and overlays.

## Proposed 60-second sequence

| Time | Beat | Visual / edit direction |
|---|---|---|
| 00:00–00:06 | Blackout / ignition | Near-black screen, subtle low engine-start texture, restrained light sweep. No loud logo sting. |
| 00:06–00:14 | City establishes | Wide night-city road or skyline shot; slow cinematic movement; title-safe negative space. |
| 00:14–00:23 | Car reveal | Close exterior detail: headlights, bodywork, wheel or rear three-quarter; deliberate cuts, realistic reflections. |
| 00:23–00:33 | Motion | Moving city/highway driving shot; controlled speed-ramp only if source frame rate supports it. |
| 00:33–00:43 | Performance | Track/drift or fast cornering shot, only if it is genuine footage and has no visible sponsor marks/logos. |
| 00:43–00:52 | World scale | Wide road / skyline / aerial establishing shot; sound opens up. |
| 00:52–01:00 | Identity / handoff | Original KENNIX: INFINITE CITY title reveal, short hold, then clean transition to the game's mode-selection/menu screen. |

## Technical target

- Master: 1920×1080, 16:9, H.264 MP4, AAC stereo.
- Frame rate: 30 fps output; preserve source motion cadence where possible.
- Audio: licensed/original engine and cinematic music layers; normalized and mixed so mobile speakers do not clip.
- Playback: muted autoplay attempt, explicit user-gesture sound enable, visible skip control, Escape skip on keyboard, reliable end/error handoff.
- Mobile: test on Android Chrome at phone aspect ratios; preserve full-frame crop and readable title treatment.
- Performance: target a sensible compressed file size; provide a poster frame and avoid blocking the game from loading.

## Candidate footage leads — not yet approved

These are individual Pexels pages with free-download metadata. They have not yet been downloaded and visually inspected frame-by-frame in this production pass, so none is approved for the final cut yet.

1. https://www.pexels.com/video/speeding-red-sports-car-close-up-29498801/ — 4070×2160, 16:9-ish (407:216), 10 seconds, night sports-car close-up. The page tags include Ferrari, so inspect for visible protected marks before considering use.
2. https://www.pexels.com/video/cars-are-driving-down-a-city-street-at-night-18598197/ — 7680×4320, 16:9, 19 seconds, busy city traffic at night. Strong establishing-shot candidate; inspect for visible brands, identifiable people and signs.
3. https://www.pexels.com/video/a-street-at-night-with-a-car-driving-down-it-16657008/ — 3840×2160, 16:9, 16 seconds, illuminated city street at night. Inspect the actual clip because the page description does not establish whether the vehicle is prominent or identifiable.
4. https://www.pexels.com/video/sports-car-on-car-park-13796181/ — 3840×2160, 16:9, 16 seconds, black sports car in a neon-lit city parking area. Inspect for visible badges, plates, people and any other third-party marks.

## Rights and clearance checks

Pexels states its videos are free for commercial use and can be modified, with attribution not required. Its terms also warn that depicted trademarks, logos, identifiable people, buildings and other third-party rights may require separate permission; do not imply endorsement by any depicted brand or person. Before shipping any clip, save its source page and licence record, inspect the full clip, reject prominent third-party marks and identifiable people where consent is unclear, and retain a credits/asset manifest in the repository.

Official references:
- https://www.pexels.com/license/
- https://www.pexels.com/terms-of-service/
- https://help.pexels.com/hc/en-us/articles/360042295214-Can-I-use-the-photos-and-videos-for-a-commercial-project

## Current repository state / blockers

- The repository already contains public/intro/kennix-intro.mp4 and a credits.txt file. The existing MP4 must be treated as a previous draft, not automatically accepted as the new final master.
- The game page already has an intro overlay, video element, sound button and skip button. The current main.js points the video element at public/intro/kennix-intro.mp4 and attempts muted autoplay.
- Candidate Pexels pages and their displayed metadata/licence have been checked. Actual video downloads and frame-by-frame inspection remain outstanding in this environment; the video CDN download endpoints are not accessible from the current network session.
- Therefore no new footage has been cleared, no new MP4 has been rendered, and no replacement has been committed by this plan.

## Approval gate before integration

Only replace the existing intro after all source clips and audio have been downloaded, inspected, licence-checked, edited into a coherent master, and tested in the actual game on desktop and Android. If a candidate shows a recognisable car badge, sponsor, watermark, creator overlay or identifiable person without clear rights, reject it rather than crop around it unless the crop is both visually clean and rights-safe.
