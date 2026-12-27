import type { SleepReport } from '../../domain/types.ts';
import { button, el } from '../dom.ts';
import { type Destination, SPACE_TITLES, type View, type ViewModel } from '../view.ts';
import { createAvatarCard } from './avatar-card.ts';

interface SidebarActions {
  goTo(destination: Destination, opener: HTMLElement): void;
  openPrivacy(): void;
  /** Closes the drawer on narrow screens. */
  close(): void;
  toggleSweater(): void;
  startDemoTour(): void;
  addNote(report: SleepReport): void;
}

export interface Sidebar extends View {
  /** Takes focus when the sidebar opens as a drawer. */
  closeButton: HTMLButtonElement;
}

interface NavItem {
  destination: Destination;
  button: HTMLButtonElement;
  meta: HTMLElement;
  /** Completes the meta text for screen readers, such as "open ideas". */
  metaUnit: HTMLElement;
}

const DESTINATION_LABELS: Record<Destination, string> = { chat: 'Stablekeeper', ...SPACE_TITLES };
const DESTINATIONS: readonly Destination[] = ['chat', 'inbox', 'history', 'goals'];

/** The count or summary beside a saved space. Counts stay hidden at night. */
function metaFor(
  destination: Destination,
  { dashboard, reports, nightMode }: ViewModel,
): { text: string; unit: string; pill: boolean } {
  const { profile, ideas } = dashboard;
  if (destination === 'inbox' && !nightMode) {
    const open = ideas.filter((idea) => idea.status !== 'done').length;
    return { text: open ? String(open) : '', unit: ' open ideas', pill: true };
  }
  if (destination === 'history' && !nightMode) {
    return {
      text: reports.length ? String(reports.length) : '',
      unit: ' logged nights',
      pill: false,
    };
  }
  if (destination === 'goals') {
    const window = `${profile.bedtimeStart}–${profile.bedtimeEnd}`;
    return { text: profile.onboarded ? window : 'Not set', unit: '', pill: false };
  }
  return { text: '', unit: '', pill: false };
}

/** The stable: the avatar, every saved space and the privacy controls, with no model in between. */
export function createSidebar(actions: SidebarActions): Sidebar {
  const avatar = createAvatarCard({ idScope: 'sidebar', addNote: actions.addNote });
  const closeButton = button('Close', () => actions.close(), {
    class: 'button button-quiet drawer-close',
  });

  const items: NavItem[] = DESTINATIONS.map((destination) => {
    const meta = el('span', { class: 'nav-meta' });
    const metaUnit = el('span', { class: 'visually-hidden' });
    const item = button(
      DESTINATION_LABELS[destination],
      (trigger) => actions.goTo(destination, trigger),
      { class: 'nav-item', 'data-destination': destination },
    );
    item.append(meta, metaUnit);
    return { destination, button: item, meta, metaUnit };
  });
  const privacy = button('Privacy & Data', () => actions.openPrivacy(), {
    class: 'nav-item',
    'data-destination': 'privacy',
    'aria-haspopup': 'dialog',
  });

  const sweater = button('Festive sweater', () => actions.toggleSweater(), {
    class: 'button button-quiet',
    'aria-pressed': 'false',
  });
  const demo = button('Demo tour', () => actions.startDemoTour(), { class: 'button button-quiet' });

  const element = el(
    'aside',
    { id: 'stable-sidebar', class: 'stable-sidebar', 'aria-label': 'Your stable' },
    closeButton,
    avatar.element,
    el(
      'nav',
      { 'aria-label': 'Saved spaces' },
      el('p', { class: 'eyebrow' }, 'Your stable'),
      el(
        'ul',
        {},
        ...[...items.map((item) => item.button), privacy].map((item) => el('li', {}, item)),
      ),
    ),
    el('div', { class: 'sidebar-footer' }, sweater, demo),
  );

  function renderSweater({ preferences, distressed, nightMode }: ViewModel): void {
    // The sweater trim is a daytime decoration.
    sweater.hidden = nightMode;
    sweater.setAttribute('aria-pressed', String(preferences.festiveSweater));
    // Without a cue, a pressed toggle with no visible sweater looks broken.
    const paused = distressed && preferences.festiveSweater;
    sweater.textContent = paused ? 'Sweater paused' : 'Festive sweater';
    sweater.title = paused ? 'Festive flair pauses on tough nights. Your choice is saved.' : '';
    sweater.dataset.paused = String(paused);
  }

  return {
    element,
    closeButton,
    render(model) {
      avatar.render(model);
      for (const { destination, button: item, meta, metaUnit } of items) {
        const { text, unit, pill } = metaFor(destination, model);
        meta.textContent = text;
        metaUnit.textContent = text ? unit : '';
        meta.dataset.pill = String(pill && text !== '');
        if (destination === model.destination) {
          item.setAttribute('aria-current', 'page');
        } else {
          item.removeAttribute('aria-current');
        }
      }
      renderSweater(model);
      demo.hidden = model.dashboard.demoActive;
    },
  };
}
