import type {
  DashboardState,
  DemoBeatInfo,
  DemoStepNumber,
  DemoStepResponse,
} from '../../domain/types.ts';
import { ApiError, api } from '../api.ts';
import { isAcuteCrisis } from '../display-rules.ts';
import { button, el, statusLine } from '../dom.ts';
import type { View, ViewModel } from '../view.ts';
import { centaurComparisonFigures } from './centaur-comparison.ts';
import { icon } from './icons.ts';

const DEMO_STEPS: readonly DemoStepNumber[] = [1, 2, 3, 4, 5, 6, 7, 8];

interface DemoBarDependencies {
  /** Puts a freshly loaded demo beat on the page. */
  onStep(response: DemoStepResponse): Promise<void>;
  onExit(dashboard: DashboardState): Promise<void>;
  openLullaby(): void;
  /** Brings what the current beat is about into view. */
  showHighlight(): void;
}

export interface DemoBar extends View {
  goToStep(step: DemoStepNumber): Promise<void>;
  /** Loads the first beat from a screen without the tour panel, leaving failures to the caller. */
  start(): Promise<void>;
  /** Moves focus to the tour's heading. */
  focus(): void;
}

/** The beat whose point is in a saved space rather than in the conversation. */
const INBOX_STEP: DemoStepNumber = 5;

/** The labelled 8-step showcase. It only ever drives the server's separate demo profile. */
export function createDemoBar(dependencies: DemoBarDependencies): DemoBar {
  const heading = el('h2', { class: 'demo-title', tabindex: -1 });
  const caption = el('p', { class: 'demo-caption' });
  const scenario = el('p', { class: 'hint' });
  const comparison = el('div', { class: 'comparison', hidden: true });
  const offers = el('div', { class: 'actions' });
  const status = statusLine();

  let model: ViewModel | null = null;
  let latest: DemoStepResponse | null = null;
  let loading = false;
  let failed = false;

  const stepPills = DEMO_STEPS.map((step) =>
    button(String(step), () => goToStep(step), {
      class: 'button step-pill',
      'aria-label': `Demo step ${step}`,
    }),
  );
  const previous = button('Prev', () => goToNeighbor(-1));
  const next = button('Next', () => goToNeighbor(1), { class: 'button button-primary' });
  const exit = button(
    'Exit demo',
    () => {
      void run(async () => {
        const { dashboard } = await api.exitDemo();
        latest = null;
        await dependencies.onExit(dashboard);
      });
    },
    { class: 'button button-quiet' },
  );
  const dismiss = button(
    'Close',
    () => {
      failed = false;
      status.clear();
      update();
    },
    { class: 'button button-quiet' },
  );

  // Navigation comes first, so Next keeps its place however long the beat below is.
  const element = el(
    'section',
    { class: 'demo-bar', 'aria-label': 'Interactive demo tour', hidden: true },
    el(
      'div',
      { class: 'demo-nav' },
      el('p', { class: 'demo-badge' }, icon('demo'), 'Simulated Demo Data'),
      el('div', { class: 'demo-controls' }, previous, next, exit, dismiss),
    ),
    el(
      'div',
      { class: 'demo-progress' },
      heading,
      el('div', { class: 'step-pills' }, ...stepPills),
    ),
    caption,
    scenario,
    offers,
    comparison,
    status.element,
  );

  async function run(action: () => Promise<void>): Promise<void> {
    if (loading) {
      return;
    }
    loading = true;
    failed = false;
    status.show('Loading step…');
    // Controls stay enabled while loading, so that keyboard focus is not thrown to the page.
    element.setAttribute('aria-busy', 'true');
    const focused = document.activeElement;
    try {
      await action();
      status.clear();
    } catch (error) {
      if (!(error instanceof ApiError)) {
        throw error;
      }
      failed = true;
      status.show(error.message, 'error');
    } finally {
      loading = false;
      element.removeAttribute('aria-busy');
      update();
      // Prev and Next switch off at the ends of the tour; keep focus inside the panel.
      if (focused instanceof HTMLButtonElement && focused.disabled) {
        heading.focus({ preventScroll: true });
      }
    }
  }

  async function load(step: DemoStepNumber): Promise<void> {
    const response = await api.showDemoStep(step);
    latest = response;
    await dependencies.onStep(response);
  }

  function goToStep(step: DemoStepNumber): Promise<void> {
    return run(() => load(step));
  }

  function goToNeighbor(offset: -1 | 1): void {
    const current = model?.dashboard.demoStep;
    const target = DEMO_STEPS.find((step) => step === (current ?? 0) + offset);
    if (target) {
      goToStep(target);
    }
  }

  function showComparison(visible: boolean): void {
    if (!visible) {
      comparison.replaceChildren();
    } else if (comparison.hidden) {
      comparison.replaceChildren(...centaurComparisonFigures());
    }
    comparison.hidden = !visible;
  }

  function beatOffers(beat: DemoBeatInfo, step: DemoStepNumber): HTMLElement[] {
    const elements: HTMLElement[] = [];
    const acuteCrisis = isAcuteCrisis(model?.dashboard.coachHistory ?? []);
    if (beat.triggerLullabyOffer && !acuteCrisis && model?.nightMode) {
      elements.push(
        button('Start Operation Lullaby', () => dependencies.openLullaby(), {
          class: 'button button-primary',
        }),
      );
    }
    if (
      !acuteCrisis &&
      latest?.beat.step === step &&
      (latest.coachResult || latest.researchResult || latest.bedtimeResult)
    ) {
      elements.push(
        button(step === INBOX_STEP ? 'Open Morning Inbox' : 'Jump to chat', () =>
          dependencies.showHighlight(),
        ),
      );
    }
    return elements;
  }

  function update(): void {
    const active = model?.dashboard.demoActive ?? false;
    const step = active ? (model?.dashboard.demoStep ?? null) : null;
    const beat = latest && latest.beat.step === step ? latest.beat : null;
    const acuteCrisis = isAcuteCrisis(model?.dashboard.coachHistory ?? []);
    element.hidden = !active && element.getAttribute('aria-busy') === null && !failed;
    heading.textContent = step
      ? acuteCrisis
        ? `Step ${step} / ${DEMO_STEPS.length}`
        : [`Step ${step} / ${DEMO_STEPS.length}`, beat?.title].filter(Boolean).join(' · ')
      : 'Demo tour';
    caption.textContent = acuteCrisis ? '' : (beat?.caption ?? '');
    // The beat's own title says the same; the server's label stands in when there is no beat.
    scenario.textContent = acuteCrisis
      ? ''
      : (!beat && active && model?.dashboard.demoScenarioLabel) || '';
    showComparison(!acuteCrisis && (beat?.showComparison ?? false));
    // After a reload the server still knows the step, but not its caption.
    offers.replaceChildren(
      ...(acuteCrisis
        ? []
        : beat && step
          ? beatOffers(beat, step)
          : step
            ? [button('Replay this step', () => goToStep(step))]
            : []),
    );
    for (const [index, pill] of stepPills.entries()) {
      if (DEMO_STEPS[index] === step) {
        pill.setAttribute('aria-current', 'step');
      } else {
        pill.removeAttribute('aria-current');
      }
    }
    previous.disabled = step === null || step === DEMO_STEPS[0];
    next.disabled = step === DEMO_STEPS.at(-1);
    exit.hidden = !active;
    dismiss.hidden = active || loading;
  }

  return {
    element,
    render(nextModel) {
      model = nextModel;
      update();
    },
    goToStep,
    start: () => load(DEMO_STEPS[0]),
    focus() {
      heading.focus({ preventScroll: true });
    },
  };
}
