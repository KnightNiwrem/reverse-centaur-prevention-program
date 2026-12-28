import type {
  CheckInFeedback,
  DashboardState,
  NightModePreference,
  SleepReport,
} from '../domain/types.ts';
import type { TonightSchedule } from './display-rules.ts';

export interface NightFeedback {
  feedback: CheckInFeedback;
  /** The wake date the feedback describes, when known. */
  localDate: string | null;
}

export interface DisplayPreferences {
  nightModeOverride: NightModePreference;
  festiveSweater: boolean;
}

export interface ViewModel {
  dashboard: DashboardState;
  /** Every logged night; `dashboard.recentReports` holds only the latest few. */
  reports: SleepReport[];
  preferences: DisplayPreferences;
  /** Tonight's bedtime by the browser's clock, including any one-night adjustment. */
  tonight: TonightSchedule;
  nightMode: boolean;
  /** Jokes, flair and cameos give way to plain support. Always true during `acuteCrisis`. */
  distressed: boolean;
  /** The latest reply answered immediate danger, so only safety content is offered. */
  acuteCrisis: boolean;
  /** A lullaby is running, or tonight has already been closed. */
  quietClosure: boolean;
  /** Feedback on the latest logged night, which is what the current avatar reflects. */
  nightFeedback: NightFeedback | null;
  /** The wake date of an older night that was just edited, to be acknowledged separately. */
  updatedEarlierDate: string | null;
  /** The chat, or the saved space the user has open. */
  destination: Destination;
  /** The stable sidebar is on screen, docked or as a drawer. */
  sidebarExpanded: boolean;
}

/** A space showing saved content, opened beside or instead of the chat without any model call. */
export type Space = 'inbox' | 'history' | 'goals';

export type Destination = 'chat' | Space;

export const SPACE_TITLES: Record<Space, string> = {
  inbox: 'Morning Inbox',
  history: 'Sleep History',
  goals: 'Sleep Goals',
};

export interface View {
  element: HTMLElement;
  render(model: ViewModel): void;
}

export function reportFor(model: ViewModel, localDate: string): SleepReport | undefined {
  return model.reports.find((report) => report.localDate === localDate);
}
