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

describe('first visit', () => {
  test('greets in the conversation, with both centaurs and a route to the goal widget', async () => {
    const workspace = await start({ profile: null });
    const welcome = workspace.one('welcome');
    expect(welcome.textContent).toContain('Sleep decides which half of you is horse.');
    expect(findByClass(welcome, 'comparison-portrait')).toHaveLength(2);
    expect(absent(workspace, 'widget')).toBe(true);

    await press(welcome, 'Set my sleep goal');
    const widget = workspace.one('goal-widget');
    expect(workspace.one('prefilled-badge').hidden).toBe(true);
    await submit(widget);

    expect(workspace.one('goal-receipt').textContent).toContain('Sleep goal saved · ');
    expect(absent(workspace, 'goal-widget')).toBe(true);
    // Saving onboards the profile, so the welcome makes way for the receipt.
    expect(absent(workspace, 'welcome')).toBe(true);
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
    expect(inbox.textContent).toContain('Waiting for daylight (1)');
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
    await press(research, 'racing thoughts at bedtime');
    await submit(research);
    expect(workspace.one('research-card').textContent).toContain('Field notes');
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
    expect(workspace.one('prefilled-badge').textContent).toBe('Prefilled from what you said');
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
    expect(findByClass(workspace.root, 'welcome')).toHaveLength(1);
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
        await press(demo, 'See it below');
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
    expect(workspace.one('stable-sidebar').textContent).toContain("Sam's stall");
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
