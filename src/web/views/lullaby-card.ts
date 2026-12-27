import { isAcuteCrisis } from '../display-rules.ts';
import { button, el } from '../dom.ts';
import type { View } from '../view.ts';

interface LullabyCardActions {
  openLullaby(): void;
  readSomething(): void;
}

/** The night's short way to rest, so nobody has to scroll or type to find it. */
export function createLullabyCard(actions: LullabyCardActions): View {
  const element = el(
    'section',
    { class: 'card lullaby-card', hidden: true },
    el('h2', {}, 'Operation Lullaby'),
    el('p', { class: 'hint' }, 'Quiet verses in a dark room. Nothing plays until you say so.'),
    el(
      'div',
      { class: 'actions' },
      button('Tuck me in', () => actions.openLullaby(), { class: 'button button-lantern' }),
      button('Read me something', () => actions.readSomething(), { class: 'button button-quiet' }),
    ),
  );

  return {
    element,
    render({ nightMode, dashboard }) {
      element.hidden = !nightMode || isAcuteCrisis(dashboard.coachHistory);
    },
  };
}
