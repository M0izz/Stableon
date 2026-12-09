# Hyperframes Composition Brief: Stableon ProofCrowd

## Objective
Create a polished 2 minute 30 second (`150s`) ad-style product demo walkthrough video explaining **Stableon ProofCrowd** — showcasing its real dark-obsidian optical-glass UI, end-to-end cryptographic user flows, subtle motion effects, and live Aevum Testnet (`44005`) proof points.

## Output
- Composition directory: `brag-output/composition/`
- Rendered video: `brag-output/brag.mp4`
- Poster thumbnail: `brag-output/brag.jpg`
- Format: landscape — `1920x1080` at `30 fps`
- Duration: `150s` (`2m 30s`, adapted cleanly from user's explicit 2–3 minute ad walkthrough request)

## Source Material
- Project root: `c:/Users/Moiz/Desktop/PROJECTS/Stableon`
- Primary files inspected: `README.md`, `docs/EVIDENCE.md`, `web/src/app/globals.css`, `web/src/app/page.tsx`, `web/src/app/launch/page.tsx`, `web/src/app/passports/page.tsx`, `web/src/app/portfolio/page.tsx`, `web/src/app/arena/page.tsx`
- Real captured UI screens (`assets/screens/`):
  - `01-home-hero.png` — `/` Fluted-Glass Prism hero
  - `02-home-architecture.png` — `/` Settlement Architecture & live Aevum stats
  - `03-home-campaigns.png` — `/` Live Aevum Escrow campaigns (`#3` Open, `#2` Circuit Breaker Tripped)
  - `04-launch-pq-merkle.png` — `/launch` Campaign Blueprint + PQ Hash Chain & Merkle Preview
  - `05-passports-cop-spoof.png` — `/passports` ERC-8004 Mint + live `"аlice_dev"` Cyrillic `CRITICAL_SPOOF` alert
  - `06-portfolio.png` — `/portfolio` ProofPass NFTs, Streaming Payroll & Service Revenue Simulator
  - `07-arena-horizon.png` — `/arena` Burnt-Copper Defense Horizon + 4-Layer Suite (`3 blocked`, `1 verified`)
  - `08-arena-trace.png` — `/arena` Execution Trace + Selective-Disclosure Merkle Proof JSON
- Product name: `Stableon ProofCrowd`
- Tagline / strongest claim: `Crowdfunding shouldn't require faith.` / `Anti-Rug Milestone Crowdfunding & Autonomous Contributor Payroll on QDay Aevum.`
- Copy that should appear cleanly:
  - `Crowdfunding shouldn't require faith.`
  - `Identity -> Escrow -> Release -> Streams`
  - `ERC-8004 Confirmation of Payee`
  - `Post-Quantum Keccak Hash Chains H^n(seed)`
  - `INJ-001 through INJ-006 Prompt Firewall`
  - `Ship work. Prove delivery. Unlock tUSD8.`

## Creative Direction
- Tone preset: `polished` (cinematic ad walkthrough)
- Creative direction: Obsidian optical-glass launch commercial with tactile hardware framing, crisp sans + mono typography pairings, smooth parallax UI pans, optical glass light sweeps, and zero generic SaaS fluff.
- Interpretation: Every technical claim pairs immediately with real captured screens or clean telemetry diagrams. Generous contrast and reading windows keep dense cryptographic concepts effortless to absorb over 150 seconds.
- Avoid:
  - Flashing/strobing effects or generic equalizer bars
  - Cluttered unaligned text overlapping UI chrome
  - Unverified claims not present in `docs/EVIDENCE.md` or app routes

## Visual Identity
- Background: `#050609` (Obsidian void), elevated surfaces `#0f1116`, subtle borders `rgba(255, 255, 255, 0.14)`
- Primary Text: `#f7f8fa`, Secondary: `#d2d6e0`, Muted: `#9aa2b4` (kept high-contrast to satisfy WCAG AA/AAA gate in `hyperframes check`)
- Accents: `#7ea6ff` (Optical Blue), `#e88b5d` (Burnt Copper), `#34d399` (Emerald Verified), `#f87171` (Crimson Blocked)
- Fonts: `@fontsource-variable/plus-jakarta-sans` + `@fontsource-variable/jetbrains-mono` (copied or loaded locally cleanly so offline Chrome render is 100% deterministic!)

## Storyboard Contract
150-second 7-scene timeline synced to `brag-output/brag-plan.md`:
1. `0s – 12s`: Hook — 3 Broken Promises -> Optical Reveal
2. `12s – 28s`: Reveal — Stableon ProofCrowd + Hero & Vault Architecture (`01-home-hero.png`, `02-home-architecture.png`)
3. `28s – 50s`: Identity & CoP Guard (`05-passports-cop-spoof.png` — live Cyrillic spoof block)
4. `50s – 74s`: Zero-Custody Escrow & PQ Blueprint (`04-launch-pq-merkle.png`, `03-home-campaigns.png`)
5. `74s – 102s`: 4-Layer Red-Team Arena & PQ Hash Chain (`07-arena-horizon.png`, `08-arena-trace.png`)
6. `102s – 128s`: Streaming Payroll, 15% Royalty Flywheel & Rage-Quit (`06-portfolio.png`, `03-home-campaigns.png`)
7. `128s – 150s`: Hardening Proof (`100` fuzz runs, `8/8` mutations killed, Aevum `44005` contracts) + Finale Lockup

## Audio
- Soundtrack: `assets/music/happy-beats-business-moves-vol-1-by-ende-dot-app.mp3` (`data-start="0"`, `data-duration="150"`, `data-volume="0.24"`, `data-fade-in="1.2"`, `data-fade-out="3.2"`).
- Audio-reactive envelope: subtle ambient optical-halo glow driven cleanly in deterministic `window.__hfAudioEnvelope(t)` / extracted beats JSON or harmonic envelope synchronized to `120.19 BPM` beat pulses (no waveforms/equalizers).
- SFX palette (all low/medium HF risk from Kenney library, staged in `assets/sfx/`):
  - `assets/sfx/impact/impactSoft_medium_001.ogg` / `_004.ogg` — scene transitions (`0.48` volume)
  - `assets/sfx/interface/drop_001.ogg`, `assets/sfx/casino/card-slide-1.ogg` — screen glides & blueprint cards (`0.38`–`0.42` volume)
  - `assets/sfx/interface/glitch_002.ogg` — spoof / prompt injection block beats (`0.34` volume)
  - `assets/sfx/interface/click_003.ogg`, `click_005.ogg`, `switch_007.ogg` — interactive highlights (`0.36`–`0.42` volume)
  - `assets/sfx/impact/impactBell_heavy_000.ogg`, `impactBell_heavy_003.ogg` — hero settle & finale payoff (`0.48` volume)

## Hyperframes Technical Contract
- Root wrapper: `<div id="root" data-composition-id="root" data-width="1920" data-height="1080" data-fps="30">`
- Scenes use `class="clip"`, `data-start`, `data-duration`, crisp CSS/GSAP paused timelines registered on `window.__timelines["root"]` (or per-scene deterministic seek-safe GSAP timeline scrubbed cleanly!).
- Localize/bundle fonts directly inside `assets/fonts/` (copied from `web/node_modules/@fontsource-variable/*`) so rendering is zero-network-flaky and typographically identical to the live web app!
- Must pass `npx hyperframes check` cleanly with zero errors before rendering.
