# KENNIX: INFINITE CITY — Game Design & Rebuild Brief

Status: agreed project direction; fresh rebuild, not continued patching of the old prototype.
Target: Android-first browser game, deployed on GitHub Pages. Keep the existing repository and public game URL.

## Agreed core decisions
- Six-car races: player plus five AI opponents.
- AI drivers have distinct behaviours/personality profiles (aggressive, defensive, technical/skilled, and balanced variants), while remaining within believable driving limits.
- Race lengths: Short (1 lap), Medium (3 laps), or Long (5 laps), selected before the race.
- One connected open-world setting with rural, modern urban, and lakeside districts. Build it as connected/streamed sections for mobile performance, not one enormous always-loaded scene.
- Two separate play modes: structured circuit racing and free roam.
- User confirmed these decisions on 2026-12-11.

## Racing mode
- Six cars line up on a real starting grid; player always starts in slot six behind five AI opponents; countdown 3, 2, 1, GO; all launch together.
- Race mode is a separate dedicated racing experience, not the free-roam open-world view. Before racing, player chooses Rural, City, or Urban, a specific track within that environment, and a Quick Race (five randomly selected opponents) or Custom Race (five manually selected opponents).
- Each of Rural, City, and Urban has multiple distinct circuit layouts. Current authored set: Rural Ridge, Rural Valley Run, Downtown Loop, City Riverfront, Urban Expressway, and Elevated Ring.
- Player selects weather (Clear, Rain, Fog, Storm) and time of day (Day, Dusk, Night). Weather changes tyre grip and road appearance; time of day changes lighting and sky presentation.
- Each AI opponent has a distinct personality, vehicle model, and performance profile affecting speed, acceleration, braking, handling, and grip.
- Race difficulty options: Easy, Normal, Hard, and Expert.
- After a race, show the full finishing order and race times, then offer Race Again or Return to Open World.
- Closed multi-lap circuits with bends, hairpins, elevation changes and varied layouts—not point-to-point straight checkpoint runs.
- Lap validation, positions 1–6, speed, timer, race completion and results.
- AI opponents race, overtake, defend, brake for corners and respond to the player and one another; no random sideways spinning or backwards driving.
- Vehicle-to-vehicle collision response and collision audio.
- Engine, acceleration, braking and tyre sounds.

## Connected world and environments
- Rural countryside: hills, farms, trees, villages, winding roads and sharp corners.
- Modern city: buildings/skyscrapers, bridges, tunnels, intersections, roundabouts and urban streets.
- Urban expressway: a separate high-speed route with broad road sections, elevation changes, and fast corners.
- Lakeside: lakes/rivers, waterfront roads, bridges, mountain scenery and winding routes by water.
- Free Roam is independent of Race mode, with moving traffic and no compulsory racing.
- Stream/load districts as needed for mobile performance.

## Vehicles
- Realistic proportions and detailed vehicle models, visibly rotating wheels and working steering.
- Headlights and brake lights.
- Convincing acceleration, braking, reverse and steering.
- Collision/damage response, distinct engine audio and handling.
- Customisation after the driving/racing foundation is reliable.

## Technical direction
- Rebuild gameplay cleanly in modular files; do not keep layering fixes onto the old prototype.
- Keep GitHub Pages deployment and Android browser compatibility.
- Use a modern WebGL renderer, imported GLB/GLTF vehicle/environment assets, and a dedicated physics/collision layer.
- Prioritise deterministic vehicle control, closed-loop track geometry, AI racing lines/waypoints and robust lap/position logic.
- Optimise for phones: adaptive render scale, sensible asset sizes, limited active world chunks and quality settings.
- Human multiplayer is not in the first milestone; polish solo racing against five AI drivers first.

## Milestones
1. Fresh technical foundation: app shell, renderer, loading/error handling, mobile input and project structure.
2. Driving sandbox: one vehicle, reliable forward/reverse/steering/braking, camera and collision tests.
3. Circuit race: closed track, grid/countdown, five AI, lap choices, positions and results.
4. Connected world: rural, urban and lakeside streamed districts; Free Roam traffic.
5. Audio, vehicle visuals, damage, optimisation and expanded content.

## Current implementation note (Major 20 race-mode work)
- Race configuration, environment selection, race lengths, Quick/Custom opponent selection, AI vehicle profiles, and an Urban Expressway circuit are implemented on `major-20/open-world-race-mode`.
- The current renderer still swaps to a dedicated circuit scene during structured races. The agreed seamless open-world race presentation, with environment-specific scenery and routes visible in the same connected world, remains a required integration task and must not be marked complete until implemented and tested.

## Quality rule
Do not call a feature complete just because a button or menu exists. Test actual behaviour, report what works and what remains, and do not claim CarX Street-level fidelity until the delivered build genuinely demonstrates it.