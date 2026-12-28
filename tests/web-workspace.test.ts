import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { NOW, type Stable, startStable } from './support/app-harness.ts';
import { call, fakeOpenAi, idea, reply, scriptedOpenAi } from './support/fake-clients.ts';
import {
  type FakeElement,
  fake,
  findAll,
  findButton,
  findByClass,
  installFakeDom,
  setViewportWidth,
  type,
} from './support/fake-dom.ts';

let restoreDom: () => void;
let stable: Stable | null = null;

beforeAll(() => {
  setSystemTime(NOW);
  restoreDom = installFakeDom();
});
afterAll(() => {
  restoreDom();
  setSystemTime();
});
afterEach(() => {
  stable?.dispose();
  stable = null;
});

async function start(options?: Parameters<typeof startStable>[0]): Promise<Stable> {
  stable = await startStable(options);
  return stable;
}

const press = async (scope: FakeElement, label: string) => {
  findButton(scope, label).click();
  await stable?.idle();
};
const submit = async (scope: FakeElement) => {
  findAll(scope, 'form')[0].dispatch('submit');
  await stable?.idle();
};
const inputs = (scope: FakeElement) => findAll(scope, 'input');
const textInput = (scope: FakeElement, max: string) => {
  const found = inputs(scope).find((input) => input.getAttribute('max') === max);
  if (!found) {
    throw new Error(`No number input with max ${max}`);
  }
  return found;
};
const pick = (scope: FakeElement, name: string, value: string) => {
  const radio = inputs(scope).find(
    (input) => input.getAttribute('name') === name && input.value === value,
  );
  if (!radio) {
    throw new Error(`No ${name} option ${value}`);
  }
  radio.checked = true;
  radio.dispatch('change');
  radio.dispatch('input');
};
const absent = (workspace: Stable, className: string) =>
  findByClass(workspace.root, className).length === 0;

const blankCheckIn = {
  localDate: '',
  durationMinutes: '',
  quality: '',
  causeCategory: '',
  note: '',
};
const blankGoal = {
  displayName: '',
  goalMinutes: '',
  bedtimeStart: '',
  bedtimeEnd: '',
  routineNotes: '',
};

const gate = (workspace: Stable) => workspace.one('onboarding-gate');
const field = (scope: FakeElement, label: string) => {
  const found = findAll(scope, 'label').find((item) => item.textContent === label);
  const control = scope.descendants().find((element) => element.id === found?.getAttribute('for'));
  if (!control) {
    throw new Error(`No field labelled "${label}"`);
  }
  return control;
};
const personalProfile = (workspace: Stable) => workspace.app.db.getOrCreateProfile('local');
/** The heading of the gate step on show; the other step stays in the form, hidden. */
const gateHeading = (workspace: Stable) => {
  const isShown = (element: FakeElement | null): boolean =>
    element === null || (!element.hidden && isShown(element.parent));
  return findAll(gate(workspace), 'h1').find(isShown)?.textContent;
};

async function finishDemo(workspace: Stable, lastStep: number): Promise<void> {
  const demo = workspace.one('demo-bar');
  for (let step = 1; step < lastStep; step += 1) {
    await press(findByClass(demo, 'demo-nav')[0], 'Next');
  }
  await press(demo, 'Exit demo');
}

