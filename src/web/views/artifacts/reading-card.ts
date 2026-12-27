import type { BedtimeContentResult } from '../../../domain/types.ts';
import { el, externalLink } from '../../dom.ts';
import { sourceBadge } from './source-badge.ts';

const KIND_LABELS: Record<BedtimeContentResult['kind'], string> = {
  fact: 'Calming Fact',
  poem: 'Poem',
  story: 'Story',
};

/** Something quiet to read once. It deliberately offers nothing to read next. */
export function createReadingCard(result: BedtimeContentResult): HTMLElement {
  return el(
    'article',
    { class: 'reading-card', 'data-kind': result.kind, tabindex: -1 },
    el('p', { class: 'eyebrow' }, KIND_LABELS[result.kind]),
    el('h3', {}, result.title),
    ...result.body.split(/\n{2,}/).map((paragraph) => el('p', { class: 'reading' }, paragraph)),
    result.citation
      ? el(
          'p',
          { class: 'hint' },
          'Source: ',
          externalLink(result.citation.url, result.citation.title),
        )
      : null,
    el('p', { class: 'hint' }, result.rightsNote),
    result.fallbackNotice ? el('p', { class: 'notice' }, result.fallbackNotice) : null,
    sourceBadge(result),
  );
}
