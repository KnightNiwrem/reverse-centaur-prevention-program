import { choice, inputObject, readBoolean, readText, type SleepDatabase } from '../db/database';
import { localTime } from '../domain/dates';
import { selectMareCameo } from '../domain/cameos';
import { concerningSleep, distressSignal } from '../domain/copy';
import { hasRecurringInsomnia, isInvoluntary } from '../domain/progression';
import type {
  AgentMemory,
  AvatarState,
  CoachMessageInput,
  CoachMode,
  CoachMessageResult,
  CoachTurn,
  IdeaCreateInput,
  SleepReport,
  SupportTone,
  UserProfile,
} from '../domain/types';
import type { ExaClient } from './exa';
import type { GeminiClient } from './gemini';

export type Companion = Pick<ExaClient, 'researchSleepObstacle' | 'fetchBedtimeContent'>;

function parseMessage(input: unknown): CoachMessageInput {
  const data = inputObject(input);
  return {
    message: readText(data.message, 'message'),
    mode:
      data.mode === undefined
        ? 'auto'
        : choice(data.mode, 'mode', ['auto', 'morning', 'wind_down', 'bedtime_companion']),
    nightMode: data.nightMode === undefined ? undefined : readBoolean(data.nightMode, 'nightMode'),
    forceCameo:
      data.forceCameo === undefined ? undefined : readBoolean(data.forceCameo, 'forceCameo'),
    clientRequestId:
      data.clientRequestId === undefined
        ? undefined
        : readText(data.clientRequestId, 'clientRequestId', 128),
  };
}

function support(
  message: string,
  profile: UserProfile,
  avatar: AvatarState,
  reports: SleepReport[],
) {
  const latest = reports[0];
  const recommend =
    concerningSleep(message) ||
    avatar.recentPoorInvoluntaryCount >= 2 ||
    (!!latest && latest.quality <= 2 && hasRecurringInsomnia(reports, latest));
  const distressed =
    recommend || distressSignal(message) || (!!latest && isInvoluntary(latest.causeCategory));
  const tone: SupportTone = distressed
    ? 'compassionate'
    : profile.playfulMode
      ? 'playful'
      : 'gentle';
  return { recommend, distressed, tone };
}

function concise(text: string, limit: number) {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= limit) return line;
  return `${line.slice(0, limit - 1).replace(/\s+\S*$/, '')}…`;
}

function isOpenTask(message: string) {
  return /\b(?:coding agent|subagent|agent.{0,30}(?:working|running|coding)|build still|tests? (?:still )?running)\b/i.test(
    message,
  );
}

