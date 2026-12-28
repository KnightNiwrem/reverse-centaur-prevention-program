export type AvatarStage =
  | 'reverse_centaur'
  | 'horse_headed_apprentice'
  | 'human'
  | 'centaur_in_training'
  | 'true_centaur';

export type NightClassification = 'very_poor' | 'poor' | 'mixed' | 'good' | 'excellent';

export const sleepCauseCategories = [
  'ai_rabbit_hole',
  'racing_mind',
  'insomnia',
  'illness',
  'emergency',
  'schedule_disruption',
  'rested',
  'other',
] as const;

export type SleepCauseCategory = (typeof sleepCauseCategories)[number];

export type SupportTone = 'playful' | 'gentle' | 'compassionate';

export type NightModePreference = 'auto' | 'day' | 'night';

export type IdeaStatus = 'inbox' | 'reviewed' | 'done';

export type ConnectorSourceMode =
  | 'sprites_gateway'
  | 'direct_api'
  | 'fallback_offline'
  | 'demo_scripted';

export type CoachSourceMode =
  | 'sprites_gateway'
  | 'direct_api'
  | 'demo_scripted'
  | 'deterministic_safety'
  | 'legacy_unrecorded'
  | 'user_input';

export type ProviderConnectionMode = 'sprites_gateway' | 'direct_api' | 'unavailable';

export type CoachMode = 'auto' | 'wind_down' | 'morning' | 'bedtime_companion';

export type AudioSourceKind = 'speechify_tts' | 'demo_audio' | 'text_only';

export type DistressLevel = 'none' | 'elevated_support' | 'acute_crisis';

export type DemoStepNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export const onboardingStatuses = ['pending', 'skipped', 'completed'] as const;
export type OnboardingStatus = (typeof onboardingStatuses)[number];

