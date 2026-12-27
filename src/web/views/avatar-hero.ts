import type { SleepReport } from '../../domain/types.ts';
import { renderAvatarSvg } from '../avatars.ts';
import { isAcuteCrisis } from '../display-rules.ts';
import { button, createFold, el, scrollToElement, setTrustedSvg } from '../dom.ts';
import { formatLocalDate, formatScore, formatScoreChange, STAGE_LABELS } from '../format.ts';
import { reportFor, type View, type ViewModel } from '../view.ts';

interface AvatarHeroActions {
  editReport(report: SleepReport): void;
}

export interface AvatarHeroView extends View {
  reveal(): void;
}

const STAGE_THRESHOLDS = [20, 40, 60, 80];

export function createAvatarHero(actions: AvatarHeroActions): AvatarHeroView {
  const portrait = el('div', { class: 'avatar-frame' });
  const greeting = el('p', { class: 'eyebrow' });
  const stageName = el('h2', { class: 'stage-name' });
  const tagline = el('p', { class: 'stage-tagline' });
  const scoreText = el('p', { class: 'score' });
  const marker = el('div', { class: 'spectrum-marker' });
  const spectrum = el(
    'div',
    {
      class: 'spectrum',
      role: 'progressbar',
      'aria-label': 'Progress from Reverse Centaur to True Centaur',
      'aria-valuemin': 0,
      'aria-valuemax': 100,
    },
    el(
      'div',
      { class: 'spectrum-zones' },
      ...Object.keys(STAGE_LABELS).map((stage) => el('span', { 'data-stage': stage })),
    ),
    marker,
  );
  const thresholdLabels = el(
    'div',
    { class: 'spectrum-labels secondary', 'aria-hidden': 'true' },
    ...STAGE_THRESHOLDS.map((threshold) =>
      el('span', { 'data-threshold': threshold }, String(threshold)),
    ),
  );
  const feedbackPanel = el('div', { class: 'feedback', 'aria-live': 'polite' });
  // The score arithmetic is optional reading at night and on a phone.
  const deltaSlot = el('div', {});
  const deltaFold = createFold('Last night in detail', 'delta-fold', deltaSlot);

  const element = el(
    'section',
    { class: 'card hero-card', 'aria-label': 'Your avatar' },
    greeting,
    portrait,
    stageName,
    tagline,
    scoreText,
    spectrum,
    thresholdLabels,
    feedbackPanel,
  );

  function renderFeedback(model: ViewModel): void {
    const { nightFeedback, updatedEarlierDate, dashboard } = model;
    if (!nightFeedback) {
      feedbackPanel.replaceChildren(
        el(
          'p',
          { class: 'empty' },
          dashboard.avatar.totalReports === 0
            ? 'No nights logged yet. Everyone starts human, at 50.00. Log a night to see what changes.'
            : 'Log a night to hear from the stablekeeper.',
        ),
      );
      return;
    }
    const { feedback, localDate } = nightFeedback;
    const report = localDate ? reportFor(model, localDate) : undefined;
    const change = report
      ? `${formatScore(report.scoreBeforeHundredths)} → ${formatScore(report.scoreAfterHundredths)} (${formatScoreChange(report.scoreAfterHundredths - report.scoreBeforeHundredths)})`
      : null;

    const { lastReportDate, scoreHundredths } = dashboard.avatar;
    const earlierNightNotice =
      updatedEarlierDate && lastReportDate
        ? [
            el(
              'p',
              { class: 'earlier-night-notice' },
              `Updated earlier night (${formatLocalDate(updatedEarlierDate)}) — current avatar reflects ${formatLocalDate(lastReportDate)}: ${formatScore(scoreHundredths)}`,
            ),
          ]
        : [];

    const acuteCrisis = isAcuteCrisis(dashboard.coachHistory);
    const deltaCard = el(
      'div',
      { class: 'delta-card', 'data-stage-changed': String(feedback.stageChanged) },
      el('h3', {}, localDate ? `What changed: ${formatLocalDate(localDate)}` : 'What changed'),
      el('p', {}, feedback.factualSummary),
      change && el('p', { class: 'metric' }, change),
    );
    deltaSlot.replaceChildren(deltaCard);
    deltaFold.follow(model.nightMode || model.compactLayout);
    // Pause avatar commentary and bedtime tips while an acute safety alert is active.
    if (acuteCrisis) {
      feedbackPanel.replaceChildren(...earlierNightNotice, deltaFold.element);
      return;
    }

    feedbackPanel.replaceChildren(
      ...earlierNightNotice,
      deltaFold.element,
      el('blockquote', { class: 'stablekeeper' }, feedback.stablekeeperMessage),
      el('p', { class: 'next-step' }, el('strong', {}, 'Tonight: '), feedback.tonightNextStep),
      ...(feedback.clarificationPrompt
        ? [
            el(
              'p',
              { class: 'clarification' },
              feedback.clarificationPrompt,
              ' ',
              report
                ? button('Add a note', () => actions.editReport(report), {
                    class: 'button button-quiet',
                  })
                : null,
            ),
          ]
        : []),
      ...(feedback.recommendProfessionalSupport
        ? [
            el(
              'p',
              { class: 'support-note' },
              'Sleep has been hard lately, and that is not a personal failing. A doctor or sleep specialist can help; you do not have to sort it out alone. This app cannot diagnose anything.',
            ),
          ]
        : []),
    );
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
        }),
      );
      greeting.textContent = profile.displayName ? `${profile.displayName}'s stall` : 'Your stall';
      stageName.textContent = avatar.stageLabel;
      tagline.textContent = avatar.stageTagline;
      tagline.hidden = distressed;
      scoreText.textContent = `${formatScore(avatar.scoreHundredths)} / 100`;
      marker.style.left = `${avatar.scoreHundredths / 100}%`;
      spectrum.setAttribute('aria-valuenow', formatScore(avatar.scoreHundredths));
      spectrum.setAttribute(
        'aria-valuetext',
        `${formatScore(avatar.scoreHundredths)} of 100, ${avatar.stageLabel}`,
      );
      for (const zone of spectrum.querySelectorAll<HTMLElement>('[data-stage]')) {
        zone.classList.toggle('current', zone.dataset.stage === avatar.stage);
      }
      renderFeedback(model);
    },
    reveal() {
      deltaFold.open();
      scrollToElement(element);
    },
  };
}
