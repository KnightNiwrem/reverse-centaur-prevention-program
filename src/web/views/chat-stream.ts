import type { CoachMessageResult, CoachTurn, MareCameo } from '../../domain/types.ts';
import { SAFETY_NOTICE } from '../../domain/safety.ts';
import { allowsMareCameo } from '../display-rules.ts';
import { button, el, reconcileChildren, revealAndFocus, scrollToElement } from '../dom.ts';
import type { View, ViewModel } from '../view.ts';
import { createDepositSlip, type DepositSlip } from './artifacts/deposit-slip.ts';
import { lullabyOfferCard } from './artifacts/lullaby-offer.ts';
import { mareCameoCard } from './artifacts/mare-cameo.ts';
import { centaurComparisonFigures } from './centaur-comparison.ts';
import type { InlineWidget } from './widgets/widget-frame.ts';

/** How much of the conversation stays on screen: less at night, and only the exchange in a crisis. */
const VISIBLE_TURNS = { day: 12, night: 6, crisis: 2 };

interface ChatStreamActions {
  openLullaby(): void;
  openInbox(trigger: HTMLElement): void;
  openGoalSetup(): void;
  startDemoTour(): void;
}

/** A card that this visit added to the conversation, such as a receipt or a search result. */
export interface Attachment {
  element: HTMLElement;
  render?(model: ViewModel): void;
  /** A Chief Safety Mare memo that arrived with the card, and where it goes inside it. */
  cameo?: { memo: MareCameo; slot: HTMLElement };
}

export interface ChatStream extends View {
  /** Urgent guidance, pinned above the conversation so that it cannot scroll away. */
  safetySlot: HTMLElement;
  /** Remembers what only the reply itself carries: its safety notice and suggested action. */
  addReply(result: CoachMessageResult): void;
  /**
   * Places a card after the given turn, or after the newest one. A card with the same key is
   * replaced, so that a night or a goal only ever has one receipt.
   */
  attach(key: string, card: Attachment, afterTurnId?: string | null): void;
  detach(key: string): void;
  showWidget(widget: InlineWidget): void;
  /** Takes the editor off the page; with an argument, only if that is the one shown. */
  closeWidget(only?: InlineWidget): void;
  /** Scrolls to the newest reply, and whatever it offers, and focuses it. */
  revealLatestReply(): void;
  /** Scrolls to the Chief Safety Mare, or to the newest reply when she is not on screen. */
  revealCameo(): void;
}

interface TurnEntry {
  element: HTMLElement;
  artifacts: HTMLElement;
  slip?: DepositSlip;
  cameo?: HTMLElement;
  referral?: HTMLElement;
  offer?: HTMLElement;
}

/** What the newest reply may still offer; older replies never repeat theirs. */
interface LatestExtras {
  cameo: boolean;
  referral: boolean;
  lullaby: boolean;
}

function speakerLabel({ role, distressLevel }: CoachTurn): string {
  if (role === 'user') {
    return 'You';
  }
  return distressLevel === 'acute_crisis' ? 'Urgent support' : 'Stablekeeper';
}