describe('first visit', () => {
  test('shows the gate instead of the workspace, with both centaurs and three routes', async () => {
    const workspace = await start({ profile: null });
    expect(absent(workspace, 'app-shell')).toBe(true);
    expect(absent(workspace, 'chat-turn')).toBe(true);
    expect(gate(workspace).textContent).toContain('I’m an AI. Stop using AI and go to sleep.');
    expect(findByClass(gate(workspace), 'comparison-portrait')).toHaveLength(2);
    expect(
      findByClass(gate(workspace), 'gate-actions')[0].children.map((child) => child.textContent),
    ).toEqual(['Set my sleep goal', 'Try the 8-step demo', 'Skip for now']);
    expect(findByClass(gate(workspace), 'gate-hint')[0].hidden).toBe(true);
    expect(workspace.writes()).toEqual([]);
  });

  test('leaving the demo early returns to the gate, with no completion note', async () => {
    const workspace = await start({ profile: null });
    await press(gate(workspace), 'Try the 8-step demo');
    expect(absent(workspace, 'onboarding-gate')).toBe(true);
    expect(workspace.one('demo-launch').textContent).toBe('Demo 1/8');

    await finishDemo(workspace, 3);
    expect(absent(workspace, 'app-shell')).toBe(true);
    expect(findByClass(gate(workspace), 'gate-hint')[0].hidden).toBe(true);
    expect(personalProfile(workspace).onboardingStatus).toBe('pending');
  });

  test('finishing all eight beats returns to the gate with an invitation', async () => {
    const workspace = await start({ profile: null });
    await press(gate(workspace), 'Try the 8-step demo');
    await finishDemo(workspace, 8);
    const hint = findByClass(gate(workspace), 'gate-hint')[0];
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe('Demo complete — ready to set up your own schedule?');
  });

  test('skipping enters the workspace on the new revision, keeping the chosen theme', async () => {
    const workspace = await start({ profile: null });
    pick(gate(workspace), 'theme', 'day');
    await press(gate(workspace), 'Skip for now');

    expect(absent(workspace, 'onboarding-gate')).toBe(true);
    expect(personalProfile(workspace).onboardingStatus).toBe('skipped');
    expect(findByClass(workspace.one('chat'), 'chat-turn')).toHaveLength(1);
    expect(findByClass(workspace.nav('goals'), 'nav-meta')[0].textContent).toBe('Not set');
    const chosen = inputs(workspace.one('top-bar')).find((input) => input.checked);
    expect(chosen?.value).toBe('day');

    // The next write is bound to the revision that skipping started.
    await press(workspace.one('composer-chips'), 'Park an idea');
    const form = workspace.one('park-idea-widget');
    const [title, firstStep] = inputs(form);
    type(title, idea.title);
    type(findAll(form, 'textarea')[0], idea.essence);
    type(firstStep, idea.morningNextStep);
    await submit(form);
    expect(findByClass(workspace.root, 'deposit-slip')).toHaveLength(1);
    expect(workspace.one('stale-banner').hidden).toBe(true);
  });

  test('the two-step setup saves every choice and enters the workspace', async () => {
    const workspace = await start({ profile: null });
    await press(gate(workspace), 'Set my sleep goal');
    expect(gateHeading(workspace)).toBe('Your regular schedule');
    await press(gate(workspace), '7.5h');
    expect(findButton(gate(workspace), '7.5h').getAttribute('aria-pressed')).toBe('true');
    type(field(gate(workspace), 'Bedtime'), '22:30');
    await press(gate(workspace), 'Next: Wind-down style →');

    expect(gateHeading(workspace)).toBe('How should your coach help?');
    const trigger = inputs(gate(workspace)).find((input) => input.value === 'Racing thoughts');
    if (!trigger) {
      throw new Error('No trigger chip');
    }
    trigger.checked = true;
    trigger.dispatch('input');
    type(field(gate(workspace), 'Something else (optional)'), 'Release nights');
    type(field(gate(workspace), 'Wind-down routine (optional)'), 'Read a page');
    const reminder = field(gate(workspace), 'Pre-bedtime browser reminder');
    reminder.value = '30';
    reminder.dispatch('change');
    expect(workspace.writes()).toEqual([]);
    await submit(gate(workspace));

    expect(workspace.writes()).toEqual(['/api/profile']);
    expect(absent(workspace, 'onboarding-gate')).toBe(true);
    expect(personalProfile(workspace)).toMatchObject({
      onboardingStatus: 'completed',
      goalMinutes: 450,
      bedtimeStart: '22:30',
      reminderLeadMinutes: 30,
      routineNotes: 'Read a page',
      commonTriggers: ['Racing thoughts', 'Release nights'],
    });
    expect(findByClass(workspace.nav('goals'), 'nav-meta')[0].textContent).toBe('22:30–07:00');
  });

  test('the first step can be saved straight away, but not while incomplete', async () => {
    const workspace = await start({ profile: null });
    await press(gate(workspace), 'Set my sleep goal');
    type(field(gate(workspace), 'Bedtime'), '');
    await press(gate(workspace), 'Next: Wind-down style →');
    await press(gate(workspace), 'Save & enter');
    expect(gateHeading(workspace)).toBe('Your regular schedule');
    expect(gate(workspace).textContent).toContain('Choose a bedtime.');
    expect(workspace.writes()).toEqual([]);

    type(field(gate(workspace), 'Bedtime'), '23:15');
    await press(gate(workspace), 'Save & enter');
    expect(absent(workspace, 'onboarding-gate')).toBe(true);
    expect(personalProfile(workspace).bedtimeStart).toBe('23:15');
  });

  test('an out-of-date gate says so and recovers', async () => {
    const workspace = await start({ profile: null });
    // Setup is skipped in another tab, which starts a new revision.
    await workspace.writeElsewhere('POST', '/api/profile/onboarding', { status: 'skipped' });
    await press(gate(workspace), 'Skip for now');

    const banner = workspace.one('stale-banner');
    expect(gate(workspace).contains(banner)).toBe(true);
    expect(banner.hidden).toBe(false);
    await press(banner, 'Refresh view');
    expect(absent(workspace, 'onboarding-gate')).toBe(true);
    expect(workspace.one('stale-banner').hidden).toBe(true);
  });

  test('after dark, going to bed comes first', async () => {
    const workspace = await start({ profile: null });
    pick(gate(workspace), 'theme', 'night');
    await workspace.idle();
    expect(gate(workspace).textContent).toContain('It’s late. Let’s keep this brief.');
    expect(
      findByClass(gate(workspace), 'gate-actions')[0].children.map((child) => child.textContent),
    ).toEqual(['Skip straight to quiet wind-down', 'Set my sleep goal', 'Try the demo']);

    await press(gate(workspace), 'Skip straight to quiet wind-down');
    expect(absent(workspace, 'onboarding-gate')).toBe(true);
    expect(workspace.chips()).toEqual(['Park an idea', 'Bedtime reading', 'Operation Lullaby']);
  });
});

const coachProposes = (args: object) =>
  scriptedOpenAi(
    {
      status: 'completed',
      output: [
        call('present_schedule_adjustment', {
          localDate: '',
          bedtimeStart: '',
          bedtimeEnd: '',
          goalMinutes: '',
          reason: '',
          note: '',
          ...args,
        }),
      ],
    },
    reply('Check tonight’s plan before saving.'),
  ).openaiClient;

const goalsMeta = (workspace: Stable) =>
  findByClass(workspace.nav('goals'), 'nav-meta')[0].textContent;
