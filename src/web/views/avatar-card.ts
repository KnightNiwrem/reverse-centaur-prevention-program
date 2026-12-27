import type { SleepReport } from '../../domain/types.ts';
import { renderAvatarSvg } from '../avatars.ts';
import { button, el, setTrustedSvg } from '../dom.ts';
import { formatLocalDate, formatScore, formatScoreDelta } from '../format.ts';
import { type NightFeedback, reportFor, type View, type ViewModel } from '../view.ts';
import { earlierNightNotice, PROFESSIONAL_SUPPORT_NOTE } from './night-notes.ts';
import { createSpectrum, describeProgress } from './spectrum.ts';

interface AvatarCardOptions {
  /** Keeps this card's SVG ids apart from those of other portraits on the page. */
  idScope: string;
  addNote(report: SleepReport): void;
}

/** The living avatar: portrait, stage, progress and, on request, what last night changed. */
export function createAvatarCard({ idScope, addNote }: AvatarCardOptions): View {
  const owner = el('p', { class: 'eyebrow' });
  const portrait = el('div', { class: 'avatar-frame' });
  const stageName = el('h2', { class: 'stage-name' });
  const tagline = el('p', { class: 'stage-tagline' });
  const spectrum = createSpectrum('avatar-spectrum');
  const ends = el(
    'p',
    { class: 'spectrum-ends', 'aria-hidden': 'true' },
    el('span', {}, 'Horse up top'),
    el('span', {}, 'Horse down below'),
  );
  const score = el('p', { class: 'score' });
  const feedback = el('div', { class: 'feedback', 'aria-live': 'polite' });
  const detail = el(
    'details',
    { class: 'night-detail' },
    el('summary', {}, 'Last night in detail'),
    feedback,
  );
  const element = el(
    'section',
    { class: 'avatar-card', 'aria-label': 'Your avatar' },
    owner,
    portrait,
    stageName,
    tagline,
    spectrum.element,
    ends,
    score,
    detail,
  );
  /** What the detail was last built from, so that unrelated renders are not announced again. */
  let renderedFeedback: string | null = null;

  function changeFacts(model: ViewModel, night: NightFeedback, report?: SleepReport) {
    const { updatedEarlierDate, dashboard } = model;
    const { lastReportDate, scoreHundredths } = dashboard.avatar;
    const facts: HTMLElement[] = [];
    if (updatedEarlierDate && lastReportDate) {
      facts.push(earlierNightNotice(updatedEarlierDate, lastReportDate, scoreHundredths));
    }
    facts.push(
      el(
        'h3',
        {},
        night.localDate ? `What changed: ${formatLocalDate(night.localDate)}` : 'What changed',
      ),
      el('p', {}, night.feedback.factualSummary),
    );
    if (report) {
      facts.push(
        el(
          'p',
          { class: 'metric' },
          formatScoreDelta(report.scoreBeforeHundredths, report.scoreAfterHundredths),
        ),
      );
    }
    return facts;
  }

  function commentary({ feedback: night }: NightFeedback, report?: SleepReport): HTMLElement[] {
    const lines: HTMLElement[] = [
      el('blockquote', { class: 'stablekeeper' }, night.stablekeeperMessage),
      el('p', { class: 'next-step' }, el('strong', {}, 'Tonight: '), night.tonightNextStep),
    ];
    if (night.clarificationPrompt) {
      lines.push(el('p', { class: 'clarification' }, night.clarificationPrompt));
    }
    if (report) {
      lines.push(button('Add a note', () => addNote(report), { class: 'button button-quiet' }));
    }
    if (night.recommendProfessionalSupport) {
      lines.push(el('p', { class: 'support-note' }, PROFESSIONAL_SUPPORT_NOTE));
    }
    return lines;
  }

  function feedbackContent(model: ViewModel): HTMLElement[] {
    const { nightFeedback, dashboard, acuteCrisis } = model;
    if (!nightFeedback) {
      return [
        el(
          'p',
          { class: 'empty' },
          dashboard.avatar.totalReports === 0
            ? 'No nights logged yet. Everyone starts human, at 50.00. Log a night to see what changes.'
            : 'Log a night to hear from the stablekeeper.',
        ),
      ];
    }
    const { localDate } = nightFeedback;
    const report = localDate ? reportFor(model, localDate) : undefined;
    const facts = changeFacts(model, nightFeedback, report);
    // Commentary and bedtime tips pause while urgent guidance is active.
    return acuteCrisis ? facts : [...facts, ...commentary(nightFeedback, report)];
  }

  return {
    element,
    render(model) {
      const { dashboard, nightMode, preferences, distressed } = model;
      const { avatar, profile } = dashboard;
      setTrustedSvg(
        portrait,
        renderAvatarSvg(avatar.stage, {
          nightMode,
          festiveSweater: preferences.festiveSweater && !distressed,
          idScope,
        }),
      );
      owner.textContent = profile.displayName ? `${profile.displayName}'s stall` : 'Your stall';
      stageName.textContent = avatar.stageLabel;
      tagline.textContent = avatar.stageTagline;
      tagline.hidden = distressed;
      score.textContent = `${formatScore(avatar.scoreHundredths)} / 100`;
      spectrum.render(avatar);
      describeProgress(spectrum, avatar);

      const state = JSON.stringify([
        model.nightFeedback,
        model.updatedEarlierDate,
        model.acuteCrisis,
        avatar.totalReports,
        avatar.scoreHundredths,
        model.reports.find((report) => report.localDate === model.nightFeedback?.localDate),
      ]);
      if (state !== renderedFeedback) {
        renderedFeedback = state;
        feedback.replaceChildren(...feedbackContent(model));
      }
    },
  };
}
