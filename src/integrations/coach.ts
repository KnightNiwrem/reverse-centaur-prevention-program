import {
  choice,
  InputError,
  inputObject,
  integer,
  readBoolean,
  readText,
  type SleepDatabase,
  type ProfileBinding,
} from '../db/database';
import {
  isValidLocalDate,
  isValidScheduleDate,
  isValidTime,
  resolveCoachSchedule,
} from '../domain/dates';
import { selectMareCameo } from '../domain/cameos';
import {
  classifyDistress,
  type Distress,
  SAFETY_NOTICE,
  safeCrisisReply,
  safetyGuidance,
  safetyInstructions,
} from '../domain/safety';
import {
  type BedtimeContentResult,
  type CoachMessageInput,
  type CoachMessageResult,
  type CoachTurn,
  type CoachUiAction,
  type ExaResearchResult,
  type GoalSetupPrefill,
  type IdeaCreateInput,
  type ScheduleAdjustmentPrefill,
  sleepCauseCategories,
  type SleepCheckInPrefill,
  type SupportTone,
} from '../domain/types';
import type { ExaClient } from './exa';
import type { AgentRequest, AgentResult, FunctionTool, OpenAiClient } from './openai';
import { coachContext, coachInstructions, ProviderError, redactContext } from './coach-policy';

type Companion = Pick<ExaClient, 'researchSleepObstacle' | 'fetchBedtimeContent'>;
type Cache = ReturnType<SleepDatabase['stageExaCache']>;
type TimeContext = ReturnType<typeof resolveCoachSchedule>['time'];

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

function tool(
  name: string,
  description: string,
  fields: Record<string, string[] | null>,
): FunctionTool {
  const properties: FunctionTool['parameters']['properties'] = {};
  for (const [field, values] of Object.entries(fields))
    properties[field] = values ? { type: 'string', enum: values } : { type: 'string' };
  return {
    type: 'function',
    name,
    description,
    strict: true,
    parameters: {
      type: 'object',
      properties,
      required: Object.keys(fields),
      additionalProperties: false,
    },
  };
}

const tools = [
  tool(
    'present_sleep_checkin',
    'Open an inline sleep check-in form in the chat so the user can review and save a night of sleep. Only prefill values the user explicitly stated; pass empty string "" for unmentioned fields.',
    {
      localDate: null,
      durationMinutes: null,
      quality: ['', '1', '2', '3', '4', '5'],
      causeCategory: ['', ...sleepCauseCategories],
      note: null,
    },
  ),
  tool(
    'present_goal_setup',
    'Open an inline sleep-goal setup widget when the user wants to set or update their regular sleep target, bedtime window, or routine. Only prefill fields the user explicitly stated; pass empty string "" for unmentioned fields.',
    {
      displayName: null,
      goalMinutes: null,
      bedtimeStart: null,
      bedtimeEnd: null,
      routineNotes: null,
    },
  ),
  tool(
    'present_schedule_adjustment',
    'Open a temporary one-night schedule form for review. Use the evening date (today through 14 days ahead), local HH:MM times, whole goal minutes (60–1440), a reason up to 120 characters and a note up to 280. Pass "" for every unstated field.',
    {
      localDate: null,
      bedtimeStart: null,
      bedtimeEnd: null,
      goalMinutes: null,
      reason: null,
      note: null,
    },
  ),
  tool(
    'research_sleep_obstacle',
    'Look up reputable sleep guidance using only general obstacle keywords.',
    { obstacle: null, reason: null },
  ),
  tool(
    'capture_idea',
    'Park one requested thought in the Morning Inbox. Title 3–120 characters, essence and specific morning action 5–280 each.',
    { title: null, essence: null, morningNextStep: null },
  ),
  tool('fetch_bedtime_content', 'Find a quiet reading for a general interest.', {
    interest: null,
    kind: ['fact', 'poem', 'story'],
  }),
  tool(
    'offer_operation_lullaby',
    'Offer an opt-in lullaby at night, only when there is no distress.',
    { reason: null },
  ),
  tool(
    'flag_acute_distress',
    'Immediately suspend coaching for danger, self-harm or urgent symptoms.',
    { severity: ['mental_health_crisis', 'urgent_medical'], summary: null },
  ),
];