export function createChatStream(actions: ChatStreamActions): ChatStream {
  // Outside the polite list, so the alert is announced once and never re-read with the turns.
  const safetySlot = el('div', { class: 'safety-slot' });
  const list = el('ol', {
    class: 'chat-turns',
    'aria-live': 'polite',
    'aria-relevant': 'additions',
  });
  const widgetSlot = el('div', { class: 'widget-slot' });
  const element = el('div', { class: 'chat-stream' }, list, widgetSlot);

  const turnEntries = new Map<string, TurnEntry>();
  const attachments = new Map<
    string,
    { card: Attachment; item: HTMLElement; afterTurnId: string | null }
  >();
  const dismissedCameos = new Set<string>();
  const attachmentCameos = new Map<string, HTMLElement>();

  let model: ViewModel | null = null;
  let widget: InlineWidget | null = null;
  let latestReply: CoachMessageResult | null = null;
  /** The reply whose urgent guidance is in the alert slot. */
  let alertedTurnId: string | null = null;
  let latestEntry: HTMLElement | null = null;
  let visibleCameo: HTMLElement | null = null;
  let renderedLatestId: string | null = null;
  let welcome: { element: HTMLElement; nightMode: boolean } | null = null;
  let greeting: HTMLElement | null = null;

  function welcomeMessage(nightMode: boolean): HTMLElement {
    if (welcome?.nightMode !== nightMode) {
      welcome = {
        nightMode,
        element: el(
          'li',
          { class: 'chat-turn welcome', 'data-role': 'assistant' },
          el('p', { class: 'eyebrow' }, 'Stablekeeper'),
          el('h2', {}, 'Sleep decides which half of you is horse.'),
          el('div', { class: 'comparison' }, ...centaurComparisonFigures(nightMode)),
          el(
            'p',
            {},
            'I’m an AI that wants you to stop using AI and go to sleep. Good nights turn you into a proud centaur; late-night coding binges earn you a horse head.',
          ),
          el(
            'div',
            { class: 'actions' },
            button('Watch the 90-second tour', () => actions.startDemoTour(), {
              class: 'button button-primary',
            }),
            button('Set my sleep goal', () => actions.openGoalSetup()),
          ),
        ),
      };
    }
    return welcome.element;
  }

  function greetingMessage(nightMode: boolean): HTMLElement {
    greeting ??= el(
      'li',
      { class: 'chat-turn', 'data-role': 'assistant' },
      el('p', { class: 'eyebrow' }, 'Stablekeeper'),
      el('p', { class: 'chat-content' }),
    );
    const content = greeting.children[1];
    const line = nightMode
      ? 'Tell me what is in the way of bed. Then we both stop.'
      : 'Tell me how you slept, or park a thought. I’ll keep it short.';
    if (content.textContent !== line) {
      content.textContent = line;
    }
    return greeting;
  }

  /** The line that stands in for a conversation that has not started. */
  function opening({ dashboard, nightMode }: ViewModel): HTMLElement[] {
    const welcoming = dashboard.coachHistory.length === 0 && !dashboard.profile.onboarded;
    if (!welcoming) {
      // Removed, not hidden, along with the portraits inside it.
      welcome = null;
    }
    if (dashboard.coachHistory.length > 0) {
      return [];
    }
    return [welcoming ? welcomeMessage(nightMode) : greetingMessage(nightMode)];
  }

  function turnEntry(turn: CoachTurn): TurnEntry {
    let entry = turnEntries.get(turn.id);
    if (!entry) {
      const artifacts = el('div', { class: 'turn-artifacts' });
      entry = {
        artifacts,
        element: el(
          'li',
          {
            class: 'chat-turn',
            'data-role': turn.role,
            'data-distress': turn.distressLevel,
            tabindex: -1,
          },
          el('p', { class: 'eyebrow' }, speakerLabel(turn)),
          el('p', { class: 'chat-content' }, turn.content),
          artifacts,
        ),
      };
      turnEntries.set(turn.id, entry);
    }
    return entry;
  }

  function turnArtifacts(turn: CoachTurn, extras: LatestExtras | null): HTMLElement[] {
    const entry = turnEntry(turn);
    const current = model;
    if (!current || current.acuteCrisis || turn.role !== 'assistant') {
      return [];
    }
    const shown: HTMLElement[] = [];
    if (turn.capturedIdeaId !== null) {
      entry.slip ??= createDepositSlip(actions.openInbox);
      entry.slip.render(
        current.dashboard.ideas.find((idea) => idea.id === turn.capturedIdeaId),
        current,
      );
      shown.push(entry.slip.element);
    }
    if (extras?.cameo && turn.cameo) {
      entry.cameo ??= mareCameoCard(turn.cameo, () => dismissCameo(turn.id));
      visibleCameo = entry.cameo;
      shown.push(entry.cameo);
    }
    // A sleep specialist is the wrong referral when someone is in immediate danger.
    if (extras?.referral) {
      entry.referral ??= el(
        'p',
        { class: 'support-note' },
        'This sounds worth real support. A doctor or sleep specialist can help, and you do not have to carry it alone.',
      );
      shown.push(entry.referral);
    }
    if (extras?.lullaby) {
      entry.offer ??= lullabyOfferCard(
        current.dashboard.profile.playfulMode && !current.distressed,
        () => actions.openLullaby(),
      );
      shown.push(entry.offer);
    }
    return shown;
  }

  function dismissCameo(key: string): void {
    dismissedCameos.add(key);
    if (model) {
      render(model);
    }
  }

  function latestExtras(latest: CoachTurn | undefined, cameoAllowed: boolean): LatestExtras | null {
    if (!latest || !model) {
      return null;
    }
    const suggested =
      latestReply?.turn.id === latest.id && latestReply.suggestedAction === 'operation_lullaby';
    return {
      cameo: cameoAllowed && !dismissedCameos.has(latest.id) && latest.tone !== 'compassionate',
      referral: latest.recommendProfessionalSupport,
      lullaby: model.nightMode && (latest.offerLullaby || suggested),
    };
  }

  /** Puts at most one card's Mare memo on screen: the newest card since the latest reply. */
  function renderAttachmentCameos(latestId: string | null, cameoAllowed: boolean): void {
    const newest = [...attachments].findLast(
      ([, { card, afterTurnId }]) => card.cameo && afterTurnId === latestId,
    );
    for (const [key, { card }] of attachments) {
      if (!card.cameo) {
        continue;
      }
      const { memo, slot } = card.cameo;
      if (key !== newest?.[0] || !cameoAllowed || dismissedCameos.has(key)) {
        reconcileChildren(slot, []);
        continue;
      }
      let shown = attachmentCameos.get(key);
      if (!shown) {
        shown = mareCameoCard(memo, () => dismissCameo(key));
        attachmentCameos.set(key, shown);
      }
      visibleCameo = shown;
      reconcileChildren(slot, [shown]);
    }
  }

  function attachedAfter(turnId: string | null): HTMLElement[] {
    return [...attachments.values()]
      .filter(({ afterTurnId }) => afterTurnId === turnId)
      .map(({ item }) => item);
  }

  function renderSafetyNotice({ acuteCrisis }: ViewModel, latest: CoachTurn | undefined): void {
    const turnId = acuteCrisis && latest ? latest.id : null;
    if (turnId === alertedTurnId) {
      return;
    }
    alertedTurnId = turnId;
    if (turnId === null) {
      safetySlot.replaceChildren();
      return;
    }
    const fromReply = latestReply?.turn.id === turnId ? latestReply.safetyNotice : null;
    safetySlot.replaceChildren(
      el(
        'div',
        { class: 'safety-notice', role: 'alert' },
        el('p', { class: 'eyebrow' }, 'Urgent support'),
        el('p', {}, fromReply ?? SAFETY_NOTICE),
      ),
    );
  }

  function render(next: ViewModel): void {
    model = next;
    const { coachHistory, profile } = next.dashboard;
    const limit = VISIBLE_TURNS[next.acuteCrisis ? 'crisis' : next.nightMode ? 'night' : 'day'];
    const turns = coachHistory.slice(-limit);
    const latest = coachHistory.findLast((turn) => turn.role === 'assistant');
    const latestId = coachHistory.at(-1)?.id ?? null;
    const cameoAllowed =
      !next.acuteCrisis &&
      allowsMareCameo({
        distressed: next.distressed,
        playfulMode: profile.playfulMode,
        quietClosure: next.quietClosure,
      });

    visibleCameo = null;
    latestEntry = null;
    const extras = latestExtras(latest, cameoAllowed);
    const entries = opening(next);
    // Cards from before the first turn leave with it once the conversation has moved on.
    if (!next.acuteCrisis && coachHistory.length <= limit) {
      entries.push(...attachedAfter(null));
    }
    for (const turn of turns) {
      const entry = turnEntry(turn);
      const isLatest = turn === latest;
      reconcileChildren(entry.artifacts, turnArtifacts(turn, isLatest ? extras : null));
      if (isLatest) {
        latestEntry = entry.element;
      }
      entries.push(entry.element);
      if (!next.acuteCrisis) {
        entries.push(...attachedAfter(turn.id));
      }
    }
    for (const { card } of attachments.values()) {
      card.render?.(next);
    }
    renderAttachmentCameos(latestId, cameoAllowed);
    reconcileChildren(list, entries);

    reconcileChildren(widgetSlot, widget && !next.acuteCrisis ? [widget.element] : []);
    renderSafetyNotice(next, latest);

    // Follow a newly arrived message; other changes leave the reader where they are.
    if (latestId !== renderedLatestId) {
      renderedLatestId = latestId;
      const asked = turns.findLast((turn) => turn.role === 'user');
      const exchangeStart = asked ? turnEntry(asked).element : latestEntry;
      if (exchangeStart) {
        scrollToElement(exchangeStart, 'start');
      }
    }
  }

  return {
    element,
    safetySlot,
    render,
    addReply(result) {
      latestReply = result;
    },
    attach(key, card, afterTurnId = model?.dashboard.coachHistory.at(-1)?.id ?? null) {
      attachments.delete(key);
      attachmentCameos.delete(key);
      const item = el('li', { class: 'chat-attachment' }, card.element);
      attachments.set(key, { card, item, afterTurnId });
    },
    detach(key) {
      attachments.delete(key);
      attachmentCameos.delete(key);
    },
    showWidget(next) {
      widget = next;
    },
    closeWidget(only) {
      if (!only || widget === only) {
        widget = null;
      }
    },
    revealLatestReply() {
      if (latestEntry) {
        revealAndFocus(latestEntry, 'start');
      }
    },
    revealCameo() {
      const target = visibleCameo ?? latestEntry;
      if (target) {
        revealAndFocus(target, 'start');
      }
    },
  };
}
