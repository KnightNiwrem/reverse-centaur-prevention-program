import type { BedtimeContentResult } from '../../../domain/types.ts';
import { api } from '../../api.ts';
import { el, field, runOnce, statusLine } from '../../dom.ts';
import { createWidgetFrame, dismissButton, type InlineWidget } from './widget-frame.ts';

type BedtimeKind = BedtimeContentResult['kind'] | 'any';

const BEDTIME_KINDS: ReadonlyArray<{ value: BedtimeKind; label: string }> = [
  { value: 'any', label: 'Any' },
  { value: 'fact', label: 'Fact' },
  { value: 'poem', label: 'Poem' },
  { value: 'story', label: 'Story' },
];

interface ReadingLookupDependencies {
  onResult(result: BedtimeContentResult): void;
  onDismiss(): void;
}

export interface ReadingWidget extends InlineWidget {
  /** Prefills the interest without sending anything. */
  suggest(interest: string): void;
}

/** A direct request for one quiet reading, with no model call. */
export function createReadingWidget(dependencies: ReadingLookupDependencies): ReadingWidget {
  const interest = el('input', { type: 'text', maxlength: 100, autocomplete: 'off' });
  const kind = el(
    'select',
    {},
    ...BEDTIME_KINDS.map(({ value, label }) => el('option', { value }, label)),
  );
  const submit = el(
    'button',
    { type: 'submit', class: 'button button-primary' },
    'Find a quiet read',
  );
  const status = statusLine();
  /** Bumped on dismissal, so a reading nobody is waiting for stays off the page. */
  let session = 0;

  const form = el(
    'form',
    { novalidate: true },
    field(
      'Something you like (optional)',
      interest,
      'For example: sea otters, stars, moss, or lighthouses.',
    ).element,
    field('What kind?', kind).element,
    el(
      'div',
      { class: 'actions' },
      submit,
      dismissButton(() => {
        session += 1;
        status.clear();
        dependencies.onDismiss();
      }),
    ),
    status.element,
  );
  const frame = createWidgetFrame('reading-widget', 'reading', 'Bedtime reading', form);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const selected = BEDTIME_KINDS.find(({ value }) => value === kind.value);
    const thisSession = session;
    void runOnce(submit, status, async () => {
      status.show('Finding something calm…');
      const result = await api.findBedtimeContent(interest.value.trim(), selected?.value ?? 'any');
      status.clear();
      if (thisSession === session) {
        dependencies.onResult(result);
      }
    });
  });

  return {
    element: frame.element,
    heading: frame.heading,
    render: () => {},
    suggest(suggestion) {
      interest.value = suggestion;
    },
  };
}