const inlineForms = {
  present_sleep_checkin: (args, today) => ({
    kind: 'sleep_checkin',
    prefill: parseSleepCheckInPrefill(args, today),
  }),
  present_goal_setup: (args) => ({
    kind: 'goal_setup',
    prefill: parseGoalSetupPrefill(args),
  }),
  present_schedule_adjustment: (args, today) => ({
    kind: 'schedule_adjustment',
    prefill: parseScheduleAdjustmentPrefill(args, today),
  }),
} satisfies Record<
  `present_${CoachUiAction['kind']}`,
  (args: Record<string, string>, today: string) => CoachUiAction
>;

function isInlineForm(name: string): name is keyof typeof inlineForms {
  return Object.hasOwn(inlineForms, name);
}

function validateArguments(name: string, raw: unknown) {
  const data = inputObject(raw);
  const definition = tools.find((tool) => tool.name === name);
  if (!definition || Object.keys(data).length !== definition.parameters.required.length)
    throw new InputError('Unexpected tool arguments.');
  const args: Record<string, string> = {};
  for (const [key, field] of Object.entries(definition.parameters.properties)) {
    const value = data[key];
    if (field.enum) args[key] = choice(value, key, field.enum);
    else if (isInlineForm(name)) {
      if (typeof value !== 'string') throw new InputError(`Expected a string for ${key}.`);
      args[key] = value;
    } else args[key] = readText(value, key, 280);
  }
  return args;
}

function parseMinutes(value: string, field: 'durationMinutes' | 'goalMinutes', minimum: number) {
  if (!/^\d+$/.test(value)) throw new InputError(`Expected whole minutes for ${field}.`);
  return integer(Number(value), field, minimum, 1440);
}

function parseSleepCheckInPrefill(
  args: Record<string, string>,
  today: string,
): SleepCheckInPrefill {
  const prefill: SleepCheckInPrefill = {};
  if (args.localDate) {
    if (!isValidLocalDate(args.localDate, today))
      throw new InputError('Expected a valid localDate on or before today (YYYY-MM-DD).');
    prefill.localDate = args.localDate;
  }
  if (args.durationMinutes)
    prefill.durationMinutes = parseMinutes(args.durationMinutes, 'durationMinutes', 0);
  if (args.quality) prefill.quality = Number(args.quality);
  if (args.causeCategory)
    prefill.causeCategory = choice(args.causeCategory, 'causeCategory', sleepCauseCategories);
  const note = readText(args.note.trim(), 'note', 280, true);
  if (note) prefill.note = note;
  return prefill;
}

function parseBedtimePrefill(args: Record<string, string>, minimumGoalMinutes: number) {
  const prefill: Pick<GoalSetupPrefill, 'goalMinutes' | 'bedtimeStart' | 'bedtimeEnd'> = {};
  if (args.goalMinutes)
    prefill.goalMinutes = parseMinutes(args.goalMinutes, 'goalMinutes', minimumGoalMinutes);
  for (const field of ['bedtimeStart', 'bedtimeEnd'] as const) {
    if (!args[field]) continue;
    if (!isValidTime(args[field])) throw new InputError(`Expected ${field} in HH:MM format.`);
    prefill[field] = args[field];
  }
  return prefill;
}

function parseGoalSetupPrefill(args: Record<string, string>): GoalSetupPrefill {
  const prefill: GoalSetupPrefill = parseBedtimePrefill(args, 1);
  const displayName = readText(args.displayName.trim(), 'displayName', 60, true);
  if (displayName) prefill.displayName = displayName;
  const routineNotes = readText(args.routineNotes.trim(), 'routineNotes', 280, true);
  if (routineNotes) prefill.routineNotes = routineNotes;
  return prefill;
}

function parseScheduleAdjustmentPrefill(
  args: Record<string, string>,
  today: string,
): ScheduleAdjustmentPrefill {
  const prefill: ScheduleAdjustmentPrefill = parseBedtimePrefill(args, 60);
  if (args.localDate) {
    if (!isValidScheduleDate(args.localDate, today))
      throw new InputError('Expected localDate from today through 14 days ahead (YYYY-MM-DD).');
    prefill.localDate = args.localDate;
  }
  const reason = readText(args.reason.trim(), 'reason', 120, true);
  const note = readText(args.note.trim(), 'note', 280, true);
  if (reason) prefill.reason = reason;
  if (note) prefill.note = note;
  return prefill;
}

