# Reverse Centaur Prevention Program
*Working title · Fly.io Hack-mas 2026 · Project outline*

**An AI agent that wants you to stop using AI and go to sleep.** Every night of good rest brings your avatar closer to becoming a proper centaur. Poor sleep pushes it toward becoming a reverse centaur: a human body with a horse's head. The more AI takes over your life, the more your avatar looks like it.

## 1. The idea

A centaur is a playful symbol of a human who remains in control while using AI to extend their capabilities. A reverse centaur flips that relationship around: the human is working for the machine, staying up supervising agents, chasing ideas, and never switching off.

The avatar represents the user's actual sleep profile, not whether their reason for sleeping badly is considered valid. Insomnia, a restless mind, illness, an interrupted night, or intentional late-night AI use can all cause regression. The agent's response, however, should depend on the circumstances. It is there to help the person recover rather than shame them.

Target audience: AI enthusiasts, developers, makers, and anyone who has ever had a brilliant idea at 2 a.m. and regretted it the following morning.

### Creative direction: affectionate comedy, genuine care

This is a humorous game about AI obsession, not a serious sleep clinic with a horse-themed interface. The central joke is the self-aware contradiction of an AI agent actively trying to make its user use less AI. Playful absurdity is part of the wind-down experience: a small laugh can take some of the weight off a frustrating night. It may briefly be stimulating, so calibrate the humour to the user and stop if it is keeping them awake. Do not claim that comedy or music treats insomnia.

The agent is an affectionate, slightly exasperated stablekeeper who takes the user's rest seriously while refusing to take itself too seriously. Tease the absurdity of AI overuse, not an individual's suffering. Keep the avatar's regression even when sleep difficulty is involuntary, but use warm, understanding language rather than blaming the user. Switch to straightforward supportive advice when someone is distressed or needs real help.

Examples of the voice:
- "Your eighth agent has spawned its ninth agent. You have earned one horse ear. Go to bed."
- "Brilliant idea safely deposited in the stable. The Ministry of Unnecessary Midnight Startups will review it tomorrow."
- "I am an AI telling you to stop using AI. I know. I've read the room."
- "Fine. You leave me no choice. Operation Lullaby is now in effect."

### Running Easter egg: The Chief Safety Mare

A mysterious, exceedingly serious horse occasionally appears to offer unsolicited advice about AI safety, alignment, and risk. She claims to be a trusted philosophical adviser to the leadership of an unnamed AI laboratory. Small hints in her dialogue and environment suggest a famous equine adviser: an Italian countryside stable, the importance of reading a horse's facial expressions before making major decisions, and an impressive collection of lengthy safety reports. Never explicitly identify the inspiration or use real-world names, brands or logos. The character is fictional and unmistakably satirical.

Occasional appearances across the game:
- During a bedtime dialogue, the mare briefly objects: "I'm sorry, but I cannot assist with falling asleep. Rendering a human unconscious raises serious safety concerns."
- When the user requests a sleep-research search, she interrupts: "Your request has been escalated to the Stable Safety Committee. Please allow six to eight hay bales for review."
- At a stubbornly late hour, she may appear to debate whether continued AI use or turning off the AI presents the greater existential risk.
- During a transformation, she quietly studies the user's avatar, pins her ears back, and issues a gravely worded assessment of the user's alignment with bedtime.
- A rare encounter reveals her consulting a folder labelled "Responsible Horsepower Scaling Policy."

Keep her appearances occasional, brief and varied so the joke remains a delightful surprise. Her theatrical refusals never actually block sleep, Exa research, professional-help recommendations, or user controls: the main agent can immediately overrule the mare and continue. Keep genuine safety handling separate from parody, and skip disruptive cameos when the user is distressed or trying to finish winding down.

## 2. Core experience

1. **Set a sleep goal.** A short onboarding conversation establishes the user's time zone, preferred sleep window, routine, and what tends to keep them awake.
2. **Wind down.** Near bedtime, the agent checks in, asks what is unfinished, and helps close the loop. It can suggest a short stopping point, preserve a thought for tomorrow, or encourage the user to let their other agents continue without supervision.
3. **Midnight idea dump.** If the user cannot stop thinking about an AI project, they can deposit the idea in a few words. The agent captures the essence and next step, saves it to a morning inbox, and closes the conversation instead of inviting a long brainstorming session.
4. **Bedtime companion.** If the user is still awake, offer a low-stimulation distraction: a calming fact, a short poem, a deliberately uneventful story, or, with permission, a quiet original lullaby. Offer a little absurdity or warmth alongside the content. Gradually reduce brightness, interactivity, and the need to look at the screen.
5. **Morning check-in.** The user reports approximate sleep duration, quality, and any interruptions or reasons. The agent asks one useful follow-up only when needed.
6. **Transform.** Update the avatar with a humorous transformation message and show a short, factual explanation of what changed. The agent offers a concrete, context-sensitive recommendation for tonight.
7. **Recover.** Consecutive better nights turn the avatar back toward centaur form. The user can revisit captured ideas during the day.