const theme = () => document.documentElement.dataset.theme;
const briefing = (workspace: Stable) => workspace.one('coach-briefing');
const briefingActions = (workspace: Stable) =>
  findByClass(briefing(workspace), 'briefing-actions')[0].children.map(
    (child) => child.textContent,
  );

describe('one-night schedule adjustments', () => {
  test('a coach proposal is saved on confirmation, shifts Night Mode and resets cleanly', async () => {
    // At 10:00 an adjusted bedtime of 10:30 falls inside the hour of automatic wind-down.
    const workspace = await start({
      profile: { nightModeOverride: 'auto' },
      openaiClient: coachProposes({
        bedtimeStart: '10:30',
        bedtimeEnd: '18:00',
        goalMinutes: '420',
        reason: 'Night shift swap',
      }),
    });
    expect(theme()).toBe('day');
    await workspace.say('I have to sleep early today.');

    const widget = workspace.one('schedule-widget');
    expect(findByClass(widget, 'prefilled-badge')[0].hidden).toBe(false);
    expect(field(widget, 'Occasion').value).toBe('Night shift swap');
    expect(field(widget, 'Night of').value).toBe('2026-12-27');
    expect(field(widget, 'Adjusted bedtime').value).toBe('10:30');
    expect(field(widget, 'Target sleep (hours, optional)').value).toBe('7');
    expect(widget.textContent).toContain(
      'Regular schedule (23:00–07:00) resumes automatically afterward.',
    );
    expect(briefing(workspace).hidden).toBe(true);
    expect(workspace.writes()).toEqual(['/api/coach/message']);

    await submit(widget);
    expect(workspace.writes()).toEqual(['/api/coach/message', '/api/schedule/override']);
    expect(absent(workspace, 'schedule-widget')).toBe(true);
    const receipt = workspace.one('schedule-receipt');
    expect(receipt.textContent).toContain('10:30–18:00 · 7h 0m target · Night shift swap');
    expect(theme()).toBe('night');
    expect(goalsMeta(workspace)).toBe('Tonight 10:30');
    expect(personalProfile(workspace).bedtimeStart).toBe('23:00');

    await press(receipt, 'Reset to regular');
    expect(absent(workspace, 'schedule-receipt')).toBe(true);
    expect(theme()).toBe('day');
    expect(goalsMeta(workspace)).toBe('23:00–07:00');
    expect(workspace.app.db.listScheduleOverrides('local')).toEqual([]);
  });

  test('can be made from the tools menu without a model, and edited from its receipt', async () => {
    const workspace = await start();
    await press(workspace.one('tools-menu-panel'), 'Adjust tonight’s plan');
    const widget = workspace.one('schedule-widget');
    await submit(widget);
    expect(widget.textContent).toContain('Name the occasion, or tap one above.');
    expect(workspace.writes()).toEqual([]);

    await press(widget, 'Travel');
    expect(findButton(widget, 'Travel').getAttribute('aria-pressed')).toBe('true');
    type(field(widget, 'Adjusted bedtime'), '01:00');
    type(field(widget, 'Adjusted wake time'), '09:00');
    await submit(widget);
    expect(workspace.writes()).toEqual(['/api/schedule/override']);

    await press(workspace.one('schedule-receipt'), 'Edit');
    const editing = workspace.one('schedule-widget');
    expect(field(editing, 'Occasion').value).toBe('Travel');
    expect(field(editing, 'Adjusted bedtime').value).toBe('01:00');
    type(field(editing, 'Adjusted bedtime'), '01:30');
    await submit(editing);
    expect(findByClass(workspace.root, 'schedule-receipt')).toHaveLength(1);
    expect(workspace.one('schedule-receipt').textContent).toContain('01:30–09:00 · Travel');
  });

  test('Sleep Goals shows tonight and the nights ahead, and resets either', async () => {
    const workspace = await start();
    for (const [localDate, reason] of [
      ['2026-12-27', 'Wedding'],
      ['2027-01-02', 'Early flight'],
    ]) {
      await workspace.writeElsewhere('PUT', '/api/schedule/override', {
        localDate,
        bedtimeStart: '01:00',
        bedtimeEnd: '09:00',
        reason,
      });
    }
    workspace.root.dispatch('visibilitychange');
    await workspace.idle();
    workspace.nav('goals').click();
    const card = workspace.one('tonight-card');
    expect(card.textContent).toContain('01:00–09:00 · Wedding');
    expect(findByClass(card, 'upcoming-nights')[0].textContent).toContain('Early flight');

    await press(card, 'Reset to regular');
    expect(card.textContent).toContain('Following regular schedule');
    expect(card.textContent).toContain('Early flight');
    await press(card, 'Adjust tonight only');
    expect(field(workspace.one('schedule-widget'), 'Night of').value).toBe('2026-12-27');
    expect(field(workspace.one('schedule-widget'), 'Occasion').value).toBe('');
  });

  test('a night already under way can be reset but no longer edited', async () => {
    const afterMidnight = new Date('2026-12-28T00:30:00Z');
    setSystemTime(afterMidnight);
    try {
      const workspace = await start({ now: afterMidnight });
      workspace.app.db.upsertScheduleOverride(
        { bedtimeStart: '01:00', bedtimeEnd: '09:00', reason: 'Wedding' },
        new Date('2026-12-27T12:00:00Z'),
      );
      workspace.root.dispatch('visibilitychange');
      await workspace.idle();
      workspace.nav('goals').click();
      const card = workspace.one('tonight-card');
      expect(card.textContent).toContain('01:00–09:00 · Wedding');
      expect(findAll(card, 'button').map((item) => item.textContent)).toEqual(['Reset to regular']);
      await press(card, 'Reset to regular');
      expect(card.textContent).toContain('Following regular schedule');
    } finally {
      setSystemTime(NOW);
    }
  });
});