function parseIdea({ title, essence, morningNextStep }: Record<string, string>): IdeaCreateInput {
  if (
    title.length < 3 ||
    title.length > 120 ||
    essence.length < 5 ||
    morningNextStep.length < 5 ||
    !/\p{L}/u.test(title) ||
    !/\p{L}/u.test(essence) ||
    !/\p{L}+\s+\S+/u.test(morningNextStep) ||
    /^(?:review|revisit|think about|look at|work on|continue|check|do) (?:it|this|(?:the |this )?(?:idea|task))(?: (?:later|tomorrow|in the morning))?[.!]?$/i.test(
      morningNextStep,
    )
  )
    throw new InputError('Supply a concise title, an essence and a specific morning action.');
  return { title, essence, morningNextStep };
}

class TurnActions {
  uiAction: CoachUiAction | null = null;
  idea: IdeaCreateInput | null = null;
  research: ExaResearchResult | null = null;
  bedtimeContent: BedtimeContentResult | null = null;
  offerLullaby = false;

  constructor(
    public safety: Distress,
    private readonly time: TimeContext,
    private readonly exa: Companion,
    private readonly cache: Cache,
  ) {}

  async execute(name: string, raw: unknown) {
    try {
      if (this.safety.distressLevel === 'acute_crisis') throw new InputError('Coaching suspended.');
      if (this.uiAction && isInlineForm(name)) throw new InputError('One inline form per turn.');
      return await this.run(name, validateArguments(name, raw));
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return { output: { error: error.message } };
    }
  }

  private async run(name: string, args: Record<string, string>) {
    if (isInlineForm(name)) {
      this.uiAction = inlineForms[name](args, this.time.localDate);
      return { output: { form: this.uiAction.kind, saved: false } };
    }
    switch (name) {
      case 'flag_acute_distress': {
        const subtype = choice(args.severity, 'severity', [
          'urgent_medical',
          'mental_health_crisis',
        ]);
        this.safety = {
          distressLevel: 'acute_crisis',
          subtype,
          recommendProfessionalSupport: true,
        };
        this.uiAction = null;
        this.idea = null;
        this.research = null;
        this.bedtimeContent = null;
        this.offerLullaby = false;
        return { output: { urgentSupport: true }, safetyInstructions: safetyInstructions(subtype) };
      }
      case 'capture_idea':
        if (this.idea) throw new InputError('One idea per turn.');
        this.idea = parseIdea(args);
        return { output: { staged: true, title: this.idea.title } };
      case 'offer_operation_lullaby':
        if (!this.time.isNightContext || this.safety.distressLevel !== 'none')
          throw new InputError('Lullaby offers are unavailable during daytime or distress.');
        this.offerLullaby = true;
        return { output: { offerLullaby: true } };
      case 'research_sleep_obstacle': {
        this.research = await this.exa.researchSleepObstacle(args.obstacle, {
          cache: this.cache,
          distressMode: this.safety.distressLevel !== 'none',
          forceCameo: false,
        });
        const { citations, evidenceSummary, uncertaintyNote, professionalHelpNote } = this.research;
        return {
          output: {
            citations: citations.filter((item) => item.isReputableSource),
            evidenceSummary,
            uncertaintyNote,
            professionalHelpNote,
          },
        };
      }
      case 'fetch_bedtime_content': {
        this.bedtimeContent = await this.exa.fetchBedtimeContent(
          args.interest,
          choice(args.kind, 'kind', ['fact', 'poem', 'story']),
          this.cache,
        );
        const { title, body, citation, rightsNote } = this.bedtimeContent;
        return { output: { title, body, citation, rightsNote } };
      }
      default:
        throw new InputError('Unknown coach tool.');
    }
  }

  suggestedAction(): CoachMessageResult['suggestedAction'] {
    if (this.safety.distressLevel === 'acute_crisis') return 'urgent_support';
    if (this.offerLullaby) return 'operation_lullaby';
    if (this.idea) return 'park_idea';
    if (this.bedtimeContent) return 'bedtime_companion';
    return this.time.allowBedtimeClosure ? 'goodnight' : 'none';
  }
}

function resolveReply(result: AgentResult, safety: Distress) {
  if (
    safety.distressLevel === 'acute_crisis' &&
    (!result.ok || !safeCrisisReply(result.text, safety.subtype))
  )
    return {
      content: safetyGuidance(safety.subtype),
      sourceMode: 'deterministic_safety' as const,
      providerModel: null,
    };
  if (!result.ok) {
    const unavailable =
      result.unreachable ||
      ['invalid_config', 'unconfigured', 'rate_limited'].includes(result.code);
    throw new ProviderError(
      unavailable ? 'coach_unavailable' : 'coach_provider_error',
      result.message,
    );
  }
  return { content: result.text, sourceMode: result.sourceMode, providerModel: result.model };
}

