import type {
  CheckInFeedback,
  DashboardState,
  NightModePreference,
  SleepReport,
} from '../domain/types.ts';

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
  nightMode: boolean;
  /** A phone-width screen, where secondary content folds away. */
  compactLayout: boolean;
  distressed: boolean;
  /** A lullaby is running, or tonight has already been closed. */
  quietClosure: boolean;
  /** Feedback on the latest logged night, which is what the current avatar reflects. */
  nightFeedback: NightFeedback | null;
  /** The wake date of an older night that was just edited, to be acknowledged separately. */
  updatedEarlierDate: string | null;
}

export interface View {
  element: HTMLElement;
  render(model: ViewModel): void;
}

export function reportFor(model: ViewModel, localDate: string): SleepReport | undefined {
  return model.reports.find((report) => report.localDate === localDate);
}
