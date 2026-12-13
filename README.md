# KENNIX: INFINITE CITY

An original browser-first open-world driving and action game prototype built with PlayCanvas Engine and Vite. The agreed target is GTA V-style third-person gameplay with near-photorealistic visuals. The current city and vehicle geometry are temporary greybox placeholders and are being replaced; the game is not photorealistic yet.

## Offline gameplay included in code
- Procedural NOVA CITY road grid and district blocks.
- Four procedural vehicle silhouettes and tuning profiles.
- Paint selection and local garage persistence.
- Traffic with planned grid-junction turning with direction-aware vehicle facing, predictive following and cross-traffic conflict checks, pedestrians with signal-aware marked crossings and traffic yielding, driving controls, camera modes, collision response, repairs and prototype petrol stations with fuel consumption/refuelling.
- Police pursuit prototype and three-step local story campaign.
- Street sprint and distance objective.

## Online backend foundation added
- Supabase email/password registration, sign-in, password recovery and profile updates.
- In-game account interface, KX balance/transfer controls and per-player cloud save/load.
- Campaign XP, levels, driving distance and best sprint time can be saved to a player cloud record.
- Server-owned KX wallets and transaction ledger schema.
- Database-side welcome balance and authenticated, row-locked KX transfer RPC.
- Row-level security prevents direct client writes to wallet balances and transactions.

## Backend setup and security

Follow [docs/BACKEND_SETUP.md](docs/BACKEND_SETUP.md) before enabling online accounts, cloud saves or KX transfers. The connected Supabase project must be a dedicated KENNIX game project; never apply game migrations to DATOVA or another production application.

The game backend accepts a Supabase publishable key in the browser. A service-role/secret key must never be placed in Vite variables or shipped to the browser. GitHub Pages builds read `KENNIX_GAME_SUPABASE_URL` and `KENNIX_GAME_SUPABASE_PUBLISHABLE_KEY` from repository Actions secrets.

Online racing remains casual presence only. Client snapshots, XP and achievements are not trusted evidence for competitive outcomes or currency rewards. KX transfers are in-game transfers only and do not support cash-out.

## Phase 1 repository audit
The current implementation has been compared against the approved foundation. See [docs/PHASE_1_REPOSITORY_AUDIT.md](docs/PHASE_1_REPOSITORY_AUDIT.md) for what exists, what is partial, what must be replaced, and the recommended order of work. The audit is static; runtime and Android verification remain outstanding.

## Approved game foundation
The Phase 1 product decisions are recorded in [docs/PHASE_1_FOUNDATION.md](docs/PHASE_1_FOUNDATION.md). The agreed direction is a fictional international open world with Story Mode, Free Roam and later Online Multiplayer; custom player characters; switchable first-/third-person cameras; connected unlockable cities, towns and countryside; a player economy; and a near-photorealistic visual target. The project remains a prototype: these are approved goals, not claims that all systems are implemented.

## Build
`npm install` then `npm run check` and `npm run build`.


## Phase 2 world and experience design
The approved Nova City district plan, transport roadmap, character direction, story/economy/combat/health goals, hybrid driving standard, visual production priorities and zero-cost constraints are recorded in [docs/PHASE_2_WORLD_AND_EXPERIENCE_DESIGN.md](docs/PHASE_2_WORLD_AND_EXPERIENCE_DESIGN.md). These are design targets, not claims that the features are already implemented.
