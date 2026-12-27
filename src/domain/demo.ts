import type { SleepDatabase } from '../db/database';
import { type Companion, type StablekeeperCoach, userTurn } from '../integrations/coach';
import type {
  DashboardState,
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
  1: [
    'Four steady hooves',
    'Two excellent nights. The little robot is already asleep.',
    'True Centaur',
  ],
  2: [
    'One more prompt',
    'Four late nights chasing agent tasks put AI in the saddle.',
    'Reverse Centaur',
  ],
  3: ['2:14 a.m.', prompt, 'Midnight idea'],
  4: ['Gate latched', 'The idea is safe. The brainstorm can wait until morning.', 'Stablekeeper'],
  5: [
    'Back in command',
    'Four recovery nights later, the idea is waiting in daylight.',
    'Morning Inbox',
  ],
  6: [
    'A different kind of night',
    'Two difficult nights with insomnia. No blame, just support.',
    'Sleep research',
  ],
  7: [
    'A brief interruption',
    'The Chief Safety Mare calls for a review. The Stablekeeper waves it through.',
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

function seedNights(db: SleepDatabase, step: DemoStepNumber) {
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
    );
  }
  if (step === 6) {
    night(20, 'insomnia');
    night(21, 'insomnia');
    return;
  }
  if (step > 6) return;
  for (let day = 20; day <= 21; day++) night(day, 'rested');
  if (step >= 2) for (let day = 22; day <= 25; day++) night(day, 'ai_rabbit_hole');
  if (step === 5) for (let day = 26; day <= 29; day++) night(day, 'rested');
}

export class DemoController {
  constructor(
    private readonly db: SleepDatabase,
    private readonly coach: StablekeeperCoach,
    private readonly exa: Companion,
    private readonly dashboard: (now: Date) => Promise<DashboardState>,
  ) {}

  async step(step: DemoStepNumber, now: Date): Promise<DemoStepResponse> {
    const beat = beatInfo(step);
    this.db.seedDemo(step, beat.title, () => {
      this.db.updateProfile({
        ...this.db.getOrCreateProfile(),
        displayName: 'Pip',
        nightModeOverride: [2, 3, 4, 8].includes(step) ? 'night' : 'day',
      });
      seedNights(this.db, step);
      if (step === 3) this.db.appendTurn(userTurn(prompt, 'wind_down', 'playful'), ideaTime);
    });
    const revision = this.db.revision;
    let coachResult = null;
    let researchResult = null;
    let bedtimeResult = null;
    if (step === 4 || step === 5)
      coachResult = await this.coach.message(
        { message: prompt, mode: 'wind_down', clientRequestId: 'demo-idea' },
        ideaTime,
        true,
      );
    if (step === 6) {
      coachResult = await this.coach.message(
        { message: 'Insomnia kept me awake again.', mode: 'morning' },
        now,
        false,
      );
      researchResult = coachResult.research;
    }
    if (step === 7)
      researchResult = await this.exa.researchSleepObstacle(topic, { forceCameo: true });
    if (step === 8) {
      const reading = await this.coach.message(
        { message: `A quiet fact about ${interest}`, mode: 'bedtime_companion', forceCameo: false },
        now,
        true,
      );
      this.db.assertRevision(revision);
      bedtimeResult = reading.bedtimeContent;
      coachResult = await this.coach.message(
        { message: 'Can we brainstorm just one more time?', mode: 'wind_down' },
        now,
        true,
      );
    }
    this.db.assertRevision(revision);
    return {
      beat,
      dashboard: await this.dashboard(now),
      coachResult,
      researchResult,
      bedtimeResult,
    };
  }

  async exit(now: Date) {
    this.db.exitDemo();
    return { exited: true, dashboard: await this.dashboard(now) };
  }
}