function responseTone(safety: Distress, playful: boolean): SupportTone {
  if (safety.distressLevel !== 'none') return 'compassionate';
  return playful ? 'playful' : 'gentle';
}

export class StablekeeperCoach {
  constructor(
    private readonly db: SleepDatabase,
    private readonly openai: Pick<OpenAiClient, 'generate'>,
    private readonly exa: Companion,
  ) {}

  async message(raw: unknown, now: Date, binding: ProfileBinding): Promise<CoachMessageResult> {
    const input = parseMessage(raw);
    const db = this.db;
    const { profileId, profileRevision } = binding;
    const { profile, avatar, reports, history, ideas, memories, overrides } = db.snapshot(
      binding,
      () => ({
        profile: db.getOrCreateProfile(profileId),
        ...db.getSleepHistory(profileId),
        history: db.coachHistory(profileId),
        ideas: db.listIdeas(profileId),
        memories: db.listMemories(profileId),
        overrides: db.listScheduleOverrides(profileId),
      }),
    );
    const schedule = resolveCoachSchedule(profile, overrides, now, input.mode, input.nightMode);
    const { time } = schedule;
    const safety = classifyDistress(input.message, avatar, reports);
    const tone = responseTone(safety, profile.playfulMode);
    const cache = db.stageExaCache(profileId);
    const actions = new TurnActions(safety, time, this.exa, cache);
    const request: AgentRequest =
      safety.distressLevel === 'acute_crisis'
        ? {
            instructions: safetyInstructions(safety.subtype),
            tools: [],
            context: { message: redactContext(input.message, profile.displayName), safety },
          }
        : {
            instructions: coachInstructions(tone, time.isNightContext),
            context: coachContext({
              message: input.message,
              profile,
              avatar,
              reports,
              history,
              ideas,
              memories,
              ...schedule,
              now,
              safety,
              tone,
            }),
            tools,
            executeTool: (name, args) => actions.execute(name, args),
          };
    const result = await this.openai.generate(request);
    return db.commit(binding, () => {
      const reply = resolveReply(result, actions.safety);
      const { distressLevel, recommendProfessionalSupport } = actions.safety;
      const acute = distressLevel === 'acute_crisis';
      const suggestedAction = actions.suggestedAction();
      const close = !acute && time.allowBedtimeClosure && suggestedAction !== 'bedtime_companion';
      const cameo = selectMareCameo({
        trigger: avatar.lastDeltaHundredths < 0 ? 'regression' : 'bedtime',
        distressed: distressLevel !== 'none',
        playfulMode: profile.playfulMode,
        postClosureOrLullaby: db.recentlyClosed(profileId) || close || !!actions.idea,
        forceCameo: input.forceCameo,
        sequence: history.length / 2,
      });
      const capturedIdea = actions.idea
        ? db.createIdea(
            {
              ...actions.idea,
              clientRequestId: input.clientRequestId,
              capturedLocalTime: time.localTime,
            },
            profileId,
          )
        : null;
      const common = {
        mode: time.effectiveMode,
        tone: responseTone(actions.safety, profile.playfulMode),
        distressLevel,
      };
      db.appendTurn(
        {
          ...common,
          role: 'user',
          content: input.message,
          sourceMode: 'user_input',
          providerModel: null,
          capturedIdeaId: null,
          offerLullaby: false,
          recommendProfessionalSupport: false,
          cameo: null,
        },
        now,
        profileId,
      );
      const turn: CoachTurn = db.appendTurn(
        {
          ...common,
          ...reply,
          role: 'assistant',
          offerLullaby: actions.offerLullaby,
          recommendProfessionalSupport,
          capturedIdeaId: capturedIdea?.id ?? null,
          cameo,
        },
        now,
        profileId,
      );
      if (close) db.markClosure(profileId);
      if (!acute) cache.flush();
      return {
        turn,
        uiAction: actions.uiAction,
        capturedIdea,
        research: actions.research,
        bedtimeContent: actions.bedtimeContent,
        suggestedAction,
        history: db.coachHistory(profileId),
        profileId,
        profileRevision,
        fallbackNotice:
          reply.sourceMode === 'deterministic_safety'
            ? 'Built-in safety guidance (offline).'
            : null,
        safetyNotice: acute ? SAFETY_NOTICE : null,
        providerError: result.ok ? null : result.message,
      };
    });
  }
}
