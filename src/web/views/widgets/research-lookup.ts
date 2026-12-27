import type { ExaResearchResult } from '../../../domain/types.ts';
import { api } from '../../api.ts';
import { button, el, field, runOnce, statusLine } from '../../dom.ts';
import { createWidgetFrame, dismissButton, type InlineWidget } from './widget-frame.ts';

const OBSTACLE_SUGGESTIONS = [
  'winding down after coding',
  'waking up at 3 a.m.',
  'racing thoughts at bedtime',
  'irregular sleep schedule',
];

interface ResearchLookupDependencies {
  onResult(result: ExaResearchResult): void;
  onDismiss(): void;
}

export interface ResearchWidget extends InlineWidget {
  /** Prefills the search without sending anything. */
  suggest(obstacle: string): void;
}

/** A direct Exa search, with no model call. */
export function createResearchWidget(dependencies: ResearchLookupDependencies): ResearchWidget {
  const obstacle = el('input', { type: 'text', maxlength: 200, autocomplete: 'off' });
  const obstacleField = field(
    'What is getting in the way?',
    obstacle,
    'Sent to Exa as a short topic search. Leave out names and private details.',
  );
  const submit = el('button', { type: 'submit', class: 'button button-primary' }, 'Search Exa');
  const status = statusLine();
  let distressed = false;
  /** Bumped on dismissal, so a result nobody is waiting for stays off the page. */
  let session = 0;

  const form = el(
    'form',
    { novalidate: true },
    obstacleField.element,
    el(
      'div',
      { class: 'chip-group' },
      ...OBSTACLE_SUGGESTIONS.map((suggestion) =>
        button(
          suggestion,
          () => {
            obstacle.value = suggestion;
            obstacle.focus();
          },
          { class: 'chip-button' },
        ),
      ),
    ),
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
  const frame = createWidgetFrame('research-widget', 'Sleep research', form);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = obstacle.value.trim();
    obstacleField.setError(query ? null : 'Describe the obstacle, or pick a suggestion.');
    if (!query) {
      return;
    }
    const thisSession = session;
    void runOnce(submit, status, async () => {
      status.show('Fetching sources…');
      const result = await api.research(query, distressed);
      status.clear();
      if (thisSession === session) {
        obstacle.value = '';
        dependencies.onResult(result);
      }
    });
  });

  return {
    element: frame.element,
    heading: frame.heading,
    render(model) {
      distressed = model.distressed;
    },
    suggest(suggestion) {
      obstacle.value = suggestion;
    },
  };
}
