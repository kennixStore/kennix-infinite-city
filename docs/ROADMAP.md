# Development Roadmap

## Implemented in source; runtime verification pending
- [x] PlayCanvas/Vite browser foundation and responsive controls.
- [x] Procedural multi-road NOVA CITY grid.
- [x] Four primitive-built vehicle silhouettes and tuning presets.
- [x] Paint selection, local garage persistence and camera modes.
- [x] Traffic, pedestrian, collision, repair and sprint prototypes.
- [x] Probabilistic NPC turns between north-south avenues and east-west cross streets (prototype; runtime tuning pending).
- [x] Police interceptor pursuit with steering, chase acceleration, capture and escape timers.
- [x] Three-step story campaign with mission failure and retry flow.
- [x] Waterfront, Market Quarter and Industrial Edge district landmarks.
- [x] Supabase account service module (email/password, session, password recovery and profile update).
- [x] Per-player cloud-save service module.
- [x] Database migration for player profiles and KX wallet/ledger.
- [x] In-game account UI for registration, sign-in, password reset/update and display-name changes.
- [x] In-game cloud save/load and KX balance/transfer controls.
- [x] Casual online room presence and remote vehicle snapshot prototype.
- [x] Authenticated transactional KX transfer RPC with row locks and idempotency.
- [x] GitHub Actions syntax and production-build checks restored.

- [x] Two visible NOVA FUEL stations with local fuel gauge, fuel consumption and proximity refuelling (prototype; KX payment integration pending).

- [x] NPC traffic receives a planned next junction, lane-consistent facing, and deterministic turn timing instead of frame-by-frame random turns (prototype; signal and collision tuning still needs Android runtime testing).

- [x] NPC predictive following with speed-dependent safety gaps, player-car awareness, and perpendicular-traffic junction occupancy checks (prototype; real-time collision tuning still needs in-game testing).

- [x] Marked zebra crossings with pedestrians who wait for the safe signal phase, check approaching traffic, pause for nearby player vehicles, and trigger NPC traffic yielding while crossing (prototype; Android runtime validation pending).

- [x] City streetlight props and an accelerated day/night lighting cycle with ambient/sky transitions and automatic lamp glow at night (prototype; performance and visual tuning pending Android testing).

- [x] First visual-density pass: corrected the city-block placement so the main avenue corridors remain open, added facade windows/shopfronts/roof equipment, and dressed the boulevard with bus shelters, benches and planters (browser runtime and Android performance validation pending).
- [x] Procedural vehicle-detail pass: added windscreen panels, side glazing, mirrors, door seams, grille layers, aero trim, alloy rims and brake-disc details to the selectable vehicle silhouettes; NPC traffic cars also gained roof/glass details (still not equivalent to authored high-detail vehicle assets).
- [x] Refined the garage, HUD, touch controls and build-status presentation; corrected sky-dome face culling and camera render distance (visual runtime verification pending).

## Visual rebuild — highest priority
- [ ] Retire the primitive box-built city and placeholder vehicle silhouettes from the final presentation; keep them only as temporary greybox/test content.
- [ ] Establish a photorealistic rendering baseline with high-quality PBR materials, realistic sky/environment lighting, tone mapping, shadows, reflections and atmospheric depth.
- [ ] Replace the visible city blocks with authored, licensed realistic buildings, street props, vegetation and landmark assets; create a coherent Nigerian-inspired street scene rather than repeating primitive blocks.
- [ ] Replace all player and traffic placeholder cars with detailed licensed vehicles, correct wheel rigs, interiors, glass, lights and materials.
- [ ] Add realistic human character assets and animations, then tune third-person camera framing and movement.
- [ ] Optimise asset sizes, draw calls, shadows and streaming for Android/browser hardware; validate on an actual phone before expanding the world.

## Major 11 — visual rebuild foundation
- [x] Add device-aware visibility budgets for authored city architecture, vegetation and street props.
- [x] Reduce expensive shadow casting by camera distance while retaining shadow reception on visible assets.
- [x] Respect Performance, Balanced and High graphics settings when selecting asset visibility and shadow budgets.
- [x] Add automated tests for quality profiles, visibility cutoffs and shadow-state updates.
- [ ] Replace the remaining primitive city shells with authored licensed assets across the full first district.
- [ ] Capture browser screenshots and complete the Android device smoke test before visual sign-off.

This is a first implementation pass, not a claim that the complete photorealistic rebuild is finished. Browser and Android runtime verification remain required.

## Major 16 — audio and sound controls