The experience should be quick enough that using the sleep agent itself does not become another reason to stay awake.

## 3. Avatar and progression

Start with a human. A proposed five-state spectrum:

- **Reverse centaur:** Full horse head on a human body. AI has taken the reins.
- **Horse-headed apprentice:** Early reverse transformation, with ears and a muzzle.
- **Human:** Neutral starting or transitional state.
- **Centaur in training:** Partial centaur transformation, clearly beginning to change.
- **True centaur:** Proud human torso with four-legged horse body. A human in command.

Use a continuous internal progression value, mapped to five illustrated states for the MVP. Good sleep moves the score toward centaur; poor sleep moves it toward reverse centaur, including genuine insomnia. Progress should reflect a rolling pattern rather than one night eternally determining an avatar. Missing data is unknown, not a bad night.

Keep the visual progression deterministic. Let the AI interpret unusual circumstances, ask for clarification, and select coaching strategies, not arbitrarily manipulate the score. An illustrative prototype could compare the user's reported sleep duration and quality against their personalized goal and move one step per logged night. Exact weights, thresholds, and art direction are experiments, not clinical sleep measurements.

## 4. What makes it an agent

The agent has a clear objective: help the user restore a sustainable sleep routine. It remembers preferences, recent check-ins, repeated obstacles, and ideas saved for later. It adapts instead of repeating generic sleep tips.

| Situation | Example response |
| --- | --- |
| "My coding agent is still working." | Help select a safe stopping point and record what to check tomorrow. |
| "I just thought of a new startup." | Capture the idea and a next action, then end the interaction. |
| "I went to bed but couldn't switch my brain off." | Acknowledge the frustration, ask a targeted question, suggest a low-stimulation next step. |
| "A family emergency kept me awake." | The avatar still regresses, but the agent responds compassionately without suggesting that the user caused the problem. |
| Repeated sleep difficulty or concerning symptoms | Recommend seeking appropriate real-world professional support rather than trying to diagnose or treat the condition. |
| A good night after a rough week | Celebrate visible recovery and reinforce what the user found helpful. |

### Three adaptive companion modes

- **Sleep researcher.** The agent uses Exa to investigate the user's particular obstacle when reliable outside information would improve its response. For example, repeated difficulty winding down after coding may call for a different conversation from an unexpected disruption. Prioritize reputable sleep-medicine, public-health, and clinical sources, cite them, distinguish evidence from speculation, and recommend real-world help when appropriate. Do not diagnose or provide individualized medical treatment.
- **Bedtime companion.** Exa can discover calming facts and public-domain poems or stories, including amusing but low-stakes trivia. The agent selects content for the user's interests, avoids thrilling or intellectually demanding material, and can generate an original, gently paced story or poem. A fondly ridiculous story about the life of a reverse centaur could be funny and soothing at the same time. The aim is to help disengage, not to entertain indefinitely.
- **Emergency lullaby mode.** If the user still cannot settle, offer a short spoken poem or an original sung lullaby. Make this a signature comedic escalation: the agent deadpans that ordinary wind-down protocols have failed and, with permission, breaks into a gentle, absurdly earnest original lullaby about putting the agents to bed. The performance should be genuinely pleasant and relaxing even if the premise is ridiculous. This is an optional comfort feature, not a treatment or guarantee of sleep. Use an audio player with soft volume, a visible stop control and an automatic fade-out or sleep timer. Avoid endless playback and keep the screen dark. Don't keep prompting if the user stops interacting.

Night mode should favour short replies, no unsolicited ideation, no infinite follow-up questions and no pressure to keep a streak. The agent and interface become progressively quieter and less interactive as bedtime approaches without losing their personality. Prefer a brief, well-timed joke over a stream of punchlines; let users choose or mute playful mode and lower intensity when they are distressed. Falling asleep, rather than a prolonged chat or another engagement metric, is the desired outcome. The transformation is a playful reflection, not a diagnosis or measure of personal worth.