describe('coach check-in', () => {
  test('mentions an approaching bedtime, drafting a message without sending it', async () => {
    const workspace = await start({ profile: { bedtimeStart: '11:00' } });
    expect(briefing(workspace).textContent).toContain('Bedtime is in 60 min (11:00).');
    expect(briefingActions(workspace)).toEqual([
      'Wrap up with coach',
      'Park a thought',
      'Tonight’s different',
    ]);
    await press(briefing(workspace), 'Wrap up with coach');
    expect(inputs(workspace.one('composer-form'))[0].value).toBe('Help me wrap up for bed.');
    expect(workspace.writes()).toEqual([]);

    await press(briefing(workspace), 'Tonight’s different');
    expect(briefing(workspace).hidden).toBe(true);
    await press(workspace.one('schedule-widget'), 'Dismiss');
    expect(briefing(workspace).hidden).toBe(false);
  });

  test('asks about last night, then sums up tonight once it is logged', async () => {
    const workspace = await start();
    expect(briefingActions(workspace)).toEqual(['Log last night', 'Adjust tonight']);
    await press(briefing(workspace), 'Log last night');
    const widget = workspace.one('check-in-widget');
    type(textInput(widget, '24'), '8');
    pick(widget, 'quality', '4');
    pick(widget, 'cause', 'rested');
    await submit(widget);
    expect(briefing(workspace).textContent).toContain('Tonight: 23:00–07:00');
    expect(workspace.chips()).toEqual(['Adjust tonight', 'Park an idea', 'Sleep research']);

    await press(workspace.one('composer-chips'), 'Adjust tonight');
    await press(workspace.one('schedule-widget'), 'Late deadline');
    await submit(workspace.one('schedule-widget'));
    expect(briefing(workspace).textContent).toContain('Tonight adjusted: 23:00–07:00 · Late');
    expect(briefingActions(workspace)).toEqual(['Edit', 'Reset']);
    await press(briefing(workspace), 'Reset');
    expect(briefingActions(workspace)).toEqual(['Adjust tonight']);
  });

  test('keeps it light at night, names an adjustment and can be dismissed', async () => {
    const workspace = await start({ profile: { nightModeOverride: 'night' } });
    expect(briefing(workspace).textContent).toContain('Wind-down window (23:00). Keep it light.');
    // Reading and the lullaby stay with the shortcuts under the conversation.
    expect(briefingActions(workspace)).toEqual(['Park a thought', 'Adjust tonight']);
    expect(workspace.chips()).toEqual(['Park an idea', 'Bedtime reading', 'Operation Lullaby']);
    await press(briefing(workspace), 'Adjust tonight');
    await press(workspace.one('schedule-widget'), 'Travel');
    type(field(workspace.one('schedule-widget'), 'Adjusted bedtime'), '01:00');
    await submit(workspace.one('schedule-widget'));
    expect(briefing(workspace).textContent).toContain(
      'Tonight’s adjusted bedtime: 01:00 (Travel).',
    );

    findByClass(briefing(workspace), 'briefing-dismiss')[0].click();
    expect(briefing(workspace).hidden).toBe(true);
    pick(workspace.one('top-bar'), 'theme', 'day');
    await workspace.idle();
    // Dismissing one part of the day leaves the others.
    expect(briefing(workspace).hidden).toBe(false);
  });

  test('steps aside for urgent guidance', async () => {
    const workspace = await start();
    expect(briefing(workspace).hidden).toBe(false);
    await workspace.say('I want to kill myself tonight.');
    expect(briefing(workspace).hidden).toBe(true);
  });
});

describe('urgent help', () => {
  test('opens from the gate without a request', async () => {
    const workspace = await start({ profile: null });
    const dialog = workspace.one('urgent-help');
    workspace.sent.length = 0;
    await press(gate(workspace), 'Urgent help');
    expect(dialog.open).toBe(true);
    expect(dialog.textContent).toContain('emergency services');
    expect(dialog.textContent).toContain('988');
    await press(dialog, 'Close');
    expect(dialog.open).toBe(false);
    expect(workspace.sent).toEqual([]);
  });

  test('opens from the top bar and from the phone drawer', async () => {
    const workspace = await start({ width: 390 });
    const dialog = workspace.one('urgent-help');
    await press(workspace.one('top-bar'), 'Urgent help');
    expect(dialog.open).toBe(true);
    await press(dialog, 'Close');

    workspace.one('sidebar-toggle').click();
    await press(workspace.one('stable-sidebar'), 'Urgent help');
    expect(dialog.open).toBe(true);
    // The drawer closes first, so focus has somewhere visible to return to.
    expect(workspace.one('stable-sidebar').inert).toBe(true);
  });
});