- [x] Split game audio into independent master, music, engine, effects and city-ambience buses.
- [x] Add an in-game audio mixer with five live volume sliders and percentage readouts.
- [x] Persist player mix preferences locally and restore them safely on startup.
- [x] Add a reset-to-default mixer action and clamp invalid/out-of-range settings.
- [x] Route engine/vehicle audio, soundtrack, city ambience, UI cues, tyre squeal, horn, nitro and impact sounds through their respective buses.
- [x] Add unit tests for defaults, clamping and corrupted saved preferences.
- [x] Automatically mute the master output when the browser/game is backgrounded and restore the configured mix when it returns.
- [x] Test audio focus changes without mutating saved player volume preferences.

The audio mixer and category routing are implemented. Real-device speaker/headphone balancing and physical Android verification remain outstanding.

## Major 15 — multiplayer and social

- [x] Add a live online-room driver roster with each driver's display name and selected vehicle.
- [x] Identify the local driver and safely handle duplicate, missing or oversized presence entries.
- [x] Add one-tap friend invitations using the device share sheet, with clipboard and manual-copy fallbacks.
- [x] Include the room code and a room-specific game URL in invitations.
- [x] Add automated tests for roster sanitisation, ordering, participant limits and invitation links.

The social room roster and invitation flow are implemented. Supabase Realtime configuration, cross-device room tests, voice networking and authoritative multiplayer race hosting still require live backend/device verification. Client broadcast snapshots remain non-authoritative and must not award race rewards.

## Major 14 — career progression and rewards

- [x] Add a career rank track from Rookie through Rising Driver, Pro Driver, Elite and Legend.
- [x] Add level progress, XP remaining and milestone objectives to the driver profile.
- [x] Award one-time bonus XP for first race, first podium, first win, five races, five wins and first story mission.
- [x] Persist milestone claims locally to prevent repeated rewards after refresh or repeat race completion.
- [x] Include career milestone bonus XP in race completion rewards and refresh vehicle unlock progression.
- [x] Add automated tests for career ranks, XP progress, milestone thresholds and duplicate-claim prevention.

Career progression is implemented in source and covered by unit tests. Physical Android and end-to-end gameplay verification remain outstanding.

## Major 13 — race completion and results

- [x] Present a dedicated race-complete / vehicle-destroyed results state after the race ends.
- [x] Show the player's final position, winner, classified finishers, finish times, lap count, and fastest classified finish.
- [x] Clearly distinguish a destroyed vehicle / DNF from a completed finish.
- [x] Keep profile XP, race statistics, unlock refresh and result presentation idempotent so the render loop cannot award the same race repeatedly.
- [x] Add automated tests for circuit results, solo time trials, standings order and DNF classification.

The results screen is implemented and covered by unit tests. Physical-device presentation and end-to-end race completion still require Android runtime verification.

## Major 12 — first district realistic asset replacement
- [x] Centralise the first-district licensed building catalog into nine reusable asset groups.
- [x] Assign the catalog across all 36 first-district building plots with unique coordinates.
- [x] Measure imported GLB world bounds and automatically fit each building within its plot width, depth and height limits.
- [x] Keep building collision footprints registered while assets load; retain procedural shells when an authored asset fails.
- [x] Add automated tests for catalog coverage, unique plot placement and safe model scaling.
- [x] Verify all nine remote building GLB files return valid glTF data in desktop and Android-sized browser smoke tests.
- [ ] Capture and inspect the full first-district browser scene, correcting model orientation, ground contact and visual mismatches.
- [ ] Complete the real Android phone smoke test and tune asset density/performance.

The automated desktop and Android-sized Chromium workflows pass. All nine complete GLB files were parsed and checked for glTF 2.0 headers, declared file lengths, JSON chunks, meshes and nodes. This verifies the downloaded building files, not their final rendered appearance or performance on a physical Android phone. Major 12 remains in progress until those visual/device checks are completed.

## Still required
- [ ] Apply migration in Supabase and configure build environment variables.
- [ ] Deploy Supabase schema, configure credentials, and test account, profile, wallet and cloud-save UI end-to-end.
- [ ] Add verified server-side mission reward functions and anti-abuse limits.
- [ ] Add email verification, password reset and account deletion flows.
- [ ] Build authoritative multiplayer server, matchmaking and race validation.
- [ ] Replace primitive vehicles with licensed/authored detailed 3D models and interiors.
- [ ] Add visible damage states, proper vehicle physics and audio.
- [ ] Expand city streaming, authored landmarks and road navigation.
- [ ] Build full story campaign, character scenes and robust police AI.
- [ ] Run browser, Android, network, load and security tests.

A checked item means source code or schema was added. It does not mean the service is deployed, verified or production-ready.
