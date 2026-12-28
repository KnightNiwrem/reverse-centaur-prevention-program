import type { ExaCitation, ExaResearchResult } from '../../../domain/types.ts';
import { createFold, el, externalLink } from '../../dom.ts';
import { sourceBadge } from './source-badge.ts';

function citationEntry(citation: ExaCitation): HTMLElement {
  const provenance = [
    citation.domain,
    citation.publishedDate,
    citation.isReputableSource ? 'reputable health source' : 'unverified source',
  ];
  return el(
    'li',
    { class: 'entry' },
    externalLink(citation.url, citation.title),
    el('p', { class: 'hint' }, provenance.filter(Boolean).join(' · ')),
    el('p', {}, citation.snippet),
  );
}

export interface ResearchCard {
  element: HTMLElement;
  /** Where a Chief Safety Mare memo about this search is shown. */
  cameoSlot: HTMLElement;
  /** At night the sources fold away, so nobody reads them until 2 a.m. */
  render(nightMode: boolean): void;
}

/** Field notes: what the sources say, how sure that is, and where it came from. */
export function createResearchCard(result: ExaResearchResult): ResearchCard {
  const cameoSlot = el('div', { class: 'cameo-slot' });
  const sources = createFold(
    `Sources (${result.citations.length})`,
    'sources',
    el('ul', { class: 'entry-list' }, ...result.citations.map(citationEntry)),
  );
  const element = el(
    'article',
    { class: 'research-card', tabindex: -1 },
    cameoSlot,
    el('p', { class: 'eyebrow' }, 'Sleep research'),
    result.fallbackNotice ? el('p', { class: 'notice' }, result.fallbackNotice) : null,
    el('p', {}, result.evidenceSummary),
    el('p', { class: 'hint' }, el('strong', {}, 'Keep in mind: '), result.uncertaintyNote),
    result.professionalHelpNote
      ? el('p', { class: 'support-note' }, result.professionalHelpNote)
      : null,
    sources.element,
    sourceBadge(result),
  );
  return { element, cameoSlot, render: (nightMode) => sources.follow(nightMode) };
}
