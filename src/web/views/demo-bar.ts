import type {
  AvatarStage,
  DashboardState,
  DemoBeatInfo,
  DemoStepNumber,
  DemoStepResponse,
} from '../../domain/types.ts';
import { ApiError, api } from '../api.ts';
import { renderAvatarSvg } from '../avatars.ts';
import { isAcuteCrisis } from '../display-rules.ts';
import { button, el, setTrustedSvg, statusLine } from '../dom.ts';
import type { View, ViewModel } from '../view.ts';

const DEMO_STEPS: readonly DemoStepNumber[] = [1, 2, 3, 4, 5, 6, 7, 8];

const COMPARISON: ReadonlyArray<{ stage: AvatarStage; title: string; punchline: string }> = [
  {
    stage: 'reverse_centaur',
    title: '3 a.m. AI-Supervised Dev (Reverse Centaur)',
    punchline: 'Reports to the agents. Has not blinked since the second refactor.',
  },
  {
    stage: 'true_centaur',
    title: 'Well-Rested Dev (True Centaur)',
    punchline: 'Holds the reins. The little robot is the one napping.',
  },
];

interface DemoBarDependencies {
  /** Puts a freshly loaded demo beat on the page. */
  onStep(response: DemoStepResponse): Promise<void>;
  onExit(dashboard: DashboardState): Promise<void>;
  openLullaby(): void;
  /** Brings the card holding this beat's coach reply or reading into view. */
  showHighlight(): void;
}

export interface DemoBar extends View {
  goToStep(step: DemoStepNumber): void;
}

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
  const exit = button('Exit demo', () => {
    void run(async () => {
      const { dashboard } = await api.exitDemo();
      latest = null;
      await dependencies.onExit(dashboard);
    });
  });
  const dismiss = button(
    'Close',
    () => {
      failed = false;
      status.clear();
      update();
    },
    { class: 'button button-quiet' },
  );

  const controls = el(
    'div',
    { class: 'demo-controls' },
    previous,
    el('div', { class: 'step-pills' }, ...stepPills),
    next,
    exit,
    dismiss,
  );
  const element = el(
    'section',
    { class: 'demo-bar', 'aria-label': 'Simulated demo showcase', hidden: true },
    el('p', { class: 'demo-badge' }, 'Simulated Demo Data'),
    heading,
    caption,
    scenario,
    comparison,
    offers,
    controls,
    status.element,
  );

  async function run(action: () => Promise<void>): Promise<void> {
    if (loading) {
      return;
    }
    loading = true;
    failed = false;
    status.show('Setting the scene…');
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

  function goToStep(step: DemoStepNumber): void {
    void run(async () => {
      const response = await api.showDemoStep(step);
      latest = response;
      await dependencies.onStep(response);
    });
  }

  function goToNeighbor(offset: -1 | 1): void {
    const current = model?.dashboard.demoStep;
    const target = DEMO_STEPS.find((step) => step === (current ?? 0) + offset);
    if (target) {
      goToStep(target);
    }
  }

  function showComparison(visible: boolean): void {
    // Removed rather than hidden: hidden SVG definitions would break avatars that share their ids.
    if (!visible) {
      comparison.replaceChildren();
    } else if (comparison.hidden) {
      comparison.replaceChildren(
        ...COMPARISON.map(({ stage, title, punchline }) => {
          const portrait = el('div', { class: 'comparison-portrait' });
          setTrustedSvg(
            portrait,
            renderAvatarSvg(stage, {
              nightMode: model?.nightMode ?? false,
              festiveSweater: false,
            }),
          );
          return el(
            'figure',
            {},
            portrait,
            el('figcaption', {}, el('strong', {}, title), el('span', {}, punchline)),
          );
        }),
      );
    }
    comparison.hidden = !visible;
  }

  function beatOffers(beat: DemoBeatInfo, step: DemoStepNumber): HTMLElement[] {
    const elements: HTMLElement[] = [];
    const acuteCrisis = isAcuteCrisis(model?.dashboard.coachHistory ?? []);
    if (beat.triggerLullabyOffer && !acuteCrisis) {
      elements.push(
        button('Authorize Operation Lullaby', () => dependencies.openLullaby(), {
          class: 'button button-primary',
        }),
      );
    }
    if (
      latest?.beat.step === step &&
      (latest.coachResult || latest.researchResult || latest.bedtimeResult)
    ) {
      elements.push(
        button('See it below', () => dependencies.showHighlight(), {
          class: 'button button-quiet',
        }),
      );
    }
    return elements;
  }

  function update(): void {
    const active = model?.dashboard.demoActive ?? false;
    const step = active ? (model?.dashboard.demoStep ?? null) : null;
    const beat = latest && latest.beat.step === step ? latest.beat : null;
    element.hidden = !active && element.getAttribute('aria-busy') === null && !failed;
    heading.textContent = step
      ? [`Step ${step} / ${DEMO_STEPS.length}`, beat?.title].filter(Boolean).join(' · ')
      : 'Demo tour';
    caption.textContent = beat?.caption ?? '';
    // The beat's own title says the same; the server's label stands in when there is no beat.
    scenario.textContent = (!beat && active && model?.dashboard.demoScenarioLabel) || '';
    showComparison(beat?.showComparison ?? false);
    // After a reload the server still knows the step, but not its caption.
    offers.replaceChildren(
      ...(beat && step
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
  };
}
