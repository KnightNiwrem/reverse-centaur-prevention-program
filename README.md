# Reverse Centaur Prevention Program

**An AI sleep agent that wants you to stop using AI and go to sleep.**

Built for **Fly.io Hack-mas 2026** on **Fly.io Sprites**, using three live **Sprites connectors**: **OpenAI (`gpt-6.1-terra`)**, **Exa**, and **Speechify (`simba-3.2`)**.

> _Sleep well and become a proud centaur. Stay up until 3 a.m. supervising coding agents and become a reverse centaur: a human body with a horse's head._

## What It Does

- **Deterministic 5-Stage Living Avatar:** A continuous internal score (`0.00–100.00`) maps deterministically across five custom-illustrated SVG stages — _Reverse Centaur_, _Horse-Headed Apprentice_, _Human_, _Centaur in Training_, and _True Centaur_ — with reversible rolling recovery, exact per-night explanations, and an opt-in Hack-mas _Festive Stable Sweater_ toggle.
- **Affectionate Stablekeeper Coach & Midnight Idea Inbox:** Helps park unfinished coding-agent tasks, captures 2 a.m. startup ideas with one next step for morning, and firmly closes the conversation instead of inviting a midnight brainstorming rabbit hole.
- **Compassion Over Blame:** Poor sleep always moves the avatar regardless of cause (including involuntary insomnia, illness, or family emergencies), while the Stablekeeper switches deterministically to warm, blame-free support, suppresses jokes and cameos, and suggests real-world professional support when sleep difficulty persists.
- **Exa-Backed Sleep Research & Bedtime Companion (Fly Sprites Connector):** Discovers Fly's Exa gateway via `http://sprite.internal/v1/gateway/list` (zero API keys inside the Sprite) to retrieve reputable clinical/public-health sleep guidance with verified citations and calming bedtime reading. Retrieved pages are treated strictly as untrusted data.
- **Chief Safety Mare Cameos:** Occasional brief satirical appearances by an overly serious fictional equine adviser (always immediately overruled by the Stablekeeper; never blocks research, help, or rest; hard-suppressed during distress, muted mode, or wind-down closure).
- **Operation Lullaby (Speechify.ai TTS via Fly Sprites Connector + Fallback):** Consented dark full-viewport wind-down overlay with original verses, optional **Speechify.ai** narration (`simba-3.2`, voice `alec`, disk-cached so replays consume zero extra characters), gentle synthesized music-box chimes fallback, 35% default volume, sleep timer, immediate stop, smooth fade-out, and complete text-only support.
- **Isolated 8-Step Interactive Demo Tour:** Built-in labeled `"Simulated Demo Data"` showcase walking through the full arc without touching or overwriting local user data.

## Architecture

- **Runtime:** Single Bun TypeScript server (`src/main.ts`, `Bun.serve`, default port `8080`, `0.0.0.0`) bundling the TypeScript browser UI (`src/web/app.ts`) on startup.
- **Persistence:** Local SQLite (`bun:sqlite`, WAL mode) on the Sprite's persistent filesystem (`RCPP_DB_PATH`, default `./data/rcpp.sqlite`), surviving Sprite sleep and restart.
- **Zero-Key Sprites Connectors:**
  - **OpenAI** (`src/integrations/openai.ts`): Discovers `provider: "openai"` via `http://sprite.internal/v1/gateway/list` (Sprites 2) or `https://api.sprites.dev/v1/gateway/list` (Sprites 1), strictly allowlisted to **`gpt-6.1-terra`** with structured JSON outputs, safety/tone validation, and full local Stablekeeper fallback when offline.
  - **Exa** (`src/integrations/exa.ts`): Discovers `provider: "exa"` via the Sprites gateway, calling `POST /search` and `POST /contents` with sanitized topical keywords, domain filtering, rate limiting, and SQLite public-evidence caching.
  - **Speechify** (`src/integrations/speechify.ts`): Discovers `provider: "speechify"` via the Sprites gateway, calling `POST /v1/audio/speech` with ONLY the fixed fictional Operation Lullaby script (`simba-3.2`, voice `alec`), caching MP3 audio under `data/audio/`.

## Local Development

Requires [Bun](https://bun.sh/docs/installation) (`1.4.5+`).

```sh
bun install --frozen-lockfile
bun run start
```

Open `http://localhost:8080`.

### Scripts

- `bun run start` — run the server on `PORT` (default `8080`)
- `bun run dev` — run with file watching
- `bun run test` — run unit, integration, progression, audio, and UI tests
- `bun run lint` — lint with Biome (`--error-on-warnings`)
- `bun run fmt` / `bun run fmt:check` — format / check formatting with Biome
- `bun run check` — strict TypeScript type-checking (`tsc --noEmit`)

### Optional Local Environment Variables

When running inside a Fly.io Sprite with granted connectors, no API keys are needed. For local development outside a Sprite:

- `PORT` — HTTP port (default `8080`)
- `RCPP_DB_PATH` — SQLite file path (default `./data/rcpp.sqlite`)
- `OPENAI_GATEWAY_BASE_URL` or `OPENAI_API_KEY` — optional OpenAI endpoint/key (model strictly restricted to `gpt-6.1-terra`)
- `EXA_GATEWAY_BASE_URL` or `EXA_API_KEY` — optional Exa endpoint/key
- `SPEECHIFY_GATEWAY_BASE_URL` or `SPEECHIFY_API_KEY` — optional Speechify endpoint/key (`SPEECHIFY_MODEL` default `simba-3.2`, `SPEECHIFY_VOICE_ID` default `alec`)

## Deploying to Fly.io Sprites (Sprites 2)

1. Authenticate with Fly (`fly auth login`).
2. In the Fly.io dashboard (`Sprites → Connectors`), add your **Exa** (and optional **Speechify** / **Gemini**) BYOK connections and grant access to your Sprite name prefix (e.g., `rccp-`).
3. Create the Sprite and deploy:

```sh
fly sprites create rccp-stablekeeper --skip-console
SPRITE_NAME=rccp-stablekeeper ./scripts/deploy-sprite.sh
```

The script syncs the app to `/home/sprite/app`, stores SQLite and cached lullaby audio under `/home/sprite/data`, registers the `http` service on port `8080`, and verifies `/api/health` and discovered connectors.

## Privacy & Safety Notes

- This is a humorous personal sleep companion, **not** a clinical tool, diagnostic aid, or medical treatment. Repeated sleep difficulty surfaces a plain recommendation to consult a doctor or sleep specialist.
- Single-user architecture: keep your personal Sprite URL private (`auth: sprite`) and use only synthetic data in public demos.
- Exa queries send only sanitized topical keywords (no names or personal notes). Speechify TTS receives only the fixed fictional lullaby script. Memories can be inspected, edited, or deleted and all stored data can be wiped cleanly via the in-app **Privacy & data** drawer.
