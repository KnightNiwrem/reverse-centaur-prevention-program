# Reverse Centaur Prevention Program

**An AI sleep agent that wants you to stop using AI and go to sleep.**

Built for **Fly.io Hack-mas 2026** on **Fly.io Sprites**, using three **Sprites connectors**: **OpenAI** (Responses API), **Exa**, and **Speechify** (`simba-3.2`).

> _Sleep well and become a proud centaur. Stay up until 3 a.m. supervising coding agents and become a reverse centaur: a human body with a horse's head._

## What It Does

A first visit opens on a welcome screen: set a sleep goal in two short steps, try the demo, or skip. After that the app is one screen: a conversation with the Stablekeeper, with your avatar and saved spaces beside it (in a drawer on a phone). Neither setup nor skipping it calls a model.

- **Chat first:** Ask, vent or say how you slept. When you describe a night or a sleep goal, the Stablekeeper opens the matching form already filled in; nothing is saved until you confirm it. Saved nights, parked ideas, research and bedtime reading appear as cards in the conversation.
- **Shortcuts that skip the model:** The buttons under the conversation (and the **+** menu) log a night, adjust tonight's plan, set your goal, park an idea, search Exa or fetch a reading directly.
- **One-night adjustments:** A wedding, early flight or deadline can move bedtime for a single night, today or up to two weeks ahead. Tell the Stablekeeper or use the form; night mode and the countdown follow the adjusted time, and the regular schedule resumes by itself. **Sleep Goals** lists tonight's plan and the nights ahead, each with a reset.
- **Coach check-ins:** A short, dismissible prompt above the conversation changes with the time of day: log last night, wrap up as bedtime approaches, or keep it light after wind-down. You can also opt in to a browser notification 30, 45 or 60 minutes before bed, which only fires while the tab is open.
- **Urgent help:** A button on every screen opens fixed emergency and crisis-line guidance that needs no connection and no model.
- **Sidebar:** Chat, Morning Inbox, Sleep History, Sleep Goals, and Privacy & Data open from the sidebar without a model call.
- **Deterministic 5-Stage Living Avatar:** A continuous internal score (`0.00–100.00`) maps deterministically across five illustrated stages — _Reverse Centaur_, _Horse-Headed Apprentice_, _Human_, _Centaur in Training_, and _True Centaur_ — with reversible rolling recovery, exact per-night explanations, and an opt-in Hack-mas _Festive Stable Sweater_ that redresses every stage. Portraits dim at night.
- **Affectionate Stablekeeper Coach & Midnight Idea Inbox:** An OpenAI agent that can look up sleep research, park a 2 a.m. idea with one next step for morning, fetch quiet bedtime reading and offer Operation Lullaby. By day it helps review the inbox and plan the evening; at night it winds the conversation down instead of inviting a brainstorming rabbit hole. Each reply is labelled with who wrote it.
- **Compassion Over Blame:** Poor sleep always moves the avatar regardless of cause (including involuntary insomnia, illness, or family emergencies), while the Stablekeeper switches deterministically to warm, blame-free support, suppresses jokes and cameos, and suggests real-world professional support when sleep difficulty persists.
- **Real Help When It Matters:** A message describing immediate danger gets brief, calm guidance to seek emergency or crisis support, with no jokes, cameos or lullaby. If OpenAI cannot answer such a message, a clearly labelled offline safety response is shown instead. Ordinary poor sleep is never treated as an emergency.
- **Exa-Backed Sleep Research & Bedtime Companion:** Retrieves reputable clinical and public-health sleep guidance with citations, and calming bedtime reading. Retrieved pages are treated strictly as untrusted data.
- **Chief Safety Mare Cameos:** Occasional brief satirical appearances by an overly serious fictional equine adviser (always immediately overruled by the Stablekeeper; never blocks research, help, or rest; hard-suppressed during distress, muted mode, or wind-down closure).
- **Operation Lullaby:** A consented, dark, full-screen wind-down with original verses, optional **Speechify** narration (voice `alec`, cached on disk so replays use no extra characters), 35% default volume, sleep timer, immediate stop, fade-out, and complete text-only support.
- **Guided 8-Step Demo Tour:** A `"Simulated Demo Data"` showcase of the full arc, offered on the welcome screen, in the sidebar and, on wider screens, the top bar. It runs entirely on scripted content and a pre-recorded Speechify lullaby, making no OpenAI, Exa or Speechify calls. Each browser session gets its own demo profile, which never reads or changes your personal data and can be reset on its own.

### When a provider is unavailable

There is no silent switch to another provider. If OpenAI cannot answer, the coach shows the error and adds no reply; check-ins, the Morning Inbox, memories and settings keep working. If Speechify cannot narrate, Operation Lullaby says so plainly, keeps the provider's error under **Technical details**, and offers quiet text mode. A page showing a profile that has since changed (for example, the demo was entered or reset in another tab) has its writes refused and asks you to refresh.