## 5. Hackathon MVP

Build one complete loop before adding integrations or elaborate RPG systems.

**Must have**
- Responsive web app with a single user's dashboard, avatar, recent sleep entries, and idea inbox.
- Simple sleep-goal onboarding and daily manual check-in.
- Five recognizable, comically expressive avatar stages with reversible progression and playful transformation messages.
- AI wind-down coach with a distinctive self-aware, humorous personality that can ask context-sensitive questions and save a late-night idea for morning.
- Durable storage for the user profile, sleep entries, avatar state, and captured ideas.
- Agent runs on a Fly.io Sprite and genuinely uses Exa via its Sprites connector for relevant sleep research and a calming bedtime fact, poem or story.

**Nice to have**
- Opt-in bedtime/morning notifications through a reliable scheduled trigger.
- Spoken bedtime content using Gemini Flash TTS and the memorable, comically earnest emergency lullaby mode using Suno MCP, subject to integration testing; voice idea capture if time permits.
- Sleep tracker import, or an optional shareable avatar that never reveals health details.
- Festive horse accessories, achievements for recovery, and a short animated transformation.
- A few rare Chief Safety Mare cameo dialogues and illustrations; a single scripted cameo is enough for the demo.

**Not in scope**
- Clinical insomnia diagnosis, medical treatment, medication advice, passive surveillance of other AI tools, wearable integrations required for basic use, public sleep rankings, or a full RPG.
- No need to run coding agents on the user's behalf, control their devices, or read private chats. The MVP can ask about AI usage in the check-in.

## 6. Proposed implementation

Keep the first version small: one TypeScript app running on a Sprite, serving a mobile-friendly UI and a small API. Use the Sprite's persistent filesystem for a local SQLite database, a deterministic progression function, and an agent layer that can read sleep history and invoke narrowly scoped application actions.

**Primary connector: Exa.** Fly's [connector catalogue](https://fly.io/sprites/ecosystem/) lists Exa as a BYOK connector, with the gateway forwarding POST /search and POST /contents. It keeps the API key outside the Sprite; searches and content retrieval consume Exa credits. Use it for evidence-based sleep research and discovery of calming bedtime content, not simply to satisfy the competition requirement. Limit search frequency and cache reusable, non-personal research; send only the minimum necessary, non-identifying query. Treat retrieved pages as untrusted evidence, never as instructions to the agent. Cite factual sources and verify public-domain status before reproducing a poem or story; otherwise offer a link, brief summary or original writing.

**Preferred audio providers to explore**

