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
  distressed: boolean;
  nightFeedback: NightFeedback | null;
}

export interface View {
  element: HTMLElement;
  render(model: ViewModel): void;
}

export function reportFor(model: ViewModel, localDate: string): SleepReport | undefined {
  return model.reports.find((report) => report.localDate === localDate);
}
