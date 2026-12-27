import type { CoachMessageResult, CoachTurn } from '../../domain/types.ts';
import { api, createClientRequestIds } from '../api.ts';
import { allowsMareCameo } from '../display-rules.ts';
import { button, el, runOnce, statusLine } from '../dom.ts';
import type { View, ViewModel } from '../view.ts';
import { mareCameoCard } from './mare-cameo.ts';

export const COACH_SCENARIOS = [
  'My coding agent is still working',
  'I just had a 2 a.m. startup idea',
  "Can't switch my brain off",
  'Rough night — not by choice',
];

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

export function createCoachView(dependencies: CoachDependencies): CoachView {
  const heading = el('h2', {}, 'Stablekeeper coach');
  const sourceBadge = el('span', { class: 'badge coach-source' });
  const turnList = el('ol', { class: 'coach-turns', 'aria-live': 'polite' });
  const input = el('input', {
    type: 'text',
    maxlength: 500,
    autocomplete: 'off',
    'aria-label': 'Message the stablekeeper',
    placeholder: 'What is keeping you up?',
  });
  const send = el('button', { type: 'submit', class: 'button button-primary' }, 'Send');
  const form = el('form', { novalidate: true, class: 'coach-form' }, input, send);
  const status = statusLine();
  const requestIds = createClientRequestIds();

  let model: ViewModel | null = null;
  let latestReply: CoachMessageResult | null = null;
  let dismissedCameoTurnId: string | null = null;
  /** What the list was last built from, so unrelated renders are not announced again. */
  let renderedState: string | null = null;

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
    if (turn.recommendProfessionalSupport) {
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
      { class: 'coach-turn', 'data-role': turn.role },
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
    const { coachHistory, connectors, profile } = model.dashboard;
    const turns = coachHistory.slice(-VISIBLE_TURNS);
    // Cameos, referrals and offers belong to the newest reply only, so none is ever repeated.
    const latest = turns.findLast((turn) => turn.role === 'assistant');
    const cameoAllowed =
      latest !== undefined &&
      latest.id !== dismissedCameoTurnId &&
      allowsMareCameo({
        distressed: model.distressed || latest.tone === 'compassionate',
        playfulMode: profile.playfulMode,
        quietClosure: model.quietClosure,
      });
    const offerLullaby =
      latest !== undefined &&
      (latest.offerLullaby ||
        (latestReply?.turn.id === latest.id &&
          latestReply.suggestedAction === 'operation_lullaby'));

    const isLive = latest ? latest.sourceMode !== 'fallback_offline' : connectors.llm.configured;
    sourceBadge.textContent = isLive
      ? connectors.llm.detail.includes('gpt-6.1-terra')
        ? 'Live Coach · GPT-6.1 Terra'
        : 'Live AI Coach'
      : 'Local Stablekeeper';
    sourceBadge.dataset.mode = isLive ? 'direct_api' : 'fallback_offline';

    const state = JSON.stringify([turns.map((turn) => turn.id), cameoAllowed, offerLullaby]);
    if (state === renderedState) {
      return;
    }
    renderedState = state;
    turnList.replaceChildren(
      ...(turns.length > 0
        ? turns.map((turn) =>
            turnEntry(turn, turn === latest ? extras(turn, cameoAllowed, offerLullaby) : []),
          )
        : [el('li', { class: 'empty' }, 'Tell the stablekeeper what is in the way of bed.')]),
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

  const element = el(
    'section',
    { class: 'card coach-card' },
    el('div', { class: 'card-heading' }, heading, sourceBadge),
    turnList,
    el(
      'div',
      { class: 'chip-group coach-scenarios' },
      ...COACH_SCENARIOS.map((scenario) =>
        button(scenario, () => sendMessage(scenario), { class: 'chip-button' }),
      ),
    ),
    form,
    status.element,
  );

  return {
    element,
    render(next) {
      model = next;
      heading.textContent = next.nightMode ? 'Stablekeeper wind-down coach' : 'Stablekeeper coach';
      renderTurns();
    },
    showReply,
  };
}
