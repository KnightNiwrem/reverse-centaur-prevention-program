import type { CapturedIdea } from '../../../domain/types.ts';
import { createIdeaForm } from '../idea-form.ts';
import { createWidgetFrame, dismissButton, type InlineWidget } from './widget-frame.ts';

interface ParkIdeaDependencies {
  onParked(idea: CapturedIdea, closureMessage: string): Promise<void>;
  onDismiss(): void;
}

export function createParkIdeaWidget(dependencies: ParkIdeaDependencies): InlineWidget {
  const form = createIdeaForm({
    onParked: dependencies.onParked,
    secondaryAction: dismissButton(dependencies.onDismiss),
  });
  const frame = createWidgetFrame('park-idea-widget', 'park', 'Park an idea', form.element);
  return { element: frame.element, heading: frame.heading, render: () => {} };
}