describe('bedtime reminder setting', () => {
  test('asks permission only when a reminder is chosen, and survives a theme change', async () => {
    let requests = 0;
    const permissions = window as unknown as { Notification?: unknown };
    permissions.Notification = {
      permission: 'default',
      async requestPermission() {
        requests += 1;
        return 'denied';
      },
    };
    try {
      const workspace = await start();
      workspace.nav('goals').click();
      const space = workspace.one('goals-space');
      const reminder = field(space, 'Pre-bedtime coach reminder');
      reminder.value = '0';
      reminder.dispatch('change');
      expect(requests).toBe(0);
      reminder.value = '45';
      reminder.dispatch('change');
      await workspace.idle();
      expect(requests).toBe(1);
      expect(space.textContent).toContain('Your browser is blocking notifications');
      await submit(space);
      expect(personalProfile(workspace).reminderLeadMinutes).toBe(45);

      pick(workspace.one('top-bar'), 'theme', 'night');
      await workspace.idle();
      expect(personalProfile(workspace)).toMatchObject({
        nightModeOverride: 'night',
        reminderLeadMinutes: 45,
      });
    } finally {
      delete permissions.Notification;
    }
  });
});

describe('a saved reminder', () => {
  test('says so when this browser cannot deliver it', async () => {
    const workspace = await start({ profile: { reminderLeadMinutes: 30 } });
    workspace.nav('goals').click();

    expect(workspace.one('goals-space').textContent).toContain('can’t show notifications');
  });
});

describe('saved spaces', () => {
  test('open and close without a model call, keeping the draft and marking the place', async () => {
    const workspace = await start({ width: 1000 });
    const chat = workspace.one('chat');
    const draft = findAll(workspace.one('composer-form'), 'input')[0];
    type(draft, 'half a thought');
    workspace.sent.length = 0;

    for (const [destination, title] of [
      ['inbox', 'Morning Inbox'],
      ['history', 'Sleep History'],
      ['goals', 'Sleep Goals'],
    ]) {
      await press(workspace.root, workspace.nav(destination).textContent);
      expect(findAll(workspace.one('space-header'), 'h2')[0].textContent).toBe(title);
      expect(workspace.nav(destination).getAttribute('aria-current')).toBe('page');
      // Below the docked-pane width the space covers the conversation.
      expect(chat.inert).toBe(true);
      expect(workspace.one('space-back').textContent).toBe('← Back to chat');
    }
    workspace.one('space-back').click();
    expect(workspace.one('space-pane').hidden).toBe(true);
    expect(chat.inert).toBe(false);
    expect(draft.value).toBe('half a thought');
    expect(workspace.nav('chat').getAttribute('aria-current')).toBe('page');
    expect(workspace.writes()).toEqual([]);
  });

  test('sit beside the conversation on a wide screen', async () => {
    const workspace = await start();
    workspace.nav('history').click();
    expect(workspace.one('chat').inert).toBe(false);
    expect(workspace.one('space-back').textContent).toBe('Close ×');
    workspace.nav('chat').click();
    expect(workspace.one('space-pane').hidden).toBe(true);
  });

  test('parking from the inbox saves directly and offers a daytime discussion', async () => {
    const workspace = await start();
    workspace.nav('inbox').click();
    const inbox = workspace.one('inbox-space');
    await press(inbox, '+ Park an idea');
    const form = workspace.one('idea-form');
    const [title, firstStep] = inputs(form);
    type(title, idea.title);
    type(findAll(form, 'textarea')[0], idea.essence);
    type(firstStep, idea.morningNextStep);
    workspace.sent.length = 0;
    await submit(workspace.one('park-slot'));

    expect(workspace.writes()).toEqual(['/api/ideas']);
    expect(inbox.textContent).toContain('Saved for morning (1)');
    expect(findByClass(workspace.nav('inbox'), 'nav-meta')[0].textContent).toBe('1');

    await press(inbox, 'Discuss in chat');
    const draft = findAll(workspace.one('composer-form'), 'input')[0];
    expect(draft.value).toContain(idea.title);
    // Prefilled only: nothing reaches the coach until the user sends it.
    expect(workspace.writes()).toEqual(['/api/ideas']);
  });
});

