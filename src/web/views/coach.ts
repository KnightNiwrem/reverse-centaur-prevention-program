import type {
  CoachMessageResult,
  CoachSourceMode,
  CoachTurn,
  DashboardState,
  ProviderConnectionMode,
} from '../../domain/types.ts';
import { api, createClientRequestIds } from '../api.ts';
import { allowsMareCameo } from '../display-rules.ts';
import { button, el, runOnce, statusLine } from '../dom.ts';
import type { View, ViewModel } from '../view.ts';
import { mareCameoCard } from './mare-cameo.ts';

export const COACH_SCENARIOS = {
  day: [
    'Review my Morning Inbox',
    "Plan tonight's wind-down",
    'How to handle recurring insomnia',
    'Rough night — not by choice',
  ],
  night: [
    'My coding agent is still working',
    'I just had a 2 a.m. startup idea',
    "Can't switch my brain off",
    'Rough night — not by choice',
  ],
};

const PLACEHOLDERS = {
  day: 'Ask about sleep, habits, or your Morning Inbox',
  night: 'What is keeping you up?',
};

/** Shown when a reply or connector does not name its model. */
const DEFAULT_OPENAI_MODEL = 'gpt-6.1-terra';

/** The card stays a short exchange, never a chat wall. */
const VISIBLE_TURNS = 3;

interface CoachDependencies {
  onReply(result: CoachMessageResult): Promise<void>;
  openLullaby(): void;
}

export interface CoachView extends View {
  /** Shows what came with a reply: its notice, its suggested action and any attached reading. */
  showReply(result: CoachMessageResult): void;
}

/** Says who wrote the latest reply, or, before there is one, who would write the next. */
function provenance(
  latest: CoachTurn | undefined,
  { demoActive, connectors }: DashboardState,
): { label: string; mode: CoachSourceMode | ProviderConnectionMode } {
  if (!latest) {
    if (demoActive) {
      return { label: 'Scripted Demo', mode: 'demo_scripted' };
    }
    const { configured, model, mode } = connectors.llm;
    return configured
      ? { label: `OpenAI Ready · ${model ?? DEFAULT_OPENAI_MODEL}`, mode }
      : { label: 'OpenAI Unavailable', mode: 'unavailable' };
  }
  switch (latest.sourceMode) {
    case 'sprites_gateway':
    case 'direct_api':
      return latest.providerModel
        ? { label: `OpenAI · ${latest.providerModel}`, mode: latest.sourceMode }
        : { label: 'Earlier reply (provider unrecorded)', mode: 'unavailable' };
    case 'demo_scripted':
      return { label: 'Scripted Demo', mode: 'demo_scripted' };
    case 'deterministic_safety':
      return { label: 'Safety Guidance (Offline)', mode: 'deterministic_safety' };
    case 'legacy_unrecorded':
      return { label: 'Earlier reply (provider unrecorded)', mode: 'unavailable' };
    default:
      return { label: 'Earlier reply (provider unrecorded)', mode: 'unavailable' };
  }
}

/** Urgent guidance that came with a reply, kept apart from the conversation so it stands out. */
function safetyAlert({ safetyNotice, providerError }: CoachMessageResult): HTMLElement | null {
  if (!safetyNotice && !providerError) {
    return null;
  }
  return el(
    'div',
    { class: 'safety-notice', role: 'alert' },
    safetyNotice && el('p', {}, safetyNotice),
    providerError && el('p', { class: 'hint' }, providerError),
  );
}