## Architecture

- **Runtime:** Single Bun TypeScript server (`src/main.ts`, `Bun.serve`, default port `8080`, `0.0.0.0`) bundling the TypeScript browser UI (`src/web/app.ts`) on startup. The UI uses no framework: `views/onboarding-gate.ts` stands in for the workspace on a first visit, `shell.ts` handles layout and navigation, `stable-store.ts` holds the saved data on screen, `profile-panels.ts` connects the conversation and saved spaces to it, and `views/` draws each part. The avatar and Chief Safety Mare illustrations are WebP files in `public/art/`, named in `src/domain/artwork.ts` and served from `/art/`.
- **Persistence:** Local SQLite (`bun:sqlite`, WAL mode) on the Sprite's persistent filesystem (`RCPP_DB_PATH`, default `./data/rcpp.sqlite`), surviving Sprite sleep and restart.
- **Zero-Key Sprites Connectors:** Each provider is discovered through the Sprites gateway, so no API keys live in the Sprite.
  - **OpenAI** (`src/integrations/openai.ts`): Calls `POST /v1/responses` with validated function tools. The model and reasoning effort are configurable (`OPENAI_MODEL`, default `gpt-6.1-terra`; `OPENAI_REASONING_EFFORT`, default `low`).
  - **Exa** (`src/integrations/exa.ts`): Calls `POST /search` and `POST /contents` with sanitized topical keywords, domain filtering, rate limiting, and SQLite public-evidence caching.
  - **Speechify** (`src/integrations/speechify.ts`): Calls `POST /v1/audio/speech` with only the fixed fictional Operation Lullaby script (`simba-3.2`, voice `alec`), caching MP3 audio under `data/audio/`.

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
- `bun run test` — run unit, integration, progression, audio, and UI tests (no provider accounts needed)
- `bun run lint` — lint with Biome (`--error-on-warnings`)
- `bun run fmt` / `bun run fmt:check` — format / check formatting with Biome
- `bun run check` — strict TypeScript type-checking (`tsc --noEmit`)

### Optional Environment Variables

- `PORT` — HTTP port (default `8080`)
- `RCPP_DB_PATH` — SQLite file path (default `./data/rcpp.sqlite`)
- `OPENAI_MODEL` — OpenAI model (default `gpt-6.1-terra`)
- `OPENAI_REASONING_EFFORT` — `none`, `low` (default), `medium`, `high`, `xhigh` or `max`

Inside a Fly.io Sprite with granted connectors, no API keys are needed. For local development outside a Sprite:

- `OPENAI_GATEWAY_BASE_URL` or `OPENAI_API_KEY` — optional OpenAI endpoint/key
- `EXA_GATEWAY_BASE_URL` or `EXA_API_KEY` — optional Exa endpoint/key
- `SPEECHIFY_GATEWAY_BASE_URL` or `SPEECHIFY_API_KEY` — optional Speechify endpoint/key (`SPEECHIFY_MODEL` default `simba-3.2`, `SPEECHIFY_VOICE_ID` default `alec`)

## Deploying to Fly.io Sprites (Sprites 2)

1. Authenticate with Fly (`fly auth login`).
2. In the Fly.io dashboard (`Sprites → Connectors`), add your **OpenAI**, **Exa** and **Speechify** BYOK connections and grant access to your Sprite name prefix (e.g., `rccp-`).
3. Create the Sprite and deploy:

```sh
fly sprites create rccp-stablekeeper --skip-console
SPRITE_NAME=rccp-stablekeeper ./scripts/deploy-sprite.sh
```

The script syncs the app to `/home/sprite/app`, stores SQLite and cached lullaby audio under `/home/sprite/data`, registers the `http` service on port `8080`, and verifies `/api/health` and discovered connectors.

## Privacy & Safety Notes

- This is a humorous personal sleep companion, **not** a clinical tool, diagnostic aid, or medical treatment. Repeated sleep difficulty surfaces a plain recommendation to consult a doctor or sleep specialist.
- Single-user architecture: everyone who can open the app shares one personal profile, so keep your Sprite URL private (`auth: sprite`) and use only synthetic data in public demos.
- The coach sends your message and limited coaching context, including editable memories, a summary of recent sleep and any one-night schedule adjustments with their notes, to OpenAI. Leave identifying details out of messages and memories.
- Exa queries send only sanitized topical keywords (no names or personal notes). Speechify receives only the fixed fictional lullaby script.
- Memories can be inspected, edited, or deleted, and all personal data can be erased from the in-app **Privacy & Data** dialog. During the demo, that dialog resets only the simulated session.
