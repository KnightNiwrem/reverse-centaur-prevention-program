import { button, el } from '../../dom.ts';
import type { View } from '../../view.ts';
import { icon, type IconName } from '../icons.ts';

export type WidgetKind =
  | 'sleep_checkin'
  | 'goal_setup'
  | 'schedule_adjustment'
  | 'park_idea'
  | 'research'
  | 'bedtime_reading';

/** An editable card at the end of the conversation. Only one is shown at a time. */
export interface InlineWidget extends View {
  /** Takes focus when the widget opens. */
  heading: HTMLElement;
}

export interface WidgetFrame extends Pick<InlineWidget, 'element' | 'heading'> {
  /** Says that some values came from what the user told the coach. */
  setPrefilled(prefilled: boolean): void;
}

let nextHeadingId = 0;

export function createWidgetFrame(
  className: string,
  iconName: IconName,
  title: string,
  ...content: Node[]
): WidgetFrame {
  nextHeadingId += 1;
  const heading = el('h2', { id: `widget-heading-${nextHeadingId}`, tabindex: -1 }, title);
  const prefilledBadge = el(
    'span',
    { class: 'badge prefilled-badge', hidden: true },
    'Filled from chat',
  );
  const element = el(
    'section',
    { class: `widget ${className}`, 'aria-labelledby': heading.id },
    el(
      'div',
      { class: 'widget-header' },
      el('span', { class: 'widget-icon' }, icon(iconName)),
      heading,
      prefilledBadge,
    ),
    ...content,
  );
  return {
    element,
    heading,
    setPrefilled(prefilled) {
      prefilledBadge.hidden = !prefilled;
    },
  };
}

export function dismissButton(dismiss: () => void): HTMLButtonElement {
  return button('Dismiss', dismiss, { class: 'button button-quiet' });
}
