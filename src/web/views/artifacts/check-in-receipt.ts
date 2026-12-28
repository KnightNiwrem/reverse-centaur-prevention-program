import type { SleepCheckInResponse } from '../../../domain/types.ts';
import { renderAvatarSvg } from '../../avatars.ts';
import { button, el, setTrustedSvg } from '../../dom.ts';
import { formatLocalDate, formatScoreDelta } from '../../format.ts';
import type { ViewModel } from '../../view.ts';
import { earlierNightNotice, PROFESSIONAL_SUPPORT_NOTE } from '../night-notes.ts';

export interface CheckInReceipt {
  element: HTMLElement;
  render(model: ViewModel): void;
}

/** What one saved night changed, as the server worked it out. */
export function createCheckInReceipt(
  response: SleepCheckInResponse,
  edit: (options: { openNotes: boolean }) => void,
): CheckInReceipt {
  const { report, avatar, feedback, editedEarlierNight, unchanged } = response;
  const portrait = el('div', { class: 'receipt-portrait' });
  const notes = [
    unchanged
      ? el('p', { class: 'hint' }, 'Already logged with those exact details — nothing changed.')
      : null,
    editedEarlierNight && !unchanged && avatar.lastReportDate
      ? earlierNightNotice(report.localDate, avatar.lastReportDate, avatar.scoreHundredths)
      : null,
  ];
  const element = el(
    'article',
    { class: 'check-in-receipt', tabindex: -1 },
    el('p', { class: 'eyebrow' }, `Night logged · ${formatLocalDate(report.localDate)}`),
    el(
      'div',
      { class: 'receipt-summary' },
      portrait,
      el(
        'div',
        {},
        el(
          'p',
          { class: 'receipt-score' },
          formatScoreDelta(report.scoreBeforeHundredths, report.scoreAfterHundredths),
        ),
        el('p', { class: 'receipt-stage' }, avatar.stageLabel),
      ),
    ),
    ...notes,
    el('p', {}, feedback.factualSummary),
    el('blockquote', { class: 'stablekeeper' }, feedback.stablekeeperMessage),
    el('p', { class: 'next-step' }, el('strong', {}, 'Tonight: '), feedback.tonightNextStep),
    feedback.clarificationPrompt
      ? el(
          'p',
          { class: 'clarification' },
          feedback.clarificationPrompt,
          ' ',
          button('Add a note', () => edit({ openNotes: true }), {
            class: 'button button-quiet',
          }),
        )
      : null,
    feedback.recommendProfessionalSupport
      ? el('p', { class: 'support-note' }, PROFESSIONAL_SUPPORT_NOTE)
      : null,
    button('Edit', () => edit({ openNotes: false }), {
      class: 'link-button',
      'aria-label': `Edit ${formatLocalDate(report.localDate)}`,
    }),
  );

  return {
    element,
    render({ nightMode, preferences, distressed }) {
      setTrustedSvg(
        portrait,
        renderAvatarSvg(avatar.stage, {
          nightMode,
          festiveSweater: preferences.festiveSweater && !distressed,
          idScope: `receipt-${report.localDate}`,
        }),
      );
    },
  };
}