export interface UserProfile {
  id: string;
  onboarded: boolean;
  onboardingStatus: OnboardingStatus;
  reminderLeadMinutes: number;
  displayName: string;
  timezone: string;
  goalMinutes: number;
  bedtimeStart: string; // HH:MM 24h local
  bedtimeEnd: string; // HH:MM 24h local
  routineNotes: string;
  commonTriggers: string[];
  playfulMode: boolean;
  festiveSweater: boolean;
  nightModeOverride: NightModePreference;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileUpdateInput {
  reminderLeadMinutes?: number;
  displayName: string;
  timezone: string;
  goalMinutes: number;
  bedtimeStart: string;
  bedtimeEnd: string;
  routineNotes: string;
  commonTriggers: string[];
  playfulMode: boolean;
  festiveSweater: boolean;
  nightModeOverride: NightModePreference;
}

export interface ScheduleOverride {
  id: string;
  profileId: string;
  localDate: string; // YYYY-MM-DD of the evening in the profile timezone
  bedtimeStart: string;
  bedtimeEnd: string;
  goalMinutes: number | null;
  reason: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleOverrideInput {
  localDate?: string;
  bedtimeStart: string;
  bedtimeEnd: string;
  goalMinutes?: number | null;
  reason: string;
  note?: string;
}

export interface SleepReport {
  id: string;
  profileId: string;
  localDate: string; // YYYY-MM-DD local wake date
  durationMinutes: number;
  quality: number; // integer 1..5
  causeCategory: SleepCauseCategory;
  aiUsageNote: string;
  interruptionNote: string;
  helpfulNote: string;
  timezoneSnapshot: string;
  goalMinutesSnapshot: number;
  classification: NightClassification;
  deltaPoints: number;
  scoreBeforeHundredths: number;
  scoreAfterHundredths: number;
  stageBefore: AvatarStage;
  stageAfter: AvatarStage;
  isSimulated: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SleepCheckInInput {
  localDate?: string;
  durationMinutes: number;
  quality: number;
  causeCategory: SleepCauseCategory;
  aiUsageNote?: string;
  interruptionNote?: string;
  helpfulNote?: string;
}

export interface AvatarState {
  scoreHundredths: number; // 0..10000
  score: number; // 0.00..100.00
  stage: AvatarStage;
  stageLabel: string;
  stageTagline: string;
  previousStage: AvatarStage | null;
  lastDeltaHundredths: number;
  lastReportDate: string | null;
  totalReports: number;
  recentPoorInvoluntaryCount: number;
}

export interface CheckInFeedback {
  tone: SupportTone;
  factualSummary: string;
  stablekeeperMessage: string;
  tonightNextStep: string;
  clarificationPrompt: string | null;
  recommendProfessionalSupport: boolean;
  stageChanged: boolean;
}

export interface SleepCheckInResponse {
  report: SleepReport;
  avatar: AvatarState;
  feedback: CheckInFeedback;
  latestFeedback: CheckInFeedback;
  editedEarlierNight: boolean;
  unchanged: boolean;
}

export interface CapturedIdea {
  id: string;
  profileId: string;
  title: string;
  essence: string;
  morningNextStep: string;
  status: IdeaStatus;
  capturedLocalTime: string;
  isSimulated: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface IdeaCreateInput {
  title: string;
  essence: string;
  morningNextStep: string;
  capturedLocalTime?: string;
  clientRequestId?: string;
}

export interface IdeaUpdateInput {
  status?: IdeaStatus;
  title?: string;
  essence?: string;
  morningNextStep?: string;
}

export interface AgentMemory {
  id: string;
  profileId: string;
  category: 'preference' | 'obstacle' | 'helpful_habit';
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryCreateInput {
  category: 'preference' | 'obstacle' | 'helpful_habit';
  content: string;
}

export interface MemoryUpdateInput {
  category?: 'preference' | 'obstacle' | 'helpful_habit';
  content?: string;
}

export interface ExaCitation {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publishedDate: string | null;
  isReputableSource: boolean;
}

export interface MareCameo {
  id: string;
  mareLine: string;
  stablekeeperOverrule: string;
  dossierLabel: string;
}

export interface ExaResearchResult {
  querySanitized: string;
  sourceMode: ConnectorSourceMode;
  cached: boolean;
  citations: ExaCitation[];
  evidenceSummary: string;
  uncertaintyNote: string;
  professionalHelpNote: string | null;
  fallbackNotice: string | null;
  cameo: MareCameo | null;
}

export interface BedtimeContentResult {
  kind: 'fact' | 'poem' | 'story';
  title: string;
  body: string;
  sourceMode: ConnectorSourceMode;
  cached: boolean;
  citation: ExaCitation | null;
  rightsNote: string;
  fallbackNotice: string | null;
}

export interface CoachMessageInput {
  message: string;
  mode?: CoachMode;
  nightMode?: boolean;
  forceCameo?: boolean;
  clientRequestId?: string;
}

export interface CoachTurn {
  id: string;
  profileId: string;
  role: 'user' | 'assistant';
  content: string;
  mode: CoachMode;
  sourceMode: CoachSourceMode;
  providerModel: string | null;
  tone: SupportTone;
  distressLevel: DistressLevel;
  capturedIdeaId: string | null;
  offerLullaby: boolean;
  recommendProfessionalSupport: boolean;
  cameo: MareCameo | null;
  createdAt: string;
}

export interface SleepCheckInPrefill {
  localDate?: string;
  durationMinutes?: number;
  quality?: number;
  causeCategory?: SleepCauseCategory;
  note?: string;
}

export interface GoalSetupPrefill {
  displayName?: string;
  goalMinutes?: number;
  bedtimeStart?: string;
  bedtimeEnd?: string;
  routineNotes?: string;
}

export interface ScheduleAdjustmentPrefill {
  localDate?: string;
  bedtimeStart?: string;
  bedtimeEnd?: string;
  goalMinutes?: number;
  reason?: string;
  note?: string;
}

export type CoachUiAction =
  | { kind: 'sleep_checkin'; prefill: SleepCheckInPrefill }
  | { kind: 'goal_setup'; prefill: GoalSetupPrefill }
  | { kind: 'schedule_adjustment'; prefill: ScheduleAdjustmentPrefill };

export interface CoachMessageResult {
  turn: CoachTurn;
  uiAction: CoachUiAction | null;
  capturedIdea: CapturedIdea | null;
  research: ExaResearchResult | null;
  bedtimeContent: BedtimeContentResult | null;
  suggestedAction:
    | 'park_idea'
    | 'bedtime_companion'
    | 'operation_lullaby'
    | 'goodnight'
    | 'urgent_support'
    | 'none';
  fallbackNotice: string | null;
  safetyNotice: string | null;
  providerError: string | null;
  history: CoachTurn[];
  profileId: string;
  profileRevision: number;
}

export interface LullabyRequestInput {
  includeAudio?: boolean;
  preferTts?: boolean;
  timerSeconds?: number;
}

export interface LullabyResult {
  id: string;
  title: string;
  introLine: string;
  closingLine: string;
  verses: string[];
  audioUrl: string | null;
  audioSource: AudioSourceKind;
  durationSeconds: number;
  defaultVolume: number;
  timerSeconds: number;
  rightsNote: string;
  fallbackNotice: string | null;
}

export interface DemoBeatInfo {
  step: DemoStepNumber;
  totalSteps: 8;
  title: string;
  caption: string;
  highlightFeature: string;
  showComparison: boolean;
  suggestedResearchObstacle: string | null;
  suggestedBedtimeInterest: string | null;
  triggerLullabyOffer: boolean;
}

export interface DemoStepResponse {
  beat: DemoBeatInfo;
  dashboard: DashboardState;
  coachResult: CoachMessageResult | null;
  researchResult: ExaResearchResult | null;
  bedtimeResult: BedtimeContentResult | null;
}

export interface ConnectorStatusSummary {
  exa: {
    mode: ConnectorSourceMode;
    configured: boolean;
    gatewayEndpoint: string | null;
    detail: string;
  };
  llm: {
    mode: ProviderConnectionMode;
    configured: boolean;
    model: string | null;
    reasoningEffort: string | null;
    detail: string;
  };
  tts: {
    mode: ProviderConnectionMode;
    configured: boolean;
    detail: string;
  };
  suno: {
    configured: boolean;
    detail: string;
  };
}

export interface PrivacySummary {
  storageLocation: string;
  outboundExaPolicy: string;
  outboundLlmPolicy: string;
  canResetAllData: boolean;
}

export interface DashboardState {
  profile: UserProfile;
  profileRevision: number;
  avatar: AvatarState;
  recentReports: SleepReport[];
  ideas: CapturedIdea[];
  memories: AgentMemory[];
  coachHistory: CoachTurn[];
  connectors: ConnectorStatusSummary;
  privacy: PrivacySummary;
  demoActive: boolean;
  demoScenarioLabel: string | null;
  demoStep: DemoStepNumber | null;
  todayLocalDate: string;
  tonightOverride: ScheduleOverride | null;
  upcomingOverrides: ScheduleOverride[];
  effectiveBedtimeStart: string;
  effectiveBedtimeEnd: string;
  minutesUntilBedtime: number;
  isBedtimeWindow: boolean;
  isWindDownWindow: boolean;
  latestFeedback: CheckInFeedback | null;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, string>;
  };
}