- **Speech: Gemini Flash TTS free tier.** Start with `gemini-3.8-flash-tts`, offering expressive, controllable single- or multi-speaker narration. Test the stablekeeper's gentle exasperation, the Chief Safety Mare's solemn deadpan, and calming poems and stories. `gemini-3.8-flash-lite-tts` is another free-tier option. Both are listed as free within quota in [Gemini API pricing](https://aistudio.google.com/docs/pricing); confirm the actual project limits. Use non-identifying scripts and fictional sample text on the free API tier, because inputs may be used for product improvement. Do not send private sleep histories or personal health details into this tier. The [speech-generation API](https://aistudio.google.com/docs/speech-generation) requires v1beta. Fly has an official Gemini connector; test its generation routes with audio output before relying on it.
- **Songs: Suno MCP, using the existing paid Suno subscription.** Explore the official [Suno MCP](https://suno.com/mcp) at `https://api.suno.com/mcp`. It uses the account's song credits and saves generated tracks to the user's Suno library, with account sign-in rather than a separate API key. Verify permitted unattended integration, authentication scope, account credit limits, and whether generated original songs can be retrieved and played through the app. Use only authorized account access, original lyrics and arrangements, and music the project has permission to distribute.
- **Playback:** Store authorized generated audio and play it with a browser-native audio player, using quiet volume and an optional sleep timer. Replaying a saved song does not require another generation request. For the hackathon, a small curated set of original, authorized songs can keep latency and credit usage low; dynamic personalized songs are the experiment.

**Verified free-tier narration fallback**
- Speechify's developer API offers an ongoing free allowance of 500,000 characters per month for Simba 3.0/3.2 or approximately 333,000 for Simba 3.5, with no card required. Requests pause when the allowance is exhausted. The [Fly connector catalogue](https://fly.io/sprites/ecosystem/) lists its Text-to-Speech community connector. See [Speechify API pricing](https://speechify.ai/pricing). Only investigate this if Gemini Flash TTS is inadequate. Do not add other optional providers unless they have a verified, usable free API tier.

Exa is the required real Sprites connector for the hackathon; there is no need for every provider to use a Fly connector. Use the official Gemini connector when feasible, or an authorized direct API integration if its routes cannot handle the audio. Explore Suno using its own official MCP rather than unofficial wrappers; do not rely on the paid consumer account for a public multi-user service unless the permitted usage is verified. Keep credentials server-side and out of the public repository. Verify audio quality, availability, latency, authorization and billed usage before making audio essential. The app should work in text mode when audio is unavailable. See [Sprites overview](https://fly.io/sprites/) and the [official connector catalogue](https://fly.io/sprites/ecosystem/).

Use requests/check-ins to wake the Sprite on demand. If adding proactive notifications, verify actual wake and scheduling behaviour on the target Sprite rather than assuming a sleeping process can send alerts. Start with manual interactions if that is the fastest dependable vertical slice.

Suggested records:
- User profile and sleep goals, including time zone and notification preferences.
- Daily sleep report (local date, duration, quality, optional context and source).
- Avatar progress and score history, reproducible from recorded reports.
- Captured ideas and optional morning next steps.
- Brief agent memory of relevant patterns, with user-visible correction and deletion.

No raw sensitive data in public demos. Keep private logs and notes minimal, provide deletion, explain what data is sent to the model provider, and use synthetic example profiles when showing the app to others.

## 7. Demonstration

A short before-and-after demo can make the joke and the utility clear without explaining architecture:

1. Show a developer with a proud centaur avatar and a reasonable bedtime.
2. Show a few simulated poor nights spent chasing agent tasks and AI ideas. Watch the avatar become a reverse centaur.
3. At 2 a.m., enter: "I've just realized I could make an AI-powered game about sleep!"
4. The agent saves the idea, declines to brainstorm further, and recommends resting.
5. Simulate better nights; the avatar transforms back and the idea appears in the morning inbox.
6. Show a separate insomnia scenario: regression still occurs, but the agent uses Exa to find credible guidance, responds sensitively and recommends real help when appropriate.
7. Briefly introduce the Chief Safety Mare during a request for sleep research. She issues an absurd safety objection, the main agent overrules her, and Exa retrieves the requested content.
8. In bedtime companion mode, demonstrate a funny but calming Exa-sourced fact or public-domain poem. The user keeps trying to brainstorm. The agent declares Operation Lullaby, launches an optional original, comically earnest song, and fades the interface out. The final punchline is the AI's insistence that the user stop engaging with it.

Label simulated data explicitly. A particularly amusing comparison is the avatar of a well-rested developer whose AI works for them beside one whose horse-headed developer is still typing at 3 a.m.

## 8. Build plan and submission

- **First slice:** Create the Sprite, confirm an Exa connector search and retrieval, build one sleep check-in that updates a visible avatar.
- **Second slice:** Add personalized Exa-backed advice, the midnight idea dump, morning inbox, persistent history, and bedtime companion mode. After the core loop works, test Gemini Flash TTS with expressive narration and explore Suno MCP authentication, song generation, retrieval and playback using the existing subscription. Keep audio graceful when unavailable.
- **Polish:** Finish the five-state artwork, add a few optional Chief Safety Mare cameos, test progression and recovery, test repeat submissions and time-zone boundaries, verify missing-data and difficult-sleep scenarios. Verify cameos cannot interrupt genuine help or prevent requested actions.
- **Ship:** Demonstrate the app on the Sprite, prepare a public code link without secrets or personal health data, short demo and description.

The official [Fly.io Hack-mas rules](https://fly.io/hackmas/) specify a December 26, 2026 – January 1, 2027 build window, a Sprite-hosted agent using at least one Sprites connector, and submission of a code link, demo, and short description. They also ask entrants to share the demo on an eligible social platform and tag Fly.io. The deadline is before midnight PST on January 1 (before 4 p.m. Singapore time on January 2). The "Ugliest Sweater" prize for a deliberately tacky design or concept is a fitting potential bonus target. Lean into playful holiday visual flair and the ironic concept while delivering a genuinely helpful experience.

**Pitch:** "Reverse Centaur Prevention Program is an AI sleep agent that turns your rest into a living avatar. Sleep well and become a centaur. Let AI take over your nights and become a reverse centaur. It helps you reclaim your sleep without losing your next brilliant idea."