function capture(message: string, coding: boolean): IdeaCreateInput | null {
  if (
    /\b(?:don['’]?t|do not|never|no need to) (?:save|record|capture|park)|\b(?:no|without a) (?:note|idea)\b/i.test(
      message,
    )
  )
    return null;
  if (coding) {
    return {
      title: 'Check the coding agent’s progress',
      essence: concise(message, 280),
      morningNextStep: 'Read the last log and review the diff before resuming the task.',
    };
  }
  if (
    !/\b(?:startup|new idea|idea (?:for|about|dump)|2\s*a\.?m\.? idea|(?:an?|this) idea\b|(?:brilliant|midnight|great|business|app|game) idea|(?:had|have|got|save|park|capture|another).{0,24}\bidea|i could (?:make|build|create)|just (?:realized|realised|thought of)|idea:)/i.test(
      message,
    )
  )
    return null;
  const subject =
    message
      .replace(/^.*?\bi could (?:make|build|create) (?:an? )?/i, '')
      .replace(/^.*?\bidea(?: (?:for|about))?\s*[:—-]?\s+(?:an? )?/i, '')
      .replace(/[.!?]+$/, '')
      .trim() || message;
  return {
    title: concise(subject, 72),
    essence: concise(message, 280),
    morningNextStep: 'Reread the idea in daylight and write down who it would help.',
  };
}

function memoryLine(memories: AgentMemory[], latest: SleepReport | undefined) {
  const memory = memories.find((item) => item.category === 'helpful_habit') ?? memories[0];
  const text = memory?.content ?? latest?.helpfulNote;
  if (!text) return '';
  const label =
    memory?.category === 'obstacle'
      ? 'You flagged this obstacle'
      : memory?.category === 'preference'
        ? 'You prefer'
        : 'You said this helped';
  return `${label} — ${concise(text.replace(/[.!?]+/g, ' '), 90)}.`;
}

function privateContext(text: string, displayName: string) {
  let clean = text.replace(
    /\S+@\S+|https?:\/\/\S+|(?:\+?\d[ ()-]*){7,}|@[\w.-]+|\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi,
    '[private]',
  );
  clean = clean.replace(/\b(?:my name is|call me)\s+\S+/gi, '[name]');
  for (const name of displayName.split(/\s+/).filter(Boolean)) {
    clean = clean.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[name]');
  }
  return clean;
}

interface Plan {
  opening: string;
  closing: string;
  action: CoachMessageResult['suggestedAction'];
  idea?: IdeaCreateInput;
  companion?: boolean;
  research?: boolean;
}

interface PlanContext {
  tone: SupportTone;
  recommend: boolean;
  night: boolean;
  repeated: boolean;
  memory: string;
  avatar: AvatarState;
  openIdeas: number;
}

function supportivePlan(message: string, recommend: boolean): Plan {
  return {
    opening: 'That sounds hard, and it isn’t your fault.',
    closing: recommend
      ? 'Please talk with a doctor or sleep specialist about what’s been happening. You deserve support.'
      : 'You did nothing wrong. Take a quiet moment for yourself when you can.',
    action: 'goodnight',
    research: recommend || /insomnia|research/i.test(message),
  };
}

function taskPlan(message: string, context: PlanContext): Plan | null {
  const coding = isOpenTask(message);
  const idea = capture(message, coding);
  if (context.repeated)
    return {
      opening: idea ? 'Your note is in the Morning Inbox.' : '',
      closing:
        context.tone === 'playful'
          ? 'Ordinary wind-down protocols have failed. Authorize Operation Lullaby?'
          : 'It’s time to let the conversation rest. Would you like a quiet lullaby?',
      action: 'operation_lullaby',
      idea: idea ?? undefined,
    };
  if (idea)
    return {
      idea,
      opening: coding
        ? 'It’s hard to leave a running task.'
        : 'That thought can keep until daylight.',
      closing: coding
        ? 'Pause at a safe checkpoint and close the lid. I saved a morning review note in your Morning Inbox.'
        : 'I saved it in your Morning Inbox. No brainstorming tonight — time to rest.',
      action: 'park_idea',
    };
  if (coding || /still working/i.test(message))
    return {
      opening: 'There’s room to pause here.',
      closing: 'Stop at a safe checkpoint and close the lid.',
      action: 'goodnight',
    };
  return null;
}

function recoveryPlan({ tone, avatar, memory, night }: PlanContext): Plan {
  const stage = tone === 'playful' ? ` — ${avatar.stageLabel}` : '';
  return {
    opening: 'I’m glad you got some rest.',
    closing: [
      avatar.lastDeltaHundredths > 0 ? `Your avatar is recovering${stage}.` : '',
      memory || 'Keep the part of your routine that helped.',
    ]
      .filter(Boolean)
      .join(' '),
    action: night ? 'goodnight' : 'none',
  };
}

function choosePlan(input: CoachMessageInput, context: PlanContext): Plan {
  const { tone, recommend, night, memory, avatar, openIdeas } = context;
  if (tone === 'compassionate') return supportivePlan(input.message, recommend);
  const task = taskPlan(input.message, context);
  if (task) return task;
  if (
    input.mode === 'bedtime_companion' ||
    /racing|switch .{0,20}off|won['’]?t stop|can['’]?t settle|mind.{0,12}busy|thoughts|story|poem/i.test(
      input.message,
    )
  )
    return {
      opening:
        input.mode === 'bedtime_companion'
          ? 'Here’s a quiet moment before bed.'
          : 'It’s tiring when your mind keeps going after you’ve stopped.',
      closing: [memory, 'Set the screen aside after one quiet passage.'].filter(Boolean).join(' '),
      companion: true,
      action: 'bedtime_companion',
    };
  if (
    /slept (?:well|better|great)|good night|great night|rested|recover|feeling better/i.test(
      input.message,
    ) ||
    (input.mode === 'morning' && avatar.lastDeltaHundredths > 0)
  )
    return recoveryPlan(context);
  return {
    opening: openIdeas ? 'Your Morning Inbox can wait.' : 'You’ve done enough for now.',
    closing:
      memory ||
      (tone === 'playful'
        ? 'The agents are out to pasture. Let the screen go dark.'
        : 'Let the screen go dark and rest.'),
    action: night ? 'goodnight' : 'none',
  };
}

function repeatedChat(history: CoachTurn[], now: Date, message: string) {
  const recent = history.filter(
    (turn) =>
      turn.role === 'user' &&
      turn.mode !== 'morning' &&
      now.getTime() - Date.parse(turn.createdAt) < 60 * 60 * 1000,
  );
  return (
    recent.length >= 2 ||
    (recent.length > 0 && /another|brainstorm|one more|still awake/i.test(message))
  );
}

export function userTurn(content: string, mode: CoachTurn['mode'], tone: SupportTone) {
  return {
    role: 'user' as const,
    content,
    mode,
    tone,
    sourceMode: 'fallback_offline' as const,
    capturedIdeaId: null,
    offerLullaby: false,
    recommendProfessionalSupport: false,
    cameo: null,
  };
}

export class StablekeeperCoach {
  private sequence = 0;
  constructor(
    private readonly db: SleepDatabase,
    private readonly gemini: Pick<GeminiClient, 'generateCoachJson'>,
    private readonly exa: Companion,
  ) {}

  async message(raw: unknown, now: Date, autoNight: boolean): Promise<CoachMessageResult> {
    const input = parseMessage(raw);
    const db = this.db;
    const revision = db.revision;
    const profile = db.getOrCreateProfile();
    const { reports, avatar } = db.getSleepHistory();
    const { recommend, distressed, tone } = support(input.message, profile, avatar, reports);
    const night =
      autoNight ||
      !!input.nightMode ||
      input.mode === 'wind_down' ||
      input.mode === 'bedtime_companion';
    const mode: CoachMode =
      input.mode === 'auto' ? (night ? 'wind_down' : 'morning') : (input.mode ?? 'auto');
    const repeated = night && repeatedChat(db.coachHistory(), now, input.message);
    const openIdeas = db.listIdeas().filter((idea) => idea.status === 'inbox').length;
    const memories = db.listMemories();
    const plan = choosePlan(input, {
      tone,
      recommend,
      night,
      repeated,
      avatar,
      openIdeas,
      memory: memoryLine(memories, reports[0]),
    });
    const offerLullaby = plan.action === 'operation_lullaby';
    const cameo = selectMareCameo({
      trigger: avatar.lastDeltaHundredths < 0 ? 'regression' : 'bedtime',
      distressed,
      playfulMode: profile.playfulMode,
      postClosureOrLullaby:
        db.recentlyClosed() || offerLullaby || !!plan.idea || plan.action === 'goodnight',
      forceCameo: input.forceCameo,
      sequence: this.sequence++,
    });
    const redact = (text: string) => privateContext(text, profile.displayName);
    const [generated, research, bedtimeContent] = await Promise.all([
      offerLullaby
        ? null
        : this.gemini.generateCoachJson({
            stage: avatar.stage,
            bedtimeStart: profile.bedtimeStart,
            bedtimeEnd: profile.bedtimeEnd,
            tone,
            recentNights: Math.min(reports.length, 7),
            poorInvoluntaryNights: avatar.recentPoorInvoluntaryCount,
            openIdeas,
            memories: memories.slice(0, 5).map(({ category, content }) => ({
              category,
              content: redact(content).slice(0, 240),
            })),
            message: redact(input.message),
          }),
      plan.research
        ? this.exa.researchSleepObstacle(input.message, {
            distressMode: distressed,
            playfulMode: profile.playfulMode,
          })
        : null,
      plan.companion ? this.exa.fetchBedtimeContent(input.message) : null,
    ]);
    const content = [generated?.acknowledgment ?? plan.opening, plan.closing]
      .filter(Boolean)
      .join(' ');
    const assistant = {
      content,
      mode,
      tone,
      role: 'assistant' as const,
      sourceMode: generated?.sourceMode ?? ('fallback_offline' as const),
      offerLullaby,
      recommendProfessionalSupport: recommend,
      cameo,
    };
    return db.saveCoachExchange(revision, () => {
      const capturedIdea = plan.idea
        ? db.createIdea({
            ...plan.idea,
            clientRequestId: input.clientRequestId,
            capturedLocalTime: localTime(now, profile.timezone),
          })
        : null;
      db.appendTurn(userTurn(input.message, mode, tone), now);
      const turn = db.appendTurn({ ...assistant, capturedIdeaId: capturedIdea?.id ?? null }, now);
      if (night && plan.action !== 'bedtime_companion') db.markClosure();
      return {
        turn,
        capturedIdea,
        research,
        bedtimeContent,
        suggestedAction: plan.action,
        fallbackNotice: generated || offerLullaby ? null : 'Using the local Stablekeeper.',
        history: db.coachHistory(),
      };
    });
  }
}
