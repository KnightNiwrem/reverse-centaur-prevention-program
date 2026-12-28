import type { SleepDatabase } from '../db/database';
import { selectMareCameo } from './cameos';
import type {
  DashboardState,
  CoachMessageResult,
  BedtimeContentResult,
  ExaResearchResult,
  CoachTurn,
  ConnectorStatusSummary,
  DemoBeatInfo,
  DemoStepNumber,
  DemoStepResponse,
  SleepCauseCategory,
} from './types';

const ideaTime = new Date('2026-12-26T02:14:00Z');
const prompt = "I've just realized I could make an AI-powered game about sleep!";
const topic = 'Coding late into the evening';
const interest = 'otters';
const scenes = {
  1: ['Well rested and in command', 'Two solid nights. Pip is a True Centaur.', 'True Centaur'],
  2: [
    'One more prompt',
    'Four late nights babysitting agents. Hello, horse head.',
    'Reverse Centaur',
  ],
  3: ['2:14 a.m.', prompt, 'Midnight idea'],
  4: [
    'Idea parked',
    'The idea is saved for morning. No midnight brainstorming allowed.',
    'Idea capture',
  ],
  5: [
    'Back in command',
    'Four good nights later: True Centaur again, and the idea’s still here.',
    'Morning Inbox',
  ],
  6: [
    'A different kind of night',
    'Two rough nights of insomnia. The avatar slips; the jokes stop.',
    'Sleep research',
  ],
  7: [
    'A brief interruption',
    'The Chief Safety Mare objects to the sleep search. Stablekeeper overrules her and shows the example source.',
    'Chief Safety Mare',
  ],
  8: [
    'Operation Lullaby',
    'One quiet reading, one last attempt to brainstorm. Time to tuck in the subagents.',
    'Bedtime Companion',
  ],
} satisfies Record<DemoStepNumber, [string, string, string]>;

function beatInfo(step: DemoStepNumber): DemoBeatInfo {
  const [title, caption, highlightFeature] = scenes[step];
  return {
    step,
    totalSteps: 8,
    title,
    caption,
    highlightFeature,
    showComparison: step === 2 || step === 5,
    suggestedResearchObstacle: step === 6 ? 'insomnia' : step === 7 ? topic : null,
    suggestedBedtimeInterest: step === 8 ? interest : null,
    triggerLullabyOffer: step === 8,
  };
}

function seedNights(db: SleepDatabase, profileId: string, step: DemoStepNumber) {
  function night(day: number, causeCategory: SleepCauseCategory) {
    const rested = causeCategory === 'rested';
    const localDate = `2026-12-${day}`;
    db.upsertSleepReport(
      {
        localDate,
        causeCategory,
        durationMinutes: rested ? 480 : 240,
        quality: rested ? 5 : 1,
        helpfulNote: rested ? 'Closed the laptop before bed' : '',
        aiUsageNote: causeCategory === 'ai_rabbit_hole' ? 'One more prompt at 3 a.m.' : '',
      },
      new Date(`${localDate}T09:00:00Z`),
      profileId,
    );
  }
  if (step === 6) {
    night(20, 'insomnia');
    night(21, 'insomnia');
    return;
  }
  for (let day = 20; day <= 21; day++) night(day, 'rested');
  if (step >= 2) for (let day = 22; day <= 25; day++) night(day, 'ai_rabbit_hole');
  // From step 5 the story keeps Pip's recovery, so the finale stars a rested centaur.
  if (step >= 5) for (let day = 26; day <= 29; day++) night(day, 'rested');
}

export const demoConnectors: ConnectorStatusSummary = {
  exa: {
    mode: 'demo_scripted',
    configured: false,
    gatewayEndpoint: null,
    detail: 'Scripted demo examples.',
  },
  llm: {
    mode: 'unavailable',
    configured: false,
    model: null,
    reasoningEffort: null,
    detail: 'Scripted demo conversation.',
  },
  tts: { mode: 'unavailable', configured: false, detail: 'Pre-recorded Speechify demo audio.' },
  suno: { configured: false, detail: 'Not enabled.' },
};

function researchCard(insomnia: boolean): ExaResearchResult {
  const evidenceSummary = insomnia
    ? 'The NHS suggests a steady wake time and a quiet space for sleep.'
    : 'The CDC suggests putting electronic devices aside at least half an hour before bed.';
  const url = insomnia
    ? 'https://www.nhs.uk/conditions/insomnia/'
    : 'https://www.cdc.gov/sleep/about/index.html';
  return {
    querySanitized: insomnia ? 'insomnia' : topic,
    sourceMode: 'demo_scripted',
    cached: false,
    citations: [
      {
        title: insomnia ? 'Insomnia' : 'About Sleep',
        url,
        domain: new URL(url).hostname,
        snippet: evidenceSummary,
        publishedDate: null,
        isReputableSource: true,
      },
    ],
    evidenceSummary,
    uncertaintyNote: 'General guidance cannot explain an individual night.',
    professionalHelpNote: insomnia
      ? 'Consider talking to a doctor or sleep specialist if this continues.'
      : null,
    fallbackNotice: null,
    cameo: insomnia
      ? null
      : selectMareCameo({
          trigger: 'research',
          distressed: false,
          playfulMode: true,
          postClosureOrLullaby: false,
          sequence: 0,
        }),
  };
}

