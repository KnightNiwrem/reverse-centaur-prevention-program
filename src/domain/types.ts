export type AvatarStage =
  | 'reverse_centaur'
  | 'horse_headed_apprentice'
  | 'human'
  | 'centaur_in_training'
  | 'true_centaur';

export type NightClassification = 'very_poor' | 'poor' | 'mixed' | 'good' | 'excellent';

export type SleepCauseCategory =
  | 'ai_rabbit_hole'
  | 'racing_mind'
  | 'insomnia'
  | 'illness'
  | 'emergency'
  | 'schedule_disruption'
  | 'rested'
  | 'other';

export type SupportTone = 'playful' | 'gentle' | 'compassionate';

export type NightModePreference = 'auto' | 'day' | 'night';

export type IdeaStatus = 'inbox' | 'reviewed' | 'done';

export type ConnectorSourceMode = 'sprites_gateway' | 'direct_api' | 'fallback_offline';

export interface UserProfile {
  id: string;
  onboarded: boolean;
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

export interface ConnectorStatusSummary {
  exa: {
    mode: ConnectorSourceMode;
    configured: boolean;
    gatewayEndpoint: string | null;
    detail: string;
  };
  llm: {
    mode: ConnectorSourceMode;
    configured: boolean;
    detail: string;
  };
  tts: {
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
  avatar: AvatarState;
  recentReports: SleepReport[];
  ideas: CapturedIdea[];
  memories: AgentMemory[];
  connectors: ConnectorStatusSummary;
  privacy: PrivacySummary;
  demoActive: boolean;
  demoScenarioLabel: string | null;
  todayLocalDate: string;
  isBedtimeWindow: boolean;
  latestFeedback: CheckInFeedback | null;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, string>;
  };
}
