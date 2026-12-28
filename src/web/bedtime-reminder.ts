/**
 * The opt-in browser notification before bedtime. It only fires while this tab is open; the in-app
 * check-in does not depend on it.
 */
import { calendarDateIn } from './display-rules.ts';
import type { ViewModel } from './view.ts';

export type ReminderPermission = NotificationPermission | 'unsupported';

function notifications(): typeof Notification | null {
  return 'Notification' in window ? window.Notification : null;
}

export function reminderPermission(): ReminderPermission {
  return notifications()?.permission ?? 'unsupported';
}

/** Asks the browser, so call only in answer to the user choosing a reminder. */
export async function requestReminderPermission(): Promise<ReminderPermission> {
  const api = notifications();
  if (!api) {
    return 'unsupported';
  }
  return api.permission === 'default' ? api.requestPermission() : api.permission;
}

type ReminderState = Pick<ViewModel, 'dashboard' | 'tonight' | 'acuteCrisis'>;

/** Sends at most one notification for each bedtime. */
export function createBedtimeReminder() {
  const sentFor = new Set<string>();
  return function remindIfDue({ dashboard, tonight, acuteCrisis }: ReminderState, now: Date) {
    const api = notifications();
    const { profile, demoActive } = dashboard;
    const { minutesUntilBedtime, bedtimeStart } = tonight;
    // A lead time of 0 means off, which no countdown can be within.
    const due = minutesUntilBedtime > 0 && minutesUntilBedtime <= profile.reminderLeadMinutes;
    if (!due || demoActive || acuteCrisis || api?.permission !== 'granted') {
      return;
    }
    // The date bedtime falls on, which stays the same when the countdown crosses midnight.
    const bedtimeDate = calendarDateIn(
      profile.timezone,
      new Date(now.getTime() + minutesUntilBedtime * 60_000),
    );
    const bedtime = `${bedtimeDate} ${bedtimeStart}`;
    if (sentFor.has(bedtime)) {
      return;
    }
    sentFor.add(bedtime);
    try {
      new api('Wind-down check-in', {
        body: `Bedtime is in ${minutesUntilBedtime} min (${bedtimeStart}). Time to wrap up.`,
        tag: 'bedtime-reminder',
      });
    } catch (error) {
      // Some mobile browsers only notify from a service worker, which this app does not run.
      if (!(error instanceof TypeError)) {
        throw error;
      }
    }
  };
}