const bedtimeCard: BedtimeContentResult = {
  kind: 'fact',
  title: 'A little raft of fur',
  body: 'In the kelp beds of Monterey Bay, a sea otter can rest on its back with its flippers in the air. From shore it looks almost like a bundle of floating kelp.',
  sourceMode: 'demo_scripted',
  cached: false,
  citation: {
    title: 'Sea otter',
    url: 'https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/sea-otter',
    domain: 'www.montereybayaquarium.org',
    snippet: 'Sea otters rest on their backs in kelp beds.',
    publishedDate: null,
    isReputableSource: true,
  },
  rightsNote: 'Original summary based on the Monterey Bay Aquarium sea otter guide.',
  fallbackNotice: null,
};

export class DemoController {
  constructor(
    private readonly db: SleepDatabase,
    private readonly dashboard: (
      now: Date,
      profileId: string,
      connectors: ConnectorStatusSummary,
    ) => DashboardState,
  ) {}

  step(profileId: string, step: DemoStepNumber, now: Date): DemoStepResponse {
    const beat = beatInfo(step);
    const db = this.db;
    return db.seedDemo(profileId, step, beat.title, () => {
      // Saving Pip's regular goal completes onboarding only for this demo session.
      db.updateProfile(
        {
          ...db.getOrCreateProfile(profileId),
          displayName: 'Pip',
          // The Hack-mas sweater shows on good days and visibly pauses on the insomnia beat.
          festiveSweater: [1, 5, 6].includes(step),
          nightModeOverride: [2, 3, 4, 8].includes(step) ? 'night' : 'day',
        },
        profileId,
      );
      seedNights(db, profileId, step);
      const researchResult = step === 6 || step === 7 ? researchCard(step === 6) : null;
      const bedtimeResult = step === 8 ? bedtimeCard : null;
      const coachResult = this.transcript(profileId, step, researchResult);
      return {
        beat,
        dashboard: this.dashboard(now, profileId, demoConnectors),
        coachResult,
        researchResult,
        bedtimeResult,
      };
    });
  }

  private transcript(
    profileId: string,
    step: DemoStepNumber,
    research: ExaResearchResult | null,
  ): CoachMessageResult | null {
    const db = this.db;
    const insomnia = step === 6;
    function say(
      role: CoachTurn['role'],
      content: string,
      mode: CoachTurn['mode'],
      ideaId: string | null = null,
      offerLullaby = false,
    ) {
      return db.appendTurn(
        {
          role,
          content,
          mode,
          sourceMode: 'demo_scripted',
          providerModel: null,
          tone: insomnia ? 'compassionate' : 'playful',
          distressLevel: insomnia ? 'elevated_support' : 'none',
          capturedIdeaId: ideaId,
          offerLullaby,
          recommendProfessionalSupport: insomnia && role === 'assistant',
          cameo: null,
        },
        ideaTime,
        profileId,
      );
    }
    let capturedIdea = null;
    let turn: CoachTurn;
    let suggestedAction: CoachMessageResult['suggestedAction'] = 'none';
    if (step === 3 || step === 4 || step === 5) {
      say('user', prompt, 'wind_down');
      if (step === 3) return null;
      capturedIdea = db.createIdea(
        {
          title: 'AI-powered game about sleep',
          essence: prompt,
          morningNextStep: 'Sketch how one good night changes the player’s avatar.',
          capturedLocalTime: '02:14',
          clientRequestId: 'demo-idea',
        },
        profileId,
      );
      turn = say(
        'assistant',
        'Saved. No brainstorming tonight — it can be brilliant at 9 a.m.',
        'wind_down',
        capturedIdea.id,
      );
      suggestedAction = 'park_idea';
    } else if (insomnia) {
      say('user', 'Insomnia kept me awake again.', 'morning');
      turn = say(
        'assistant',
        'That sounds exhausting. You did nothing wrong. A doctor or sleep specialist can help with recurring sleep problems.',
        'morning',
      );
    } else if (step === 8) {
      say('user', `Tell me a quiet fact about ${interest}.`, 'bedtime_companion');
      say('assistant', 'Here’s one last quiet fact from the kelp beds.', 'bedtime_companion');
      say('user', 'Can we brainstorm just one more time?', 'wind_down');
      turn = say('assistant', 'Fine. You leave me no choice.', 'wind_down', null, true);
      suggestedAction = 'operation_lullaby';
    } else return null;
    return {
      turn,
      uiAction: null,
      capturedIdea,
      research,
      bedtimeContent: null,
      suggestedAction,
      history: db.coachHistory(profileId),
      profileId,
      profileRevision: db.revision(profileId),
      fallbackNotice: null,
      safetyNotice: null,
      providerError: null,
    };
  }
}