describe('fast paths', () => {
  test('offers three shortcuts that suit the hour', async () => {
    const workspace = await start();
    expect(workspace.chips()).toEqual(['Log last night', 'Park an idea', 'Sleep research']);
    pick(workspace.one('top-bar'), 'theme', 'night');
    await workspace.idle();
    expect(workspace.chips()).toEqual(['Park an idea', 'Bedtime reading', 'Operation Lullaby']);
    workspace.sent.length = 0;
    workspace.chip('Operation Lullaby').click();
    expect(findAll(workspace.root, 'dialog').some((dialog) => dialog.open)).toBe(true);
    expect(workspace.writes()).toEqual([]);
  });

  test('a logged night morphs into a receipt and can be edited again', async () => {
    const workspace = await start();
    workspace.sent.length = 0;
    await press(workspace.root, 'Log last night');
    const widget = workspace.one('check-in-widget');
    expect(workspace.writes()).toEqual([]);
    type(textInput(widget, '24'), '8');
    pick(widget, 'quality', '4');
    pick(widget, 'cause', 'rested');
    await submit(widget);

    expect(workspace.writes()).toEqual(['/api/sleep']);
    expect(absent(workspace, 'check-in-widget')).toBe(true);
    const receipt = workspace.one('check-in-receipt');
    expect(workspace.one('receipt-score').textContent).toContain('50.00 → ');
    expect(findByClass(receipt, 'receipt-portrait')).toHaveLength(1);
    expect(receipt.textContent).toContain('Tonight: ');

    await press(receipt, 'Edit');
    expect(findButton(workspace.one('check-in-widget'), 'Update this night').disabled).toBe(false);
  });

  test('keeps one editor open, and forgets nothing when it is dismissed', async () => {
    const workspace = await start();
    await press(workspace.root, 'Log last night');
    type(textInput(workspace.one('check-in-widget'), '24'), '7');
    await press(workspace.one('composer-chips'), 'Park an idea');
    expect(findByClass(workspace.root, 'widget')).toHaveLength(1);
    await press(workspace.one('park-idea-widget'), 'Dismiss');
    expect(absent(workspace, 'widget')).toBe(true);
    await press(workspace.root, 'Log last night');
    expect(textInput(workspace.one('check-in-widget'), '24').value).toBe('7');
  });

  test('keeps a half-typed idea in sight as night falls', async () => {
    const workspace = await start();
    await press(workspace.one('composer-chips'), 'Park an idea');
    const [title] = inputs(workspace.one('park-idea-widget'));
    type(title, 'Lantern app');
    pick(workspace.one('top-bar'), 'theme', 'night');
    await workspace.idle();
    expect(workspace.one('park-idea-widget').hidden).toBe(false);
    expect(title.value).toBe('Lantern app');
  });

  test('a parked idea becomes a deposit slip that leads to the inbox', async () => {
    const workspace = await start();
    workspace.sent.length = 0;
    await press(workspace.one('composer-chips'), 'Park an idea');
    const widget = workspace.one('park-idea-widget');
    const [title, firstStep] = inputs(widget);
    type(title, idea.title);
    type(findAll(widget, 'textarea')[0], idea.essence);
    type(firstStep, idea.morningNextStep);
    await submit(widget);

    expect(workspace.writes()).toEqual(['/api/ideas']);
    const slip = workspace.one('deposit-slip');
    expect(slip.textContent).toContain('Ministry of Unnecessary Midnight Startups');
    expect(workspace.one('stamp').textContent).toBe('Saved to Morning Inbox');
    await press(slip, 'Open Morning Inbox');
    expect(findAll(workspace.one('space-header'), 'h2')[0].textContent).toBe('Morning Inbox');
  });

  test('research and reading are looked up directly and join the conversation', async () => {
    const workspace = await start();
    workspace.sent.length = 0;
    await press(workspace.one('composer-chips'), 'Sleep research');
    const research = workspace.one('research-widget');
    await press(research, 'Racing thoughts at bedtime');
    await submit(research);
    expect(workspace.one('research-card').textContent).toContain('Sleep research');
    expect(absent(workspace, 'research-widget')).toBe(true);

    await press(workspace.one('tools-menu-panel'), 'Bedtime reading');
    await submit(workspace.one('reading-widget'));
    expect(absent(workspace, 'reading-widget')).toBe(true);
    expect(findByClass(workspace.root, 'reading-card')).toHaveLength(1);
    expect(workspace.writes()).toEqual(['/api/research', '/api/bedtime-content']);
  });
});

describe('forms the coach offers', () => {
  test('arrive prefilled and change nothing until confirmed', async () => {
    const { openaiClient } = scriptedOpenAi(
      {
        status: 'completed',
        output: [
          call('present_sleep_checkin', {
            ...blankCheckIn,
            durationMinutes: '450',
            quality: '4',
            causeCategory: 'rested',
          }),
        ],
      },
      reply('Check these before saving.'),
    );
    const workspace = await start({ openaiClient });
    await workspace.say('I slept seven and a half hours and feel rested.');

    const widget = workspace.one('check-in-widget');
    expect(workspace.one('prefilled-badge').textContent).toBe('Filled from chat');
    expect(workspace.one('prefilled-badge').hidden).toBe(false);
    expect([textInput(widget, '24').value, textInput(widget, '59').value]).toEqual(['7', '30']);
    expect(findByClass(workspace.root, 'check-in-receipt')).toHaveLength(0);
    expect(workspace.writes()).toEqual(['/api/coach/message']);

    const score = () => findByClass(workspace.one('stable-sidebar'), 'score')[0].textContent;
    expect(score()).toBe('50.00 / 100');
    await submit(widget);
    expect(workspace.one('check-in-receipt').textContent).toContain('50.00 → ');
    expect(score()).not.toBe('50.00 / 100');
  });

  test('a goal arrives in the compact widget without touching the profile', async () => {
    const { openaiClient } = scriptedOpenAi(
      {
        status: 'completed',
        output: [call('present_goal_setup', { ...blankGoal, goalMinutes: '420' })],
      },
      reply('Here is your goal to review.'),
    );
    const workspace = await start({ openaiClient });
    await workspace.say('Make my goal seven hours.');
    const widget = workspace.one('goal-widget');
    expect(workspace.one('prefilled-badge').hidden).toBe(false);
    expect(textInput(widget, '24').value).toBe('7');
    expect(workspace.writes()).toEqual(['/api/coach/message']);
    await submit(widget);
    expect(workspace.one('goal-receipt').textContent).toContain('7h 0m');
  });
});

