import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { DashboardState } from '../src/domain/types.ts';
import { createBedtimeReminder } from '../src/web/bedtime-reminder.ts';

const globals = globalThis as Record<string, unknown>;
let previousWindow: unknown;
let permission: NotificationPermission;
let sent: string[];
let refusesToConstruct: boolean;

class FakeNotification {
  static get permission() {
    return permission;
  }
  constructor(_title: string, { body }: NotificationOptions) {
    if (refusesToConstruct) {
      throw new TypeError('Illegal constructor');
    }
    sent.push(body ?? '');
  }
}

beforeEach(() => {
  previousWindow = globals.window;
  globals.window = { Notification: FakeNotification };
  permission = 'granted';
  sent = [];
  refusesToConstruct = false;
});
afterEach(() => {
  globals.window = previousWindow;
});

function state(minutesUntilBedtime: number, change: Partial<DashboardState> = {}) {
  return {
    dashboard: {
      profile: { timezone: 'UTC', reminderLeadMinutes: 45 },
      demoActive: false,
      ...change,
    } as DashboardState,
    tonight: {
      bedtimeStart: '00:30',
      bedtimeEnd: '08:00',
      override: null,
      minutesUntilBedtime,
    },
    acuteCrisis: false,
  };
}

describe('bedtime reminder', () => {
  test('notifies once per bedtime, even as the countdown crosses midnight', () => {
    const remind = createBedtimeReminder();
    remind(state(50), new Date('2026-12-27T23:40:00Z'));
    expect(sent).toEqual([]);
    remind(state(45), new Date('2026-12-27T23:45:00Z'));
    remind(state(20), new Date('2026-12-28T00:10:00Z'));
    expect(sent).toEqual(['Bedtime is in 45 min (00:30). Time to wrap up.']);
    remind(state(45), new Date('2026-12-28T23:45:00Z'));
    expect(sent).toHaveLength(2);
  });

  test('stays quiet when off, not permitted, in the demo or in a crisis', () => {
    const remind = createBedtimeReminder();
    const now = new Date('2026-12-27T23:45:00Z');
    remind(state(0), now);
    remind(state(30, { demoActive: true }), now);
    remind({ ...state(30), acuteCrisis: true }, now);
    remind(state(30, { profile: { reminderLeadMinutes: 0 } as never }), now);
    permission = 'denied';
    remind(state(30), now);
    expect(sent).toEqual([]);
  });

  test('tolerates a browser that only notifies from a service worker', () => {
    refusesToConstruct = true;
    const remind = createBedtimeReminder();
    expect(() => remind(state(30), new Date('2026-12-28T00:00:00Z'))).not.toThrow();
  });
});
