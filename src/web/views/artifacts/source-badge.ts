import type { ConnectorSourceMode } from '../../../domain/types.ts';
import { el } from '../../dom.ts';
import { SOURCE_MODE_LABELS } from '../../format.ts';

/** Says where a looked-up result came from. */
export function sourceBadge(result: { sourceMode: ConnectorSourceMode; cached: boolean }) {
  return el(
    'p',
    { class: 'provenance' },
    el(
      'span',
      { class: 'badge', 'data-mode': result.sourceMode },
      `${SOURCE_MODE_LABELS[result.sourceMode]}${result.cached ? ' · cached' : ''}`,
    ),
  );
}