describe('acute crisis', () => {
  test('pins urgent support and withdraws everything casual', async () => {
    const workspace = await start({ profile: { nightModeOverride: 'night' } });
    await press(workspace.one('composer-chips'), 'Park an idea');
    workspace.chip('Operation Lullaby').click();
    const dialogs = () => findAll(workspace.root, 'dialog').filter((dialog) => dialog.open);
    expect(dialogs()).toHaveLength(1);
    dialogs()[0].close();
    workspace.chip('Operation Lullaby').click();

    await workspace.say('I want to kill myself tonight.');

    const notice = workspace.one('safety-notice');
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain('Urgent support');
    expect(dialogs()).toHaveLength(0);
    expect(workspace.one('composer-chips').hidden).toBe(true);
    expect(workspace.one('tools-menu').hidden).toBe(true);
    expect(absent(workspace, 'widget')).toBe(true);
    for (const casual of ['lullaby-offer', 'mare-cameo', 'deposit-slip', 'support-note']) {
      expect(findByClass(workspace.one('chat'), casual)).toHaveLength(0);
    }
    const avatar = findByClass(workspace.one('stable-sidebar'), 'avatar-card')[0];
    expect(findByClass(avatar, 'stage-tagline')[0].hidden).toBe(true);
    expect(findByClass(avatar, 'stablekeeper')).toHaveLength(0);
    expect(findByClass(workspace.root, 'progress-hairline')[0].hidden).toBe(true);

    workspace.nav('inbox').click();
    expect(findButton(workspace.one('inbox-space'), '+ Park an idea').parent?.hidden).toBe(true);
  });
});

describe('privacy and freshness', () => {
  test('asks for reset consent again every time the dialog opens', async () => {
    const workspace = await start();
    workspace.nav('privacy').click();
    await workspace.idle();
    const dialog = workspace.one('privacy-dialog');
    const consent = inputs(dialog).find((input) => input.getAttribute('type') === 'checkbox');
    if (!consent) {
      throw new Error('No consent checkbox');
    }
    const reset = () =>
      findAll(dialog, 'button').find((item) => item.textContent.startsWith('Reset'));
    consent.checked = true;
    consent.dispatch('change');
    expect(reset()?.disabled).toBe(false);
    dialog.close();
    workspace.nav('privacy').click();
    await workspace.idle();
    expect(consent.checked).toBe(false);
    expect(reset()?.disabled).toBe(true);
    // Opening it is a local action: nothing is written and no model is called.
    expect(workspace.writes()).toEqual([]);
  });

  test('a write for an outdated profile raises the banner, and refreshing clears it', async () => {
    const workspace = await start();
    // Erasing the data elsewhere starts a new revision of the profile.
    const dashboard = await (
      await workspace.app.fetch(new Request('http://stable.test/api/dashboard'))
    ).json();
    const erased = await workspace.writeElsewhere('POST', '/api/privacy/reset', {
      scope: 'local',
      confirm: true,
      profileId: dashboard.profile.id,
      profileRevision: dashboard.profileRevision,
    });
    expect(erased.ok).toBe(true);
    const banner = workspace.one('stale-banner');
    expect(banner.hidden).toBe(true);

    pick(workspace.one('top-bar'), 'theme', 'night');
    await workspace.idle();
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain('This page is out of date.');

    await press(banner, 'Refresh view');
    expect(workspace.one('stale-banner').hidden).toBe(true);
    // The erased profile has not been set up, so this is a first visit again.
    expect(findByClass(workspace.root, 'onboarding-gate')).toHaveLength(1);
  });
});

describe('sidebar', () => {
  test('is a modal drawer on a narrow screen and docks when there is room', async () => {
    const workspace = await start({ width: 390 });
    const shell = workspace.one('app-shell');
    const sidebar = workspace.one('stable-sidebar');
    const toggle = workspace.one('sidebar-toggle');
    const main = workspace.one('workspace');
    expect([shell.dataset.sidebar, sidebar.inert]).toEqual(['drawer', true]);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    toggle.click();
    expect([sidebar.inert, main.inert]).toEqual([false, true]);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(workspace.one('drawer-close') as never);

    fake(document.activeElement).dispatch('keydown', { key: 'Escape' });
    expect([sidebar.inert, main.inert]).toEqual([true, false]);
    expect(document.activeElement).toBe(toggle as never);

    toggle.click();
    workspace.one('sidebar-scrim').click();
    expect(sidebar.inert).toBe(true);

    setViewportWidth(1440);
    expect([shell.dataset.sidebar, sidebar.inert]).toEqual(['docked', false]);
    toggle.click();
    expect([sidebar.inert, shell.dataset.sidebarExpanded]).toEqual([true, 'false']);
  });

  test('the phone avatar pill opens a sheet and takes focus back', async () => {
    const workspace = await start({ width: 390 });
    const pill = workspace.one('avatar-pill');
    expect(findByClass(pill, 'pill-score')[0].textContent).toBe('50.00');
    pill.click();
    const sheet = workspace.one('avatar-sheet');
    expect(sheet.open).toBe(true);
    expect(findByClass(sheet, 'spectrum')).toHaveLength(1);
    findButton(sheet, 'Close').click();
    sheet.close();
    expect(document.activeElement).toBe(pill as never);
  });
});