export function createCoachView(dependencies: CoachDependencies): CoachView {
  const heading = el('h2', {}, 'Stablekeeper coach');
  const sourceBadge = el('span', { class: 'badge coach-source' });
  const turnList = el('ol', { class: 'coach-turns', 'aria-live': 'polite' });
  const input = el('input', {
    type: 'text',
    maxlength: 500,
    autocomplete: 'off',
    'aria-label': 'Message the stablekeeper',
  });
  const send = el('button', { type: 'submit', class: 'button button-primary' }, 'Send');
  const form = el('form', { novalidate: true, class: 'coach-form' }, input, send);
  const status = statusLine();
  const scenarioChips = el('div', { class: 'chip-group coach-scenarios' });
  const requestIds = createClientRequestIds();

  let model: ViewModel | null = null;
  let latestReply: CoachMessageResult | null = null;
  let dismissedCameoTurnId: string | null = null;
  /** What the list was last built from, so unrelated renders are not announced again. */
  let renderedState: string | null = null;
  let renderedPeriod: keyof typeof COACH_SCENARIOS | null = null;

  function sendMessage(message: string): void {
    // The send button is the single in-flight guard for typed messages and scenario chips alike.
    void runOnce(send, status, async () => {
      status.show('The stablekeeper is thinking, briefly…');
      const nightMode = model?.nightMode ?? false;
      const result = await api.sendCoachMessage({
        message,
        mode: nightMode ? 'wind_down' : 'auto',
        nightMode,
        clientRequestId: requestIds.idFor(message),
      });
      requestIds.rotate();
      if (input.value.trim() === message) {
        input.value = '';
      }
      status.clear();
      showReply(result);
      await dependencies.onReply(result);
    });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message) {
      status.show('Write a few words first, or pick a scenario.', 'error');
      return;
    }
    sendMessage(message);
  });

  function extras(turn: CoachTurn, cameoAllowed: boolean, offerLullaby: boolean): HTMLElement[] {
    const elements: HTMLElement[] = [];
    if (turn.cameo && cameoAllowed) {
      elements.push(
        mareCameoCard(turn.cameo, () => {
          dismissedCameoTurnId = turn.id;
          renderTurns();
        }),
      );
    }
    const safety = latestReply?.turn.id === turn.id ? safetyAlert(latestReply) : null;
    if (safety) {
      elements.push(safety);
    }
    // A sleep specialist is the wrong referral when someone is in immediate danger.
    if (turn.recommendProfessionalSupport && turn.distressLevel !== 'acute_crisis') {
      elements.push(
        el(
          'p',
          { class: 'support-note' },
          'This sounds worth real support. A doctor or sleep specialist can help, and you do not have to carry it alone.',
        ),
      );
    }
    if (offerLullaby) {
      elements.push(
        button('Authorize Operation Lullaby', () => dependencies.openLullaby(), {
          class: 'button button-primary',
        }),
      );
    }
    return elements;
  }

  function turnEntry(turn: CoachTurn, attached: HTMLElement[]): HTMLElement {
    return el(
      'li',
      { class: 'coach-turn', 'data-role': turn.role, 'data-distress': turn.distressLevel },
      el('p', { class: 'eyebrow' }, turn.role === 'user' ? 'You' : 'Stablekeeper'),
      el('p', { class: 'coach-content' }, turn.content),
      turn.role === 'assistant' &&
        turn.capturedIdeaId !== null &&
        el('p', {}, el('span', { class: 'badge badge-saved' }, '✓ Saved to Morning Inbox')),
      ...attached,
    );
  }

  function renderTurns(): void {
    if (!model) {
      return;
    }
    const { coachHistory, profile } = model.dashboard;
    const turns = coachHistory.slice(-VISIBLE_TURNS);
    // Cameos, referrals and offers belong to the newest reply only, so none is ever repeated.
    const latest = turns.findLast((turn) => turn.role === 'assistant');
    const acuteCrisis = latest?.distressLevel === 'acute_crisis';
    const cameoAllowed =
      latest !== undefined &&
      !acuteCrisis &&
      latest.id !== dismissedCameoTurnId &&
      allowsMareCameo({
        distressed: model.distressed || latest.tone === 'compassionate',
        playfulMode: profile.playfulMode,
        quietClosure: model.quietClosure,
      });
    const offerLullaby =
      latest !== undefined &&
      model.nightMode &&
      !acuteCrisis &&
      (latest.offerLullaby ||
        (latestReply?.turn.id === latest.id &&
          latestReply.suggestedAction === 'operation_lullaby'));

    const { label, mode } = provenance(latest, model.dashboard);
    sourceBadge.textContent = label;
    sourceBadge.dataset.mode = mode;

    const state = JSON.stringify([
      turns.map((turn) => turn.id),
      model.nightMode,
      cameoAllowed,
      offerLullaby,
      latestReply?.turn.id,
    ]);
    if (state === renderedState) {
      return;
    }
    renderedState = state;
    const emptyPrompt = model.nightMode
      ? 'Tell the stablekeeper what is in the way of bed.'
      : 'Ask about last night, your Morning Inbox, or tonight’s wind-down.';
    turnList.replaceChildren(
      ...(turns.length > 0
        ? turns.map((turn) =>
            turnEntry(turn, turn === latest ? extras(turn, cameoAllowed, offerLullaby) : []),
          )
        : [el('li', { class: 'empty' }, emptyPrompt)]),
    );
  }

  function showReply(result: CoachMessageResult): void {
    latestReply = result;
    if (result.fallbackNotice) {
      status.show(result.fallbackNotice);
    } else if (result.research || result.bedtimeContent) {
      status.show('There is something to read under “Research & bedtime companion”.');
    }
    renderTurns();
  }

  function renderScenarios(period: keyof typeof COACH_SCENARIOS): void {
    if (period === renderedPeriod) {
      return;
    }
    renderedPeriod = period;
    input.setAttribute('placeholder', PLACEHOLDERS[period]);
    scenarioChips.replaceChildren(
      ...COACH_SCENARIOS[period].map((scenario) =>
        button(scenario, () => sendMessage(scenario), { class: 'chip-button' }),
      ),
    );
  }

  const element = el(
    'section',
    { class: 'card coach-card' },
    el('div', { class: 'card-heading' }, heading, sourceBadge),
    turnList,
    scenarioChips,
    form,
    status.element,
  );

  return {
    element,
    render(next) {
      model = next;
      heading.textContent = next.nightMode ? 'Stablekeeper wind-down coach' : 'Stablekeeper coach';
      renderScenarios(next.nightMode ? 'night' : 'day');
      renderTurns();
    },
    showReply,
  };
}