describe('demo tour', () => {
  test('plays all eight beats in place and hands back the real data on exit', async () => {
    const workspace = await start({ openaiClient: fakeOpenAi('failure') });
    await press(workspace.one('top-bar'), 'Demo tour');
    const demo = workspace.one('demo-bar');
    const seen: Record<number, string[]> = {};
    const present = () =>
      ['deposit-slip', 'research-card', 'reading-card', 'lullaby-offer', 'mare-cameo'].filter(
        (name) => findByClass(workspace.one('chat'), name).length > 0,
      );

    for (let step = 1; step <= 8; step += 1) {
      expect(workspace.one('demo-launch').textContent).toBe(`Demo ${step}/8`);
      expect(workspace.one('space-pane').hidden).toBe(true);
      seen[step] = present();
      // Next stays in the first row, in the same place, on every beat.
      expect(demo.children[0].getAttribute('class')).toBe('demo-nav');
      if (step === 5) {
        await press(demo, 'Open Morning Inbox');
        expect(findAll(workspace.one('space-header'), 'h2')[0].textContent).toBe('Morning Inbox');
      }
      if (step === 7) {
        await press(demo, 'Jump to chat');
        expect(document.activeElement).toBe(workspace.one('mare-cameo') as never);
      }
      if (step < 8) {
        await press(findByClass(demo, 'demo-nav')[0], 'Next');
      }
    }

    expect(seen[4]).toContain('deposit-slip');
    expect(seen[6]).toContain('research-card');
    expect(seen[7]).toEqual(expect.arrayContaining(['research-card', 'mare-cameo']));
    expect(seen[8]).toEqual(expect.arrayContaining(['reading-card', 'lullaby-offer']));
    // The tour is scripted: no beat calls a live provider through the page.
    expect(workspace.writes().filter((path) => !path.startsWith('/api/demo'))).toEqual([]);

    await press(demo, 'Exit demo');
    expect(workspace.one('demo-launch').textContent).toBe('Demo tour');
    expect(present()).toEqual([]);
    expect(workspace.one('stable-sidebar').textContent).toContain('Sam’s avatar');
    expect(findByClass(workspace.one('chat'), 'chat-turn')).toHaveLength(1);
  });
});

describe('M5 delivery and safety regressions', () => {
  test('a late demo preference save never overwrites the personal profile after exit', async () => {
    const workspace = await start({
      profile: {
        displayName: 'Sam',
        timezone: 'Asia/Tokyo',
        goalMinutes: 420,
      },
    });
    await press(workspace.one('top-bar'), 'Demo tour');

    let releasePut: (() => void) | null = null;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (init?.method === 'PUT' && url.includes('/api/profile') && !releasePut) {
        const response = await realFetch(input, init);
        await new Promise<void>((resolve) => {
          releasePut = resolve;
        });
        return response;
      }
      return realFetch(input, init);
    }) as typeof fetch;

    try {
      pick(workspace.one('top-bar'), 'theme', 'night');
      await workspace.idle();

      await press(workspace.one('demo-bar'), 'Exit demo');
      if (releasePut) {
        (releasePut as () => void)();
      }
      await workspace.idle();

      pick(workspace.one('top-bar'), 'theme', 'auto');
      await workspace.idle();

      const saved = workspace.app.db.getOrCreateProfile('local');
      expect(saved.displayName).toBe('Sam');
      expect(saved.timezone).toBe('Asia/Tokyo');
      expect(saved.goalMinutes).toBe(420);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('acute crisis dismisses a covering phone space, hides mascot/demo/offline hint, and crisis 409 avoids stale banner', async () => {
    const workspace = await start({
      width: 390,
      openaiClient: fakeOpenAi('unconfigured'),
    });

    // Open Sleep History on phone (covers chat).
    workspace.one('sidebar-toggle').click();
    await press(workspace.one('stable-sidebar'), 'Sleep History');
    expect(workspace.one('space-pane').hidden).toBe(false);

    // Return to chat and trigger acute crisis with offline fallback.
    await press(workspace.one('space-header'), '← Back to chat');
    type(
      inputs(workspace.one('composer-form'))[0],
      'I feel unsafe and might hurt myself right now.',
    );
    await submit(workspace.one('chat-dock'));

    expect(workspace.one('safety-notice').textContent).toContain('emergency services');
    expect(workspace.one('avatar-pill').hidden).toBe(true);
    expect(workspace.one('demo-launch').hidden).toBe(true);
    expect(workspace.one('offline-hint').hidden).toBe(true);

    // Server-side 409 during crisis returns crisis_active, not profile_changed.
    const lullabyRes = await workspace.app.fetch(
      new Request('http://local/api/lullaby', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-RCPP-Profile-Id': 'local',
          'X-RCPP-Profile-Revision': '0',
        },
        body: JSON.stringify({ includeAudio: false }),
      }),
    );
    expect(lullabyRes.status).toBe(409);
    const body = (await lullabyRes.json()) as { error: { code: string } };
    expect(body.error.code).toBe('crisis_active');
    expect(workspace.one('stale-banner').hidden).toBe(true);
  });

  test('refreshing after an external deletion detaches an orphaned check-in receipt', async () => {
    const workspace = await start();
    await press(workspace.one('composer-chips'), 'Log last night');
    const widget = workspace.one('widget');
    type(textInput(widget, '24'), '8');
    type(textInput(widget, '59'), '0');
    pick(widget, 'quality', '5');
    pick(widget, 'cause', 'rested');
    await submit(widget);
    expect(findByClass(workspace.one('chat'), 'check-in-receipt')).toHaveLength(1);

    // Delete from DB externally and trigger a visibility refresh.
    const savedDate = workspace.app.db.getSleepHistory('local').reports[0].localDate;
    workspace.app.db.deleteSleepReport(savedDate, 'local');
    workspace.root.dispatch('visibilitychange');
    await workspace.idle();
    expect(findByClass(workspace.one('chat'), 'check-in-receipt')).toHaveLength(0);
  });
});
